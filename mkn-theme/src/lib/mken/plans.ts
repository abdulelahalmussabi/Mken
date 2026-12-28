/**
 * Single source of truth for Mken subscription plans, pricing (SAR),
 * billing cycles (monthly + annual), custom domain add-on, capability flags,
 * and backward-compatible legacy slug resolution.
 *
 * Client-safe: do not import server-only modules here.
 */

export const PLAN_ORDER = ["saver", "pro", "ultra", "ultimate"] as const;
export type PlanId = (typeof PLAN_ORDER)[number];

export const BILLING_CYCLES = ["monthly", "annual"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const DEFAULT_BILLING_CYCLE: BillingCycle = "annual";

export const PLAN_CURRENCY = "SAR" as const;
export const PLAN_CURRENCY_AR = "ر.س" as const;

export const KSA_VAT_RATE = 0.15;

export const SAVER_ANNUAL_PRICE_SAR = 898;
export const SAVER_GRANDFATHERED_ANNUAL_PRICE_SAR = 598;

export function formatSaverPriceDisplay(priceSar: number, locale: "ar" | "en" = "ar"): string {
  return locale === "en"
    ? `SAR ${priceSar} / year, VAT included`
    : `${priceSar} ر.س / سنوياً شامل الضريبة`;
}

export function computeVatInclusiveBreakdown(
  totalSar: number,
  vatRate: number = KSA_VAT_RATE
): { totalSar: number; netSar: number; vatSar: number; vatRate: number } {
  const safeTotal = Number.isFinite(totalSar) && totalSar > 0 ? Math.round(totalSar * 100) / 100 : 0;
  const netSar = Math.round((safeTotal / (1 + vatRate)) * 100) / 100;
  const vatSar = Math.round((safeTotal - netSar) * 100) / 100;
  return { totalSar: safeTotal, netSar, vatSar, vatRate };
}

export const SAVER_PRICE_DISPLAY_AR = formatSaverPriceDisplay(SAVER_ANNUAL_PRICE_SAR, "ar");
export const SAVER_PRICE_DISPLAY_EN = formatSaverPriceDisplay(SAVER_ANNUAL_PRICE_SAR, "en");

export const VAT_NOTE_AR = `باقة «صفحة ويب» بسعر ${SAVER_PRICE_DISPLAY_AR}. أسعار الباقات الأخرى (برو، ألترا، ألتيميت) وإضافة الدومين الخاص بالريال السعودي (ر.س) ولا تشمل ضريبة القيمة المضافة عند تطبيقها.`;

export const ZATCA_PHASE1_QR_LABEL_AR =
  "رمز QR للفاتورة الضريبية المبسطة (المرحلة الأولى)";

export interface PlanCapabilities {
  /** Public merchant page on *.mken.live (business info, gallery, display-only services/prices, hours, Maps link, plain contact links). */
  hasPublicPage: boolean;
  /** Basic page content & media editing from merchant dashboard. */
  hasBasicPageEditor: boolean;
  /** True when the plan is strictly a public profile page with no operational services. */
  pageOnly: boolean;
  /** Online booking & unified calendar. */
  hasBooking: boolean;
  /** Digital queue & e-ticketing system. */
  hasQueue: boolean;
  /** Online orders & delivery workflows. */
  hasOrders: boolean;
  /** Online payment collection & payment gateway config. */
  hasPayments: boolean;
  /** Customer directory / CRM & contact sync. */
  hasCrm: boolean;
  /** Customer satisfaction surveys & review funnel. */
  hasSurveys: boolean;
  /** Promotional offers & discount coupons. */
  hasOffers: boolean;
  /** Staff portal & staff accounts. */
  hasStaffPortal: boolean;
  /** Kitchen Display System (KDS). */
  hasKds: boolean;
  /** Financial & operational reports. */
  hasReports: boolean;
  /** Google Maps / GBP management, Geo-Grid & Ads tools. */
  hasGoogleMapsTools: boolean;
  hasSalesPos: boolean;
  hasInventory: boolean;
  hasWhatsapp: boolean;
  /** Alias preserved for existing callers using camelCase `hasWhatsApp`. */
  hasWhatsApp: boolean;
  hasCommerce: boolean;
  hasAiAssistant: boolean;
  hasIntegrations: boolean;
  /** `null` means unlimited branches. */
  maxBranches: number | null;
  freeCustomDomainOnAnnual: boolean;
  hasInvoices: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  nameAr: string;
  englishLabel: string;
  taglineAr: string;
  badgeAr?: string;
  highlighted?: boolean;
  /** True when the plan is billed annually only (no monthly billing option). */
  annualOnly: boolean;
  /** True when the displayed price already includes VAT. */
  vatIncluded: boolean;
  /** Null for annual-only plans (e.g. Saver). */
  monthlyPriceSar: number | null;
  annualPriceSar: number;
  /** Monthly equivalent when billed annually (null for annual-only plans). */
  effectiveMonthlyOnAnnualSar: number | null;
  /** Exact SAR saved per year compared to 12 monthly payments (0 for annual-only plans). */
  annualSavingsSar: number;
  /** Rounded percentage saved per year compared to 12 monthly payments (0 for annual-only plans). */
  annualSavingsPercent: number;
  capabilities: PlanCapabilities;
  featuresAr: readonly string[];
  exclusionsAr?: readonly string[];
}

export interface CustomDomainAddonDef {
  id: "custom_domain";
  nameAr: string;
  descriptionAr: string;
  annualPriceSar: number;
  billingCycle: "annual";
  freeOnPlanIds: readonly PlanId[];
}

export const CUSTOM_DOMAIN_ADDON: CustomDomainAddonDef = {
  id: "custom_domain",
  nameAr: "الدومين الخاص (نطاقك المستقل)",
  descriptionAr:
    "اربط نطاقك التجاري الخاص (مثل yourbrand.com) مع شهادة SSL تلقائية. يُفوتر سنوياً ويشمل مجاناً مع باقة ألتيميت السنوية.",
  annualPriceSar: 550,
  billingCycle: "annual",
  freeOnPlanIds: ["ultimate"],
};

function buildPlan(input: {
  id: PlanId;
  nameAr: string;
  englishLabel: string;
  taglineAr: string;
  badgeAr?: string;
  highlighted?: boolean;
  annualOnly?: boolean;
  vatIncluded?: boolean;
  monthlyPriceSar: number | null;
  annualPriceSar: number;
  capabilities: Omit<PlanCapabilities, "hasWhatsApp">;
  featuresAr: readonly string[];
  exclusionsAr?: readonly string[];
}): PlanDefinition {
  const annualOnly = Boolean(input.annualOnly) || input.monthlyPriceSar === null;
  const fullYearAtMonthly =
    !annualOnly && typeof input.monthlyPriceSar === "number" ? input.monthlyPriceSar * 12 : 0;
  const annualSavingsSar =
    !annualOnly && fullYearAtMonthly > 0 ? Math.max(0, fullYearAtMonthly - input.annualPriceSar) : 0;
  const annualSavingsPercent =
    !annualOnly && fullYearAtMonthly > 0
      ? Math.round((annualSavingsSar / fullYearAtMonthly) * 100)
      : 0;
  const effectiveMonthlyOnAnnualSar = annualOnly ? null : Math.round(input.annualPriceSar / 12);

  return {
    id: input.id,
    nameAr: input.nameAr,
    englishLabel: input.englishLabel,
    taglineAr: input.taglineAr,
    badgeAr: input.badgeAr,
    highlighted: input.highlighted,
    annualOnly,
    vatIncluded: Boolean(input.vatIncluded),
    monthlyPriceSar: annualOnly ? null : input.monthlyPriceSar,
    annualPriceSar: input.annualPriceSar,
    effectiveMonthlyOnAnnualSar,
    annualSavingsSar,
    annualSavingsPercent,
    capabilities: {
      ...input.capabilities,
      hasWhatsApp: input.capabilities.hasWhatsapp,
    },
    featuresAr: input.featuresAr,
    exclusionsAr: input.exclusionsAr,
  };
}

export const PLANS_BY_ID: Record<PlanId, PlanDefinition> = {
  saver: buildPlan({
    id: "saver",
    nameAr: "صفحة ويب",
    englishLabel: "Web Page",
    taglineAr: "صفحة تعريفية عامة لنشاطك على نطاق فرعي mken.live — بدون خدمات تشغيلية.",
    badgeAr: "صفحة تعريفية دون أي خدمات إضافية",
    annualOnly: true,
    vatIncluded: true,
    monthlyPriceSar: null,
    annualPriceSar: SAVER_ANNUAL_PRICE_SAR,
    capabilities: {
      hasPublicPage: true,
      hasBasicPageEditor: true,
      pageOnly: true,
      hasBooking: false,
      hasQueue: false,
      hasOrders: false,
      hasPayments: false,
      hasCrm: false,
      hasSurveys: false,
      hasOffers: false,
      hasStaffPortal: false,
      hasKds: false,
      hasReports: false,
      hasGoogleMapsTools: false,
      hasSalesPos: false,
      hasInventory: false,
      hasWhatsapp: false,
      hasCommerce: false,
      hasAiAssistant: false,
      hasIntegrations: false,
      maxBranches: 1,
      freeCustomDomainOnAnnual: false,
      hasInvoices: false,
    },
    featuresAr: [
      "صفحة تعريفية عامة لنشاطك على نطاق فرعي mken.live",
      "اسم النشاط، الشعار، صورة أو فيديو الغلاف، ونبذة تعريفية",
      "معرض صور وقائمة خدمات أو منتجات للعرض فقط مع أسعار اختيارية",
      "ساعات العمل، الموقع مع رابط خرائط Google، وأزرار تواصل (اتصال، رابط واتساب، اتجاهات) كروابط مباشرة فقط",
      "عرض الصفحة باللغتين العربية والإنجليزية",
      "تعديل أساسي لمحتوى ووسائط الصفحة من لوحة التاجر",
    ],
    exclusionsAr: [
      "لا تشمل الحجز الإلكتروني أو التقويم أو نظام الطابور والتذاكر",
      "لا تشمل الفواتير أو نقطة البيع (POS) أو الطلبات والمتجر أو تحصيل المدفوعات",
      "لا تشمل أتمتة واتساب أو التذكيرات أو المساعد الذكي (AI)",
      "لا تشمل CRM أو الاستبيانات أو العروض والكوبونات أو بوابة الموظفين أو KDS أو المخزون أو التقارير أو API أو أدوات إدارة خرائط Google",
      "لا تشمل الدومين الخاص (متاح كإضافة سنوية مستقلة أو مجاناً مع ألتيميت السنوية)",
    ],
  }),
  pro: buildPlan({
    id: "pro",
    nameAr: "برو",
    englishLabel: "Pro",
    taglineAr: "للمنشآت النامية مع الحجز والفواتير وواتساب والمتجر الإلكتروني والعروض.",
    monthlyPriceSar: 169,
    annualPriceSar: 1599,
    capabilities: {
      hasPublicPage: true,
      hasBasicPageEditor: true,
      pageOnly: false,
      hasBooking: true,
      hasQueue: true,
      hasOrders: true,
      hasPayments: true,
      hasCrm: true,
      hasSurveys: true,
      hasOffers: true,
      hasStaffPortal: true,
      hasKds: false,
      hasReports: false,
      hasGoogleMapsTools: true,
      hasSalesPos: false,
      hasInventory: false,
      hasWhatsapp: true,
      hasCommerce: true,
      hasAiAssistant: false,
      hasIntegrations: true,
      maxBranches: 1,
      freeCustomDomainOnAnnual: false,
      hasInvoices: true,
    },
    featuresAr: [
      "كل مزايا باقة «صفحة ويب»",
      "الحجز الإلكتروني والتقويم الموحد ونظام الطابور والتذاكر",
      `فواتير ضريبية مبسطة مع ${ZATCA_PHASE1_QR_LABEL_AR}`,
      "تأكيدات وتذكيرات واتساب التلقائية",
      "الطلبات الإلكترونية والمتجر الإلكتروني وتحصيل المدفوعات",
      "بوابة الموظفين وشاشة العرض، العروض والكوبونات، واستبيان رضا العملاء",
      "أدوات خرائط Google الأساسية + استيراد CSV/Excel وجاهزية الربط البرمجي (API)",
    ],
  }),
  ultra: buildPlan({
    id: "ultra",
    nameAr: "ألترا",
    englishLabel: "Ultra",
    taglineAr: "تشغيل متكامل لنقطة البيع والمخزون والتقارير حتى 3 فروع.",
    badgeAr: "الأكثر اختياراً",
    highlighted: true,
    monthlyPriceSar: 219,
    annualPriceSar: 1999,
    capabilities: {
      hasPublicPage: true,
      hasBasicPageEditor: true,
      pageOnly: false,
      hasBooking: true,
      hasQueue: true,
      hasOrders: true,
      hasPayments: true,
      hasCrm: true,
      hasSurveys: true,
      hasOffers: true,
      hasStaffPortal: true,
      hasKds: true,
      hasReports: true,
      hasGoogleMapsTools: true,
      hasSalesPos: true,
      hasInventory: true,
      hasWhatsapp: true,
      hasCommerce: true,
      hasAiAssistant: false,
      hasIntegrations: true,
      maxBranches: 3,
      freeCustomDomainOnAnnual: false,
      hasInvoices: true,
    },
    featuresAr: [
      "كل مزايا باقة برو",
      "المبيعات ونقطة البيع الداخلية (POS)",
      "المشتريات والمخزون والتقارير المالية",
      "شاشة المطبخ (KDS)",
      "حتى 3 فروع",
      "أرصدة تتبّع الترتيب على الخرائط (Geo-Grid)",
      "إدارة وتوليد الحملات الإعلانية",
    ],
  }),
  ultimate: buildPlan({
    id: "ultimate",
    nameAr: "ألتيميت",
    englishLabel: "Ultimate",
    taglineAr: "قدرات الذكاء الاصطناعي وفروع غير محدودة ودومين خاص مجاني سنوياً.",
    badgeAr: "شامل",
    monthlyPriceSar: 259,
    annualPriceSar: 2399,
    capabilities: {
      hasPublicPage: true,
      hasBasicPageEditor: true,
      pageOnly: false,
      hasBooking: true,
      hasQueue: true,
      hasOrders: true,
      hasPayments: true,
      hasCrm: true,
      hasSurveys: true,
      hasOffers: true,
      hasStaffPortal: true,
      hasKds: true,
      hasReports: true,
      hasGoogleMapsTools: true,
      hasSalesPos: true,
      hasInventory: true,
      hasWhatsapp: true,
      hasCommerce: true,
      hasAiAssistant: true,
      hasIntegrations: true,
      maxBranches: null,
      freeCustomDomainOnAnnual: true,
      hasInvoices: true,
    },
    featuresAr: [
      "كل مزايا باقة ألترا",
      "مساعد مبيعات واتساب بالذكاء الاصطناعي (AI)",
      "فروع غير محدودة",
      "دعم فني بأولوية قصوى",
      "دومين خاص مشمول مجاناً في الاشتراك السنوي (قيمة 550 ر.س/سنوياً)",
    ],
  }),
};

export const PLANS_CATALOG: readonly PlanDefinition[] = PLAN_ORDER.map((id) => PLANS_BY_ID[id]);

/**
 * Legacy plan slugs mapped to canonical PlanId so existing tenant rows
 * keep working without any database schema migration.
 */
export const LEGACY_PLAN_SLUG_MAP: Readonly<Record<string, PlanId>> = {
  // Saver aliases
  saver: "saver",
  lite: "saver",
  basic: "saver",
  starter: "saver",
  // Pro aliases
  pro: "pro",
  growth: "pro",
  // Ultra aliases
  ultra: "ultra",
  business: "ultra",
  // Ultimate aliases
  ultimate: "ultimate",
  custom: "ultimate",
  unlimited: "ultimate",
  enterprise: "ultimate",
};

export const TRIAL_PLAN_SLUGS: ReadonlySet<string> = new Set(["trial", "free"]);

/** Trial/free accounts keep existing trial behavior (pro/growth feature level during trial). */
export const TRIAL_DEFAULT_PLAN_ID: PlanId = "pro";

function normalizeSlug(raw: string | null | undefined): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isPlanId(raw: unknown): raw is PlanId {
  return typeof raw === "string" && (PLAN_ORDER as readonly string[]).includes(raw);
}

export function isTrialPlanSlug(raw: string | null | undefined): boolean {
  return TRIAL_PLAN_SLUGS.has(normalizeSlug(raw));
}

export function parseBillingCycle(raw: unknown, fallback: BillingCycle = DEFAULT_BILLING_CYCLE): BillingCycle {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase();
    if (clean === "monthly" || clean === "month" || clean === "1" || clean === "1m") return "monthly";
    if (clean === "annual" || clean === "yearly" || clean === "year" || clean === "12" || clean === "12m") {
      return "annual";
    }
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw >= 12 ? "annual" : "monthly";
  }
  return fallback;
}

