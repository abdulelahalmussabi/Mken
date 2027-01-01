import type { SupabaseClient } from "@supabase/supabase-js";
import { readAdminSession, type AdminSession } from "@/lib/auth/session";
import {
  isGrantablePlatformWaCapability,
  isPlatformWaCapability,
  PLATFORM_WA_CAMPAIGN_APPROVE,
  type PlatformWaAnyCapability,
} from "@/lib/auth/platform-whatsapp-capabilities";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { canonicalTenantSlug, getServiceRoleDb, TENANT_TABLE } from "@/lib/mken/tenant";
import {
  assertPlatformWhatsappPinAllowsDisconnect,
  assertPlatformWhatsappPinForSave,
  evaluateConnectionState,
  isMissingRelationError,
} from "@/lib/mken/whatsapp-isolation";
import type { WhatsappConnectionState } from "@/lib/mken/whatsapp-shared";

export {
  assertPlatformWhatsappPinAllowsDisconnect,
  assertPlatformWhatsappPinForSave,
  isMissingRelationError,
};

export const PLATFORM_WA_TENANT = "default" as const;
export const PLATFORM_WA_DISPLAY_PHONE = "966543530333" as const;

const FORBIDDEN_OVERRIDE_KEYS = new Set<string>([
  "client",
  "tenant",
  "tenantslug",
  "tenant_slug",
  "channel",
  "phonenumberid",
  "phone_number_id",
  "credentialsslug",
  "credentials_slug",
]);

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function digitsOnly(value: unknown): string {
  return str(value).replace(/\D/g, "");
}

