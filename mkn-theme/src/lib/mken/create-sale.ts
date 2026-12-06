import { createRequire } from "node:module";
import { findOrCreateCustomer } from "@/lib/mken/customer-directory";
import { notifyCustomerContacts } from "@/lib/mken/google-contacts";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { mapInvoiceRow, type Invoice, type InvoiceItem, type StockWarning } from "@/lib/mken/invoices";
import {
  computeSaleTotals,
  discountAmountForSubtotal,
  formatInvoiceNumber,
  invoiceIdForTenant,
  parseSaleBody,
  sellerFromConfig,
  splitMatchesTotal,
  vatRateFromConfig,
  zatcaPhase1Tlv,
  type PaymentSplit,
  type SaleLineInput,
} from "@/lib/mken/sale-math";

interface CatalogItem {
  id: string;
  name: string;
  quantity: number;
  sellPrice: number;
}

interface StockLine {
  itemId: string;
  qty: number;
  name: string;
  available: number;
}

function missingRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function/i.test(message) ||
    /schema cache/i.test(message) ||
    /does not exist/i.test(message)
  );
}

function mergeStock(lines: SaleLineInput[], catalog: Map<string, CatalogItem>): StockLine[] | string {
  const merged = new Map<string, StockLine>();
  for (const line of lines) {
    if (!line.inventoryItemId) continue;
    const known = catalog.get(line.inventoryItemId);
    if (!known) return "صنف المخزون غير موجود في هذه المنشأة";
    if (!line.name) line.name = known.name;
    const prev = merged.get(line.inventoryItemId);
    merged.set(line.inventoryItemId, {
      itemId: line.inventoryItemId,
      qty: (prev?.qty || 0) + line.qty,
      name: known.name || line.name,
      available: known.quantity,
    });
  }
  return [...merged.values()];
}

function lineItems(totalsItems: { name: string; qty: number; unitPrice: number; lineTotal: number; inventoryItemId?: string }[]): InvoiceItem[] {
  return totalsItems.map((line) => ({
    name: line.name,
    title: line.name,
    itemId: line.inventoryItemId,
    quantity: line.qty,
    price: line.unitPrice,
    total: line.lineTotal,
  }));
}

function withMeta(
  items: InvoiceItem[],
  meta: {
    qr: string;
    sellerName: string;
    vatNumber: string;
    invoiceNumber: string;
    vatRate: number;
    warnings: StockWarning[];
    paymentSplit?: PaymentSplit | null;
  }
) {
  return [
    ...items,
    {
      isZatcaMeta: true,
      zatcaStatus: "PENDING",
      zatcaQrCode: meta.qr,
      sellerName: meta.sellerName,
      vatNumber: meta.vatNumber,
      invoiceNumber: meta.invoiceNumber,
      vatRate: meta.vatRate,
      stockWarnings: meta.warnings,
      ...(meta.paymentSplit ? { paymentSplit: meta.paymentSplit } : {}),
    },
  ];
}

function queueZatcaPhase2(
  invoice: Invoice,
  tenantSlug: string,
  config: unknown
): void {
  const zatca = (config as { zatcaConfig?: { active?: boolean } } | null)?.zatcaConfig;
  if (!zatca?.active) return;
  if (!process.env.ADMIN_PIN || !process.env.ZATCA_ENCRYPTION_KEY) return;
  try {
    const require = createRequire(import.meta.url);
    const handler = require("../../server/platform/_lib/handlers/zatca.js") as (
      req: unknown,
      res: unknown
    ) => Promise<unknown>;
    const fakeRes = {
      status() {
        return this;
      },
      json() {
        return this;
      },
      setHeader() {
        return this;
      },
      end() {
        return this;
      },
    };
    void Promise.resolve(
      handler(
        {
          method: "POST",
          url: "/api/v1/zatca",
          headers: { "x-admin-pin": process.env.ADMIN_PIN },
          query: {},
          body: {
            action: "report",
            tenantSlug,
            invoice: {
              id: invoice.id,
              customerName: invoice.customerName,
              customerPhone: invoice.customerPhone,
              items: invoice.items,
              subtotal: invoice.subtotal,
              taxAmount: invoice.taxAmount,
              totalAmount: invoice.totalAmount,
              createdAt: invoice.createdAt,
            },
          },
        },
        fakeRes
      )
    ).catch(() => undefined);
  } catch {
    // Phase-2 reporting is optional. The simplified invoice stays PENDING.
  }
}

