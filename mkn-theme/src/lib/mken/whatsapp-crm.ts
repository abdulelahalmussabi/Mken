import { canonicalTenantSlug, fetchTenantRow, getServiceRoleDb, getTenantDb } from "@/lib/mken/tenant";
import { decryptTenantSecret, redactSecrets } from "@/lib/mken/tenant-secrets";
import { fetchOptedOutPhones, normalizeWaPhone } from "@/lib/mken/whatsapp";
import { checkServiceWindow, SERVICE_WINDOW_MS } from "@/lib/mken/whatsapp-isolation";
import type {
  WhatsappContactThread,
  WhatsappCostPayer,
  WhatsappLog,
  WhatsappOutboxItem,
  WhatsappTemplateRecord,
  WhatsappUsageSummary,
} from "@/lib/mken/whatsapp-shared";

const GRAPH_VERSION = "v22.0";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Lists per-merchant inbox threads (grouped by normalized phone), combining
 * `mken_whatsapp_contacts` (tags, notes, unread) with `mken_whatsapp_logs` and
 * `mken_dnc_list`. Fails safely if `mken_whatsapp_contacts` is not yet migrated.
 */
export async function fetchMerchantInboxThreads(
  tenantSlug: string,
  limit = 200
): Promise<{ threads: WhatsappContactThread[]; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { threads: [], error: "قاعدة البيانات غير مهيأة على الخادم" };

  const [logsRes, optedOut] = await Promise.all([
    db
      .from("mken_whatsapp_logs")
      .select("phone, body, event_type, status, created_at")
      .eq("tenant_slug", slug)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(limit * 4, 100), 1000)),
    fetchOptedOutPhones(db, slug),
  ]);

  if (logsRes.error) {
    return { threads: [], error: redactSecrets(logsRes.error.message) };
  }

  const contactsByPhone = new Map<
    string,
    {
      displayName: string;
      email: string;
      tags: string[];
      notes: string;
      lastInboundAt: string | null;
      lastOutboundAt: string | null;
      unreadCount: number;
    }
  >();

  try {
    const { data: contactRows, error: contactErr } = await db
      .from("mken_whatsapp_contacts")
      .select("phone, display_name, email, tags, notes, last_inbound_at, last_outbound_at, unread_count")
      .eq("tenant_slug", slug)
      .limit(500);
    if (!contactErr && Array.isArray(contactRows)) {
      for (const raw of contactRows) {
        const c = asRecord(raw);
        const phone = normalizeWaPhone(str(c.phone));
        if (!phone) continue;
        contactsByPhone.set(phone, {
          displayName: str(c.display_name),
          email: str(c.email),
          tags: Array.isArray(c.tags) ? c.tags.map(String).filter(Boolean) : [],
          notes: str(c.notes),
          lastInboundAt: str(c.last_inbound_at) || null,
          lastOutboundAt: str(c.last_outbound_at) || null,
          unreadCount: Number(c.unread_count) || 0,
        });
      }
    }
  } catch {
    // Table may not exist yet in production.
  }

  const threadMap = new Map<string, WhatsappContactThread>();
  const nowMs = Date.now();

  for (const raw of logsRes.data || []) {
    const row = asRecord(raw);
    const phone = normalizeWaPhone(str(row.phone));
    if (!phone) continue;
    const isInbound = str(row.event_type) === "inbound" || str(row.status) === "received";
    const createdAt = str(row.created_at) || null;
    const contact = contactsByPhone.get(phone);

    let entry = threadMap.get(phone);
    if (!entry) {
      entry = {
        phone,
        displayName: contact?.displayName || "",
        email: contact?.email || "",
        tags: contact?.tags || [],
        notes: contact?.notes || "",
        lastInboundAt: contact?.lastInboundAt || null,
        lastOutboundAt: contact?.lastOutboundAt || null,
        lastMessageAt: createdAt,
        lastMessagePreview: str(row.body).slice(0, 120),
        unreadCount: contact?.unreadCount || 0,
        optedOut: optedOut.has(phone),
        withinServiceWindow: false,
        windowExpiresAt: null,
      };
      threadMap.set(phone, entry);
    }

    if (isInbound && createdAt && (!entry.lastInboundAt || createdAt > entry.lastInboundAt)) {
      entry.lastInboundAt = createdAt;
    }
    if (!isInbound && createdAt && (!entry.lastOutboundAt || createdAt > entry.lastOutboundAt)) {
      entry.lastOutboundAt = createdAt;
    }
  }

  // Also include contacts that have metadata/notes even before logs
  for (const [phone, contact] of contactsByPhone.entries()) {
    if (threadMap.has(phone)) continue;
    threadMap.set(phone, {
      phone,
      displayName: contact.displayName,
      email: contact.email,
      tags: contact.tags,
      notes: contact.notes,
      lastInboundAt: contact.lastInboundAt,
      lastOutboundAt: contact.lastOutboundAt,
      lastMessageAt: contact.lastInboundAt || contact.lastOutboundAt,
      lastMessagePreview: "",
      unreadCount: contact.unreadCount,
      optedOut: optedOut.has(phone),
      withinServiceWindow: false,
      windowExpiresAt: null,
    });
  }

  const threads = Array.from(threadMap.values())
    .map((t) => {
      if (t.lastInboundAt) {
        const expMs = Date.parse(t.lastInboundAt) + SERVICE_WINDOW_MS;
        if (Number.isFinite(expMs)) {
          t.withinServiceWindow = nowMs < expMs;
          t.windowExpiresAt = new Date(expMs).toISOString();
        }
      }
      return t;
    })
    .sort((a, b) => (b.lastMessageAt || "").localeCompare(a.lastMessageAt || ""))
    .slice(0, limit);

  return { threads };
}

