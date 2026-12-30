"use client";

import React from "react";
import { Moon, Palette, RotateCcw, Sun, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  DARK_DEFAULT_BG,
  DARK_DEFAULT_SURFACE,
  LIGHT_DEFAULT_BG,
  LIGHT_DEFAULT_SURFACE,
  readableAccentOnSurface,
  resolveTenantTheme,
  sanitizeHexColor,
  type StorefrontThemeMode,
  type TenantThemeConfig,
  type ThemeColorField,
} from "@/lib/mken/theme";
import type { TranslationKey } from "@/lib/i18n";

export interface StorefrontThemeSettingsCardProps {
  value: TenantThemeConfig;
  disabled?: boolean;
  onChange: (next: TenantThemeConfig) => void;
  onReset: () => void;
}

interface ColorFieldMeta {
  field: ThemeColorField;
  labelKey: TranslationKey;
  hintKey: TranslationKey;
  pickerFallback: (mode: StorefrontThemeMode) => string;
  placeholder: (mode: StorefrontThemeMode) => string;
}

const COLOR_FIELDS: ColorFieldMeta[] = [
  {
    field: "primaryColor",
    labelKey: "admin.settings.themePrimaryColor",
    hintKey: "admin.settings.themePrimaryHint",
    pickerFallback: () => "#059669",
    placeholder: () => "#8ed12f",
  },
  {
    field: "secondaryColor",
    labelKey: "admin.settings.themeSecondaryColor",
    hintKey: "admin.settings.themeSecondaryHint",
    pickerFallback: () => "#e03575",
    placeholder: () => "#e03575",
  },
  {
    field: "accentColor",
    labelKey: "admin.settings.themeAccentColor",
    hintKey: "admin.settings.themeAccentHint",
    pickerFallback: () => "#ffc928",
    placeholder: () => "#ffc928",
  },
  {
    field: "backgroundColor",
    labelKey: "admin.settings.themeBackgroundColor",
    hintKey: "admin.settings.themeBackgroundHint",
    pickerFallback: (mode) => (mode === "dark" ? DARK_DEFAULT_BG : LIGHT_DEFAULT_BG),
    placeholder: (mode) => (mode === "dark" ? DARK_DEFAULT_BG : LIGHT_DEFAULT_BG),
  },
  {
    field: "surfaceColor",
    labelKey: "admin.settings.themeSurfaceColor",
    hintKey: "admin.settings.themeSurfaceHint",
    pickerFallback: (mode) => (mode === "dark" ? DARK_DEFAULT_SURFACE : LIGHT_DEFAULT_SURFACE),
    placeholder: (mode) => (mode === "dark" ? DARK_DEFAULT_SURFACE : LIGHT_DEFAULT_SURFACE),
  },
];

