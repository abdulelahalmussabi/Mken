import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  normalizeLocale,
  type Locale,
  type TenantI18nConfig,
} from "./config";

export interface ResolveLocaleInput {
  /** Explicit URL query override (?lang=ar|en). */
  queryLocale?: string | null;
  /** Explicit authenticated account preference (admin/merchant/staff). */
  accountLocale?: string | null;
  /** Explicit browser/visitor preference (mkn_lang cookie or localStorage). */
  cookieLocale?: string | null;
  /** Storefront default language configured by the merchant. */
  merchantDefaultLocale?: string | null;
  /** Storefront enabled languages configured by the merchant (if on a storefront). */
  enabledLocales?: readonly string[] | null;
  /** Browser Accept-Language header value. */
  acceptLanguage?: string | null;
  /** Optional request pathname; `/admin` and `/admin/*` routes default to Arabic unless explicitly chosen. */
  pathname?: string | null;
  /** When true, ignore Accept-Language and fall back to DEFAULT_LOCALE unless explicitly chosen. */
  ignoreAcceptLanguage?: boolean;
}

/**
 * Returns true for admin UI routes (`/admin`, `/admin/login`, `/admin/**`),
 * where the interface defaults to Arabic unless the user explicitly chooses a language.
 */
export function isAdminRoutePath(pathname: string | null | undefined): boolean {
  if (!pathname || typeof pathname !== "string") return false;
  const clean = pathname.split("?")[0].trim();
  return clean === "/admin" || clean.startsWith("/admin/");
}

export function normalizeTenantI18n(raw: unknown): TenantI18nConfig {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const defaultLocale = normalizeLocale(obj.defaultLocale) ?? DEFAULT_LOCALE;
  const rawEnabled = Array.isArray(obj.enabledLocales) ? obj.enabledLocales : [...SUPPORTED_LOCALES];
  const deduped: Locale[] = [];
  for (const item of rawEnabled) {
    const loc = normalizeLocale(item);
    if (loc && !deduped.includes(loc)) deduped.push(loc);
  }
  if (!deduped.includes(defaultLocale)) {
    deduped.unshift(defaultLocale);
  }
  if (deduped.length === 0) {
    deduped.push(DEFAULT_LOCALE);
  }
  return { defaultLocale, enabledLocales: deduped };
}

function allowedSet(enabledLocales?: readonly string[] | null): Locale[] {
  if (!enabledLocales || enabledLocales.length === 0) return [...SUPPORTED_LOCALES];
  const out: Locale[] = [];
  for (const item of enabledLocales) {
    const loc = normalizeLocale(item);
    if (loc && !out.includes(loc)) out.push(loc);
  }
  return out.length > 0 ? out : [...SUPPORTED_LOCALES];
}

export function parseAcceptLanguage(
  header: string | null | undefined,
  allowed: readonly Locale[] = SUPPORTED_LOCALES
): Locale | null {
  if (!header || typeof header !== "string") return null;
  const parsed = header
    .split(",")
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().split(";");
      let q = 1;
      for (const p of params) {
        const [k, v] = p.trim().split("=");
        if (k === "q" && v !== undefined) {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0 && n <= 1) q = n;
        }
      }
      return { tag: rawTag?.trim() || "", q, index };
    })
    .filter((item) => item.tag && item.q > 0)
    .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.index - b.index));

  for (const item of parsed) {
    const loc = normalizeLocale(item.tag);
    if (loc && allowed.includes(loc)) return loc;
  }
  return null;
}

/**
 * Strict resolution order:
 * 1. Explicit user choice: query override -> saved account preference -> browser cookie/storage
 * 2. Merchant storefront default language
 * 3. Browser Accept-Language (skipped on `/admin/**` routes or when `ignoreAcceptLanguage` is set)
 * 4. Arabic fallback (or first enabled locale if merchant restricted languages)
 */
export function resolveLocale(input: ResolveLocaleInput): Locale {
  const allowed = allowedSet(input.enabledLocales);
  const skipAcceptLanguage =
    Boolean(input.ignoreAcceptLanguage) || isAdminRoutePath(input.pathname);
  const pick = (candidate: string | null | undefined): Locale | null => {
    const loc = normalizeLocale(candidate);
    if (loc && allowed.includes(loc)) return loc;
    return null;
  };

  return (
    pick(input.queryLocale) ??
    pick(input.accountLocale) ??
    pick(input.cookieLocale) ??
    pick(input.merchantDefaultLocale) ??
    (skipAcceptLanguage ? null : parseAcceptLanguage(input.acceptLanguage, allowed)) ??
    (allowed.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : allowed[0])
  );
}
