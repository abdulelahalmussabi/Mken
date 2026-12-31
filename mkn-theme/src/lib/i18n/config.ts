export const SUPPORTED_LOCALES = ["ar", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type Direction = "rtl" | "ltr";

export const DEFAULT_LOCALE: Locale = "ar";
export const LOCALE_COOKIE = "mkn_lang";
export const LOCALE_STORAGE_KEY = "mkn_lang";
export const LOCALE_HEADER = "x-mken-locale";
export const DIR_HEADER = "x-mken-dir";
export const PATHNAME_HEADER = "x-mken-pathname";

export interface LocaleMeta {
  code: Locale;
  dir: Direction;
  label: string;
  nativeLabel: string;
  shortLabel: string;
  bcp47: string;
  ogLocale: string;
}

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  ar: {
    code: "ar",
    dir: "rtl",
    label: "Arabic",
    nativeLabel: "العربية",
    shortLabel: "عربي",
    bcp47: "ar-SA",
    ogLocale: "ar_SA",
  },
  en: {
    code: "en",
    dir: "ltr",
    label: "English",
    nativeLabel: "English",
    shortLabel: "EN",
    bcp47: "en-SA",
    ogLocale: "en_US",
  },
};

export interface TenantI18nConfig {
  defaultLocale: Locale;
  enabledLocales: Locale[];
}

export interface TenantServiceTranslation {
  name?: string;
  shortTitle?: string;
  category?: string;
  description?: string;
  features?: string[];
}

export interface TenantAboutValueTranslation {
  title?: string;
  desc?: string;
}

export interface TenantAboutTranslation {
  story?: string;
  vision?: string;
  mission?: string;
  values?: TenantAboutValueTranslation[];
}

export interface TenantGalleryItemTranslation {
  caption?: string;
}

export interface TenantLocaleTranslation {
  name?: string;
  tagline?: string;
  subtitle?: string;
  description?: string;
  demoNotice?: string;
  location?: string;
  district?: string;
  city?: string;
  coverageNote?: string;
  hoursNote?: string;
  about?: TenantAboutTranslation;
  gallery?: TenantGalleryItemTranslation[];
  services?: Record<string, TenantServiceTranslation>;
}

export type TenantTranslations = Partial<Record<Exclude<Locale, "ar">, TenantLocaleTranslation>>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function normalizeLocale(value: unknown): Locale | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(cleaned) ? cleaned : null;
}

export function localeDir(locale: Locale): Direction {
  return LOCALE_META[locale]?.dir ?? "rtl";
}

export function localeMeta(locale: Locale): LocaleMeta {
  return LOCALE_META[locale] ?? LOCALE_META[DEFAULT_LOCALE];
}

/**
 * Shares the language cookie across mken.live and all *.mken.live subdomains.
 * Custom domains and localhost stay host-scoped so cookies are never rejected.
 */
export function cookieDomainForHost(hostname: string | null | undefined): string | undefined {
  if (!hostname) return undefined;
  const host = hostname.split(":")[0].trim().toLowerCase();
  if (host === "mken.live" || host.endsWith(".mken.live")) {
    return ".mken.live";
  }
  return undefined;
}
