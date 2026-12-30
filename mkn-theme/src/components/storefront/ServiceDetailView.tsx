"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import type { Route } from "next";
import {
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  MessageCircle,
  ShieldCheck,
  Tag,
} from "lucide-react";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import {
  adaptResolvedTenantTheme,
  readableAccentOnSurface,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

export interface ServiceDetailViewProps {
  resolvedTheme: ResolvedTenantTheme;
  darkModeEnabled: boolean;
  canonicalBase: string;
  bookUrl: string;
  waInquiryUrl: string;
  bookingEnabled: boolean;
  showLocation: boolean;
  isHighQuality: boolean;
  clientName: string;
  clientTagline: string;
  clientLocation: string;
  service: {
    name: string;
    badge?: string;
    category?: string;
    duration?: string;
    price?: string;
    description?: string;
    image?: string;
    features?: string[];
  };
  labels: {
    services: string;
    previewOnly: string;
    noImage: string;
    priceLabel: string;
    priceOnRequest: string;
    vatNote: string;
    detailsHeading: string;
    bookNow: string;
    whatsappInquiry: string;
    featuresHeading: string;
    providerLabel: string;
    allServices: string;
    complianceNote: string;
    rightsReserved: string;
  };
}

export function ServiceDetailView({
  resolvedTheme,
  darkModeEnabled,
  canonicalBase,
  bookUrl,
  waInquiryUrl,
  bookingEnabled,
  showLocation,
  isHighQuality,
  clientName,
  clientTagline,
  clientLocation,
  service,
  labels,
}: ServiceDetailViewProps) {
  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: resolvedTheme.defaultMode ?? resolvedTheme.mode,
    darkEnabled: darkModeEnabled,
    active: true,
  });

  const activeTheme = useMemo(
    () => adaptResolvedTenantTheme(resolvedTheme, effectiveScheme),
    [resolvedTheme, effectiveScheme]
  );
  const themeCssVars = useMemo(() => tenantThemeCssVars(activeTheme), [activeTheme]);
  const accentColor = activeTheme.hasBrandColors ? activeTheme.primaryColor : "#f59e0b";
  const ctaFg = activeTheme.hasBrandColors ? activeTheme.primaryFg : "#0f172a";
  const readableAccent = readableAccentOnSurface(
    activeTheme.hasBrandColors
      ? activeTheme.accentColor
      : activeTheme.isDark
        ? "#fbbf24"
        : "#b45309",
    activeTheme.backgroundColor
  );

  return (
    <div
      data-storefront-theme={activeTheme.mode}
      data-storefront-custom-bg={activeTheme.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={activeTheme.hasCustomSurface ? "true" : undefined}
      className={`min-h-screen bg-theme-main text-foreground font-sans transition-colors duration-300${activeTheme.isDark ? " dark" : ""}`}
      style={themeCssVars as React.CSSProperties}
    >
      {/* Breadcrumbs */}
      <div className="border-b border-line bg-surface/80 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between text-xs text-muted">
          <nav className="flex items-center gap-2 min-w-0">
            <Link href={canonicalBase as Route} className="hover:text-foreground transition truncate">
              {clientName}
            </Link>
            <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180 text-muted/70 shrink-0" />
            <Link
              href={`${canonicalBase}/services` as Route}
              className="hover:text-foreground transition shrink-0"
            >
              {labels.services}
            </Link>
            <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180 text-muted/70 shrink-0" />
            <span className="text-foreground font-semibold truncate max-w-[200px] sm:max-w-none">
              {service.name}
            </span>
          </nav>

          {!isHighQuality ? (
            <span className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-full shrink-0">
              {labels.previewOnly}
            </span>
          ) : null}
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 py-8 md:py-12 space-y-10">
        {/* Hero Showcase */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start bg-surface border border-line rounded-3xl p-6 md:p-8 shadow-xl">
          <div className="md:col-span-5 rounded-2xl overflow-hidden bg-surface-2 border border-line relative aspect-video md:aspect-square flex items-center justify-center">
            {service.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={service.image}
                alt={service.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="text-center p-6 text-muted">
                <Tag className="w-12 h-12 mx-auto mb-2 opacity-40" />
                <p className="text-xs">{labels.noImage}</p>
              </div>
            )}
            {service.badge ? (
              <span
                className="absolute top-3 right-3 bg-surface/90 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-amber-800 dark:text-amber-300 border border-amber-500/30"
                style={
                  activeTheme.hasBrandColors
                    ? {
                        backgroundColor: "var(--tenant-secondary)",
                        color: "var(--tenant-secondary-fg)",
                        borderColor: "transparent",
                      }
                    : undefined
                }
              >
                {service.badge}
              </span>
            ) : null}
          </div>

          <div className="md:col-span-7 space-y-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {service.category ? (
                  <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 bg-sky-500/10 border border-sky-500/25 px-2.5 py-0.5 rounded-lg">
                    {service.category}
                  </span>
                ) : null}
                {service.duration ? (
                  <span className="text-[11px] text-muted bg-surface-2 border border-line px-2.5 py-0.5 rounded-lg inline-flex items-center gap-1">
                    <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    {service.duration}
                  </span>
                ) : null}
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-foreground">
                {service.name}
              </h1>
            </div>

            <div className="p-4 rounded-2xl bg-background border border-line flex items-center justify-between">
              <div>
                <span className="text-xs text-muted block">{labels.priceLabel}</span>
                <span
                  className="text-2xl font-black text-amber-700 dark:text-amber-400"
                  style={activeTheme.hasBrandColors ? { color: readableAccent } : undefined}
                >
                  {service.price || labels.priceOnRequest}
                </span>
              </div>
              <div className="text-end text-[11px] text-muted">
                <span>{labels.vatNote}</span>
              </div>
            </div>

            {service.description ? (
              <div className="space-y-2 text-sm text-foreground/85 leading-relaxed">
                <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
                  {labels.detailsHeading}
                </h2>
                <p>{service.description}</p>
              </div>
            ) : null}

            {bookingEnabled || waInquiryUrl ? (
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                {bookingEnabled ? (
                  <a
                    href={bookUrl}
                    className="flex-1 py-3.5 px-6 rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg hover:opacity-90 transition"
                    style={{ backgroundColor: accentColor, color: ctaFg }}
                  >
                    <CalendarCheck className="w-4 h-4" />
                    {labels.bookNow}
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
                    {labels.whatsappInquiry}
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* Service Features */}
        {service.features && service.features.length > 0 ? (
          <section className="bg-surface border border-line rounded-3xl p-6 md:p-8 space-y-4">
            <h3 className="text-base font-bold text-foreground flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              {labels.featuresHeading}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              {service.features.map((feat, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3.5 rounded-xl bg-background border border-line text-xs text-foreground/90"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>{feat}</span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Business Info */}
        <section className="bg-surface border border-line rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="text-xs text-muted">{labels.providerLabel}</span>
            <h4 className="text-base font-bold text-foreground">{clientName}</h4>
            {clientTagline ? <p className="text-xs text-muted">{clientTagline}</p> : null}
            {showLocation && clientLocation ? (
              <p className="text-xs text-muted flex items-center gap-1.5 mt-1">
                <MapPin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                {clientLocation}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <Link
              href={`${canonicalBase}/services` as Route}
              className="px-4 py-2.5 rounded-xl bg-surface-2 hover:bg-background text-xs font-semibold text-foreground border border-line transition"
            >
              {labels.allServices}
            </Link>
          </div>
        </section>

        {/* Compliance Footer */}
        <footer className="text-center pt-6 border-t border-line space-y-2 text-[11px] text-muted">
          <p className="flex items-center justify-center gap-1 text-muted">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            {labels.complianceNote}
          </p>
          <p>
            © {new Date().getFullYear()} {clientName} {labels.rightsReserved}
          </p>
        </footer>
      </main>
    </div>
  );
}