export async function fetchMerchantThreadMessages(
  tenantSlug: string,
  phoneRaw: string,
  limit = 100
): Promise<{
  messages: WhatsappLog[];
  withinServiceWindow: boolean;
  windowExpiresAt: string | null;
  error?: string;
}> {
  const slug = canonicalTenantSlug(tenantSlug);
  const phone = normalizeWaPhone(phoneRaw);
  if (!phone) {
    return { messages: [], withinServiceWindow: false, windowExpiresAt: null, error: "رقم الجوال غير صالح" };
  }
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) {
    return { messages: [], withinServiceWindow: false, windowExpiresAt: null, error: "قاعدة البيانات غير مهيأة" };
  }

  const [logsRes, win] = await Promise.all([
    db
      .from("mken_whatsapp_logs")
      .select("*")
      .eq("tenant_slug", slug)
      .eq("phone", phone)
      .order("created_at", { ascending: true })
      .limit(Math.min(Math.max(limit, 1), 300)),
    checkServiceWindow(db, slug, phone),
  ]);

  if (logsRes.error) {
    return {
      messages: [],
      withinServiceWindow: win.withinWindow,
      windowExpiresAt: win.windowExpiresAt,
      error: redactSecrets(logsRes.error.message),
    };
  }

  const messages: WhatsappLog[] = (logsRes.data || []).map((raw) => {
    const r = asRecord(raw);
    const eventType = str(r.event_type);
    const status = str(r.status);
    return {
      id: str(r.id),
      tenantSlug: slug,
      phone: str(r.phone),
      body: str(r.body),
      provider: str(r.provider),
      status,
      errorMessage: redactSecrets(str(r.error_message)),
      eventType,
      appointmentId: str(r.appointment_id) || null,
      createdAt: str(r.created_at) || null,
      retryCount: Number(r.retry_count) || 0,
      inbound: eventType === "inbound" || status === "received",
      metaMessageId: str(r.meta_message_id) || null,
      deliveryStatus: str(r.delivery_status) || null,
      pricingCategory: str(r.pricing_category) || null,
      templateName: str(r.template_name) || null,
    };
  });

  return {
    messages,
    withinServiceWindow: win.withinWindow,
    windowExpiresAt: win.windowExpiresAt,
  };
}

