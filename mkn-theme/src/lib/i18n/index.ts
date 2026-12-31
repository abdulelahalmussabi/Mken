import { DEFAULT_LOCALE, type Locale } from "./config";
import { commonAr } from "./dictionaries/ar/common";
import { publicAr } from "./dictionaries/ar/public";
import { storefrontAr } from "./dictionaries/ar/storefront";
import { adminAr } from "./dictionaries/ar/admin";
import { dashboardAr } from "./dictionaries/ar/dashboard";
import { systemAr } from "./dictionaries/ar/system";
import { uiAr } from "./dictionaries/ar/ui";
import { commonEn } from "./dictionaries/en/common";
import { publicEn } from "./dictionaries/en/public";
import { storefrontEn } from "./dictionaries/en/storefront";
import { adminEn } from "./dictionaries/en/admin";
import { dashboardEn } from "./dictionaries/en/dashboard";
import { systemEn } from "./dictionaries/en/system";
import { uiEn } from "./dictionaries/en/ui";

export const arDictionary = {
  ...commonAr,
  ...publicAr,
  ...storefrontAr,
  ...adminAr,
  ...dashboardAr,
  ...systemAr,
  ...uiAr,
} as const;

export type TranslationKey = keyof typeof arDictionary;

export const enDictionary: Record<TranslationKey, string> = {
  ...commonEn,
  ...publicEn,
  ...storefrontEn,
  ...adminEn,
  ...dashboardEn,
  ...systemEn,
  ...uiEn,
};

export const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  ar: arDictionary,
  en: enDictionary,
};

export type TranslationParams = Record<string, string | number>;

export function t(locale: Locale, key: TranslationKey, params?: TranslationParams): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
  let value = dict[key] ?? DICTIONARIES[DEFAULT_LOCALE][key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      value = value.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return value;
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
