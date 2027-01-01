import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminSession } from "@/lib/auth/session";
import { TENANT_TABLE } from "@/lib/mken/tenant";
import { redactSecrets } from "@/lib/mken/tenant-secrets";
import type {
  WhatsappConnectionState,
  WhatsappCostPayer,
  WhatsappProvider,
} from "@/lib/mken/whatsapp-shared";

function safeSlug(value: string): string {
  return String(value || "").trim().toLowerCase();
}

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const TOKEN_EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Events explicitly permitted to use Makkan's platform B2B WhatsApp channel
 * (`credentialsSlug: "default"`). Merchant end-customer events are NEVER allowed
 * to send via `"default"` or another merchant's credentials.
 */
export const PLATFORM_B2B_ONLY_EVENTS = new Set<string>([
  "subscription_reminder",
  "subscription_expired",
  "trial_reminder",
  "license_confirmation",
  "platform_b2b",
]);

/**
 * Opt-out / opt-in acknowledgement replies are allowed even when the customer
 * just opted out (so they receive confirmation that opt-out succeeded).
 */
export const DNC_BYPASS_EVENTS = new Set<string>(["opt_out_ack", "opt_in_ack"]);

/**
 * Events that occur inside an active customer-initiated conversation turn
 * (or are B2B/test) and therefore do not require an external 24h template check.
 */
export const IN_SESSION_EVENTS = new Set<string>([
  "chatbot_reply",
  "opt_out_ack",
  "opt_in_ack",
  "review_followup",
]);

export function assertMerchantChannelIsolation(input: {
  tenantSlug: string;
  credentialsSlug?: string;
  eventType: string;
}): { ok: true; resolvedCredentialsSlug: string } | { ok: false; error: string } {
  const tenant = safeSlug(input.tenantSlug);
  const creds = safeSlug(input.credentialsSlug || input.tenantSlug);
  const eventType = String(input.eventType || "").trim();

  if (!tenant) {
    return { ok: false, error: "عزل القنوات: معرّف المنشأة مفقود." };
  }

  if (creds !== tenant) {
    if (creds === "default" && PLATFORM_B2B_ONLY_EVENTS.has(eventType)) {
      return { ok: true, resolvedCredentialsSlug: "default" };
    }
    return {
      ok: false,
      error:
        "عزل القنوات: يُمنع إرسال رسائل عملاء المنشأة عبر رقم منصة مكّن أو عبر قناة منشأة أخرى.",
    };
  }

  return { ok: true, resolvedCredentialsSlug: tenant };
}

