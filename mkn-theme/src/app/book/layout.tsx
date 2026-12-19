import type { Metadata } from "next";
import { headers } from "next/headers";
import { PersistHead } from "@/components/seo/PersistHead";
import { hostnameFromHeaders } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import {
  SITE_DEFAULT_DESCRIPTION,
  SITE_DEFAULT_TITLE,
  SITE_NAME,
  loadStorefrontSeo,
  marketingPageMeta,
  noIndexRobots,
  tenantCanonicalOrigin,
  tenantPageMetadata,
} from "@/lib/mken/seo";
import { publicStoreName } from "@/lib/mken/public-name";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getServerI18n();
  const host = hostnameFromHeaders(await headers());
  const slug = boundTenantFromHostname(host);
  if (!slug) {
    return {
      ...marketingPageMeta("/book", t("storefront.booking.title"), t("brand.platformDesc"), locale),
      robots: noIndexRobots,
    };
  }
  const client = await loadStorefrontSeo(slug);
  if (!client) return { title: t("error.tenantNotFound"), robots: noIndexRobots };
  const origin = await tenantCanonicalOrigin(slug);
  return tenantPageMetadata(client, `${origin}/book`, "book", locale);
}

export default async function BookLayout({ children }: { children: React.ReactNode }) {
  const host = hostnameFromHeaders(await headers());
  const slug = boundTenantFromHostname(host);
  const client = slug ? await loadStorefrontSeo(slug) : null;
  const name = client ? publicStoreName(client.slug, client.name) : "";
  const origin = slug ? await tenantCanonicalOrigin(slug) : "";
  const description = client?.subtitle || client?.tagline || (name ? `حجز موعد — ${name}` : "");

  return (
    <>
      {client && name && description ? (
        <PersistHead
          title={`حجز موعد — ${name} | ${SITE_NAME}`}
          description={description}
          canonical={`${origin}/book`}
          replaceTitles={[SITE_DEFAULT_TITLE, "demo", `demo | ${SITE_NAME}`, `${SITE_NAME}`]}
          replaceDescriptions={[SITE_DEFAULT_DESCRIPTION]}
          replaceCanonicals={["https://mken.live/book", "https://www.mken.live/book"]}
        />
      ) : null}
      <div className="sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 h-12 flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-foreground truncate">{name || SITE_NAME}</span>
          <LanguageSwitcher variant="compact" />
        </div>
      </div>
      {children}
    </>
  );
}
