import {
  canonicalTenantSlug,
  fetchTenantRow,
  writeTenantConfig,
  type MkenConfig,
} from "@/lib/mken/tenant";
import {
  decryptTenantSecret,
  encryptTenantSecret,
  hasTenantSecretsKey,
} from "@/lib/mken/tenant-secrets";

export type MoyasarKeyMode = "test" | "live" | "unknown";

export interface StoredTenantMoyasarConfig {
  publishableKeyEnc?: string;
  secretKeyEnc?: string;
  webhookSecretEnc?: string;
  mode?: MoyasarKeyMode;
  updatedAt?: string;
}

/** Browser-safe view: never includes plaintext or encrypted keys. */
export interface PublicTenantMoyasarConfig {
  tenantSlug: string;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  hasWebhookSecret: boolean;
  secretKeyMasked: string | null;
  webhookSecretMasked: string | null;
  configured: boolean;
  mode: MoyasarKeyMode;
  webhookUrl: string;
  updatedAt: string | null;
  encryptionReady: boolean;
  platformFallbackAvailable: boolean;
}

export interface ResolvedMoyasarCredentials {
  source: "tenant" | "platform";
  tenantSlug?: string;
  publishableKey: string;
  secretKey: string;
  webhookSecret: string;
}

export interface SaveTenantMoyasarInput {
  publishableKey?: string;
  secretKey?: string;
  webhookSecret?: string;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function detectMoyasarKeyMode(publishableKey?: string, secretKey?: string): MoyasarKeyMode {
  const pk = str(publishableKey);
  const sk = str(secretKey);
  if (pk.startsWith("pk_test_") || sk.startsWith("sk_test_")) return "test";
  if (pk.startsWith("pk_live_") || sk.startsWith("sk_live_")) return "live";
  return "unknown";
}

export function tenantMoyasarWebhookUrl(slug: string, origin = "https://www.mken.live"): string {
  const cleanOrigin = str(origin).replace(/\/+$/, "") || "https://www.mken.live";
  return `${cleanOrigin}/api/moyasar-webhook/${encodeURIComponent(canonicalTenantSlug(slug))}`;
}

export function readStoredTenantMoyasar(config: unknown): StoredTenantMoyasarConfig {
  if (!config || typeof config !== "object") return {};
  const raw = (config as Record<string, unknown>).moyasar;
  if (!raw || typeof raw !== "object") return {};
  const m = raw as Record<string, unknown>;
  const mode =
    m.mode === "test" || m.mode === "live" || m.mode === "unknown" ? m.mode : "unknown";
  return {
    publishableKeyEnc: str(m.publishableKeyEnc) || undefined,
    secretKeyEnc: str(m.secretKeyEnc) || undefined,
    webhookSecretEnc: str(m.webhookSecretEnc) || undefined,
    mode,
    updatedAt: str(m.updatedAt) || undefined,
  };
}

export function getPlatformMoyasarCredentials(): ResolvedMoyasarCredentials {
  const publishableKey =
    str(process.env.MOYASAR_PUBLISHABLE_KEY) ||
    str(process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY);
  const secretKey = str(process.env.MOYASAR_SECRET_KEY);
  const webhookSecret = str(process.env.MOYASAR_WEBHOOK_SECRET);
  return {
    source: "platform",
    publishableKey,
    secretKey,
    webhookSecret,
  };
}

/**
 * Resolve the browser-safe Moyasar publishable key for a tenant checkout.
 * Uses the tenant's decrypted publishable key when configured, falling back to
 * the platform publishable key only when the tenant has no Moyasar keys.
 * Never returns any secret key or webhook secret.
 */
export function resolveTenantCheckoutPublishableKey(configData: unknown): {
  publishableKey: string;
  source: "tenant" | "platform";
} {
  const stored = readStoredTenantMoyasar(configData);
  if (stored.publishableKeyEnc) {
    try {
      const decrypted = str(decryptTenantSecret(stored.publishableKeyEnc));
      return { publishableKey: decrypted, source: "tenant" };
    } catch {
      return { publishableKey: "", source: "tenant" };
    }
  }

  if (stored.secretKeyEnc || stored.webhookSecretEnc) {
    return { publishableKey: "", source: "tenant" };
  }

  const legacyPayment =
    configData && typeof configData === "object"
      ? ((configData as { payment?: Record<string, unknown> }).payment || {})
      : {};
  const legacyPublishable = str(legacyPayment.publishableKey);
  if (legacyPublishable) {
    return { publishableKey: legacyPublishable, source: "tenant" };
  }

  return {
    publishableKey: getPlatformMoyasarCredentials().publishableKey,
    source: "platform",
  };
}

export function toPublicTenantMoyasarConfig(
  stored: StoredTenantMoyasarConfig,
  slug: string,
  origin?: string
): PublicTenantMoyasarConfig {
  const canonical = canonicalTenantSlug(slug);
  const hasPublishableKey = Boolean(stored.publishableKeyEnc);
  const hasSecretKey = Boolean(stored.secretKeyEnc);
  const hasWebhookSecret = Boolean(stored.webhookSecretEnc);
  const platform = getPlatformMoyasarCredentials();

  return {
    tenantSlug: canonical,
    hasPublishableKey,
    hasSecretKey,
    hasWebhookSecret,
    secretKeyMasked: hasSecretKey ? "••••••••" : null,
    webhookSecretMasked: hasWebhookSecret ? "••••••••" : null,
    configured: hasPublishableKey && hasSecretKey && hasWebhookSecret,
    mode: stored.mode || "unknown",
    webhookUrl: tenantMoyasarWebhookUrl(canonical, origin),
    updatedAt: stored.updatedAt || null,
    encryptionReady: hasTenantSecretsKey(),
    platformFallbackAvailable: Boolean(platform.secretKey || platform.webhookSecret),
  };
}

export function validateMoyasarKeyInputs(input: SaveTenantMoyasarInput): string | null {
  const pk = str(input.publishableKey);
  const sk = str(input.secretKey);
  const wh = str(input.webhookSecret);

  if (pk && !/^pk_(test|live)_[A-Za-z0-9_-]{8,}$/.test(pk)) {
    return "صيغة المفتاح المنشور غير صالحة (يجب أن يبدأ بـ pk_live_ أو pk_test_)";
  }
  if (sk && !/^sk_(test|live)_[A-Za-z0-9_-]{8,}$/.test(sk)) {
    return "صيغة المفتاح السري غير صالحة (يجب أن يبدأ بـ sk_live_ أو sk_test_)";
  }
  if (pk && sk) {
    const pkMode = pk.startsWith("pk_test_") ? "test" : "live";
    const skMode = sk.startsWith("sk_test_") ? "test" : "live";
    if (pkMode !== skMode) {
      return "عدم تطابق بيئة المفاتيح: المفتاح المنشور والمفتاح السري يجب أن يكونا كلاهما تجريبيين أو كلاهما فعليين";
    }
  }
  if (wh && wh.length < 6) {
    return "سر الـ Webhook قصير جداً (يجب ألا يقل عن 6 أحرف)";
  }
  return null;
}

export async function fetchPublicTenantMoyasarConfig(
  tenantSlug: string,
  origin?: string
): Promise<{ config?: PublicTenantMoyasarConfig; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة" };
  const stored = readStoredTenantMoyasar(row.config_data);
  return { config: toPublicTenantMoyasarConfig(stored, slug, origin) };
}

export async function saveTenantMoyasarKeys(
  tenantSlug: string,
  input: SaveTenantMoyasarInput,
  origin?: string
): Promise<{ config?: PublicTenantMoyasarConfig; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const validationError = validateMoyasarKeyInputs(input);
  if (validationError) return { error: validationError, status: 400 };

  if (!hasTenantSecretsKey()) {
    return {
      error: "متغير التشفير TOKEN_ENCRYPTION_KEY (أو TENANT_SECRETS_KEY) غير مهيّأ على الخادم. يرجى إضافته أولاً لحفظ المفاتيح بشكل مشفر.",
      status: 500,
    };
  }

  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة", status: 404 };

  const current = readStoredTenantMoyasar(row.config_data);
  const pk = str(input.publishableKey);
  const sk = str(input.secretKey);
  const wh = str(input.webhookSecret);

  if (!pk && !sk && !wh) {
    return { error: "أدخل مفتاحاً واحداً على الأقل للحفظ", status: 400 };
  }

  const willHavePublishableKey = Boolean(pk || current.publishableKeyEnc);
  const willHaveSecretKey = Boolean(sk || current.secretKeyEnc);
  const willHaveWebhookSecret = Boolean(wh || current.webhookSecretEnc);
  if (willHaveSecretKey !== willHaveWebhookSecret) {
    return {
      error: "يجب حفظ المفتاح السري (Secret Key) وسر الـ Webhook (Webhook Secret) معاً حتى لا تتعطل عملية التحقق من الدفع",
      status: 400,
    };
  }
  if (willHavePublishableKey && (!willHaveSecretKey || !willHaveWebhookSecret)) {
    return {
      error: "لا يمكن حفظ المفتاح المنشور (Publishable Key) بمفرده دون المفتاح السري وسر الـ Webhook حتى لا تتعارض حسابات الدفع والـ Webhook",
      status: 400,
    };
  }

  const nextMode =
    pk || sk ? detectMoyasarKeyMode(pk, sk) : current.mode || "unknown";

  const nextStored: StoredTenantMoyasarConfig = {
    publishableKeyEnc: pk ? encryptTenantSecret(pk) : current.publishableKeyEnc,
    secretKeyEnc: sk ? encryptTenantSecret(sk) : current.secretKeyEnc,
    webhookSecretEnc: wh ? encryptTenantSecret(wh) : current.webhookSecretEnc,
    mode: nextMode,
    updatedAt: new Date().toISOString(),
  };

  const nextConfig = {
    ...(row.config_data || {}),
    moyasar: nextStored,
    updatedAt: new Date().toISOString(),
  } as MkenConfig;

  const written = await writeTenantConfig(slug, nextConfig);
  if (written.error || !written.row) {
    return { error: written.error || "تعذّر حفظ مفاتيح ميسر", status: 500 };
  }

  return { config: toPublicTenantMoyasarConfig(nextStored, slug, origin) };
}

export async function clearTenantMoyasarKeys(
  tenantSlug: string,
  origin?: string
): Promise<{ config?: PublicTenantMoyasarConfig; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة", status: 404 };

  const nextConfig = { ...(row.config_data || {}) } as MkenConfig;
  delete (nextConfig as Record<string, unknown>).moyasar;
  nextConfig.updatedAt = new Date().toISOString();

  const written = await writeTenantConfig(slug, nextConfig);
  if (written.error || !written.row) {
    return { error: written.error || "تعذّر مسح مفاتيح ميسر", status: 500 };
  }

  return { config: toPublicTenantMoyasarConfig({}, slug, origin) };
}

/**
 * Resolve Moyasar credentials for a given tenant slug.
 * If the tenant has its own encrypted keys configured, decrypts and returns them.
 * Otherwise falls back to the platform keys (`MOYASAR_SECRET_KEY` / `MOYASAR_WEBHOOK_SECRET`).
 */
export async function resolveMoyasarCredentialsForTenant(
  tenantSlug?: string | null,
  options?: {
    loadTenantRow?: (slug: string) => Promise<{ config_data?: unknown } | null>;
  }
): Promise<{ credentials?: ResolvedMoyasarCredentials; error?: string; status?: number }> {
  const rawSlug = str(tenantSlug);
  if (!rawSlug) {
    return { credentials: getPlatformMoyasarCredentials() };
  }

  const slug = canonicalTenantSlug(rawSlug);
  const loader = options?.loadTenantRow || fetchTenantRow;
  const row = await loader(slug);
  const stored = readStoredTenantMoyasar(row?.config_data);

  const hasTenantCredentials = Boolean(stored.secretKeyEnc || stored.webhookSecretEnc);
  if (!hasTenantCredentials) {
    return { credentials: getPlatformMoyasarCredentials() };
  }

  if (!stored.secretKeyEnc || !stored.webhookSecretEnc) {
    return {
      error: "إعدادات ميسر للمنشأة غير مكتملة: يلزم توفر المفتاح السري وسر الـ Webhook معاً",
      status: 500,
    };
  }

  try {
    const publishableKey = stored.publishableKeyEnc
      ? str(decryptTenantSecret(stored.publishableKeyEnc))
      : "";
    const secretKey = str(decryptTenantSecret(stored.secretKeyEnc));
    const webhookSecret = str(decryptTenantSecret(stored.webhookSecretEnc));

    if (!secretKey || !webhookSecret) {
      return {
        error: "إعدادات ميسر للمنشأة غير مكتملة: يلزم توفر المفتاح السري وسر الـ Webhook معاً",
        status: 500,
      };
    }

    return {
      credentials: {
        source: "tenant",
        tenantSlug: slug,
        publishableKey,
        secretKey,
        webhookSecret,
      },
    };
  } catch (err) {
    return {
      error: `تعذّر فك تشفير مفاتيح ميسر للمنشأة: ${err instanceof Error ? err.message : "unknown"}`,
      status: 500,
    };
  }
}

export async function testMoyasarSecretKey(
  secretKeyRaw: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; mode: MoyasarKeyMode; message: string }> {
  const secretKey = str(secretKeyRaw);
  const mode = detectMoyasarKeyMode(undefined, secretKey);

  if (!secretKey) {
    return {
      ok: false,
      status: 400,
      mode: "unknown",
      message: "لا يوجد مفتاح سري محفوظ أو مُدخل لاختبار الاتصال",
    };
  }

  if (!/^sk_(test|live)_[A-Za-z0-9_-]{8,}$/.test(secretKey)) {
    return {
      ok: false,
      status: 400,
      mode,
      message: "صيغة المفتاح السري غير صالحة (يجب أن يبدأ بـ sk_live_ أو sk_test_)",
    };
  }

  try {
    const auth = Buffer.from(`${secretKey}:`).toString("base64");
    const response = await fetchImpl("https://api.moyasar.com/v1/payments?page=1&per=1", {
      method: "GET",
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (response.ok) {
      const envLabel = mode === "test" ? "البيئة التجريبية (Test)" : "البيئة الفعلية (Live)";
      return {
        ok: true,
        status: 200,
        mode,
        message: `تم الاتصال ببوابة ميسر بنجاح — ${envLabel}`,
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        mode,
        message: "رفضت ميسر المفتاح السري (401). تأكد من نسخ Secret Key الصحيح من لوحة ميسر.",
      };
    }

    return {
      ok: false,
      status: response.status,
      mode,
      message: `تعذّر التحقق من الاتصال مع ميسر (HTTP ${response.status})`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      mode,
      message: `تعذّر الوصول إلى خوادم ميسر: ${err instanceof Error ? err.message : "خطأ في الشبكة"}`,
    };
  }
}

export async function testTenantMoyasarConnection(
  tenantSlug: string,
  candidateSecretKey?: string
): Promise<{ ok: boolean; status: number; mode: MoyasarKeyMode; message: string }> {
  const candidate = str(candidateSecretKey);
  if (candidate) {
    return testMoyasarSecretKey(candidate);
  }

  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) {
    return { ok: false, status: 404, mode: "unknown", message: "المنشأة غير موجودة" };
  }

  const stored = readStoredTenantMoyasar(row.config_data);
  if (!stored.secretKeyEnc) {
    return {
      ok: false,
      status: 400,
      mode: "unknown",
      message: "لا يوجد مفتاح سري محفوظ لهذه المنشأة. أدخل المفتاح السري أولاً.",
    };
  }

  try {
    const decrypted = decryptTenantSecret(stored.secretKeyEnc);
    return testMoyasarSecretKey(decrypted);
  } catch (err) {
    return {
      ok: false,
      status: 500,
      mode: "unknown",
      message: `تعذّر فك تشفير المفتاح السري المحفوظ: ${err instanceof Error ? err.message : "خطأ"}`,
    };
  }
}
