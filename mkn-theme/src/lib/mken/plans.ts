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

export const VAT_NOTE_AR =
  "جميع الأسعار بالريال السعودي (ر.س) ولا تشمل ضريبة القيمة المضافة عند تطبيقها.";

export const ZATCA_PHASE1_QR_LABEL_AR =
  "رمز QR للفاتورة الضريبية المبسطة (المرحلة الأولى)";

export interface PlanCapabilities {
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
  monthlyPriceSar: number;
  annualPriceSar: number;
  /** Monthly equivalent when billed annually (rounded to nearest riyal). */
  effectiveMonthlyOnAnnualSar: number;
  /** Exact SAR saved per year compared to 12 monthly payments. */
  annualSavingsSar: number;
  /** Rounded percentage saved per year compared to 12 monthly payments. */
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
  monthlyPriceSar: number;
  annualPriceSar: number;
  capabilities: Omit<PlanCapabilities, "hasWhatsApp">;
  featuresAr: readonly string[];
  exclusionsAr?: readonly string[];
}): PlanDefinition {
  const fullYearAtMonthly = input.monthlyPriceSar * 12;
  const annualSavingsSar = Math.max(0, fullYearAtMonthly - input.annualPriceSar);
  const annualSavingsPercent =
    fullYearAtMonthly > 0 ? Math.round((annualSavingsSar / fullYearAtMonthly) * 100) : 0;
  const effectiveMonthlyOnAnnualSar = Math.round(input.annualPriceSar / 12);

  return {
    id: input.id,
    nameAr: input.nameAr,
    englishLabel: input.englishLabel,
    taglineAr: input.taglineAr,
    badgeAr: input.badgeAr,
    highlighted: input.highlighted,
    monthlyPriceSar: input.monthlyPriceSar,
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
    nameAr: "التوفيرية",
    englishLabel: "Saver",
    taglineAr: "انطلاقة رقمية متكاملة للحجز والطابور والفواتير المبسطة.",
    monthlyPriceSar: 89,
    annualPriceSar: 799,
    capabilities: {
      hasSalesPos: false,
      hasInventory: false,
      hasWhatsapp: false,
      hasCommerce: false,
      hasAiAssistant: false,
      hasIntegrations: true,
      maxBranches: 1,
      freeCustomDomainOnAnnual: false,
      hasInvoices: true,
    },
    featuresAr: [
      "موقع إلكتروني لنشاطك على نطاق فرعي mken.live",
      "الحجز الإلكتروني والتقويم الموحد",
      "نظام الطابور والتذاكر الإلكترونية",
      `فواتير ضريبية مبسطة مع ${ZATCA_PHASE1_QR_LABEL_AR}`,
      "استيراد CSV/Excel + جاهزية الربط البرمجي (API) مع أنظمة الكاشير والمحاسبة",
      "فرع واحد",
    ],
    exclusionsAr: [
      "لا تشمل نقطة البيع والمبيعات الداخلية أو المشتريات أو المخزون",
    ],
  }),
  pro: buildPlan({
    id: "pro",
    nameAr: "برو",
    englishLabel: "Pro",
    taglineAr: "للمنشآت النامية مع واتساب، المتجر الإلكتروني، والعروض.",
    monthlyPriceSar: 169,
    annualPriceSar: 1599,
    capabilities: {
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
      "كل مزايا باقة التوفيرية",
      "تأكيدات وتذكيرات واتساب التلقائية",
      "الطلبات الإلكترونية والمتجر الإلكتروني",
      "بوابة الموظفين وشاشة العرض",
      "العروض والكوبونات الترويجية",
      "استبيان رضا العملاء",
      "أدوات خرائط Google الأساسية",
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
 * - unknown / empty -> safely defaults to `saver`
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

export function getPlanPriceSar(planSlug: string | null | undefined, cycle: BillingCycle): number {
  const plan = getPlanById(planSlug);
  return cycle === "annual" ? plan.annualPriceSar : plan.monthlyPriceSar;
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
  if (cycle === "annual" && plan.capabilities.freeCustomDomainOnAnnual) {
    return 0;
  }
  return CUSTOM_DOMAIN_ADDON.annualPriceSar;
}

export interface CheckoutQuote {
  planId: PlanId;
  planNameAr: string;
  billingCycle: BillingCycle;
  months: 1 | 12;
  planPriceSar: number;
  includeCustomDomain: boolean;
  customDomainPriceSar: number;
  freeCustomDomainApplied: boolean;
  totalSar: number;
  annualSavingsSar: number;
}

export function getCheckoutQuote(
  planSlug: string | null | undefined,
  cycle: BillingCycle = DEFAULT_BILLING_CYCLE,
  includeCustomDomain = false
): CheckoutQuote {
  const plan = getPlanById(planSlug);
  const planPriceSar = getPlanPriceSar(plan.id, cycle);
  const freeCustomDomainApplied = cycle === "annual" && plan.capabilities.freeCustomDomainOnAnnual;
  const customDomainPriceSar =
    includeCustomDomain || freeCustomDomainApplied ? getCustomDomainPriceSar(plan.id, cycle) : 0;
  const totalSar = planPriceSar + customDomainPriceSar;

  return {
    planId: plan.id,
    planNameAr: plan.nameAr,
    billingCycle: cycle,
    months: monthsForBillingCycle(cycle),
    planPriceSar,
    includeCustomDomain: includeCustomDomain || freeCustomDomainApplied,
    customDomainPriceSar,
    freeCustomDomainApplied,
    totalSar,
    annualSavingsSar: cycle === "annual" ? plan.annualSavingsSar : 0,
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
 */
export function verifySaasPaymentAmount(params: {
  amountSar: number;
  planSlug?: string | null;
  billingCycle?: unknown;
  months?: number | null;
  includeCustomDomain?: boolean;
}): {
  ok: boolean;
  expectedSar: number;
  planId: PlanId;
  billingCycle: BillingCycle;
  months: 1 | 12;
  includeCustomDomain: boolean;
} {
  const planId = resolvePlanSlug(params.planSlug);
  const cycle =
    params.billingCycle !== undefined && params.billingCycle !== null && params.billingCycle !== ""
      ? parseBillingCycle(params.billingCycle)
      : params.months !== undefined && params.months !== null
        ? billingCycleFromMonths(params.months)
        : DEFAULT_BILLING_CYCLE;

  const quote = getCheckoutQuote(planId, cycle, Boolean(params.includeCustomDomain));
  const ok = Math.abs(params.amountSar - quote.totalSar) <= 0.01;

  return {
    ok,
    expectedSar: quote.totalSar,
    planId: quote.planId,
    billingCycle: quote.billingCycle,
    months: quote.months,
    includeCustomDomain: quote.includeCustomDomain,
  };
}
