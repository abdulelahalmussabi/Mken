import type { Metadata } from "next";
import LegalPageShell from "@/components/legal/LegalPageShell";
import { privacyHtml } from "@/content/legal-html";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getServerI18n();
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