export async function updateMerchantContactMetadata(
  tenantSlug: string,
  input: {
    phone: string;
    displayName?: string;
    email?: string;
    tags?: string[];
    notes?: string;
    markRead?: boolean;
  }
): Promise<{ ok: boolean; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const phone = normalizeWaPhone(input.phone);
  if (!phone) return { ok: false, error: "رقم الجوال غير صالح" };

  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة" };

  const payload: Record<string, unknown> = {
    tenant_slug: slug,
    phone,
    updated_at: new Date().toISOString(),
  };
  if (input.displayName !== undefined) payload.display_name = input.displayName.trim().slice(0, 120);
  if (input.email !== undefined) payload.email = input.email.trim().slice(0, 160) || null;
  if (input.tags !== undefined) {
    payload.tags = Array.from(
      new Set(input.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean))
    ).slice(0, 20);
  }
  if (input.notes !== undefined) payload.notes = input.notes.trim().slice(0, 2000);
  if (input.markRead) payload.unread_count = 0;

  try {
    const { error } = await db
      .from("mken_whatsapp_contacts")
      .upsert(payload, { onConflict: "tenant_slug,phone" });
    if (error) {
      return { ok: false, error: "جدول جهات اتصال واتساب غير مفعّل بعد — يرجى تطبيق ترحيل قاعدة البيانات." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "تعذّر حفظ بيانات جهة الاتصال" };
  }
}

export async function setMerchantContactDnc(
  tenantSlug: string,
  phoneRaw: string,
  optedOut: boolean
): Promise<{ ok: boolean; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const phone = normalizeWaPhone(phoneRaw);
  if (!phone) return { ok: false, error: "رقم الجوال غير صالح" };
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة" };

  const nowIso = new Date().toISOString();
  const { error } = await db.from("mken_dnc_list").upsert(
    {
      tenant_slug: slug,
      phone,
      reason: optedOut ? "manual_merchant_block" : "manual_merchant_unblock",
      source: "merchant_admin",
      active: optedOut,
      updated_at: nowIso,
    },
    { onConflict: "tenant_slug,phone" }
  );
  if (error) return { ok: false, error: redactSecrets(error.message) };

  try {
    await db.from("mken_whatsapp_contacts").upsert(
      {
        tenant_slug: slug,
        phone,
        opt_in_status: optedOut ? "opted_out" : "opted_in",
        updated_at: nowIso,
      },
      { onConflict: "tenant_slug,phone" }
    );
  } catch {
    // Non-fatal if table not yet migrated.
  }

  return { ok: true };
}

export async function listMerchantTemplates(
  tenantSlug: string
): Promise<{ templates: WhatsappTemplateRecord[]; tableMissing?: boolean; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { templates: [], error: "قاعدة البيانات غير مهيأة" };

  try {
    const { data, error } = await db
      .from("mken_whatsapp_templates")
      .select("*")
      .eq("tenant_slug", slug)
      .order("name", { ascending: true });

    if (error) {
      const msg = String(error.message || "").toLowerCase();
      if (msg.includes("does not exist") || error.code === "42P01") {
        return { templates: [], tableMissing: true };
      }
      return { templates: [], error: redactSecrets(error.message) };
    }

    const templates: WhatsappTemplateRecord[] = (data || []).map((raw) => {
      const r = asRecord(raw);
      return {
        id: str(r.id),
        tenantSlug: slug,
        name: str(r.name),
        language: str(r.language) || "ar",
        category: (str(r.category) as WhatsappTemplateRecord["category"]) || "UTILITY",
        status: (str(r.status) as WhatsappTemplateRecord["status"]) || "PENDING",
        bodyText: str(r.body_text),
        metaTemplateId: str(r.meta_template_id) || null,
        rejectionReason: str(r.rejection_reason) || null,
        lastSyncedAt: str(r.last_synced_at) || null,
      };
    });
    return { templates };
  } catch {
    return { templates: [], tableMissing: true };
  }
}

