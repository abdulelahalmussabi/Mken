import type { Metadata } from "next";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { refundHtml } from "@/content/legal-html";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

type RefundPageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export async function generateMetadata({ searchParams }: RefundPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale, t } = await getServerI18n({ queryLocale });
  return marketingPageMeta(
    "/refund",
    t("public.refund.title"),
    t("public.refund.legalNotice"),
    locale
  );
}

export default function RefundPage() {
  return <LegalPageShell html={refundHtml} />;
}
