import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { canAccessQueueStaffAdmin } from "@/lib/mken/queue-staff";
import {
  clearTenantMoyasarKeys,
  fetchPublicTenantMoyasarConfig,
  saveTenantMoyasarKeys,
  testTenantMoyasarConnection,
} from "@/lib/mken/moyasar-tenant";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "payments");
  if (!scope.slug || !scope.session) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }
  if (!canAccessQueueStaffAdmin(scope.session)) {
    return NextResponse.json(
      { success: false, message: "إعدادات بوابة الدفع متاحة لمدير المنشأة فقط" },
      { status: 403 }
    );
  }

  const origin = new URL(request.url).origin;
  const result = await fetchPublicTenantMoyasarConfig(scope.slug, origin);
  if (result.error || !result.config) {
    return NextResponse.json(
      { success: false, message: result.error || "تعذّر قراءة إعدادات بوابة الدفع" },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, payments: result.config });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "payments");
  if (!scope.slug || !scope.session) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }
  if (!canAccessQueueStaffAdmin(scope.session)) {
    return NextResponse.json(
      { success: false, message: "إعدادات بوابة الدفع متاحة لمدير المنشأة فقط" },
      { status: 403 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const origin = new URL(request.url).origin;
  const action = str(body.action) || "save";

  if (action === "test") {
    const testResult = await testTenantMoyasarConnection(
      scope.slug,
      str(body.secretKey) || undefined
    );
    return NextResponse.json(
      {
        success: testResult.ok,
        ok: testResult.ok,
        mode: testResult.mode,
        message: testResult.message,
      },
      { status: testResult.ok ? 200 : testResult.status }
    );
  }

  if (action === "clear") {
    const cleared = await clearTenantMoyasarKeys(scope.slug, origin);
    if (cleared.error || !cleared.config) {
      return NextResponse.json(
        { success: false, message: cleared.error || "تعذّر مسح المفاتيح" },
        { status: cleared.status || 500 }
      );
    }
    return NextResponse.json({
      success: true,
      message: "تم مسح مفاتيح المنشأة والعودة إلى مفتاح المنصة الافتراضي",
      payments: cleared.config,
    });
  }

  if (action === "save") {
    const saved = await saveTenantMoyasarKeys(
      scope.slug,
      {
        publishableKey: str(body.publishableKey),
        secretKey: str(body.secretKey),
        webhookSecret: str(body.webhookSecret),
      },
      origin
    );
    if (saved.error || !saved.config) {
      return NextResponse.json(
        { success: false, message: saved.error || "تعذّر حفظ المفاتيح" },
        { status: saved.status || 400 }
      );
    }
    return NextResponse.json({
      success: true,
      message: "تم حفظ مفاتيح ميسر مشفّرة بنجاح",
      payments: saved.config,
    });
  }

  return NextResponse.json({ success: false, message: "الإجراء المطلوب غير مدعوم" }, { status: 400 });
}
