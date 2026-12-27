import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { fetchTenantCatalog } from "@/lib/mken/catalog";
import {
  loadTenantFinance,
  roundMoney,
  saveTenantFinance,
  type BomLine,
} from "@/lib/mken/finance";
import { fetchInventory } from "@/lib/mken/inventory";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const [{ finance, error }, invRes, catRes] = await Promise.all([
    loadTenantFinance(scope.slug),
    fetchInventory(scope.slug),
    fetchTenantCatalog(scope.slug),
  ]);
  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  const enabledServices = (catRes.catalog?.services || [])
    .filter((s) => s.enabled)
    .map((s) => ({
      id: s.id,
      title: s.overrides.title || s.title,
      activityId: s.activityId,
    }));

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    itemUnits: finance.itemUnits,
    serviceBom: finance.serviceBom,
    inventory: invRes.items || [],
    services: enabledServices,
  });
}

export async function PUT(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const { finance, error } = await loadTenantFinance(scope.slug);
    if (error) {
      return NextResponse.json({ success: false, message: error }, { status: 500 });
    }

    const nextUnits = { ...finance.itemUnits };
    if (body.itemUnits && typeof body.itemUnits === "object" && !Array.isArray(body.itemUnits)) {
      for (const [itemId, rawUnit] of Object.entries(body.itemUnits as Record<string, unknown>)) {
        if (typeof rawUnit === "string" && rawUnit.trim()) {
          nextUnits[itemId] = rawUnit.trim().slice(0, 24);
        }
      }
    }

    const nextBom: Record<string, BomLine[]> = { ...finance.serviceBom };
    if (body.serviceBom && typeof body.serviceBom === "object" && !Array.isArray(body.serviceBom)) {
      for (const [serviceId, rawList] of Object.entries(body.serviceBom as Record<string, unknown>)) {
        if (!Array.isArray(rawList)) continue;
        const clean: BomLine[] = [];
        for (const entry of rawList) {
          if (!entry || typeof entry !== "object") continue;
          const rec = entry as Record<string, unknown>;
          const inventoryItemId = typeof rec.inventoryItemId === "string" ? rec.inventoryItemId.trim() : "";
          const qtyPerService = Number(rec.qtyPerService);
          if (inventoryItemId && Number.isFinite(qtyPerService) && qtyPerService > 0) {
            clean.push({ inventoryItemId, qtyPerService: roundMoney(qtyPerService) });
          }
        }
        nextBom[serviceId] = clean;
      }
    }

    const saved = await saveTenantFinance(scope.slug, {
      ...finance,
      itemUnits: nextUnits,
      serviceBom: nextBom,
    });
    if (!saved.ok) {
      return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      itemUnits: nextUnits,
      serviceBom: nextBom,
    });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
