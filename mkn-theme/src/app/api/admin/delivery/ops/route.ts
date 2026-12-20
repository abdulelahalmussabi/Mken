import { NextResponse } from "next/server";
import { readAdminSession } from "@/lib/auth/session";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  executeSuperAdminDeliveryAction,
  fetchSuperAdminDeliveryOps,
} from "@/lib/mken/ronaq-delivery-service";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function requirePlatformSuperAdmin(request: Request) {
  const bound = await resolveBoundTenant(request);
  if (bound) {
    return { ok: false as const, status: 403, message: "لوحة عمليات مكّن غير متاحة على نطاق المنشأة" };
  }
  const session = await readAdminSession();
  if (!session) {
    return { ok: false as const, status: 401, message: "الجلسة منتهية، يرجى تسجيل الدخول" };
  }
  if (session.role !== "super") {
    return { ok: false as const, status: 403, message: "هذه الواجهة مخصصة لفريق عمليات مكّن فقط" };
  }
  return { ok: true as const, session };
}

export async function GET(request: Request) {
  const auth = await requirePlatformSuperAdmin(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  const url = new URL(request.url);
  const tenantFilter = str(url.searchParams.get("tenant"));
  const result = await fetchSuperAdminDeliveryOps({ tenantFilter: tenantFilter || undefined });
  if (result.error) {
    return NextResponse.json({ success: false, message: result.error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tableMissing: result.tableMissing === true,
    tasks: result.tasks,
    stuckAlerts: result.stuckAlerts,
    auditLogs: result.auditLogs,
  });
}

export async function POST(request: Request) {
  const auth = await requirePlatformSuperAdmin(request);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const action = str(body.action);
  if (action !== "retry" && action !== "cancel") {
    return NextResponse.json({ success: false, message: "الإجراء يجب أن يكون retry أو cancel" }, { status: 400 });
  }

  const tenantSlug = str(body.tenantSlug);
  const taskId = str(body.taskId);
  const reason = str(body.reason);
  if (!tenantSlug || !taskId) {
    return NextResponse.json({ success: false, message: "tenantSlug و taskId مطلوبان" }, { status: 400 });
  }

  const res = await executeSuperAdminDeliveryAction(
    { email: auth.session.email, role: auth.session.role },
    { tenantSlug, taskId, action, reason }
  );

  return NextResponse.json(
    {
      success: res.ok,
      task: res.task,
      message: res.error || (action === "retry" ? "تمت إعادة المحاولة وتسجيلها في سجل التدقيق" : "تم إلغاء المهمة وتسجيلها في سجل التدقيق"),
    },
    { status: res.ok ? 200 : res.status || 400 }
  );
}
