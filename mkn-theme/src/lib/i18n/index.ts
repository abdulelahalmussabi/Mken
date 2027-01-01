import { DEFAULT_LOCALE, type Locale } from "./config";
import { arDictionary, type TranslationKey } from "./dictionaries/ar";
import { enDictionary } from "./dictionaries/en";
import {
  SSR_EN_DICT_SYMBOL,
  translateFromDictionary,
  type TranslationParams,
} from "./translator";

if (typeof window === "undefined") {
  (globalThis as Record<symbol, unknown>)[SSR_EN_DICT_SYMBOL] = enDictionary;
}

export { arDictionary, enDictionary, type TranslationKey, type TranslationParams };

export const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  ar: arDictionary,
  en: enDictionary,
};

export function t(locale: Locale, key: TranslationKey, params?: TranslationParams): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
  return translateFromDictionary(dict, DICTIONARIES[DEFAULT_LOCALE], key, params);
}

export function createTranslator(locale: Locale) {
  return (key: TranslationKey, params?: TranslationParams) => t(locale, key, params);
}

export {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  LOCALE_HEADER,
  DIR_HEADER,
  PATHNAME_HEADER,
  LOCALE_META,
  isLocale,
  normalizeLocale,
  localeDir,
  localeMeta,
  cookieDomainForHost,
  type Locale,
  type Direction,
  type TenantI18nConfig,
  type TenantTranslations,
  type TenantLocaleTranslation,
  type TenantServiceTranslation,
  type TenantAboutTranslation,
  type TenantAboutValueTranslation,
  type TenantGalleryItemTranslation,
} from "./config";

export {
  resolveLocale,
  parseAcceptLanguage,
  normalizeTenantI18n,
  isAdminRoutePath,
  type ResolveLocaleInput,
} from "./resolve";
export {
  formatNumber,
  formatCurrency,
  formatPercent,
  formatDate,
  formatTime,
  formatDateTime,
  formatPlural,
  formatMetricProvenance,
  type PluralForms,
  type MetricProvenance,
} from "./format";
export {
  TRANSLATION_LIMITS,
  resolveMerchantText,
  getTenantTranslationEntry,
  resolveMerchantService,
  resolveMerchantServiceText,
  resolveGalleryCaption,
  resolveAboutTranslations,
  resolveEmailTypeLabel,
  sanitizeTenantTranslations,
  type MerchantServiceInput,
  type ResolvedMerchantService,
  type MerchantAboutInput,
  type ResolvedMerchantAbout,
} from "./tenant-content";