export function monthsForBillingCycle(cycle: BillingCycle): 1 | 12 {
  return cycle === "annual" ? 12 : 1;
}

export function billingCycleFromMonths(months: number): BillingCycle {
  return months >= 12 ? "annual" : "monthly";
}

export interface ResolvedPlan {
  planId: PlanId;
  plan: PlanDefinition;
  isTrial: boolean;
  legacyMapped: boolean;
  originalSlug: string;
}

/**
 * Resolve any canonical or legacy plan slug into a canonical PlanDefinition.
 * - `lite` / `basic` / `starter` -> `saver`
 * - `growth` -> `pro`
 * - `business` -> `ultra`
 * - `custom` / `unlimited` / `enterprise` -> `ultimate`
 * - `trial` / `free` -> keeps existing trial behavior (`pro` capability level, `isTrial: true`)
 * - unknown / empty -> safely defaults to `saver` (most restrictive)
 */
export function resolvePlan(raw: string | null | undefined): ResolvedPlan {
  const originalSlug = normalizeSlug(raw);
  if (TRIAL_PLAN_SLUGS.has(originalSlug)) {
    return {
      planId: TRIAL_DEFAULT_PLAN_ID,
      plan: PLANS_BY_ID[TRIAL_DEFAULT_PLAN_ID],
      isTrial: true,
      legacyMapped: false,
      originalSlug,
    };
  }
  const mapped = LEGACY_PLAN_SLUG_MAP[originalSlug];
  if (mapped) {
    return {
      planId: mapped,
      plan: PLANS_BY_ID[mapped],
      isTrial: false,
      legacyMapped: originalSlug !== mapped,
      originalSlug,
    };
  }
  return {
    planId: "saver",
    plan: PLANS_BY_ID.saver,
    isTrial: false,
    legacyMapped: false,
    originalSlug,
  };
}

