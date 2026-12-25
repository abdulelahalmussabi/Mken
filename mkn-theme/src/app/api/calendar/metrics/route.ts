import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getCalendarMetrics } from "@/lib/calendar/service";

/**
 * GET /api/calendar/metrics?days=30
 * System-calculated merchant booking metrics (source, period, lastSyncAt, totals, rates).
 * Strictly isolated per merchant via resolveTenantScope (fail-closed).
 */
export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const url = new URL(request.url);
  const rawDays = Number(url.searchParams.get("days") || 30);
  const periodDays = Number.isFinite(rawDays) ? Math.max(1, Math.min(365, Math.floor(rawDays))) : 30;

  const { metrics, error } = await getCalendarMetrics(scope.slug, periodDays);
  if (error) {
    return NextResponse.json({ success: false, message: error, metrics }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    metrics,
  });
}
