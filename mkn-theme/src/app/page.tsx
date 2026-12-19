import type { Metadata } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { Route } from "next";
import { ArrowLeft, CheckCircle2, MapPin, MessageSquare, Search, ShieldCheck, Sparkles, Star, Users, Zap } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { HomeSeasonalBar } from "@/components/home/HomeSeasonalBar";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { SITE_DEFAULT_DESCRIPTION, SITE_DEFAULT_TITLE, marketingPageMeta } from "@/lib/mken/seo";

const HomePreviewCard = dynamic(
  () => import("@/components/home/HomePreviewCard").then((mod) => mod.HomePreviewCard),
  { loading: () => <div className="min-h-[28rem] rounded-3xl bg-white/5" aria-hidden /> }
);

const HomeContactForm = dynamic(
  () => import("@/components/home/HomeContactForm").then((mod) => mod.HomeContactForm),
  { loading: () => <div className="min-h-[24rem] rounded-3xl bg-white" aria-hidden /> }
);

export const metadata: Metadata = {
  ...marketingPageMeta("/", SITE_DEFAULT_TITLE, SITE_DEFAULT_DESCRIPTION),
  title: { absolute: SITE_DEFAULT_TITLE },
};

const SERVICES = [
  {
    title: "تحسين وتأكيد خرائط Google",
    text: "تصدر حزمة الخرائط الثلاثية (Local Pack) واجعل نشاطك التجاري في مقدمة ما يراه الزبون القريب.",
    badge: "الأكثر طلباً",
    icon: MapPin,
  },
  {
    title: "تهيئة الكلمات المفتاحية المحلية",
    text: "استهداف العبارات والجمل الأكثر بحثاً من قبل سكان منطقتك ومدينتك.",
    badge: "تغطية كاملة",
    icon: Search,
  },
  {
    title: "إدارة السمعة والتقييمات الإيجابية",
    text: "بناء ثقة العملاء وزيادة التقييمات الحقيقية بطرق نظامية وفعالة.",
    badge: "ثقة ونمو",
    icon: Star,
  },
];

const REASONS = [
  {
    title: "متوافق مع السياسات المحلية والسعودية",
    text: "نتبع ممارسات تحسين الظهور بدون تقييمات وهمية.",
    icon: CheckCircle2,
  },
  {
    title: "دعم حزمة المناسبات الدينية والوطنية",
    text: "يمكن تفعيل واجهات اليوم الوطني ويوم التأسيس ورمضان والأعياد.",
    icon: Sparkles,
  },
  {
    title: "متابعة لكل طلب من لوحة التحكم",
    text: "بعد إنشاء الحساب تظهر الطلبات والرسائل في لوحة التاجر.",
    icon: MessageSquare,
  },
];

