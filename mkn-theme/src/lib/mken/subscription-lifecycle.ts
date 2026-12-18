import type { SupabaseClient } from "@supabase/supabase-js";
import { TENANT_TABLE } from "@/lib/mken/tenant";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import { chargeSavedCardTokenForTenant } from "@/lib/mken/moyasar-billing";
import {
  evaluateSubscriptionState,
  GRACE_PERIOD_DAYS,
  pickFailureBucket,
  pickPreExpiryBucket,
} from "@/lib/mken/subscription-state";

const DAY_MS = 24 * 60 * 60 * 1000;
const AUTO_RENEW_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const SKIP_CRON_STATUSES = new Set(["internal", "expired", "suspended", "cancelled", "canceled", "disabled", "inactive"]);

export type TenantLifecycleRow = {
  id: string;
  tenant_slug: string;
  business_name?: string | null;
  email?: string | null;
  phone?: string | null;
  subscription_status?: string | null;
  subscription_start?: string | null;
  subscription_end?: string | null;
  reminders_sent?: unknown;
  config_data?: Record<string, unknown> | null;
  saved_config_data?: Record<string, unknown> | null;
};

type PaymentMethodRow = {
  auto_renew?: boolean | null;
  plan_months?: number | null;
  last_renewal_at?: string | null;
  last_renewal_error?: string | null;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatArabicDate(iso: string | Date): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" });
}

function resolveTenantEmail(tenant: TenantLifecycleRow): string {
  const direct = str(tenant.email);
  if (direct && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(direct)) return direct;
  const cfg = tenant.config_data && typeof tenant.config_data === "object" ? tenant.config_data : {};
  const adminEmail = str((cfg as Record<string, unknown>).adminEmail);
  if (adminEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) return adminEmail;
  const emails = (cfg as Record<string, unknown>).emails;
  if (emails && typeof emails === "object") {
    const inq = (emails as Record<string, unknown>).inquiries;
    if (inq && typeof inq === "object") {
      const val = str((inq as Record<string, unknown>).value);
      if (val && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return val;
    }
  }
  return "";
}

function billingUrlForSlug(slug: string, baseUrl = "https://www.mken.live"): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  if (slug && slug !== "default") {
    return `${cleanBase}/admin/billing?client=${encodeURIComponent(slug)}`;
  }
  return `${cleanBase}/admin/billing`;
}

export async function sendResendEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: boolean; error?: string }> {
  const apiKey = str(process.env.RESEND_API_KEY);
  if (!apiKey) return { sent: false, error: "RESEND_API_KEY not configured" };
  if (!params.to || !params.to.includes("@")) return { sent: false, error: "Recipient email missing" };

  const from = str(process.env.MKEN_EMAIL_FROM) || "منصة مكّن <noreply@mken.live>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { sent: false, error: `Resend HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function buildEmailHtml(title: string, paragraphs: string[], ctaUrl: string, ctaLabel: string): string {
  const bodyHtml = paragraphs
    .map((p) => `<p style="margin:0 0 12px;line-height:1.8;color:#1e293b;font-size:15px;">${escapeHtml(p)}</p>`)
    .join("");
  return `<!doctype html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Tahoma,Arial,sans-serif;direction:rtl;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
    <p style="margin:0 0 8px;color:#059669;font-size:12px;font-weight:bold;">منصة مكّن · إدارة الاشتراكات</p>
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:20px;">${escapeHtml(title)}</h2>
    ${bodyHtml}
    <div style="margin-top:20px;">
      <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;font-size:14px;">${escapeHtml(ctaLabel)}</a>
    </div>
  </div>
</body>
</html>`;
}

