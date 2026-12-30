"use client";

import React, { useMemo } from "react";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import {
  adaptResolvedTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

export interface StorefrontThemeScopeProps {
  theme?: ResolvedTenantTheme | null;
  darkModeEnabled?: boolean;
  /** When false, reads the active scheme without overriding surface defaults (e.g. unbound /book). */
  registerSurface?: boolean;
  /** When true, styles the container as a sticky header bar using semantic nav-bg. */
  headerBar?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Client wrapper for server-rendered storefront surfaces (e.g. /book layout bar).
 * Syncs the tenant's default mode and darkModeEnabled setting into ColorSchemeContext
 * and reacts immediately to visitor toggles without pinning dark mode.
 */
export function StorefrontThemeScope({
  theme = null,
  darkModeEnabled = true,
  registerSurface = true,
  headerBar = false,
  className = "",
  style,
  children,
}: StorefrontThemeScopeProps) {
  const effectiveMode = useStorefrontColorSchemeSync({
    defaultScheme: theme?.defaultMode ?? theme?.mode ?? "light",
    darkEnabled: darkModeEnabled,
    active: Boolean(registerSurface && theme),
  });

  const effectiveTheme = useMemo(
    () => (theme ? adaptResolvedTenantTheme(theme, effectiveMode) : null),
    [theme, effectiveMode]
  );

  const cssVars = useMemo(
    () => (effectiveTheme ? tenantThemeCssVars(effectiveTheme) : undefined),
    [effectiveTheme]
  );

  const isDark = effectiveTheme ? effectiveTheme.isDark : effectiveMode === "dark";

  return (
    <div
      data-storefront-theme={effectiveTheme?.mode}
      data-storefront-custom-bg={effectiveTheme?.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={effectiveTheme?.hasCustomSurface ? "true" : undefined}
      className={`${className}${isDark && effectiveTheme ? " dark" : ""}`}
      style={{
        ...(cssVars as React.CSSProperties | undefined),
        ...(headerBar && effectiveTheme?.isDark
          ? {
              backgroundColor: "var(--nav-bg)",
              borderBottomColor: effectiveTheme.borderColor,
              color: effectiveTheme.textColor,
            }
          : {}),
        ...style,
      }}
    >
      {children}
    </div>
  );
}
