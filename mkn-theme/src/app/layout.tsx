import type { Metadata } from "next";
import Script from "next/script";
import { Suspense } from "react";
import { preload } from "react-dom";
import { Cairo } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { AppProvider } from "@/context/AppContext";
import { AdminProvider } from "@/context/AdminContext";
import { ColorSchemeProvider } from "@/context/ColorSchemeContext";
import { OccasionProvider } from "@/context/OccasionContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { OccasionBanner } from "@/components/occasions/OccasionBanner";
import { DeferredOccasionEffects } from "@/components/occasions/DeferredOccasionEffects";
import Toast from "@/components/Toast";
import { hostnameFromHeaders } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { STOREFRONT_SLUG_HEADER } from "@/lib/mken/tenant-routing";
import { loadPublicStorefrontCached } from "@/lib/mken/catalog-cached";
import {
  COLOR_SCHEME_DARK_ENABLED_ATTR,
  COLOR_SCHEME_DEFAULT_ATTR,
  buildColorSchemeInitScript,
  type ColorScheme,
} from "@/lib/mken/color-scheme";
import { localeMeta, t } from "@/lib/i18n";
import { EN_DICTIONARY_SCRIPT_URL } from "@/lib/i18n/en-asset";
import { getServerI18n } from "@/lib/i18n/server";
import {
  PLATFORM_ICON,
  brandMetadataIcons,
  siteMetadataBase,
  siteOrigin,
} from "@/lib/mken/seo";

const cairo = Cairo({
  variable: "--font-cairo",
  subsets: ["arabic", "latin"],
  weight: ["400", "700", "800"],
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const slug = boundTenantFromHostname(hostnameFromHeaders(await headers()));
  const { locale } = await getServerI18n();
  const meta = localeMeta(locale);
  const siteName = t(locale, "brand.name");
  const titleDefault = t(locale, "brand.platformTitle");
  const descDefault = t(locale, "brand.platformDesc");

  return {
    metadataBase: siteMetadataBase(),
    title: {
      default: titleDefault,
      template: `%s | ${siteName}`,
    },
    description: descDefault,
    applicationName: siteName,
    icons: brandMetadataIcons(slug),
    keywords:
      locale === "en"
        ? [
            "Mken",
            "Local SEO",
            "Google Maps",
            "Saudi Arabia businesses",
            "Local visibility",
            "Saudi occasions",
          ]
        : [
            "مكّن",
            "Local SEO",
            "خرائط Google",
            "الأنشطة التجارية في السعودية",
            "ظهور محلي",
            "مناسبات سعودية",
          ],
    authors: [{ name: siteName, url: "https://www.mken.live" }],
    openGraph: {
      type: "website",
      locale: meta.ogLocale,
      alternateLocale: locale === "ar" ? ["en_US"] : ["ar_SA"],
      siteName,
      title: titleDefault,
      description: descDefault,
      url: locale === "en" ? `${siteOrigin()}?lang=en` : `${siteOrigin()}/`,
      images: [{ url: PLATFORM_ICON }],
    },
    twitter: {
      card: "summary_large_image",
      title: titleDefault,
      description: descDefault,
      images: [PLATFORM_ICON],
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [{ locale, dir }, hdrs] = await Promise.all([getServerI18n(), headers()]);
  const storefrontSlug = hdrs.get(STOREFRONT_SLUG_HEADER)?.trim().toLowerCase() || "";
  let initialDefaultScheme: ColorScheme = "light";
  let initialDarkEnabled = true;

  if (storefrontSlug) {
    const storefront = await loadPublicStorefrontCached(storefrontSlug).catch(() => null);
    if (storefront) {
      initialDarkEnabled = storefront.appearance?.darkModeEnabled !== false;
      initialDefaultScheme =
        initialDarkEnabled && storefront.resolvedTheme?.mode === "dark" ? "dark" : "light";
    }
  }

  const htmlSchemeAttrs = {
    "data-scheme": initialDefaultScheme,
    [COLOR_SCHEME_DEFAULT_ATTR]: initialDefaultScheme,
    [COLOR_SCHEME_DARK_ENABLED_ATTR]: initialDarkEnabled ? "true" : "false",
  };

  if (locale === "en") {
    preload(EN_DICTIONARY_SCRIPT_URL, { as: "script", fetchPriority: "high" });
  }

  return (
    <html lang={locale} dir={dir} {...htmlSchemeAttrs} suppressHydrationWarning className={`${cairo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans bg-theme-main text-foreground selection:bg-emerald-500 selection:text-white transition-colors duration-500">
        <Script id="mken-js-flag" strategy="beforeInteractive">
          {`document.documentElement.classList.add("js")`}
        </Script>
        <Script id="mken-kill-legacy-sw" strategy="beforeInteractive">
          {`(function(){if(!("serviceWorker"in navigator))return;navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()});});if(window.caches){caches.keys().then(function(k){k.forEach(function(n){caches.delete(n)})})}})();`}
        </Script>
        <Script id="mken-color-scheme" strategy="beforeInteractive">
          {buildColorSchemeInitScript()}
        </Script>
        <LanguageProvider initialLocale={locale}>
          <AdminProvider>
            <AppProvider>
              <ColorSchemeProvider
                initialDefaultScheme={initialDefaultScheme}
                initialDarkEnabled={initialDarkEnabled}
              >
                <Suspense fallback={null}>
                  <OccasionProvider>
                    <OccasionBanner />
                    {children}
                    <DeferredOccasionEffects />
                    <Toast />
                  </OccasionProvider>
                </Suspense>
              </ColorSchemeProvider>
            </AppProvider>
          </AdminProvider>
        </LanguageProvider>
        {locale === "en" ? (
          // eslint-disable-next-line @next/next/no-sync-scripts
          <script src={EN_DICTIONARY_SCRIPT_URL} />
        ) : null}
      </body>
    </html>
  );
}