async function notifyTenantChannels(opts: {
  tenant: TenantLifecycleRow;
  subject: string;
  headline: string;
  paragraphs: string[];
  whatsappBody: string;
  eventType: "subscription_reminder" | "subscription_expired" | "trial_reminder";
  templateBodyParams?: string[];
  allowWhatsapp: boolean;
  billingUrl: string;
  ctaLabel: string;
  log: (msg: string) => void;
}): Promise<boolean> {
  let deliveredAny = false;
  const email = resolveTenantEmail(opts.tenant);
  if (email) {
    const emailRes = await sendResendEmail({
      to: email,
      subject: opts.subject,
      text: `${opts.headline}\n\n${opts.paragraphs.join("\n\n")}\n\n${opts.ctaLabel}: ${opts.billingUrl}`,
      html: buildEmailHtml(opts.headline, opts.paragraphs, opts.billingUrl, opts.ctaLabel),
    });
    if (emailRes.sent) {
      deliveredAny = true;
      opts.log(`Email (${opts.eventType}) sent to ${opts.tenant.tenant_slug}`);
    } else if (emailRes.error) {
      opts.log(`Email skipped/failed for ${opts.tenant.tenant_slug}: ${emailRes.error}`);
    }
  }

  if (opts.allowWhatsapp && opts.tenant.phone) {
    const waRes = await sendOutboundWhatsapp(
      opts.tenant.tenant_slug,
      opts.tenant.phone,
      opts.whatsappBody,
      opts.eventType,
      {
        credentialsSlug: "default",
        maxBody: 4000,
        template: opts.templateBodyParams
          ? {
              name: "subscription_renewal_notice",
              languageCode: "ar",
              bodyParams: opts.templateBodyParams,
            }
          : undefined,
      }
    );
    if (!waRes.error) {
      deliveredAny = true;
      opts.log(`WhatsApp (${opts.eventType}) sent to ${opts.tenant.tenant_slug}`);
    } else {
      opts.log(`WhatsApp skipped/failed for ${opts.tenant.tenant_slug}: ${waRes.error}`);
    }
  }

  return deliveredAny;
}

/**
 * Evaluate all non-default tenants for pre-expiry reminders (7/3/1d), token auto-renewal at expiry,
 * 7-day grace period with failure reminders (1/3/5d), and Day 8 expiration.
 */
