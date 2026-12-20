import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceRoleDb, getTenantDb, TENANT_TABLE } from "@/lib/mken/tenant";
import {
  drainTenantWhatsappOutbox,
  retryFailedWhatsappLog,
  sendOutboundWhatsapp,
} from "@/lib/mken/whatsapp";
import { processSubscriptionLifecycles } from "@/lib/mken/subscription-lifecycle";

type AppointmentCronRow = {
  id: string;
  tenant_slug?: string | null;
  status?: string | null;
  date?: string | null;
  time?: string | null;
  phone?: string | null;
  customer_name?: string | null;
  service_id?: string | null;
  activity_id?: string | null;
  party_size?: number | null;
  nights?: number | null;
  location_address?: string | null;
  reminders_sent?: unknown;
};

const AR_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];
const AR_DAYS = ["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];

function asNumberArray(value: unknown): number[] {
  return Array.isArray(value) ? value.map((item) => Number(item)).filter((n) => n > 0) : [];
}

function isWithinCstAllowedHours(d = new Date()): boolean {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh",
    hour12: false,
    hour: "numeric",
    minute: "numeric",
    second: "numeric"
  });
  const parts = formatter.formatToParts(d);
  const partMap: Record<string, string> = {};
  for (const p of parts) {
    partMap[p.type] = p.value;
  }
  const hour = parseInt(partMap.hour || "0", 10);
  const minute = parseInt(partMap.minute || "0", 10);
  const second = parseInt(partMap.second || "0", 10);

  if (hour < 9 || hour > 21) return false;
  if (hour === 21 && (minute > 0 || second > 0)) return false;
  return true;
}

