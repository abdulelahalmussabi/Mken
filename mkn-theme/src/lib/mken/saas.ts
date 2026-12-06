/**
 * SaaS tiers match js/services-store.js `SAAS_TIERS` and admin.js
 * `updateSaaSFeatureVisibility`. Do not import server modules from here —
 * this file is safe for client components.
 */

import { evaluateSubscriptionState } from "@/lib/mken/subscription-state";

export const COMMERCE_ACTIVITY_ID = "commerce";

export type SaasTierId = "basic" | "growth" | "unlimited" | "custom";

export interface SaasFeatures {
  tier: SaasTierId;
  name: string;
  hasWhatsApp: boolean;
  hasCommerce: boolean;
  hasInvoices: boolean;
  hasCustomDomain: boolean;
}

export const SAAS_TIERS: Record<"basic" | "growth" | "unlimited", SaasFeatures> = {
  basic: {
    tier: "basic",
    name: "الباقة الأساسية",
    hasWhatsApp: false,
    hasCommerce: false,
    hasInvoices: true,
    hasCustomDomain: false,
  },
  growth: {
    tier: "growth",
    name: "الباقة المتقدمة",
    hasWhatsApp: true,
    hasCommerce: true,
    hasInvoices: true,
    hasCustomDomain: false,
  },
  unlimited: {
    tier: "unlimited",
    name: "الباقة الاحترافية",
    hasWhatsApp: true,
    hasCommerce: true,
    hasInvoices: true,
    hasCustomDomain: false,
  },
};

export const SAAS_FEATURES_UNLIMITED: SaasFeatures = {
  ...SAAS_TIERS.unlimited,
  hasCustomDomain: true,
};
export const SAAS_FEATURES_LOCKED: SaasFeatures = SAAS_TIERS.basic;

const PLATFORM_SLUGS = new Set(["admin", "mken", "default"]);

export interface SaasConfigSlice {
  subscription?: {
    tier?: string;
    status?: string;
    /** ISO end of a trial. Column `subscription_end` wins when the caller passes it. */
    trialEndsAt?: string | null;
    endsAt?: string | null;
    customFeatures?: {
      hasBooking?: boolean;
      hasWhatsApp?: boolean;
      hasCommerce?: boolean;
      hasInvoices?: boolean;
      hasCustomDomain?: boolean;
    };
    pricing?: {
      currency?: string;
      monthly?: number;
      yearly?: number;
      customDomainYear?: number;
      addOns?: Record<string, number>;
    };
  };
}

export interface SaasFeatureOptions {
  slug?: string;
  superAdmin?: boolean;
  /** Row `subscription_status`. Overrides `config.subscription.status` when set. */
  subscriptionStatus?: string | null;
  /** Row `subscription_end`. Overrides dates stored inside config when set. */
  subscriptionEnd?: string | null;
}

function withExplicitFlags(
  base: SaasFeatures,
  custom: NonNullable<SaasConfigSlice["subscription"]>["customFeatures"]
): SaasFeatures {
  if (!custom) return base;
  return {
    ...base,
    hasWhatsApp: typeof custom.hasWhatsApp === "boolean" ? custom.hasWhatsApp : base.hasWhatsApp,
    hasCommerce: typeof custom.hasCommerce === "boolean" ? custom.hasCommerce : base.hasCommerce,
    hasInvoices: typeof custom.hasInvoices === "boolean" ? custom.hasInvoices : base.hasInvoices,
    hasCustomDomain:
      typeof custom.hasCustomDomain === "boolean" ? custom.hasCustomDomain : base.hasCustomDomain,
  };
}

const HARD_STOP_STATUSES = new Set([
  "expired",
  "suspended",
  "cancelled",
  "canceled",
  "disabled",
  "inactive",
]);

/** Arabic 403 shown when issuing or editing invoices is blocked by the subscription. */
export const INVOICE_RENEW_MESSAGE = "انتهى اشتراكك، جدّده لإصدار الفواتير";

/**
 * Invoices stay on for every tier, including `custom`, while the subscription
 * phase is not `expired` and the status is not a hard stop. After the grace
 * period, or when status is suspended, cancelled, expired, disabled, or
 * inactive, `hasInvoices` is false. WhatsApp, commerce, and custom domain are
 * not opened by this rule.
 */
