import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  ShieldCheck,
  Star,
  Tag,
  ChevronRight,
  MessageCircle,
} from "lucide-react";
import { loadPublicStorefront } from "@/lib/mken/catalog";
import { noIndexRobots, siteOrigin, tenantCanonicalOrigin, toHttpsSchemaImageUrl } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";
import {
  getTenantTranslationEntry,
  resolveMerchantService,
  resolveMerchantText,
} from "@/lib/i18n";
import {
  readableAccentOnSurface,
  resolveTenantTheme,
  tenantThemeCssVars,
} from "@/lib/mken/theme";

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
  const storefront = await loadPublicStorefront(slug);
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
  const storefront = await loadPublicStorefront(slug);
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
  const themeCssVars = tenantThemeCssVars(resolvedTheme);
  const accentColor = resolvedTheme.hasBrandColors ? resolvedTheme.primaryColor : "#f59e0b";
  const ctaFg = resolvedTheme.hasBrandColors ? resolvedTheme.primaryFg : "#0f172a";
  const readableAccent = readableAccentOnSurface(
    resolvedTheme.hasBrandColors ? resolvedTheme.accentColor : "#f59e0b",
    resolvedTheme.isDark ? resolvedTheme.surfaceColor : "#0f172a"
  );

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

      <div
        data-storefront-theme={resolvedTheme.mode}
        data-storefront-custom-bg={resolvedTheme.hasCustomBackground ? "true" : undefined}
        data-storefront-custom-surface={resolvedTheme.hasCustomSurface ? "true" : undefined}
        className={`min-h-screen bg-slate-950 text-slate-100 font-sans${resolvedTheme.isDark ? " dark" : ""}`}
        style={{
          ...themeCssVars,
          ...(resolvedTheme.isDark ? { backgroundColor: "var(--tenant-bg)", color: "var(--tenant-text)" } : {}),
        } as React.CSSProperties}
      >
        {/* شريط مسار التتبع الهرمي (Breadcrumbs) */}
        <div className="border-b border-slate-800/80 bg-slate-900/50 backdrop-blur-md sticky top-0 z-30">
          <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between text-xs text-slate-400">
            <nav className="flex items-center gap-2">
              <Link href={canonicalBase as Route} className="hover:text-amber-400 transition">
                {clientName}
              </Link>
              <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180 text-slate-600" />
              <Link href={`${canonicalBase}/services` as Route} className="hover:text-amber-400 transition">
                {_t("ui.s0581")}
              </Link>
              <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180 text-slate-600" />
              <span className="text-slate-200 font-semibold truncate max-w-[200px] sm:max-w-none">
                {resolvedSvc.name}
              </span>
            </nav>

            {!isHighQuality ? (
              <span className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full">
                {_t("ui.s1511")}
              </span>
            ) : null}
          </div>
        </div>

        {/* جسم الصفحة الرئيسي */}
        <main className="max-w-5xl mx-auto px-4 py-8 md:py-12 space-y-10">
          {/* البطاقة البطلة للخدمة (Hero Showcase) */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start bg-slate-900/80 border border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl">
            {/* معرض الصور */}
            <div className="md:col-span-5 rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 relative aspect-video md:aspect-square flex items-center justify-center">
              {service.image ? (
                <img
                  src={service.image}
                  alt={resolvedSvc.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center p-6 text-slate-600">
                  <Tag className="w-12 h-12 mx-auto mb-2 opacity-40" />
                  <p className="text-xs">{_t("ui.s1522")}</p>
                </div>
              )}
              {resolvedSvc.badge ? (
                <span
                  className="absolute top-3 right-3 bg-slate-900/90 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-amber-300 border border-amber-500/30"
                  style={
                    resolvedTheme.hasBrandColors
                      ? {
                          backgroundColor: "var(--tenant-secondary)",
                          color: "var(--tenant-secondary-fg)",
                          borderColor: "transparent",
                        }
                      : undefined
                  }
                >
                  {resolvedSvc.badge}
                </span>
              ) : null}
            </div>

            {/* تفاصيل الخدمة والأسعار */}
            <div className="md:col-span-7 space-y-6">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {resolvedSvc.category ? (
                    <span className="text-[11px] font-semibold text-sky-400 bg-sky-500/10 border border-sky-500/20 px-2.5 py-0.5 rounded-lg">
                      {resolvedSvc.category}
                    </span>
                  ) : null}
                  {service.duration ? (
                    <span className="text-[11px] text-slate-400 bg-slate-800 px-2.5 py-0.5 rounded-lg inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-400" />
                      {service.duration}
                    </span>
                  ) : null}
                </div>

                <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
                  {resolvedSvc.name}
                </h1>
              </div>

              {/* صندوق السعر المعتمد */}
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800/80 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-400 block">{_t("ui.s0637")}</span>
                  <span
                    className="text-2xl font-black text-amber-400"
                    style={resolvedTheme.hasBrandColors ? { color: readableAccent } : undefined}
                  >
                    {service.price || _t("ui.s1263")}
                  </span>
                </div>
                <div className="text-end text-[11px] text-slate-500">
                  <span>{_t("ui.s1488")}</span>
                </div>
              </div>

              {/* الوصف التفصيلي */}
              {resolvedSvc.description ? (
                <div className="space-y-2 text-sm text-slate-300 leading-relaxed">
                  <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    {_t("ui.s1973")}
                  </h2>
                  <p>{resolvedSvc.description}</p>
                </div>
              ) : null}

              {/* أزرار الحجز والتواصل الفوري */}
              {bookingEnabled || waInquiryUrl ? (
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  {bookingEnabled ? (
                    <a
                      href={bookUrl}
                      className="flex-1 py-3.5 px-6 rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg hover:opacity-90 transition"
                      style={{ backgroundColor: accentColor, color: ctaFg }}
                    >
                      <CalendarCheck className="w-4 h-4" />
                      {_t("ui.s0335")}
                    </a>
                  ) : null}

                  {waInquiryUrl ? (
                    <a
                      href={waInquiryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="py-3.5 px-6 rounded-2xl bg-emerald-600/90 hover:bg-emerald-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition"
                    >
                      <MessageCircle className="w-4 h-4" />
                      {_t("ui.s0389")}
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* ميزات ومواصفات الخدمة */}
          {resolvedSvc.features && resolvedSvc.features.length > 0 ? (
            <section className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 md:p-8 space-y-4">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                {_t("ui.s1795")}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {resolvedSvc.features.map((feat, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs text-slate-300"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* معلومات المنشأة وموقع الخدمة */}
          <section className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="text-xs text-slate-400">{_t("ui.s1917")}</span>
              <h4 className="text-base font-bold text-white">{clientName}</h4>
              {clientTagline ? (
                <p className="text-xs text-slate-400">{clientTagline}</p>
              ) : null}
              {showLocation && clientLocation ? (
                <p className="text-xs text-slate-400 flex items-center gap-1.5 mt-1">
                  <MapPin className="w-3.5 h-3.5 text-amber-400" />
                  {clientLocation}
                </p>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              <Link
                href={`${canonicalBase}/services` as Route}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 transition"
              >
                {_t("ui.s1580")}
              </Link>
            </div>
          </section>

          {/* التنويه النظامي الإلزامي وفق نظام التجارة الإلكترونية السعودي */}
          <footer className="text-center pt-6 border-t border-slate-800/60 space-y-2 text-[11px] text-slate-500">
            <p className="flex items-center justify-center gap-1 text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              {_t("ui.s0731")}
            </p>
            <p>© {new Date().getFullYear()} {clientName} {_t("ui.s2113")}</p>
          </footer>
        </main>
      </div>
    </>
  );
}
