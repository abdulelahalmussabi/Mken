"use client";

import React, { useState } from "react";
import { Globe, Save, CheckCircle2, AlertCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  SUPPORTED_LOCALES,
  LOCALE_META,
  type Locale,
  type TenantI18nConfig,
  type TenantTranslations,
} from "@/lib/i18n";

interface ServiceSummary {
  id: string;
  name: string;
  description?: string;
}

export interface StorefrontLanguageSettingsCardProps {
  tenantSlug?: string;
  primaryBrandName?: string;
  primaryTagline?: string;
  initialI18n?: TenantI18nConfig;
  initialTranslations?: TenantTranslations;
  services?: ServiceSummary[];
  onSaved?: (next: { i18n: TenantI18nConfig; translations?: TenantTranslations }) => void;
}

export function StorefrontLanguageSettingsCard({
  tenantSlug,
  primaryBrandName = "",
  primaryTagline = "",
  initialI18n,
  initialTranslations,
  services = [],
  onSaved,
}: StorefrontLanguageSettingsCardProps) {
  const { t } = useLanguage();
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialI18n?.defaultLocale ?? "ar");
  const [enabledLocales, setEnabledLocales] = useState<Locale[]>(
    initialI18n?.enabledLocales?.length ? initialI18n.enabledLocales : ["ar", "en"]
  );
  const [enName, setEnName] = useState(initialTranslations?.en?.name ?? "");
  const [enTagline, setEnTagline] = useState(initialTranslations?.en?.tagline ?? "");
  const [enSubtitle, setEnSubtitle] = useState(initialTranslations?.en?.subtitle ?? "");
  const [enDescription, setEnDescription] = useState(initialTranslations?.en?.description ?? "");
  const [serviceOverrides, setServiceOverrides] = useState<
    Record<string, { name?: string; description?: string }>
  >(initialTranslations?.en?.services ?? {});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [prevInitialKey, setPrevInitialKey] = useState(
    () => JSON.stringify({ initialI18n, initialTranslations })
  );
  const currentInitialKey = JSON.stringify({ initialI18n, initialTranslations });
  if (currentInitialKey !== prevInitialKey) {
    setPrevInitialKey(currentInitialKey);
    if (initialI18n) {
      setDefaultLocale(initialI18n.defaultLocale);
      setEnabledLocales(initialI18n.enabledLocales);
    }
    setEnName(initialTranslations?.en?.name ?? "");
    setEnTagline(initialTranslations?.en?.tagline ?? "");
    setEnSubtitle(initialTranslations?.en?.subtitle ?? "");
    setEnDescription(initialTranslations?.en?.description ?? "");
    setServiceOverrides(initialTranslations?.en?.services ?? {});
  }

  const toggleEnabled = (code: Locale) => {
    setEnabledLocales((prev) => {
      if (prev.includes(code)) {
        if (prev.length === 1) return prev; // Keep at least 1 language enabled
        const next = prev.filter((item) => item !== code);
        if (defaultLocale === code) {
          setDefaultLocale(next[0]);
        }
        return next;
      }
      return [...prev, code];
    });
  };

  const handleDefaultChange = (code: Locale) => {
    setDefaultLocale(code);
    setEnabledLocales((prev) => (prev.includes(code) ? prev : [...prev, code]));
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const cleanedServices: Record<string, { name?: string; description?: string }> = {};
      for (const [id, val] of Object.entries(serviceOverrides)) {
        const n = (val.name || "").trim();
        const d = (val.description || "").trim();
        if (n || d) {
          cleanedServices[id] = { ...(n ? { name: n } : {}), ...(d ? { description: d } : {}) };
        }
      }

      const enEntry = {
        ...(enName.trim() ? { name: enName.trim() } : {}),
        ...(enTagline.trim() ? { tagline: enTagline.trim() } : {}),
        ...(enSubtitle.trim() ? { subtitle: enSubtitle.trim() } : {}),
        ...(enDescription.trim() ? { description: enDescription.trim() } : {}),
        ...(Object.keys(cleanedServices).length > 0 ? { services: cleanedServices } : {}),
      };
      const translations: TenantTranslations | null =
        Object.keys(enEntry).length > 0 ? { en: enEntry } : null;

      const qs = tenantSlug ? `?client=${encodeURIComponent(tenantSlug)}` : "";
      const res = await fetch(`/api/settings${qs}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          i18n: { defaultLocale, enabledLocales },
          translations,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || t("error.saveFailed"));
      }
      setFeedback({ type: "success", text: t("admin.settings.languageSaved") });
      onSaved?.({
        i18n: data.settings?.i18n ?? { defaultLocale, enabledLocales },
        translations: data.settings?.translations,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : t("error.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 space-y-6"
      data-testid="storefront-language-settings"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
          <Globe className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-extrabold text-white">
            {t("admin.settings.languageSection")}
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {t("admin.settings.languageDesc")}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-300">
            {t("admin.settings.defaultLocale")}
          </label>
          <select
            value={defaultLocale}
            onChange={(e) => handleDefaultChange(e.target.value as Locale)}
            className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white focus:border-emerald-500 outline-none"
          >
            {SUPPORTED_LOCALES.map((code) => (
              <option key={code} value={code}>
                {LOCALE_META[code].nativeLabel} ({code.toUpperCase()})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-bold text-slate-300">
            {t("admin.settings.enabledLocales")}
          </span>
          <div className="flex flex-wrap gap-3 pt-1">
            {SUPPORTED_LOCALES.map((code) => {
              const checked = enabledLocales.includes(code);
              return (
                <label
                  key={code}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    checked
                      ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-300"
                      : "bg-slate-950 border-slate-800 text-slate-400"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleEnabled(code)}
                    className="accent-emerald-500"
                  />
                  <span>{LOCALE_META[code].nativeLabel}</span>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800 pt-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white">
            {t("admin.settings.enOverridesTitle")}
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {t("admin.settings.enOverridesHint")}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" dir="ltr">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">
              {t("admin.settings.enName")}
            </label>
            <input
              type="text"
              value={enName}
              onChange={(e) => setEnName(e.target.value)}
              placeholder={primaryBrandName || "Business Name"}
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 outline-none"
            />
            {primaryBrandName ? (
              <p className="text-[11px] text-slate-500">
                {t("admin.settings.fallbackNote", { value: primaryBrandName })}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">
              {t("admin.settings.enTagline")}
            </label>
            <input
              type="text"
              value={enTagline}
              onChange={(e) => setEnTagline(e.target.value)}
              placeholder={primaryTagline || "Short tagline"}
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 outline-none"
            />
            {primaryTagline ? (
              <p className="text-[11px] text-slate-500">
                {t("admin.settings.fallbackNote", { value: primaryTagline })}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">
              {t("admin.settings.enSubtitle")}
            </label>
            <input
              type="text"
              value={enSubtitle}
              onChange={(e) => setEnSubtitle(e.target.value)}
              placeholder="Subtitle in English"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">
              {t("admin.settings.enDescription")}
            </label>
            <input
              type="text"
              value={enDescription}
              onChange={(e) => setEnDescription(e.target.value)}
              placeholder="About your business in English"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 outline-none"
            />
          </div>
        </div>

        {services.length > 0 ? (
          <div className="space-y-3 pt-2">
            <h4 className="text-xs font-bold text-slate-300">
              {t("admin.settings.enServicesTitle")}
            </h4>
            <div className="space-y-2.5 max-h-64 overflow-y-auto pe-1" dir="ltr">
              {services.map((svc) => (
                <div
                  key={svc.id}
                  className="grid grid-cols-1 md:grid-cols-2 gap-2 p-3 rounded-xl bg-slate-950/70 border border-slate-800"
                >
                  <input
                    type="text"
                    value={serviceOverrides[svc.id]?.name ?? ""}
                    onChange={(e) =>
                      setServiceOverrides((prev) => ({
                        ...prev,
                        [svc.id]: { ...prev[svc.id], name: e.target.value },
                      }))
                    }
                    placeholder={svc.name}
                    aria-label={`${t("admin.settings.enServiceName")} — ${svc.name}`}
                    className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
                  />
                  <input
                    type="text"
                    value={serviceOverrides[svc.id]?.description ?? ""}
                    onChange={(e) =>
                      setServiceOverrides((prev) => ({
                        ...prev,
                        [svc.id]: { ...prev[svc.id], description: e.target.value },
                      }))
                    }
                    placeholder={svc.description || t("admin.settings.enServiceDesc")}
                    aria-label={`${t("admin.settings.enServiceDesc")} — ${svc.name}`}
                    className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
                  />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {feedback ? (
        <div
          className={`flex items-center gap-2 text-xs font-bold px-3.5 py-2.5 rounded-xl border ${
            feedback.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/30 text-rose-300"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-slate-950 font-extrabold text-xs transition cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? t("action.saving") : t("admin.settings.saveLanguage")}</span>
        </button>
      </div>
    </section>
  );
}

export default StorefrontLanguageSettingsCard;
