"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  COLOR_SCHEME_KEY,
  applyColorScheme,
  isColorScheme,
  persistColorScheme,
  readExplicitColorScheme,
  resolveEffectiveColorScheme,
  type ColorScheme,
} from "@/lib/mken/color-scheme";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface SurfaceThemeRegistration {
  defaultScheme?: ColorScheme;
  darkEnabled?: boolean;
}

interface ColorSchemeContextValue {
  scheme: ColorScheme;
  explicitScheme: ColorScheme | null;
  defaultScheme: ColorScheme;
  /** Immutable SSR-rendered scheme from root layout props (hydration-safe across Suspense). */
  ssrScheme: ColorScheme;
  /** Immutable SSR dark-mode allowance from root layout props (hydration-safe across Suspense). */
  ssrDarkEnabled: boolean;
  hydrated: boolean;
  darkEnabled: boolean;
  setDarkEnabled: (allowed: boolean) => void;
  registerSurfaceTheme: (id: string, config: SurfaceThemeRegistration) => void;
  unregisterSurfaceTheme: (id: string) => void;
  setScheme: (scheme: ColorScheme) => void;
  toggleScheme: () => void;
}

interface SurfaceEntry {
  id: string;
  config: SurfaceThemeRegistration;
}

const ColorSchemeContext = createContext<ColorSchemeContextValue | undefined>(undefined);

