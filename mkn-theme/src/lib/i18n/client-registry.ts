import { DEFAULT_LOCALE, type Locale } from "./config";
import type { TranslationKey } from "./dictionaries/ar";
import {
  CLIENT_EN_DICT_GLOBAL,
  SSR_EN_DICT_SYMBOL,
  translateFromDictionary,
  type TranslationDictionary,
  type TranslationParams,
} from "./translator";

const registry: Partial<Record<Locale, TranslationDictionary>> = {};
const loaders: Partial<Record<Locale, Promise<TranslationDictionary>>> = {};

function readSeededDictionary(locale: Locale): TranslationDictionary | undefined {
  if (locale !== "en") return undefined;
  if (typeof window === "undefined") {
    const serverDict = (globalThis as Record<symbol, unknown>)[SSR_EN_DICT_SYMBOL];
    return serverDict && typeof serverDict === "object"
      ? (serverDict as TranslationDictionary)
      : undefined;
  }
  const clientDict = (window as unknown as Record<string, unknown>)[CLIENT_EN_DICT_GLOBAL];
  if (clientDict && typeof clientDict === "object") {
    const dict = clientDict as TranslationDictionary;
    registry.en = dict;
    return dict;
  }
  return undefined;
}

export function registerClientDictionary(locale: Locale, dict: TranslationDictionary): void {
  registry[locale] = dict;
}

export function getRegisteredDictionary(locale: Locale): TranslationDictionary | undefined {
  return registry[locale] ?? readSeededDictionary(locale);
}

export function loadClientDictionary(locale: Locale): Promise<TranslationDictionary> {
  const existing = getRegisteredDictionary(locale);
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
  const dict = getRegisteredDictionary(locale) ?? getRegisteredDictionary(DEFAULT_LOCALE);
  const fallback = getRegisteredDictionary(DEFAULT_LOCALE);
  return (key: TranslationKey, params?: TranslationParams) =>
    translateFromDictionary(dict, fallback, key, params);
}
