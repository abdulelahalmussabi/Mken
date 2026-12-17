import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { PlanPrices } from "@/components/marketing/PlanPrices";
import { marketingPageMeta } from "@/lib/mken/seo";

export const metadata: Metadata = marketingPageMeta(
  "/pricing",
  "الأسعار والباقات",
  "باقات واشتراكات منصة مكّن بالريال السعودي (شهري وسنوي) مع ميزة الدومين الخاص والفواتير الضريبية المبسطة."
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
