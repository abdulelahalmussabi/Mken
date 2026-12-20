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
import {
  DELIVERY_PROVIDER,
  roundSar,
  type DeliveryQuoteResult,
  type FeePayer,
  type PublicRonaqDeliverySettings,
  type RonaqShareMode,
  type WorkingHoursConfig,
} from "@/lib/mken/ronaq-delivery-types";

/**
 * Per-merchant Ronaq Al-Khayal delivery configuration stored inside
 * `mken_saas_clients.config_data.delivery.ronaq`.
 *
 * Defaults:
 * - `enabled: false` (opt-in only; merchants who do not opt in see zero changes)
 * - All commercial fees/commission/share/liability values default safely to `0`
 *   until explicitly configured per merchant/contract.
 * - API key & webhook signing secret are AES-256-GCM encrypted via `tenant-secrets.ts`
 *   and never returned to browsers or logged.
 */

export interface StoredRonaqDeliveryConfig {
  enabled?: boolean;
  apiBaseUrl?: string;
  merchantExternalId?: string;
  apiKeyEnc?: string;
  webhookSecretEnc?: string;
  coverageAreas?: string[];
  workingHours?: WorkingHoursConfig;
  feePayer?: FeePayer;
  deliveryFeeSar?: number;
  estimatedMinutes?: number;
  minOrderSar?: number;
  maxParcelValueSar?: number;
  maxParcelWeightKg?: number;
  codEnabled?: boolean;
  insuranceEnabled?: boolean;
  insuranceFeeSar?: number;
  liabilityCapSar?: number;
  makkanCommissionRateBps?: number;
  ronaqShareMode?: RonaqShareMode;
  ronaqShareValue?: number;
  updatedAt?: string;
}

export interface ResolvedRonaqCredentials {
  tenantSlug: string;
  apiBaseUrl: string;
  merchantExternalId: string;
  apiKey: string;
  webhookSecret: string;
}

export interface SaveRonaqDeliverySettingsInput {
  enabled?: boolean;
  apiBaseUrl?: string;
  merchantExternalId?: string;
  apiKey?: string;
  webhookSecret?: string;
  coverageAreas?: string[];
  workingHours?: Partial<WorkingHoursConfig>;
  feePayer?: FeePayer;
  deliveryFeeSar?: number;
  estimatedMinutes?: number;
  minOrderSar?: number;
  maxParcelValueSar?: number;
  maxParcelWeightKg?: number;
  codEnabled?: boolean;
  insuranceEnabled?: boolean;
  insuranceFeeSar?: number;
  liabilityCapSar?: number;
  makkanCommissionRateBps?: number;
  ronaqShareMode?: RonaqShareMode;
  ronaqShareValue?: number;
}

const DEFAULT_WORKING_HOURS: WorkingHoursConfig = {
  start: "09:00",
  end: "23:00",
  days: [0, 1, 2, 3, 4, 5, 6],
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nonNegNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function normalizeTimeHHMM(raw: unknown, fallback: string): string {
  const v = str(raw);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fallback;
}

function normalizeDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WORKING_HOURS.days];
  const valid = Array.from(
    new Set(
      raw
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b);
  return valid.length ? valid : [...DEFAULT_WORKING_HOURS.days];
}

function normalizeCoverageAreas(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((area) => str(area))
        .filter((area) => area.length > 0 && area.length <= 120)
    )
  ).slice(0, 100);
}

export function tenantRonaqWebhookUrl(slug: string, origin = "https://www.mken.live"): string {
  const cleanOrigin = str(origin).replace(/\/+$/, "") || "https://www.mken.live";
  return `${cleanOrigin}/api/webhooks/ronaq/${encodeURIComponent(canonicalTenantSlug(slug))}`;
}

export function defaultRonaqApiBaseUrl(): string {
  return str(process.env.RONAQ_API_BASE_URL).replace(/\/+$/, "");
}

