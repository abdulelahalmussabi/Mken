/**
 * SaaS plan capabilities & feature resolver backed by the single source of truth
 * in `@/lib/mken/plans`. Do not import server modules from here — this file is
 * safe for client components.
 */

import {
  PLANS_BY_ID,
  DEFAULT_BILLING_CYCLE,
  getEffectiveBillingCycle,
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
  /** True when an existing Saver tenant has grandfathered legacy services enabled. */
  legacySaverGrandfathered?: boolean;
}

function toSaasFeatures(
  planId: PlanId,
  tier: SaasTierId,
  opts: {
    name?: string;
    billingCycle?: BillingCycle;
    isTrial?: boolean;
    hasCustomDomain?: boolean;
    legacySaverGrandfathered?: boolean;
  } = {}
): SaasFeatures {
  const def = PLANS_BY_ID[planId];
  const billingCycle = getEffectiveBillingCycle(planId, opts.billingCycle || DEFAULT_BILLING_CYCLE);
  return {
    tier,
    planId,
    name: opts.name || def.nameAr,
    billingCycle,
    isTrial: Boolean(opts.isTrial),
    ...def.capabilities,
    hasCustomDomain: Boolean(opts.hasCustomDomain),
    legacySaverGrandfathered: Boolean(opts.legacySaverGrandfathered),
  };
}

/** Legacy Saver capabilities preserved ONLY for explicitly grandfathered existing Saver tenants. */
const LEGACY_SAVER_GRANDFATHERED_OVERRIDES: Partial<PlanCapabilities> = {
  pageOnly: false,
  hasBooking: true,
  hasQueue: true,
  hasInvoices: true,
  hasIntegrations: true,
};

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

/** Most restrictive feature set (page-only, zero operational services). Used for fail-closed defaults. */
export const SAAS_FEATURES_LOCKED: SaasFeatures = toSaasFeatures("saver", "saver", {
  billingCycle: "annual",
});

const PLATFORM_SLUGS = new Set(["admin", "mken", "default"]);

