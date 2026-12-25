import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { fetchMerchantDeliveryOverview } from "@/lib/mken/ronaq-delivery-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "orders");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }

  const url = new URL(request.url);
  const daysParam = Number(url.searchParams.get("days") || "30");
  const days = Number.isFinite(daysParam) ? daysParam : 30;

  const overview = await fetchMerchantDeliveryOverview(scope.slug, { days });
  if (overview.error) {
    return NextResponse.json({ success: false, message: overview.error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    tableMissing: overview.tableMissing === true,
    tasks: overview.tasks,
    ledger: overview.ledger,
    metrics: overview.metrics,
    alertsCount: overview.alertsCount,
  });
}
