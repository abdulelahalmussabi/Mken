"use client";

import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useOccasion, visitorMarketingKicker, tenantSafeCopy } from "@/context/OccasionContext";
import { OccasionSymbolsStrip } from "@/components/occasions/OccasionSymbolsStrip";
import { isolateTenantHref } from "@/lib/mken/tenant-host";
import {
  localizeKnownStorefrontCta,
  useStorefront,
  type StorefrontServiceOption,
} from "@/components/storefront/StorefrontFrame";
import { ServiceCard } from "@/components/storefront/StorefrontSitePage";
import { resolveFeaturedServices } from "@/lib/mken/pages";
import { isBookingCtaHref } from "@/lib/mken/booking-slots";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import { isAdLive, liveAds, type SecondaryAd } from "@/lib/mken/appearance";
import { hasVerifiedRating } from "@/lib/mken/tenant-health";
import dynamic from "next/dynamic";
import { CalendarCheck, Clock, MapPin, Sparkles, Star } from "lucide-react";
import { HeroMedia } from "@/components/storefront/HeroMedia";
import { FullBleedHero } from "@/components/storefront/FullBleedHero";
import { HomeGalleryPreview } from "@/components/storefront/HomeGalleryPreview";
import { Reveal } from "@/components/storefront/Reveal";
import {
  isFullBleedHero,
  promoBannerClass,
  promoCouponClass,
  promoCtaClass,
} from "@/lib/mken/hero-presentation";
import { hexToRgba, readableAccentOnSurface, resolveTenantTheme } from "@/lib/mken/theme";
import { REVEAL_STAGGER } from "@/lib/mken/storefront-reveal";
import { useLanguage } from "@/context/LanguageContext";

const TenantLocationSection = dynamic(
  () => import("@/components/storefront/TenantLocationSection").then((mod) => mod.TenantLocationSection)
);
const TenantStatsStrip = dynamic(
  () => import("@/components/storefront/AnimatedStatValue").then((mod) => mod.TenantStatsStrip)
);

function adToServiceOption(
  ad: SecondaryAd,
  fallbacks: { badge: string; price: string }
): StorefrontServiceOption {
  return {
    id: ad.id,
    name: ad.title,
    badge: ad.badge || fallbacks.badge,
    price: ad.price || fallbacks.price,
    features: ad.features || [],
    image: ad.image,
    description: ad.text,
  };
}

