"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { CalendarCheck, Clock, MapPin, Sparkles, Star } from "lucide-react";
import { OccasionSymbolsStrip } from "@/components/occasions/OccasionSymbolsStrip";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import { useLanguage } from "@/context/LanguageContext";
import { isBookingCtaHref } from "@/lib/mken/booking-slots";

export interface FullBleedHeroProps {
  name: string;
  tagline: string;
  subtitle: string;
  location: string;
  kicker: string;
  accentColor: string;
  primaryFg?: string;
  secondaryColor?: string;
  secondaryFg?: string;
  accentHighlightColor?: string;
  hasBrandColors?: boolean;
  primaryCta: string;
  ctaHref: string;
  bookHref: string;
  whatsappHref: string;
  onBook: () => void;
  showLocation?: boolean;
  bookingEnabled?: boolean;
  ratingLabel: string | null;
  promo: ReactNode;
  filters: ReactNode;
  media: ReactNode;
  sectionClassName: string;
  scrimClassName: string;
}

/**
 * Home hero for `heroStyle: "fullbleed"`. Media covers the viewport behind
 * the overlay header. Copy is immediate — no scroll-reveal on this section.
 */
export function FullBleedHero({
  name,
  tagline,
  subtitle,
  location,
  kicker,
  accentColor,
  primaryFg,
  accentHighlightColor,
  hasBrandColors = false,
  primaryCta,
  ctaHref,
  bookHref,
  whatsappHref,
  onBook,
  showLocation = true,
  bookingEnabled = true,
  ratingLabel,
  promo,
  filters,
  media,
  sectionClassName,
  scrimClassName,
}: FullBleedHeroProps) {
  const { t: _t } = useLanguage();
  const place = location.trim() || _t("storefront.location.ourLocations");
  const showCustomCta = Boolean(ctaHref && (bookingEnabled || !isBookingCtaHref(ctaHref)));
  const showBookingModalCta = !ctaHref && bookingEnabled;
  const hasAnyCta = showCustomCta || showBookingModalCta || bookingEnabled || Boolean(whatsappHref);
  const ctaBg = hasBrandColors ? "var(--tenant-primary)" : accentColor || "var(--primary-accent)";
  const ctaFg = primaryFg || (hasBrandColors ? "var(--tenant-primary-fg)" : "#ffffff");
  const iconAccentStyle = hasBrandColors && accentHighlightColor ? { color: accentHighlightColor } : undefined;

  return (
    <section
      id="hero"
      data-hero-style="fullbleed"
      className={sectionClassName}
    >
      {media}
      <div className={scrimClassName} aria-hidden="true" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/35" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-black/50 via-transparent to-transparent" />

      <div className="storefront-hero-fullbleed__content relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 sm:px-6 lg:px-8">
        {promo}
        <div className="mt-auto space-y-6 pt-8 text-start">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-black/35 px-4 py-2 text-xs font-bold text-white shadow-[0_8px_24px_rgba(0,0,0,0.28)] backdrop-blur-md">
            <Sparkles
              className="h-4 w-4 text-amber-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]"
              style={iconAccentStyle}
            />
            <span className="drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)]">{kicker}</span>
          </div>
          <OccasionSymbolsStrip />
          <div className="space-y-2">
            <h2 className="text-3xl font-black leading-tight tracking-tight text-white drop-shadow-[0_2px_16px_rgba(0,0,0,0.65)] sm:text-5xl lg:text-6xl">
              {name}
            </h2>
            <p className="text-lg font-bold leading-snug text-white/95 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)] sm:text-2xl">
              {tagline}
            </p>
          </div>
          {subtitle ? (
            <p className="max-w-2xl text-base leading-relaxed text-white/85 drop-shadow-[0_1px_6px_rgba(0,0,0,0.55)] sm:text-lg">
              {subtitle}
            </p>
          ) : null}
          {filters}
          {hasAnyCta ? (
            <div className="flex flex-wrap items-center gap-4 pt-2">
              {showCustomCta ? (
                <a
                  href={ctaHref}
                  className="flex items-center gap-2 rounded-2xl px-7 py-4 text-base font-extrabold shadow-xl ring-1 ring-white/25 transition-transform hover:scale-105 active:scale-95"
                  style={{ backgroundColor: ctaBg, color: ctaFg }}
                >
                  <CalendarCheck className="h-5 w-5" />
                  {primaryCta}
                </a>
              ) : showBookingModalCta ? (
                <button
                  type="button"
                  onClick={onBook}
                  className="flex cursor-pointer items-center gap-2 rounded-2xl px-7 py-4 text-base font-extrabold shadow-xl ring-1 ring-white/25 transition-transform hover:scale-105 active:scale-95"
                  style={{ backgroundColor: ctaBg, color: ctaFg }}
                >
                  <CalendarCheck className="h-5 w-5" />
                  {primaryCta}
                </button>
              ) : null}
              {bookingEnabled ? (
                <Link
                  href={bookHref as Route}
                  className="flex items-center gap-2 rounded-2xl border border-white/25 bg-white/15 px-6 py-4 text-base font-bold text-white shadow-xs backdrop-blur-xl transition-colors hover:bg-white/25"
                >
                  <Clock className="h-5 w-5 text-amber-200" style={iconAccentStyle} />
                  {_t("ui.s0332")}
                </Link>
              ) : null}
              {whatsappHref ? <WhatsappCta href={whatsappHref} size="lg" /> : null}
            </div>
          ) : null}
          {ratingLabel || showLocation ? (
            <div className="flex flex-wrap items-center gap-2">
              {ratingLabel ? (
                <span className="flex items-center gap-1 rounded-full border border-amber-200/40 bg-black/40 px-3 py-1 text-xs font-bold text-amber-100 backdrop-blur-md">
                  <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                  {ratingLabel}
                </span>
              ) : null}
              {showLocation ? (
                <a
                  href="#tenant-locations"
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/55 px-3 py-1 text-xs font-bold text-white shadow-xs backdrop-blur-md transition-colors hover:bg-black/70"
                >
                  <MapPin className="h-3.5 w-3.5 text-emerald-300" style={iconAccentStyle} />
                  <span>{place}</span>
                  <span className="text-[10px] font-normal text-white/95">{_t("ui.s0060")}</span>
                </a>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