export function ColorSchemeProvider({
  initialDefaultScheme = "light",
  initialDarkEnabled = true,
  children,
}: {
  initialDefaultScheme?: ColorScheme;
  initialDarkEnabled?: boolean;
  children: React.ReactNode;
}) {
  const [explicitScheme, setExplicitScheme] = useState<ColorScheme | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [darkEnabledOverride, setDarkEnabledOverride] = useState<boolean | null>(null);
  const [surfaces, setSurfaces] = useState<SurfaceEntry[]>([]);

  useIsomorphicLayoutEffect(() => {
    setExplicitScheme(readExplicitColorScheme());
    setHydrated(true);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== COLOR_SCHEME_KEY) return;
      setExplicitScheme(isColorScheme(event.newValue) ? event.newValue : null);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const registerSurfaceTheme = useCallback(
    (id: string, config: SurfaceThemeRegistration) => {
      setSurfaces((prev) => {
        const existingIdx = prev.findIndex((entry) => entry.id === id);
        if (existingIdx !== -1) {
          const existing = prev[existingIdx].config;
          if (
            existing.defaultScheme === config.defaultScheme &&
            existing.darkEnabled === config.darkEnabled
          ) {
            return prev;
          }
          const copy = prev.slice();
          copy[existingIdx] = { id, config };
          return copy;
        }
        return [...prev, { id, config }];
      });
    },
    []
  );

  const unregisterSurfaceTheme = useCallback((id: string) => {
    setSurfaces((prev) => {
      if (!prev.some((entry) => entry.id === id)) return prev;
      return prev.filter((entry) => entry.id !== id);
    });
  }, []);

  const setDarkEnabled = useCallback((allowed: boolean) => {
    setDarkEnabledOverride(allowed);
  }, []);

  const activeSurfaceDefault = useMemo<ColorScheme>(() => {
    for (let i = surfaces.length - 1; i >= 0; i -= 1) {
      const candidate = surfaces[i].config.defaultScheme;
      if (candidate === "dark" || candidate === "light") return candidate;
    }
    return initialDefaultScheme === "dark" ? "dark" : "light";
  }, [surfaces, initialDefaultScheme]);

  const darkEnabled = useMemo<boolean>(() => {
    for (let i = surfaces.length - 1; i >= 0; i -= 1) {
      if (typeof surfaces[i].config.darkEnabled === "boolean") {
        return surfaces[i].config.darkEnabled as boolean;
      }
    }
    if (darkEnabledOverride !== null) return darkEnabledOverride;
    return initialDarkEnabled;
  }, [surfaces, darkEnabledOverride, initialDarkEnabled]);

  const scheme = useMemo<ColorScheme>(
    () =>
      resolveEffectiveColorScheme({
        darkEnabled,
        explicitPreference: hydrated ? explicitScheme : null,
        defaultScheme: activeSurfaceDefault,
      }),
    [darkEnabled, hydrated, explicitScheme, activeSurfaceDefault]
  );

  useIsomorphicLayoutEffect(() => {
    if (!hydrated) return;
    applyColorScheme(scheme, { explicit: darkEnabled && explicitScheme !== null });
  }, [hydrated, scheme, darkEnabled, explicitScheme]);

  const setScheme = useCallback(
    (next: ColorScheme) => {
      const resolved = !darkEnabled && next === "dark" ? "light" : next;
      if (!darkEnabled) {
        applyColorScheme("light", { explicit: false });
        return;
      }
      setExplicitScheme(resolved);
      persistColorScheme(resolved);
    },
    [darkEnabled]
  );

  const toggleScheme = useCallback(() => {
    setScheme(scheme === "dark" ? "light" : "dark");
  }, [scheme, setScheme]);

  const ssrDarkEnabled = initialDarkEnabled !== false;
  const ssrScheme: ColorScheme =
    ssrDarkEnabled && initialDefaultScheme === "dark" ? "dark" : "light";

  const value = useMemo(
    () => ({
      scheme,
      explicitScheme,
      defaultScheme: activeSurfaceDefault,
      ssrScheme,
      ssrDarkEnabled,
      hydrated,
      darkEnabled,
      setDarkEnabled,
      registerSurfaceTheme,
      unregisterSurfaceTheme,
      setScheme,
      toggleScheme,
    }),
    [
      scheme,
      explicitScheme,
      activeSurfaceDefault,
      ssrScheme,
      ssrDarkEnabled,
      hydrated,
      darkEnabled,
      setDarkEnabled,
      registerSurfaceTheme,
      unregisterSurfaceTheme,
      setScheme,
      toggleScheme,
    ]
  );

  return <ColorSchemeContext.Provider value={value}>{children}</ColorSchemeContext.Provider>;
}

export function useColorScheme() {
  const ctx = useContext(ColorSchemeContext);
  if (!ctx) throw new Error("useColorScheme must be used within ColorSchemeProvider");
  return ctx;
}

export function useOptionalColorScheme(): ColorSchemeContextValue | null {
  return useContext(ColorSchemeContext) ?? null;
}

/**
 * Registers a storefront or booking surface's default color scheme and dark-mode
 * allowance with ColorSchemeProvider, returning the effective mode to display.
 * Hydration-safe: matches SSR default on first render, then applies any stored
 * visitor preference synchronously before paint.
 */
export function useStorefrontColorSchemeSync(options: {
  defaultScheme?: ColorScheme | null;
  darkEnabled?: boolean;
  active?: boolean;
}): ColorScheme {
  const ctx = useOptionalColorScheme();
  const id = useId();
  const [mounted, setMounted] = useState(false);
  const active = options.active !== false;
  const surfaceDefault: ColorScheme = options.defaultScheme === "dark" ? "dark" : "light";
  const surfaceDarkEnabled = options.darkEnabled !== false;

  useIsomorphicLayoutEffect(() => {
    setMounted(true);
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!ctx || !active) return;
    ctx.registerSurfaceTheme(id, {
      defaultScheme: surfaceDefault,
      darkEnabled: surfaceDarkEnabled,
    });
    return () => {
      ctx.unregisterSurfaceTheme(id);
    };
  }, [ctx, id, active, surfaceDefault, surfaceDarkEnabled]);

  const effectiveDarkEnabled = active
    ? surfaceDarkEnabled
    : (ctx?.darkEnabled ?? true);

  return resolveEffectiveColorScheme({
    darkEnabled: effectiveDarkEnabled,
    explicitPreference: mounted && ctx?.hydrated ? ctx.explicitScheme : null,
    defaultScheme: active ? surfaceDefault : (mounted ? (ctx?.defaultScheme ?? "light") : (ctx?.ssrScheme ?? "light")),
  });
}
