"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Globe,
  Images,
  MapPin,
  Save,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  SUPPORTED_LOCALES,
  LOCALE_META,
  type Locale,
  type TenantAboutTranslation,
  type TenantAboutValueTranslation,
  type TenantGalleryItemTranslation,
  type TenantI18nConfig,
  type TenantLocaleTranslation,
  type TenantServiceTranslation,
  type TenantTranslations,
} from "@/lib/i18n/config";

export interface TranslationServiceSummary {
  id: string;
  name: string;
  shortTitle?: string;
  category?: string;
  description?: string;
  features?: string[];
}

export interface TranslationGallerySummary {
  image: string;
  caption: string;
}

export interface TranslationAboutSummary {
  story?: string;
  vision?: string;
  mission?: string;
  values?: Array<{ title: string; text: string }>;
}

export interface StorefrontLanguageSettingsCardProps {
  tenantSlug?: string;
  primaryBrandName?: string;
  primaryTagline?: string;
  primaryLocation?: string;
  primaryDistrict?: string;
  primaryCity?: string;
  primaryCoverageNote?: string;
  primaryHoursNote?: string;
  galleryItems?: TranslationGallerySummary[];
  primaryAbout?: TranslationAboutSummary;
  initialI18n?: TenantI18nConfig;
  initialTranslations?: TenantTranslations;
  services?: TranslationServiceSummary[];
  onSaved?: (next: { i18n: TenantI18nConfig; translations?: TenantTranslations }) => void;
}

interface EditableServiceTranslation {
  name: string;
  shortTitle: string;
  category: string;
  description: string;
  featuresText: string;
}

type SectionKey = "brand" | "location" | "gallery" | "about" | "services";

function toEditableServices(
  raw?: Record<string, TenantServiceTranslation>
): Record<string, EditableServiceTranslation> {
  const out: Record<string, EditableServiceTranslation> = {};
  if (!raw) return out;
  for (const [id, val] of Object.entries(raw)) {
    if (!val) continue;
    out[id] = {
      name: val.name ?? "",
      shortTitle: val.shortTitle ?? "",
      category: val.category ?? "",
      description: val.description ?? "",
      featuresText: Array.isArray(val.features) ? val.features.join("\n") : "",
    };
  }
  return out;
}

function toEditableGallery(raw?: TenantGalleryItemTranslation[]): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => item?.caption ?? "");
}

function toEditableValues(raw?: TenantAboutValueTranslation[]): Array<{ title: string; desc: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    title: item?.title ?? "",
    desc: item?.desc ?? "",
  }));
}

const fieldInputClass =
  "w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 outline-none";

const compactInputClass =
  "w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 outline-none";

function CollapsibleSection({
  title,
  icon: Icon,
  filledCount,
  filledLabel,
  open,
  onToggle,
  testId,
  children,
}: {
  title: string;
  icon: React.ElementType;
  filledCount: number;
  filledLabel: string;
  open: boolean;
  onToggle: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="rounded-2xl border border-slate-800 bg-slate-950/50 overflow-hidden"
      data-testid={testId}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-start hover:bg-slate-900/60 transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-sm font-bold text-white truncate">{title}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          {filledCount > 0 ? (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              {filledLabel}
            </span>
          ) : null}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>
      {open ? <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-4">{children}</div> : null}
    </div>
  );
}

