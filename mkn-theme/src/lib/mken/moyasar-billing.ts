import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeEqual } from "@/lib/auth/session";
import { TENANT_TABLE } from "@/lib/mken/tenant";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import { stripLifecycleReminderTags } from "@/lib/mken/subscription-state";
import { SAAS_BILLING_PLANS, type SaaSPlanMonths } from "@/lib/mken/public-prices";

export { SAAS_BILLING_PLANS };
export type { SaaSPlanMonths };

export type MoyasarPaymentSource = {
  type?: string;
  company?: string;
  name?: string;
  number?: string;
  token?: string;
  message?: string;
};

export type MoyasarPayment = {
  id?: string;
  status?: string;
  amount?: number;
  currency?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  source?: MoyasarPaymentSource;
  created_at?: string;
};

export type MoyasarWebhookEnvelope = {
  eventId: string;
  eventType: string;
  secretToken: string;
  paymentId: string;
  webhookId: string;
  verificationCode: string;
};

export type PublicSavedCard = {
  hasCard: boolean;
  brand: string | null;
  last4: string | null;
  autoRenew: boolean;
  planMonths: number;
  lastPaymentId: string | null;
  lastRenewalAt: string | null;
  lastRenewalError: string | null;
  updatedAt: string | null;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function getSaaSPlanPrice(months: number): number {
  const matched = SAAS_BILLING_PLANS.find((p) => p.months === months);
  return matched ? matched.priceSar : 799;
}

export function parseSaaSPlanMonths(raw: unknown): SaaSPlanMonths | null {
  const num = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  if (num === 1 || num === 3 || num === 6 || num === 12) return num;
  return null;
}

export function getMoyasarPublishableKey(): string {
  return str(process.env.MOYASAR_PUBLISHABLE_KEY) || str(process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY);
}

/**
 * Extract Moyasar webhook envelope (`{ id, type, secret_token, data: { id | webhook_id, verification_code } }`)
 * while remaining compatible with direct payment payloads containing `id`.
 */
export function extractMoyasarWebhookEnvelope(raw: unknown): MoyasarWebhookEnvelope {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : null;
  const eventType = str(body.type);
  const paymentId = eventType === "webhook_verification" ? "" : str(data?.id) || str(body.id);
  return {
    eventId: data ? str(body.id) : "",
    eventType,
    secretToken: str(body.secret_token),
    paymentId,
    webhookId: str(data?.webhook_id),
    verificationCode: str(data?.verification_code),
  };
}

/**
 * Automatically confirm Moyasar `webhook_verification` events via `POST /v1/webhooks/{id}/verify`
 * after `secret_token` verification succeeds.
 */
export async function completeMoyasarWebhookVerification(
  webhookId: string,
  verificationCode: string,
  secretKeyOverride?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const cleanId = str(webhookId);
  const cleanCode = str(verificationCode);
  if (!cleanId || !cleanCode || !/^[a-zA-Z0-9_-]{4,128}$/.test(cleanId)) {
    return {
      status: 400,
      body: { error: "Invalid webhook_verification payload: webhook_id or verification_code missing" },
    };
  }

  const secret =
    secretKeyOverride !== undefined ? str(secretKeyOverride) : str(process.env.MOYASAR_SECRET_KEY);
  if (!secret) {
    console.warn("[moyasar-webhook] MOYASAR_SECRET_KEY missing; webhook verification requires manual entry", {
      webhookId: cleanId,
      verificationCode: cleanCode,
    });
    return {
      status: 200,
      body: { status: "pending_manual_verification", webhookId: cleanId },
    };
  }

  try {
    const auth = Buffer.from(`${secret}:`).toString("base64");
    const response = await fetch(`https://api.moyasar.com/v1/webhooks/${encodeURIComponent(cleanId)}/verify`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: cleanCode }),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      console.warn("[moyasar-webhook] Moyasar webhook verification call failed; check verificationCode for manual entry", {
        webhookId: cleanId,
        verificationCode: cleanCode,
        status: response.status,
      });
      return {
        status: 200,
        body: { status: "pending_manual_verification", webhookId: cleanId, providerStatus: response.status },
      };
    }

    return {
      status: 200,
      body: { status: "verified", webhookId: cleanId },
    };
  } catch (err) {
    console.warn("[moyasar-webhook] Moyasar webhook verification error; check verificationCode for manual entry", {
      webhookId: cleanId,
      verificationCode: cleanCode,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 200,
      body: { status: "pending_manual_verification", webhookId: cleanId },
    };
  }
}

