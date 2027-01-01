import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminSession } from "@/lib/auth/session";
import { redactSecrets } from "@/lib/mken/tenant-secrets";

/**
 * Strict, fail-closed audit logger for Mken's platform WhatsApp operations.
 * Writes to `mken_whatsapp_admin_audit` with `tenant_slug = 'default'` for
 * super-admin and operator actors, checks database errors, and redacts secrets
 * and phone-like values.
 */

const PLATFORM_AUDIT_TENANT = "default" as const;

export const STRICT_WHATSAPP_AUDIT_ACTIONS = [
  // PR 1 foundation & capability management
  "platform_wa.channel_read",
  "platform_wa.capabilities_list",
  "platform_wa.capability_grant",
  "platform_wa.capability_revoke",
  "platform_wa.denied",
  // Reserved for PR 2 (platform inbox & replies)
  "platform_wa.inbox_read",
  "platform_wa.thread_read",
  "platform_wa.reply_send",
  "platform_wa.contact_update",
  "platform_wa.dnc_update",
  "platform_wa.template_read",
  "platform_wa.template_write",
  // Reserved for PR 3 (platform campaigns)
  "platform_wa.campaign_draft_create",
  "platform_wa.campaign_draft_update",
  "platform_wa.campaign_approve",
  "platform_wa.campaign_send",
] as const;

export type StrictWhatsappAuditAction = (typeof STRICT_WHATSAPP_AUDIT_ACTIONS)[number];

export const STRICT_WHATSAPP_AUDIT_OUTCOMES = [
  "allowed",
  "denied",
  "attempt",
  "success",
  "error",
] as const;

export type StrictWhatsappAuditOutcome = (typeof STRICT_WHATSAPP_AUDIT_OUTCOMES)[number];

const ACTION_ALLOWLIST = new Set<string>(STRICT_WHATSAPP_AUDIT_ACTIONS);
const OUTCOME_ALLOWLIST = new Set<string>(STRICT_WHATSAPP_AUDIT_OUTCOMES);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/i;
const UUID_DATE_OR_PHONE_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b|(?<![A-Za-z0-9-])\+?\d[\d\s-]{7,16}\d(?![A-Za-z0-9-])/gi;

export function sanitizeAuditValue(raw: unknown, maxLen = 140): string {
  const base = redactSecrets(typeof raw === "string" ? raw : String(raw ?? ""))
    .replace(/\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, "[REDACTED_JWT]")
    .replace(/\b(?:whsec_|sk_live_|sk_test_|re_)[A-Za-z0-9_-]{6,}\b/gi, "[REDACTED_SECRET]")
    .replace(/\b(?:scrypt|pbkdf2|argon2)\$[^\s|;,]+/gi, "[REDACTED_HASH]")
    .replace(
      /((?:gateway_?token|webhook_?secret|password(?:_?hash)?|authorization)\s*[:=]\s*)[^\s|;,&]+/gi,
      "$1[REDACTED]"
    )
    .replace(UUID_DATE_OR_PHONE_RE, (match) => {
      if (UUID_RE.test(match) || ISO_DATE_RE.test(match)) return match;
      const digits = match.replace(/\D/g, "");
      return digits.length >= 9 ? "[REDACTED_PHONE]" : match;
    })
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return base.slice(0, maxLen);
}

export interface StrictWhatsappAuditInput {
  session: Pick<AdminSession, "email" | "role"> | null | undefined;
  action: StrictWhatsappAuditAction;
  resource: string;
  outcome: StrictWhatsappAuditOutcome;
}

export async function writeStrictWhatsappAudit(
  db: SupabaseClient | null,
  input: StrictWhatsappAuditInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!db) {
    return { ok: false, error: "قاعدة البيانات غير مهيأة لتسجيل سجل التدقيق" };
  }

  const session = input.session;
  if (!session || (session.role !== "super" && session.role !== "operator")) {
    return { ok: false, error: "الدور الحالي غير مصرح لتسجيل تدقيق واتساب المنصة" };
  }

  if (!ACTION_ALLOWLIST.has(input.action)) {
    return { ok: false, error: "إجراء التدقيق غير مدرج في القائمة المسموحة" };
  }

  if (!OUTCOME_ALLOWLIST.has(input.outcome)) {
    return { ok: false, error: "نتيجة التدقيق غير صالحة" };
  }

  const fallbackActor = session.role === "super" ? "super_admin" : "operator";
  const actorId = sanitizeAuditValue(session.email || fallbackActor, 120) || fallbackActor;
  const cleanResource = sanitizeAuditValue(input.resource || "platform_whatsapp", 140) || "platform_whatsapp";
  const resourceWithOutcome = `${cleanResource}|outcome=${input.outcome}`;

  try {
    const { error } = await db.from("mken_whatsapp_admin_audit").insert({
      actor_id: actorId,
      actor_role: session.role,
      tenant_slug: PLATFORM_AUDIT_TENANT,
      action: input.action,
      resource: resourceWithOutcome,
    });

    if (error) {
      return {
        ok: false,
        error: redactSecrets(error.message || "فشل كتابة سجل التدقيق الإلزامي"),
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(err instanceof Error ? err.message : "فشل كتابة سجل التدقيق الإلزامي"),
    };
  }
}
