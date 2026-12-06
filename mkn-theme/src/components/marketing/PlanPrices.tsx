import Link from "next/link";
import { LICENSE_PLAN_PRICES, SAAS_BILLING_PLANS } from "@/lib/mken/public-prices";

const LICENSE_ORDER = ["Lite", "Pro", "Business"] as const;

export function PlanPrices({ heading = "h2" }: { heading?: "h1" | "h2" }) {
  const Title = heading;
  const Group = heading === "h1" ? "h2" : "h3";
  const Card = heading === "h1" ? "h3" : "h4";

  return (
    <section id="pricing" className="relative z-10 py-20 bg-[#F8FAFC] border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="text-center space-y-3 max-w-3xl mx-auto">
          <Title className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
            أسعار منشورة من إعدادات المنصة
          </Title>
          <p className="text-slate-700 text-sm leading-relaxed">
            الأرقام أدناه هي أسعار الريال الموجودة في فوترة الاشتراك وتراخيص التشغيل المحلي. الدفع يتم من صفحة الترخيص أو من لوحة الفوترة بعد إنشاء الحساب.
          </p>
        </div>

        <div className="space-y-4">
          <Group className="text-xl font-extrabold text-[#09090B]">اشتراك المنصة</Group>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SAAS_BILLING_PLANS.map((plan) => (
              <article key={plan.months} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm space-y-2">
                <Card className="font-bold text-[#09090B]">{plan.label}</Card>
                <p className="text-3xl font-black text-emerald-800 tabular-nums">
                  {plan.priceSar}
                  <span className="text-sm font-bold text-slate-600 mr-1">ر.س</span>
                </p>
              </article>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          <Group className="text-xl font-extrabold text-[#09090B]">تراخيص التشغيل المحلي</Group>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {LICENSE_ORDER.map((key) => {
              const plan = LICENSE_PLAN_PRICES[key];
              return (
                <article key={key} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
                  <Card className="font-bold text-[#09090B]">{plan.label}</Card>
                  <p className="text-sm text-slate-700">حتى {plan.maxDevices} {plan.maxDevices === 1 ? "جهاز" : "أجهزة"}</p>
                  <p className="text-slate-800">
                    <span className="font-black text-2xl text-emerald-800 tabular-nums">{plan.annual}</span>
                    <span className="text-sm font-bold"> ر.س سنوياً</span>
                  </p>
                  <p className="text-slate-800">
                    <span className="font-black text-2xl text-emerald-800 tabular-nums">{plan.perpetual}</span>
                    <span className="text-sm font-bold"> ر.س للرخصة الدائمة</span>
                  </p>
                </article>
              );
            })}
          </div>
          <p className="text-sm">
            <Link href="/license" className="font-bold text-emerald-800 underline">
              شراء ترخيص التشغيل المحلي
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
