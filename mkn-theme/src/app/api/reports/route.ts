import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { buildFinancialReport, type ReportPeriod } from "@/lib/mken/finance";

const VALID_PERIODS: ReportPeriod[] = ["today", "7d", "month", "all"];

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const rawPeriod = new URL(request.url).searchParams.get("period") || "month";
  const period: ReportPeriod = VALID_PERIODS.includes(rawPeriod as ReportPeriod)
    ? (rawPeriod as ReportPeriod)
    : "month";

  const { report, error } = await buildFinancialReport(scope.slug, period);
  if (error || !report) {
    return NextResponse.json(
      { success: false, message: error || "تعذّر إعداد التقرير المالي" },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    report,
  });
}
