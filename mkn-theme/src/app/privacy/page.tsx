import type { Metadata } from "next";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { privacyHtml } from "@/content/legal-html";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

type PrivacyPageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export async function generateMetadata({ searchParams }: PrivacyPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale, t } = await getServerI18n({ queryLocale });
  return marketingPageMeta(
    "/privacy",
    t("public.privacy.title"),
    t("public.privacy.legalNotice"),
    locale
  );
}

export default function PrivacyPage() {
  return <LegalPageShell html={privacyHtml} />;
}
