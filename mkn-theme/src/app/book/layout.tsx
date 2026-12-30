import type { Metadata } from "next";
import { headers } from "next/headers";
import { PersistHead } from "@/components/seo/PersistHead";
import { hostnameFromHeaders, resolveBoundTenantFromHostname } from "@/lib/mken/bound-host";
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
import { loadPublicStorefront } from "@/lib/mken/catalog";
import { normalizeTenantDisplayName } from "@/lib/mken/book-page-data";
import { publicStoreName } from "@/lib/mken/public-name";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { getServerI18n } from "@/lib/i18n/server";
import { getTenantTranslationEntry, resolveMerchantText } from "@/lib/i18n";
import { hexToRgba, tenantThemeCssVars } from "@/lib/mken/theme";

async function resolveBoundBookSlug(host: string): Promise<string | null> {
  const syncSlug = boundTenantFromHostname(host);
  if (syncSlug) return syncSlug;
  if (!host) return null;
  try {
    return await resolveBoundTenantFromHostname(host);
  } catch {
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getServerI18n();
  const host = hostnameFromHeaders(await headers());
  const slug = await resolveBoundBookSlug(host);
  if (!slug) {
    return {
      ...marketingPageMeta("/book", t("storefront.booking.title"), t("brand.platformDesc"), locale),
      robots: noIndexRobots,
    };
  }
  const storefront = await loadPublicStorefront(slug).catch(() => null);
  const client = storefront?.client ?? (await loadStorefrontSeo(slug));
  if (!client) return { title: t("error.tenantNotFound"), robots: noIndexRobots };
  const enTr = getTenantTranslationEntry(storefront?.translations, locale);
  const localizedClient = enTr
    ? {
        ...client,
        name: resolveMerchantText(client.name, locale, enTr.name),
        tagline: resolveMerchantText(client.tagline, locale, enTr.tagline),
        subtitle: resolveMerchantText(client.subtitle, locale, enTr.subtitle),
      }
    : client;
  const origin = await tenantCanonicalOrigin(slug);
  return tenantPageMetadata(localizedClient, `${origin}/book`, "book", locale);
}

export default async function BookLayout({ children }: { children: React.ReactNode }) {
  const { locale, t } = await getServerI18n();
  const host = hostnameFromHeaders(await headers());
  const slug = await resolveBoundBookSlug(host);
  const storefront = slug ? await loadPublicStorefront(slug).catch(() => null) : null;
  const client = storefront?.client ?? (slug ? await loadStorefrontSeo(slug) : null);
  const enTr = getTenantTranslationEntry(storefront?.translations, locale);
  const primaryName = client ? normalizeTenantDisplayName(client.slug, publicStoreName(client.slug, client.name)) : "";
  const enName = typeof enTr?.name === "string" ? enTr.name.trim() : "";
  const name =
    primaryName || enName
      ? resolveMerchantText(primaryName || enName, locale, enName || undefined)
      : "";
  const origin = slug ? await tenantCanonicalOrigin(slug) : "";
  const brandName = t("brand.name");
  const bookingTitle = t("storefront.booking.title");
  const localizedSubtitle = client ? resolveMerchantText(client.subtitle, locale, enTr?.subtitle).trim() : "";
  const localizedTagline = client ? resolveMerchantText(client.tagline, locale, enTr?.tagline).trim() : "";
  const description = localizedSubtitle || localizedTagline || (name ? `${bookingTitle} — ${name}` : "");
  const resolvedTheme = storefront?.resolvedTheme;
  const isDarkTheme = Boolean(resolvedTheme?.isDark);
  const topBarVars = resolvedTheme ? tenantThemeCssVars(resolvedTheme) : undefined;

  return (
    <>
      {client && name && description ? (
        <PersistHead
          title={`${bookingTitle} — ${name} | ${brandName}`}
          description={description}
          canonical={`${origin}/book`}
          replaceTitles={[SITE_DEFAULT_TITLE, "demo", `demo | ${SITE_NAME}`, `${SITE_NAME}`]}
          replaceDescriptions={[SITE_DEFAULT_DESCRIPTION]}
          replaceCanonicals={["https://mken.live/book", "https://www.mken.live/book"]}
        />
      ) : null}
      <div
        data-storefront-theme={resolvedTheme?.mode}
        className={`sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur-md${isDarkTheme ? " dark" : ""}`}
        style={
          isDarkTheme && resolvedTheme
            ? ({
                ...topBarVars,
                backgroundColor: hexToRgba(resolvedTheme.backgroundColor, 0.94),
                borderBottomColor: resolvedTheme.borderColor,
                color: resolvedTheme.textColor,
              } as React.CSSProperties)
            : (topBarVars as React.CSSProperties | undefined)
        }
      >
        <div className="max-w-5xl mx-auto px-4 h-12 flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-foreground truncate">{name || brandName}</span>
          <LanguageSwitcher variant="compact" />
        </div>
      </div>
      {children}
    </>
  );
}
