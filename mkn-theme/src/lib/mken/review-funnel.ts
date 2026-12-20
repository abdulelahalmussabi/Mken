import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalTenantSlug, getServiceRoleDb, fetchTenantRow } from "@/lib/mken/tenant";
import { fetchOptedOutPhones, sendOutboundWhatsapp, normalizeWaPhone } from "@/lib/mken/whatsapp";
import type { Locale } from "@/lib/i18n/config";

function resolveTenantLocaleFromConfig(configData: unknown): Locale {
  if (configData && typeof configData === "object") {
    const i18n = (configData as { i18n?: { defaultLocale?: unknown } }).i18n;
    if (i18n?.defaultLocale === "en") return "en";
  }
  return "ar";
}

export async function tenantDefaultLocale(slug: string): Promise<Locale> {
  const row = await fetchTenantRow(slug);
  return resolveTenantLocaleFromConfig(row?.config_data);
}

const DELAY_MS = 30 * 60 * 1000;
const MAX_PER_RUN = 20;
export const REVIEW_COOLDOWN_DAYS = 30;
const COOLDOWN_MS = REVIEW_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export type ReviewRequestStatus =
  | "PENDING"
  | "SENT"
  | "RATED_GOOGLE"
  | "RATED_INTERNAL"
  | "FAILED"
  | "SKIPPED";

interface AppointmentRow {
  id: string;
  tenant_slug?: string | null;
  date?: string | null;
  time?: string | null;
  customer_name?: string | null;
  phone?: string | null;
  status?: string | null;
  payment_status?: string | null;
}

