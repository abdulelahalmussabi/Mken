"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { Check, Globe, MinusCircle, Sparkles } from "lucide-react";
import {
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  PLANS_CATALOG,
  getCustomDomainPriceSar,
  getEffectiveBillingCycle,
  getPlanPriceSar,
  type BillingCycle,
  type PlanDefinition,
  type PlanId,
} from "@/lib/mken/plans";
import { useLanguage } from "@/context/LanguageContext";
import { formatCurrency, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/config";

const PLAN_COPY_EN: Record<
  PlanId,
  {
    name: string;
    tagline: string;
    badge?: string;
    features: readonly string[];
    exclusions?: readonly string[];
  }
> = {
  saver: {
    name: "Web Page",
    tagline: "Public merchant profile page on a mken.live subdomain — no operational services.",
    badge: "Profile page, no additional services",
    features: [
      "Public merchant page on a mken.live subdomain",
      "Business name, logo, cover/hero media, and about text",
      "Photo gallery and display-only services/products list with optional display prices",
      "Working hours, location with Google Maps link, and plain contact links (call, WhatsApp link, directions)",
      "Arabic & English page display",
      "Basic page content & media editing from the merchant dashboard",
    ],
    exclusions: [
      "No online booking, calendar, or queue/tickets",
      "No invoicing, POS, orders/store, or payment collection",
      "No WhatsApp automation, confirmations, reminders, or AI assistant",
      "No CRM, surveys, offers/coupons, staff portal, KDS, inventory, reports, API access, or Google Maps management tools",
      "No custom domain (available as a paid add-on or free with Ultimate Annual)",
    ],
  },
  pro: {
    name: "Pro",
    tagline: "For growing businesses with booking, invoicing, WhatsApp automation, online store, and promos.",
    features: [
      "Everything in the Web Page plan",
      "Online booking, unified calendar & digital queue/tickets",
      "Simplified tax invoices with Phase 1 ZATCA QR code",
      "Automated WhatsApp confirmations & reminders",
      "Online orders, e-commerce storefront & payment collection",
      "Staff portal & live display, offers/coupons & customer surveys",
      "Core Google Maps tools + CSV/Excel import & API readiness",
    ],
  },
  ultra: {
    name: "Ultra",
    tagline: "Full POS, inventory, and financial reporting for up to 3 branches.",
    badge: "Most Popular",
    features: [
      "Everything in Pro",
      "In-store sales & Point of Sale (POS)",
      "Purchases, inventory & financial reports",
      "Kitchen Display System (KDS)",
      "Up to 3 branches",
      "Geo-Grid map ranking credits",
      "Ad campaign generation & management",
    ],
  },
  ultimate: {
    name: "Ultimate",
    tagline: "AI assistant, unlimited branches, and a free custom domain on annual billing.",
    badge: "All-Inclusive",
    features: [
      "Everything in Ultra",
      "AI-powered WhatsApp sales assistant",
      "Unlimited branches",
      "Priority technical support",
      "Custom domain included free on annual billing",
    ],
  },
};

function localizedPlanCopy(
  plan: PlanDefinition,
  locale: Locale,
  t: ReturnType<typeof useLanguage>["t"]
) {
  const badge = plan.capabilities.pageOnly
    ? t("public.pricing.saverBadge")
    : plan.id === "ultra"
      ? t("public.pricing.ultraBadge")
      : plan.id === "ultimate"
        ? t("public.pricing.ultimateBadge")
        : locale === "en"
          ? PLAN_COPY_EN[plan.id].badge
          : plan.badgeAr;
  if (locale === "en") {
    const en = PLAN_COPY_EN[plan.id];
    return {
      name: en.name,
      tagline: en.tagline,
      badge,
      features: en.features,
      exclusions: en.exclusions,
    };
  }
  return {
    name: plan.nameAr,
    tagline: plan.taglineAr,
    badge,
    features: plan.featuresAr,
    exclusions: plan.exclusionsAr,
  };
}

export function PlanPrices({ heading = "h2" }: { heading?: "h1" | "h2" }) {
  const { locale, dir, t } = useLanguage();
  const [cycle, setCycle] = useState<BillingCycle>(DEFAULT_BILLING_CYCLE);
  const isAnnual = cycle === "annual";

  const Title = heading;
  const CardTitle = heading === "h1" ? "h2" : "h3";

  const maxSavingsPercent = Math.max(
    ...PLANS_CATALOG.filter((p) => !p.annualOnly).map((p) => p.annualSavingsPercent)
  );

  const formatBranches = (maxBranches: number | null): string => {
    if (maxBranches === null) return t("public.pricing.branchesUnlimited");
    if (maxBranches === 1) return t("public.pricing.branchesOne");
    if (maxBranches === 2) return t("public.pricing.branchesTwo");
    return t("public.pricing.branchesUpTo", { count: formatNumber(maxBranches, locale) });
  };

  return (
    <section id="pricing" dir={dir} className="relative z-10 py-20 bg-[#F8FAFC] border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Header + Billing Cycle Toggle */}
        <div className="text-center space-y-5 max-w-3xl mx-auto">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 px-3.5 py-1.5 rounded-full bg-emerald-100 border border-emerald-200">
            <Sparkles className="w-3.5 h-3.5" aria-hidden />
            {t("public.pricing.badge")}
          </p>
          <Title className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
            {t("public.pricing.heading")}
          </Title>
          <p className="text-slate-700 text-sm leading-relaxed">
            {t("public.pricing.subheading")}
          </p>

          {/* Monthly / Annual Toggle */}
          <div
            className="inline-flex items-center p-1.5 rounded-2xl bg-white border border-slate-200 shadow-sm"
            role="group"
            aria-label={t("public.pricing.cycleLabel")}
          >
            <button
              type="button"
              onClick={() => setCycle("annual")}
              aria-pressed={isAnnual}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center gap-2 ${
                isAnnual
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "text-slate-700 hover:text-[#09090B]"
              }`}
            >
              <span>{t("public.pricing.annual")}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  isAnnual ? "bg-emerald-500/30 text-emerald-50" : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {t("public.pricing.saveUpTo", { percent: formatNumber(maxSavingsPercent, locale) })}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCycle("monthly")}
              aria-pressed={!isAnnual}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all ${
                !isAnnual
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "text-slate-700 hover:text-[#09090B]"
              }`}
            >
              {t("public.pricing.monthly")}
            </button>
          </div>
        </div>

        {/* 4 Unified Plan Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 items-stretch">
          {PLANS_CATALOG.map((plan) => {
            const copy = localizedPlanCopy(plan, locale, t);
            const effectiveCycle = getEffectiveBillingCycle(plan.id, cycle);
            const priceSar = getPlanPriceSar(plan.id, effectiveCycle);
            const fullYearAtMonthly =
              !plan.annualOnly && typeof plan.monthlyPriceSar === "number"
                ? plan.monthlyPriceSar * 12
                : 0;
            const domainPriceOnPlan = getCustomDomainPriceSar(plan.id, effectiveCycle);
            const ctaHref = `/register?plan=${plan.id}&cycle=${effectiveCycle}` as Route;

            return (
              <article
                key={plan.id}
                data-plan-id={plan.id}
                className={`rounded-3xl p-6 flex flex-col justify-between transition-all ${
                  plan.highlighted
                    ? "bg-[#09090B] text-white border-2 border-emerald-500 shadow-xl"
                    : "bg-white text-[#09090B] border border-slate-200 shadow-sm"
                }`}
              >
                <div className="space-y-5">
                  <div className={plan.capabilities.pageOnly ? "space-y-2.5" : "flex items-start justify-between gap-2"}>
                    <div>
                      <CardTitle className="text-xl font-extrabold flex items-center flex-wrap gap-2">
                        <span>{copy.name}</span>
                        {locale === "ar" && (
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                              plan.highlighted ? "bg-white/10 text-zinc-200" : "bg-slate-100 text-slate-600"
                            }`}
                            dir="ltr"
                          >
                            {plan.englishLabel}
                          </span>
                        )}
                      </CardTitle>
                      {copy.badge && plan.capabilities.pageOnly && (
                        <div className="mt-2">
                          <span className="inline-block px-2.5 py-1 rounded-xl text-[11px] font-extrabold leading-snug bg-slate-100 text-slate-800 border border-slate-300">
                            {copy.badge}
                          </span>
                        </div>
                      )}
                      <p
                        className={`text-xs mt-1.5 leading-relaxed ${
                          plan.highlighted ? "text-zinc-300" : "text-slate-600"
                        }`}
                      >
                        {copy.tagline}
                      </p>
                    </div>
                    {copy.badge && !plan.capabilities.pageOnly && (
                      <span
                        className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                          plan.highlighted
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {copy.badge}
                      </span>
                    )}
                  </div>

                  {/* Price block */}
                  <div
                    className={`p-4 rounded-2xl border space-y-1.5 ${
                      plan.highlighted ? "bg-white/5 border-white/10" : "bg-slate-50 border-slate-200/80"
                    }`}
                  >
                    {plan.annualOnly ? (
                      <>
                        <p className="text-xl sm:text-2xl font-black tabular-nums text-emerald-800 leading-snug">
                          {t("public.pricing.saverPrice")}
                        </p>
                        <p className="text-[11px] font-semibold text-slate-600">
                          {t("public.pricing.annualOnlyNote")}
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span
                            className={`text-3xl font-black tabular-nums ${
                              plan.highlighted ? "text-emerald-300" : "text-emerald-800"
                            }`}
                          >
                            {formatCurrency(priceSar, locale)}
                          </span>
                          <span className={`text-xs font-bold ${plan.highlighted ? "text-zinc-200" : "text-slate-700"}`}>
                            / {isAnnual ? t("public.pricing.perYear") : t("public.pricing.perMonth")}
                          </span>
                        </div>

                        {isAnnual ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                                  plan.highlighted
                                    ? "bg-emerald-500/20 text-emerald-200"
                                    : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {t("public.pricing.saveYearly", {
                                  amount: formatCurrency(plan.annualSavingsSar, locale),
                                  percent: formatNumber(plan.annualSavingsPercent, locale),
                                })}
                              </span>
                            </div>
                            {plan.effectiveMonthlyOnAnnualSar !== null && (
                              <p className={`text-[11px] tabular-nums ${plan.highlighted ? "text-zinc-400" : "text-slate-500"}`}>
                                {t("public.pricing.insteadOf")}{" "}
                                <span className="line-through">
                                  {formatCurrency(fullYearAtMonthly, locale)}
                                </span>{" "}
                                {t("public.pricing.effectiveMonthly", {
                                  amount: formatCurrency(plan.effectiveMonthlyOnAnnualSar, locale),
                                })}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className={`text-[11px] tabular-nums ${plan.highlighted ? "text-zinc-400" : "text-slate-500"}`}>
                            {t("public.pricing.orAnnual", {
                              annual: formatCurrency(plan.annualPriceSar, locale),
                              savings: formatCurrency(plan.annualSavingsSar, locale),
                            })}
                          </p>
                        )}
                      </>
                    )}

                    <div className="pt-1 flex flex-wrap gap-1.5">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          plan.highlighted ? "bg-white/10 text-zinc-200" : "bg-white border border-slate-200 text-slate-700"
                        }`}
                      >
                        {formatBranches(plan.capabilities.maxBranches)}
                      </span>
                      {domainPriceOnPlan === 0 && (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-800 border border-amber-300/60">
                          {t("public.pricing.freeDomain")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Features list */}
                  <ul className="space-y-2.5 text-xs leading-relaxed">
                    {copy.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            plan.highlighted ? "text-emerald-400" : "text-emerald-700"
                          }`}
                          aria-hidden
                        />
                        <span className={plan.highlighted ? "text-zinc-100" : "text-slate-700"}>{feat}</span>
                      </li>
                    ))}
                  </ul>

                  {copy.exclusions && copy.exclusions.length > 0 && (
                    <div className="pt-3 border-t border-slate-200/80 space-y-2">
                      <p className="text-[11px] font-extrabold text-slate-600">
                        {t("public.pricing.notIncludedHeading")}
                      </p>
                      <ul className="space-y-1.5 text-xs leading-relaxed">
                        {copy.exclusions.map((excl) => (
                          <li key={excl} className="flex items-start gap-2">
                            <MinusCircle
                              className="w-4 h-4 shrink-0 mt-0.5 text-slate-400"
                              aria-hidden
                            />
                            <span className="text-slate-500">{excl}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="pt-6">
                  <Link
                    href={ctaHref}
                    className={`w-full inline-flex items-center justify-center px-5 py-3 rounded-2xl text-sm font-extrabold transition-all ${
                      plan.highlighted
                        ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg"
                        : "bg-[#09090B] hover:bg-slate-800 text-white"
                    }`}
                  >
                    {t("public.pricing.startPlan", { plan: copy.name })}
                  </Link>
                </div>
              </article>
            );
          })}
        </div>

        {/* Custom Domain Add-on */}
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
              <Globe className="w-6 h-6" aria-hidden />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-extrabold text-[#09090B]">{t("public.pricing.domainAddonName")}</h3>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                  {t("public.pricing.domainAddonBadge")}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                {t("public.pricing.domainAddonDesc")}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-start md:text-end">
            <p className="text-2xl font-black text-emerald-800 tabular-nums">
              {formatCurrency(CUSTOM_DOMAIN_ADDON.annualPriceSar, locale)}{" "}
              <span className="text-xs font-bold text-slate-600">/ {t("public.pricing.perYear")}</span>
            </p>
            <p className="text-[11px] text-slate-500">{t("public.pricing.domainAddonNote")}</p>
          </div>
        </div>

        {/* VAT & Refund Policy Notes */}
        <div className="text-center space-y-1.5">
          <p className="text-xs text-slate-600 font-medium">{t("public.pricing.vatNote")}</p>
          <p className="text-xs text-slate-500">
            <Link
              href={"/refund" as Route}
              className="underline decoration-slate-400 underline-offset-4 hover:text-emerald-800 transition-colors"
            >
              {t("public.pricing.refundNote")}
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
