import { fetchInventory, type InventoryItem } from "@/lib/mken/inventory";
import { fetchInvoices, type Invoice } from "@/lib/mken/invoices";
import { fetchTenantRow, getTenantDb, writeTenantConfig, type MkenConfig } from "@/lib/mken/tenant";

export type PurchasePaymentMethod = "cash" | "transfer" | "credit";
export type ExpensePaymentMethod = "cash" | "card" | "transfer";
export type ReportPeriod = "today" | "7d" | "month" | "all";

export interface SupplierRecord {
  id: string;
  name: string;
  phone?: string;
  notes?: string;
}

export interface PurchaseLine {
  inventoryItemId: string;
  itemName: string;
  qty: number;
  unitCost: number;
  lineTotal: number;
}

export interface PurchaseInvoice {
  id: string;
  invoiceNumber: string;
  supplierName: string;
  paymentMethod: PurchasePaymentMethod;
  items: PurchaseLine[];
  subtotal: number;
  vatAmount: number;
  total: number;
  notes: string;
  createdAt: string;
}

export interface CashShift {
  id: string;
  cashierName: string;
  status: "open" | "closed";
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  cashSales: number;
  cardSales: number;
  transferSales: number;
  cashExpenses: number;
  cashPurchases: number;
  expectedCash: number;
  actualCash: number | null;
  variance: number | null;
  notes: string;
}

export interface ExpenseRecord {
  id: string;
  category: string;
  description: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  shiftId: string | null;
  createdAt: string;
}

export interface StocktakeLine {
  inventoryItemId: string;
  itemName: string;
  unit: string;
  bookQty: number;
  actualQty: number;
  varianceQty: number;
  unitCost: number;
  varianceValue: number;
  reason: string;
}

export interface StocktakeSession {
  id: string;
  mode: "full" | "partial";
  createdAt: string;
  createdBy: string;
  lines: StocktakeLine[];
  totalVarianceValue: number;
  notes: string;
}

export interface BomLine {
  inventoryItemId: string;
  qtyPerService: number;
}

export interface TenantFinanceState {
  suppliers: SupplierRecord[];
  purchases: PurchaseInvoice[];
  shifts: CashShift[];
  expenses: ExpenseRecord[];
  stocktakes: StocktakeSession[];
  itemUnits: Record<string, string>;
  serviceBom: Record<string, BomLine[]>;
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeFinanceState(raw: unknown): TenantFinanceState {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    suppliers: Array.isArray(obj.suppliers) ? (obj.suppliers as SupplierRecord[]) : [],
    purchases: Array.isArray(obj.purchases) ? (obj.purchases as PurchaseInvoice[]) : [],
    shifts: Array.isArray(obj.shifts) ? (obj.shifts as CashShift[]) : [],
    expenses: Array.isArray(obj.expenses) ? (obj.expenses as ExpenseRecord[]) : [],
    stocktakes: Array.isArray(obj.stocktakes) ? (obj.stocktakes as StocktakeSession[]) : [],
    itemUnits:
      obj.itemUnits && typeof obj.itemUnits === "object" && !Array.isArray(obj.itemUnits)
        ? (obj.itemUnits as Record<string, string>)
        : {},
    serviceBom:
      obj.serviceBom && typeof obj.serviceBom === "object" && !Array.isArray(obj.serviceBom)
        ? (obj.serviceBom as Record<string, BomLine[]>)
        : {},
  };
}

export async function loadTenantFinance(
  slug: string
): Promise<{ finance: TenantFinanceState; config: MkenConfig; error?: string }> {
  const row = await fetchTenantRow(slug);
  if (!row) {
    return {
      finance: normalizeFinanceState(null),
      config: {},
      error: "تعذّر العثور على المنشأة",
    };
  }
  const config = (row.config_data || {}) as MkenConfig;
  return {
    finance: normalizeFinanceState((config as Record<string, unknown>).finance),
    config,
  };
}