export function readStoredRonaqDelivery(configData: unknown): StoredRonaqDeliveryConfig {
  const delivery =
    configData && typeof configData === "object"
      ? (configData as Record<string, unknown>).delivery
      : null;
  const raw =
    delivery && typeof delivery === "object"
      ? (delivery as Record<string, unknown>).ronaq
      : null;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const wh = (r.workingHours && typeof r.workingHours === "object"
    ? r.workingHours
    : {}) as Record<string, unknown>;

  return {
    enabled: r.enabled === true,
    apiBaseUrl: str(r.apiBaseUrl).replace(/\/+$/, "") || undefined,
    merchantExternalId: str(r.merchantExternalId) || undefined,
    apiKeyEnc: str(r.apiKeyEnc) || undefined,
    webhookSecretEnc: str(r.webhookSecretEnc) || undefined,
    coverageAreas: normalizeCoverageAreas(r.coverageAreas),
    workingHours: {
      start: normalizeTimeHHMM(wh.start, DEFAULT_WORKING_HOURS.start),
      end: normalizeTimeHHMM(wh.end, DEFAULT_WORKING_HOURS.end),
      days: normalizeDays(wh.days),
    },
    feePayer: r.feePayer === "merchant" ? "merchant" : "customer",
    deliveryFeeSar: roundSar(nonNegNum(r.deliveryFeeSar, 0)),
    estimatedMinutes: Math.max(5, Math.min(1440, Math.round(nonNegNum(r.estimatedMinutes, 45)))),
    minOrderSar: roundSar(nonNegNum(r.minOrderSar, 0)),
    maxParcelValueSar: roundSar(nonNegNum(r.maxParcelValueSar, 0)),
    maxParcelWeightKg: Math.round(nonNegNum(r.maxParcelWeightKg, 15) * 1000) / 1000,
    codEnabled: r.codEnabled === true,
    insuranceEnabled: r.insuranceEnabled === true,
    insuranceFeeSar: roundSar(nonNegNum(r.insuranceFeeSar, 0)),
    liabilityCapSar: roundSar(nonNegNum(r.liabilityCapSar, 0)),
    makkanCommissionRateBps: Math.min(
      10000,
      Math.max(0, Math.round(nonNegNum(r.makkanCommissionRateBps, 0)))
    ),
    ronaqShareMode: r.ronaqShareMode === "percentage" ? "percentage" : "fixed",
    ronaqShareValue: nonNegNum(r.ronaqShareValue, 0),
    updatedAt: str(r.updatedAt) || undefined,
  };
}

export function toPublicRonaqDeliverySettings(
  stored: StoredRonaqDeliveryConfig,
  slug: string,
  origin?: string
): PublicRonaqDeliverySettings {
  const canonical = canonicalTenantSlug(slug);
  const hasApiKey = Boolean(stored.apiKeyEnc);
  const hasWebhookSecret = Boolean(stored.webhookSecretEnc);

  return {
    tenantSlug: canonical,
    enabled: stored.enabled === true,
    apiBaseUrl: stored.apiBaseUrl || defaultRonaqApiBaseUrl(),
    merchantExternalId: stored.merchantExternalId || canonical,
    hasApiKey,
    hasWebhookSecret,
    apiKeyMasked: hasApiKey ? "••••••••" : null,
    webhookSecretMasked: hasWebhookSecret ? "••••••••" : null,
    credentialsConfigured: hasApiKey && hasWebhookSecret,
    encryptionReady: hasTenantSecretsKey(),
    webhookUrl: tenantRonaqWebhookUrl(canonical, origin),
    coverageAreas: stored.coverageAreas || [],
    workingHours: stored.workingHours || { ...DEFAULT_WORKING_HOURS },
    feePayer: stored.feePayer === "merchant" ? "merchant" : "customer",
    deliveryFeeSar: roundSar(nonNegNum(stored.deliveryFeeSar, 0)),
    estimatedMinutes: Math.max(5, Math.min(1440, Math.round(nonNegNum(stored.estimatedMinutes, 45)))),
    minOrderSar: roundSar(nonNegNum(stored.minOrderSar, 0)),
    maxParcelValueSar: roundSar(nonNegNum(stored.maxParcelValueSar, 0)),
    maxParcelWeightKg: Math.round(nonNegNum(stored.maxParcelWeightKg, 15) * 1000) / 1000,
    codEnabled: stored.codEnabled === true,
    insuranceEnabled: stored.insuranceEnabled === true,
    insuranceFeeSar: roundSar(nonNegNum(stored.insuranceFeeSar, 0)),
    liabilityCapSar: roundSar(nonNegNum(stored.liabilityCapSar, 0)),
    makkanCommissionRateBps: Math.min(
      10000,
      Math.max(0, Math.round(nonNegNum(stored.makkanCommissionRateBps, 0)))
    ),
    ronaqShareMode: stored.ronaqShareMode === "percentage" ? "percentage" : "fixed",
    ronaqShareValue: nonNegNum(stored.ronaqShareValue, 0),
    updatedAt: stored.updatedAt || null,
  };
}

