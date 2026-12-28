import type { Metadata } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { Route } from "next";
import { ArrowLeft, CheckCircle2, MapPin, MessageSquare, Search, ShieldCheck, Sparkles, Star, Users, Zap } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { HomeSeasonalBar } from "@/components/home/HomeSeasonalBar";
import { HomeFaqAccordion } from "@/components/home/HomeFaqAccordion";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { marketingPageMeta, platformHomeJsonLd } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

const HomePreviewCard = dynamic(
  () => import("@/components/home/HomePreviewCard").then((mod) => mod.HomePreviewCard),
  { loading: () => <div className="min-h-[28rem] rounded-3xl bg-white/5" aria-hidden /> }
);

const HomeContactForm = dynamic(
  () => import("@/components/home/HomeContactForm").then((mod) => mod.HomeContactForm),
  { loading: () => <div className="min-h-[24rem] rounded-3xl bg-white" aria-hidden /> }
);

type HomePageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

function readLangParam(sp?: { lang?: string | string[] }): string | undefined {
  const raw = sp?.lang;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && typeof raw[0] === "string") return raw[0];
  return undefined;
}

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  const queryLocale = readLangParam(searchParams ? await searchParams : undefined);
  const { locale, t } = await getServerI18n({ queryLocale });
  const title = t("brand.platformTitle");
  const description = t("brand.platformDesc");
  return {
    ...marketingPageMeta("/", title, description, locale),
    title: { absolute: title },
  };
}

const SERVICE_CARDS = [
  {
    id: "maps",
    titleKey: "public.home.services.maps.title" as const,
    textKey: "public.home.services.maps.text" as const,
    badgeKey: "public.home.services.maps.badge" as const,
    icon: MapPin,
  },
  {
    id: "keywords",
    titleKey: "public.home.services.keywords.title" as const,
    textKey: "public.home.services.keywords.text" as const,
    badgeKey: "public.home.services.keywords.badge" as const,
    icon: Search,
  },
  {
    id: "reputation",
    titleKey: "public.home.services.reputation.title" as const,
    textKey: "public.home.services.reputation.text" as const,
    badgeKey: "public.home.services.reputation.badge" as const,
    icon: Star,
  },
];

const REASON_CARDS = [
  {
    id: "compliance",
    titleKey: "public.home.reasons.compliance.title" as const,
    textKey: "public.home.reasons.compliance.text" as const,
    icon: CheckCircle2,
  },
  {
    id: "occasions",
    titleKey: "public.home.reasons.occasions.title" as const,
    textKey: "public.home.reasons.occasions.text" as const,
    icon: Sparkles,
  },
  {
    id: "dashboard",
    titleKey: "public.home.reasons.dashboard.title" as const,
    textKey: "public.home.reasons.dashboard.text" as const,
    icon: MessageSquare,
  },
];

