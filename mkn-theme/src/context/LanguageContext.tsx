"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  cookieDomainForHost,
  localeDir,
  normalizeLocale,
  type Direction,
  type Locale,
} from "@/lib/i18n/config";
import { resolveLocale } from "@/lib/i18n/resolve";
import {
  createClientTranslator,
  getRegisteredDictionary,
  loadClientDictionary,
  registerClientDictionary,
} from "@/lib/i18n/client-registry";
import { arDictionary, type TranslationKey } from "@/lib/i18n/dictionaries/ar";
import type { TranslationParams } from "@/lib/i18n/translator";

// Register the default Arabic dictionary synchronously so SSR/hydration on default
// Arabic routes (including /admin/**) needs no extra chunk, while English stays lazy.
registerClientDictionary("ar", arDictionary);

export interface LanguageContextValue {
  locale: Locale;
  dir: Direction;
  isRtl: boolean;
  allowedLocales: readonly Locale[];
  setLocale: (next: Locale, opts?: { skipAccountSync?: boolean }) => void;
  toggleLocale: () => void;
  setStorefrontLocaleScope: (scope: { defaultLocale?: Locale; enabledLocales?: Locale[] } | null) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export const LOCALE_CHANGED_EVENT = "mken:locale-changed";

function readQueryLocale(): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeLocale(new URLSearchParams(window.location.search).get("lang"));
  } catch {
    return null;
  }
}

function readCookieLocale(): Locale | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)mkn_lang=([^;]+)/);
  return match ? normalizeLocale(decodeURIComponent(match[1])) : null;
}

function readStorageLocale(): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * Returns true when the browser/URL already holds an explicit user locale choice
 * (`?lang=`, `mkn_lang` cookie, or `localStorage.mkn_lang`). Used by session
 * providers so stale account metadata never reverts an explicit switch made on
 * the public homepage or another surface.
 */
export function hasExplicitClientLocaleChoice(): boolean {
  return Boolean(readQueryLocale() || readCookieLocale() || readStorageLocale());
}

export function writeClientLocalePersistence(locale: Locale): void {
  if (typeof document !== "undefined") {
    const domain = cookieDomainForHost(window.location.hostname);
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    if (domain) {
      // Clear any stale host-only `mkn_lang` cookie so `.mken.live` stays authoritative across reloads.
      document.cookie = `${LOCALE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
    const domainAttr = domain ? `; Domain=${domain}` : "";
    document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${domainAttr}${secure}`;
    document.documentElement.lang = locale;
    document.documentElement.dir = localeDir(locale);
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore storage errors in restricted browsing modes
    }
  }
}

async function persistAccountLocaleInBackground(locale: Locale): Promise<void> {
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(LOCALE_CHANGED_EVENT, { detail: { locale } }));
    }
    await fetch("/api/locale", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale }),
      keepalive: true,
    });
  } catch {
    // Fail safely: cookie + localStorage already persisted the choice.
  }
}