export function validateRonaqSettingsInput(input: SaveRonaqDeliverySettingsInput): string | null {
  if (input.apiBaseUrl !== undefined && str(input.apiBaseUrl)) {
    if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/.*)?$/i.test(str(input.apiBaseUrl))) {
      return "رابط API لرونق غير صالح (يجب أن يبدأ بـ https://)";
    }
  }
  if (input.apiKey !== undefined && str(input.apiKey) && str(input.apiKey).length < 8) {
    return "مفتاح API قصير جداً (يجب ألا يقل عن 8 أحرف)";
  }
  if (
    input.webhookSecret !== undefined &&
    str(input.webhookSecret) &&
    str(input.webhookSecret).length < 12
  ) {
    return "سر توقيع Webhook قصير جداً (يجب ألا يقل عن 12 حرفاً)";
  }
  if (input.deliveryFeeSar !== undefined && (!Number.isFinite(input.deliveryFeeSar) || input.deliveryFeeSar < 0)) {
    return "رسوم التوصيل يجب أن تكون صفراً أو قيمة موجبة";
  }
  if (
    input.makkanCommissionRateBps !== undefined &&
    (!Number.isFinite(input.makkanCommissionRateBps) ||
      input.makkanCommissionRateBps < 0 ||
      input.makkanCommissionRateBps > 10000)
  ) {
    return "نسبة عمولة مكّن (بالنقاط الأساسية) يجب أن تكون بين 0 و 10000";
  }
  if (
    input.ronaqShareMode === "percentage" &&
    input.ronaqShareValue !== undefined &&
    (input.ronaqShareValue < 0 || input.ronaqShareValue > 10000)
  ) {
    return "نسبة حصة رونق (بالنقاط الأساسية) يجب أن تكون بين 0 و 10000";
  }
  return null;
}

export async function fetchPublicRonaqDeliverySettings(
  tenantSlug: string,
  origin?: string
): Promise<{ settings?: PublicRonaqDeliverySettings; error?: string }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة" };
  const stored = readStoredRonaqDelivery(row.config_data);
  return { settings: toPublicRonaqDeliverySettings(stored, slug, origin) };
}