export function resolvePlanSlug(raw: string | null | undefined): PlanId {
  return resolvePlan(raw).planId;
}

export function getPlanById(raw: string | null | undefined): PlanDefinition {
  return resolvePlan(raw).plan;
}

/** Returns the effective billing cycle for a plan (forces `"annual"` for annual-only plans like Saver). */
export function getEffectiveBillingCycle(
  planSlug: string | null | undefined,
  requestedCycle: BillingCycle = DEFAULT_BILLING_CYCLE
): BillingCycle {
  const plan = getPlanById(planSlug);
  return plan.annualOnly ? "annual" : requestedCycle;
}

export function getPlanPriceSar(planSlug: string | null | undefined, cycle: BillingCycle): number {
  const plan = getPlanById(planSlug);
  if (plan.annualOnly || cycle === "annual" || plan.monthlyPriceSar === null) {
    return plan.annualPriceSar;
  }
  return plan.monthlyPriceSar;
}

export function getAnnualSavingsSar(planSlug: string | null | undefined): number {
  return getPlanById(planSlug).annualSavingsSar;
}

export function getAnnualSavingsPercent(planSlug: string | null | undefined): number {
  return getPlanById(planSlug).annualSavingsPercent;
}

export function getCustomDomainPriceSar(
  planSlug: string | null | undefined,
  cycle: BillingCycle
): number {
  const plan = getPlanById(planSlug);
  const effectiveCycle = plan.annualOnly ? "annual" : cycle;
  if (effectiveCycle === "annual" && plan.capabilities.freeCustomDomainOnAnnual) {
    return 0;
  }
  return CUSTOM_DOMAIN_ADDON.annualPriceSar;
}

