import type { Metadata } from "next";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { termsHtml } from "@/content/legal-html";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

type TermsPageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export async function generateMetadata({ searchParams }: TermsPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale, t } = await getServerI18n({ queryLocale });
  return marketingPageMeta(
    "/terms",
    t("public.terms.title"),
    t("public.terms.legalNotice"),
    locale
  );
}

export default function TermsPage() {
  return <LegalPageShell html={termsHtml} />;
}