export function LanguageProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [dictVersion, setDictVersion] = useState(0);
  const [allowedLocales, setAllowedLocales] = useState<readonly Locale[]>(SUPPORTED_LOCALES);
  const explicitChoiceRef = useRef<boolean>(false);
  const localeReqRef = useRef(0);

  const applyLocaleWithDict = useCallback(
    (target: Locale, onApplied?: () => void) => {
      const reqId = ++localeReqRef.current;
      if (getRegisteredDictionary(target)) {
        setLocaleState(target);
        onApplied?.();
        return;
      }
      void loadClientDictionary(target)
        .then(() => {
          if (localeReqRef.current !== reqId) return;
          setDictVersion((v) => v + 1);
          setLocaleState(target);
          onApplied?.();
        })
        .catch(() => {
          if (localeReqRef.current !== reqId) return;
          setLocaleState(target);
          onApplied?.();
        });
    },
    []
  );

  // Sync document lang/dir whenever locale changes
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = localeDir(locale);
  }, [locale]);

  // Ensure the active locale dictionary is loaded if rendered without a server seed.
  useEffect(() => {
    if (getRegisteredDictionary(locale)) return;
    let cancelled = false;
    void loadClientDictionary(locale)
      .then(() => {
        if (!cancelled) setDictVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [locale]);

  // On mount and when navigating across routes (e.g. storefront -> /admin),
  // reconcile URL ?lang=, cookie/localStorage choice, and admin Arabic default.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const queryLoc = normalizeLocale(params.get("lang"));
    const cookieLoc = readCookieLocale();
    const storageLoc = readStorageLocale();
    const hasExplicitStorageOrQuery = Boolean(queryLoc || cookieLoc || storageLoc);
    if (hasExplicitStorageOrQuery) {
      explicitChoiceRef.current = true;
    }
    const currentPath = pathname || window.location.pathname;
    const resolved = resolveLocale({
      queryLocale: queryLoc,
      cookieLocale: cookieLoc ?? storageLoc,
      acceptLanguage: navigator.language,
      pathname: currentPath,
    });
    if (queryLoc) {
      writeClientLocalePersistence(queryLoc);
    } else if (!cookieLoc && storageLoc) {
      writeClientLocalePersistence(storageLoc);
    }
    if (resolved !== locale && (!explicitChoiceRef.current || hasExplicitStorageOrQuery)) {
      queueMicrotask(() =>
        applyLocaleWithDict(resolved, () => {
          if (queryLoc || (!cookieLoc && storageLoc)) {
            try {
              router.refresh();
            } catch {
              // ignore if router refresh unavailable
            }
          }
        })
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const setLocale = useCallback(
    (next: Locale, opts?: { skipAccountSync?: boolean }) => {
      const normalized = normalizeLocale(next) ?? DEFAULT_LOCALE;
      explicitChoiceRef.current = true;
      writeClientLocalePersistence(normalized);
      if (!opts?.skipAccountSync) {
        void persistAccountLocaleInBackground(normalized);
      }
      applyLocaleWithDict(normalized, () => {
        // Refresh server components in-place (App Router preserves client form state)
        try {
          router.refresh();
        } catch {
          // ignore if router refresh unavailable
        }
      });
    },
    [router, applyLocaleWithDict]
  );

  const toggleLocale = useCallback(() => {
    const pool = allowedLocales.length > 0 ? allowedLocales : SUPPORTED_LOCALES;
    const idx = pool.indexOf(locale);
    const next = pool[(idx + 1) % pool.length] ?? DEFAULT_LOCALE;
    setLocale(next);
  }, [allowedLocales, locale, setLocale]);

  const setStorefrontLocaleScope = useCallback(
    (scope: { defaultLocale?: Locale; enabledLocales?: Locale[] } | null) => {
      if (!scope) {
        setAllowedLocales(SUPPORTED_LOCALES);
        return;
      }
      const nextAllowed =
        scope.enabledLocales && scope.enabledLocales.length > 0
          ? scope.enabledLocales
          : SUPPORTED_LOCALES;
      setAllowedLocales(nextAllowed);

      const cookieLoc = readCookieLocale() ?? readStorageLocale();
      const queryLoc =
        typeof window !== "undefined"
          ? normalizeLocale(new URLSearchParams(window.location.search).get("lang"))
          : null;

      const resolved = resolveLocale({
        queryLocale: queryLoc,
        cookieLocale: explicitChoiceRef.current ? cookieLoc ?? locale : cookieLoc,
        merchantDefaultLocale: scope.defaultLocale ?? null,
        enabledLocales: nextAllowed,
        acceptLanguage: typeof navigator !== "undefined" ? navigator.language : null,
      });

      if (resolved !== locale) {
        if (typeof document !== "undefined") {
          document.documentElement.lang = resolved;
          document.documentElement.dir = localeDir(resolved);
        }
        applyLocaleWithDict(resolved);
      }
    },
    [locale, applyLocaleWithDict]
  );

  const dir = localeDir(locale);
  // dictVersion triggers recomputation when a lazily loaded dictionary becomes available.
  const translator = useMemo(() => {
    void dictVersion;
    return createClientTranslator(locale);
  }, [locale, dictVersion]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      dir,
      isRtl: dir === "rtl",
      allowedLocales,
      setLocale,
      toggleLocale,
      setStorefrontLocaleScope,
      t: translator,
    }),
    [locale, dir, allowedLocales, setLocale, toggleLocale, setStorefrontLocaleScope, translator]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    // Safe fallback if rendered outside provider (e.g., isolated unit test)
    return {
      locale: DEFAULT_LOCALE,
      dir: "rtl",
      isRtl: true,
      allowedLocales: SUPPORTED_LOCALES,
      setLocale: () => {},
      toggleLocale: () => {},
      setStorefrontLocaleScope: () => {},
      t: createClientTranslator(DEFAULT_LOCALE),
    };
  }
  return ctx;
}