export async function upsertMerchantTemplate(
  tenantSlug: string,
  input: {
    name: string;
    language?: string;
    category?: WhatsappTemplateRecord["category"];
    status?: WhatsappTemplateRecord["status"];
    bodyText?: string;
  }
): Promise<{ template?: WhatsappTemplateRecord; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const name = input.name.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
  if (!name) return { error: "اسم القالب غير صالح (أحرف إنجليزية وأرقام و _ فقط)" };

  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة" };

  const language = (input.language || "ar").trim() || "ar";
  const category = input.category || "UTILITY";
  const status = input.status || "PENDING";
  const bodyText = (input.bodyText || "").trim();

  const { data, error } = await db
    .from("mken_whatsapp_templates")
    .upsert(
      {
        tenant_slug: slug,
        name,
        language,
        category,
        status,
        body_text: bodyText,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_slug,name,language" }
    )
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return { error: "تعذّر حفظ القالب — تأكد من تطبيق ترحيل جدول mken_whatsapp_templates." };
  }

  const r = asRecord(data);
  return {
    template: {
      id: str(r.id),
      tenantSlug: slug,
      name: str(r.name),
      language: str(r.language),
      category: (str(r.category) as WhatsappTemplateRecord["category"]) || "UTILITY",
      status: (str(r.status) as WhatsappTemplateRecord["status"]) || "PENDING",
      bodyText: str(r.body_text),
      metaTemplateId: str(r.meta_template_id) || null,
      rejectionReason: str(r.rejection_reason) || null,
      lastSyncedAt: str(r.last_synced_at) || null,
    },
  };
}

export async function deleteMerchantTemplate(
  tenantSlug: string,
  templateId: string
): Promise<{ deleted: boolean; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { deleted: false, error: "قاعدة البيانات غير مهيأة" };

  // Strictly scoped by tenant_slug so one merchant can never delete another merchant's template.
  const { data, error } = await db
    .from("mken_whatsapp_templates")
    .delete()
    .eq("id", templateId)
    .eq("tenant_slug", slug)
    .select("id");

  if (error) return { deleted: false, error: redactSecrets(error.message) };
  if (!data?.length) return { deleted: false, error: "القالب غير موجود أو لا توجد صلاحية حذف" };
  return { deleted: true };
}

export async function syncMerchantTemplatesFromMeta(
  tenantSlug: string
): Promise<{ synced: number; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) return { synced: 0, error: "المنشأة غير موجودة" };

  const wa = asRecord(asRecord(row.config_data).whatsappApi);
  const wabaId = str(wa.wabaId).trim();
  const rawToken = str(wa.token).trim();
  if (!wabaId || !rawToken) {
    return { synced: 0, error: "WABA ID والتوكن مطلوبان لمزامنة القوالب من ميتا" };
  }

  let token = "";
  try {
    token = decryptTenantSecret(rawToken);
  } catch {
    return { synced: 0, error: "تعذّر فك تشفير توكن ميتا" };
  }

  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(wabaId)}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000),
    }
  );
  const raw = await res.text();
  if (!res.ok) {
    return { synced: 0, error: redactSecrets(`Meta Templates HTTP ${res.status}: ${raw.slice(0, 180)}`) };
  }

  let parsed: { data?: Array<Record<string, unknown>> } = {};
  try {
    parsed = JSON.parse(raw) as { data?: Array<Record<string, unknown>> };
  } catch {
    return { synced: 0, error: "استجابة غير صالحة من Meta Graph API" };
  }

  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { synced: 0, error: "قاعدة البيانات غير مهيأة" };

  const nowIso = new Date().toISOString();
  let synced = 0;
  for (const item of parsed.data || []) {
    const name = str(item.name).trim();
    const language = str(item.language).trim() || "ar";
    if (!name) continue;
    const category = ["UTILITY", "MARKETING", "AUTHENTICATION"].includes(str(item.category).toUpperCase())
      ? str(item.category).toUpperCase()
      : "UTILITY";
    const status = ["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED"].includes(
      str(item.status).toUpperCase()
    )
      ? str(item.status).toUpperCase()
      : "PENDING";
    const components = Array.isArray(item.components) ? item.components : [];
    const bodyComp = components.find((c) => str(asRecord(c).type).toUpperCase() === "BODY");
    const bodyText = bodyComp ? str(asRecord(bodyComp).text) : "";

    const { error } = await db.from("mken_whatsapp_templates").upsert(
      {
        tenant_slug: slug,
        name,
        language,
        category,
        status,
        body_text: bodyText,
        meta_template_id: str(item.id) || null,
        rejection_reason: str(item.rejected_reason) || null,
        last_synced_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: "tenant_slug,name,language" }
    );
    if (!error) synced += 1;
  }

  return { synced };
}

