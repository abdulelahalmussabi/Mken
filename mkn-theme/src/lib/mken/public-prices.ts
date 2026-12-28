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
  SAVER_ANNUAL_PRICE_SAR,
  SAVER_GRANDFATHERED_ANNUAL_PRICE_SAR,
  SAVER_PRICE_DISPLAY_AR,
  SAVER_PRICE_DISPLAY_EN,
  formatSaverPriceDisplay,
  type BillingCycle,
  type PlanId,
} from "@/lib/mken/plans";

export {
  PLANS_BY_ID,
  PLANS_CATALOG,
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  VAT_NOTE_AR,
  SAVER_ANNUAL_PRICE_SAR,
  SAVER_GRANDFATHERED_ANNUAL_PRICE_SAR,
  SAVER_PRICE_DISPLAY_AR,
  SAVER_PRICE_DISPLAY_EN,
  formatSaverPriceDisplay,
};
export type { BillingCycle, PlanId };

/**
 * Default billing intervals for legacy callers expecting `{ months, label, priceSar }`.
 * Saver is annual-only (898 SAR/year, VAT included for new subscribers).
 */
export const SAAS_BILLING_PLANS = [
  {
    months: 12 as const,
    billingCycle: "annual" as const,
    label: "سنوي (12 شهراً — شامل الضريبة)",
    priceSar: PLANS_BY_ID.saver.annualPriceSar,
  },
] as const;

export type SaaSPlanMonths = 1 | 12;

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
