import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  loadTenantFinance,
  makeId,
  roundMoney,
  saveTenantFinance,
  type PurchaseInvoice,
  type PurchaseLine,
  type PurchasePaymentMethod,
} from "@/lib/mken/finance";
import { fetchInventory } from "@/lib/mken/inventory";
import { getTenantDb } from "@/lib/mken/tenant";

const VALID_METHODS: PurchasePaymentMethod[] = ["cash", "transfer", "credit"];

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const [{ finance, error }, invRes] = await Promise.all([
    loadTenantFinance(scope.slug),
    fetchInventory(scope.slug),
  ]);
  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    suppliers: finance.suppliers,
    purchases: finance.purchases,
    inventory: invRes.items || [],
    itemUnits: finance.itemUnits,
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const supplierName = typeof body.supplierName === "string" ? body.supplierName.trim() : "";
    if (!supplierName) {
      return NextResponse.json({ success: false, message: "اسم المورد مطلوب" }, { status: 400 });
    }

    const paymentMethod = VALID_METHODS.includes(body.paymentMethod as PurchasePaymentMethod)
      ? (body.paymentMethod as PurchasePaymentMethod)
      : "cash";
    const includeVat = body.includeVat !== false;
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 400) : "";
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, message: "أضف صنفاً واحداً على الأقل لفاتورة المشتريات" },
        { status: 400 }
      );
    }

    const [{ finance, error }, invRes] = await Promise.all([
      loadTenantFinance(scope.slug),
      fetchInventory(scope.slug),
    ]);
    if (error) {
      return NextResponse.json({ success: false, message: error }, { status: 500 });
    }

    const invMap = new Map((invRes.items || []).map((i) => [i.id, i]));
    const lines: PurchaseLine[] = [];

    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const inventoryItemId = typeof rec.inventoryItemId === "string" ? rec.inventoryItemId.trim() : "";
      const qty = Number(rec.qty);
      const unitCost = Number(rec.unitCost);
      if (!inventoryItemId || !invMap.has(inventoryItemId)) {
        return NextResponse.json(
          { success: false, message: "صنف المخزون المحدد غير موجود في المنشأة" },
          { status: 400 }
        );
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        return NextResponse.json(
          { success: false, message: "الكمية يجب أن تكون رقماً أكبر من صفر" },
          { status: 400 }
        );
      }
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        return NextResponse.json(
          { success: false, message: "سعر التكلفة يجب أن يكون رقماً غير سالب" },
          { status: 400 }
        );
      }
      const item = invMap.get(inventoryItemId)!;
      lines.push({
        inventoryItemId,
        itemName: item.name,
        qty: roundMoney(qty),
        unitCost: roundMoney(unitCost),
        lineTotal: roundMoney(qty * unitCost),
      });
    }

    if (lines.length === 0) {
      return NextResponse.json({ success: false, message: "لا توجد بنود صالحة" }, { status: 400 });
    }

    const db = getTenantDb();
    if (!db) {
      return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 503 });
    }

    // Increment inventory stock & update cost_price
    for (const line of lines) {
      const current = invMap.get(line.inventoryItemId)!;
      const nextQty = roundMoney(current.quantity + line.qty);
      const { error: updErr } = await db
        .from("mken_inventory_items")
        .update({
          quantity: nextQty,
          cost_price: line.unitCost,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_slug", scope.slug)
        .eq("id", line.inventoryItemId);
      if (updErr) {
        return NextResponse.json(
          { success: false, message: `تعذّر تحديث المخزون: ${updErr.message}` },
          { status: 500 }
        );
      }
      current.quantity = nextQty;
      current.costPrice = line.unitCost;
    }

    const subtotal = roundMoney(lines.reduce((s, l) => s + l.lineTotal, 0));
    const vatAmount = includeVat ? roundMoney(subtotal * 0.15) : 0;
    const total = roundMoney(subtotal + vatAmount);
    const nextSeq = finance.purchases.length + 1;
    const invoiceNumber = `PUR-${String(nextSeq).padStart(5, "0")}`;

    const purchase: PurchaseInvoice = {
      id: makeId("pur"),
      invoiceNumber,
      supplierName,
      paymentMethod,
      items: lines,
      subtotal,
      vatAmount,
      total,
      notes,
      createdAt: new Date().toISOString(),
    };

    const supplierExists = finance.suppliers.some(
      (s) => s.name.trim().toLowerCase() === supplierName.toLowerCase()
    );
    const nextSuppliers = supplierExists
      ? finance.suppliers
      : [
          {
            id: makeId("sup"),
            name: supplierName,
            phone: typeof body.supplierPhone === "string" ? body.supplierPhone.trim() : "",
          },
          ...finance.suppliers,
        ];

    const nextFinance = {
      ...finance,
      suppliers: nextSuppliers,
      purchases: [purchase, ...finance.purchases].slice(0, 500),
    };

    const saved = await saveTenantFinance(scope.slug, nextFinance);
    if (!saved.ok) {
      return NextResponse.json(
        { success: false, message: saved.error || "تعذّر حفظ فاتورة المشتريات" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, purchase }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