/** Compute hex HMAC-SHA256 signature for a Moyasar webhook raw payload. */
export function computeMoyasarWebhookSignature(rawBody: string, webhookSecret: string): string {
  return crypto.createHmac("sha256", webhookSecret).update(rawBody, "utf8").digest("hex");
}

/**
 * Constant-time verification of Moyasar webhook authentication.
 * Supports:
 * 1. `x-moyasar-signature` HMAC-SHA256 over the raw request body (hex or `sha256=<hex>`).
 * 2. `secret_token` in JSON payload or `x-moyasar-secret-token` header.
 * Fails closed when unconfigured or mismatched.
 */
export function verifyMoyasarWebhookAuth(params: {
  rawBody?: string;
  payloadSecretToken?: string;
  headerToken?: string | null;
  signatureHeader?: string | null;
  expectedSecret?: string;
}): { ok: true; method: "hmac" | "secret_token" } | { ok: false; status: number; error: string } {
  const expected =
    params.expectedSecret !== undefined
      ? str(params.expectedSecret)
      : str(process.env.MOYASAR_WEBHOOK_SECRET);
  if (!expected) {
    return { ok: false, status: 500, error: "Server configuration error: MOYASAR_WEBHOOK_SECRET missing" };
  }

  const rawSig = str(params.signatureHeader);
  if (rawSig) {
    const providedHex = rawSig.replace(/^sha256=/i, "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(providedHex)) {
      return { ok: false, status: 403, error: "Forbidden: Invalid Moyasar webhook signature" };
    }
    const expectedHex = computeMoyasarWebhookSignature(params.rawBody || "", expected);
    if (!safeEqual(providedHex, expectedHex)) {
      return { ok: false, status: 403, error: "Forbidden: Invalid Moyasar webhook signature" };
    }
    return { ok: true, method: "hmac" };
  }

  const candidate = str(params.payloadSecretToken) || str(params.headerToken);
  if (!candidate || !safeEqual(candidate, expected)) {
    return { ok: false, status: 403, error: "Forbidden: Invalid Moyasar webhook secret" };
  }
  return { ok: true, method: "secret_token" };
}

/** Constant-time verification of Moyasar `secret_token` (fails closed when unconfigured). */
export function verifyMoyasarWebhookSecret(
  payloadSecretToken: string,
  headerToken?: string | null,
  expectedSecretOverride?: string
): { ok: true } | { ok: false; status: number; error: string } {
  const result = verifyMoyasarWebhookAuth({
    payloadSecretToken,
    headerToken,
    expectedSecret:
      expectedSecretOverride !== undefined
        ? expectedSecretOverride
        : str(process.env.MOYASAR_WEBHOOK_SECRET),
  });
  return result.ok ? { ok: true } : result;
}

