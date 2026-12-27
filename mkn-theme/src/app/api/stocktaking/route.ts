import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  loadTenantFinance,
  makeId,
  roundMoney,
  saveTenantFinance,
  type StocktakeLine,
  type StocktakeSession,
} from "@/lib/mken/finance";
import { fetchInventory } from "@/lib/mken/inventory";
import { getTenantDb } from "@/lib/mken/tenant";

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
    inventory: invRes.items || [],
    itemUnits: finance.itemUnits,
    stocktakes: finance.stocktakes,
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
    const mode = body.mode === "partial" ? "partial" : "full";
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 400) : "";
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      return NextResponse.json(
        { success: false, message: "أدخل صنفاً واحداً على الأقل لإتمام الجرد" },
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
    const db = getTenantDb();
    if (!db) {
      return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 503 });
    }

    const lines: StocktakeLine[] = [];
    for (const raw of rawLines) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const inventoryItemId = typeof rec.inventoryItemId === "string" ? rec.inventoryItemId.trim() : "";
      const actualQty = Number(rec.actualQty);
      const reason = typeof rec.reason === "string" ? rec.reason.trim() : "";

      const item = invMap.get(inventoryItemId);
      if (!item) {
        return NextResponse.json(
          { success: false, message: "أحد أصناف الجرد غير موجود في المخزون" },
          { status: 400 }
        );
      }
      if (!Number.isFinite(actualQty) || actualQty < 0) {
        return NextResponse.json(
          { success: false, message: "الكمية الفعلية يجب أن تكون رقماً غير سالب" },
          { status: 400 }
        );
      }

      const bookQty = roundMoney(item.quantity);
      const counted = roundMoney(actualQty);
      const varianceQty = roundMoney(counted - bookQty);
      const varianceValue = roundMoney(varianceQty * item.costPrice);

      if (varianceQty !== 0) {
        const { error: updErr } = await db
          .from("mken_inventory_items")
          .update({ quantity: counted, updated_at: new Date().toISOString() })
          .eq("tenant_slug", scope.slug)
          .eq("id", inventoryItemId);
        if (updErr) {
          return NextResponse.json(
            { success: false, message: `تعذّر اعتماد رصيد الجرد: ${updErr.message}` },
            { status: 500 }
          );
        }
      }

      lines.push({
        inventoryItemId,
        itemName: item.name,
        unit: finance.itemUnits[inventoryItemId] || "حبة",
        bookQty,
        actualQty: counted,
        varianceQty,
        unitCost: item.costPrice,
        varianceValue,
        reason: reason || (varianceQty < 0 ? "هدر تشغيل / عجز" : varianceQty > 0 ? "فائض جرد" : "مطابق"),
      });
    }

    const totalVarianceValue = roundMoney(lines.reduce((s, l) => s + l.varianceValue, 0));
    const session: StocktakeSession = {
      id: makeId("stk"),
      mode,
      createdAt: new Date().toISOString(),
      createdBy: scope.session?.email || "الإدارة",
      lines,
      totalVarianceValue,
      notes,
    };

    const saved = await saveTenantFinance(scope.slug, {
      ...finance,
      stocktakes: [session, ...finance.stocktakes].slice(0, 200),
    });
    if (!saved.ok) {
      return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, stocktake: session }, { status: 201 });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
