"use client";

import Link from "next/link";
import { LICENSE_PLAN_PRICES, SAAS_BILLING_PLANS } from "@/lib/mken/public-prices";
import { useLanguage } from "@/context/LanguageContext";
import { formatCurrency, formatNumber, type TranslationKey } from "@/lib/i18n";

const LICENSE_ORDER = ["Lite", "Pro", "Business"] as const;

export function PlanPrices({ heading = "h2" }: { heading?: "h1" | "h2" }) {
  const { locale, t } = useLanguage();
  const Title = heading;
  const Group = heading === "h1" ? "h2" : "h3";
  const Card = heading === "h1" ? "h3" : "h4";

  return (
    <section id="pricing" className="relative z-10 py-20 bg-[#F8FAFC] border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="text-center space-y-3 max-w-3xl mx-auto">
          <Title className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
            {t("public.pricing.heading")}
          </Title>
          <p className="text-slate-700 text-sm leading-relaxed">
            {t("public.pricing.subheading")}
          </p>
        </div>

        <div className="space-y-4">
          <Group className="text-xl font-extrabold text-[#09090B]">
            {t("public.pricing.saasGroup")}
          </Group>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SAAS_BILLING_PLANS.map((plan) => {
              const planKey = `public.pricing.plan.${plan.months}` as TranslationKey;
              return (
                <article key={plan.months} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm space-y-2">
                  <Card className="font-bold text-[#09090B]">{t(planKey)}</Card>
                  <p className="text-3xl font-black text-emerald-800 tabular-nums">
                    {formatCurrency(plan.priceSar, locale)}
                  </p>
                </article>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <Group className="text-xl font-extrabold text-[#09090B]">
            {t("public.pricing.licenseGroup")}
          </Group>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {LICENSE_ORDER.map((key) => {
              const plan = LICENSE_PLAN_PRICES[key];
              const unit =
                plan.maxDevices === 1
                  ? t("public.pricing.deviceOne")
                  : t("public.pricing.deviceMany");
              return (
                <article key={key} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
                  <Card className="font-bold text-[#09090B]">{plan.label}</Card>
                  <p className="text-sm text-slate-700">
                    {t("public.pricing.upToDevices", {
                      count: formatNumber(plan.maxDevices, locale),
                      unit,
                    })}
                  </p>
                  <p className="text-slate-800">
                    <span className="font-black text-2xl text-emerald-800 tabular-nums">
                      {formatCurrency(plan.annual, locale)}
                    </span>{" "}
                    <span className="text-sm font-bold">{t("public.pricing.annualSuffix")}</span>
                  </p>
                  <p className="text-slate-800">
                    <span className="font-black text-2xl text-emerald-800 tabular-nums">
                      {formatCurrency(plan.perpetual, locale)}
                    </span>{" "}
                    <span className="text-sm font-bold">{t("public.pricing.perpetualSuffix")}</span>
                  </p>
                </article>
              );
            })}
          </div>
          <p className="text-sm">
            <Link href="/license" className="font-bold text-emerald-800 underline">
              {t("public.pricing.goToLicense")}
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
