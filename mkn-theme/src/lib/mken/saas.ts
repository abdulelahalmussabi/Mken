/**
 * SaaS plan capabilities & feature resolver backed by the single source of truth
 * in `@/lib/mken/plans`. Do not import server modules from here — this file is
 * safe for client components.
 */

import {
  PLANS_BY_ID,
  DEFAULT_BILLING_CYCLE,
  parseBillingCycle,
  resolvePlan,
  type BillingCycle,
  type PlanCapabilities,
  type PlanId,
} from "@/lib/mken/plans";
import { evaluateSubscriptionState } from "@/lib/mken/subscription-state";

export const COMMERCE_ACTIVITY_ID = "commerce";

export type LegacySaasTierId = "basic" | "growth" | "unlimited" | "custom";
export type SaasTierId = PlanId | LegacySaasTierId;

export interface SaasFeatures extends PlanCapabilities {
  /** Preserves legacy tier id when present on existing tenant rows; canonical PlanId for new rows. */
  tier: SaasTierId;
  /** Canonical resolved plan slug: saver | pro | ultra | ultimate. */
  planId: PlanId;
  name: string;
  billingCycle: BillingCycle;
  isTrial: boolean;
  hasCustomDomain: boolean;
}

function toSaasFeatures(
  planId: PlanId,
  tier: SaasTierId,
  opts: {
    name?: string;
    billingCycle?: BillingCycle;
    isTrial?: boolean;
    hasCustomDomain?: boolean;
  } = {}
): SaasFeatures {
  const def = PLANS_BY_ID[planId];
  const billingCycle = opts.billingCycle || DEFAULT_BILLING_CYCLE;
  return {
    tier,
    planId,
    name: opts.name || def.nameAr,
    billingCycle,
    isTrial: Boolean(opts.isTrial),
    ...def.capabilities,
    hasCustomDomain: Boolean(opts.hasCustomDomain),
  };
}

/** Legacy tier lookup table backed by canonical plans.ts capabilities. */
export const SAAS_TIERS: Record<"basic" | "growth" | "unlimited", SaasFeatures> = {
  basic: toSaasFeatures("saver", "basic"),
  growth: toSaasFeatures("pro", "growth"),
  unlimited: toSaasFeatures("ultimate", "unlimited"),
};

export const SAAS_FEATURES_UNLIMITED: SaasFeatures = {
  ...toSaasFeatures("ultimate", "ultimate", {
    billingCycle: "annual",
    hasCustomDomain: true,
  }),
};

export const SAAS_FEATURES_LOCKED: SaasFeatures = toSaasFeatures("saver", "saver");

const PLATFORM_SLUGS = new Set(["admin", "mken", "default"]);