export async function saveRonaqDeliverySettings(
  tenantSlug: string,
  input: SaveRonaqDeliverySettingsInput,
  origin?: string
): Promise<{ settings?: PublicRonaqDeliverySettings; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const validationErr = validateRonaqSettingsInput(input);
  if (validationErr) return { error: validationErr, status: 400 };

  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة", status: 404 };

  const current = readStoredRonaqDelivery(row.config_data);
  const rawApiKey = str(input.apiKey);
  const rawWebhookSecret = str(input.webhookSecret);

  if ((rawApiKey || rawWebhookSecret) && !hasTenantSecretsKey()) {
    return {
      error: "متغير التشفير TOKEN_ENCRYPTION_KEY (أو TENANT_SECRETS_KEY) غير مهيّأ على الخادم لحفظ المفاتيح مشفّرة.",
      status: 500,
    };
  }

  let apiKeyEnc = current.apiKeyEnc;
  let webhookSecretEnc = current.webhookSecretEnc;
  try {
    if (rawApiKey) apiKeyEnc = encryptTenantSecret(rawApiKey);
    if (rawWebhookSecret) webhookSecretEnc = encryptTenantSecret(rawWebhookSecret);
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "تعذّر تشفير مفاتيح رونق",
      status: 500,
    };
  }

  const nextStored: StoredRonaqDeliveryConfig = {
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : current.enabled === true,
    apiBaseUrl:
      input.apiBaseUrl !== undefined
        ? str(input.apiBaseUrl).replace(/\/+$/, "") || undefined
        : current.apiBaseUrl,
    merchantExternalId:
      input.merchantExternalId !== undefined
        ? str(input.merchantExternalId) || undefined
        : current.merchantExternalId,
    apiKeyEnc,
    webhookSecretEnc,
    coverageAreas:
      input.coverageAreas !== undefined
        ? normalizeCoverageAreas(input.coverageAreas)
        : current.coverageAreas || [],
    workingHours: {
      start: normalizeTimeHHMM(
        input.workingHours?.start,
        current.workingHours?.start || DEFAULT_WORKING_HOURS.start
      ),
      end: normalizeTimeHHMM(
        input.workingHours?.end,
        current.workingHours?.end || DEFAULT_WORKING_HOURS.end
      ),
      days:
        input.workingHours?.days !== undefined
          ? normalizeDays(input.workingHours.days)
          : current.workingHours?.days || [...DEFAULT_WORKING_HOURS.days],
    },
    feePayer:
      input.feePayer !== undefined
        ? input.feePayer === "merchant"
          ? "merchant"
          : "customer"
        : current.feePayer || "customer",
    deliveryFeeSar:
      input.deliveryFeeSar !== undefined
        ? roundSar(nonNegNum(input.deliveryFeeSar, 0))
        : current.deliveryFeeSar ?? 0,
    estimatedMinutes:
      input.estimatedMinutes !== undefined
        ? Math.max(5, Math.min(1440, Math.round(nonNegNum(input.estimatedMinutes, 45))))
        : current.estimatedMinutes ?? 45,
    minOrderSar:
      input.minOrderSar !== undefined
        ? roundSar(nonNegNum(input.minOrderSar, 0))
        : current.minOrderSar ?? 0,
    maxParcelValueSar:
      input.maxParcelValueSar !== undefined
        ? roundSar(nonNegNum(input.maxParcelValueSar, 0))
        : current.maxParcelValueSar ?? 0,
    maxParcelWeightKg:
      input.maxParcelWeightKg !== undefined
        ? Math.round(nonNegNum(input.maxParcelWeightKg, 15) * 1000) / 1000
        : current.maxParcelWeightKg ?? 15,
    codEnabled:
      input.codEnabled !== undefined ? Boolean(input.codEnabled) : current.codEnabled === true,
    insuranceEnabled:
      input.insuranceEnabled !== undefined
        ? Boolean(input.insuranceEnabled)
        : current.insuranceEnabled === true,
    insuranceFeeSar:
      input.insuranceFeeSar !== undefined
        ? roundSar(nonNegNum(input.insuranceFeeSar, 0))
        : current.insuranceFeeSar ?? 0,
    liabilityCapSar:
      input.liabilityCapSar !== undefined
        ? roundSar(nonNegNum(input.liabilityCapSar, 0))
        : current.liabilityCapSar ?? 0,
    makkanCommissionRateBps:
      input.makkanCommissionRateBps !== undefined
        ? Math.min(10000, Math.max(0, Math.round(nonNegNum(input.makkanCommissionRateBps, 0))))
        : current.makkanCommissionRateBps ?? 0,
    ronaqShareMode:
      input.ronaqShareMode !== undefined
        ? input.ronaqShareMode === "percentage"
          ? "percentage"
          : "fixed"
        : current.ronaqShareMode || "fixed",
    ronaqShareValue:
      input.ronaqShareValue !== undefined
        ? nonNegNum(input.ronaqShareValue, 0)
        : current.ronaqShareValue ?? 0,
    updatedAt: new Date().toISOString(),
  };

  const existingDelivery =
    row.config_data &&
    typeof row.config_data === "object" &&
    row.config_data.delivery &&
    typeof row.config_data.delivery === "object"
      ? (row.config_data.delivery as Record<string, unknown>)
      : {};

  const nextConfig = {
    ...(row.config_data || {}),
    delivery: {
      ...existingDelivery,
      ronaq: nextStored,
    },
    updatedAt: new Date().toISOString(),
  } as MkenConfig;

  const written = await writeTenantConfig(slug, nextConfig);
  if (written.error || !written.row) {
    return { error: written.error || "تعذّر حفظ إعدادات التوصيل", status: 500 };
  }

  return { settings: toPublicRonaqDeliverySettings(nextStored, slug, origin) };
}

