import { DEFAULT_LOCALE, type Locale } from "./config";
import type { TranslationKey } from "./dictionaries/ar";
import {
  translateFromDictionary,
  type TranslationDictionary,
  type TranslationParams,
} from "./translator";

const registry: Partial<Record<Locale, TranslationDictionary>> = {};
const loaders: Partial<Record<Locale, Promise<TranslationDictionary>>> = {};

export function registerClientDictionary(locale: Locale, dict: TranslationDictionary): void {
  registry[locale] = dict;
}

export function getRegisteredDictionary(locale: Locale): TranslationDictionary | undefined {
  return registry[locale];
}

export function loadClientDictionary(locale: Locale): Promise<TranslationDictionary> {
  const existing = registry[locale];
  if (existing) return Promise.resolve(existing);
  const pending = loaders[locale];
  if (pending) return pending;

  const promise =
    locale === "en"
      ? import("./dictionaries/en").then((mod) => {
          registry.en = mod.enDictionary;
          return mod.enDictionary;
        })
      : import("./dictionaries/ar").then((mod) => {
          registry.ar = mod.arDictionary;
          return mod.arDictionary;
        });

  loaders[locale] = promise.finally(() => {
    if (loaders[locale] === promise) delete loaders[locale];
  });
  return promise;
}

export function createClientTranslator(locale: Locale) {
  const dict = registry[locale] ?? registry[DEFAULT_LOCALE];
  const fallback = registry[DEFAULT_LOCALE];
  return (key: TranslationKey, params?: TranslationParams) =>
    translateFromDictionary(dict, fallback, key, params);
}
