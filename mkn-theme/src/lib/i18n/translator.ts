import type { TranslationKey } from "./dictionaries/ar";

export type TranslationDictionary = Record<TranslationKey, string>;
export type TranslationParams = Record<string, string | number>;

/** Server-only globalThis symbol so SSR client components read enDictionary without RSC prop serialization. */
export const SSR_EN_DICT_SYMBOL = Symbol.for("mken.i18n.enDictionary");
/** Browser global populated by the cacheable /api/i18n/en script before hydration on English pages. */
export const CLIENT_EN_DICT_GLOBAL = "__MKEN_EN_DICT__";

export function formatTranslation(template: string, params?: TranslationParams): string {
  let value = template;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      value = value.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return value;
}

export function translateFromDictionary(
  dict: Partial<TranslationDictionary> | undefined,
  fallbackDict: Partial<TranslationDictionary> | undefined,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const raw = dict?.[key] ?? fallbackDict?.[key] ?? key;
  return formatTranslation(raw, params);
}