export interface GrandfatheredRenewalLock {
  planId: PlanId;
  priceSar: number;
  remainingRenewals: number;
  reason?: string | null;
}

/**
 * Extract an active grandfathered renewal price lock from a tenant's
 * `config_data.subscription` (or `saved_config_data.subscription`) object.
 * Returns null when no lock exists, when `remainingRenewals <= 0`, or when invalid.
 */
export function extractGrandfatheredRenewal(
  subscription: Record<string, unknown> | null | undefined
): GrandfatheredRenewalLock | null {
  if (!subscription || typeof subscription !== "object") return null;
  const rawPrice = Number(subscription.grandfatheredRenewalPriceSar);
  const rawRemaining = Number(subscription.grandfatheredRenewalRemaining);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  if (!Number.isFinite(rawRemaining) || rawRemaining <= 0) return null;
  const rawPlan =
    typeof subscription.grandfatheredRenewalPlanId === "string" && subscription.grandfatheredRenewalPlanId.trim()
      ? subscription.grandfatheredRenewalPlanId.trim()
      : "saver";
  const planId = resolvePlanSlug(rawPlan);
  const reason =
    typeof subscription.grandfatheredRenewalReason === "string" && subscription.grandfatheredRenewalReason.trim()
      ? subscription.grandfatheredRenewalReason.trim()
      : null;
  return {
    planId,
    priceSar: Math.round(rawPrice * 100) / 100,
    remainingRenewals: Math.floor(rawRemaining),
    reason,
  };
}

