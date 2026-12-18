import { NextResponse } from "next/server";
import { resolveTenantScope } from "@/lib/auth/scope";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import { getServiceRoleDb, getTenantDb } from "@/lib/mken/tenant";
import {
  chargeSavedCardTokenForTenant,
  fetchMoyasarPayment,
  getPublicBillingSnapshot,
  parseSaaSPlanMonths,
  processSaaSBillingPayment,
} from "@/lib/mken/moyasar-billing";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json({ success: false, message: scope.message }, { status: scope.status || 400 });
  }

  const serviceDb = getServiceRoleDb();
  const db = serviceDb || getTenantDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }

  const snapshot = await getPublicBillingSnapshot(db, serviceDb, scope.slug);
  return NextResponse.json({ success: true, billing: snapshot });
}

export async function POST(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug || !scope.session) {
    return NextResponse.json({ success: false, message: scope.message }, { status: scope.status || 400 });
  }

  const serviceDb = getServiceRoleDb();
  const db = serviceDb || getTenantDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const action = str(body.action);

  if (action === "confirm_payment") {
    const paymentId = str(body.paymentId);
    if (!paymentId) {
      return NextResponse.json({ success: false, message: "معرّف الدفعة مطلوب" }, { status: 400 });
    }

    const verified = await fetchMoyasarPayment(paymentId);
    if (verified.error || !verified.payment) {
      return NextResponse.json(
        { success: false, message: verified.error || "تعذّر التحقق من الدفعة عبر Moyasar" },
        { status: 400 }
      );
    }

    const payment = verified.payment;
    const metadata = payment.metadata || {};
    if (str(metadata.type) !== "saas_billing") {
      return NextResponse.json({ success: false, message: "نوع الدفعة غير مخصص للاشتراكات" }, { status: 400 });
    }
    const paymentSlug = canonicalTenantSlug(str(metadata.tenant_slug));
    if (paymentSlug !== scope.slug) {
      return NextResponse.json({ success: false, message: "هذه الدفعة تخص منشأة أخرى" }, { status: 403 });
    }

    const processed = await processSaaSBillingPayment(db, serviceDb, payment);
    const snapshot = await getPublicBillingSnapshot(db, serviceDb, scope.slug);
    return NextResponse.json(
      {
        success: processed.status < 400 && payment.status !== "failed",
        paymentStatus: payment.status || "unknown",
        ...processed.body,
        billing: snapshot,
      },
      { status: processed.status }
    );
  }

  if (action === "renew_with_token") {
    const origin = new URL(request.url).origin;
    const charged = await chargeSavedCardTokenForTenant(db, serviceDb, scope.slug, body.months, origin, {
      planId: str(body.planId) || str(body.plan) || undefined,
      billingCycle: body.billingCycle,
      includeCustomDomain:
        typeof body.includeCustomDomain === "boolean" ? body.includeCustomDomain : undefined,
    });
    const snapshot = await getPublicBillingSnapshot(db, serviceDb, scope.slug);
    if (!charged.ok) {
      return NextResponse.json(
        {
          success: false,
          message: charged.error || "فشلت دورة التجديد بالتوكن",
          paymentId: charged.paymentId || null,
          billing: snapshot,
        },
        { status: charged.statusCode }
      );
    }
    return NextResponse.json({
      success: true,
      message: "تم تنفيذ دورة التجديد بالتوكن بنجاح",
      paymentId: charged.paymentId || null,
      ...charged.result,
      billing: snapshot,
    });
  }

  if (action === "set_auto_renew") {
    if (!serviceDb) {
      return NextResponse.json({ success: false, message: "مفتاح الخدمة غير مهيأ" }, { status: 500 });
    }
    const updateData: Record<string, unknown> = {
      auto_renew: Boolean(body.autoRenew),
      updated_at: new Date().toISOString(),
    };
    const parsedMonths = parseSaaSPlanMonths(body.planMonths);
    if (parsedMonths) updateData.plan_months = parsedMonths;

    await serviceDb
      .from("mken_saas_payment_methods")
      .update(updateData)
      .eq("tenant_slug", scope.slug);

    const snapshot = await getPublicBillingSnapshot(db, serviceDb, scope.slug);
    return NextResponse.json({ success: true, billing: snapshot });
  }

  if (action === "remove_card") {
    if (!serviceDb) {
      return NextResponse.json({ success: false, message: "مفتاح الخدمة غير مهيأ" }, { status: 500 });
    }
    await serviceDb.from("mken_saas_payment_methods").delete().eq("tenant_slug", scope.slug);
    const snapshot = await getPublicBillingSnapshot(db, serviceDb, scope.slug);
    return NextResponse.json({ success: true, message: "تم حذف البطاقة المحفوظة", billing: snapshot });
  }

  return NextResponse.json({ success: false, message: "الإجراء المطلوب غير مدعوم" }, { status: 400 });
}