async function loadCatalog(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  slug: string
): Promise<{ items?: Map<string, CatalogItem>; error?: string; tableMissing?: boolean }> {
  const { data, error } = await db
    .from("mken_inventory_items")
    .select("id, name, quantity, sell_price")
    .eq("tenant_slug", slug);
  if (error) {
    if (error.code === "PGRST205" || /Could not find the table/i.test(error.message || "")) {
      return { items: new Map(), tableMissing: true };
    }
    return { error: error.message };
  }
  const items = new Map<string, CatalogItem>();
  for (const row of data || []) {
    const record = row as { id: string; name?: string; quantity?: number; sell_price?: number };
    items.set(record.id, {
      id: record.id,
      name: record.name || "",
      quantity: Number(record.quantity) || 0,
      sellPrice: Number(record.sell_price) || 0,
    });
  }
  return { items };
}

async function ensureCustomer(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  slug: string,
  name: string,
  phone: string,
  walkIn: boolean,
  customerId?: string
): Promise<string | null> {
  if (walkIn) return null;
  try {
    const saved = await findOrCreateCustomer(db, { tenantSlug: slug, name, phone, id: customerId || null });
    return saved?.id || null;
  } catch {
    return null;
  }
}

function queueContactSync(slug: string, customerId: string | null, name: string, phone: string) {
  if (!customerId || !phone) return;
  try {
    notifyCustomerContacts({ tenantSlug: slug, customerId, name, phone });
  } catch {
    /* a contacts failure must not fail the sale */
  }
}

async function restoreStock(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  slug: string,
  lines: StockLine[],
  referenceId: string
) {
  for (const line of lines) {
    const current = await db
      .from("mken_inventory_items")
      .select("quantity")
      .eq("tenant_slug", slug)
      .eq("id", line.itemId)
      .maybeSingle();
    if (current.error || !current.data) continue;
    const quantity = (Number((current.data as { quantity?: number }).quantity) || 0) + line.qty;
    await db
      .from("mken_inventory_items")
      .update({ quantity, updated_at: new Date().toISOString() })
      .eq("tenant_slug", slug)
      .eq("id", line.itemId);
    await db.from("mken_inventory_transactions").insert({
      tenant_slug: slug,
      item_id: line.itemId,
      type: "stock-in",
      quantity: line.qty,
      reference_id: referenceId,
      notes: "تراجع عن فاتورة لم تُحفظ",
    });
  }
}