export function StorefrontLanguageSettingsCard({
  tenantSlug,
  primaryBrandName = "",
  primaryTagline = "",
  primaryLocation = "",
  primaryDistrict = "",
  primaryCity = "",
  primaryCoverageNote = "",
  primaryHoursNote = "",
  galleryItems = [],
  primaryAbout,
  initialI18n,
  initialTranslations,
  services = [],
  onSaved,
}: StorefrontLanguageSettingsCardProps) {
  const { t } = useLanguage();
  const enInit = initialTranslations?.en;

  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialI18n?.defaultLocale ?? "ar");
  const [enabledLocales, setEnabledLocales] = useState<Locale[]>(
    initialI18n?.enabledLocales?.length ? initialI18n.enabledLocales : ["ar", "en"]
  );

  // 1. Brand & Banner
  const [enName, setEnName] = useState(enInit?.name ?? "");
  const [enTagline, setEnTagline] = useState(enInit?.tagline ?? "");
  const [enSubtitle, setEnSubtitle] = useState(enInit?.subtitle ?? "");
  const [enDescription, setEnDescription] = useState(enInit?.description ?? "");
  const [enDemoNotice, setEnDemoNotice] = useState(enInit?.demoNotice ?? "");

  // 2. Location & Contact
  const [enLocation, setEnLocation] = useState(enInit?.location ?? "");
  const [enDistrict, setEnDistrict] = useState(enInit?.district ?? "");
  const [enCity, setEnCity] = useState(enInit?.city ?? "");
  const [enCoverageNote, setEnCoverageNote] = useState(enInit?.coverageNote ?? "");
  const [enHoursNote, setEnHoursNote] = useState(enInit?.hoursNote ?? "");

  // 3. Gallery Captions
  const [galleryCaptions, setGalleryCaptions] = useState<string[]>(() =>
    toEditableGallery(enInit?.gallery)
  );

  // 4. About Page
  const [enStory, setEnStory] = useState(enInit?.about?.story ?? "");
  const [enVision, setEnVision] = useState(enInit?.about?.vision ?? "");
  const [enMission, setEnMission] = useState(enInit?.about?.mission ?? "");
  const [enAboutValues, setEnAboutValues] = useState<Array<{ title: string; desc: string }>>(() =>
    toEditableValues(enInit?.about?.values)
  );

  // 5. Services
  const [serviceOverrides, setServiceOverrides] = useState<
    Record<string, EditableServiceTranslation>
  >(() => toEditableServices(enInit?.services));

  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    brand: true,
    location: false,
    gallery: false,
    about: false,
    services: false,
  });

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [prevInitialKey, setPrevInitialKey] = useState(() =>
    JSON.stringify({ initialI18n, initialTranslations })
  );
  const currentInitialKey = JSON.stringify({ initialI18n, initialTranslations });
  if (currentInitialKey !== prevInitialKey) {
    setPrevInitialKey(currentInitialKey);
    if (initialI18n) {
      setDefaultLocale(initialI18n.defaultLocale);
      setEnabledLocales(initialI18n.enabledLocales);
    }
    const nextEn = initialTranslations?.en;
    setEnName(nextEn?.name ?? "");
    setEnTagline(nextEn?.tagline ?? "");
    setEnSubtitle(nextEn?.subtitle ?? "");
    setEnDescription(nextEn?.description ?? "");
    setEnDemoNotice(nextEn?.demoNotice ?? "");
    setEnLocation(nextEn?.location ?? "");
    setEnDistrict(nextEn?.district ?? "");
    setEnCity(nextEn?.city ?? "");
    setEnCoverageNote(nextEn?.coverageNote ?? "");
    setEnHoursNote(nextEn?.hoursNote ?? "");
    setGalleryCaptions(toEditableGallery(nextEn?.gallery));
    setEnStory(nextEn?.about?.story ?? "");
    setEnVision(nextEn?.about?.vision ?? "");
    setEnMission(nextEn?.about?.mission ?? "");
    setEnAboutValues(toEditableValues(nextEn?.about?.values));
    setServiceOverrides(toEditableServices(nextEn?.services));
  }

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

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

  const updateServiceField = (
    svcId: string,
    field: keyof EditableServiceTranslation,
    value: string
  ) => {
    setServiceOverrides((prev) => {
      const current = prev[svcId] ?? {
        name: "",
        shortTitle: "",
        category: "",
        description: "",
        featuresText: "",
      };
      return {
        ...prev,
        [svcId]: {
          ...current,
          [field]: value,
        },
      };
    });
  };

  const updateGalleryCaption = (index: number, value: string) => {
    setGalleryCaptions((prev) => {
      const next = [...prev];
      while (next.length <= index) next.push("");
      next[index] = value;
      return next;
    });
  };

  const updateAboutValue = (index: number, field: "title" | "desc", value: string) => {
    setEnAboutValues((prev) => {
      const next = [...prev];
      while (next.length <= index) next.push({ title: "", desc: "" });
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const cleanedServices: Record<string, TenantServiceTranslation> = {};
      for (const [id, val] of Object.entries(serviceOverrides)) {
        const name = (val.name || "").trim();
        const shortTitle = (val.shortTitle || "").trim();
        const category = (val.category || "").trim();
        const description = (val.description || "").trim();
        const features = (val.featuresText || "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const entry: TenantServiceTranslation = {
          ...(name ? { name } : {}),
          ...(shortTitle ? { shortTitle } : {}),
          ...(category ? { category } : {}),
          ...(description ? { description } : {}),
          ...(features.length > 0 ? { features } : {}),
        };
        if (Object.keys(entry).length > 0) {
          cleanedServices[id] = entry;
        }
      }

      const galleryLen = Math.max(galleryItems.length, galleryCaptions.length);
      const cleanedGallery: TenantGalleryItemTranslation[] = Array.from(
        { length: galleryLen },
        (_, i) => {
          const caption = (galleryCaptions[i] || "").trim();
          return caption ? { caption } : {};
        }
      );
      while (
        cleanedGallery.length > 0 &&
        Object.keys(cleanedGallery[cleanedGallery.length - 1]).length === 0
      ) {
        cleanedGallery.pop();
      }

      const valuesLen = Math.max(primaryAbout?.values?.length ?? 0, enAboutValues.length);
      const cleanedValues: TenantAboutValueTranslation[] = Array.from(
        { length: valuesLen },
        (_, i) => {
          const title = (enAboutValues[i]?.title || "").trim();
          const desc = (enAboutValues[i]?.desc || "").trim();
          return {
            ...(title ? { title } : {}),
            ...(desc ? { desc } : {}),
          };
        }
      );
      while (
        cleanedValues.length > 0 &&
        Object.keys(cleanedValues[cleanedValues.length - 1]).length === 0
      ) {
        cleanedValues.pop();
      }

      const cleanedAbout: TenantAboutTranslation = {
        ...(enStory.trim() ? { story: enStory.trim() } : {}),
        ...(enVision.trim() ? { vision: enVision.trim() } : {}),
        ...(enMission.trim() ? { mission: enMission.trim() } : {}),
        ...(cleanedValues.length > 0 ? { values: cleanedValues } : {}),
      };

      const enEntry: TenantLocaleTranslation = {
        ...(enName.trim() ? { name: enName.trim() } : {}),
        ...(enTagline.trim() ? { tagline: enTagline.trim() } : {}),
        ...(enSubtitle.trim() ? { subtitle: enSubtitle.trim() } : {}),
        ...(enDescription.trim() ? { description: enDescription.trim() } : {}),
        ...(enDemoNotice.trim() ? { demoNotice: enDemoNotice.trim() } : {}),
        ...(enLocation.trim() ? { location: enLocation.trim() } : {}),
        ...(enDistrict.trim() ? { district: enDistrict.trim() } : {}),
        ...(enCity.trim() ? { city: enCity.trim() } : {}),
        ...(enCoverageNote.trim() ? { coverageNote: enCoverageNote.trim() } : {}),
        ...(enHoursNote.trim() ? { hoursNote: enHoursNote.trim() } : {}),
        ...(Object.keys(cleanedAbout).length > 0 ? { about: cleanedAbout } : {}),
        ...(cleanedGallery.length > 0 ? { gallery: cleanedGallery } : {}),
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

  const brandFilled = [enName, enTagline, enSubtitle, enDescription, enDemoNotice].filter((v) =>
    v.trim()
  ).length;
  const locationFilled = [enLocation, enDistrict, enCity, enCoverageNote, enHoursNote].filter((v) =>
    v.trim()
  ).length;
  const galleryFilled = galleryCaptions.filter((v) => v.trim()).length;
  const aboutFilled =
    [enStory, enVision, enMission].filter((v) => v.trim()).length +
    enAboutValues.filter((v) => v.title.trim() || v.desc.trim()).length;
  const servicesFilled = Object.values(serviceOverrides).filter(
    (s) =>
      s.name.trim() ||
      s.shortTitle.trim() ||
      s.category.trim() ||
      s.description.trim() ||
      s.featuresText.trim()
  ).length;

  const primaryAboutValues = primaryAbout?.values ?? [];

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

      <div className="border-t border-slate-800 pt-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-white">
            {t("admin.settings.enOverridesTitle")}
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {t("admin.settings.enOverridesHint")}
          </p>
        </div>

        {/* 1. Brand & Banner */}
        <CollapsibleSection
          title={t("admin.settings.trSectionBrand")}
          icon={Sparkles}
          filledCount={brandFilled}
          filledLabel={t("admin.settings.fieldsFilledCount", { count: brandFilled })}
          open={openSections.brand}
          onToggle={() => toggleSection("brand")}
          testId="tr-section-brand"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" dir="ltr">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enName")}
              </label>
              <input
                type="text"
                value={enName}
                onChange={(e) => setEnName(e.target.value)}
                placeholder={primaryBrandName || t("admin.settings.enNamePlaceholder")}
                className={fieldInputClass}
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
                placeholder={primaryTagline || t("admin.settings.enTaglinePlaceholder")}
                className={fieldInputClass}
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
                placeholder={t("admin.settings.enSubtitlePlaceholder")}
                className={fieldInputClass}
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
                placeholder={t("admin.settings.enDescriptionPlaceholder")}
                className={fieldInputClass}
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enDemoNotice")}
              </label>
              <input
                type="text"
                value={enDemoNotice}
                onChange={(e) => setEnDemoNotice(e.target.value)}
                placeholder={t("admin.settings.enDemoNoticePlaceholder")}
                className={fieldInputClass}
              />
            </div>
          </div>
        </CollapsibleSection>

        {/* 2. Location & Contact */}
        <CollapsibleSection
          title={t("admin.settings.trSectionLocation")}
          icon={MapPin}
          filledCount={locationFilled}
          filledLabel={t("admin.settings.fieldsFilledCount", { count: locationFilled })}
          open={openSections.location}
          onToggle={() => toggleSection("location")}
          testId="tr-section-location"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" dir="ltr">
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enLocation")}
              </label>
              <input
                type="text"
                value={enLocation}
                onChange={(e) => setEnLocation(e.target.value)}
                placeholder={primaryLocation || t("admin.settings.enLocationPlaceholder")}
                className={fieldInputClass}
              />
              {primaryLocation ? (
                <p className="text-[11px] text-slate-500">
                  {t("admin.settings.fallbackNote", { value: primaryLocation })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enDistrict")}
              </label>
              <input
                type="text"
                value={enDistrict}
                onChange={(e) => setEnDistrict(e.target.value)}
                placeholder={primaryDistrict || t("admin.settings.enDistrictPlaceholder")}
                className={fieldInputClass}
              />
              {primaryDistrict ? (
                <p className="text-[11px] text-slate-500">
                  {t("admin.settings.fallbackNote", { value: primaryDistrict })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enCity")}
              </label>
              <input
                type="text"
                value={enCity}
                onChange={(e) => setEnCity(e.target.value)}
                placeholder={primaryCity || t("admin.settings.enCityPlaceholder")}
                className={fieldInputClass}
              />
              {primaryCity ? (
                <p className="text-[11px] text-slate-500">
                  {t("admin.settings.fallbackNote", { value: primaryCity })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enCoverageNote")}
              </label>
              <input
                type="text"
                value={enCoverageNote}
                onChange={(e) => setEnCoverageNote(e.target.value)}
                placeholder={primaryCoverageNote || t("admin.settings.enCoverageNotePlaceholder")}
                className={fieldInputClass}
              />
              {primaryCoverageNote ? (
                <p className="text-[11px] text-slate-500">
                  {t("admin.settings.fallbackNote", { value: primaryCoverageNote })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enHoursNote")}
              </label>
              <input
                type="text"
                value={enHoursNote}
                onChange={(e) => setEnHoursNote(e.target.value)}
                placeholder={primaryHoursNote || t("admin.settings.enHoursNotePlaceholder")}
                className={fieldInputClass}
              />
              {primaryHoursNote ? (
                <p className="text-[11px] text-slate-500">
                  {t("admin.settings.fallbackNote", { value: primaryHoursNote })}
                </p>
              ) : null}
            </div>
          </div>
        </CollapsibleSection>

        {/* 3. Gallery Captions */}
        <CollapsibleSection
          title={t("admin.settings.trSectionGallery")}
          icon={Images}
          filledCount={galleryFilled}
          filledLabel={t("admin.settings.fieldsFilledCount", { count: galleryFilled })}
          open={openSections.gallery}
          onToggle={() => toggleSection("gallery")}
          testId="tr-section-gallery"
        >
          {galleryItems.length === 0 ? (
            <p className="text-xs text-slate-400">{t("admin.settings.enGalleryEmpty")}</p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pe-1">
              {galleryItems.map((item, idx) => (
                <div
                  key={`${item.image}-${idx}`}
                  className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center p-3 rounded-xl bg-slate-900/70 border border-slate-800"
                >
                  <div className="md:col-span-5 flex items-center gap-2.5 min-w-0">
                    {item.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.image}
                        alt={item.caption || t("admin.settings.enGalleryAlt", { index: idx + 1 })}
                        className="w-12 h-12 rounded-lg object-cover border border-slate-800 shrink-0"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <span className="block text-[10px] font-bold text-slate-500">
                        #{idx + 1} · {t("admin.settings.arabicPrimary")}
                      </span>
                      <p className="text-xs text-slate-200 truncate">
                        {item.caption || "—"}
                      </p>
                    </div>
                  </div>
                  <div className="md:col-span-7" dir="ltr">
                    <input
                      type="text"
                      value={galleryCaptions[idx] ?? ""}
                      onChange={(e) => updateGalleryCaption(idx, e.target.value)}
                      placeholder={item.caption || t("admin.settings.enGalleryCaption")}
                      aria-label={`${t("admin.settings.enGalleryCaption")} #${idx + 1}`}
                      className={compactInputClass}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CollapsibleSection>

        {/* 4. About Page */}
        <CollapsibleSection
          title={t("admin.settings.trSectionAbout")}
          icon={BookOpen}
          filledCount={aboutFilled}
          filledLabel={t("admin.settings.fieldsFilledCount", { count: aboutFilled })}
          open={openSections.about}
          onToggle={() => toggleSection("about")}
          testId="tr-section-about"
        >
          <div className="space-y-4" dir="ltr">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                {t("admin.settings.enAboutStory")}
              </label>
              <textarea
                rows={3}
                value={enStory}
                onChange={(e) => setEnStory(e.target.value)}
                placeholder={primaryAbout?.story || t("admin.settings.enAboutStoryPlaceholder")}
                className={fieldInputClass}
              />
              {primaryAbout?.story ? (
                <p className="text-[11px] text-slate-500 line-clamp-2">
                  {t("admin.settings.fallbackNote", { value: primaryAbout.story })}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.settings.enAboutVision")}
                </label>
                <textarea
                  rows={3}
                  value={enVision}
                  onChange={(e) => setEnVision(e.target.value)}
                  placeholder={primaryAbout?.vision || t("admin.settings.enAboutVisionPlaceholder")}
                  className={fieldInputClass}
                />
                {primaryAbout?.vision ? (
                  <p className="text-[11px] text-slate-500 line-clamp-2">
                    {t("admin.settings.fallbackNote", { value: primaryAbout.vision })}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.settings.enAboutMission")}
                </label>
                <textarea
                  rows={3}
                  value={enMission}
                  onChange={(e) => setEnMission(e.target.value)}
                  placeholder={primaryAbout?.mission || t("admin.settings.enAboutMissionPlaceholder")}
                  className={fieldInputClass}
                />
                {primaryAbout?.mission ? (
                  <p className="text-[11px] text-slate-500 line-clamp-2">
                    {t("admin.settings.fallbackNote", { value: primaryAbout.mission })}
                  </p>
                ) : null}
              </div>
            </div>

            {primaryAboutValues.length > 0 ? (
              <div className="space-y-2.5 pt-2 border-t border-slate-800/70">
                <p className="text-xs font-bold text-slate-300">
                  {t("admin.settings.enAboutValues")}
                </p>
                {primaryAboutValues.map((val, idx) => (
                  <div
                    key={`${val.title}-${idx}`}
                    className="grid grid-cols-1 md:grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-900/70 border border-slate-800"
                  >
                    <input
                      type="text"
                      value={enAboutValues[idx]?.title ?? ""}
                      onChange={(e) => updateAboutValue(idx, "title", e.target.value)}
                      placeholder={val.title || t("admin.settings.enAboutValueTitle")}
                      aria-label={`${t("admin.settings.enAboutValueTitle")} #${idx + 1}`}
                      className={compactInputClass}
                    />
                    <input
                      type="text"
                      value={enAboutValues[idx]?.desc ?? ""}
                      onChange={(e) => updateAboutValue(idx, "desc", e.target.value)}
                      placeholder={val.text || t("admin.settings.enAboutValueDesc")}
                      aria-label={`${t("admin.settings.enAboutValueDesc")} #${idx + 1}`}
                      className={compactInputClass}
                    />
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </CollapsibleSection>

        {/* 5. Services */}
        <CollapsibleSection
          title={t("admin.settings.trSectionServices")}
          icon={Briefcase}
          filledCount={servicesFilled}
          filledLabel={t("admin.settings.fieldsFilledCount", { count: servicesFilled })}
          open={openSections.services}
          onToggle={() => toggleSection("services")}
          testId="tr-section-services"
        >
          {services.length === 0 ? (
            <p className="text-xs text-slate-400">{t("admin.settings.enServicesEmpty")}</p>
          ) : (
            <div className="space-y-3 max-h-[32rem] overflow-y-auto pe-1">
              {services.map((svc) => {
                const entry = serviceOverrides[svc.id] ?? {
                  name: "",
                  shortTitle: "",
                  category: "",
                  description: "",
                  featuresText: "",
                };
                return (
                  <div
                    key={svc.id}
                    className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-800/80">
                      <span className="text-xs font-extrabold text-slate-200">{svc.name}</span>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                        {svc.category ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                            {svc.category}
                          </span>
                        ) : null}
                        <span className="font-mono text-slate-500">{svc.id}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5" dir="ltr">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-400">
                          {t("admin.settings.enServiceName")}
                        </label>
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) => updateServiceField(svc.id, "name", e.target.value)}
                          placeholder={svc.name}
                          aria-label={`${t("admin.settings.enServiceName")} — ${svc.name}`}
                          className={compactInputClass}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-400">
                          {t("admin.settings.enServiceShortTitle")}
                        </label>
                        <input
                          type="text"
                          value={entry.shortTitle}
                          onChange={(e) => updateServiceField(svc.id, "shortTitle", e.target.value)}
                          placeholder={svc.shortTitle || svc.name}
                          aria-label={`${t("admin.settings.enServiceShortTitle")} — ${svc.name}`}
                          className={compactInputClass}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-400">
                          {t("admin.settings.enServiceCategory")}
                        </label>
                        <input
                          type="text"
                          value={entry.category}
                          onChange={(e) => updateServiceField(svc.id, "category", e.target.value)}
                          placeholder={svc.category || t("admin.settings.enServiceCategoryPlaceholder")}
                          aria-label={`${t("admin.settings.enServiceCategory")} — ${svc.name}`}
                          className={compactInputClass}
                        />
                      </div>

                      <div className="space-y-1 md:col-span-3">
                        <label className="block text-[11px] font-bold text-slate-400">
                          {t("admin.settings.enServiceDesc")}
                        </label>
                        <textarea
                          rows={2}
                          value={entry.description}
                          onChange={(e) =>
                            updateServiceField(svc.id, "description", e.target.value)
                          }
                          placeholder={svc.description || t("admin.settings.enServiceDesc")}
                          aria-label={`${t("admin.settings.enServiceDesc")} — ${svc.name}`}
                          className={compactInputClass}
                        />
                      </div>

                      <div className="space-y-1 md:col-span-3">
                        <label className="block text-[11px] font-bold text-slate-400">
                          {t("admin.settings.enServiceFeatures")}
                        </label>
                        <textarea
                          rows={3}
                          value={entry.featuresText}
                          onChange={(e) =>
                            updateServiceField(svc.id, "featuresText", e.target.value)
                          }
                          placeholder={
                            svc.features?.length
                              ? svc.features.join("\n")
                              : t("admin.settings.enServiceFeaturesPlaceholder")
                          }
                          aria-label={`${t("admin.settings.enServiceFeatures")} — ${svc.name}`}
                          className={compactInputClass}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CollapsibleSection>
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