export interface SaasConfigSlice {
  /** Set by prepared migration only on legacy tenants created before subscription tracking existed. */
  legacyPreSubscriptionGrandfathered?: boolean;
  subscription?: {
    tier?: string;
    plan?: string;
    planId?: string;
    billingCycle?: string;
    billing_cycle?: string;
    status?: string;
    /** Set by prepared migration on existing Saver tenants so their services are not silently stripped. */
    legacySaverGrandfathered?: boolean;
    /** Locked renewal price (SAR, VAT included) for grandfathered Web Page subscribers (e.g. 598). */
    grandfatheredRenewalPriceSar?: number | null;
    /** Canonical plan slug eligible for the grandfathered renewal price (e.g. "saver"). */
    grandfatheredRenewalPlanId?: PlanId | string | null;
    /** Remaining renewals at the grandfathered price (1 = first renewal only, decremented to 0 after use). */
    grandfatheredRenewalRemaining?: number | null;
    /** ISO timestamp recording when the grandfathered first renewal was consumed. */
    grandfatheredRenewalConsumedAt?: string | null;
    /** Audit tag explaining why the grandfathered price was recorded. */
    grandfatheredRenewalReason?: string | null;
    /** ISO end of a trial. Column `subscription_end` wins when the caller passes it. */
    trialEndsAt?: string | null;
    endsAt?: string | null;
    customFeatures?: {
      hasBooking?: boolean;
      hasQueue?: boolean;
      hasOrders?: boolean;
      hasPayments?: boolean;
      hasCrm?: boolean;
      hasSurveys?: boolean;
      hasOffers?: boolean;
      hasStaffPortal?: boolean;
      hasKds?: boolean;
      hasReports?: boolean;
      hasGoogleMapsTools?: boolean;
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
    hasBooking: typeof custom.hasBooking === "boolean" ? custom.hasBooking : base.hasBooking,
    hasQueue: typeof custom.hasQueue === "boolean" ? custom.hasQueue : base.hasQueue,
    hasOrders: typeof custom.hasOrders === "boolean" ? custom.hasOrders : base.hasOrders,
    hasPayments: typeof custom.hasPayments === "boolean" ? custom.hasPayments : base.hasPayments,
    hasCrm: typeof custom.hasCrm === "boolean" ? custom.hasCrm : base.hasCrm,
    hasSurveys: typeof custom.hasSurveys === "boolean" ? custom.hasSurveys : base.hasSurveys,
    hasOffers: typeof custom.hasOffers === "boolean" ? custom.hasOffers : base.hasOffers,
    hasStaffPortal:
      typeof custom.hasStaffPortal === "boolean" ? custom.hasStaffPortal : base.hasStaffPortal,
    hasKds: typeof custom.hasKds === "boolean" ? custom.hasKds : base.hasKds,
    hasReports: typeof custom.hasReports === "boolean" ? custom.hasReports : base.hasReports,
    hasGoogleMapsTools:
      typeof custom.hasGoogleMapsTools === "boolean"
        ? custom.hasGoogleMapsTools
        : base.hasGoogleMapsTools,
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
 * Invoices stay on for plans that include invoicing (Pro/Ultra/Ultimate, custom,
 * and explicitly grandfathered legacy Saver) while the subscription phase is not
 * `expired` and the status is not a hard stop. Page-only Saver does NOT include invoices.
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

/** Client landing: page editor for page-only plan, Today home while invoices are open, billing when expired. */
export function clientAdminHome(
  invoicesOpenOrFeatures: boolean | SaasFeatures
): "/admin/home" | "/admin/billing" | "/admin/interface" {
  if (typeof invoicesOpenOrFeatures === "object" && invoicesOpenOrFeatures !== null) {
    if (invoicesOpenOrFeatures.pageOnly) return "/admin/interface";
    return invoicesOpenOrFeatures.hasInvoices ? "/admin/home" : "/admin/billing";
  }
  return invoicesOpenOrFeatures ? "/admin/home" : "/admin/billing";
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

  // Fail closed when subscription metadata is completely missing, EXCEPT for explicitly
  // grandfathered pre-subscription tenants marked by the prepared migration.
  if (!sub && !opts.subscriptionTier) {
    if (config?.legacyPreSubscriptionGrandfathered === true) {
      return { ...SAAS_FEATURES_UNLIMITED, hasInvoices: invoicesOpen };
    }
    return { ...SAAS_FEATURES_LOCKED };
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

  const resolved = resolvePlan(rawTier);
  const billingCycle = getEffectiveBillingCycle(
    resolved.planId,
    opts.billingCycle
      ? opts.billingCycle
      : parseBillingCycle(sub?.billingCycle ?? sub?.billing_cycle, DEFAULT_BILLING_CYCLE)
  );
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

  const legacySaverGrandfathered =
    resolved.planId === "saver" && sub?.legacySaverGrandfathered === true;

  let base = toSaasFeatures(resolved.planId, tier, {
    billingCycle,
    isTrial: trialStatus,
    hasCustomDomain,
    legacySaverGrandfathered,
  });

  if (legacySaverGrandfathered && !isHardStopped) {
    base = {
      ...base,
      ...LEGACY_SAVER_GRANDFATHERED_OVERRIDES,
      hasInvoices: invoicesOpen,
    };
  }

  // Strictly page-only Saver (non-grandfathered) never unlocks operational services,
  // even if trialStatus is true (Saver trials are page-only too).
  if (resolved.planId === "saver" && !legacySaverGrandfathered) {
    return {
      ...base,
      hasInvoices: false,
      pageOnly: true,
    };
  }

  const honorExtras =
    !isHardStopped &&
    resolved.planId !== "ultimate" &&
    (resolved.planId === "pro" || legacySaverGrandfathered || trialStatus);
  const withExtras = honorExtras ? withExplicitFlags(base, sub?.customFeatures) : base;
  return {
    ...withExtras,
    hasInvoices: withExtras.hasInvoices ? invoicesOpen : false,
  };
}

export function geoGridMonthlyCredits(tier: SaasTierId | string): number {
  const planId = resolvePlan(tier).planId;
  if (planId === "ultimate") return 40;
  if (planId === "ultra") return 20;
  if (planId === "pro") return 8;
  return 0;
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
  return [];
}

export function adGenerateDailyLimit(tier: SaasTierId | string): number {
  const planId = resolvePlan(tier).planId;
  if (planId === "ultimate") return 40;
  if (planId === "ultra") return 25;
  if (planId === "pro") return 12;
  return 0;
}

export const SAAS_FEATURE_MESSAGES = {
  booking:
    "الحجز الإلكتروني والتقويم غير متاحين في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى لتفعيل الحجز. / Online booking & calendar are not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  queue:
    "نظام الطابور والتذاكر غير متاح في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / Queue & e-ticketing are not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  orders:
    "الطلبات الإلكترونية والمتجر غير متاحة في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / Online orders & storefront are not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  payments:
    "تحصيل المدفوعات الإلكترونية غير متاح في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / Online payment collection is not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  crm:
    "إدارة العملاء (CRM) غير متاحة في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / CRM & customer management are not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  surveys:
    "استبيانات رضا العملاء غير متاحة في باقة «صفحة ويب». رقِّ إلى باقة برو أو أعلى. / Customer surveys are not included in the Web Page plan. Upgrade to Pro or higher.",
  offers:
    "العروض والكوبونات غير متاحة في باقة «صفحة ويب». رقِّ إلى باقة برو أو أعلى. / Offers & coupons are not included in the Web Page plan. Upgrade to Pro or higher.",
  staff:
    "بوابة الموظفين غير متاحة في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / Staff portal is not included in the Web Page (Profile page, no additional services) plan. Upgrade to Pro or higher.",
  kds:
    "شاشة المطبخ (KDS) تتطلب باقة ألترا أو أعلى. / Kitchen Display System (KDS) requires Ultra or higher.",
  reports:
    "التقارير المالية والتشغيلية تتطلب باقة ألترا أو أعلى. / Financial & operational reports require Ultra or higher.",
  integrations:
    "الربط البرمجي (API) والاستيراد غير متاحين في باقة «صفحة ويب». رقِّ إلى باقة برو أو أعلى. / API access & integrations require Pro or higher.",
  googleMaps:
    "أدوات إدارة خرائط Google والحملات غير متاحة في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية). رقِّ إلى باقة برو أو أعلى. / Google Maps management tools are not included in the Web Page plan. Upgrade to Pro or higher.",
  whatsapp:
    "سجل وأتمتة واتساب غير متاحة في باقتك الحالية. يتطلب باقة برو أو أعلى. / WhatsApp automation requires Pro or higher.",
  commerce:
    "المتجر والطلبات الإلكترونية تتطلب باقة برو أو أعلى. / Online store & orders require Pro or higher.",
  salesPos:
    "المبيعات ونقطة البيع الداخلية (POS) تتطلب باقة ألترا أو أعلى. / In-store POS & sales require Ultra or higher.",
  inventory:
    "المخزون والمشتريات والتقارير المالية تتطلب باقة ألترا أو أعلى. / Inventory, purchases & reports require Ultra or higher.",
  aiAssistant:
    "مساعد مبيعات واتساب بالذكاء الاصطناعي يتطلب باقة ألتيميت. / AI WhatsApp assistant requires Ultimate.",
  invoices:
    "الفواتير الإلكترونية غير متاحة في باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية) أو أن اشتراكك منتهٍ. رقِّ إلى باقة برو أو أعلى أو جدّد اشتراكك. / Invoicing requires Pro or higher (or an active subscription).",
  customDomain:
    "الدومين الخاص إضافة سنوية بقيمة 550 ر.س (أو مجاناً مع باقة ألتيميت السنوية). / Custom domain is a 550 SAR/year add-on (or free with Ultimate Annual).",
  geoGrid:
    "فحص الترتيب على الخرائط (Geo-Grid) غير متاح في باقة «صفحة ويب» أو نفدت أرصدتك لهذا الشهر. رقِّ الباقة للمتابعة. / Geo-Grid rank tracking requires Pro or higher.",
  adGenerate:
    "توليد وإدارة الإعلانات غير متاح في باقة «صفحة ويب» أو بلغت الحد اليومي. رقِّ الباقة للمتابعة. / Ad generation requires Pro or higher.",
} as const;