export async function createPosSale(
  slug: string,
  body: unknown
): Promise<{ invoice?: Invoice; warnings?: StockWarning[]; error?: string; status?: number }> {
  const parsed = parseSaleBody(body);
  if (typeof parsed === "string") return { error: parsed, status: 400 };

  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };

  const tenant = await db
    .from("mken_saas_clients")
    .select("business_name, config_data")
    .eq("tenant_slug", slug)
    .maybeSingle();
  if (tenant.error || !tenant.data) return { error: "المنشأة غير موجودة", status: 404 };
  const tenantRow = tenant.data as { business_name?: string | null; config_data?: unknown };
  const config = tenantRow.config_data;
  const seller = sellerFromConfig(config, tenantRow.business_name);
  const vatRate = vatRateFromConfig(config);

  const catalogResult = await loadCatalog(db, slug);
  if (catalogResult.error) return { error: catalogResult.error, status: 500 };
  const catalog = catalogResult.items || new Map<string, CatalogItem>();
  const needsStock = parsed.lines.some((line) => line.inventoryItemId);
  if (needsStock && catalogResult.tableMissing) {
    return { error: "جدول المخزون غير مُنشأ في قاعدة البيانات", status: 409 };
  }

  const stock = mergeStock(parsed.lines, catalog);
  if (typeof stock === "string") return { error: stock, status: 400 };

  const namedLines = parsed.lines.map((line) => ({
    ...line,
    name: line.name || (line.inventoryItemId ? catalog.get(line.inventoryItemId)?.name : "") || "بند",
  }));
  const preview = computeSaleTotals(namedLines, vatRate, 0);
  const appliedDiscount = discountAmountForSubtotal(
    preview.subtotal,
    parsed.discountAmount,
    parsed.discountPercent
  );
  const totals = computeSaleTotals(namedLines, vatRate, appliedDiscount);
  if (parsed.paymentMethod === "split") {
    if (!parsed.split || !splitMatchesTotal(parsed.split, totals.totalAmount)) {
      return { error: "مبالغ التقسيم لا تطابق الإجمالي", status: 400 };
    }
  }
  const preWarnings: StockWarning[] = [];
  for (const line of stock) {
    if (line.available < line.qty) {
      preWarnings.push({
        itemId: line.itemId,
        name: line.name,
        requested: line.qty,
        available: line.available,
      });
    }
  }
  if (preWarnings.length && parsed.stockPolicy === "reject") {
    const first = preWarnings[0];
    return {
      error: `الكمية غير كافية للصنف ${first.name}`,
      status: 409,
      warnings: preWarnings,
    };
  }

  const customerId = await ensureCustomer(
    db,
    slug,
    parsed.customerName,
    parsed.customerPhone,
    parsed.walkIn,
    parsed.customerId
  );
  const stockPayload = stock
    .filter((line) => parsed.stockPolicy === "warn" ? line.available >= line.qty : true)
    .map((line) => ({ item_id: line.itemId, qty: line.qty }));

  const provisionalItems = lineItems(totals.items);
  const rpc = await db.rpc("issue_tenant_sale", {
    p_tenant: slug,
    p_customer_name: parsed.customerName,
    p_customer_phone: parsed.customerPhone || null,
    p_customer_id: customerId,
    p_items: provisionalItems,
    p_subtotal: totals.subtotal,
    p_tax: totals.taxAmount,
    p_discount: totals.discount,
    p_total: totals.totalAmount,
    p_payment_method: parsed.paymentMethod,
    p_stock_lines: stockPayload,
    p_stock_policy: parsed.stockPolicy,
  });

  if (!rpc.error && rpc.data && (rpc.data as { success?: boolean }).success) {
    const payload = rpc.data as { invoice_id: string; invoice_number: number; warnings?: StockWarning[] };
    const created = await db.from("mken_invoices").select("*").eq("id", payload.invoice_id).eq("tenant_slug", slug).maybeSingle();
    const createdAt = (created.data as { created_at?: string } | null)?.created_at || new Date().toISOString();
    const invoiceNumber = formatInvoiceNumber(Number(payload.invoice_number) || 1);
    const warnings = [...preWarnings, ...(Array.isArray(payload.warnings) ? payload.warnings : [])];
    const namedWarnings = warnings.map((warning) => ({
      ...warning,
      name: warning.name || stock.find((line) => line.itemId === warning.itemId)?.name,
    }));
    const qr = zatcaPhase1Tlv({
      sellerName: seller.sellerName,
      vatNumber: seller.vatNumber,
      timestamp: createdAt,
      totalAmount: totals.totalAmount,
      taxAmount: totals.taxAmount,
    });
    const items = withMeta(provisionalItems, {
      qr,
      sellerName: seller.sellerName,
      vatNumber: seller.vatNumber,
      invoiceNumber,
      vatRate,
      warnings: namedWarnings,
      paymentSplit: parsed.split,
    });
    await db
      .from("mken_invoices")
      .update({ items, updated_at: new Date().toISOString() })
      .eq("id", payload.invoice_id)
      .eq("tenant_slug", slug);
    const finalRow = await db.from("mken_invoices").select("*").eq("id", payload.invoice_id).eq("tenant_slug", slug).maybeSingle();
    const invoice = mapInvoiceRow((finalRow.data || created.data) as Parameters<typeof mapInvoiceRow>[0]);
    queueZatcaPhase2(invoice, slug, config);
    queueContactSync(slug, customerId, parsed.customerName, parsed.customerPhone);
    return { invoice, warnings: namedWarnings };
  }

  if (rpc.error && !missingRpc(rpc.error)) {
    return { error: rpc.error.message || "تعذّر إصدار الفاتورة", status: 500 };
  }
  if (!rpc.error && rpc.data && (rpc.data as { success?: boolean }).success === false) {
    const payload = rpc.data as { error?: string; warnings?: StockWarning[] };
    if (payload.error === "insufficient_stock") {
      return { error: "الكمية غير كافية في المخزون", status: 409, warnings: payload.warnings || [] };
    }
    return { error: "تعذّر إصدار الفاتورة", status: 409, warnings: payload.warnings || [] };
  }

  return fallbackSale(db, {
    slug,
    parsed,
    totals,
    stock,
    seller,
    vatRate,
    customerId,
    config,
    preWarnings,
  });
}