export interface CheckoutQuote {
  planId: PlanId;
  planNameAr: string;
  billingCycle: BillingCycle;
  months: 1 | 12;
  planPriceSar: number;
  standardPlanPriceSar: number;
  grandfatheredPriceApplied: boolean;
  vatIncluded: boolean;
  annualOnly: boolean;
  includeCustomDomain: boolean;
  customDomainPriceSar: number;
  freeCustomDomainApplied: boolean;
  totalSar: number;
  annualSavingsSar: number;
}

export function getCheckoutQuote(
  planSlug: string | null | undefined,
  cycle: BillingCycle = DEFAULT_BILLING_CYCLE,
  includeCustomDomain = false,
  options?: { grandfatheredPriceSar?: number | null }
): CheckoutQuote {
  const plan = getPlanById(planSlug);
  const effectiveCycle = getEffectiveBillingCycle(plan.id, cycle);
  const standardPlanPriceSar = getPlanPriceSar(plan.id, effectiveCycle);
  const hasLockedPrice =
    typeof options?.grandfatheredPriceSar === "number" &&
    Number.isFinite(options.grandfatheredPriceSar) &&
    options.grandfatheredPriceSar > 0;
  const planPriceSar = hasLockedPrice
    ? Math.round(options!.grandfatheredPriceSar! * 100) / 100
    : standardPlanPriceSar;
  const grandfatheredPriceApplied =
    hasLockedPrice && Math.abs(planPriceSar - standardPlanPriceSar) > 0.001;
  const freeCustomDomainApplied =
    effectiveCycle === "annual" && plan.capabilities.freeCustomDomainOnAnnual;
  const customDomainPriceSar =
    includeCustomDomain || freeCustomDomainApplied ? getCustomDomainPriceSar(plan.id, effectiveCycle) : 0;
  const totalSar = planPriceSar + customDomainPriceSar;

  return {
    planId: plan.id,
    planNameAr: plan.nameAr,
    billingCycle: effectiveCycle,
    months: monthsForBillingCycle(effectiveCycle),
    planPriceSar,
    standardPlanPriceSar,
    grandfatheredPriceApplied,
    vatIncluded: plan.vatIncluded,
    annualOnly: plan.annualOnly,
    includeCustomDomain: includeCustomDomain || freeCustomDomainApplied,
    customDomainPriceSar,
    freeCustomDomainApplied,
    totalSar,
    annualSavingsSar: effectiveCycle === "annual" ? plan.annualSavingsSar : 0,
  };
}

