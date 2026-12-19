"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { Check, Globe, MinusCircle, Sparkles } from "lucide-react";
import {
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  PLAN_CURRENCY_AR,
  PLANS_CATALOG,
  VAT_NOTE_AR,
  formatBranchesLabelAr,
  getCustomDomainPriceSar,
  getPlanPriceSar,
  type BillingCycle,
} from "@/lib/mken/plans";

function formatSar(amount: number): string {
  return amount.toLocaleString("en-US");
}

export function PlanPrices({ heading = "h2" }: { heading?: "h1" | "h2" }) {
  const [cycle, setCycle] = useState<BillingCycle>(DEFAULT_BILLING_CYCLE);
  const isAnnual = cycle === "annual";

  const Title = heading;
  const CardTitle = heading === "h1" ? "h2" : "h3";

  const maxSavingsPercent = Math.max(...PLANS_CATALOG.map((p) => p.annualSavingsPercent));

  return (
    <section id="pricing" dir="rtl" className="relative z-10 py-20 bg-[#F8FAFC] border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Header + Billing Cycle Toggle */}
        <div className="text-center space-y-5 max-w-3xl mx-auto">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 px-3.5 py-1.5 rounded-full bg-emerald-100 border border-emerald-200">
            <Sparkles className="w-3.5 h-3.5" aria-hidden />
            باقات منصة مكّن
          </p>
          <Title className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
            باقات مرنة تناسب حجم نشاطك التجاري
          </Title>
          <p className="text-slate-700 text-sm leading-relaxed">
            اختر الباقة المناسبة لنشاطك مع إمكانية الترقية في أي وقت. الدفع السنوي يمنحك توفيراً فورياً مقارنة بالاشتراك الشهري.
          </p>

          {/* Monthly / Annual Toggle */}
          <div className="inline-flex items-center p-1.5 rounded-2xl bg-white border border-slate-200 shadow-sm" role="group" aria-label="دورة الفوترة">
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
              <span>سنوي</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  isAnnual ? "bg-emerald-500/30 text-emerald-50" : "bg-emerald-100 text-emerald-800"
                }`}
              >
                وفّر حتى {maxSavingsPercent}%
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
              شهري
            </button>
          </div>
        </div>

        {/* 4 Unified Plan Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 items-stretch">
          {PLANS_CATALOG.map((plan) => {
            const priceSar = getPlanPriceSar(plan.id, cycle);
            const fullYearAtMonthly = plan.monthlyPriceSar * 12;
            const domainPriceOnPlan = getCustomDomainPriceSar(plan.id, cycle);
            const ctaHref = `/register?plan=${plan.id}&cycle=${cycle}` as Route;

            return (
              <article
                key={plan.id}
                className={`rounded-3xl p-6 flex flex-col justify-between transition-all ${
                  plan.highlighted
                    ? "bg-[#09090B] text-white border-2 border-emerald-500 shadow-xl"
                    : "bg-white text-[#09090B] border border-slate-200 shadow-sm"
                }`}
              >
                <div className="space-y-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-xl font-extrabold flex items-center gap-2">
                        <span>{plan.nameAr}</span>
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                            plan.highlighted ? "bg-white/10 text-zinc-200" : "bg-slate-100 text-slate-600"
                          }`}
                          dir="ltr"
                        >
                          {plan.englishLabel}
                        </span>
                      </CardTitle>
                      <p
                        className={`text-xs mt-1.5 leading-relaxed ${
                          plan.highlighted ? "text-zinc-300" : "text-slate-600"
                        }`}
                      >
                        {plan.taglineAr}
                      </p>
                    </div>
                    {plan.badgeAr && (
                      <span
                        className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                          plan.highlighted
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {plan.badgeAr}
                      </span>
                    )}
                  </div>

                  {/* Price block */}
                  <div
                    className={`p-4 rounded-2xl border space-y-1.5 ${
                      plan.highlighted ? "bg-white/5 border-white/10" : "bg-slate-50 border-slate-200/80"
                    }`}
                  >
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span
                        className={`text-3xl font-black tabular-nums ${
                          plan.highlighted ? "text-emerald-300" : "text-emerald-800"
                        }`}
                      >
                        {formatSar(priceSar)}
                      </span>
                      <span className={`text-xs font-bold ${plan.highlighted ? "text-zinc-200" : "text-slate-700"}`}>
                        {PLAN_CURRENCY_AR} / {isAnnual ? "سنوياً" : "شهرياً"}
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
                            وفّر {formatSar(plan.annualSavingsSar)} {PLAN_CURRENCY_AR} سنوياً ({plan.annualSavingsPercent}%)
                          </span>
                        </div>
                        <p className={`text-[11px] tabular-nums ${plan.highlighted ? "text-zinc-400" : "text-slate-500"}`}>
                          بدلاً من{" "}
                          <span className="line-through">
                            {formatSar(fullYearAtMonthly)} {PLAN_CURRENCY_AR}
                          </span>{" "}
                          · ما يعادل {formatSar(plan.effectiveMonthlyOnAnnualSar)} {PLAN_CURRENCY_AR}/شهرياً
                        </p>
                      </div>
                    ) : (
                      <p className={`text-[11px] tabular-nums ${plan.highlighted ? "text-zinc-400" : "text-slate-500"}`}>
                        أو {formatSar(plan.annualPriceSar)} {PLAN_CURRENCY_AR} سنوياً (وفّر{" "}
                        {formatSar(plan.annualSavingsSar)} {PLAN_CURRENCY_AR})
                      </p>
                    )}

                    <div className="pt-1 flex flex-wrap gap-1.5">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          plan.highlighted ? "bg-white/10 text-zinc-200" : "bg-white border border-slate-200 text-slate-700"
                        }`}
                      >
                        {formatBranchesLabelAr(plan.capabilities.maxBranches)}
                      </span>
                      {domainPriceOnPlan === 0 && (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-800 border border-amber-300/60">
                          دومين خاص مجاناً
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Features list */}
                  <ul className="space-y-2.5 text-xs leading-relaxed">
                    {plan.featuresAr.map((feat) => (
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
                    {plan.exclusionsAr?.map((excl) => (
                      <li key={excl} className="flex items-start gap-2 pt-1">
                        <MinusCircle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            plan.highlighted ? "text-zinc-400" : "text-slate-400"
                          }`}
                          aria-hidden
                        />
                        <span className={plan.highlighted ? "text-zinc-400" : "text-slate-500"}>{excl}</span>
                      </li>
                    ))}
                  </ul>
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
                    ابدأ بباقة {plan.nameAr}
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
                <h3 className="text-base font-extrabold text-[#09090B]">{CUSTOM_DOMAIN_ADDON.nameAr}</h3>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                  مجاناً مع باقة ألتيميت السنوية
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                {CUSTOM_DOMAIN_ADDON.descriptionAr}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right md:text-left">
            <p className="text-2xl font-black text-emerald-800 tabular-nums">
              {formatSar(CUSTOM_DOMAIN_ADDON.annualPriceSar)}{" "}
              <span className="text-xs font-bold text-slate-600">{PLAN_CURRENCY_AR} / سنوياً</span>
            </p>
            <p className="text-[11px] text-slate-500">تُفوتر سنوياً كإضافة اختيارية</p>
          </div>
        </div>

        {/* VAT Note */}
        <p className="text-center text-xs text-slate-600 font-medium">{VAT_NOTE_AR}</p>
      </div>
    </section>
  );
}
