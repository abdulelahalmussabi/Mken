/**
 * Public SaaS subscription pricing re-exported from the single source of truth
 * (`@/lib/mken/plans`). Legacy on-prem desktop license rows stay isolated for
 * `/license` only and are not shown on `/pricing` or the home page.
 */

import {
  PLANS_BY_ID,
  PLANS_CATALOG,
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  VAT_NOTE_AR,
  type BillingCycle,
  type PlanId,
} from "@/lib/mken/plans";

export {
  PLANS_BY_ID,
  PLANS_CATALOG,
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  VAT_NOTE_AR,
};
export type { BillingCycle, PlanId };

/**
 * Default billing intervals derived from the canonical Saver plan so legacy
 * callers expecting `{ months, label, priceSar }` stay aligned with plans.ts.
 */
export const SAAS_BILLING_PLANS = [
  {
    months: 1 as const,
    billingCycle: "monthly" as const,
    label: "شهري (شهر واحد)",
    priceSar: PLANS_BY_ID.saver.monthlyPriceSar,
  },
  {
    months: 12 as const,
    billingCycle: "annual" as const,
    label: "سنوي (12 شهراً)",
    priceSar: PLANS_BY_ID.saver.annualPriceSar,
  },
] as const;

export type SaaSPlanMonths = (typeof SAAS_BILLING_PLANS)[number]["months"];

export type LicensePriceRow = {
  annual: number;
  perpetual: number;
  maxDevices: number;
  label: string;
};

/** On-prem desktop license rows (used exclusively by /license and /api/license). */
export const LICENSE_PLAN_PRICES: Record<"Lite" | "Pro" | "Business", LicensePriceRow> = {
  Lite: { annual: 399, perpetual: 750, maxDevices: 1, label: "Lite" },
  Pro: { annual: 899, perpetual: 2200, maxDevices: 3, label: "Pro" },
  Business: { annual: 1800, perpetual: 5000, maxDevices: 25, label: "Business" },
};