function flag(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

export interface PlatformWhatsappPinRow {
  tenant_slug: string;
  display_phone_number: string;
  phone_number_id: string | null;
  waba_id: string | null;
}

export interface PlatformWhatsappChannelView {
  tenantSlug: typeof PLATFORM_WA_TENANT;
  displayPhoneNumber: typeof PLATFORM_WA_DISPLAY_PHONE;
  enabled: boolean;
  provider: "whatsapp_business";
  connectionState: WhatsappConnectionState;
  tokenSet: boolean;
}

export type ResolvePlatformChannelResult =
  | { ok: true; channel: PlatformWhatsappChannelView }
  | { ok: false; status: 503; code: string; error: string };

function extractMetaAssets(waRaw: unknown): {
  provider: string;
  phoneNumberId: string;
  wabaId: string;
  displayPhoneNumber: string;
  enabled: boolean;
  hasToken: boolean;
  connectionState: string | null;
  tokenExpiresAt: string | null;
  lastErrorCode: string | null;
} {
  const wa = (waRaw && typeof waRaw === "object" && !Array.isArray(waRaw) ? waRaw : {}) as Record<
    string,
    unknown
  >;
  const provider = str(wa.provider);
  const explicitPhoneId = wa.phoneNumberId !== undefined ? str(wa.phoneNumberId) : "";
  const phoneNumberId =
    explicitPhoneId ||
    (wa.phoneNumberId === undefined && provider === "whatsapp_business" ? str(wa.instanceId) : "");
  return {
    provider,
    phoneNumberId,
    wabaId: str(wa.wabaId),
    displayPhoneNumber: str(wa.displayPhoneNumber),
    enabled: flag(wa.enabled),
    hasToken: Boolean(str(wa.token)),
    connectionState: str(wa.connectionState) || null,
    tokenExpiresAt: str(wa.tokenExpiresAt) || null,
    lastErrorCode: str(wa.lastErrorCode) || null,
  };
}

/**
 * Loads and validates Mken's pinned platform WhatsApp channel (`default` / `966543530333`).
 * Fails closed on any missing migration/table/pin, provider mismatch, phoneNumberId mismatch,
 * or cross-tenant asset collision. Never returns tokens, secrets, or encrypted values.
 */
export async function resolvePlatformWhatsappChannel(
  db: SupabaseClient | null
): Promise<ResolvePlatformChannelResult> {
  if (!db) {
    return {
      ok: false,
      status: 503,
      code: "db_unavailable",
      error: "قاعدة البيانات غير مهيأة على الخادم للتحقق من قناة واتساب المنصة.",
    };
  }

  let pinRow: PlatformWhatsappPinRow | null = null;
  try {
    const { data, error } = await db
      .from("mken_whatsapp_platform_channel")
      .select("id, tenant_slug, display_phone_number, phone_number_id, waba_id")
      .eq("id", true)
      .maybeSingle();

    if (error || !data) {
      return {
        ok: false,
        status: 503,
        code: "pin_missing",
        error: "تثبيت قناة واتساب منصة مكّن غير موجود أو لم يُطبّق الترحيل بعد.",
      };
    }
    pinRow = data as PlatformWhatsappPinRow;
  } catch {
    return {
      ok: false,
      status: 503,
      code: "pin_missing",
      error: "تعذّر قراءة تثبيت قناة واتساب منصة مكّن.",
    };
  }

  const pinSlug = canonicalTenantSlug(str(pinRow.tenant_slug));
  const pinDisplayDigits = digitsOnly(pinRow.display_phone_number);
  const pinPhoneNumberId = str(pinRow.phone_number_id);
  const pinWabaId = str(pinRow.waba_id);

  if (pinSlug !== PLATFORM_WA_TENANT || pinDisplayDigits !== PLATFORM_WA_DISPLAY_PHONE || !pinPhoneNumberId) {
    return {
      ok: false,
      status: 503,
      code: "pin_invalid",
      error: "سجل تثبيت قناة واتساب منصة مكّن غير مكتمل أو لا يطابق القناة المعتمدة.",
    };
  }

  let defaultRow: { tenant_slug?: string; config_data?: Record<string, unknown> | null } | null = null;
  try {
    const { data, error } = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, config_data")
      .eq("tenant_slug", PLATFORM_WA_TENANT)
      .maybeSingle();

    if (error || !data) {
      return {
        ok: false,
        status: 503,
        code: "default_tenant_missing",
        error: "تعذّر العثور على إعدادات قناة منصة مكّن الافتراضية.",
      };
    }
    defaultRow = data as { tenant_slug?: string; config_data?: Record<string, unknown> | null };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "default_tenant_missing",
      error: "تعذّر قراءة إعدادات قناة منصة مكّن الافتراضية.",
    };
  }

  const wa = extractMetaAssets(defaultRow.config_data?.whatsappApi);

  if (wa.provider !== "whatsapp_business") {
    return {
      ok: false,
      status: 503,
      code: "provider_mismatch",
      error: "مزوّد قناة واتساب المنصة ليس WhatsApp Cloud API (whatsapp_business).",
    };
  }

  if (!wa.phoneNumberId || wa.phoneNumberId !== pinPhoneNumberId) {
    return {
      ok: false,
      status: 503,
      code: "phone_number_id_mismatch",
      error: "معرّف Phone Number ID لقناة المنصة مفقود أو لا يطابق القناة المثبّتة.",
    };
  }

  if (pinWabaId && wa.wabaId && wa.wabaId !== pinWabaId) {
    return {
      ok: false,
      status: 503,
      code: "waba_id_mismatch",
      error: "معرّف WABA ID لقناة المنصة لا يطابق القناة المثبّتة.",
    };
  }

  const defaultDisplayDigits = digitsOnly(wa.displayPhoneNumber);
  if (defaultDisplayDigits && defaultDisplayDigits !== PLATFORM_WA_DISPLAY_PHONE) {
    return {
      ok: false,
      status: 503,
      code: "display_phone_mismatch",
      error: "رقم العرض المهيأ لقناة المنصة لا يطابق الرقم المثبّت.",
    };
  }

  // Verify no other tenant shares the platform's phoneNumberId (or pinned wabaId) in mken_saas_clients.
  try {
    const { data: tenants, error: tenantsErr } = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, config_data");

    if (tenantsErr || !Array.isArray(tenants)) {
      return {
        ok: false,
        status: 503,
        code: "asset_check_failed",
        error: "تعذّر التحقق من تفرّد أصول قناة واتساب المنصة عبر المنشآت.",
      };
    }

    for (const raw of tenants) {
      const row = raw as { tenant_slug?: string; config_data?: Record<string, unknown> | null };
      const otherSlug = canonicalTenantSlug(str(row.tenant_slug));
      if (!otherSlug || otherSlug === PLATFORM_WA_TENANT) continue;
      const otherWa = extractMetaAssets(row.config_data?.whatsappApi);
      if (otherWa.phoneNumberId && otherWa.phoneNumberId === wa.phoneNumberId) {
        return {
          ok: false,
          status: 503,
          code: "asset_collision",
          error: "تم رصد تضارب: منشأة أخرى تستخدم نفس Phone Number ID الخاص بقناة منصة مكّن.",
        };
      }
      if (pinWabaId && otherWa.wabaId && otherWa.wabaId === pinWabaId) {
        return {
          ok: false,
          status: 503,
          code: "asset_collision",
          error: "تم رصد تضارب: منشأة أخرى تستخدم نفس WABA ID الخاص بقناة منصة مكّن.",
        };
      }
    }
  } catch {
    return {
      ok: false,
      status: 503,
      code: "asset_check_failed",
      error: "تعذّر التحقق من تفرّد أصول قناة واتساب المنصة.",
    };
  }

  // Also check mken_whatsapp_channels if migrated (fail closed on non-missing-table DB errors).
  try {
    const { data: channelRows, error: channelErr } = await db
      .from("mken_whatsapp_channels")
      .select("tenant_slug, phone_number_id, waba_id")
      .neq("tenant_slug", PLATFORM_WA_TENANT);

    if (channelErr) {
      if (!isMissingRelationError(channelErr)) {
        return {
          ok: false,
          status: 503,
          code: "asset_check_failed",
          error: "تعذّر التحقق من سجل قنوات واتساب.",
        };
      }
    } else if (Array.isArray(channelRows)) {
      for (const raw of channelRows) {
        const ch = raw as { tenant_slug?: string; phone_number_id?: string | null; waba_id?: string | null };
        const otherPid = str(ch.phone_number_id);
        const otherWid = str(ch.waba_id);
        if ((otherPid && otherPid === wa.phoneNumberId) || (pinWabaId && otherWid && otherWid === pinWabaId)) {
          return {
            ok: false,
            status: 503,
            code: "asset_collision",
            error: "تم رصد تضارب في سجل القنوات: أصل ميتا الخاص بالمنصة مسجّل لمنشأة أخرى.",
          };
        }
      }
    }
  } catch {
    return {
      ok: false,
      status: 503,
      code: "asset_check_failed",
      error: "تعذّر التحقق من سجل قنوات واتساب.",
    };
  }

  const evaluated = evaluateConnectionState({
    enabled: wa.enabled,
    provider: "whatsapp_business",
    phoneNumberId: wa.phoneNumberId,
    hasToken: wa.hasToken,
    connectionState: wa.connectionState,
    tokenExpiresAt: wa.tokenExpiresAt,
    lastErrorCode: wa.lastErrorCode,
  });

  return {
    ok: true,
    channel: {
      tenantSlug: PLATFORM_WA_TENANT,
      displayPhoneNumber: PLATFORM_WA_DISPLAY_PHONE,
      enabled: wa.enabled,
      provider: "whatsapp_business",
      connectionState: evaluated.state,
      tokenSet: wa.hasToken,
    },
  };
}