function parseAppointmentEnd(dateText: string, timeText: string): number | null {
  const date = (dateText || "").trim();
  const time = (timeText || "").trim() || "12:00";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const iso = `${date}T${time.length === 5 ? `${time}:00` : time}`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function merchantReviewShortUrl(slug: string): string {
  const key = canonicalTenantSlug(slug);
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://mken.live").replace(/\/$/, "");
  return `${site}/r/${encodeURIComponent(key)}`;
}

/**
 * Direct, neutral, zero-gating review invitation (Google Maps policy + Saudi Consumer Protection compliant).
 * Never pre-filters by star rating and never solicits only positive reviews.
 */
export function buildCompliantReviewMessage(input: {
  businessName: string;
  customerName?: string;
  reviewUrl: string;
  locale?: Locale;
}): string {
  if (input.locale === "en") {
    const greeting = input.customerName?.trim()
      ? `Hello ${input.customerName.trim()},`
      : "Hello,";
    return [
      `${greeting} thank you for visiting ${input.businessName}.`,
      "We would appreciate your honest review of your experience on Google Maps via this direct link:",
      input.reviewUrl,
      "To opt out of follow-up messages, reply: STOP",
    ].join("\n");
  }
  const greeting = input.customerName?.trim()
    ? `مرحباً ${input.customerName.trim()}،`
    : "مرحباً بك،";
  return [
    `${greeting} شكراً لزيارتك ${input.businessName}.`,
    "يسعدنا مشاركة رأيك وتجربتك الصادقة معنا على خرائط Google عبر الرابط المباشر:",
    input.reviewUrl,
    "لإيقاف رسائل المتابعة أرسل: إيقاف",
  ].join("\n");
}

function neutralReplyWithReviewLink(name: string, url: string, stars: number, locale: Locale = "ar"): string {
  const person = name ? ` ${name}` : "";
  if (locale === "en") {
    if (stars <= 3) {
      return `Thank you for your feedback${person}. We take your experience seriously and our team will follow up to improve.\nYou are also welcome to share your honest review directly on Google Maps here:\n${url}`;
    }
    return `Thank you for sharing your feedback${person}. We would appreciate your review directly on Google Maps here:\n${url}`;
  }
  if (stars <= 3) {
    return `شكراً لملاحظتك${person}. نأخذ تجربتك على محمل الجد وسيتابعها الفريق لتحسين الخدمة.\nكما نرحب بمشاركة تقييمك الصادق على خرائط Google مباشرة من هنا:\n${url}`;
  }
  return `شكراً لمشاركتك رأيك${person}. يسعدنا إضافة تقييمك على خرائط Google مباشرة من هنا:\n${url}`;
}

async function hasRecentReviewRequest(
  db: SupabaseClient,
  slug: string,
  phone: string,
  nowMs = Date.now()
): Promise<boolean> {
  const cutoffIso = new Date(nowMs - COOLDOWN_MS).toISOString();
  const { data, error } = await db
    .from("mken_review_requests")
    .select("id, sent_at")
    .eq("tenant_slug", slug)
    .eq("phone", phone)
    .in("status", ["SENT", "RATED_GOOGLE", "RATED_INTERNAL"])
    .gte("sent_at", cutoffIso)
    .limit(1)
    .maybeSingle();

  if (error) return false;
  return Boolean(data?.id);
}

export function parseStarRating(text: string): number | null {
  const trimmed = (text || "").trim();
  const digit = trimmed.match(/^([1-5])(?:\s*(?:نجوم|نجمة|star|stars))?$/i);
  if (digit) return Number(digit[1]);
  if (/ممتاز|رائع|خمس/.test(trimmed)) return 5;
  if (/جيد جدا|أربع/.test(trimmed)) return 4;
  if (/متوسط|ثلاث/.test(trimmed)) return 3;
  if (/سيء|سيئ|نجمتين/.test(trimmed)) return 2;
  if (/فظيع|نجمة واحدة|أسوأ/.test(trimmed)) return 1;
  return null;
}

export async function sendCompliantReviewRequest(input: {
  slug: string;
  phoneRaw: string;
  customerName?: string;
  appointmentId?: string;
  nowMs?: number;
}): Promise<{
  ok: boolean;
  status: ReviewRequestStatus | "BLOCKED_OPT_OUT" | "BLOCKED_COOLDOWN";
  requestId?: string;
  reviewUrl?: string;
  error?: string;
}> {
  const slug = canonicalTenantSlug(input.slug);
  const phone = normalizeWaPhone(input.phoneRaw);
  if (!slug) return { ok: false, status: "FAILED", error: "المنشأة غير محددة" };
  if (!phone) return { ok: false, status: "FAILED", error: "رقم الجوال غير صالح" };

  const db = getServiceRoleDb();
  if (!db) return { ok: false, status: "FAILED", error: "قاعدة البيانات غير مهيأة على الخادم" };

  const optedOut = await fetchOptedOutPhones(db, slug);
  if (optedOut.has(phone)) {
    return {
      ok: false,
      status: "BLOCKED_OPT_OUT",
      error: "العميل مسجّل في قائمة إيقاف الرسائل (DNC/Opt-Out) لهذه المنشأة.",
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const coolingDown = await hasRecentReviewRequest(db, slug, phone, nowMs);
  if (coolingDown) {
    return {
      ok: false,
      status: "BLOCKED_COOLDOWN",
      error: `تم إرسال طلب تقييم لهذا الرقم خلال آخر ${REVIEW_COOLDOWN_DAYS} يوماً. يُمنع التكرار حفاظاً على تجربة العميل.`,
    };
  }

  const tenant = await fetchTenantRow(slug);
  const brand = tenant?.config_data?.brand?.name || tenant?.business_name || slug;
  const reviewUrl = merchantReviewShortUrl(slug);
  const customerName = (input.customerName || "").trim();

  const { data: inserted, error: insertError } = await db
    .from("mken_review_requests")
    .insert({
      tenant_slug: slug,
      appointment_id: input.appointmentId || null,
      phone,
      customer_name: customerName,
      status: "PENDING",
      google_review_url: reviewUrl,
    })
    .select("id")
    .maybeSingle();

  if (insertError && !/does not exist|42P01/i.test(insertError.message)) {
    return { ok: false, status: "FAILED", error: insertError.message };
  }
  const requestId = inserted?.id as string | undefined;

  const message = buildCompliantReviewMessage({
    businessName: brand,
    customerName,
    reviewUrl,
    locale: resolveTenantLocaleFromConfig(tenant?.config_data),
  });

  const send = await sendOutboundWhatsapp(slug, phone, message, "review_request");
  if (send.error) {
    if (requestId) {
      await db.from("mken_review_requests").update({ status: "FAILED" }).eq("id", requestId);
    }
    return { ok: false, status: "FAILED", requestId, reviewUrl, error: send.error };
  }

  if (requestId) {
    await db
      .from("mken_review_requests")
      .update({
        status: "SENT",
        sent_at: new Date(nowMs).toISOString(),
        google_review_url: reviewUrl,
      })
      .eq("id", requestId);
  }

  return { ok: true, status: "SENT", requestId, reviewUrl };
}

export async function dispatchDueReviewRequests(): Promise<{
  sent: number;
  skipped: number;
  failed: number;
  error?: string;
}> {
  const db = getServiceRoleDb();
  if (!db) return { sent: 0, skipped: 0, failed: 0, error: "قاعدة البيانات غير مهيأة" };

  const { data, error } = await db
    .from("mken_appointments")
    .select("id, tenant_slug, date, time, customer_name, phone, status, payment_status")
    .in("status", ["confirmed", "completed"])
    .order("date", { ascending: false })
    .limit(80);

  if (error) {
    if (/does not exist|42P01/i.test(error.message)) {
      return { sent: 0, skipped: 0, failed: 0 };
    }
    return { sent: 0, skipped: 0, failed: 0, error: error.message };
  }

  const now = Date.now();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const optedOutCache = new Map<string, Set<string>>();

  for (const row of (data || []) as AppointmentRow[]) {
    if (sent + failed >= MAX_PER_RUN) break;
    const slug = canonicalTenantSlug(row.tenant_slug || "");
    const phone = normalizeWaPhone(row.phone || "");
    if (!slug || !phone) {
      skipped += 1;
      continue;
    }
    const end = parseAppointmentEnd(row.date || "", row.time || "");
    if (!end || now < end + DELAY_MS) {
      skipped += 1;
      continue;
    }

    const { data: existing } = await db
      .from("mken_review_requests")
      .select("id, status")
      .eq("tenant_slug", slug)
      .eq("appointment_id", row.id)
      .maybeSingle();
    if (existing && existing.status !== "FAILED" && existing.status !== "PENDING") {
      skipped += 1;
      continue;
    }

    let optedOut = optedOutCache.get(slug);
    if (!optedOut) {
      optedOut = await fetchOptedOutPhones(db, slug);
      optedOutCache.set(slug, optedOut);
    }
    if (optedOut.has(phone)) {
      skipped += 1;
      continue;
    }

    if (await hasRecentReviewRequest(db, slug, phone, now)) {
      skipped += 1;
      continue;
    }

    const tenant = await fetchTenantRow(slug);
    const brand = tenant?.config_data?.brand?.name || tenant?.business_name || slug;
    const reviewUrl = merchantReviewShortUrl(slug);

    let requestId = existing?.id as string | undefined;
    if (!requestId) {
      const { error: insertError, data: inserted } = await db
        .from("mken_review_requests")
        .insert({
          tenant_slug: slug,
          appointment_id: row.id,
          phone,
          customer_name: row.customer_name || "",
          status: "PENDING",
          google_review_url: reviewUrl,
        })
        .select("id")
        .maybeSingle();

      if (insertError || !inserted) {
        failed += 1;
        continue;
      }
      requestId = inserted.id;
    }

    const message = buildCompliantReviewMessage({
      businessName: brand,
      customerName: row.customer_name || "",
      reviewUrl,
      locale: resolveTenantLocaleFromConfig(tenant?.config_data),
    });
    const send = await sendOutboundWhatsapp(slug, phone, message, "review_request");
    if (send.error) {
      await db.from("mken_review_requests").update({ status: "FAILED" }).eq("id", requestId);
      failed += 1;
      continue;
    }

    await db
      .from("mken_review_requests")
      .update({ status: "SENT", sent_at: new Date(now).toISOString(), google_review_url: reviewUrl })
      .eq("id", requestId);
    sent += 1;
  }

  return { sent, skipped, failed };
}

/**
 * Backward-compatible handler for in-flight SENT review rows.
 * Always returns the neutral direct Google review link regardless of star rating (zero gating).
 */
export async function handleReviewRatingReply(
  slug: string,
  phoneRaw: string,
  text: string
): Promise<{ handled: boolean; reply?: string }> {
  const db = getServiceRoleDb();
  if (!db) return { handled: false };
  const tenantSlug = canonicalTenantSlug(slug);
  const phone = normalizeWaPhone(phoneRaw);
  const stars = parseStarRating(text);
  if (!tenantSlug || !phone || !stars) return { handled: false };

  const { data } = await db
    .from("mken_review_requests")
    .select("id, customer_name, google_review_url")
    .eq("tenant_slug", tenantSlug)
    .eq("phone", phone)
    .eq("status", "SENT")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data?.id) return { handled: false };

  const url = (data.google_review_url || "").trim() || merchantReviewShortUrl(tenantSlug);
  await db
    .from("mken_review_requests")
    .update({
      stars,
      status: "RATED_GOOGLE",
      rated_at: new Date().toISOString(),
    })
    .eq("id", data.id);

  const locale = await tenantDefaultLocale(tenantSlug);
  return {
    handled: true,
    reply: neutralReplyWithReviewLink(data.customer_name || "", url, stars, locale),
  };
}

export interface ReviewRequestRow {
  id: string;
  phone: string;
  customerName: string;
  stars: number | null;
  status: ReviewRequestStatus;
  appointmentId: string;
  sentAt: string;
  ratedAt: string;
}

export async function listReviewRequests(
  slug: string
): Promise<{ requests?: ReviewRequestRow[]; error?: string }> {
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم" };
  const { data, error } = await db
    .from("mken_review_requests")
    .select("id, phone, customer_name, stars, status, appointment_id, sent_at, rated_at")
    .eq("tenant_slug", canonicalTenantSlug(slug))
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) {
    if (/does not exist|42P01/i.test(error.message)) return { requests: [] };
    return { error: error.message };
  }
  return {
    requests: ((data || []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id || ""),
      phone: String(row.phone || ""),
      customerName: String(row.customer_name || ""),
      stars: row.stars == null ? null : Number(row.stars),
      status: (row.status as ReviewRequestStatus) || "PENDING",
      appointmentId: String(row.appointment_id || ""),
      sentAt: String(row.sent_at || ""),
      ratedAt: String(row.rated_at || ""),
    })),
  };
}
