import type { Metadata } from "next";
import Script from "next/script";
import { Suspense } from "react";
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
import { localeMeta, t } from "@/lib/i18n";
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
            "Makkan",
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
  const { locale, dir } = await getServerI18n();

  return (
    <html lang={locale} dir={dir} data-scheme="dark" suppressHydrationWarning className={`${cairo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans bg-theme-main text-foreground selection:bg-emerald-500 selection:text-white transition-colors duration-500">
        <Script id="mken-js-flag" strategy="beforeInteractive">
          {`document.documentElement.classList.add("js")`}
        </Script>
        <Script id="mken-kill-legacy-sw" strategy="beforeInteractive">
          {`(function(){if(!("serviceWorker"in navigator))return;navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()});});if(window.caches){caches.keys().then(function(k){k.forEach(function(n){caches.delete(n)})})}})();`}
        </Script>
        <Script id="mken-color-scheme" strategy="beforeInteractive">
          {`(function(){try{var s=localStorage.getItem("mken-color-scheme");if(s!=="dark"&&s!=="light")s="dark";document.documentElement.setAttribute("data-scheme",s);document.documentElement.style.colorScheme=s;}catch(e){document.documentElement.setAttribute("data-scheme","dark");}})();`}
        </Script>
        <LanguageProvider initialLocale={locale}>
          <AdminProvider>
            <AppProvider>
              <ColorSchemeProvider>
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
      </body>
    </html>
  );
}