async function fallbackSale(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  input: {
    slug: string;
    parsed: { customerName: string; customerPhone: string; paymentMethod: string; stockPolicy: "reject" | "warn"; split: PaymentSplit | null };
    totals: { items: { name: string; qty: number; unitPrice: number; lineTotal: number; inventoryItemId?: string }[]; subtotal: number; discount: number; taxAmount: number; totalAmount: number };
    stock: StockLine[];
    seller: { sellerName: string; vatNumber: string };
    vatRate: number;
    customerId: string | null;
    config: unknown;
    preWarnings: StockWarning[];
  }
): Promise<{ invoice?: Invoice; warnings?: StockWarning[]; error?: string; status?: number }> {
  const warnings = input.parsed.stockPolicy === "warn" ? input.preWarnings : [];
  const toDeduct = input.stock.filter((line) => line.available >= line.qty);
  let seq = 1;
  const counted = await db
    .from("mken_invoices")
    .select("id", { count: "exact", head: true })
    .eq("tenant_slug", input.slug);
  if (!counted.error && typeof counted.count === "number") seq = counted.count + 1;

  let invoiceId = invoiceIdForTenant(input.slug, seq);
  const deducted: StockLine[] = [];
  for (const line of toDeduct) {
    const result = await deductLine(db, input.slug, line, invoiceId);
    if (!result.ok) {
      await restoreStock(db, input.slug, deducted, invoiceId);
      if (result.error === "insufficient_stock") {
        return {
          error: `الكمية غير كافية للصنف ${line.name}`,
          status: 409,
          warnings: [{ itemId: line.itemId, name: line.name, requested: line.qty, available: result.available ?? line.available }],
        };
      }
      return { error: "تعذّر خصم المخزون", status: 500 };
    }
    deducted.push(line);
  }

  const createdAt = new Date().toISOString();
  const invoiceNumber = formatInvoiceNumber(seq);
  const qr = zatcaPhase1Tlv({
    sellerName: input.seller.sellerName,
    vatNumber: input.seller.vatNumber,
    timestamp: createdAt,
    totalAmount: input.totals.totalAmount,
    taxAmount: input.totals.taxAmount,
  });
  const items = withMeta(lineItems(input.totals.items), {
    qr,
    sellerName: input.seller.sellerName,
    vatNumber: input.seller.vatNumber,
    invoiceNumber,
    vatRate: input.vatRate,
    warnings,
    paymentSplit: input.parsed.split,
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    const inserted = await db
      .from("mken_invoices")
      .insert({
        id: invoiceId,
        tenant_slug: input.slug,
        customer_id: input.customerId,
        customer_name: input.parsed.customerName,
        customer_phone: input.parsed.customerPhone || null,
        items,
        subtotal: input.totals.subtotal,
        tax_amount: input.totals.taxAmount,
        discount: input.totals.discount,
        total_amount: input.totals.totalAmount,
        payment_status: "paid",
        payment_method: input.parsed.paymentMethod,
        type: "invoice",
        created_at: createdAt,
        updated_at: createdAt,
      })
      .select("*");
    if (!inserted.error && inserted.data?.[0]) {
      const invoice = mapInvoiceRow(inserted.data[0] as Parameters<typeof mapInvoiceRow>[0]);
      queueZatcaPhase2(invoice, input.slug, input.config);
      queueContactSync(input.slug, input.customerId, input.parsed.customerName, input.parsed.customerPhone);
      return { invoice, warnings };
    }
    if (inserted.error?.code === "23505") {
      seq += 1;
      const previousId = invoiceId;
      invoiceId = invoiceIdForTenant(input.slug, seq);
      await db
        .from("mken_inventory_transactions")
        .update({ reference_id: invoiceId })
        .eq("tenant_slug", input.slug)
        .eq("reference_id", previousId);
      continue;
    }
    await restoreStock(db, input.slug, deducted, invoiceId);
    if (inserted.error && (inserted.error.code === "PGRST205" || /Could not find the table/i.test(inserted.error.message || ""))) {
      return { error: "جدول الفواتير غير مُنشأ في قاعدة البيانات", status: 409 };
    }
    return { error: inserted.error?.message || "تعذّر حفظ الفاتورة", status: 500 };
  }

  await restoreStock(db, input.slug, deducted, invoiceId);
  return { error: "تعذّر توليد رقم فاتورة فريد", status: 409 };
}

async function deductLine(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  slug: string,
  line: StockLine,
  referenceId: string
): Promise<{ ok: boolean; error?: string; available?: number }> {
  const rpc = await db.rpc("deduct_inventory_stock", {
    p_tenant: slug,
    p_item_id: line.itemId,
    p_quantity: line.qty,
    p_reference_id: referenceId,
  });
  if (!rpc.error) {
    const data = rpc.data as { success?: boolean; error?: string; available?: number } | null;
    if (data?.success) return { ok: true };
    return { ok: false, error: data?.error || "insufficient_stock", available: data?.available };
  }
  if (!missingRpc(rpc.error)) return { ok: false, error: rpc.error.message };

  const current = await db
    .from("mken_inventory_items")
    .select("quantity")
    .eq("tenant_slug", slug)
    .eq("id", line.itemId)
    .maybeSingle();
  if (current.error || !current.data) return { ok: false, error: "product_not_found" };
  const available = Number((current.data as { quantity?: number }).quantity) || 0;
  if (available < line.qty) return { ok: false, error: "insufficient_stock", available };
  const updated = await db
    .from("mken_inventory_items")
    .update({ quantity: available - line.qty, updated_at: new Date().toISOString() })
    .eq("tenant_slug", slug)
    .eq("id", line.itemId)
    .gte("quantity", line.qty)
    .select("id");
  if (updated.error || !updated.data?.length) return { ok: false, error: "insufficient_stock", available };
  await db.from("mken_inventory_transactions").insert({
    tenant_slug: slug,
    item_id: line.itemId,
    type: "stock-out",
    quantity: line.qty,
    reference_id: referenceId,
    notes: "فاتورة مبيعات",
  });
  return { ok: true };
}