export default function HomePage() {
  return (
    <div dir="rtl" className="min-h-screen flex flex-col bg-transparent text-foreground font-sans">
      <Navbar />
      <main className="flex-1">
        <section className="relative z-10 overflow-hidden pt-12 pb-20 lg:pt-20 lg:pb-32 border-b border-white/10 bg-[#09090B]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-7 space-y-6 text-right">
                <p className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.05] border border-white/10 text-zinc-100 text-xs font-bold">
                  <Sparkles className="w-4 h-4 text-emerald-300" aria-hidden />
                  المنصة المتخصصة للسوق السعودي
                </p>
                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold text-white leading-tight tracking-tight">
                  اجعل نشاطك التجاري{" "}
                  <span className="text-emerald-300">الخيار الأبرز</span> في منطقتك
                </h1>
                <p className="text-zinc-200 text-base sm:text-lg leading-relaxed max-w-2xl">
                  نساعد أصحاب الأنشطة التجارية والمتاجر في المملكة العربية السعودية على تصدر خرائط Google ونتائج البحث المحلية.
                </p>
                <div className="flex flex-col sm:flex-row gap-4">
                  <Link
                    href="/register"
                    className="inline-flex items-center justify-center gap-2 px-7 py-4 font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-2xl"
                  >
                    ابدأ التجربة المجانية
                    <ArrowLeft className="w-5 h-5" aria-hidden />
                  </Link>
                  <Link
                    href={"/preview" as Route}
                    className="inline-flex items-center justify-center gap-2 px-7 py-4 font-extrabold text-white bg-emerald-700 hover:bg-emerald-800 rounded-2xl"
                  >
                    جهّز معاينة موقعك الآن
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center justify-center gap-2 px-6 py-4 border border-white/15 rounded-2xl text-white text-sm font-bold"
                  >
                    إنشاء حساب تاجر
                  </Link>
                </div>
                <HomeSeasonalBar />
                <ul className="flex flex-wrap gap-4 text-xs text-zinc-200">
                  <li className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-300" aria-hidden />
                    حلول موثوقة وعالية الجودة
                  </li>
                  <li className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-300" aria-hidden />
                    سرعة وسهولة التفعيل
                  </li>
                  <li className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-sky-300" aria-hidden />
                    خدمة مخصصة للأعمال
                  </li>
                </ul>
              </div>
              <div className="lg:col-span-5">
                <HomePreviewCard />
              </div>
            </div>
          </div>
        </section>

        <section id="services" className="relative z-10 py-20 bg-[#F8FAFC] border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="text-center space-y-4 max-w-3xl mx-auto">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 px-3.5 py-1.5 rounded-full bg-emerald-100 border border-emerald-200">
                خدماتنا المتخصصة
              </p>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
                كل ما يحتاجه نشاطك التجاري لتصدر نتائج البحث والخرائط
              </h2>
              <p className="text-slate-700 text-sm leading-relaxed">
                حلول لتحسين بيانات النشاط على خرائط Google والجمهور المحلي في السعودية.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {SERVICES.map((service) => {
                const Icon = service.icon;
                return (
                  <article key={service.title} className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-700 text-white flex items-center justify-center">
                        <Icon className="w-6 h-6" aria-hidden />
                      </div>
                      <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-200">
                        {service.badge}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-[#09090B]">{service.title}</h3>
                    <p className="text-slate-700 text-sm leading-relaxed">{service.text}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="features" className="relative z-10 py-20 border-b border-white/10 bg-[#09090B] text-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-start">
              <div className="space-y-6">
                <h2 className="text-3xl sm:text-4xl font-extrabold text-white leading-[1.35]">
                  لماذا مكّن؟
                </h2>
                <p className="text-zinc-200 text-sm leading-relaxed">
                  منصة مواقع وحجز وفوترة وواتساب للأنشطة المحلية، مع لوحة للتاجر بعد تأكيد الحساب.
                </p>
                <div className="space-y-4">
                  {REASONS.map((reason) => {
                    const Icon = reason.icon;
                    return (
                      <article key={reason.title} className="flex items-start gap-4 p-4 rounded-2xl border border-white/10 bg-white/5">
                        <Icon className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" aria-hidden />
                        <div>
                          <h3 className="font-bold text-sm text-white">{reason.title}</h3>
                          <p className="text-xs text-zinc-200 mt-1">{reason.text}</p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
              <aside className="p-8 rounded-3xl border border-white/10 bg-white/5 space-y-4">
                <h3 className="font-bold text-base text-white">ماذا تمنحك المنصة عند التفعيل؟</h3>
                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">ظهور محلي موثّق</dt>
                    <dd className="text-sm font-bold text-emerald-300 mt-1">
                      ربط مباشر مع Google Business Profile وخرائط Google
                    </dd>
                  </div>
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">مقاييس شفافة لكل تاجر</dt>
                    <dd className="text-sm font-bold text-amber-200 mt-1">
                      أرقام محسوبة من مصادر مربوطة مع المصدر والفترة وآخر مزامنة
                    </dd>
                  </div>
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">طلب تقييمات متوافق</dt>
                    <dd className="text-sm font-bold text-emerald-300 mt-1">
                      روابط تقييم مباشرة بلا تصفية أو شروط مسبقة
                    </dd>
                  </div>
                </dl>
                <h3 className="font-bold text-base text-white">ماذا يحدث بعد التسجيل؟</h3>
                <ul className="space-y-3 text-sm text-zinc-200">
                  <li>اختر نشاطك من صفحة التسجيل ثم ابدأ التجربة المجانية لمدة 14 يوماً.</li>
                  <li>تنشئ الحساب من صفحة التسجيل بالاسم والبريد ورقم الجوال.</li>
                  <li>إذا طُلب تأكيد البريد، تفتح الرابط ثم تسجّل الدخول.</li>
                  <li>لوحة التحكم تعرض الطلبات والرسائل والمنشأة إن كانت مربوطة بحسابك.</li>
                </ul>
                <Link href="/help" className="inline-flex font-bold text-emerald-300 underline">
                  أسئلة التسجيل والدعم
                </Link>
              </aside>
            </div>
          </div>
        </section>

        <PlanPrices />

        <section id="contact" className="relative z-10 py-20 bg-[#F8FAFC]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="text-center space-y-3">
              <h2 className="text-3xl font-extrabold text-[#09090B]">تواصل مع فريق مكّن</h2>
              <p className="text-slate-700 text-sm">
                أو راسلنا مباشرة على{" "}
                <a className="font-bold text-emerald-800 underline" href="mailto:info@mken.live">
                  info@mken.live
                </a>{" "}
                وواتساب{" "}
                <a className="font-bold text-emerald-800 underline" href="https://wa.me/966543530333">
                  <span dir="ltr">+966 54 353 0333</span>
                </a>
                .
              </p>
            </div>
            <HomeContactForm />
          </div>
        </section>
      </main>

      <a
        href="https://wa.me/966543530333"
        className="fixed bottom-5 left-5 z-50 inline-flex items-center gap-2 rounded-full bg-[#075E54] text-white px-4 py-3 shadow-xl font-bold text-sm"
        aria-label="تواصل عبر واتساب"
      >
        واتساب
      </a>
      <Footer />
    </div>
  );
}
