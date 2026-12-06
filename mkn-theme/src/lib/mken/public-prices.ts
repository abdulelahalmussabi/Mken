/**
 * Public prices already charged by the license portal and SaaS billing.
 * Display only. Do not add plans here that are not used by checkout.
 */

export const SAAS_BILLING_PLANS = [
  { months: 1 as const, label: "شهري (شهر واحد)", priceSar: 99 },
  { months: 3 as const, label: "ربع سنوي (3 أشهر)", priceSar: 249 },
  { months: 6 as const, label: "نصف سنوي (6 أشهر)", priceSar: 449 },
  { months: 12 as const, label: "سنوي (12 شهراً)", priceSar: 799 },
] as const;

export type SaaSPlanMonths = (typeof SAAS_BILLING_PLANS)[number]["months"];

export type LicensePriceRow = {
  annual: number;
  perpetual: number;
  maxDevices: number;
  label: string;
};

export const LICENSE_PLAN_PRICES: Record<"Lite" | "Pro" | "Business", LicensePriceRow> = {
  Lite: { annual: 399, perpetual: 750, maxDevices: 1, label: "Lite" },
  Pro: { annual: 899, perpetual: 2200, maxDevices: 3, label: "Pro" },
  Business: { annual: 1800, perpetual: 5000, maxDevices: 25, label: "Business" },
};
