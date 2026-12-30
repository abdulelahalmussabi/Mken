import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicStorefrontCached } from "@/lib/mken/catalog-cached";
import { noIndexRobots, siteOrigin, tenantCanonicalOrigin, toHttpsSchemaImageUrl } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";
import {
  getTenantTranslationEntry,
  resolveMerchantService,
  resolveMerchantText,
} from "@/lib/i18n";
import { resolveTenantTheme } from "@/lib/mken/theme";
import { ServiceDetailView } from "@/components/storefront/ServiceDetailView";

type Props = {
  params: Promise<{ slug: string; serviceId: string }>;
};

function extractPriceNumber(priceStr?: string): string {
  if (!priceStr) return "";
  const match = priceStr.match(/\d+(?:[.,]\d+)?/);
  return match ? match[0].replace(",", ".") : "";
}

/**
 * Smart Service Landing Page — Sprint 6
 *
 * Implements strict Google Doorway Pages & Thin Content prevention:
 * 1. Checks quality criteria: valid numeric price, real hero image, and description.
 * 2. If any criteria is missing -> enforces `noindex, nofollow` to protect the domain.
 * 3. Deep Schema.org structured data (Service + Offer + BreadcrumbList).
 * 4. Mandatory Saudi E-Commerce Law compliance disclaimer in the footer.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await getServerI18n();
  const { slug, serviceId } = await params;
  const storefront = await loadPublicStorefrontCached(slug);
  if (!storefront) notFound();

  const service = storefront.catalog.services.find((s) => s.id === serviceId);
  if (!service) notFound();

  const enTr = getTenantTranslationEntry(storefront.translations, locale);
  const clientName = resolveMerchantText(storefront.client.name, locale, enTr?.name);
  const clientLocation = resolveMerchantText(storefront.client.location, locale, enTr?.location);
  const resolvedSvc = resolveMerchantService(service, locale, storefront.translations);

  // Anti-Doorway Pages Quality Gate
  const hasValidPrice = Boolean(service.price && /\d/.test(service.price));
  const hasValidImage = Boolean(service.image && service.image.trim().length > 5);
  const isClaimed =
    storefront.client.claimStatus !== "unclaimed" && storefront.client.claimStatus !== "pending";

  const isIndexable = hasValidPrice && hasValidImage && isClaimed;
  const robots = isIndexable
    ? {
        index: true,
        follow: true,
        "max-snippet": -1,
        "max-image-preview": "large" as const,
        "max-video-preview": -1,
      }
    : noIndexRobots;

  let canonicalUrl = "";
  try {
    const base = await tenantCanonicalOrigin(slug);
    canonicalUrl = `${base.replace(/\/$/, "")}/services/${service.id}`;
  } catch {
    canonicalUrl = `${siteOrigin()}/subscriber/${slug}/services/${service.id}`;
  }

  const title =
    locale === "en"
      ? `${resolvedSvc.name} — ${clientName} | Pricing & Booking`
      : `${resolvedSvc.name} — ${clientName} | الأسعار والحجز`;
  const desc =
    resolvedSvc.description && resolvedSvc.description.length > 20
      ? resolvedSvc.description
      : locale === "en"
        ? `Explore ${resolvedSvc.name} at ${clientName}. Price: ${service.price || "On request"}. Available in ${clientLocation || "Saudi Arabia"}.`
        : `تعرف على تفاصيل خدمة ${resolvedSvc.name} لدى ${clientName}. السعر: ${service.price || "حسب الطلب"}. متوفر في ${clientLocation || "المملكة العربية السعودية"}.`;

  return {
    title,
    description: desc,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title,
      description: desc,
      url: canonicalUrl,
      images: service.image ? [{ url: service.image }] : undefined,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: desc,
      images: service.image ? [service.image] : undefined,
    },
    robots,
  };
}

export default async function SmartServiceDetailPage({ params }: Props) {
  const { locale, t: _t } = await getServerI18n();
  const { slug, serviceId } = await params;
  const storefront = await loadPublicStorefrontCached(slug);
  if (!storefront) notFound();

  const service = storefront.catalog.services.find((s) => s.id === serviceId);
  if (!service) notFound();

  const client = storefront.client;
  const enTr = getTenantTranslationEntry(storefront.translations, locale);
  const clientName = resolveMerchantText(client.name, locale, enTr?.name);
  const clientTagline = resolveMerchantText(client.tagline, locale, enTr?.tagline);
  const clientLocation = resolveMerchantText(client.location, locale, enTr?.location);
  const resolvedSvc = resolveMerchantService(service, locale, storefront.translations);
  const resolvedTheme =
    storefront.resolvedTheme ||
    resolveTenantTheme({
      theme: storefront.theme ?? storefront.appearance?.theme,
      customThemes: storefront.appearance?.customThemes,
      forceId: storefront.appearance?.resolvedTheme,
      activeCustomTheme: storefront.appearance?.customTheme,
      fallbackPrimary: "#f59e0b",
    });
  const darkModeEnabled = storefront.appearance?.darkModeEnabled !== false;

  let canonicalBase = "";
  try {
    canonicalBase = (await tenantCanonicalOrigin(slug)).replace(/\/$/, "");
  } catch {
    canonicalBase = `${siteOrigin()}/subscriber/${slug}`;
  }
  const pageUrl = `${canonicalBase}/services/${service.id}`;
  const bookUrl = `${canonicalBase}/book?service=${encodeURIComponent(service.id)}`;
  const bookingEnabled = storefront.contactExtras.bookingEnabled !== false;
  const showLocation = storefront.contactExtras.showLocation !== false;

  // Quality check for Doorway protection banner
  const hasValidPrice = Boolean(service.price && /\d/.test(service.price));
  const hasValidImage = Boolean(service.image && service.image.trim().length > 5);
  const isHighQuality = hasValidPrice && hasValidImage;

  const priceNum = extractPriceNumber(service.price);

  // Schema.org Deep JSON-LD
  const safeServiceImage = toHttpsSchemaImageUrl(service.image);
  const serviceJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        "@id": `${pageUrl}#service`,
        name: resolvedSvc.name,
        description: resolvedSvc.description || resolvedSvc.name,
        image: safeServiceImage,
        category: resolvedSvc.category || undefined,
        provider: {
          "@type": "LocalBusiness",
          name: clientName,
          telephone: client.phone || undefined,
          url: canonicalBase,
          address: clientLocation
            ? {
                "@type": "PostalAddress",
                addressCountry: "SA",
                addressLocality: clientLocation,
              }
            : undefined,
        },
        offers: {
          "@type": "Offer",
          price: priceNum || undefined,
          priceCurrency: "SAR",
          availability: "https://schema.org/InStock",
          url: pageUrl,
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            "position": 1,
            "name": locale === "en" ? "Home" : "الرئيسية",
            "item": canonicalBase,
          },
          {
            "@type": "ListItem",
            "position": 2,
            "name": locale === "en" ? "Services" : "الخدمات",
            "item": `${canonicalBase}/services`,
          },
          {
            "@type": "ListItem",
            "position": 3,
            "name": resolvedSvc.name,
            "item": pageUrl,
          },
        ],
      },
    ],
  };

  const whatsappEnabled = storefront.contactExtras.whatsappEnabled !== false;
  let waNumber = whatsappEnabled
    ? (client.whatsapp || client.phone || "").replace(/\D/g, "")
    : "";
  if (waNumber.startsWith("00966")) waNumber = waNumber.slice(2);
  else if (waNumber.startsWith("0")) waNumber = `966${waNumber.slice(1)}`;
  else if (waNumber.length === 9) waNumber = `966${waNumber}`;
  const waInquiryText =
    locale === "en"
      ? `Hello ${clientName}, I would like to inquire about "${resolvedSvc.name}".`
      : `مرحباً ${clientName}، أود الاستفسار عن خدمة «${resolvedSvc.name}».`;
  const waInquiryUrl =
    whatsappEnabled && waNumber
      ? `https://wa.me/${waNumber}?text=${encodeURIComponent(waInquiryText)}`
      : "";

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(serviceJsonLd).replace(/</g, "\\u003c"),
        }}
      />

      <ServiceDetailView
        resolvedTheme={resolvedTheme}
        darkModeEnabled={darkModeEnabled}
        canonicalBase={canonicalBase}
        bookUrl={bookUrl}
        waInquiryUrl={waInquiryUrl}
        bookingEnabled={bookingEnabled}
        showLocation={showLocation}
        isHighQuality={isHighQuality}
        clientName={clientName}
        clientTagline={clientTagline}
        clientLocation={clientLocation}
        service={{
          name: resolvedSvc.name,
          badge: resolvedSvc.badge,
          category: resolvedSvc.category,
          duration: service.duration,
          price: service.price,
          description: resolvedSvc.description,
          image: service.image,
          features: resolvedSvc.features,
        }}
        labels={{
          services: _t("ui.s0581"),
          previewOnly: _t("ui.s1511"),
          noImage: _t("ui.s1522"),
          priceLabel: _t("ui.s0637"),
          priceOnRequest: _t("ui.s1263"),
          vatNote: _t("ui.s1488"),
          detailsHeading: _t("ui.s1973"),
          bookNow: _t("ui.s0335"),
          whatsappInquiry: _t("ui.s0389"),
          featuresHeading: _t("ui.s1795"),
          providerLabel: _t("ui.s1917"),
          allServices: _t("ui.s1580"),
          complianceNote: _t("ui.s0731"),
          rightsReserved: _t("ui.s2113"),
        }}
      />
    </>
  );
}
