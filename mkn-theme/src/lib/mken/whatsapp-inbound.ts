import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createPublicAppointment } from "@/lib/mken/appointments";
import { handleReviewRatingReply } from "@/lib/mken/review-funnel";
import { listOpenSlots } from "@/lib/mken/slots";
import { fetchTenantRow, getServiceRoleDb, TENANT_TABLE } from "@/lib/mken/tenant";
import { decryptTenantSecret, redactSecrets } from "@/lib/mken/tenant-secrets";
import { generateAIReply, resolveSiteDomain } from "@/lib/mken/whatsapp-ai-agent";
import { matchCannedReply } from "@/lib/mken/whatsapp-canned-replies";
import {
  recordWhatsappUsageEvent,
  touchWhatsappContactActivity,
} from "@/lib/mken/whatsapp-isolation";
import {
  isWhatsappOptInMessage,
  isWhatsappOptOutMessage,
  logInboundWhatsapp,
  normalizeWaPhone,
  sendOutboundWhatsapp,
  whatsappApiIsReady,
  type WhatsappOutboundEvent,
} from "@/lib/mken/whatsapp";

type Json = Record<string, unknown>;

type ToolCall = {
  type: "tool_call";
  name: string;
  args: Record<string, string | undefined>;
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

function safeRedact(value: unknown): string {
  return typeof redactSecrets === "function"
    ? redactSecrets(value)
    : value instanceof Error
      ? value.message
      : String(value ?? "");
}

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function waConfig(config: Json) {
  return asRecord(config.whatsappApi);
}

function waEnabled(config: Json): boolean {
  return whatsappApiIsReady(config.whatsappApi);
}

type TenantRow = {
  tenant_slug: string;
  phone?: string | null;
  config_data?: unknown;
};

type ServiceDb = NonNullable<ReturnType<typeof getServiceRoleDb>>;

type MessageProcessResult = {
  status: "success" | "ignored" | "error";
  message: string;
  httpStatus?: number;
};

function waPhoneNumberId(config: Json): string {
  const wa = waConfig(config);
  return str(wa.phoneNumberId).trim() || (str(wa.provider) === "whatsapp_business" ? str(wa.instanceId).trim() : "");
}

function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!signatureHeader) return false;
  const parts = signatureHeader.split("=");
  if (parts.length !== 2 || parts[0] !== "sha256") return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(parts[1], expected);
}

function verifyTwilioSignature(request: Request, body: Json, authToken: string): boolean {
  const signature = request.headers.get("x-twilio-signature");
  if (!signature) return false;

  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") || url.protocol.replace(":", "") || "https";
  const host = request.headers.get("host") || url.host;
  const fullUrl = `${proto}://${host}${url.pathname}${url.search}`;

  const sortedKeys = Object.keys(body).sort();
  let dataStr = fullUrl;
  for (const key of sortedKeys) {
    dataStr += key + String(body[key] ?? "");
  }

  const expected = createHmac("sha1", authToken).update(dataStr).digest("base64");
  return safeEqual(signature, expected);
}

