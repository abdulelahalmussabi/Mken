"use client";

import React from "react";
import { Globe } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { LOCALE_META, type Locale } from "@/lib/i18n";

export interface LanguageSwitcherProps {
  variant?: "header" | "compact" | "pill" | "light" | "overlay";
  iconOnlyOnMobile?: boolean;
  className?: string;
}

export function LanguageSwitcher({
  variant = "header",
  iconOnlyOnMobile = false,
  className = "",
}: LanguageSwitcherProps) {
  const { locale, allowedLocales, setLocale, toggleLocale, t } = useLanguage();

  // If a merchant restricted their storefront to a single language, hide the switcher.
  if (allowedLocales.length <= 1) return null;

  const sizeStyles = iconOnlyOnMobile
    ? variant === "compact"
      ? "w-10 h-10 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 justify-center shrink-0 rounded-xl sm:rounded-lg"
      : variant === "pill"
        ? "w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 justify-center shrink-0 rounded-full"
        : variant === "overlay"
          ? "w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 justify-center shrink-0 rounded-xl sm:rounded-full"
          : variant === "light"
            ? "w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 justify-center shrink-0 rounded-xl"
            : "w-10 h-10 sm:w-auto sm:h-auto sm:px-3 sm:py-2 justify-center shrink-0 rounded-xl"
    : variant === "compact"
      ? "px-2.5 py-1.5 rounded-lg"
      : variant === "pill" || variant === "overlay"
        ? "px-3 py-1.5 rounded-full"
        : variant === "light"
          ? "px-3 py-1.5 rounded-xl"
          : "px-3 py-2 rounded-xl";

  const surfaceStyles =
    variant === "compact"
      ? "border border-line bg-surface/80 text-foreground hover:bg-surface-2"
      : variant === "pill"
        ? "border border-white/15 bg-white/10 text-white hover:bg-white/20 backdrop-blur-md"
        : variant === "overlay"
          ? "border border-white/30 bg-slate-950/55 text-white hover:bg-slate-950/75 hover:border-white/50 backdrop-blur-md shadow-[0_2px_8px_rgba(0,0,0,0.35)]"
          : variant === "light"
            ? "border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
            : "border border-line bg-surface/90 text-foreground hover:bg-surface-2";

  const baseStyles = `inline-flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${sizeStyles} ${surfaceStyles}`;
  const iconTone = variant === "overlay" ? "opacity-100" : "opacity-80";
  const iconClass = iconOnlyOnMobile
    ? `w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 ${iconTone}`
    : `w-3.5 h-3.5 shrink-0 ${iconTone}`;

  // Extensible: when >2 languages are enabled, render a native select dropdown.
  if (allowedLocales.length > 2) {
    return (
      <label
        className={`${iconOnlyOnMobile ? "relative" : ""} ${baseStyles} ${className}`}
        data-testid="language-switcher"
        title={t("lang.label")}
      >
        <Globe className={iconClass} aria-hidden="true" />
        <span className="sr-only">{t("lang.label")}</span>
        <select
          aria-label={t("lang.label")}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className={
            iconOnlyOnMobile
              ? "absolute inset-0 opacity-0 sm:static sm:opacity-100 bg-transparent outline-none cursor-pointer text-current font-bold"
              : "bg-transparent outline-none cursor-pointer text-current font-bold"
          }
        >
          {allowedLocales.map((code) => (
            <option key={code} value={code} className="text-slate-900 bg-white">
              {LOCALE_META[code].nativeLabel}
            </option>
          ))}
        </select>
      </label>
    );
  }

  const nextLocale = allowedLocales.find((code) => code !== locale) ?? (locale === "ar" ? "en" : "ar");
  const nextMeta = LOCALE_META[nextLocale];

  return (
    <button
      type="button"
      onClick={toggleLocale}
      data-testid="language-switcher"
      aria-label={t("lang.switchAria")}
      title={t("lang.switchAria")}
      className={`${baseStyles} ${className}`}
    >
      <Globe className={iconClass} aria-hidden="true" />
      <span className={iconOnlyOnMobile ? "hidden sm:inline" : undefined}>{nextMeta.nativeLabel}</span>
    </button>
  );
}

export default LanguageSwitcher;