export interface SaasConfigSlice {
  subscription?: {
    tier?: string;
    plan?: string;
    planId?: string;
    billingCycle?: string;
    billing_cycle?: string;
    status?: string;
    /** ISO end of a trial. Column `subscription_end` wins when the caller passes it. */
    trialEndsAt?: string | null;
    endsAt?: string | null;
    customFeatures?: {
      hasBooking?: boolean;
      hasWhatsApp?: boolean;
      hasWhatsapp?: boolean;
      hasCommerce?: boolean;
      hasInvoices?: boolean;
      hasSalesPos?: boolean;
      hasInventory?: boolean;
      hasAiAssistant?: boolean;
      hasIntegrations?: boolean;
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
  /** Row `subscription_tier`. Used when `config.subscription.tier` is absent. */
  subscriptionTier?: string | null;
  /** Row `subscription_status`. Overrides `config.subscription.status` when set. */
  subscriptionStatus?: string | null;
  /** Row `subscription_end`. Overrides dates stored inside config when set. */
  subscriptionEnd?: string | null;
  /** Explicit billing cycle override if known. */
  billingCycle?: BillingCycle | null;
}

function withExplicitFlags(
  base: SaasFeatures,
  custom: NonNullable<SaasConfigSlice["subscription"]>["customFeatures"]
): SaasFeatures {
  if (!custom) return base;
  const whatsappOverride =
    typeof custom.hasWhatsapp === "boolean"
      ? custom.hasWhatsapp
      : typeof custom.hasWhatsApp === "boolean"
        ? custom.hasWhatsApp
        : base.hasWhatsapp;
  return {
    ...base,
    hasWhatsapp: whatsappOverride,
    hasWhatsApp: whatsappOverride,
    hasCommerce: typeof custom.hasCommerce === "boolean" ? custom.hasCommerce : base.hasCommerce,
    hasInvoices: typeof custom.hasInvoices === "boolean" ? custom.hasInvoices : base.hasInvoices,
    hasSalesPos: typeof custom.hasSalesPos === "boolean" ? custom.hasSalesPos : base.hasSalesPos,
    hasInventory: typeof custom.hasInventory === "boolean" ? custom.hasInventory : base.hasInventory,
    hasAiAssistant:
      typeof custom.hasAiAssistant === "boolean" ? custom.hasAiAssistant : base.hasAiAssistant,
    hasIntegrations:
      typeof custom.hasIntegrations === "boolean" ? custom.hasIntegrations : base.hasIntegrations,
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

function preserveLegacyTierId(raw: string, canonical: PlanId): SaasTierId {
  if (raw === "basic" || raw === "growth" || raw === "unlimited" || raw === "custom") {
    return raw;
  }
  return canonical;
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

  if (!sub && !opts.subscriptionTier) {
    return { ...SAAS_FEATURES_UNLIMITED, hasInvoices: invoicesOpen };
  }

  const rawTier = (
    sub?.planId ||
    sub?.plan ||
    sub?.tier ||
    opts.subscriptionTier ||
    "saver"
  )
    .trim()
    .toLowerCase();

  const billingCycle = opts.billingCycle
    ? opts.billingCycle
    : parseBillingCycle(sub?.billingCycle ?? sub?.billing_cycle, "monthly");

  const resolved = resolvePlan(rawTier);
  const tier = preserveLegacyTierId(rawTier, resolved.planId);
  const normalizedStatus = status.toLowerCase();
  const phase =
    status || end ? evaluateSubscriptionState(status || "active", end).phase : "active";
  const isHardStopped = HARD_STOP_STATUSES.has(normalizedStatus) || phase === "expired";
  const trialStatus =
    resolved.isTrial ||
    normalizedStatus === "trial" ||
    (sub?.status || "").trim().toLowerCase() === "trial";

  const addonDomain = !!sub?.customFeatures?.hasCustomDomain;
  const freeAnnualDomain =
    !isHardStopped &&
    billingCycle === "annual" &&
    resolved.plan.capabilities.freeCustomDomainOnAnnual;
  const hasCustomDomain = addonDomain || freeAnnualDomain;

  if (rawTier === "custom") {
    const custom = sub?.customFeatures;
    const baseUltimate = toSaasFeatures("ultimate", "custom", {
      name: "باقة مخصصة",
      billingCycle,
      isTrial: trialStatus,
      hasCustomDomain,
    });
    const merged = custom ? withExplicitFlags(baseUltimate, custom) : baseUltimate;
    return {
      ...merged,
      hasInvoices: invoicesOpen,
      hasCustomDomain,
    };
  }

  const base = toSaasFeatures(resolved.planId, tier, {
    billingCycle,
    isTrial: trialStatus,
    hasCustomDomain,
  });

  const honorExtras =
    !isHardStopped &&
    resolved.planId !== "ultimate" &&
    (resolved.planId === "pro" || trialStatus);
  const withExtras = honorExtras ? withExplicitFlags(base, sub?.customFeatures) : base;
  return { ...withExtras, hasInvoices: invoicesOpen };
}

export function geoGridMonthlyCredits(tier: SaasTierId | string): number {
  const planId = resolvePlan(tier).planId;
  if (planId === "ultimate") return 40;
  if (planId === "ultra") return 20;
  if (planId === "pro") return 8;
  return 2;
}

export function geoGridCreditCost(gridSize: "3x3" | "5x5" | "7x7"): number {
  if (gridSize === "7x7") return 4;
  if (gridSize === "5x5") return 2;
  return 1;
}

export function geoGridAllowedSizes(tier: SaasTierId | string): Array<"3x3" | "5x5" | "7x7"> {
  const planId = resolvePlan(tier).planId;
  if (planId === "ultimate" || planId === "ultra") return ["3x3", "5x5", "7x7"];
  if (planId === "pro") return ["3x3", "5x5"];
  return ["3x3"];
}

export function adGenerateDailyLimit(tier: SaasTierId | string): number {
  const planId = resolvePlan(tier).planId;
  if (planId === "ultimate") return 40;
  if (planId === "ultra") return 25;
  if (planId === "pro") return 12;
  return 3;
}

export const SAAS_FEATURE_MESSAGES = {
  whatsapp: "سجل وتأكيدات واتساب غير متاحة في باقتك الحالية. يتطلب باقة برو أو أعلى.",
  commerce: "المتجر والطلبات الإلكترونية تتطلب باقة برو أو أعلى.",
  salesPos: "المبيعات ونقطة البيع الداخلية (POS) تتطلب باقة ألترا أو أعلى.",
  inventory: "المخزون والمشتريات والتقارير المالية تتطلب باقة ألترا أو أعلى.",
  aiAssistant: "مساعد مبيعات واتساب بالذكاء الاصطناعي يتطلب باقة ألتيميت.",
  invoices: INVOICE_RENEW_MESSAGE,
  customDomain: "الدومين الخاص إضافة سنوية بقيمة 550 ر.س (أو مجاناً مع باقة ألتيميت السنوية).",
  geoGrid: "نفدت أرصدة فحص الرانك لهذا الشهر. رقِّ الباقة أو انتظر بداية الشهر التالي.",
  adGenerate: "بلغت حد توليد الإعلانات لهذا اليوم. رقِّ الباقة أو عُد غداً.",
} as const;
