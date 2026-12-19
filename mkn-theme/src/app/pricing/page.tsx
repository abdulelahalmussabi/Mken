import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getServerI18n();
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