function formatDateArabic(dateStr: string): string {
  try {
    const d = new Date(`${dateStr}T12:00:00`);
    return `${AR_DAYS[d.getDay()]} ${d.getDate()} ${AR_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return dateStr;
  }
}

function formatTimeArabic(time: string): string {
  try {
    const parts = time.split(":");
    const h = Number.parseInt(parts[0], 10);
    const suffix = h < 12 ? "صباحاً" : "مساءً";
    const display = h > 12 ? h - 12 : h === 0 ? 12 : h;
    return `${display}:${parts[1]} ${suffix}`;
  } catch {
    return time;
  }
}

function paymentLink(siteDomain: string, appointmentId: string): string {
  return `https://${siteDomain}/book?apt_id=${appointmentId}`;
}

function extractInteractiveText(message: Json): string {
  const interactive = asRecord(message.interactive);
  const buttonReply = asRecord(interactive.button_reply);
  const listReply = asRecord(interactive.list_reply);
  const button = asRecord(message.button);
  return (
    str(buttonReply.title) ||
    str(listReply.title) ||
    str(button.text) ||
    str(buttonReply.id) ||
    str(listReply.id)
  );
}

function extractMetaMessageText(message: Json): string {
  const type = str(message.type);
  if (type === "text") return str(asRecord(message.text).body).trim();
  if (type === "interactive" || type === "button") return extractInteractiveText(message).trim();
  return "[غير مقروء - ميديا/مستند/تفاعل]";
}

function parseNonMetaInbound(body: Json): { phone: string; text: string; provider: string; messageId: string } {
  if (str(body.From) && str(body.Body)) {
    return {
      phone: str(body.From).replace("whatsapp:", "").replace("+", "").trim(),
      text: str(body.Body).trim(),
      provider: "twilio",
      messageId: str(body.MessageSid).trim() || str(body.SmsMessageSid).trim(),
    };
  }

  const data = asRecord(body.data);
  if (str(data.from) && str(data.body)) {
    return {
      phone: str(data.from).split("@")[0].replace("+", "").trim(),
      text: str(data.body).trim(),
      provider: "ultramsg",
      messageId: data.id != null ? String(data.id).trim() : "",
    };
  }

  return { phone: "", text: "", provider: "unknown", messageId: "" };
}

async function findTenantByPhoneNumberId(phoneNumberId: string): Promise<TenantRow | null> {
  const normalized = phoneNumberId.trim();
  if (!normalized) return null;
  const db = getServiceRoleDb();
  if (!db) return null;
  const { data } = await db.from(TENANT_TABLE).select("tenant_slug, phone, config_data");
  const rows = Array.isArray(data) ? (data as TenantRow[]) : [];
  const matches = rows.filter((row) => {
    const config = asRecord(row.config_data);
    const configuredId = waPhoneNumberId(config);
    return waEnabled(config) && Boolean(configuredId) && safeEqual(configuredId, normalized);
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    console.error("whatsapp-webhook: ambiguous phone_number_id matched multiple tenants — rejecting fail-closed", {
      matchCount: matches.length,
    });
  }
  return null;
}

async function resolveTenant(querySlug: string, phoneNumberId: string): Promise<TenantRow | null> {
  const slug = querySlug.trim().toLowerCase();
  const normalizedPhoneNumberId = phoneNumberId.trim();
  if (normalizedPhoneNumberId) {
    // Strict tenant isolation: when payload specifies metadata.phone_number_id,
    // never fall back to ?tenant=, "default", or any ready tenant.
    // When ?tenant= is explicitly specified, require that tenant's configured phone_number_id to match.
    if (slug) {
      const scoped = (await fetchTenantRow(slug)) as TenantRow | null;
      if (!scoped?.config_data) return null;
      const scopedConfig = asRecord(scoped.config_data);
      const configuredId = waPhoneNumberId(scopedConfig);
      return waEnabled(scopedConfig) && Boolean(configuredId) && safeEqual(configuredId, normalizedPhoneNumberId)
        ? scoped
        : null;
    }
    return findTenantByPhoneNumberId(normalizedPhoneNumberId);
  }
  // Fail closed: non-Meta webhooks MUST specify an explicit ?tenant= slug.
  // Never fall back to "default" or any arbitrary ready tenant.
  if (slug) {
    const row = await fetchTenantRow(slug);
    if (row) return row as TenantRow;
  }
  return null;
}

async function replyAndLog(
  tenantSlug: string,
  phone: string,
  text: string,
  eventType: WhatsappOutboundEvent = "chatbot_reply"
) {
  return sendOutboundWhatsapp(tenantSlug, phone, text, eventType, { maxBody: 4000 });
}

async function processMetaStatuses(
  db: ServiceDb,
  tenant: TenantRow,
  statuses: unknown[]
): Promise<number> {
  let recorded = 0;
  for (const rawStatus of statuses) {
    const st = asRecord(rawStatus);
    const metaMessageId = str(st.id).trim();
    const deliveryStatus = str(st.status).trim().toLowerCase();
    const recipient = normalizeWaPhone(str(st.recipient_id).replace("+", "").trim());
    const pricing = asRecord(st.pricing);
    const conversation = asRecord(st.conversation);
    const pricingCategory =
      str(pricing.category).trim().toLowerCase() ||
      str(asRecord(conversation.origin).type).trim().toLowerCase() ||
      "unknown";
    const billable = typeof pricing.billable === "boolean" ? pricing.billable : null;
    const pricingModel = str(pricing.pricing_model).trim() || null;
    const conversationId = str(conversation.id).trim() || null;

    if (metaMessageId && deliveryStatus) {
      try {
        await db
          .from("mken_whatsapp_logs")
          .update({
            delivery_status: deliveryStatus,
            ...(pricingCategory !== "unknown" ? { pricing_category: pricingCategory } : {}),
          })
          .eq("tenant_slug", tenant.tenant_slug)
          .eq("meta_message_id", metaMessageId);
      } catch {
        // Non-fatal if additive columns not yet migrated.
      }
    }

    if (metaMessageId || conversationId) {
      await recordWhatsappUsageEvent(db, {
        tenantSlug: tenant.tenant_slug,
        metaMessageId: metaMessageId || null,
        phone: recipient || null,
        direction: "outbound",
        conversationId,
        pricingCategory,
        billable,
        pricingModel,
        source: "meta_webhook_pricing",
        status: deliveryStatus || null,
      });
      recorded += 1;
    }
  }
  return recorded;
}

export function whatsappVerifyResponse(request: Request): NextResponse {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const tenantSlug = url.searchParams.get("tenant") || url.searchParams.get("slug") || "default";

  if (!mode && !token) {
    return NextResponse.json({
      ok: true,
      service: "mken-whatsapp-webhook",
      tenant: tenantSlug,
      message: "Webhook endpoint is live. Meta must POST inbound messages here. Subscribe the messages field in developers.facebook.com → WhatsApp → Configuration.",
    });
  }

  const verifyToken = (process.env.WHATSAPP_VERIFY_TOKEN || "").trim();
  if (!verifyToken) {
    console.error("whatsapp-webhook: WHATSAPP_VERIFY_TOKEN is not configured");
    return new NextResponse("Webhook verify token not configured", { status: 500 });
  }
  if (mode === "subscribe" && token && safeEqual(token, verifyToken)) {
    return new NextResponse(challenge || "", { status: 200 });
  }
  return new NextResponse("Forbidden: Token mismatch", { status: 403 });
}

function requireValidMetaSignature(rawBody: string, request: Request): NextResponse | null {
  const appSecret = (process.env.WHATSAPP_APP_SECRET || "").trim();
  if (!appSecret) {
    console.error("whatsapp-webhook: WHATSAPP_APP_SECRET is not configured");
    return NextResponse.json({ error: "WHATSAPP_APP_SECRET not configured" }, { status: 500 });
  }
  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyMetaSignature(rawBody, signature, appSecret)) {
    console.warn("whatsapp-webhook: Meta signature missing or invalid");
    return NextResponse.json({ error: "Forbidden: Invalid Meta signature" }, { status: 403 });
  }
  return null;
}

export async function handleWhatsappInbound(request: Request): Promise<NextResponse> {
  const rawBody = await request.text();
  const contentType = request.headers.get("content-type") || "";
  let body: Json = {};
  if (contentType.includes("application/json") || rawBody.trim().startsWith("{")) {
    try {
      body = asRecord(JSON.parse(rawBody || "{}"));
    } catch {
      body = {};
    }
  } else if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(rawBody);
    params.forEach((value, key) => {
      body[key] = value;
    });
  }

  const isMetaObject = str(body.object) === "whatsapp_business_account";
  const isMetaRequest = isMetaObject || Boolean(request.headers.get("x-hub-signature-256"));
  if (isMetaRequest) {
    const sigErr = requireValidMetaSignature(rawBody, request);
    if (sigErr) return sigErr;
  }

  const url = new URL(request.url);
  const querySlug = (url.searchParams.get("tenant") || url.searchParams.get("slug") || "").trim().toLowerCase();
  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ error: "Supabase credentials missing" }, { status: 500 });
  }

  if (isMetaObject) {
    const entries = Array.isArray(body.entry) ? body.entry : [];
    const tenantCache = new Map<string, TenantRow | null>();
    let totalMessages = 0;
    let processedCount = 0;
    let failedCount = 0;

    for (const rawEntry of entries) {
      const entry = asRecord(rawEntry);
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const rawChange of changes) {
        const change = asRecord(rawChange);
        const value = asRecord(change.value);
        const messages = Array.isArray(value.messages) ? value.messages : [];
        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        if (messages.length === 0 && statuses.length === 0) {
          continue;
        }

        const phoneNumberId = str(asRecord(value.metadata).phone_number_id).trim();
        if (!phoneNumberId) {
          console.warn("whatsapp-webhook: missing phone_number_id in change", { tenantSlug: querySlug });
          continue;
        }

        let tenant: TenantRow | null;
        if (tenantCache.has(phoneNumberId)) {
          tenant = tenantCache.get(phoneNumberId) ?? null;
        } else {
          tenant = await resolveTenant(querySlug, phoneNumberId);
          tenantCache.set(phoneNumberId, tenant);
        }

        if (!tenant?.config_data || !waEnabled(asRecord(tenant.config_data))) {
          console.warn("whatsapp-webhook: unmatched or disabled tenant for phone_number_id", {
            tenantSlug: tenant?.tenant_slug || querySlug,
          });
          continue;
        }

        if (statuses.length > 0) {
          await processMetaStatuses(db, tenant, statuses);
        }
        if (messages.length === 0) {
          continue;
        }

        const config = asRecord(tenant.config_data);
        for (const rawMsg of messages) {
          const msg = asRecord(rawMsg);
          const phone = normalizeWaPhone(str(msg.from).replace("+", "").trim());
          const bodyText = extractMetaMessageText(msg);
          const messageId = str(msg.id).trim();
          if (!phone || !bodyText) continue;

          totalMessages += 1;
          try {
            const result = await processSingleInboundMessage({
              db,
              tenant,
              config,
              phone,
              bodyText,
              provider: "whatsapp_business",
              messageId,
            });
            if (result.status === "error") {
              failedCount += 1;
            } else if (result.status === "success") {
              processedCount += 1;
            }
          } catch (msgErr) {
            failedCount += 1;
            console.error("whatsapp-webhook: message processing failed", {
              tenantSlug: tenant.tenant_slug,
              error: msgErr instanceof Error ? msgErr.message : String(msgErr),
            });
          }
        }
      }
    }

    if (processedCount === 0) {
      return NextResponse.json({
        status: "ignored",
        processed: 0,
        total: totalMessages,
        ...(failedCount > 0 ? { failed: failedCount } : {}),
      });
    }

    return NextResponse.json({
      status: "success",
      message: "Inbound message processed",
      processed: processedCount,
      total: totalMessages,
      ...(failedCount > 0 ? { failed: failedCount } : {}),
    });
  }

  const parsed = parseNonMetaInbound(body);
  const tenant = await resolveTenant(querySlug, "");
  console.info("whatsapp-webhook POST", {
    object: str(body.object) || "none",
    hasPhone: Boolean(parsed.phone),
    hasText: Boolean(parsed.text.trim()),
    tenant: tenant?.tenant_slug || "",
  });
  if (!tenant?.config_data) {
    console.warn("whatsapp-webhook: tenant config not found", { tenantSlug: querySlug });
    return NextResponse.json({ status: "ignored", message: "Tenant config not found" });
  }

  const tenantSlug = tenant.tenant_slug;
  const config = asRecord(tenant.config_data);
  const wa = waConfig(config);
  if (!waEnabled(config)) {
    console.warn("whatsapp-webhook: WhatsApp API not enabled", { tenantSlug });
    return NextResponse.json({ status: "ignored", message: "WhatsApp API not enabled for tenant" });
  }

  if (str(wa.provider) === "twilio") {
    const rawToken = str(wa.token);
    let twilioAuthToken = "";
    try {
      twilioAuthToken = rawToken ? decryptTenantSecret(rawToken).trim() : "";
    } catch {
      twilioAuthToken = "";
    }
    if (!twilioAuthToken) {
      console.warn("whatsapp-webhook: Twilio auth token not configured", { tenantSlug });
      return NextResponse.json({ error: "Forbidden: Twilio auth token not configured" }, { status: 403 });
    }
    if (!verifyTwilioSignature(request, body, twilioAuthToken)) {
      console.warn("whatsapp-webhook: Invalid Twilio signature", { tenantSlug });
      return NextResponse.json({ error: "Forbidden: Invalid Twilio signature" }, { status: 403 });
    }
  } else if (str(wa.provider) === "whatsapp_business" && !isMetaRequest) {
    const sigErr = requireValidMetaSignature(rawBody, request);
    if (sigErr) return sigErr;
  } else if (str(wa.provider) === "ultramsg" || str(wa.provider) === "custom") {
    const rawWebhookSecret = str(wa.webhookSecret);
    if (rawWebhookSecret) {
      let expectedSecret = "";
      try {
        expectedSecret = decryptTenantSecret(rawWebhookSecret).trim();
      } catch {
        expectedSecret = "";
      }
      const providedSecret = (
        request.headers.get("x-mken-webhook-secret") ||
        request.headers.get("x-webhook-secret") ||
        url.searchParams.get("secret") ||
        ""
      ).trim();
      if (!expectedSecret || !providedSecret || !safeEqual(providedSecret, expectedSecret)) {
        console.warn("whatsapp-webhook: Invalid tenant webhook secret", { tenantSlug });
        return NextResponse.json({ error: "Forbidden: Invalid webhook secret" }, { status: 403 });
      }
    }
  }

  const phone = normalizeWaPhone(parsed.phone);
  const bodyText = parsed.text.trim();
  if (!phone || !bodyText) {
    return NextResponse.json({ status: "ignored", message: "No message contents found" });
  }

  const result = await processSingleInboundMessage({
    db,
    tenant,
    config,
    phone,
    bodyText,
    provider: parsed.provider,
    messageId: parsed.messageId,
  });
  return NextResponse.json(
    { status: result.status, message: result.message },
    result.httpStatus ? { status: result.httpStatus } : undefined
  );
}