export async function clearRonaqDeliverySecrets(
  tenantSlug: string,
  origin?: string
): Promise<{ settings?: PublicRonaqDeliverySettings; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const row = await fetchTenantRow(slug);
  if (!row) return { error: "المنشأة غير موجودة", status: 404 };

  const current = readStoredRonaqDelivery(row.config_data);
  const nextStored: StoredRonaqDeliveryConfig = {
    ...current,
    enabled: false,
    apiKeyEnc: undefined,
    webhookSecretEnc: undefined,
    updatedAt: new Date().toISOString(),
  };

  const existingDelivery =
    row.config_data &&
    typeof row.config_data === "object" &&
    row.config_data.delivery &&
    typeof row.config_data.delivery === "object"
      ? (row.config_data.delivery as Record<string, unknown>)
      : {};

  const nextConfig = {
    ...(row.config_data || {}),
    delivery: {
      ...existingDelivery,
      ronaq: nextStored,
    },
    updatedAt: new Date().toISOString(),
  } as MkenConfig;

  const written = await writeTenantConfig(slug, nextConfig);
  if (written.error || !written.row) {
    return { error: written.error || "تعذّر مسح مفاتيح رونق", status: 500 };
  }

  return { settings: toPublicRonaqDeliverySettings(nextStored, slug, origin) };
}

/**
 * Server-only credential resolver for a single tenant.
 * Never falls back to another tenant's secrets.
 */
export async function resolveRonaqCredentialsForTenant(
  tenantSlug: string,
  options?: {
    loadTenantRow?: (slug: string) => Promise<{ config_data?: unknown } | null>;
  }
): Promise<{ credentials?: ResolvedRonaqCredentials; stored?: StoredRonaqDeliveryConfig; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  if (!slug) return { error: "معرّف المنشأة مفقود", status: 400 };

  const loader = options?.loadTenantRow || fetchTenantRow;
  const row = await loader(slug);
  if (!row) return { error: "المنشأة غير موجودة", status: 404 };

  const stored = readStoredRonaqDelivery(row.config_data);
  const apiBaseUrl = stored.apiBaseUrl || defaultRonaqApiBaseUrl();
  if (!stored.apiKeyEnc || !stored.webhookSecretEnc) {
    return {
      stored,
      error: "بيانات اعتماد رونق (مفتاح API وسر Webhook) غير مكتملة لهذه المنشأة",
      status: 503,
    };
  }

  try {
    const apiKey = str(decryptTenantSecret(stored.apiKeyEnc));
    const webhookSecret = str(decryptTenantSecret(stored.webhookSecretEnc));
    if (!apiKey || !webhookSecret) {
      return { stored, error: "مفاتيح رونق فارغة بعد فك التشفير", status: 500 };
    }
    return {
      stored,
      credentials: {
        tenantSlug: slug,
        apiBaseUrl,
        merchantExternalId: stored.merchantExternalId || slug,
        apiKey,
        webhookSecret,
      },
    };
  } catch (err) {
    return {
      stored,
      error: `تعذّر فك تشفير مفاتيح رونق: ${err instanceof Error ? err.message : "unknown"}`,
      status: 500,
    };
  }
}

function isWithinRiyadhWorkingHours(hours: WorkingHoursConfig, now = new Date()): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Riyadh",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);

    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const weekdayStr = parts.find((p) => p.type === "weekday")?.value || "";
    const hourStr = parts.find((p) => p.type === "hour")?.value || "12";
    const minStr = parts.find((p) => p.type === "minute")?.value || "00";

    const dayNum = dayMap[weekdayStr];
    if (dayNum !== undefined && hours.days.length && !hours.days.includes(dayNum)) {
      return false;
    }

    const currentMinutes = Number(hourStr) * 60 + Number(minStr);
    const [sh, sm] = hours.start.split(":").map(Number);
    const [eh, em] = hours.end.split(":").map(Number);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;

    if (endMin >= startMin) {
      return currentMinutes >= startMin && currentMinutes <= endMin;
    }
    // Overnight window (e.g. 16:00 - 02:00)
    return currentMinutes >= startMin || currentMinutes <= endMin;
  } catch {
    return true;
  }
}

