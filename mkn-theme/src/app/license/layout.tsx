import type { Metadata } from "next";
import type { ReactNode } from "react";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerI18n();
  return marketingPageMeta(
    "/license",
    locale === "en" ? "Mken Lite — Plans & On-Premise Licenses" : "Mken Lite — باقات واشتراكات",
    locale === "en"
      ? "Purchase an Mken Lite license for offline ZATCA invoicing and inventory management with signed device activation."
      : "اشترِ رخصة تشغيل Mken Lite للفواتير والمخزون دون إنترنت، مع تفعيل الجهاز عبر مفتاح موقّع.",
    locale
  );
}

export default function LicenseLayout({ children }: { children: ReactNode }) {
  return children;
}