export async function saveTenantFinance(
  slug: string,
  finance: TenantFinanceState
): Promise<{ ok: boolean; error?: string }> {
  const row = await fetchTenantRow(slug);
  if (!row) return { ok: false, error: "تعذّر العثور على المنشأة" };
  const nextConfig: MkenConfig = {
    ...(row.config_data || {}),
    finance,
  };
  const { error } = await writeTenantConfig(slug, nextConfig);
  if (error) return { ok: false, error };
  return { ok: true };
}

function inWindow(iso: string | null | undefined, fromIso: string, toIso?: string | null): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  const start = Date.parse(fromIso);
  if (!Number.isFinite(ts) || !Number.isFinite(start)) return false;
  if (ts < start) return false;
  if (toIso) {
    const end = Date.parse(toIso);
    if (Number.isFinite(end) && ts > end) return false;
  }
  return true;
}

export function computeShiftTotals(
  shift: CashShift,
  invoices: Invoice[],
  expenses: ExpenseRecord[],
  purchases: PurchaseInvoice[]
): CashShift {
  const end = shift.closedAt;
  let cashSales = 0;
  let cardSales = 0;
  let transferSales = 0;

  for (const inv of invoices) {
    if (inv.type !== "invoice") continue;
    if (!inWindow(inv.createdAt, shift.openedAt, end)) continue;
    const method = (inv.paymentMethod || "cash").toLowerCase();
    if (method === "split" && inv.paymentSplit) {
      cashSales += Number(inv.paymentSplit.cash) || 0;
      cardSales += Number(inv.paymentSplit.card) || 0;
      transferSales += Number(inv.paymentSplit.transfer) || 0;
    } else if (method === "card" || method === "mada") {
      cardSales += inv.totalAmount;
    } else if (method === "transfer" || method === "bank") {
      transferSales += inv.totalAmount;
    } else {
      cashSales += inv.totalAmount;
    }
  }

  let cashExpenses = 0;
  for (const exp of expenses) {
    if (exp.paymentMethod !== "cash") continue;
    if (exp.shiftId === shift.id || (!exp.shiftId && inWindow(exp.createdAt, shift.openedAt, end))) {
      cashExpenses += Number(exp.amount) || 0;
    }
  }

  let cashPurchases = 0;
  for (const pur of purchases) {
    if (pur.paymentMethod !== "cash") continue;
    if (inWindow(pur.createdAt, shift.openedAt, end)) {
      cashPurchases += Number(pur.total) || 0;
    }
  }

  cashSales = roundMoney(cashSales);
  cardSales = roundMoney(cardSales);
  transferSales = roundMoney(transferSales);
  cashExpenses = roundMoney(cashExpenses);
  cashPurchases = roundMoney(cashPurchases);

  const expectedCash = roundMoney(shift.openingFloat + cashSales - cashExpenses - cashPurchases);
  const variance =
    shift.actualCash !== null && shift.actualCash !== undefined
      ? roundMoney(shift.actualCash - expectedCash)
      : null;

  return {
    ...shift,
    cashSales,
    cardSales,
    transferSales,
    cashExpenses,
    cashPurchases,
    expectedCash,
    variance,
  };
}

