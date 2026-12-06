import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { marketingPageMeta } from "@/lib/mken/seo";

export const metadata: Metadata = marketingPageMeta(
  "/pricing",
  "الأسعار",
  "أسعار اشتراك منصة مكّن وتراخيص التشغيل المحلي بالريال السعودي كما هي معرّفة في الفوترة وصفحة الترخيص."
);

export default function PricingPage() {
  return (
    <div dir="rtl" className="min-h-screen flex flex-col bg-[#F8FAFC] text-foreground">
      <Navbar />
      <main className="flex-1">
        <PlanPrices heading="h1" />
      </main>
      <Footer />
    </div>
  );
}