function findBodyOverrideKey(value: unknown, depth = 0): string | null {
  if (!value || typeof value !== "object" || depth > 5) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBodyOverrideKey(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue;
    if (FORBIDDEN_OVERRIDE_KEYS.has(key.toLowerCase())) {
      return key;
    }
    const nested = findBodyOverrideKey(val, depth + 1);
    if (nested) return nested;
  }
  return null;
}

function findRequestOverrideField(request: Request, body?: unknown): string | null {
  try {
    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (FORBIDDEN_OVERRIDE_KEYS.has(key.toLowerCase())) {
        return key;
      }
    }
  } catch {
    return "url";
  }
  return findBodyOverrideKey(body);
}

export interface PlatformWhatsappOperatorInfo {
  id: string;
  email: string;
  displayName: string;
}

export type PlatformWhatsappAccessResult =
  | {
      ok: true;
      session: AdminSession;
      tenantSlug: typeof PLATFORM_WA_TENANT;
      actorRole: "super" | "operator";
      actorId: string;
      operator?: PlatformWhatsappOperatorInfo;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      session?: AdminSession;
      reason: string;
      message: string;
    };

/**
 * Authorization guard for Mken's pinned platform WhatsApp channel.
 * - Unauthenticated -> 401
 * - Tenant-bound hostname -> 403
 * - Client / unknown roles -> 403
 * - Tenant / channel override query params or body fields -> 403
 * - Super admin -> allowed for all valid platform_wa capabilities
 * - Operator -> reloaded live from `platform_operators` (active + role='operator')
 *   and verified against an unrevoked grant in `mken_platform_operator_capabilities`
 */