export async function listMerchantOutbox(
  tenantSlug: string,
  limit = 50
): Promise<{ items: WhatsappOutboxItem[]; tableMissing?: boolean }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return { items: [] };

  try {
    const { data, error } = await db
      .from("mken_whatsapp_outbox")
      .select("*")
      .eq("tenant_slug", slug)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      const msg = String(error.message || "").toLowerCase();
      if (msg.includes("does not exist") || error.code === "42P01") {
        return { items: [], tableMissing: true };
      }
      return { items: [] };
    }

    const items: WhatsappOutboxItem[] = (data || []).map((raw) => {
      const r = asRecord(raw);
      return {
        id: str(r.id),
        tenantSlug: slug,
        phone: str(r.phone),
        customerEmail: str(r.customer_email) || null,
        eventType: str(r.event_type),
        body: str(r.body),
        templateName: str(r.template_name) || null,
        status: (str(r.status) as WhatsappOutboxItem["status"]) || "queued",
        queueReason: (str(r.queue_reason) as WhatsappOutboxItem["queueReason"]) || "disconnected",
        retryCount: Number(r.retry_count) || 0,
        errorMessage: r.error_message ? redactSecrets(str(r.error_message)) : null,
        createdAt: str(r.created_at) || null,
      };
    });
    return { items };
  } catch {
    return { items: [], tableMissing: true };
  }
}

/**
 * Computes per-merchant WhatsApp usage from real system records (`mken_whatsapp_usage_events`,
 * falling back to `mken_whatsapp_logs` if not yet migrated). Never invents numbers or
 * hardcodes unapproved Makkan prices.
 */