export function getPlanCapabilities(planSlug: string | null | undefined): PlanCapabilities {
  return { ...getPlanById(planSlug).capabilities };
}

export function formatBranchesLabelAr(maxBranches: number | null): string {
  if (maxBranches === null) return "فروع غير محدودة";
  if (maxBranches === 1) return "فرع واحد";
  if (maxBranches === 2) return "فرعان";
  return `حتى ${maxBranches} فروع`;
}

/**
 * Verify a SaaS subscription payment amount against the unified catalog.
 * Annual-only plans (Saver) reject monthly billing requests.
 * Supports an optional locked `grandfatheredPriceSar` for existing subscribers' first renewal.
 */
export function verifySaasPaymentAmount(params: {
  amountSar: number;
  planSlug?: string | null;
  billingCycle?: unknown;
  months?: number | null;
  includeCustomDomain?: boolean;
  grandfatheredPriceSar?: number | null;
}): {
  ok: boolean;
  expectedSar: number;
  planId: PlanId;
  billingCycle: BillingCycle;
  months: 1 | 12;
  includeCustomDomain: boolean;
  grandfatheredPriceApplied: boolean;
} {
  const planId = resolvePlanSlug(params.planSlug);
  const plan = PLANS_BY_ID[planId];
  const requestedCycle =
    params.billingCycle !== undefined && params.billingCycle !== null && params.billingCycle !== ""
      ? parseBillingCycle(params.billingCycle)
      : params.months !== undefined && params.months !== null
        ? billingCycleFromMonths(params.months)
        : DEFAULT_BILLING_CYCLE;

  const quote = getCheckoutQuote(planId, requestedCycle, Boolean(params.includeCustomDomain), {
    grandfatheredPriceSar: params.grandfatheredPriceSar,
  });

  // Reject monthly payment attempts for annual-only plans (e.g. Saver).
  if (plan.annualOnly && requestedCycle === "monthly") {
    return {
      ok: false,
      expectedSar: quote.totalSar,
      planId: quote.planId,
      billingCycle: quote.billingCycle,
      months: quote.months,
      includeCustomDomain: quote.includeCustomDomain,
      grandfatheredPriceApplied: false,
    };
  }

  const ok = Math.abs(params.amountSar - quote.totalSar) <= 0.01;

  return {
    ok,
    expectedSar: quote.totalSar,
    planId: quote.planId,
    billingCycle: quote.billingCycle,
    months: quote.months,
    includeCustomDomain: quote.includeCustomDomain,
    grandfatheredPriceApplied: ok && quote.grandfatheredPriceApplied,
  };
}
