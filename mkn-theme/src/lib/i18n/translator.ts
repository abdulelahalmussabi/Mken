import type { TranslationKey } from "./dictionaries/ar";

export type TranslationDictionary = Record<TranslationKey, string>;
export type TranslationParams = Record<string, string | number>;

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