export async function fetchMoyasarPayment(
  paymentId: string,
  secretKeyOverride?: string
): Promise<{ payment?: MoyasarPayment; error?: string }> {
  const secret =
    secretKeyOverride !== undefined ? str(secretKeyOverride) : str(process.env.MOYASAR_SECRET_KEY);
  if (!secret) return { error: "Server configuration error: payment verification key missing" };
  const auth = Buffer.from(`${secret}:`).toString("base64");
  const response = await fetch(`https://api.moyasar.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    return { error: `Moyasar verification failed with HTTP status ${response.status}` };
  }
  return { payment: (await response.json()) as MoyasarPayment };
}

export function extractCardDetails(source?: MoyasarPaymentSource): {
  token: string;
  brand: string | null;
  last4: string | null;
} {
  const token = str(source?.token);
  const brand = str(source?.company) || str(source?.type) || null;
  const digits = str(source?.number).replace(/\D/g, "");
  const last4 = digits.length >= 4 ? digits.slice(-4) : null;
  return { token, brand, last4 };
}

export async function persistSavedCardMethod(
  serviceDb: SupabaseClient | null,
  tenantSlug: string,
  paymentId: string,
  planMonths: number,
  source?: MoyasarPaymentSource
): Promise<{ saved: boolean; error?: string }> {
  const { token, brand, last4 } = extractCardDetails(source);
  if (!token || !serviceDb) return { saved: false };

  const now = new Date().toISOString();
  const { error } = await serviceDb.from("mken_saas_payment_methods").upsert(
    {
      tenant_slug: tenantSlug,
      card_token: token,
      card_brand: brand,
      card_last4: last4,
      auto_renew: true,
      plan_months: planMonths,
      last_payment_id: paymentId,
      last_renewal_at: now,
      last_renewal_error: null,
      updated_at: now,
    },
    { onConflict: "tenant_slug" }
  );
  if (error) return { saved: false, error: error.message };
  return { saved: true };
}

/**
 * Idempotently process a server-verified `saas_billing` payment: extends `subscription_end`,
 * records the paid invoice, saves any `source.token` for recurring charges, and handles failure logs.
 */
export async function processSaaSBillingPayment(
  db: SupabaseClient,
  serviceDb: SupabaseClient | null,
  payment: MoyasarPayment
): Promise<{ status: number; body: Record<string, unknown> }> {
  const paymentId = str(payment.id);
  const metadata = payment.metadata || {};
  const slug = str(metadata.tenant_slug) || "default";
  const renewMonths = parseSaaSPlanMonths(metadata.months) || 12;
  const paymentAmount = (payment.amount || 0) / 100;
  const paymentMethod = str(payment.source?.company) || str(payment.source?.type) || "online";

  if (!paymentId) {
    return { status: 400, body: { error: "Missing verified payment id" } };
  }

  if (payment.status === "failed") {
    const errText = str(payment.source?.message) || "Payment failed";
    if (serviceDb) {
      await serviceDb
        .from("mken_saas_payment_methods")
        .update({ last_renewal_error: errText, updated_at: new Date().toISOString() })
        .eq("tenant_slug", slug);
    }
    return {
      status: 200,
      body: { status: "ignored", reason: "Payment failed", tenant: slug, error: errText },
    };
  }

  if (payment.status !== "paid" && payment.status !== "captured") {
    return {
      status: 200,
      body: { status: "ignored", reason: `Payment status is ${payment.status || "unknown"}` },
    };
  }

  const { data: existingInvoice } = await db
    .from("mken_saas_invoices")
    .select("id")
    .eq("payment_id", paymentId)
    .maybeSingle();

  if (existingInvoice) {
    await persistSavedCardMethod(serviceDb, slug, paymentId, renewMonths, payment.source);
    return {
      status: 200,
      body: { success: true, message: "Already processed", type: "saas_billing", tenant: slug },
    };
  }

  const expected = getSaaSPlanPrice(renewMonths);
  if (Math.abs(paymentAmount - expected) > 0.01) {
    return { status: 400, body: { error: "Payment amount mismatch for SaaS subscription" } };
  }

  const { data: tenant, error: fetchErr } = await db
    .from(TENANT_TABLE)
    .select("*")
    .eq("tenant_slug", slug)
    .maybeSingle();
  if (fetchErr) throw fetchErr;
  if (!tenant) {
    return { status: 400, body: { error: `Tenant ${slug} not found` } };
  }

  const invoiceId = `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const { error: invoiceErr } = await db.from("mken_saas_invoices").insert({
    id: invoiceId,
    tenant_slug: slug,
    amount: paymentAmount,
    months: renewMonths,
    status: "paid",
    payment_id: paymentId,
    payment_method: paymentMethod,
  });

  if (invoiceErr) {
    // Handle concurrent webhook vs callback race via unique index on payment_id.
    if (invoiceErr.code === "23505") {
      await persistSavedCardMethod(serviceDb, slug, paymentId, renewMonths, payment.source);
      return {
        status: 200,
        body: { success: true, message: "Already processed", type: "saas_billing", tenant: slug },
      };
    }
    throw invoiceErr;
  }

  let currentEnd = new Date(tenant.subscription_end);
  if (Number.isNaN(currentEnd.getTime()) || currentEnd < new Date()) currentEnd = new Date();
  currentEnd.setMonth(currentEnd.getMonth() + renewMonths);

  const updateFields: Record<string, unknown> = {
    subscription_status: "active",
    subscription_end: currentEnd.toISOString(),
    reminders_sent: stripLifecycleReminderTags((tenant as { reminders_sent?: unknown }).reminders_sent),
    updated_at: new Date().toISOString(),
  };
  if (tenant.saved_config_data) {
    updateFields.config_data = tenant.saved_config_data;
    updateFields.saved_config_data = null;
  }
  const { error: updateErr } = await db.from(TENANT_TABLE).update(updateFields).eq("tenant_slug", slug);
  if (updateErr) throw updateErr;

  const cardSaved = await persistSavedCardMethod(serviceDb, slug, paymentId, renewMonths, payment.source);

  if (tenant.phone) {
    try {
      await sendOutboundWhatsapp(
        slug,
        tenant.phone,
        `تم استلام دفعتك بنجاح لتجديد الاشتراك في منصة مكِّن! 🎉\nتم تجديد اشتراك نشاطك الموقر (${tenant.business_name || slug}) بنجاح لـ ${renewMonths} أشهر.\nتاريخ انتهاء الاشتراك الجديد: ${currentEnd.toLocaleDateString("ar-EG")}.\nشكراً لثقتك بنا!`,
        "subscription_reminder",
        { credentialsSlug: "default", maxBody: 4000 }
      );
    } catch {
      // Never fail payment confirmation if outbound WhatsApp notification fails.
    }
  }

  return {
    status: 200,
    body: {
      success: true,
      type: "saas_billing",
      tenant: slug,
      subscriptionEnd: currentEnd.toISOString(),
      cardSaved: cardSaved.saved,
      invoiceId,
    },
  };
}

/** Execute a server-to-server recurring subscription renewal using a stored Moyasar card token. */
export async function chargeSavedCardTokenForTenant(
  db: SupabaseClient,
  serviceDb: SupabaseClient | null,
  tenantSlug: string,
  monthsOverride?: unknown,
  callbackOrigin = "https://www.mken.live"
): Promise<{ ok: boolean; statusCode: number; error?: string; paymentId?: string; result?: Record<string, unknown> }> {
  if (!serviceDb) {
    return { ok: false, statusCode: 500, error: "SUPABASE_SERVICE_ROLE_KEY غير مهيّأ على الخادم" };
  }
  const secret = str(process.env.MOYASAR_SECRET_KEY);
  if (!secret) {
    return { ok: false, statusCode: 500, error: "MOYASAR_SECRET_KEY غير مهيّأ على الخادم" };
  }

  const { data: method, error: methodErr } = await serviceDb
    .from("mken_saas_payment_methods")
    .select("card_token, plan_months")
    .eq("tenant_slug", tenantSlug)
    .maybeSingle();

  if (methodErr) {
    return { ok: false, statusCode: 500, error: "تعذّر قراءة البطاقة المحفوظة (تأكد من تشغيل ترحيل قاعدة البيانات)" };
  }
  const cardToken = str((method as { card_token?: string } | null)?.card_token);
  if (!cardToken) {
    return { ok: false, statusCode: 400, error: "لا توجد بطاقة محفوظة لهذا الحساب. أكمل الدفعة الأولى بـ 3DS أولاً." };
  }

  const months =
    parseSaaSPlanMonths(monthsOverride) ||
    parseSaaSPlanMonths((method as { plan_months?: number } | null)?.plan_months) ||
    1;
  const priceSar = getSaaSPlanPrice(months);
  const auth = Buffer.from(`${secret}:`).toString("base64");

  const chargeRes = await fetch("https://api.moyasar.com/v1/payments", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: Math.round(priceSar * 100),
      currency: "SAR",
      description: `تجديد اشتراك مكّن (${tenantSlug} - ${months} شهر)`,
      callback_url: `${callbackOrigin.replace(/\/+$/, "")}/admin/billing`,
      source: {
        type: "token",
        token: cardToken,
      },
      metadata: {
        type: "saas_billing",
        tenant_slug: tenantSlug,
        months,
        renewal_mode: "token_recurring",
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  const payment = (await chargeRes.json().catch(() => ({}))) as MoyasarPayment & {
    message?: string;
    errors?: Record<string, unknown>;
  };
  const paymentId = str(payment.id);

  if (!chargeRes.ok || (payment.status !== "paid" && payment.status !== "captured")) {
    const errMsg =
      str(payment.source?.message) ||
      str(payment.message) ||
      `فشل شحن التوكن في Moyasar (${payment.status || `HTTP ${chargeRes.status}`})`;
    const nowIso = new Date().toISOString();
    await serviceDb
      .from("mken_saas_payment_methods")
      .update({ last_renewal_error: errMsg, last_renewal_at: nowIso, updated_at: nowIso })
      .eq("tenant_slug", tenantSlug);
    return { ok: false, statusCode: 402, error: errMsg, paymentId: paymentId || undefined };
  }

  const processed = await processSaaSBillingPayment(db, serviceDb, payment);
  if (processed.status >= 400) {
    return {
      ok: false,
      statusCode: processed.status,
      error: str(processed.body.error) || "تعذّر تفعيل التجديد",
      paymentId,
    };
  }

  return { ok: true, statusCode: 200, paymentId, result: processed.body };
}

export type PublicBillingIssuer = {
  entityName: string;
  crNumber: string | null;
  vatNumber: string | null;
  vatRegistered: boolean;
};

export function getBillingIssuerProfile(): PublicBillingIssuer {
  const entityName =
    str(process.env.MKEN_BILLING_ENTITY_NAME) || "منصة مكّن — مؤسسة عبدالاله علي المصعبي التجارية";
  const crNumber = str(process.env.MKEN_BILLING_CR_NUMBER) || null;
  const vatNumber = str(process.env.MKEN_BILLING_VAT_NUMBER) || null;
  return {
    entityName,
    crNumber,
    vatNumber,
    vatRegistered: Boolean(vatNumber),
  };
}

/** Build a browser-safe billing overview (`card_token` is never returned). */
export async function getPublicBillingSnapshot(
  db: SupabaseClient,
  serviceDb: SupabaseClient | null,
  tenantSlug: string
): Promise<{
  tenantSlug: string;
  businessName: string;
  subscriptionStatus: string;
  subscriptionEnd: string | null;
  publishableKey: string;
  isTestMode: boolean;
  issuer: PublicBillingIssuer;
  plans: typeof SAAS_BILLING_PLANS;
  savedCard: PublicSavedCard;
  recentInvoices: Array<Record<string, unknown>>;
}> {
  const { data: tenant } = await db
    .from(TENANT_TABLE)
    .select("tenant_slug, business_name, subscription_status, subscription_end")
    .eq("tenant_slug", tenantSlug)
    .maybeSingle();

  let savedCard: PublicSavedCard = {
    hasCard: false,
    brand: null,
    last4: null,
    autoRenew: false,
    planMonths: 1,
    lastPaymentId: null,
    lastRenewalAt: null,
    lastRenewalError: null,
    updatedAt: null,
  };

  if (serviceDb) {
    const { data: method } = await serviceDb
      .from("mken_saas_payment_methods")
      .select("card_brand, card_last4, auto_renew, plan_months, last_payment_id, last_renewal_at, last_renewal_error, updated_at")
      .eq("tenant_slug", tenantSlug)
      .maybeSingle();

    if (method) {
      const m = method as Record<string, unknown>;
      savedCard = {
        hasCard: true,
        brand: str(m.card_brand) || null,
        last4: str(m.card_last4) || null,
        autoRenew: Boolean(m.auto_renew),
        planMonths: Number(m.plan_months) || 1,
        lastPaymentId: str(m.last_payment_id) || null,
        lastRenewalAt: str(m.last_renewal_at) || null,
        lastRenewalError: str(m.last_renewal_error) || null,
        updatedAt: str(m.updated_at) || null,
      };
    }
  }

  const { data: invoices } = await db
    .from("mken_saas_invoices")
    .select("id, amount, months, status, payment_id, payment_method, created_at")
    .eq("tenant_slug", tenantSlug)
    .order("created_at", { ascending: false })
    .limit(10);

  const publishableKey = getMoyasarPublishableKey();
  return {
    tenantSlug,
    businessName: str((tenant as { business_name?: string } | null)?.business_name) || tenantSlug,
    subscriptionStatus: str((tenant as { subscription_status?: string } | null)?.subscription_status) || "active",
    subscriptionEnd: str((tenant as { subscription_end?: string } | null)?.subscription_end) || null,
    publishableKey,
    isTestMode: publishableKey.startsWith("pk_test_"),
    issuer: getBillingIssuerProfile(),
    plans: SAAS_BILLING_PLANS,
    savedCard,
    recentInvoices: (invoices || []) as Array<Record<string, unknown>>,
  };
}
