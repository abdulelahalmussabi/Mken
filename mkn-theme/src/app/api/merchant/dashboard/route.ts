import { NextResponse } from "next/server";
import { resolveTenantScope } from "@/lib/auth/scope";
import { parseDashboardPeriod } from "@/lib/mken/merchant-dashboard";
import { loadMerchantDashboard, updateMerchantHomeFlag } from "@/lib/mken/merchant-dashboard-data";

export const dynamic = "force-dynamic";

function denied(scope: { status?: number; message?: string }) {
  return NextResponse.json(
    { success: false, message: scope.message || "تعذّر فتح لوحة اليوم" },
    { status: scope.status || 400, headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) return denied(scope);

  const raw = new URL(request.url).searchParams.get("period");
  const period = raw ? parseDashboardPeriod(raw) : "today";
  if (!period) {
    return NextResponse.json(
      { success: false, message: "الفترة غير معروفة. استخدم today أو 7d أو month." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const payload = await loadMerchantDashboard({
    slug: scope.slug,
    period,
    view: scope.session?.access === "sales" ? "sales" : "owner",
  });
  if ("status" in payload) {
    return NextResponse.json(
      { success: false, message: payload.message },
      { status: payload.status, headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) return denied(scope);
  if (scope.session?.access === "sales") {
    return NextResponse.json(
      { success: false, message: "هذه الخطوة لصاحب المنشأة" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: { action?: unknown };
  try {
    body = (await request.json()) as { action?: unknown };
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
  const action = body.action === "dismiss-checklist" || body.action === "share-booking-link" ? body.action : null;
  if (!action) {
    return NextResponse.json({ success: false, message: "إجراء غير معروف" }, { status: 400 });
  }

  const saved = await updateMerchantHomeFlag(scope.slug, action);
  if (!saved.ok) {
    return NextResponse.json({ success: false, message: saved.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, action });
}
