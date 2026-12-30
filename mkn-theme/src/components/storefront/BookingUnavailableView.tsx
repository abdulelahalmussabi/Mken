"use client";

import React from "react";
import Link from "next/link";
import type { Route } from "next";
import { Building2, CalendarX2 } from "lucide-react";
import { BrandCutout } from "@/components/PlatformMark";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import { isUsableLogoSrc, resolveLogoRenderSrc } from "@/lib/mken/logo-crop";
import { useLanguage } from "@/context/LanguageContext";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import {
  adaptResolvedTenantTheme,
  getContrastTextColor,
  hexToRgba,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

export interface BookingUnavailableViewProps {
  tenantSlug?: string;
  tenantName: string;
  tenantLogo?: string;
  tenantTagline?: string;
  tenantHome: string;
  accentColor?: string;
  theme?: ResolvedTenantTheme | null;
  darkModeEnabled?: boolean;
  whatsappHref?: string;
}

export function BookingUnavailableView({
  tenantSlug = "",
  tenantName,
  tenantLogo = "",
  tenantTagline = "",
  tenantHome,
  accentColor = "#10B981",
  theme = null,
  darkModeEnabled = true,
  whatsappHref = "",
}: BookingUnavailableViewProps) {
  const { t } = useLanguage();
  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: theme?.defaultMode ?? theme?.mode ?? "light",
    darkEnabled: darkModeEnabled,
    active: Boolean(theme),
  });
  const effectiveTheme = theme ? adaptResolvedTenantTheme(theme, effectiveScheme) : null;
  const safeAccent = (effectiveTheme?.hasBrandColors ? effectiveTheme.primaryColor : accentColor) || "#10B981";
  const ctaFg = effectiveTheme?.hasBrandColors ? effectiveTheme.primaryFg : getContrastTextColor(safeAccent);
  const isDark = effectiveTheme ? effectiveTheme.isDark : effectiveScheme === "dark";
  const themeVars = effectiveTheme ? tenantThemeCssVars(effectiveTheme) : undefined;
  const homeAria = t("storefront.booking.homeLinkAria", { name: tenantName });

  return (
    <div
      data-storefront-theme={effectiveTheme?.mode ?? effectiveScheme}
      data-storefront-custom-bg={effectiveTheme?.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={effectiveTheme?.hasCustomSurface ? "true" : undefined}
      className={`min-h-screen flex flex-col bg-theme-main text-foreground font-sans transition-colors duration-500${isDark ? " dark" : ""}`}
      data-booking-unavailable="true"
      style={themeVars as React.CSSProperties | undefined}
    >
      <header
        className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-line"
        style={
          isDark && effectiveTheme
            ? {
                backgroundColor: hexToRgba(effectiveTheme.backgroundColor, 0.94),
                borderBottomColor: effectiveTheme.borderColor,
                color: effectiveTheme.textColor,
              }
            : undefined
        }
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={tenantHome as Route}
              aria-label={homeAria}
              className="flex items-center gap-3 group min-w-0"
            >
              {isUsableLogoSrc(tenantLogo) ? (
                <BrandCutout
                  src={resolveLogoRenderSrc(tenantLogo, tenantSlug)}
                  alt={tenantName}
                  className="h-11 sm:h-12 max-w-[4.75rem]"
                />
              ) : (
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-xl shadow-lg transition-transform group-hover:scale-105 shrink-0"
                  style={{ backgroundColor: safeAccent, color: ctaFg }}
                >
                  <Building2 className="w-5 h-5" />
                </div>
              )}
              <div className="flex flex-col text-start min-w-0">
                <span className="font-black text-lg sm:text-xl text-foreground leading-tight truncate">
                  {tenantName}
                </span>
                {tenantTagline ? (
                  <span className="text-xs text-muted truncate">{tenantTagline}</span>
                ) : null}
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              href={tenantHome as Route}
              className="px-4 py-2 bg-surface hover:bg-surface-2 text-foreground border border-line text-xs font-bold rounded-xl transition flex items-center gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>{t("storefront.booking.backToSite")}</span>
            </Link>
            {whatsappHref ? <WhatsappCta href={whatsappHref} size="sm" compactOnMobile /> : null}
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-md rounded-3xl bg-surface border border-line p-8 text-center space-y-5 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-surface-2 border border-line flex items-center justify-center mx-auto text-muted">
            <CalendarX2 className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground">
              {t("storefront.booking.unavailableTitle")}
            </h1>
            <p className="text-sm text-muted leading-relaxed">
              {t("storefront.booking.unavailableDesc")}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              href={tenantHome as Route}
              className="w-full sm:w-auto px-6 py-3 rounded-2xl font-extrabold text-sm shadow-lg transition-transform hover:scale-[1.02] active:scale-95"
              style={{ backgroundColor: safeAccent, color: ctaFg }}
            >
              {t("storefront.booking.backToSite")}
            </Link>
            {whatsappHref ? <WhatsappCta href={whatsappHref} size="md" /> : null}
          </div>
        </div>
      </main>
    </div>
  );
}