async function processSingleInboundMessage({
  db,
  tenant,
  config,
  phone,
  bodyText,
  provider,
  messageId,
}: {
  db: ServiceDb;
  tenant: TenantRow;
  config: Json;
  phone: string;
  bodyText: string;
  provider: string;
  messageId?: string;
}): Promise<MessageProcessResult> {
  const tenantSlug = tenant.tenant_slug;

  if (messageId) {
    try {
      const { error: dedupErr } = await db.from("mken_whatsapp_inbound_dedup").insert({
        provider,
        message_id: messageId,
        phone,
        tenant_slug: tenantSlug,
        received_at: new Date().toISOString(),
      });
      if (dedupErr) {
        const errRecord = asRecord(dedupErr);
        const errCode = str(errRecord.code);
        const errMsg = str(errRecord.message).toLowerCase();
        if (errCode === "23505" || errMsg.includes("unique") || errMsg.includes("duplicate")) {
          console.info("whatsapp-webhook: duplicate inbound message ignored", { tenantSlug });
          return { status: "ignored", message: "Duplicate message ignored" };
        }
        console.error("whatsapp-webhook: dedup insert failed", {
          tenantSlug,
          provider,
          code: errCode || undefined,
          error: str(errRecord.message) || String(dedupErr),
        });
      }
    } catch (dedupEx) {
      console.warn("whatsapp-webhook: dedup check skipped", {
        tenantSlug,
        error: dedupEx instanceof Error ? dedupEx.message : String(dedupEx),
      });
    }
  }

  await logInboundWhatsapp(tenantSlug, phone, bodyText, provider);
  await touchWhatsappContactActivity(db, {
    tenantSlug,
    phone,
    direction: "inbound",
  });
  await recordWhatsappUsageEvent(db, {
    tenantSlug,
    metaMessageId: messageId || null,
    phone,
    direction: "inbound",
    eventType: "inbound",
    pricingCategory: "service",
    source: "inbound_webhook",
    status: "received",
  });

  if (isWhatsappOptOutMessage(bodyText)) {
    let dncSaved = false;
    try {
      const nowIso = new Date().toISOString();
      const { error: dncError } = await db.from("mken_dnc_list").upsert(
        {
          tenant_slug: tenantSlug,
          phone,
          reason: "customer_opt_out",
          source: "whatsapp_inbound",
          active: true,
          updated_at: nowIso,
        },
        { onConflict: "tenant_slug,phone" }
      );
      if (dncError) {
        console.error("whatsapp-webhook: dnc opt-out upsert failed", { tenantSlug, error: safeRedact(dncError.message) });
      } else {
        dncSaved = true;
      }
    } catch (dncErr) {
      console.error("whatsapp-webhook: dnc opt-out upsert failed", { tenantSlug, error: safeRedact(dncErr) });
    }
    if (dncSaved) {
      await touchWhatsappContactActivity(db, {
        tenantSlug,
        phone,
        direction: "inbound",
        optInStatus: "opted_out",
      });
      await replyAndLog(tenantSlug, phone, "تم إيقاف الرسائل التسويقية لهذا الرقم بنجاح.", "opt_out_ack");
      return { status: "success", message: "Opt-out recorded" };
    }
    return { status: "error", message: "Opt-out failed", httpStatus: 500 };
  }

  if (isWhatsappOptInMessage(bodyText)) {
    let dncSaved = false;
    try {
      const nowIso = new Date().toISOString();
      const { error: dncError } = await db.from("mken_dnc_list").upsert(
        {
          tenant_slug: tenantSlug,
          phone,
          reason: "customer_opt_in",
          source: "whatsapp_inbound",
          active: false,
          updated_at: nowIso,
        },
        { onConflict: "tenant_slug,phone" }
      );
      if (dncError) {
        console.error("whatsapp-webhook: dnc opt-in upsert failed", { tenantSlug, error: safeRedact(dncError.message) });
      } else {
        dncSaved = true;
      }
    } catch (dncErr) {
      console.error("whatsapp-webhook: dnc opt-in upsert failed", { tenantSlug, error: safeRedact(dncErr) });
    }
    if (dncSaved) {
      await touchWhatsappContactActivity(db, {
        tenantSlug,
        phone,
        direction: "inbound",
        optInStatus: "opted_in",
      });
      await replyAndLog(tenantSlug, phone, "تم إعادة تفعيل الرسائل التسويقية لهذا الرقم بنجاح.", "opt_in_ack");
      return { status: "success", message: "Opt-in recorded" };
    }
    return { status: "error", message: "Opt-in failed", httpStatus: 500 };
  }

  try {
    const review = await handleReviewRatingReply(tenantSlug, phone, bodyText);
    if (review.handled && review.reply) {
      await replyAndLog(tenantSlug, phone, review.reply);
      return { status: "success", message: "Review funnel handled" };
    }
  } catch (error) {
    console.warn("whatsapp-webhook: review funnel skipped", error);
  }

  const cleanedMsg = bodyText.toLowerCase();
  const brandName =
    /لوحة التحكم|admin|dashboard|تحكم عامة/i.test(str(asRecord(config.brand).name))
      ? "مكّن لايف"
      : str(asRecord(config.brand).name) || "مكّن لايف";
  const siteDomain = resolveSiteDomain(config);
  let replyText = "";

  const isCancel =
    (cleanedMsg.includes("إلغاء") || cleanedMsg.includes("الغاء") || cleanedMsg.includes("ألغ") || cleanedMsg.includes("الغ")) &&
    (cleanedMsg.includes("موعد") || cleanedMsg.includes("حجز"));

  if (isCancel) {
    const { data: apts } = await db
      .from("mken_appointments")
      .select("*")
      .eq("tenant_slug", tenantSlug)
      .eq("phone", phone)
      .in("status", ["confirmed", "pending"])
      .order("date", { ascending: false })
      .order("time", { ascending: false })
      .limit(1);

    if (apts && apts.length > 0) {
      const apt = apts[0] as Json;
      if (str(apt.payment_status) === "paid") {
        await db
          .from("mken_appointments")
          .update({ cancel_requested_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("id", apt.id);
        replyText = "طلبك قيد المراجعة ولن يُسترد المبلغ إلا بعد اعتماد المنشأة";
        const merchantPhone = normalizeWaPhone(str(tenant.phone) || str(config.phone));
        if (merchantPhone) {
          const merchantMsg = `⚠️ طلب إلغاء موعد مدفوع يحتاج اعتمادك\nرقم الموعد: ${str(apt.id)}\nالمبلغ: ${apt.payment_amount || 0}\nجوال العميل: ${phone}`;
          void replyAndLog(tenantSlug, merchantPhone, merchantMsg);
        }
      } else {
        await db
          .from("mken_appointments")
          .update({ status: "cancelled", updated_at: new Date().toISOString() })
          .eq("id", apt.id);
        replyText = `تم إلغاء موعدك القادم بنجاح.\nالخدمة: ${str(apt.service_id)}\nالتاريخ: ${formatDateArabic(str(apt.date))} - الوقت: ${formatTimeArabic(str(apt.time))}\n\nنشكرك لتفهمك!`;
      }
    } else {
      replyText = "عذراً، لم نجد أي موعد نشط ومسجل برقم جوالك حالياً لإلغائه.";
    }
  } else {
    let appointmentsInfo = "لا توجد مواعيد قادمة مسجلة لهذا العميل.";
    try {
      const { data: apts } = await db
        .from("mken_appointments")
        .select("service_id,date,time,status")
        .eq("tenant_slug", tenantSlug)
        .eq("phone", phone)
        .in("status", ["confirmed", "pending"])
        .order("date", { ascending: true })
        .order("time", { ascending: true })
        .limit(3);
      if (apts && apts.length > 0) {
        appointmentsInfo = apts
          .map(
            (apt, i) =>
              `${i + 1}. ${apt.service_id} — ${formatDateArabic(apt.date)} ${formatTimeArabic(apt.time)} (${
                apt.status === "confirmed" ? "مؤكد" : "قيد الانتظار"
              })`
          )
          .join("\n");
      }
    } catch {
      appointmentsInfo = "";
    }

    let conversationHistory: Array<{ role: string; text: string }> = [];
    try {
      const { data: recentLogs } = await db
        .from("mken_whatsapp_logs")
        .select("event_type, body")
        .eq("tenant_slug", tenantSlug)
        .eq("phone", phone)
        .order("created_at", { ascending: false })
        .limit(8);
      conversationHistory = (recentLogs || [])
        .reverse()
        .slice(0, -1)
        .map((row) => ({
          role: row.event_type === "inbound" ? "customer" : "agent",
          text: str(row.body),
        }))
        .filter((turn) => turn.text.trim());
    } catch {
      conversationHistory = [];
    }

    let cannedReply = "";
    try {
      cannedReply = String(matchCannedReply(bodyText, config, { conversationHistory, appointmentsInfo }) || "").trim();
    } catch {
      cannedReply = "";
    }

    if (cannedReply) {
      replyText = cannedReply;
    } else {
    const aiReply = (await generateAIReply(
      bodyText,
      config,
      tenantSlug,
      phone,
      appointmentsInfo,
      conversationHistory,
      null
    )) as string | ToolCall;

    if (aiReply && typeof aiReply === "object" && aiReply.type === "tool_call") {
      try {
        const args = aiReply.args || {};
        if (aiReply.name === "list_slots") {
          const date = str(args.date);
          const available = date ? await listOpenSlots({ tenantSlug, date }) : [];
          replyText =
            available.length > 0
              ? `الأوقات المتاحة في ${date} هي:\n${available.join(" | ")}\n\nللحجز، يرجى تزويدي بالوقت المناسب لك والخدمة التي ترغب بها.`
              : `لا توجد أوقات متاحة في ${date || "هذا اليوم"}.`;
        } else if (aiReply.name === "create_booking") {
          const price = Number.parseFloat(String(args.servicePrice || "0").replace(/[^\d.]/g, "")) || 0;
          const booking = await createPublicAppointment({
            tenantSlug,
            customerName: str(args.name) || "عميل واتساب",
            phone,
            date: str(args.date),
            time: str(args.time).slice(0, 5),
            serviceId: str(args.serviceId) || "general",
            serviceName: str(args.serviceName),
            servicePrice: str(args.servicePrice),
            paymentAmount: price > 0 ? price : undefined,
            notes: "عبر واتساب",
          });
          if (booking.error || !booking.appointment) {
            replyText = `عذراً: ${booking.error || "تعذّر إنشاء الحجز"}`;
          } else {
            replyText = `تم تسجيل حجزك مبدئياً بنجاح! 📅\nالخدمة: ${args.serviceName || args.serviceId}\nالتاريخ: ${args.date}\nالوقت: ${args.time}`;
            const payment = asRecord(config.payment);
            const paymentEnabled = payment.enabled === true && str(payment.provider) !== "none";
            if (price > 0 && paymentEnabled) {
              replyText += `\n\nلإكمال الحجز وتأكيده، يرجى الدفع عبر الرابط التالي:\n${paymentLink(siteDomain, booking.appointment.id)}`;
            } else {
              replyText += `\n\nبانتظار حضورك في الوقت المحدد!`;
            }
          }
        } else {
          replyText = `أعتذر، حدث خطأ أثناء تنفيذ طلبك. يمكنك المحاولة مجدداً أو الحجز عبر الرابط:\nhttps://${siteDomain}/book`;
        }
      } catch (toolErr) {
        replyText = `عذراً: ${toolErr instanceof Error ? toolErr.message : "تعذّر تنفيذ الطلب"}`;
      }
    } else if (typeof aiReply === "string" && aiReply.trim()) {
      replyText = aiReply.trim();
    } else {
      replyText = `مرحباً بك في ${brandName}! 🌟\nأنا سعد مساعدك الذكي 😊\n\nيمكنك الحجز عبر:\n🌐 https://${siteDomain}/book\n\nأو أرسل استفسارك وسأرد عليك مباشرة 💚`;
    }
    }
  }

  if (replyText) {
    const sent = await replyAndLog(tenantSlug, phone, replyText);
    if (sent.error) {
      console.error("whatsapp-webhook: send failed", { tenantSlug, error: sent.error });
    }
  }

  return { status: "success", message: "Inbound message processed" };
}
