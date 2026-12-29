"use client";

import React from "react";
import { Globe } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { LOCALE_META, type Locale } from "@/lib/i18n";

export interface LanguageSwitcherProps {
  variant?: "header" | "compact" | "pill" | "light";
  iconOnlyOnMobile?: boolean;
  tightMobile?: boolean;
  className?: string;
}

export function LanguageSwitcher({
  variant = "header",
  iconOnlyOnMobile = false,
  tightMobile = false,
  className = "",
}: LanguageSwitcherProps) {
  const { locale, allowedLocales, setLocale, toggleLocale, t } = useLanguage();

  // If a merchant restricted their storefront to a single language, hide the switcher.
  if (allowedLocales.length <= 1) return null;

  const mobileBox = tightMobile ? "w-8 h-9" : "w-10 h-10";
  const sizeStyles = iconOnlyOnMobile
    ? variant === "compact"
      ? `${mobileBox} sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 justify-center shrink-0 rounded-xl sm:rounded-lg`
      : variant === "pill"
        ? `${mobileBox} sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 justify-center shrink-0 rounded-full`
        : variant === "light"
          ? `${mobileBox} sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 justify-center shrink-0 rounded-xl`
          : `${mobileBox} sm:w-auto sm:h-auto sm:px-3 sm:py-2 justify-center shrink-0 rounded-xl`
    : variant === "compact"
      ? "px-2.5 py-1.5 rounded-lg"
      : variant === "pill"
        ? "px-3 py-1.5 rounded-full"
        : variant === "light"
          ? "px-3 py-1.5 rounded-xl"
          : "px-3 py-2 rounded-xl";

  const surfaceStyles =
    variant === "compact"
      ? "border border-line bg-surface/80 text-foreground hover:bg-surface-2"
      : variant === "pill"
        ? "border border-white/15 bg-white/10 text-white hover:bg-white/20 backdrop-blur-md"
        : variant === "light"
          ? "border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
          : "border border-line bg-surface/90 text-foreground hover:bg-surface-2";

  const baseStyles = `inline-flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${sizeStyles} ${surfaceStyles}`;

  // Extensible: when >2 languages are enabled, render a native select dropdown.
  if (allowedLocales.length > 2) {
    return (
      <label
        className={`${iconOnlyOnMobile ? "relative" : ""} ${baseStyles} ${className}`}
        data-testid="language-switcher"
        title={t("lang.label")}
      >
        <Globe
          className={iconOnlyOnMobile ? "w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 opacity-80" : "w-3.5 h-3.5 shrink-0 opacity-80"}
          aria-hidden="true"
        />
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
      <Globe
        className={iconOnlyOnMobile ? "w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 opacity-80" : "w-3.5 h-3.5 shrink-0 opacity-80"}
        aria-hidden="true"
      />
      <span className={iconOnlyOnMobile ? "hidden sm:inline" : undefined}>{nextMeta.nativeLabel}</span>
    </button>
  );
}

export default LanguageSwitcher;
