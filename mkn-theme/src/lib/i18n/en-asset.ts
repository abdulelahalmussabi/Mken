import { createHash } from "node:crypto";
import { enDictionary } from "./dictionaries/en";
import { CLIENT_EN_DICT_GLOBAL, SSR_EN_DICT_SYMBOL } from "./translator";

if (typeof window === "undefined") {
  (globalThis as Record<symbol, unknown>)[SSR_EN_DICT_SYMBOL] = enDictionary;
}

const serializedEnDictionary = JSON.stringify(enDictionary)
  .replace(/</g, "\\u003c")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");

export const EN_DICTIONARY_SCRIPT_BODY = `window.${CLIENT_EN_DICT_GLOBAL}=${serializedEnDictionary};`;

export const EN_DICTIONARY_VERSION = createHash("sha256")
  .update(EN_DICTIONARY_SCRIPT_BODY)
  .digest("hex")
  .slice(0, 12);

export const EN_DICTIONARY_SCRIPT_URL = `/api/i18n/en?v=${EN_DICTIONARY_VERSION}`;