export function invoicesOpenForSubscription(
  status: string | null | undefined,
  end: string | null | undefined
): boolean {
  const normalized = (status || "").trim().toLowerCase();
  if (HARD_STOP_STATUSES.has(normalized)) return false;
  if (!normalized && !end) return true;
  return evaluateSubscriptionState(normalized || "active", end || null).phase !== "expired";
}

/** Client landing: sales while invoices are open, billing when the subscription blocks them. */
export function clientAdminHome(invoicesOpen: boolean): "/admin/sales" | "/admin/billing" {
  return invoicesOpen ? "/admin/sales" : "/admin/billing";
}

export function saasFeaturesFromConfig(
  config: SaasConfigSlice | null | undefined,
  opts: SaasFeatureOptions = {}
): SaasFeatures {
  const slug = (opts.slug || "").toLowerCase();
  if (opts.superAdmin || PLATFORM_SLUGS.has(slug)) return SAAS_FEATURES_UNLIMITED;

  const sub = config?.subscription;
  const status = (opts.subscriptionStatus ?? sub?.status ?? "").trim();
  const end = (opts.subscriptionEnd ?? sub?.trialEndsAt ?? sub?.endsAt ?? "") || null;
  const invoicesOpen = invoicesOpenForSubscription(status, end);

  if (!sub) return { ...SAAS_FEATURES_UNLIMITED, hasInvoices: invoicesOpen };

  const tier = (sub.tier || "basic").toLowerCase();
  const addonDomain = !!sub?.customFeatures?.hasCustomDomain;

  if (tier === "custom") {
    const custom = sub.customFeatures || {};
    return {
      tier: "custom",
      name: "باقة مخصصة",
      hasWhatsApp: !!custom.hasWhatsApp,
      hasCommerce: !!custom.hasCommerce,
      hasInvoices: invoicesOpen,
      hasCustomDomain: addonDomain,
    };
  }

  const base: SaasFeatures =
    tier === "growth"
      ? { ...SAAS_TIERS.growth, hasCustomDomain: addonDomain }
      : tier === "unlimited"
        ? { ...SAAS_TIERS.unlimited, hasCustomDomain: addonDomain }
        : { ...SAAS_TIERS.basic, hasCustomDomain: addonDomain };

  const phase = status || end ? evaluateSubscriptionState(status || "active", end).phase : "active";
  const trialStatus = status.toLowerCase() === "trial" || (sub.status || "").toLowerCase() === "trial";
  const honorExtras = phase !== "expired" && tier !== "unlimited" && (tier === "growth" || trialStatus);
  const withExtras = honorExtras ? withExplicitFlags(base, sub.customFeatures) : base;
  return { ...withExtras, hasInvoices: invoicesOpen };
}

export function geoGridMonthlyCredits(tier: SaasTierId): number {
  if (tier === "unlimited") return 40;
  if (tier === "growth" || tier === "custom") return 8;
  return 2;
}

export function geoGridCreditCost(gridSize: "3x3" | "5x5" | "7x7"): number {
  if (gridSize === "7x7") return 4;
  if (gridSize === "5x5") return 2;
  return 1;
}

export function geoGridAllowedSizes(tier: SaasTierId): Array<"3x3" | "5x5" | "7x7"> {
  if (tier === "unlimited") return ["3x3", "5x5", "7x7"];
  if (tier === "growth" || tier === "custom") return ["3x3", "5x5"];
  return ["3x3"];
}

export function adGenerateDailyLimit(tier: SaasTierId): number {
  if (tier === "unlimited") return 40;
  if (tier === "growth" || tier === "custom") return 12;
  return 3;
}

export const SAAS_FEATURE_MESSAGES = {
  whatsapp: "سجل واتساب غير متاح في باقتك الحالية. يتطلب الباقة المتقدمة أو أعلى.",
  commerce: "المتجر الإلكتروني يتطلب الباقة المتقدمة 🌟",
  invoices: INVOICE_RENEW_MESSAGE,
  customDomain: "الدومين الخاص إضافة سنوية تُفعَّل من خيارات الاشتراك.",
  geoGrid: "نفدت أرصدة فحص الرانك لهذا الشهر. رقِّ الباقة أو انتظر بداية الشهر التالي.",
  adGenerate: "بلغت حد توليد الإعلانات لهذا اليوم. رقِّ الباقة أو عُد غداً.",
} as const;

