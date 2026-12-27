import { createRequire } from "node:module";
import { createSessionToken, type AdminSession } from "@/lib/auth/session";
import { pinAdminSessionToBoundHost, resolveBoundTenant } from "@/lib/mken/bound-host";
import { getServiceRoleDb, TENANT_TABLE } from "@/lib/mken/tenant";
import { baseSlugFromBusinessName, isBlockedTenantSlug, nextSlugCandidate } from "@/lib/mken/trial-slug";
import { createClientServer } from "@/lib/supabase/server";

type TrialModule = {
  TRIAL_DAYS: number;
  trialEndDate: (from?: Date) => Date;
  buildTrialTenantConfig: (opts: {
    businessName?: string;
    phone?: string;
    activityId?: string;
    trialEndsAt?: string;
    planId?: string;
  }) => Record<string, unknown>;
};

function trialModule(): TrialModule {
  const require = createRequire(import.meta.url);
  return require("../../server/platform/_lib/trial-subscription.js") as TrialModule;
}

export interface StartTrialResult {
  ok: boolean;
  status: number;
  message?: string;
  slug?: string;
  redirect?: string;
  adminSession?: boolean;
  token?: string | null;
  created?: boolean;
}

function metaString(meta: Record<string, unknown>, key: string): string {
  const value = meta[key];
  return typeof value === "string" ? value.trim() : "";
}

async function slugIsTaken(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  slug: string
): Promise<boolean> {
  const { data, error } = await db.from(TENANT_TABLE).select("tenant_slug").eq("tenant_slug", slug).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function startTrialForCurrentUser(request: Request): Promise<StartTrialResult> {
  const db = getServiceRoleDb();
  if (!db) return { ok: false, status: 503, message: "قاعدة البيانات غير مهيأة على الخادم" };

  let user: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null = null;
  try {
    const supabase = await createClientServer();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) user = data.user;
  } catch {
    // Fallback to Authorization Bearer token below.
  }

  if (!user) {
    const authHeader = request.headers.get("authorization") || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      const verified = await db.auth.getUser(match[1].trim());
      if (!verified.error && verified.data.user) {
        user = verified.data.user;
      }
    }
  }

  if (!user) {
    return { ok: false, status: 401, message: "يرجى تسجيل الدخول قبل إنشاء المتجر" };
  }
  if (!user.email) {
    return { ok: false, status: 400, message: "الحساب بلا بريد إلكتروني مؤكد" };
  }

  let bodyActivityId = "";
  let bodyPlanId = "";
  try {
    const cloned = await request.clone().json().catch(() => null);
    if (cloned && typeof cloned.activityId === "string") {
      bodyActivityId = cloned.activityId.trim();
    }
    if (cloned && typeof cloned.planId === "string") {
      bodyPlanId = cloned.planId.trim().toLowerCase();
    }
  } catch {
    // Empty body is fine.
  }

  const existing = await db
    .from(TENANT_TABLE)
    .select("tenant_slug")
    .eq("owner_id", user.id)
    .limit(1)
    .maybeSingle();
  if (existing.error) {
    return { ok: false, status: 500, message: existing.error.message };
  }

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const requestedPlanId = (bodyPlanId || metaString(meta, "plan_id")).trim().toLowerCase();
  const isSaverSignup =
    requestedPlanId === "saver" ||
    requestedPlanId === "lite" ||
    requestedPlanId === "basic" ||
    requestedPlanId === "starter";

  let slug = (existing.data as { tenant_slug?: string } | null)?.tenant_slug || "";
  let created = false;
  if (!slug) {
    const businessName = metaString(meta, "business_name") || metaString(meta, "full_name") || "منشأتي";
    const phone = metaString(meta, "phone") || "966500000000";
    const activityId = bodyActivityId || metaString(meta, "activity_id") || "tech-digital";
    const trial = trialModule();
    const now = new Date();
    const trialEnd = trial.trialEndDate(now);
    const base = baseSlugFromBusinessName(businessName, user.id);
    const taken = new Set<string>();
    slug = base;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (isBlockedTenantSlug(slug) || (await slugIsTaken(db, slug))) {
        taken.add(slug);
        slug = nextSlugCandidate(base, taken);
        continue;
      }
      break;
    }
    if (isBlockedTenantSlug(slug) || (await slugIsTaken(db, slug))) {
      return { ok: false, status: 409, message: "تعذّر اختيار رابط للمتجر. حاول مرة أخرى." };
    }

    const configData = trial.buildTrialTenantConfig({
      businessName,
      phone,
      activityId,
      trialEndsAt: trialEnd.toISOString(),
      planId: isSaverSignup ? "saver" : undefined,
    });
    const insertObj = {
      tenant_slug: slug,
      owner_id: user.id,
      business_name: businessName,
      email: user.email.trim(),
      phone,
      subscription_start: now.toISOString(),
      subscription_end: trialEnd.toISOString(),
      config_data: configData,
      subscription_status: "trial",
      subscription_tier: isSaverSignup ? "saver" : "growth",
    };
    let inserted = await db.from(TENANT_TABLE).insert(insertObj).select("tenant_slug").maybeSingle();
    if (inserted.error && (inserted.error.code === "42703" || /column/i.test(inserted.error.message || ""))) {
      const { subscription_tier: _tier, subscription_start: _start, ...fallback } = insertObj;
      inserted = await db.from(TENANT_TABLE).insert(fallback).select("tenant_slug").maybeSingle();
    }
    if (inserted.error) {
      if (inserted.error.code === "23505") {
        const again = await db.from(TENANT_TABLE).select("tenant_slug").eq("owner_id", user.id).limit(1).maybeSingle();
        slug = (again.data as { tenant_slug?: string } | null)?.tenant_slug || "";
        if (!slug) return { ok: false, status: 409, message: "رابط المتجر محجوز. حاول مرة أخرى." };
      } else {
        return { ok: false, status: 500, message: inserted.error.message };
      }
    } else {
      created = true;
    }
  }

  const session: AdminSession = { email: user.email.trim().toLowerCase(), role: "client", clientSlug: slug };
  const bound = await resolveBoundTenant(request);
  const pinned = pinAdminSessionToBoundHost(session, bound);
  const targetAdminPath = isSaverSignup ? "/admin/interface" : "/admin/sales";
  const loginRedirect = `/admin/login?from=${targetAdminPath}`;
  if (!pinned) {
    return {
      ok: true,
      status: 200,
      slug,
      created,
      adminSession: false,
      redirect: loginRedirect,
      message: isSaverSignup
        ? "تم تجهيز صفحتك التعريفية (باقة «صفحة ويب»). سجّل الدخول لتعديل المحتوى."
        : "تم تجهيز المتجر. سجّل الدخول للوحة المبيعات.",
    };
  }
  const token = await createSessionToken(pinned);
  return {
    ok: true,
    status: 200,
    slug,
    created,
    adminSession: Boolean(token),
    token,
    redirect: token ? targetAdminPath : loginRedirect,
    message: isSaverSignup
      ? "تم تجهيز صفحتك التعريفية في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية)"
      : created
        ? "بدأت تجربتك المجانية لمدة 14 يوماً"
        : "متجرك جاهز",
  };
}
