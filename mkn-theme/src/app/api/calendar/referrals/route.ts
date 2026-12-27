import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { normalizeReferralCode } from "@/lib/calendar/hospitality-engine";
import { getMerchantReferralAndSyncSummary } from "@/lib/calendar/hospitality-service";

/**
 * Merchant-isolated referral codes & system-calculated attribution summary.
 * GET    /api/calendar/referrals?days=30 — list codes + counts (source, period, lastSyncAt)
 * POST   /api/calendar/referrals         — create referral code (discount/commission default to none/0)
 * DELETE /api/calendar/referrals         — revoke referral code within merchant tenant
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
  const days = Number(url.searchParams.get("days") || 30);

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }
  const [codesRes, summary] = await Promise.all([
    db
      .from("cal_referral_codes")
      .select(
        "id, resource_id, code, label, discount_type, discount_value, commission_percent, is_active, expires_at, revoked_at, created_at"
      )
      .eq("tenant_id", scope.slug)
      .order("created_at", { ascending: false }),
    getMerchantReferralAndSyncSummary(scope.slug, Number.isFinite(days) ? days : 30),
  ]);

  return NextResponse.json({
    success: true,
    codes: codesRes.data || [],
    attribution: summary,
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const code = normalizeReferralCode(String(body.code || ""));
  if (!code) {
    return NextResponse.json(
      { success: false, message: "كود الإحالة يجب أن يكون 2-64 حرفاً إنجليزياً أو رقماً" },
      { status: 400 }
    );
  }

  const discountType =
    body.discountType === "percent" || body.discountType === "fixed" ? body.discountType : "none";
  const discountValue =
    discountType === "none" ? 0 : Math.max(0, Number(body.discountValue || 0));
  const commissionPercent = Math.min(100, Math.max(0, Number(body.commissionPercent || 0)));

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }
  const { data, error } = await db
    .from("cal_referral_codes")
    .insert({
      tenant_id: scope.slug,
      resource_id: body.resourceId ? String(body.resourceId) : null,
      code,
      label: body.label ? String(body.label).trim().slice(0, 120) : null,
      discount_type: discountType,
      discount_value: discountValue,
      commission_percent: commissionPercent,
      is_active: true,
      expires_at: body.expiresAt ? String(body.expiresAt) : null,
    })
    .select("id, code, discount_type, discount_value, commission_percent, expires_at")
    .single();

  if (error || !data) {
    const dup = error?.code === "23505";
    return NextResponse.json(
      { success: false, message: dup ? "كود الإحالة مستخدم بالفعل" : error?.message || "تعذّر الحفظ" },
      { status: dup ? 409 : 500 }
    );
  }

  return NextResponse.json({
    success: true,
    referral: data,
    bookingPath: `/book/${encodeURIComponent(scope.slug)}?ref=${encodeURIComponent(code)}`,
  });
}

export async function DELETE(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const code = normalizeReferralCode(String(body.code || ""));
  if (!code) {
    return NextResponse.json({ success: false, message: "كود الإحالة مطلوب" }, { status: 400 });
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }
  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from("cal_referral_codes")
    .update({ is_active: false, revoked_at: nowIso, updated_at: nowIso })
    .eq("tenant_id", scope.slug)
    .eq("code", code)
    .select("id, code")
    .maybeSingle();

  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ success: false, message: "الكود غير موجود" }, { status: 404 });
  return NextResponse.json({ success: true, revoked: data });
}