export default async function HomePage({ searchParams }: HomePageProps) {
  const queryLocale = readLangParam(searchParams ? await searchParams : undefined);
  const { locale, t: _t } = await getServerI18n({ queryLocale });
  const homeJsonLd = platformHomeJsonLd(locale);
  return (
    <div className="min-h-screen flex flex-col bg-transparent text-foreground font-sans">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(homeJsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <Navbar />
      <main className="flex-1">
        <section className="relative z-10 overflow-hidden pt-12 pb-20 lg:pt-20 lg:pb-32 border-b border-white/10 bg-[#09090B]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-7 space-y-6 text-start">
                <p className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.05] border border-white/10 text-zinc-100 text-xs font-bold">
                  <Sparkles className="w-4 h-4 text-emerald-300" aria-hidden />
                  {_t("ui.s0775")}
                </p>
                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold text-white leading-tight tracking-tight">
                  {_t("ui.s0327")}{" "}
                  <span className="text-emerald-300">{_t("ui.s0591")}</span> {_t("ui.s1650")}
                </h1>
                <p className="text-zinc-200 text-base sm:text-lg leading-relaxed max-w-2xl">
                  {_t("ui.s1975")}
                </p>
                <div className="flex flex-col sm:flex-row gap-4">
                  <Link
                    href="/register"
                    className="inline-flex items-center justify-center gap-2 px-7 py-4 font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-2xl"
                  >
                    {_t("ui.s0321")}
                    <ArrowLeft className="w-5 h-5 ltr:rotate-180" aria-hidden />
                  </Link>
                  <Link
                    href={"/preview" as Route}
                    className="inline-flex items-center justify-center gap-2 px-7 py-4 font-extrabold text-white bg-emerald-700 hover:bg-emerald-800 rounded-2xl"
                  >
                    {_t("ui.s1224")}
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center justify-center gap-2 px-6 py-4 border border-white/15 rounded-2xl text-white text-sm font-bold"
                  >
                    {_t("ui.s0299")}
                  </Link>
                </div>
                <HomeSeasonalBar />
                <ul className="flex flex-wrap gap-4 text-xs text-zinc-200">
                  <li className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-300" aria-hidden />
                    {_t("ui.s1302")}
                  </li>
                  <li className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-300" aria-hidden />
                    {_t("ui.s1465")}
                  </li>
                  <li className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-sky-300" aria-hidden />
                    {_t("ui.s1318")}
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
                {_t("ui.s1315")}
              </p>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-[#09090B] leading-[1.35]">
                {_t("ui.s1685")}
              </h2>
              <p className="text-slate-700 text-sm leading-relaxed">
                {_t("ui.s1301")}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {SERVICE_CARDS.map((service) => {
                const Icon = service.icon;
                return (
                  <article key={service.id} className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-700 text-white flex items-center justify-center">
                        <Icon className="w-6 h-6" aria-hidden />
                      </div>
                      <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-200">
                        {_t(service.badgeKey)}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-[#09090B]">{_t(service.titleKey)}</h3>
                    <p className="text-slate-700 text-sm leading-relaxed">{_t(service.textKey)}</p>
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
                  {_t("ui.s1773")}
                </h2>
                <p className="text-zinc-200 text-sm leading-relaxed">
                  {_t("ui.s1948")}
                </p>
                <div className="space-y-4">
                  {REASON_CARDS.map((reason) => {
                    const Icon = reason.icon;
                    return (
                      <article key={reason.id} className="flex items-start gap-4 p-4 rounded-2xl border border-white/10 bg-white/5">
                        <Icon className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" aria-hidden />
                        <div>
                          <h3 className="font-bold text-sm text-white">{_t(reason.titleKey)}</h3>
                          <p className="text-xs text-zinc-200 mt-1">{_t(reason.textKey)}</p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
              <aside className="p-8 rounded-3xl border border-white/10 bg-white/5 space-y-4">
                <h3 className="font-bold text-base text-white">{_t("public.home.activationHeading")}</h3>
                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">{_t("public.home.verifiedVisibilityTitle")}</dt>
                    <dd className="text-sm font-bold text-emerald-300 mt-1">
                      {_t("public.home.verifiedVisibilityDesc")}
                    </dd>
                  </div>
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">{_t("public.home.transparentMetricsTitle")}</dt>
                    <dd className="text-sm font-bold text-amber-200 mt-1">
                      {_t("public.home.transparentMetricsDesc")}
                    </dd>
                  </div>
                  <div className="rounded-2xl border border-white/10 p-4">
                    <dt className="text-xs text-zinc-300">{_t("public.home.compliantReviewsTitle")}</dt>
                    <dd className="text-sm font-bold text-emerald-300 mt-1">
                      {_t("public.home.compliantReviewsDesc")}
                    </dd>
                  </div>
                </dl>
                <h3 className="font-bold text-base text-white">{_t("ui.s1796")}</h3>
                <ul className="space-y-3 text-sm text-zinc-200">
                  <li>{_t("ui.s0370")}</li>
                  <li>{_t("ui.s1105")}</li>
                  <li>{_t("ui.s0215")}</li>
                  <li>{_t("ui.s1782")}</li>
                </ul>
                <Link href="/help" className="inline-flex font-bold text-emerald-300 underline">
                  {_t("ui.s0128")}
                </Link>
              </aside>
            </div>
          </div>
        </section>

        <PlanPrices />

        <HomeFaqAccordion />

        <section id="contact" className="relative z-10 py-20 bg-[#F8FAFC]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="text-center space-y-3">
              <h2 className="text-3xl font-extrabold text-[#09090B]">{_t("ui.s1112")}</h2>
              <p className="text-slate-700 text-sm">
                {_t("ui.s0162")}{" "}
                <a className="font-bold text-emerald-800 underline" href="mailto:info@mken.live">
                  info@mken.live
                </a>{" "}
                {_t("ui.s2074")}{" "}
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
        aria-label={_t("ui.s1110")}
      >
        {_t("ui.s2050")}
      </a>
      <Footer />
    </div>
  );
}
