"use client";

import React from "react";
import { Globe } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { LOCALE_META, type Locale } from "@/lib/i18n";

export interface LanguageSwitcherProps {
  variant?: "header" | "compact" | "pill" | "light";
  className?: string;
}

export function LanguageSwitcher({ variant = "header", className = "" }: LanguageSwitcherProps) {
  const { locale, allowedLocales, setLocale, toggleLocale, t } = useLanguage();

  // If a merchant restricted their storefront to a single language, hide the switcher.
  if (allowedLocales.length <= 1) return null;

  const baseStyles =
    variant === "compact"
      ? "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-line bg-surface/80 text-foreground hover:bg-surface-2 transition-colors cursor-pointer"
      : variant === "pill"
        ? "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border border-white/15 bg-white/10 text-white hover:bg-white/20 backdrop-blur-md transition-colors cursor-pointer"
        : variant === "light"
          ? "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
          : "inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-line bg-surface/90 text-foreground hover:bg-surface-2 transition-colors cursor-pointer";

  // Extensible: when >2 languages are enabled, render a native select dropdown.
  if (allowedLocales.length > 2) {
    return (
      <label className={`inline-flex items-center gap-1.5 ${baseStyles} ${className}`} data-testid="language-switcher">
        <Globe className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
        <span className="sr-only">{t("lang.label")}</span>
        <select
          aria-label={t("lang.label")}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className="bg-transparent outline-none cursor-pointer text-current font-bold"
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
      <Globe className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
      <span>{nextMeta.nativeLabel}</span>
    </button>
  );
}

export default LanguageSwitcher;
