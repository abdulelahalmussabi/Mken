import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { importInventoryRows, type InventoryUpdate } from "@/lib/mken/inventory";

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = await request.json();
    const rows = Array.isArray(body?.rows) ? body.rows : null;
    if (!rows || rows.length === 0) {
      return NextResponse.json({ success: false, message: "لا توجد صفوف للاستيراد" }, { status: 400 });
    }
    if (rows.length > 500) {
      return NextResponse.json({ success: false, message: "الحد الأقصى 500 صنف في كل عملية استيراد" }, { status: 400 });
    }

    const updates: InventoryUpdate[] = rows.map((row: Record<string, unknown>) => ({
      name: typeof row.name === "string" ? row.name : "",
      sku: typeof row.sku === "string" ? row.sku : "",
      barcode: typeof row.barcode === "string" ? row.barcode : "",
      costPrice: Number(row.cost ?? row.costPrice) || 0,
      sellPrice: Number(row.price ?? row.sellPrice) || 0,
      quantity: Number(row.qty ?? row.quantity) || 0,
      minStockAlert: Number(row.lowStock ?? row.low_stock ?? row.minStockAlert) || 0,
    }));

    const { created, errors } = await importInventoryRows(scope.slug, updates);
    if (created.length === 0) {
      return NextResponse.json(
        { success: false, message: errors[0]?.message || "تعذّر استيراد الأصناف", errors },
        { status: 400 }
      );
    }
    return NextResponse.json({ success: true, created: created.length, items: created, errors });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