export async function processSubscriptionLifecycles(params: {
  db: SupabaseClient;
  serviceDb: SupabaseClient | null;
  now?: Date;
  allowWhatsapp?: boolean;
  billingBaseUrl?: string;
  log: (msg: string) => void;
}): Promise<{ updated: number }> {
  const { db, serviceDb, log } = params;
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const allowWhatsapp = params.allowWhatsapp !== false;
  const billingBaseUrl = params.billingBaseUrl || "https://www.mken.live";

  const { data: tenants, error: tenantsError } = await db.from(TENANT_TABLE).select("*");
  if (tenantsError) throw tenantsError;

  let updated = 0;

  for (const raw of tenants || []) {
    const tenant = raw as TenantLifecycleRow;
    if (!tenant.tenant_slug || tenant.tenant_slug === "default") continue;

    const status = str(tenant.subscription_status).toLowerCase() || "active";
    if (SKIP_CRON_STATUSES.has(status)) continue;

    const endDate = new Date(tenant.subscription_end || "");
    if (Number.isNaN(endDate.getTime())) continue;

    const businessName = str(tenant.business_name) || tenant.tenant_slug;
    const sentReminders = Array.isArray(tenant.reminders_sent)
      ? tenant.reminders_sent.map((item) => String(item))
      : [];
    const endFormatted = formatArabicDate(endDate);
    const billingUrl = billingUrlForSlug(tenant.tenant_slug, billingBaseUrl);
    const timeDiff = endDate.getTime() - nowMs;

    // 1) Pre-expiry reminders at 7 / 3 / 1 days before subscription_end
    if (timeDiff > 0) {
      const daysLeft = Math.ceil(timeDiff / DAY_MS);
      const bucket = pickPreExpiryBucket(daysLeft);
      if (!bucket) continue;

      const isTrial = status === "trial";
      const tag = isTrial ? `trial_${bucket}` : `pre_${bucket}`;
      if (sentReminders.includes(tag)) continue;

      const dayWord = bucket === 1 ? "يوم واحد (غداً)" : `${bucket} أيام`;
      const subject = isTrial
        ? `تذكير انتهاء التجربة المجانية خلال ${dayWord} — منصة مكّن`
        : `تذكير تجديد اشتراك ${businessName} خلال ${dayWord} — منصة مكّن`;
      const headline = isTrial ? `تبقّى ${dayWord} على انتهاء فترتك التجريبية` : `تبقّى ${dayWord} على انتهاء اشتراكك`;
      const paragraphs = [
        `مرحباً شركاءنا في ${businessName}،`,
        `ينتهي اشتراككم في منصة مكّن بتاريخ ${endFormatted}.`,
        "يرجى التأكد من تفعيل التجديد التلقائي أو إتمام السداد من لوحة الفوترة لاستمرار الخدمة دون انقطاع.",
      ];
      const whatsappBody = isTrial
        ? `تذكير تجربتك المجانية — مكّن 🔔\nمرحباً ${businessName}، بقي ${dayWord} على انتهاء الفترة التجريبية (${endFormatted}).\nأكمل الترقية من لوحة الفوترة: ${billingUrl}`
        : `تنبيه اشتراك ${businessName}: باقة اشتراك مكّن تنتهي بتاريخ ${endFormatted} (متبقي ${dayWord}). يرجى التحديث من لوحة التحكم لاستمرار الخدمة: ${billingUrl}`;

      await notifyTenantChannels({
        tenant,
        subject,
        headline,
        paragraphs,
        whatsappBody,
        eventType: isTrial ? "trial_reminder" : "subscription_reminder",
        templateBodyParams: isTrial ? undefined : [businessName, "منصة مكّن", endFormatted],
        allowWhatsapp,
        billingUrl,
        ctaLabel: "إدارة الاشتراك والفوترة",
        log,
      });

      sentReminders.push(tag);
      await db
        .from(TENANT_TABLE)
        .update({ reminders_sent: sentReminders, updated_at: now.toISOString() })
        .eq("id", tenant.id);
      updated += 1;
      continue;
    }

    // 2) Subscription reached or passed subscription_end
    const state = evaluateSubscriptionState(status, tenant.subscription_end, now);

    // 2a) Day 8+: 7-day grace period exhausted -> suspend/expire tenant and snapshot public config
    if (state.phase === "expired") {
      if (sentReminders.includes("expired")) continue;
      log(`Tenant ${tenant.tenant_slug} 7-day grace period expired. Suspending public profile.`);
      const savedConfig = tenant.saved_config_data || tenant.config_data || {};
      const expiredConfig = {
        brand: {
          name: businessName,
          tagline: "عذراً، انتهى الاشتراك وفترة السماح. يرجى تجديد الاشتراك لاستعادة الخدمات.",
          logo: "",
        },
        enabledActivities: ["tech-digital"],
        enabled: ["web-design"],
        phone: tenant.phone,
        subscription: {
          status: "expired",
          start: tenant.subscription_start,
          end: tenant.subscription_end,
          businessName,
          email: null,
          phone: tenant.phone,
          tenantSlug: tenant.tenant_slug,
        },
      };

      const { error: updateError } = await db
        .from(TENANT_TABLE)
        .update({
          subscription_status: "expired",
          config_data: expiredConfig,
          saved_config_data: savedConfig,
          reminders_sent: [...sentReminders, "expired"],
          updated_at: now.toISOString(),
        })
        .eq("id", tenant.id);

      if (updateError) {
        log(`Failed to expire tenant ${tenant.tenant_slug}: ${updateError.message}`);
        continue;
      }

      await notifyTenantChannels({
        tenant,
        subject: `تم إيقاف اشتراك ${businessName} بعد انتهاء فترة السماح (7 أيام)`,
        headline: "انتهت فترة السماح وتم إيقاف الاشتراك مؤقتاً",
        paragraphs: [
          `مرحباً شركاءنا في ${businessName}،`,
          `انتهى اشتراككم بتاريخ ${endFormatted}، وانقضت فترة السماح البالغة ${GRACE_PERIOD_DAYS} أيام دون إتمام السداد.`,
          "تم حفظ كافة إعداداتكم وبياناتكم بأمان ويمكنكم إعادة تفعيل الموقع فوراً بمجرد سداد الفاتورة.",
        ],
        whatsappBody: `عذراً شريكنا في منصة مكّن ⚠️\nانتهى اشتراك (${businessName}) وانقضت فترة السماح (7 أيام).\nبياناتك محفوظة بأمان، وبمجرد السداد من لوحة الإدارة يستعيد موقعك عمله فوراً: ${billingUrl}`,
        eventType: "subscription_expired",
        allowWhatsapp,
        billingUrl,
        ctaLabel: "سداد وتفعيل الاشتراك الآن",
        log,
      });

      updated += 1;
      continue;
    }

    // 2b) Days 1..7 inside grace period: attempt daily auto-renewal if saved card is enabled
    let renewalErrorNote = "";
    if (serviceDb) {
      const { data: methodRaw } = await serviceDb
        .from("mken_saas_payment_methods")
        .select("auto_renew, plan_months, last_renewal_at, last_renewal_error")
        .eq("tenant_slug", tenant.tenant_slug)
        .maybeSingle();

      const method = methodRaw as PaymentMethodRow | null;
      if (method?.auto_renew) {
        const lastAttemptMs = method.last_renewal_at ? new Date(method.last_renewal_at).getTime() : 0;
        const shouldAttemptToday =
          !lastAttemptMs || Number.isNaN(lastAttemptMs) || nowMs - lastAttemptMs >= AUTO_RENEW_COOLDOWN_MS;

        if (shouldAttemptToday) {
          const charge = await chargeSavedCardTokenForTenant(
            db,
            serviceDb,
            tenant.tenant_slug,
            method.plan_months || undefined,
            billingBaseUrl
          );
          if (charge.ok) {
            log(`Auto-renewed ${tenant.tenant_slug} via saved token (${charge.paymentId || "paid"})`);
            updated += 1;
            continue;
          }
          renewalErrorNote = charge.error || "تعذّر السحب التلقائي";
          log(`Auto-renewal failed for ${tenant.tenant_slug}: ${renewalErrorNote}`);
        } else if (method.last_renewal_error) {
          renewalErrorNote = str(method.last_renewal_error);
        }
      }
    }

    // Ensure status reflects `grace` (while keeping config_data & admin access live)
    const elapsedMs = nowMs - endDate.getTime();
    const graceDay = Math.floor(elapsedMs / DAY_MS) + 1;
    const graceDaysLeft = state.graceDaysLeft ?? Math.max(1, GRACE_PERIOD_DAYS - graceDay + 1);
    const graceEndFormatted = state.graceEndsAt ? formatArabicDate(state.graceEndsAt) : endFormatted;
    const failureBucket = pickFailureBucket(graceDay);

    const tenantPatch: Record<string, unknown> = {};
    if (status !== "grace") {
      tenantPatch.subscription_status = "grace";
    }

    if (failureBucket !== null) {
      const failTag = `fail_${failureBucket}`;
      if (!sentReminders.includes(failTag)) {
        const reasonLine = renewalErrorNote ? `سبب التعثّر الأخير: ${renewalErrorNote}.` : "لم يتم تجديد الاشتراك حتى الآن.";
        const subject = `تنبيه فترة السماح (اليوم ${failureBucket} من 7) — تحديث وسيلة الدفع لـ ${businessName}`;
        const headline = `اشتراكك في فترة السماح — متبقي ${graceDaysLeft} ${graceDaysLeft === 1 ? "يوم" : "أيام"}`;
        const paragraphs = [
          `مرحباً شركاءنا في ${businessName}،`,
          `انتهت مدة اشتراككم بتاريخ ${endFormatted}. ${reasonLine}`,
          `خدمتكم وموقعكم لا يزالان يعملان بالكامل خلال فترة السماح حتى ${graceEndFormatted}. يرجى تحديث البطاقة أو إتمام الدفع قبل انتهاء المهلة لتجنّب الإيقاف المؤقت.`,
        ];
        const whatsappBody = `تنبيه فترة السماح — مكّن ⚠️\n(${businessName}) في اليوم ${failureBucket} من فترة السماح (متبقي ${graceDaysLeft} أيام حتى ${graceEndFormatted}).\n${reasonLine}\nجدّد الآن لضمان عدم توقف الخدمة: ${billingUrl}`;

        await notifyTenantChannels({
          tenant,
          subject,
          headline,
          paragraphs,
          whatsappBody,
          eventType: "subscription_reminder",
          templateBodyParams: [businessName, "فترة السماح (متبقي " + graceDaysLeft + " أيام)", graceEndFormatted],
          allowWhatsapp,
          billingUrl,
          ctaLabel: "تحديث البطاقة والسداد",
          log,
        });

        sentReminders.push(failTag);
        tenantPatch.reminders_sent = sentReminders;
      }
    }

    if (Object.keys(tenantPatch).length > 0) {
      tenantPatch.updated_at = now.toISOString();
      await db.from(TENANT_TABLE).update(tenantPatch).eq("id", tenant.id);
      updated += 1;
    }
  }

  return { updated };
}