export function isMetaAuthExpiredError(status: number, rawOrMessage: string): boolean {
  const text = String(rawOrMessage || "");
  if (status === 401) return true;
  if (/error_subcode["']?\s*:\s*463|"code"\s*:\s*190/i.test(text)) return true;
  return /expired|invalid oauth access token|session has expired|توكن ميتا منته/i.test(text);
}

export function isEmbeddedSignupAvailable(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_META_APP_ID?.trim() &&
      process.env.META_EMBEDDED_SIGNUP_CONFIG_ID?.trim() &&
      process.env.WHATSAPP_APP_SECRET?.trim()
  );
}

export interface ConnectionEvalInput {
  enabled: boolean;
  provider: WhatsappProvider;
  phoneNumberId?: string;
  instanceId?: string;
  url?: string;
  accountSid?: string;
  fromNumber?: string;
  hasToken: boolean;
  connectionState?: WhatsappConnectionState | string | null;
  tokenExpiresAt?: string | null;
  lastErrorCode?: string | null;
}

export function evaluateConnectionState(
  input: ConnectionEvalInput,
  nowMs = Date.now()
): {
  state: WhatsappConnectionState;
  canSend: boolean;
  queueReason: "disconnected" | "token_expired" | null;
  alertMessage: string | null;
} {
  if (input.provider === "none") {
    return {
      state: "not_connected",
      canSend: false,
      queueReason: "disconnected",
      alertMessage: "قناة واتساب غير مربوطة بعد. اربط رقم المنشأة الخاص بك لتفعيل الإرسال.",
    };
  }

  const hasRequiredCreds =
    input.provider === "whatsapp_business"
      ? Boolean((input.phoneNumberId || input.instanceId || "").trim() && input.hasToken)
      : input.provider === "twilio"
        ? Boolean((input.accountSid || "").trim() && (input.fromNumber || "").trim() && input.hasToken)
        : input.provider === "ultramsg"
          ? Boolean((input.instanceId || "").trim() && input.hasToken)
          : input.provider === "custom"
            ? Boolean((input.url || "").trim())
            : false;

  if (!hasRequiredCreds) {
    return {
      state: input.connectionState === "pending_verification" ? "pending_verification" : "not_connected",
      canSend: false,
      queueReason: "disconnected",
      alertMessage: "بيانات قناة واتساب غير مكتملة. أكمل ربط رقم التاجر والتوكن المشفّر.",
    };
  }

  if (input.connectionState === "disconnected" || !input.enabled) {
    const isAuthErr = input.lastErrorCode === "190" || input.lastErrorCode === "463";
    return {
      state: "disconnected",
      canSend: false,
      queueReason: isAuthErr ? "token_expired" : "disconnected",
      alertMessage: isAuthErr
        ? "انتهت صلاحية توكن واتساب ميتا. أعد توليد التوكن وتحديثه لاستئناف الإرسال وتفريغ الرسائل المعلّقة."
        : "قناة واتساب مفصولة حالياً. تُحفظ الرسائل الصادرة في الطابور ولن تُرسل من رقم منصة مكّن.",
    };
  }

  if (input.connectionState === "pending_verification") {
    return {
      state: "pending_verification",
      canSend: false,
      queueReason: "disconnected",
      alertMessage: "قناة واتساب بانتظار التحقق من ميتا. ستُحفظ الرسائل في الطابور حتى اكتمال التحقق.",
    };
  }

  if (input.tokenExpiresAt) {
    const expMs = Date.parse(input.tokenExpiresAt);
    if (Number.isFinite(expMs)) {
      if (expMs <= nowMs) {
        return {
          state: "disconnected",
          canSend: false,
          queueReason: "token_expired",
          alertMessage: "انتهت صلاحية توكن واتساب. حدّث التوكن لاستئناف الإرسال.",
        };
      }
      if (expMs - nowMs <= TOKEN_EXPIRING_SOON_MS) {
        return {
          state: "token_expiring",
          canSend: true,
          queueReason: null,
          alertMessage: "توكن واتساب قارب على الانتهاء خلال أقل من 7 أيام. يرجى تدويره لتجنب توقف الرسائل.",
        };
      }
    }
  }

  return {
    state: "connected",
    canSend: true,
    queueReason: null,
    alertMessage: null,
  };
}

export function isMissingRelationError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

/**
 * Verifies that `phoneNumberId` and `wabaId` are not already claimed by another merchant.
 * Checks both `mken_whatsapp_channels` (if migrated) and `mken_saas_clients.config_data`.
 * Fails closed when database verification fails.
 */
export async function assertMetaAssetsUnique(
  db: SupabaseClient,
  tenantSlug: string,
  assets: { phoneNumberId?: string; wabaId?: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const slug = safeSlug(tenantSlug);
  const phoneNumberId = (assets.phoneNumberId || "").trim();
  const wabaId = (assets.wabaId || "").trim();
  if (!phoneNumberId && !wabaId) return { ok: true };

  // 1. Check dedicated channel registry if table exists (fail closed on non-missing-table errors)
  try {
    if (phoneNumberId) {
      const { data, error } = await db
        .from("mken_whatsapp_channels")
        .select("tenant_slug")
        .eq("phone_number_id", phoneNumberId)
        .neq("tenant_slug", slug)
        .limit(1);
      if (error && !isMissingRelationError(error)) {
        return {
          ok: false,
          error: "تعذّر التحقق من تفرّد Phone Number ID في سجل القنوات. يُرجى المحاولة لاحقاً.",
        };
      }
      if (!error && Array.isArray(data) && data.length > 0) {
        return {
          ok: false,
          error: "هذا الـ Phone Number ID مربوط بالفعل بمنشأة أخرى. يُمنع مشاركة رقم واتساب بين أكثر من تاجر.",
        };
      }
    }
    if (wabaId) {
      const { data, error } = await db
        .from("mken_whatsapp_channels")
        .select("tenant_slug")
        .eq("waba_id", wabaId)
        .neq("tenant_slug", slug)
        .limit(1);
      if (error && !isMissingRelationError(error)) {
        return {
          ok: false,
          error: "تعذّر التحقق من تفرّد WABA ID في سجل القنوات. يُرجى المحاولة لاحقاً.",
        };
      }
      if (!error && Array.isArray(data) && data.length > 0) {
        return {
          ok: false,
          error: "هذا الـ WABA ID مربوط بالفعل بمنشأة أخرى. يجب أن يمتلك كل تاجر حساب واتساب أعمال خاصاً به.",
        };
      }
    }
  } catch {
    return {
      ok: false,
      error: "تعذّر التحقق من تفرّد أصول واتساب ميتا في سجل القنوات.",
    };
  }

  // 2. Always check authoritative config_data across tenants (fail closed on query failure)
  let rows: unknown;
  let rowsErr: { code?: string; message?: string } | null = null;
  try {
    const res = await db.from(TENANT_TABLE).select("tenant_slug, config_data");
    rows = res.data;
    rowsErr = res.error;
  } catch {
    return {
      ok: false,
      error: "تعذّر التحقق من تفرّد أصول واتساب ميتا في قاعدة البيانات. يُرجى المحاولة لاحقاً.",
    };
  }
  if (rowsErr || !Array.isArray(rows)) {
    return {
      ok: false,
      error: "تعذّر التحقق من تفرّد أصول واتساب ميتا في قاعدة البيانات. يُرجى المحاولة لاحقاً.",
    };
  }

  for (const raw of rows) {
    const row = raw as { tenant_slug?: string; config_data?: Record<string, unknown> };
    const otherSlug = safeSlug(String(row.tenant_slug || ""));
    if (!otherSlug || otherSlug === slug) continue;
    const wa = (row.config_data?.whatsappApi || {}) as Record<string, unknown>;
    const otherPhoneId =
      String(wa.phoneNumberId || "").trim() ||
      (String(wa.provider || "") === "whatsapp_business" ? String(wa.instanceId || "").trim() : "");
    const otherWabaId = String(wa.wabaId || "").trim();

    if (phoneNumberId && otherPhoneId && otherPhoneId === phoneNumberId) {
      return {
        ok: false,
        error: "هذا الـ Phone Number ID مربوط بالفعل بمنشأة أخرى. يُمنع مشاركة رقم واتساب بين أكثر من تاجر.",
      };
    }
    if (wabaId && otherWabaId && otherWabaId === wabaId) {
      return {
        ok: false,
        error: "هذا الـ WABA ID مربوط بالفعل بمنشأة أخرى. يجب أن يمتلك كل تاجر حساب واتساب أعمال خاصاً به.",
      };
    }
  }

  return { ok: true };
}

interface PlatformPinRecord {
  tenant_slug?: string | null;
  display_phone_number?: string | null;
  phone_number_id?: string | null;
  waba_id?: string | null;
}

/**
 * Protects Mken's pinned platform WhatsApp channel (`mken_whatsapp_platform_channel`)
 * during WhatsApp settings saves:
 * - Rejects any merchant claiming the platform's phoneNumberId or wabaId.
 * - Rejects altering `default`'s provider, phoneNumberId, wabaId, or displayPhoneNumber
 *   away from the pinned channel.
 * - If the pin table does not exist yet (migration not applied) or no pin row exists,
 *   existing saving continues unchanged.
 */
export async function assertPlatformWhatsappPinForSave(
  db: SupabaseClient | null,
  input: {
    tenantSlug: string;
    provider: string;
    phoneNumberId: string;
    wabaId: string;
    displayPhoneNumber: string;
    explicitWabaId?: boolean;
  }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const slug = safeSlug(input.tenantSlug);
  const nextPhoneNumberId = (input.phoneNumberId || "").trim();
  const nextWabaId = (input.wabaId || "").trim();
  const nextDisplayDigits = String(input.displayPhoneNumber || "").replace(/\D/g, "");

  // A merchant saving non-Meta settings (no phoneNumberId and no wabaId) cannot claim platform Meta assets.
  if (slug !== "default" && !nextPhoneNumberId && !nextWabaId) {
    return { ok: true };
  }

  if (!db) {
    if (nextPhoneNumberId || nextWabaId) {
      return {
        ok: false,
        error: "تعذّر التحقق من تثبيت قناة واتساب المنصة لأن قاعدة البيانات غير مهيأة على الخادم.",
      };
    }
    return { ok: true };
  }

  let pinRow: PlatformPinRecord | null = null;
  try {
    const { data, error } = await db
      .from("mken_whatsapp_platform_channel")
      .select("tenant_slug, display_phone_number, phone_number_id, waba_id")
      .eq("id", true)
      .limit(1);

    if (error) {
      if (isMissingRelationError(error)) {
        return { ok: true };
      }
      return {
        ok: false,
        error: "تعذّر التحقق من تثبيت قناة واتساب المنصة في قاعدة البيانات.",
      };
    }
    const rows = Array.isArray(data) ? (data as PlatformPinRecord[]) : [];
    pinRow = rows[0] || null;
  } catch {
    return {
      ok: false,
      error: "تعذّر التحقق من تثبيت قناة واتساب المنصة في قاعدة البيانات.",
    };
  }

  if (!pinRow) return { ok: true };

  const pinSlug = safeSlug(String(pinRow.tenant_slug || "")) || "default";
  const pinPhoneId = String(pinRow.phone_number_id || "").trim();
  const pinWabaId = String(pinRow.waba_id || "").trim();
  const pinDisplayDigits = String(pinRow.display_phone_number || "").replace(/\D/g, "");

  if (slug === pinSlug) {
    if (input.provider !== "whatsapp_business") {
      return {
        ok: false,
        error: "لا يمكن تغيير مزوّد قناة واتساب منصة مكّن المثبّتة عن WhatsApp Cloud API.",
      };
    }
    if (pinPhoneId && nextPhoneNumberId !== pinPhoneId) {
      return {
        ok: false,
        error: "لا يمكن تغيير Phone Number ID الخاص بقناة واتساب منصة مكّن المثبّتة.",
      };
    }
    if (
      pinWabaId &&
      ((nextWabaId && nextWabaId !== pinWabaId) || (input.explicitWabaId && nextWabaId !== pinWabaId))
    ) {
      return {
        ok: false,
        error: "لا يمكن تغيير WABA ID الخاص بقناة واتساب منصة مكّن المثبّتة.",
      };
    }
    if (nextDisplayDigits && pinDisplayDigits && nextDisplayDigits !== pinDisplayDigits) {
      return {
        ok: false,
        error: "لا يمكن تغيير رقم العرض الخاص بقناة واتساب منصة مكّن المثبّتة.",
      };
    }
    return { ok: true };
  }

  if (pinPhoneId && nextPhoneNumberId && nextPhoneNumberId === pinPhoneId) {
    return {
      ok: false,
      error: "هذا الـ Phone Number ID محجوز لقناة واتساب منصة مكّن ولا يمكن ربطه بمنشأة أخرى.",
    };
  }

  if (pinWabaId && nextWabaId && nextWabaId === pinWabaId) {
    return {
      ok: false,
      error: "هذا الـ WABA ID محجوز لقناة واتساب منصة مكّن ولا يمكن ربطه بمنشأة أخرى.",
    };
  }

  return { ok: true };
}

/**
 * Prevents disconnecting the pinned `default` platform channel through the merchant disconnect flow.
 * If the pin table is not migrated yet or no pin row exists, existing behavior is preserved.
 */
export async function assertPlatformWhatsappPinAllowsDisconnect(
  db: SupabaseClient | null,
  tenantSlug: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const slug = safeSlug(tenantSlug);
  if (slug !== "default" || !db) return { ok: true };

  try {
    const { data, error } = await db
      .from("mken_whatsapp_platform_channel")
      .select("tenant_slug")
      .eq("id", true)
      .limit(1);

    if (error) {
      if (isMissingRelationError(error)) return { ok: true };
      return {
        ok: false,
        error: "تعذّر التحقق من تثبيت قناة واتساب المنصة قبل فصل القناة.",
      };
    }

    const rows = Array.isArray(data) ? (data as PlatformPinRecord[]) : [];
    const pinRow = rows[0];
    if (pinRow && safeSlug(String(pinRow.tenant_slug || "")) === "default") {
      return {
        ok: false,
        error: "لا يمكن فصل قناة واتساب منصة مكّن المثبّتة من مسار إعدادات التاجر.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "تعذّر التحقق من تثبيت قناة واتساب المنصة قبل فصل القناة.",
    };
  }
}

/**
 * Checks whether the customer has messaged this merchant within the last 24 hours
 * (Meta WhatsApp Cloud API customer service window).
 */
export async function checkServiceWindow(
  db: SupabaseClient,
  tenantSlug: string,
  phone: string,
  nowMs = Date.now()
): Promise<{ withinWindow: boolean; lastInboundAt: string | null; windowExpiresAt: string | null }> {
  const slug = safeSlug(tenantSlug);
  let lastInboundIso: string | null = null;

  // Prefer mken_whatsapp_contacts if present
  try {
    const { data, error } = await db
      .from("mken_whatsapp_contacts")
      .select("last_inbound_at")
      .eq("tenant_slug", slug)
      .eq("phone", phone)
      .maybeSingle();
    if (!error && data && (data as { last_inbound_at?: string | null }).last_inbound_at) {
      lastInboundIso = String((data as { last_inbound_at?: string | null }).last_inbound_at);
    }
  } catch {
    // Table may not exist yet; fall back to logs.
  }

  if (!lastInboundIso) {
    try {
      const { data, error } = await db
        .from("mken_whatsapp_logs")
        .select("created_at")
        .eq("tenant_slug", slug)
        .eq("phone", phone)
        .or("event_type.eq.inbound,status.eq.received")
        .order("created_at", { ascending: false })
        .limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        const ts = (data[0] as { created_at?: string | null }).created_at;
        if (ts) lastInboundIso = String(ts);
      }
    } catch {
      // Fail closed (outside window) if DB query fails.
    }
  }

  if (!lastInboundIso) {
    return { withinWindow: false, lastInboundAt: null, windowExpiresAt: null };
  }

  const lastMs = Date.parse(lastInboundIso);
  if (!Number.isFinite(lastMs)) {
    return { withinWindow: false, lastInboundAt: null, windowExpiresAt: null };
  }

  const expiresMs = lastMs + SERVICE_WINDOW_MS;
  return {
    withinWindow: nowMs < expiresMs,
    lastInboundAt: lastInboundIso,
    windowExpiresAt: new Date(expiresMs).toISOString(),
  };
}

/**
 * Verifies whether a template is APPROVED for this merchant in `mken_whatsapp_templates`.
 * Fails safely if the table is not yet created in production (returns `tableMissing: true`).
 */
export async function checkApprovedTemplate(
  db: SupabaseClient,
  tenantSlug: string,
  templateName: string,
  languageCode = "ar"
): Promise<{ approved: boolean; status?: string; tableMissing?: boolean }> {
  const slug = safeSlug(tenantSlug);
  const name = templateName.trim();
  if (!name) return { approved: false };

  try {
    const { data, error } = await db
      .from("mken_whatsapp_templates")
      .select("status, language")
      .eq("tenant_slug", slug)
      .eq("name", name)
      .limit(5);

    if (error) {
      const msg = String(error.message || "").toLowerCase();
      if (msg.includes("does not exist") || error.code === "42P01") {
        return { approved: true, tableMissing: true };
      }
      return { approved: false };
    }

    const rows = Array.isArray(data) ? (data as Array<{ status?: string; language?: string }>) : [];
    if (rows.length === 0) {
      return { approved: false, status: "NOT_FOUND" };
    }
    const exact = rows.find((r) => (r.language || "ar") === languageCode) || rows[0];
    return { approved: exact.status === "APPROVED", status: exact.status || "UNKNOWN" };
  } catch {
    return { approved: true, tableMissing: true };
  }
}

export async function enqueueWhatsappOutbox(
  db: SupabaseClient | null,
  input: {
    tenantSlug: string;
    phone: string;
    customerEmail?: string | null;
    eventType: string;
    body: string;
    templateName?: string | null;
    templateLanguage?: string | null;
    templateParams?: string[];
    appointmentId?: string | null;
    queueReason: "disconnected" | "token_expired" | "cst_window" | "transient_error";
    errorMessage?: string;
    status?: "queued" | "email_fallback_sent";
  }
): Promise<{ queued: boolean; id?: string }> {
  if (!db) return { queued: false };
  try {
    const { data, error } = await db
      .from("mken_whatsapp_outbox")
      .insert({
        tenant_slug: safeSlug(input.tenantSlug),
        phone: input.phone,
        customer_email: input.customerEmail || null,
        event_type: input.eventType,
        body: input.body,
        template_name: input.templateName || null,
        template_language: input.templateLanguage || null,
        template_params: input.templateParams || [],
        appointment_id: input.appointmentId || null,
        status: input.status || "queued",
        queue_reason: input.queueReason,
        error_message: input.errorMessage ? redactSecrets(input.errorMessage) : null,
      })
      .select("id")
      .maybeSingle();

    if (error) return { queued: false };
    return { queued: true, id: (data as { id?: string } | null)?.id };
  } catch {
    return { queued: false };
  }
}

export async function sendEmailFallbackIfConfigured(input: {
  enabled: boolean;
  toEmail: string | null | undefined;
  subject: string;
  body: string;
  merchantAlertEmail?: string | null;
  merchantAlertSubject?: string;
  merchantAlertBody?: string;
}): Promise<{ customerEmailSent: boolean; alertEmailSent: boolean }> {
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const from = (process.env.RESEND_FROM_EMAIL || "Mken <noreply@mken.live>").trim();
  if (!apiKey) return { customerEmailSent: false, alertEmailSent: false };

  const sendOne = async (to: string, subject: string, text: string): Promise<boolean> => {
    const cleaned = to.trim();
    if (!cleaned || !cleaned.includes("@")) return false;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ from, to: [cleaned], subject, text }),
        signal: AbortSignal.timeout(10000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  let customerEmailSent = false;
  let alertEmailSent = false;
  if (input.enabled && input.toEmail) {
    customerEmailSent = await sendOne(input.toEmail, input.subject, input.body);
  }
  if (input.merchantAlertEmail && input.merchantAlertSubject && input.merchantAlertBody) {
    alertEmailSent = await sendOne(
      input.merchantAlertEmail,
      input.merchantAlertSubject,
      input.merchantAlertBody
    );
  }
  return { customerEmailSent, alertEmailSent };
}

export async function recordWhatsappUsageEvent(
  db: SupabaseClient | null,
  event: {
    tenantSlug: string;
    metaMessageId?: string | null;
    phone?: string | null;
    direction: "inbound" | "outbound";
    eventType?: string | null;
    conversationId?: string | null;
    pricingCategory?: string | null;
    billable?: boolean | null;
    pricingModel?: string | null;
    source: "meta_webhook_pricing" | "outbound_dispatch" | "inbound_webhook";
    status?: string | null;
  }
): Promise<void> {
  if (!db) return;
  const allowedCategories = new Set([
    "service",
    "utility",
    "marketing",
    "authentication",
    "referral_conversion",
    "unknown",
  ]);
  const rawCat = String(event.pricingCategory || "unknown").toLowerCase();
  const pricingCategory = allowedCategories.has(rawCat) ? rawCat : "unknown";

  try {
    await db.from("mken_whatsapp_usage_events").insert({
      tenant_slug: safeSlug(event.tenantSlug),
      meta_message_id: event.metaMessageId || null,
      phone: event.phone || null,
      direction: event.direction,
      event_type: event.eventType || null,
      conversation_id: event.conversationId || null,
      pricing_category: pricingCategory,
      billable: typeof event.billable === "boolean" ? event.billable : null,
      pricing_model: event.pricingModel || null,
      source: event.source,
      status: event.status || null,
      recorded_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal if migration not yet applied in production.
  }
}

export async function recordWhatsappAdminAudit(
  db: SupabaseClient | null,
  session: AdminSession | null | undefined,
  tenantSlug: string,
  action: string,
  resource: string
): Promise<void> {
  if (!db || !session || session.role !== "super") return;
  try {
    await db.from("mken_whatsapp_admin_audit").insert({
      actor_id: session.email || "super_admin",
      actor_role: session.role,
      tenant_slug: safeSlug(tenantSlug),
      action,
      resource,
    });
  } catch {
    // Non-fatal if migration not yet applied in production.
  }
}

export async function upsertWhatsappChannelMeta(
  db: SupabaseClient | null,
  row: {
    tenantSlug: string;
    provider: WhatsappProvider;
    wabaId?: string;
    phoneNumberId?: string;
    displayPhoneNumber?: string;
    metaPageId?: string;
    instagramAccountId?: string;
    connectionState: WhatsappConnectionState;
    tokenExpiresAt?: string | null;
    tokenRotatedAt?: string | null;
    grantedScopes?: string[];
    qualityRating?: string | null;
    messagingLimitTier?: string | null;
    verifiedName?: string | null;
    lastHealthCheckAt?: string | null;
    lastErrorCode?: string | null;
    lastErrorMessage?: string | null;
    costPayer?: WhatsappCostPayer;
    emailFallbackEnabled?: boolean;
    alertEmail?: string;
  }
): Promise<void> {
  if (!db) return;
  try {
    await db.from("mken_whatsapp_channels").upsert(
      {
        tenant_slug: safeSlug(row.tenantSlug),
        provider: row.provider,
        waba_id: row.wabaId?.trim() || null,
        phone_number_id: row.phoneNumberId?.trim() || null,
        display_phone_number: row.displayPhoneNumber?.trim() || null,
        meta_page_id: row.metaPageId?.trim() || null,
        instagram_account_id: row.instagramAccountId?.trim() || null,
        connection_state: row.connectionState,
        token_expires_at: row.tokenExpiresAt || null,
        token_rotated_at: row.tokenRotatedAt || null,
        granted_scopes: row.grantedScopes || [],
        quality_rating: row.qualityRating || null,
        messaging_limit_tier: row.messagingLimitTier || null,
        verified_name: row.verifiedName || null,
        last_health_check_at: row.lastHealthCheckAt || null,
        last_error_code: row.lastErrorCode || null,
        last_error_message: row.lastErrorMessage ? redactSecrets(row.lastErrorMessage) : null,
        cost_payer: row.costPayer || "merchant_direct_meta",
        email_fallback_enabled: Boolean(row.emailFallbackEnabled),
        alert_email: row.alertEmail?.trim() || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_slug" }
    );
  } catch {
    // Non-fatal if migration not yet applied in production.
  }
}

export async function touchWhatsappContactActivity(
  db: SupabaseClient | null,
  input: {
    tenantSlug: string;
    phone: string;
    direction: "inbound" | "outbound";
    displayName?: string;
    optInStatus?: "opted_in" | "opted_out" | "unknown";
  }
): Promise<void> {
  if (!db || !input.phone) return;
  const slug = safeSlug(input.tenantSlug);
  const nowIso = new Date().toISOString();
  try {
    const { data: existing, error: readErr } = await db
      .from("mken_whatsapp_contacts")
      .select("unread_count, display_name, opt_in_status")
      .eq("tenant_slug", slug)
      .eq("phone", input.phone)
      .maybeSingle();

    if (readErr) return;

    const prev = existing as { unread_count?: number; display_name?: string; opt_in_status?: string } | null;
    const nextUnread =
      input.direction === "inbound" ? (Number(prev?.unread_count) || 0) + 1 : Number(prev?.unread_count) || 0;

    await db.from("mken_whatsapp_contacts").upsert(
      {
        tenant_slug: slug,
        phone: input.phone,
        display_name: input.displayName?.trim() || prev?.display_name || "",
        last_inbound_at: input.direction === "inbound" ? nowIso : undefined,
        last_outbound_at: input.direction === "outbound" ? nowIso : undefined,
        unread_count: nextUnread,
        opt_in_status: input.optInStatus || prev?.opt_in_status || "unknown",
        updated_at: nowIso,
      },
      { onConflict: "tenant_slug,phone" }
    );
  } catch {
    // Non-fatal if migration not yet applied in production.
  }
}