export function StorefrontThemeSettingsCard({
  value,
  disabled = false,
  onChange,
  onReset,
}: StorefrontThemeSettingsCardProps) {
  const { t: _t } = useLanguage();
  const mode: StorefrontThemeMode = value?.mode === "dark" ? "dark" : "light";
  const resolved = resolveTenantTheme({ theme: value });
  const previewAccent = readableAccentOnSurface(resolved.accentColor, resolved.surfaceColor);

  const setMode = (nextMode: StorefrontThemeMode) => {
    onChange({ ...value, mode: nextMode });
  };

  const setColorField = (field: ThemeColorField, raw: string) => {
    onChange({ ...value, [field]: raw });
  };

  const clearColorField = (field: ThemeColorField) => {
    const next: TenantThemeConfig = { ...value };
    delete next[field];
    onChange(next);
  };

  return (
    <section
      className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-5"
      data-testid="storefront-theme-settings"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={onReset}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-950/60 hover:bg-slate-800 text-xs font-bold text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{_t("admin.settings.themeResetDefaults")}</span>
        </button>
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2 justify-end">
          {_t("admin.settings.themeSection")}
          <Palette className="w-4 h-4 text-amber-400" />
        </h2>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        {_t("admin.settings.themeDesc")}
      </p>

      {/* Theme Mode Selector: Light | Dark */}
      <div className="space-y-2">
        <span className="block text-xs font-bold text-slate-300">
          {_t("admin.settings.themeModeLabel")}
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("light")}
            aria-pressed={mode === "light"}
            className={`p-4 rounded-2xl border text-start transition-all cursor-pointer disabled:opacity-50 space-y-1 ${
              mode === "light"
                ? "bg-amber-500/10 border-amber-500 text-amber-200 shadow-sm"
                : "bg-slate-950/50 border-slate-800 text-slate-300 hover:border-slate-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">{_t("admin.settings.themeModeLight")}</span>
              <Sun className="w-4 h-4 text-amber-400 shrink-0" />
            </div>
            <p className="text-[11px] text-slate-400">{_t("admin.settings.themeModeLightHint")}</p>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("dark")}
            aria-pressed={mode === "dark"}
            className={`p-4 rounded-2xl border text-start transition-all cursor-pointer disabled:opacity-50 space-y-1 ${
              mode === "dark"
                ? "bg-amber-500/10 border-amber-500 text-amber-200 shadow-sm"
                : "bg-slate-950/50 border-slate-800 text-slate-300 hover:border-slate-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">{_t("admin.settings.themeModeDark")}</span>
              <Moon className="w-4 h-4 text-sky-400 shrink-0" />
            </div>
            <p className="text-[11px] text-slate-400">{_t("admin.settings.themeModeDarkHint")}</p>
          </button>
        </div>
      </div>

      {/* Brand & Surface Color Pickers + Hex Inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {COLOR_FIELDS.map(({ field, labelKey, hintKey, pickerFallback, placeholder }) => {
          const currentVal = typeof value?.[field] === "string" ? value[field] : "";
          const pickerVal = sanitizeHexColor(currentVal) || pickerFallback(mode);
          const inputId = `settings-theme-${field}`;

          return (
            <div
              key={field}
              className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2"
            >
              <label htmlFor={inputId} className="block text-xs font-bold text-slate-200">
                {_t(labelKey)}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={_t(labelKey)}
                  value={pickerVal}
                  disabled={disabled}
                  onChange={(e) => setColorField(field, e.target.value)}
                  className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border border-slate-700 p-0.5 shrink-0 disabled:opacity-50"
                />
                <input
                  id={inputId}
                  type="text"
                  dir="ltr"
                  disabled={disabled}
                  value={currentVal}
                  onChange={(e) => setColorField(field, e.target.value)}
                  placeholder={placeholder(mode)}
                  maxLength={7}
                  className="flex-1 min-w-0 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs font-mono text-slate-100 text-end focus:outline-none focus:border-amber-500 disabled:opacity-50"
                />
                {currentVal ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => clearColorField(field)}
                    title={_t("admin.settings.themeClearColor")}
                    aria-label={_t("admin.settings.themeClearColor")}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">{_t(hintKey)}</p>
            </div>
          );
        })}
      </div>

      {/* Live Color & Contrast Preview */}
      <div
        className="p-4 rounded-2xl border space-y-3"
        style={{
          backgroundColor: resolved.backgroundColor,
          borderColor: resolved.borderColor,
          color: resolved.textColor,
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-bold" style={{ color: resolved.mutedColor }}>
            {_t("admin.settings.themePreviewTitle")}
          </span>
          <span
            className="px-2.5 py-1 rounded-full text-[11px] font-bold"
            style={{
              backgroundColor: resolved.secondaryColor,
              color: resolved.secondaryFg,
            }}
          >
            {_t("admin.settings.themePreviewBadge")}
          </span>
        </div>
        <div
          className="p-4 rounded-xl border flex items-center justify-between gap-3 flex-wrap"
          style={{
            backgroundColor: resolved.surfaceColor,
            borderColor: resolved.borderColor,
          }}
        >
          <span className="text-xs font-extrabold" style={{ color: previewAccent }}>
            {_t("admin.settings.themePreviewAccent")}
          </span>
          <span
            className="px-4 py-2 rounded-xl text-xs font-extrabold shadow-sm"
            style={{
              backgroundColor: resolved.primaryColor,
              color: resolved.primaryFg,
            }}
          >
            {_t("admin.settings.themePreviewCta")}
          </span>
        </div>
      </div>
    </section>
  );
}