export async function requirePlatformWhatsappAccess(
  request: Request,
  capability: PlatformWaAnyCapability,
  body?: unknown,
  dbOverride?: SupabaseClient | null
): Promise<PlatformWhatsappAccessResult> {
  const session = await readAdminSession();
  if (!session) {
    return {
      ok: false,
      status: 401,
      reason: "unauthenticated",
      message: "الجلسة منتهية، يرجى تسجيل الدخول",
    };
  }

  let boundTenant: string | null = null;
  try {
    boundTenant = await resolveBoundTenant(request);
  } catch {
    return {
      ok: false,
      status: 403,
      session,
      reason: "bound_host_error",
      message: "تعذّر التحقق من نطاق الطلب — تم رفض الوصول إلى قناة المنصة.",
    };
  }

  if (boundTenant) {
    return {
      ok: false,
      status: 403,
      session,
      reason: "bound_tenant_host",
      message: "لا يمكن الوصول إلى قناة واتساب المنصة من نطاق مخصص لمنشأة.",
    };
  }

  if (!isPlatformWaCapability(capability)) {
    return {
      ok: false,
      status: 403,
      session,
      reason: "unknown_capability",
      message: "الصلاحية المطلوبة غير معروفة.",
    };
  }

  if (session.role !== "super" && session.role !== "operator") {
    return {
      ok: false,
      status: 403,
      session,
      reason: "forbidden_role",
      message: "هذه الصلاحية محصورة بإدارة منصة مكّن فقط.",
    };
  }

  const overrideField = findRequestOverrideField(request, body);
  if (overrideField) {
    return {
      ok: false,
      status: 403,
      session,
      reason: "override_rejected",
      message: "لا يُسمح بتحديد أو تجاوز المنشأة أو القناة في طلبات واتساب المنصة.",
    };
  }

  if (session.role === "super") {
    return {
      ok: true,
      session,
      tenantSlug: PLATFORM_WA_TENANT,
      actorRole: "super",
      actorId: str(session.email) || "super_admin",
    };
  }

  // Operator path: super-admin-only capabilities can never be granted to operators.
  if (capability === PLATFORM_WA_CAMPAIGN_APPROVE || !isGrantablePlatformWaCapability(capability)) {
    return {
      ok: false,
      status: 403,
      session,
      reason: "super_only_capability",
      message: "هذه الصلاحية مخصصة للمشرف العام فقط ولا يمكن منحها لحساب مشغّل.",
    };
  }

  const db = dbOverride !== undefined ? dbOverride : getServiceRoleDb();
  if (!db) {
    return {
      ok: false,
      status: 503,
      session,
      reason: "db_unavailable",
      message: "قاعدة البيانات غير مهيأة للتحقق من صلاحيات المشغّل.",
    };
  }

  const normalizedEmail = str(session.email).toLowerCase();
  if (!normalizedEmail) {
    return {
      ok: false,
      status: 403,
      session,
      reason: "operator_email_missing",
      message: "حساب المشغّل غير صالح.",
    };
  }

  interface OperatorLookupRow {
    id?: string;
    email?: string;
    display_name?: string | null;
    role?: string | null;
    active?: boolean | null;
  }

  let opRow: OperatorLookupRow | null = null;
  try {
    const { data, error } = await db
      .from("platform_operators")
      .select("id, email, display_name, role, active")
      .eq("email", normalizedEmail)
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return {
        ok: false,
        status: 403,
        session,
        reason: "operator_not_found",
        message: "حساب المشغّل غير موجود أو غير مفعّل.",
      };
    }
    opRow = data as OperatorLookupRow;
  } catch {
    return {
      ok: false,
      status: 403,
      session,
      reason: "operator_lookup_failed",
      message: "تعذّر التحقق من حالة حساب المشغّل.",
    };
  }

  if (!opRow?.id || opRow.active !== true || opRow.role !== "operator") {
    return {
      ok: false,
      status: 403,
      session,
      reason: "operator_inactive_or_wrong_role",
      message: "حساب المشغّل غير نشط أو لا يملك دور مشغّل صالح.",
    };
  }

  try {
    const { data: capRow, error: capErr } = await db
      .from("mken_platform_operator_capabilities")
      .select("id, capability, revoked_at")
      .eq("operator_id", opRow.id)
      .eq("capability", capability)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();

    const grant = capRow as { id?: string; capability?: string; revoked_at?: string | null } | null;
    if (capErr || !grant || grant.capability !== capability || grant.revoked_at != null) {
      return {
        ok: false,
        status: 403,
        session,
        reason: "capability_not_granted",
        message: "لا يملك هذا الحساب الصلاحية المطلوبة على قناة واتساب المنصة.",
      };
    }
  } catch {
    return {
      ok: false,
      status: 403,
      session,
      reason: "capability_lookup_failed",
      message: "تعذّر التحقق من صلاحية واتساب المنصة لهذا الحساب.",
    };
  }

  const opEmail = str(opRow.email).toLowerCase() || normalizedEmail;
  return {
    ok: true,
    session,
    tenantSlug: PLATFORM_WA_TENANT,
    actorRole: "operator",
    actorId: opEmail,
    operator: {
      id: opRow.id,
      email: opEmail,
      displayName: str(opRow.display_name),
    },
  };
}