async function isPhoneOptedOut(db: SupabaseClient, phone?: string | null, tenantSlug = "default"): Promise<boolean> {
  if (!db || !phone) return false;
  try {
    const { data } = await db
      .from("mken_dnc_list")
      .select("is_active")
      .eq("phone", phone)
      .eq("tenant_slug", tenantSlug)
      .maybeSingle();
    return Boolean(data?.is_active);
  } catch {
    return false;
  }
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function reminderLeadText(hoursBefore: number): string {
  if (hoursBefore >= 24 && hoursBefore % 24 === 0) {
    const days = hoursBefore / 24;
    return days === 1 ? "غداً" : `خلال ${days} أيام`;
  }
  if (hoursBefore === 1) return "خلال ساعة";
  return `خلال ${hoursBefore} ساعات`;
}

function formatDateArabic(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  return `${AR_DAYS[d.getDay()]} ${d.getDate()} ${AR_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function formatTimeArabic(time: string): string {
  const parts = time.split(":");
  const h = parseInt(parts[0] || "0", 10);
  const suffix = h < 12 ? "صباحاً" : "مساءً";
  const display = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${display}:${parts[1] || "00"} ${suffix}`;
}

function parseTemplate(templateText: string, data: Record<string, string | number>): string {
  return templateText
    .replace(/{brandName}/g, String(data.brandName || ""))
    .replace(/{customerName}/g, String(data.customerName || ""))
    .replace(/{phone}/g, String(data.phone || ""))
    .replace(/{serviceTitle}/g, String(data.serviceTitle || ""))
    .replace(/{activityTitle}/g, String(data.activityTitle || ""))
    .replace(/{date}/g, String(data.date || ""))
    .replace(/{time}/g, String(data.time || ""))
    .replace(/{appointmentId}/g, String(data.appointmentId || ""))
    .replace(/{hoursBefore}/g, String(data.hoursBefore || ""))
    .replace(/{reminderLeadText}/g, String(data.reminderLeadText || ""));
}

function buildReminderMessage(
  brandName: string,
  appointment: AppointmentCronRow,
  serviceTitle: string,
  activityTitle: string,
  hoursBefore: number
): string {
  const lines = [
    `تذكير بموعدك — ${brandName}`,
    "━━━━━━━━━━━━━━",
    `مرحباً ${appointment.customer_name || ""}،`,
    `نذكّرك بموعدك ${reminderLeadText(hoursBefore)}:`,
  ];
  if (activityTitle) lines.push(`النشاط: ${activityTitle}`);
  lines.push(
    `الخدمة: ${serviceTitle}`,
    `التاريخ: ${formatDateArabic(appointment.date || "")}`,
    `الوقت: ${formatTimeArabic(appointment.time || "00:00")}`
  );
  if (appointment.party_size) lines.push(`عدد الضيوف: ${appointment.party_size}`);
  if (appointment.nights) lines.push(`عدد الليالي: ${appointment.nights}`);
  if (appointment.location_address) lines.push(`العنوان: ${appointment.location_address}`);
  lines.push("━━━━━━━━━━━━━━", "نتطلع لرؤيتك!", "للاستفسار رد على هذه الرسالة.");
  return lines.join("\n");
}

export async function runWhatsappCron(): Promise<{ logs: string[]; error?: string }> {
  const serviceDb = getServiceRoleDb();
  const db = serviceDb || getTenantDb();
  if (!db) return { logs: [], error: "قاعدة البيانات غير مهيأة على الخادم" };

  const logs: string[] = [];
  const log = (msg: string) => logs.push(msg);
  const now = new Date();

  // فحص نافذة هيئة الاتصالات والفضاء والتقنية CST لحظر الإرسال الليلي للواتساب (21:00 - 09:00)
  const isAllowedTime = isWithinCstAllowedHours(now);

  try {
    log("Checking SAAS Tenant Subscriptions (grace & reminders)...");
    await processSubscriptionLifecycles({
      db,
      serviceDb,
      now,
      allowWhatsapp: isAllowedTime,
      log,
    });

    if (!isAllowedTime) {
      log("⚠️ [CST Anti-Spam Guard]: الوقت الحالي خارج نافذة الإرسال النظامية للواتساب (09:00 - 21:00 بتوقيت مكة). تم تعليق إشعارات الواتساب للمواعيد.");
      return { logs, error: undefined };
    }

    log("Checking active appointments...");
    const { data: appointments, error: aptError } = await db
      .from("mken_appointments")
      .select("*")
      .eq("status", "confirmed");
    if (aptError) throw aptError;

    const list = (appointments || []) as AppointmentCronRow[];
    log(`Checking ${list.length} confirmed appointments...`);
    const tenantConfigs = new Map<string, Record<string, unknown>>();

    for (const apt of list) {
      const aptTime = new Date(`${apt.date}T${apt.time || "00:00"}:00`);
      if (Number.isNaN(aptTime.getTime()) || aptTime <= now) continue;

      const sent = asNumberArray(apt.reminders_sent);
      const tenantSlug = apt.tenant_slug || "default";
      let tenantConfig = tenantConfigs.get(tenantSlug);
      if (!tenantConfig) {
        const { data: row } = await db
          .from(TENANT_TABLE)
          .select("config_data")
          .eq("tenant_slug", tenantSlug)
          .maybeSingle();
        tenantConfig = obj(row?.config_data);
        tenantConfigs.set(tenantSlug, tenantConfig);
      }

      const wa = obj(tenantConfig.whatsappApi);
      if (!wa.enabled || wa.provider === "none" || !wa.sendReminder) continue;
      const reminders = obj(wa.reminders || obj(tenantConfig.booking).reminders);
      if (reminders.enabled === false) continue;

      const hoursBefore = (Array.isArray(reminders.hoursBefore) ? reminders.hoursBefore : [24, 2])
        .map((h) => parseInt(String(h), 10))
        .filter((h) => h > 0);

      for (const hours of hoursBefore) {
        if (sent.includes(hours)) continue;
        const remindAt = new Date(aptTime.getTime() - hours * 60 * 60 * 1000);
        if (!(now >= remindAt && now < aptTime)) continue;

        const services = obj(tenantConfig.services);
        const activities = obj(tenantConfig.activities);
        const serviceTitle = String(obj(services[apt.service_id || ""]).title || apt.service_id || "");
        const activityTitle = String(obj(activities[apt.activity_id || ""]).title || apt.activity_id || "");
        const brandName = String(obj(tenantConfig.brand).name || "المنشأة الموقرة");
        const customTemplate = String(obj(wa.templates).reminder || "");
        const body = customTemplate
          ? parseTemplate(customTemplate, {
              brandName,
              customerName: apt.customer_name || "",
              phone: apt.phone || "",
              serviceTitle,
              activityTitle,
              date: formatDateArabic(apt.date || ""),
              time: formatTimeArabic(apt.time || "00:00"),
              appointmentId: apt.id,
              hoursBefore: hours,
              reminderLeadText: reminderLeadText(hours),
            })
          : buildReminderMessage(brandName, apt, serviceTitle, activityTitle, hours);

        if (await isPhoneOptedOut(db, apt.phone, tenantSlug)) {
          log(`[PDPL Guard] Skipping appointment reminder for opted-out customer: ${apt.phone}`);
          continue;
        }

        const result = await sendOutboundWhatsapp(tenantSlug, apt.phone || "", body, "reminder", {
          appointmentId: apt.id,
          maxBody: 4000,
        });
        if (result.error) {
          log(`Failed reminder ${hours}h for ${apt.id}: ${result.error}`);
          continue;
        }
        sent.push(hours);
        await db
          .from("mken_appointments")
          .update({ reminders_sent: sent, updated_at: now.toISOString() })
          .eq("id", apt.id);
        log(`Sent reminder ${hours}h for appointment ${apt.id}`);
      }
    }

    log("Checking failed WhatsApp messages to retry...");
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const { data: failedLogs, error: logsError } = await db
      .from("mken_whatsapp_logs")
      .select("id, tenant_slug, phone, body, retry_count")
      .eq("status", "failed")
      .lt("retry_count", 3)
      .gt("created_at", oneDayAgo);

    if (logsError) {
      log(`Failed to fetch failed logs: ${logsError.message}`);
    } else {
      for (const item of failedLogs || []) {
        const retried = await retryFailedWhatsappLog(item);
        log(
          retried.error
            ? `Retry failed for log ${item.id}: ${retried.error}`
            : `Retried log ${item.id}`
        );
      }
    }

    log("Draining queued WhatsApp outbox messages for connected merchants...");
    try {
      const drained = await drainTenantWhatsappOutbox();
      if (drained.processed > 0) {
        log(
          `Outbox drained: processed=${drained.processed}, sent=${drained.sent}, failed=${drained.failed}, skippedOptOut=${drained.skippedOptOut}`
        );
      }
    } catch (outboxErr) {
      log(`Outbox drain skipped: ${outboxErr instanceof Error ? outboxErr.message : String(outboxErr)}`);
    }

    log("Cron job execution finished successfully.");
    return { logs };
  } catch (err) {
    const message = err instanceof Error ? err.message : "فشل الكرون";
    log(`Cron Job Failed: ${message}`);
    return { logs, error: message };
  }
}