export default function SubscriberStorefrontPage() {
  const { locale, t: _t } = useLanguage();
  const { copyCoupon, occasionDetails, activeOccasion } = useOccasion();
  const {
    slug,
    storeInfo,
    storeClient,
    appearance,
    pages,
    tenantTranslations,
    currentServices,
    accentColor,
    theme,
    isCommerce,
    isHotel,
    isSalon,
    href,
    openBooking,
    whatsappHref,
    whatsappEnabled,
    showLocation,
    bookingEnabled,
  } = useStorefront();
  const [selectedCategory, setSelectedCategory] = useState("all");
  const servicesPageOn = pages.enabled.services;
  const featuredIds = pages.home.featuredServiceIds;
  const featured =
    featuredIds.length > 0
      ? resolveFeaturedServices(currentServices, featuredIds)
      : currentServices.slice(0, 4);
  const gridServices = servicesPageOn
    ? featured
    : selectedCategory === "all"
      ? currentServices
      : currentServices.filter((srv) => srv.id === selectedCategory);
  const rawServicesHeading = appearance?.interfaceCopy?.servicesHeading?.trim() || "";
  const servicesHeading =
    rawServicesHeading &&
    !(
      locale === "en" &&
      (rawServicesHeading === "الخدمات المتوفرة" ||
        rawServicesHeading === "المنتجات والخدمات التجارية" ||
        rawServicesHeading === "خيارات الإقامة والخدمات")
    )
      ? rawServicesHeading
      : isCommerce
        ? _t("storefront.services.headingCommerce")
        : isHotel
          ? _t("storefront.services.headingHotel")
          : _t("storefront.services.headingDefault");
  const servicesIntro =
    appearance?.interfaceCopy?.servicesIntro ||
    (isCommerce
      ? _t("storefront.services.introCommerce")
      : isHotel
        ? _t("storefront.services.introHotel")
        : _t("storefront.services.introDefault"));
  const primaryCta = localizeKnownStorefrontCta(pages.home.ctaLabel, {
    isCommerce,
    isHotel,
    locale,
    t: _t,
  });
  const secondaryAds = liveAds(appearance?.ads?.secondary || []);
  const adFallbacks = {
    badge: _t("storefront.services.badgeBooking"),
    price: _t("storefront.services.priceOnRequest"),
  };
  const verifiedRating = hasVerifiedRating(storeInfo.rating, storeInfo.reviewsCount);
  const stats =
    pages.home.stats.length > 0
      ? pages.home.stats
      : verifiedRating.valid && verifiedRating.ratingNum !== null && verifiedRating.countNum !== null
        ? [
            { label: _t("storefront.stats.rating"), value: verifiedRating.ratingNum.toFixed(1) },
            { label: _t("storefront.stats.reviews"), value: String(verifiedRating.countNum) },
          ]
        : [];
  const ctaHref = pages.home.ctaHref ? isolateTenantHref(pages.home.ctaHref, slug) : "";
  const showCardCustomCta = Boolean(ctaHref && (bookingEnabled || !isBookingCtaHref(ctaHref)));
  const showCardBookingModalCta = !ctaHref && bookingEnabled;
  const hasCardHeroCtas = showCardCustomCta || showCardBookingModalCta || bookingEnabled || Boolean(whatsappHref);

  const primaryAd = appearance?.ads?.primary;
  const promoTitle = tenantSafeCopy(primaryAd?.title || "");
  const promoText = tenantSafeCopy(primaryAd?.text || "");
  const promoCoupon = tenantSafeCopy(primaryAd?.couponCode || "");
  const showPromo = Boolean(
    (primaryAd
      ? isAdLive(primaryAd) && (promoTitle || promoText || promoCoupon)
      : storeInfo.discountEnabled && (promoTitle || promoText || promoCoupon))
  );
  const heroKicker = visitorMarketingKicker({
    activeOccasion,
    shortName: occasionDetails.shortName,
    slogan: occasionDetails.slogan,
    promoTitle,
    isHotel,
    isCommerce,
    isSalon,
    locale,
    whatsappEnabled,
  });
  const fullBleed = isFullBleedHero({
    heroStyle: pages.home.heroStyle,
    heroVideoAsBackground: pages.home.heroVideoAsBackground,
    isHome: true,
    heroVideoUrl: pages.home.heroVideoUrl,
    heroPosterUrl: pages.home.heroPosterUrl,
    heroVideoMobileUrl: pages.home.heroVideoMobileUrl,
    heroImage: storeInfo.heroImage,
  });

  const resolvedTheme = theme ?? resolveTenantTheme({ fallbackPrimary: accentColor });
  const hasBrandColors = resolvedTheme.hasBrandColors;
  const isDarkStorefront = resolvedTheme.isDark;
  const primaryBg = hasBrandColors ? "var(--tenant-primary)" : accentColor || "var(--primary-accent)";
  const primaryFg = hasBrandColors ? "var(--tenant-primary-fg)" : "#ffffff";
  const heroOverlayAccent = readableAccentOnSurface(resolvedTheme.accentColor, "#101114");
  const surfaceReadableAccent = readableAccentOnSurface(
    resolvedTheme.accentColor,
    resolvedTheme.surfaceColor
  );
  const locationPillReadableAccent = readableAccentOnSurface(
    resolvedTheme.accentColor,
    isDarkStorefront ? "#27272a" : "#f1f5f9"
  );
  const bgReadablePrimary = readableAccentOnSurface(
    accentColor,
    resolvedTheme.backgroundColor
  );

  const promoBanner = (glass: boolean) =>
    showPromo ? (
      <div
        data-promo={glass ? "glass" : "solid"}
        className={promoBannerClass(glass)}
        style={
          !glass && hasBrandColors
            ? {
                backgroundColor: "var(--tenant-secondary)",
                color: "var(--tenant-secondary-fg)",
                borderColor: "transparent",
              }
            : undefined
        }
      >
        <Sparkles
          className={`w-4 h-4 shrink-0 ${glass ? "text-amber-200" : "text-amber-600 dark:text-amber-400"}`}
          style={
            !glass && hasBrandColors
              ? { color: "var(--tenant-secondary-fg)" }
              : glass && hasBrandColors
                ? { color: heroOverlayAccent }
                : undefined
          }
        />
        <span className="font-extrabold">
          {promoTitle || occasionDetails.slogan}
          {(promoText || occasionDetails.discountText) ? (
            <>
              {" "}
              — <span className="font-normal opacity-90">{promoText || occasionDetails.discountText}</span>
            </>
          ) : null}
        </span>
        {(promoCoupon || occasionDetails.couponCode) && (
          <button
            type="button"
            onClick={() => copyCoupon(promoCoupon || occasionDetails.couponCode)}
            className={promoCouponClass(glass)}
            style={
              !glass && hasBrandColors
                ? {
                    backgroundColor: hexToRgba(resolvedTheme.secondaryFg, 0.14),
                    color: resolvedTheme.secondaryFg,
                    borderColor: hexToRgba(resolvedTheme.secondaryFg, 0.3),
                  }
                : undefined
            }
            title={_t("ui.s0820")}
          >
            <span>{_t("ui.s1701")}</span>
            <strong className="font-mono font-black">{promoCoupon || occasionDetails.couponCode}</strong>
          </button>
        )}
        {appearance?.ads?.primary?.ctaLabel && appearance.ads.primary.ctaHref && (
          <a
            href={isolateTenantHref(appearance.ads.primary.ctaHref, slug)}
            className={promoCtaClass(glass)}
            style={!glass && hasBrandColors ? { color: resolvedTheme.secondaryFg } : undefined}
          >
            {appearance.ads.primary.ctaLabel}
          </a>
        )}
      </div>
    ) : null;

  return (
    <>
      {fullBleed ? null : promoBanner(false)}

      {fullBleed ? (
        <FullBleedHero
          name={storeInfo.name}
          tagline={storeInfo.tagline}
          subtitle={storeInfo.subtitle}
          location={storeInfo.location}
          kicker={heroKicker}
          accentColor={accentColor}
          primaryFg={primaryFg}
          secondaryColor={resolvedTheme.secondaryColor}
          secondaryFg={resolvedTheme.secondaryFg}
          accentHighlightColor={heroOverlayAccent}
          hasBrandColors={hasBrandColors}
          primaryCta={primaryCta}
          ctaHref={ctaHref}
          bookHref={`/book?tenant=${slug}`}
          whatsappHref={whatsappHref}
          onBook={() => openBooking()}
          showLocation={showLocation}
          bookingEnabled={bookingEnabled}
          ratingLabel={
            verifiedRating.valid && verifiedRating.ratingNum !== null && verifiedRating.countNum !== null
              ? `${verifiedRating.ratingNum.toFixed(1)} (${verifiedRating.countNum})`
              : null
          }
          sectionClassName="storefront-hero-fullbleed relative z-0 isolate flex min-h-[70vh] md:min-h-[82vh] flex-col bg-slate-950 text-white"
          scrimClassName="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/45 to-black/30"
          promo={promoBanner(true)}
          filters={
            !servicesPageOn ? (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                    selectedCategory === "all"
                      ? "bg-white text-slate-950 border-transparent shadow-sm"
                      : "bg-white/10 text-white border-white/25 hover:bg-white/20"
                  }`}
                  style={
                    selectedCategory === "all" && hasBrandColors
                      ? {
                          backgroundColor: "var(--tenant-secondary)",
                          color: "var(--tenant-secondary-fg)",
                          borderColor: "transparent",
                        }
                      : undefined
                  }
                >
                  {_t("ui.s0582")}
                </button>
                {currentServices.map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => setSelectedCategory(srv.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      selectedCategory === srv.id
                        ? "bg-white text-slate-950 border-transparent shadow-sm"
                        : "bg-white/10 text-white border-white/25 hover:bg-white/20"
                    }`}
                    style={
                      selectedCategory === srv.id && hasBrandColors
                        ? {
                            backgroundColor: "var(--tenant-secondary)",
                            color: "var(--tenant-secondary-fg)",
                            borderColor: "transparent",
                          }
                        : undefined
                    }
                  >
                    {srv.badge}
                  </button>
                ))}
              </div>
            ) : null
          }
          media={
            <HeroMedia
              variant="fullbleed"
              heroVideoUrl={pages.home.heroVideoUrl}
              heroPosterUrl={pages.home.heroPosterUrl}
              heroVideoMobileUrl={pages.home.heroVideoMobileUrl}
              heroImage={storeInfo.heroImage}
              alt={storeInfo.name}
            />
          }
        />
      ) : null}

      {fullBleed ? null : (
      <section id="hero" className="relative overflow-hidden pt-12 pb-20 border-b border-line bg-background">
        {/* Dynamic Multi-Layered Ambient Mesh Background Orbs */}
        <div
          className="ambient-glow-orb-primary -top-24 right-1/4 -z-10 opacity-60"
          style={{ background: `radial-gradient(circle, ${accentColor}40 0%, transparent 70%)` }}
        />
        <div
          className="ambient-glow-orb-secondary top-1/3 left-6 -z-10 opacity-45"
          style={{
            background: `radial-gradient(circle, ${hasBrandColors ? resolvedTheme.secondaryColor : accentColor}25 0%, transparent 70%)`,
          }}
        />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6 text-start">
              <div
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/80 dark:bg-[#141417]/80 backdrop-blur-xl border border-slate-200/80 dark:border-white/10 text-slate-800 dark:text-zinc-200 text-xs font-bold shadow-xs"
                style={
                  isDarkStorefront
                    ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
                    : undefined
                }
              >
                <Sparkles
                  className="w-4 h-4 text-amber-500"
                  style={hasBrandColors ? { color: surfaceReadableAccent } : undefined}
                />
                <span>{heroKicker}</span>
              </div>
              <OccasionSymbolsStrip />
              <div className="space-y-2">
                <h2 className="text-3xl sm:text-5xl font-black text-slate-900 dark:text-white leading-tight tracking-tight">{storeInfo.name}</h2>
                <p
                  className="text-lg sm:text-2xl font-bold bg-clip-text text-transparent leading-snug"
                  style={{ backgroundImage: `linear-gradient(135deg, var(--foreground) 0%, ${bgReadablePrimary} 100%)` }}
                >
                  {storeInfo.tagline}
                </p>
              </div>
              <p className="text-base sm:text-lg text-slate-600 dark:text-zinc-400 leading-relaxed">{storeInfo.subtitle}</p>
              {!servicesPageOn ? (
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                    className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      selectedCategory === "all"
                        ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent shadow-sm"
                        : "bg-white/80 dark:bg-[#141417] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-white/10 hover:border-slate-300"
                    }`}
                    style={
                      selectedCategory === "all" && hasBrandColors
                        ? {
                            backgroundColor: "var(--tenant-secondary)",
                            color: "var(--tenant-secondary-fg)",
                            borderColor: "transparent",
                          }
                        : undefined
                    }
                  >
                    {_t("ui.s0582")}
                  </button>
                  {currentServices.map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => setSelectedCategory(srv.id)}
                      className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                        selectedCategory === srv.id
                          ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent shadow-sm"
                          : "bg-white/80 dark:bg-[#141417] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-white/10 hover:border-slate-300"
                      }`}
                      style={
                        selectedCategory === srv.id && hasBrandColors
                          ? {
                              backgroundColor: "var(--tenant-secondary)",
                              color: "var(--tenant-secondary-fg)",
                              borderColor: "transparent",
                            }
                          : undefined
                      }
                    >
                      {srv.badge}
                    </button>
                  ))}
                </div>
              ) : null}
              {hasCardHeroCtas ? (
                <div className="flex flex-wrap items-center gap-4 pt-4">
                  {showCardCustomCta ? (
                    <a
                      href={ctaHref}
                      className="px-7 py-4 font-extrabold text-base rounded-2xl shadow-xl ring-1 ring-white/20 flex items-center gap-2 transition-transform hover:scale-105 active:scale-95"
                      style={{ backgroundColor: primaryBg, color: primaryFg }}
                    >
                      <CalendarCheck className="w-5 h-5" />
                      {primaryCta}
                    </a>
                  ) : showCardBookingModalCta ? (
                    <button
                      type="button"
                      onClick={() => openBooking()}
                      className="px-7 py-4 font-extrabold text-base rounded-2xl shadow-xl ring-1 ring-white/20 flex items-center gap-2 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
                      style={{ backgroundColor: primaryBg, color: primaryFg }}
                    >
                      <CalendarCheck className="w-5 h-5" />
                      {primaryCta}
                    </button>
                  ) : null}
                  {bookingEnabled ? (
                    <Link
                      href={`/book?tenant=${slug}` as Route}
                      className="px-6 py-4 bg-white/90 dark:bg-[#141417] hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-900 dark:text-white border border-slate-200 dark:border-white/10 font-bold text-base rounded-2xl flex items-center gap-2 shadow-xs transition-colors backdrop-blur-xl"
                      style={
                        isDarkStorefront
                          ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
                          : undefined
                      }
                    >
                      <Clock
                        className="w-5 h-5 text-amber-500"
                        style={hasBrandColors ? { color: surfaceReadableAccent } : undefined}
                      />
                      {_t("ui.s0332")}
                    </Link>
                  ) : null}
                  {whatsappHref ? <WhatsappCta href={whatsappHref} size="lg" /> : null}
                </div>
              ) : null}
            </div>
            <div className="lg:col-span-5">
              <div
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
                  e.currentTarget.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
                }}
                className="relative rounded-3xl overflow-hidden bg-white/90 dark:bg-[#141417]/85 backdrop-blur-2xl border-t border-emerald-400/35 border-x border-b border-slate-200/80 dark:border-white/10 shadow-2xl shadow-slate-900/[0.04] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.95)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.15)] p-4 space-y-4 spotlight-card"
                style={{
                  ...(isDarkStorefront || resolvedTheme.hasCustomSurface
                    ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
                    : {}),
                  borderTopColor: `${accentColor}55`,
                  "--spotlight-color": `${accentColor}18`,
                } as React.CSSProperties}
              >
                <HeroMedia
                  heroVideoUrl={pages.home.heroVideoUrl}
                  heroPosterUrl={pages.home.heroPosterUrl}
                  heroVideoMobileUrl={pages.home.heroVideoMobileUrl}
                  heroImage={storeInfo.heroImage}
                  alt={storeInfo.name}
                />
                <div className="space-y-3 text-start p-2 relative z-10">
                  {(verifiedRating.valid && verifiedRating.ratingNum !== null && verifiedRating.countNum !== null) || showLocation ? (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      {verifiedRating.valid && verifiedRating.ratingNum !== null && verifiedRating.countNum !== null ? (
                        <span className="text-xs font-bold px-3 py-1 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 rounded-full border border-amber-200 dark:border-amber-800/60 flex items-center gap-1">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          {verifiedRating.ratingNum.toFixed(1)} ({verifiedRating.countNum})
                        </span>
                      ) : null}
                      {showLocation ? (
                        <a
                          href="#tenant-locations"
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-900 dark:text-zinc-100 rounded-full border border-slate-200 dark:border-white/10 text-xs font-bold transition-all shadow-xs cursor-pointer group"
                          title={_t("ui.s0496")}
                        >
                          <MapPin
                            className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 group-hover:scale-110 transition-transform"
                            style={hasBrandColors ? { color: locationPillReadableAccent } : undefined}
                          />
                          <span>{storeInfo.location.split(/[-–,]/)[0]?.trim() || _t("ui.s1953")}</span>
                          <span className="text-[10px] text-slate-700 dark:text-zinc-300 font-normal">{_t("ui.s0060")}</span>
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">{storeInfo.name} {_t("ui.s0011")}</h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{storeInfo.subtitle || storeInfo.tagline}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      <TenantStatsStrip stats={stats} accentColor={accentColor} />

      {pages.home.partners.length > 0 ? (
        <Reveal className="pb-6 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="text-center text-xs text-slate-500 dark:text-zinc-400 mb-4">{_t("ui.s1491")}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {pages.home.partners.map((item, index) => (
              <Reveal key={item.name} delay={index * REVEAL_STAGGER} className="px-4 py-2 rounded-full bg-white dark:bg-[#141417] border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-800 dark:text-zinc-200 shadow-xs">
                {item.image ? <img src={item.image} alt={item.name} loading="lazy" decoding="async" className="h-8 inline-block me-2 rounded" /> : null}
                {item.name}
              </Reveal>
            ))}
          </div>
        </Reveal>
      ) : null}

      {secondaryAds.length > 0 || gridServices.length > 0 ? (
        <section id="services" className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full space-y-10">
          <Reveal className="text-center space-y-3 max-w-2xl mx-auto">
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white leading-[1.35]">{servicesHeading}</h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">{servicesIntro}</p>
          </Reveal>
          {secondaryAds.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-8">
              {secondaryAds.map((ad, index) => (
                <Reveal key={ad.id} delay={index * REVEAL_STAGGER} className="h-full">
                  <ServiceCard
                    srv={adToServiceOption(ad, adFallbacks)}
                    accentColor={accentColor}
                    showPrice={pages.services.showPrices}
                    bookLabel={
                      ad.ctaLabel && !(locale === "en" && ad.ctaLabel.trim() === "احجز هذه الخدمة الآن")
                        ? ad.ctaLabel
                        : _t("ui.s0335")
                    }
                    showBookButton={bookingEnabled}
                    onBook={bookingEnabled ? () => openBooking(adToServiceOption(ad, adFallbacks)) : undefined}
                  />
                </Reveal>
              ))}
            </div>
          ) : null}
          {gridServices.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
              {gridServices.map((srv, index) => (
                <Reveal key={srv.id} delay={((secondaryAds.length + index) % 3) * REVEAL_STAGGER} className="h-full">
                  <ServiceCard
                    srv={srv}
                    accentColor={accentColor}
                    showPrice={pages.services.showPrices}
                    detailsHref={servicesPageOn ? `${href("services")}` : undefined}
                    showBookButton={bookingEnabled}
                    onBook={bookingEnabled ? () => openBooking(srv) : undefined}
                  />
                </Reveal>
              ))}
            </div>
          ) : null}
          {appearance?.interfaceCopy?.servicesFooter && !servicesPageOn ? (
            <Reveal delay={0.16}>
              <p className="text-center text-sm text-slate-600 dark:text-zinc-400 max-w-2xl mx-auto leading-relaxed">
                {appearance.interfaceCopy.servicesFooter}
              </p>
            </Reveal>
          ) : null}
        </section>
      ) : null}

      <HomeGalleryPreview
        pages={pages}
        workHref={href("work")}
        storeName={storeInfo.name}
        accentColor={bgReadablePrimary}
        translations={tenantTranslations}
      />

      {showLocation ? <TenantLocationSection /> : null}
    </>
  );
}