export async function fetchMerchantWhatsappUsage(
  tenantSlug: string,
  days = 30
): Promise<WhatsappUsageSummary> {
  const slug = canonicalTenantSlug(tenantSlug);
  const periodDays = Math.min(Math.max(Number(days) || 30, 1), 90);
  const now = new Date();
  const start = new Date(now.getTime() - periodDays * 24 * 60 * 60 * 1000);
  const periodStart = start.toISOString();
  const periodEnd = now.toISOString();

  const row = await fetchTenantRow(slug);
  const wa = asRecord(asRecord(row?.config_data).whatsappApi);
  const costPayer: WhatsappCostPayer =
    str(wa.costPayer) === "platform_billed_unpriced"
      ? "platform_billed_unpriced"
      : "merchant_direct_meta";

  const summary: WhatsappUsageSummary = {
    tenantSlug: slug,
    periodStart,
    periodEnd,
    source: "no_data",
    lastSyncedAt: null,
    costPayer,
    pricingNote:
      costPayer === "merchant_direct_meta"
        ? "تُحتسب تكاليف محادثات ميتا مباشرة على حساب Meta Business الخاص بالتاجر وفق فئة المحادثة الرسمية من ميتا."
        : "العداد يعرض استهلاك الرسائل الفعلي من سجلات النظام؛ لا توجد تسعيرة منصة معتمدة بعد ولا تُعرض أسعار تقديرية.",
    totals: {
      inbound: 0,
      outbound: 0,
      billableConversations: 0,
      byCategory: {
        service: 0,
        utility: 0,
        marketing: 0,
        authentication: 0,
        unknown: 0,
      },
    },
    queuedCount: 0,
  };

  const db = getServiceRoleDb() || getTenantDb();
  if (!db) return summary;

  try {
    const { count } = await db
      .from("mken_whatsapp_outbox")
      .select("id", { count: "exact", head: true })
      .eq("tenant_slug", slug)
      .eq("status", "queued");
    summary.queuedCount = Number(count) || 0;
  } catch {
    summary.queuedCount = 0;
  }

  // Primary source: mken_whatsapp_usage_events
  let usedUsageTable = false;
  try {
    const { data, error } = await db
      .from("mken_whatsapp_usage_events")
      .select("direction, pricing_category, billable, source, recorded_at")
      .eq("tenant_slug", slug)
      .gte("recorded_at", periodStart)
      .order("recorded_at", { ascending: false })
      .limit(2000);

    if (!error && Array.isArray(data)) {
      usedUsageTable = true;
      if (data.length > 0) {
        let hasMetaPricing = false;
        for (const raw of data) {
          const r = asRecord(raw);
          if (!summary.lastSyncedAt && str(r.recorded_at)) {
            summary.lastSyncedAt = str(r.recorded_at);
          }
          if (str(r.source) === "meta_webhook_pricing") hasMetaPricing = true;
          if (str(r.direction) === "inbound") {
            summary.totals.inbound += 1;
          } else {
            summary.totals.outbound += 1;
          }
          if (r.billable === true) {
            summary.totals.billableConversations += 1;
          }
          const cat = str(r.pricing_category);
          if (cat === "service") summary.totals.byCategory.service += 1;
          else if (cat === "utility") summary.totals.byCategory.utility += 1;
          else if (cat === "marketing") summary.totals.byCategory.marketing += 1;
          else if (cat === "authentication") summary.totals.byCategory.authentication += 1;
          else summary.totals.byCategory.unknown += 1;
        }
        summary.source = hasMetaPricing ? "meta_webhook_pricing" : "outbound_log_fallback";
      }
    }
  } catch {
    usedUsageTable = false;
  }

  if (usedUsageTable && summary.source !== "no_data") {
    return summary;
  }

  // Fallback: calculate from mken_whatsapp_logs
  try {
    const { data: logs, error } = await db
      .from("mken_whatsapp_logs")
      .select("event_type, status, created_at")
      .eq("tenant_slug", slug)
      .gte("created_at", periodStart)
      .order("created_at", { ascending: false })
      .limit(2000);

    if (!error && Array.isArray(logs) && logs.length > 0) {
      summary.source = "outbound_log_fallback";
      summary.lastSyncedAt = str(asRecord(logs[0]).created_at) || null;
      for (const raw of logs) {
        const r = asRecord(raw);
        const eventType = str(r.event_type);
        const status = str(r.status);
        if (eventType === "inbound" || status === "received") {
          summary.totals.inbound += 1;
          summary.totals.byCategory.service += 1;
        } else if (status === "success") {
          summary.totals.outbound += 1;
          if (eventType === "marketing_campaign") summary.totals.byCategory.marketing += 1;
          else if (eventType === "confirmation" || eventType === "reminder" || eventType === "order_confirmation")
            summary.totals.byCategory.utility += 1;
          else summary.totals.byCategory.service += 1;
        }
      }
    }
  } catch {
    // Keep no_data summary safely.
  }

  return summary;
}