function periodStartMs(period: ReportPeriod): number {
  const now = new Date();
  if (period === "all") return 0;
  if (period === "today") {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (period === "7d") {
    return now.getTime() - 7 * 24 * 60 * 60 * 1000;
  }
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}

export interface FinancialReportSummary {
  period: ReportPeriod;
  invoiceCount: number;
  grossSales: number;
  discounts: number;
  netSales: number;
  vatOutput: number;
  totalCollected: number;
  purchasesCount: number;
  purchasesNet: number;
  vatInput: number;
  purchasesTotal: number;
  vatNetPayable: number;
  expensesCount: number;
  expensesTotal: number;
  stocktakeCount: number;
  shrinkageLoss: number;
  estimatedCogs: number;
  netProfit: number;
  paymentBreakdown: {
    cash: number;
    card: number;
    transfer: number;
  };
  expensesByCategory: Array<{ category: string; total: number; count: number }>;
  inventorySummary: {
    itemCount: number;
    lowStockCount: number;
    costValue: number;
    sellValue: number;
  };
  recentShifts: CashShift[];
}

export async function buildFinancialReport(
  slug: string,
  period: ReportPeriod
): Promise<{ report?: FinancialReportSummary; error?: string }> {
  const [{ finance, error: finErr }, invRes, stockRes] = await Promise.all([
    loadTenantFinance(slug),
    fetchInvoices(slug, 500),
    fetchInventory(slug),
  ]);
  if (finErr) return { error: finErr };
  if (invRes.error) return { error: invRes.error };

  const invoices = invRes.invoices || [];
  const inventory = stockRes.items || [];
  const startMs = periodStartMs(period);
  const inPeriod = (iso: string | null | undefined) => {
    if (period === "all") return true;
    if (!iso) return false;
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && ts >= startMs;
  };

  const costByItemId = new Map<string, number>();
  for (const item of inventory) costByItemId.set(item.id, item.costPrice);

  let invoiceCount = 0;
  let grossSales = 0;
  let discounts = 0;
  let netSales = 0;
  let vatOutput = 0;
  let totalCollected = 0;
  let estimatedCogs = 0;
  let cash = 0;
  let card = 0;
  let transfer = 0;

  for (const inv of invoices) {
    if (inv.type !== "invoice") continue;
    if (!inPeriod(inv.createdAt)) continue;
    invoiceCount += 1;
    grossSales += inv.subtotal;
    discounts += inv.discount;
    netSales += Math.max(0, inv.subtotal - inv.discount);
    vatOutput += inv.taxAmount;
    totalCollected += inv.totalAmount;

    const method = (inv.paymentMethod || "cash").toLowerCase();
    if (method === "split" && inv.paymentSplit) {
      cash += Number(inv.paymentSplit.cash) || 0;
      card += Number(inv.paymentSplit.card) || 0;
      transfer += Number(inv.paymentSplit.transfer) || 0;
    } else if (method === "card" || method === "mada") {
      card += inv.totalAmount;
    } else if (method === "transfer" || method === "bank") {
      transfer += inv.totalAmount;
    } else {
      cash += inv.totalAmount;
    }

    for (const line of inv.items || []) {
      if (line.itemId && costByItemId.has(line.itemId)) {
        estimatedCogs += (costByItemId.get(line.itemId) || 0) * (Number(line.quantity) || 0);
      }
    }
  }

  const periodPurchases = finance.purchases.filter((p) => inPeriod(p.createdAt));
  const purchasesNet = roundMoney(periodPurchases.reduce((s, p) => s + p.subtotal, 0));
  const vatInput = roundMoney(periodPurchases.reduce((s, p) => s + p.vatAmount, 0));
  const purchasesTotal = roundMoney(periodPurchases.reduce((s, p) => s + p.total, 0));

  const periodExpenses = finance.expenses.filter((e) => inPeriod(e.createdAt));
  const expensesTotal = roundMoney(periodExpenses.reduce((s, e) => s + e.amount, 0));
  const catMap = new Map<string, { total: number; count: number }>();
  for (const e of periodExpenses) {
    const key = e.category || "مصروفات أخرى";
    const cur = catMap.get(key) || { total: 0, count: 0 };
    catMap.set(key, { total: roundMoney(cur.total + e.amount), count: cur.count + 1 });
  }
  const expensesByCategory = [...catMap.entries()]
    .map(([category, v]) => ({ category, total: v.total, count: v.count }))
    .sort((a, b) => b.total - a.total);

  const periodStocktakes = finance.stocktakes.filter((st) => inPeriod(st.createdAt));
  const shrinkageLoss = roundMoney(
    periodStocktakes.reduce((s, st) => s + (st.totalVarianceValue < 0 ? Math.abs(st.totalVarianceValue) : 0), 0)
  );

  // Use the greater of direct retail COGS or period purchases as material cost basis
  const materialCost = Math.max(roundMoney(estimatedCogs), purchasesNet);
  const netProfit = roundMoney(netSales - materialCost - expensesTotal - shrinkageLoss);

  const costValue = roundMoney(inventory.reduce((s, i) => s + i.costPrice * Math.max(0, i.quantity), 0));
  const sellValue = roundMoney(inventory.reduce((s, i) => s + i.sellPrice * Math.max(0, i.quantity), 0));

  const recentShifts = finance.shifts
    .slice(0, 10)
    .map((sh) => computeShiftTotals(sh, invoices, finance.expenses, finance.purchases));

  return {
    report: {
      period,
      invoiceCount,
      grossSales: roundMoney(grossSales),
      discounts: roundMoney(discounts),
      netSales: roundMoney(netSales),
      vatOutput: roundMoney(vatOutput),
      totalCollected: roundMoney(totalCollected),
      purchasesCount: periodPurchases.length,
      purchasesNet,
      vatInput,
      purchasesTotal,
      vatNetPayable: roundMoney(vatOutput - vatInput),
      expensesCount: periodExpenses.length,
      expensesTotal,
      stocktakeCount: periodStocktakes.length,
      shrinkageLoss,
      estimatedCogs: roundMoney(estimatedCogs),
      netProfit,
      paymentBreakdown: {
        cash: roundMoney(cash),
        card: roundMoney(card),
        transfer: roundMoney(transfer),
      },
      expensesByCategory,
      inventorySummary: {
        itemCount: inventory.length,
        lowStockCount: inventory.filter((i) => i.lowStock).length,
        costValue,
        sellValue,
      },
      recentShifts,
    },
  };
}

/**
 * Automatically deducts linked consumables (BOM) from `mken_inventory_items`
 * when a POS sale includes services that have configured recipes.
 */
export async function deductBomForSale(
  slug: string,
  saleLines: Array<{ serviceId?: string; qty?: number; quantity?: number }>
): Promise<{ deducted: Array<{ itemId: string; name: string; qty: number; remaining: number }>; warnings: string[] }> {
  const deducted: Array<{ itemId: string; name: string; qty: number; remaining: number }> = [];
  const warnings: string[] = [];
  if (!Array.isArray(saleLines) || saleLines.length === 0) return { deducted, warnings };

  const { finance } = await loadTenantFinance(slug);
  const totalsByItem = new Map<string, number>();

  for (const line of saleLines) {
    const sid = typeof line.serviceId === "string" ? line.serviceId.trim() : "";
    if (!sid) continue;
    const recipe = finance.serviceBom[sid];
    if (!Array.isArray(recipe) || recipe.length === 0) continue;
    const mult = Math.max(0, Number(line.qty ?? line.quantity ?? 1) || 0);
    if (mult <= 0) continue;
    for (const bom of recipe) {
      if (!bom.inventoryItemId || !(bom.qtyPerService > 0)) continue;
      totalsByItem.set(
        bom.inventoryItemId,
        roundMoney((totalsByItem.get(bom.inventoryItemId) || 0) + bom.qtyPerService * mult)
      );
    }
  }

  if (totalsByItem.size === 0) return { deducted, warnings };

  const db = getTenantDb();
  const invRes = await fetchInventory(slug);
  if (!db || !invRes.items) return { deducted, warnings };
  const itemMap = new Map<string, InventoryItem>(invRes.items.map((i) => [i.id, i]));

  for (const [itemId, useQty] of totalsByItem.entries()) {
    const item = itemMap.get(itemId);
    if (!item) continue;
    const nextQty = Math.max(0, roundMoney(item.quantity - useQty));
    const { error } = await db
      .from("mken_inventory_items")
      .update({ quantity: nextQty, updated_at: new Date().toISOString() })
      .eq("tenant_slug", slug)
      .eq("id", itemId);
    if (!error) {
      deducted.push({ itemId, name: item.name, qty: useQty, remaining: nextQty });
      if (nextQty <= item.minStockAlert) {
        warnings.push(`تنبيه نقص مواد تشغيلية (BOM): ${item.name} — المتبقي ${nextQty}`);
      }
    }
  }

  return { deducted, warnings };
}
