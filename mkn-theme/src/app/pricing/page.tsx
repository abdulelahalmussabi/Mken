import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

type PricingPageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export async function generateMetadata({ searchParams }: PricingPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale, t } = await getServerI18n({ queryLocale });
  return marketingPageMeta(
    "/pricing",
    t("public.pricing.title"),
    t("public.pricing.metaDesc"),
    locale
  );
}

export default function PricingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-foreground">
      <Navbar />
      <main className="flex-1">
        <PlanPrices heading="h1" />
      </main>
      <Footer />
    </div>
  );
}