/**
 * Computes a storefront delivery quote for a merchant and optional order parameters.
 * When the merchant has not opted in (`enabled: false`), returns `{ enabled: false, available: false }`.
 */
export function buildRonaqDeliveryQuote(
  stored: StoredRonaqDeliveryConfig,
  params?: {
    orderSubtotalSar?: number;
    parcelWeightKg?: number;
    declaredValueSar?: number;
    district?: string;
    now?: Date;
  }
): DeliveryQuoteResult {
  const deliveryFeeSar = roundSar(nonNegNum(stored.deliveryFeeSar, 0));
  const feePayer: FeePayer = stored.feePayer === "merchant" ? "merchant" : "customer";
  const base: DeliveryQuoteResult = {
    enabled: stored.enabled === true,
    available: false,
    provider: DELIVERY_PROVIDER,
    providerNameAr: "رونق الخيال للتوصيل السريع",
    feePayer,
    customerFeeSar: feePayer === "customer" ? deliveryFeeSar : 0,
    deliveryFeeSar,
    estimatedMinutes: stored.estimatedMinutes ?? 45,
    coverageAreas: stored.coverageAreas || [],
    minOrderSar: stored.minOrderSar ?? 0,
    maxParcelValueSar: stored.maxParcelValueSar ?? 0,
    maxParcelWeightKg: stored.maxParcelWeightKg ?? 15,
    codEnabled: stored.codEnabled === true,
    insuranceEnabled: stored.insuranceEnabled === true,
    insuranceFeeSar: stored.insuranceFeeSar ?? 0,
    liabilityCapSar: stored.liabilityCapSar ?? 0,
  };

  if (!base.enabled) {
    return { ...base, available: false, reason: "التوصيل عبر رونق غير مفعّل لهذا المتجر" };
  }

  if (stored.workingHours && !isWithinRiyadhWorkingHours(stored.workingHours, params?.now)) {
    return {
      ...base,
      available: false,
      reason: `خارج ساعات عمل التوصيل (${stored.workingHours.start} - ${stored.workingHours.end})`,
    };
  }

  const subtotal = params?.orderSubtotalSar;
  if (subtotal !== undefined && base.minOrderSar > 0 && subtotal < base.minOrderSar) {
    return {
      ...base,
      available: false,
      reason: `الحد الأدنى للطلب للتوصيل هو ${base.minOrderSar} ر.س`,
    };
  }

  const declared = params?.declaredValueSar ?? subtotal;
  if (declared !== undefined && base.maxParcelValueSar > 0 && declared > base.maxParcelValueSar) {
    return {
      ...base,
      available: false,
      reason: `قيمة الطرد تتجاوز الحد الأقصى المسموح (${base.maxParcelValueSar} ر.س)`,
    };
  }

  const weight = params?.parcelWeightKg;
  if (weight !== undefined && base.maxParcelWeightKg > 0 && weight > base.maxParcelWeightKg) {
    return {
      ...base,
      available: false,
      reason: `وزن الطرد يتجاوز الحد الأقصى (${base.maxParcelWeightKg} كجم)`,
    };
  }

  const district = str(params?.district);
  if (district && base.coverageAreas.length > 0) {
    const normalizedDistrict = district.toLowerCase();
    const matched = base.coverageAreas.some(
      (area) =>
        normalizedDistrict.includes(area.toLowerCase()) ||
        area.toLowerCase().includes(normalizedDistrict)
    );
    if (!matched) {
      return {
        ...base,
        available: false,
        reason: `الحي (${district}) خارج نطاق التغطية المحدد`,
      };
    }
  }

  return { ...base, available: true };
}
