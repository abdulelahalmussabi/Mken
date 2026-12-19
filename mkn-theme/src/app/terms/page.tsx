import type { Metadata } from "next";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { termsHtml } from "@/content/legal-html";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getServerI18n();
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
