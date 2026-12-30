/**
 * Pure tenant storefront theme & brand color normalization, WCAG contrast
 * calculation, precedence resolution, and CSS custom property generation.
 *
 * Stored in `config_data.theme`:
 * {
 *   mode?: "light" | "dark";
 *   primaryColor?: string;
 *   secondaryColor?: string;
 *   accentColor?: string;
 *   backgroundColor?: string;
 *   surfaceColor?: string;
 * }
 */

export type StorefrontThemeMode = "light" | "dark";

export interface TenantThemeConfig {
  mode?: StorefrontThemeMode;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  backgroundColor?: string;
  surfaceColor?: string;
}

export interface CustomThemeLike {
  id?: string;
  accentColor?: string;
  badgeBg?: string;
  bgGradient?: string;
}

export interface ResolveTenantThemeInput {
  /** Raw or normalized `config_data.theme`. Legacy string values are safely ignored. */
  theme?: unknown;
  /** Tenant `config_data.customThemes` list (optional). */
  customThemes?: ReadonlyArray<CustomThemeLike> | null;
  /** Active theme ID (`config_data.occasionPack.forceId` or `appearance.resolvedTheme`). */
  forceId?: string | null;
  /** Already-resolved active custom theme (e.g. `appearance.customTheme`). */
  activeCustomTheme?: CustomThemeLike | null;
  /** Fallback primary/accent color when neither `config_data.theme` nor an active custom theme defines colors. */
  fallbackPrimary?: string | null;
  /**
   * Optional visitor display-mode override (`"light"` or `"dark"`).
   * When omitted, uses the tenant's configured default mode.
   * When opposite of the tenant's default mode, custom background/surface for
   * the default mode are replaced with readable defaults for the displayed mode.
   */
  displayMode?: StorefrontThemeMode | null;
}

export interface ResolvedTenantTheme {
  /** Effective currently displayed mode (`displayMode` if provided, else `defaultMode`). */
  mode: StorefrontThemeMode;
  /** Tenant's configured default mode from `config_data.theme.mode` (defaults to `"light"`). */
  defaultMode: StorefrontThemeMode;
  isDark: boolean;
  /** True when explicit `config_data.theme` brand colors or an active customTheme apply. */
  hasBrandColors: boolean;
  /** True when the tenant's custom `backgroundColor` is actively applied in the current display mode. */
  hasCustomBackground: boolean;
  /** True when the tenant's custom `surfaceColor` is actively applied in the current display mode. */
  hasCustomSurface: boolean;
  /** Saved custom backgroundColor for `defaultMode` (preserved across mode toggles). */
  customBackgroundColor?: string;
  /** Saved custom surfaceColor for `defaultMode` (preserved across mode toggles). */
  customSurfaceColor?: string;
  primaryColor: string;
  primaryFg: string;
  secondaryColor: string;
  secondaryFg: string;
  accentColor: string;
  accentFg: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
}

export const CONTRAST_DARK_FG = "#0f172a";
export const CONTRAST_LIGHT_FG = "#ffffff";

export const LIGHT_DEFAULT_PRIMARY = "#059669";
export const DARK_DEFAULT_PRIMARY = "#10b981";

export const LIGHT_DEFAULT_BG = "#f8fafc";
export const LIGHT_DEFAULT_SURFACE = "#ffffff";
export const LIGHT_DEFAULT_TEXT = "#09090b";
export const LIGHT_DEFAULT_MUTED = "#475569";
export const LIGHT_DEFAULT_BORDER = "rgba(0,0,0,0.12)";

export const DARK_DEFAULT_BG = "#101114";
export const DARK_DEFAULT_SURFACE = "#181a1f";
export const DARK_DEFAULT_TEXT = "#f8fafc";
export const DARK_DEFAULT_MUTED = "#94a3b8";
export const DARK_DEFAULT_BORDER = "rgba(255,255,255,0.1)";

export const THEME_COLOR_FIELDS = [
  "primaryColor",
  "secondaryColor",
  "accentColor",
  "backgroundColor",
  "surfaceColor",
] as const;

export type ThemeColorField = (typeof THEME_COLOR_FIELDS)[number];

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Validates and normalizes `#RGB` or `#RRGGBB` hex colors to lowercase `#rrggbb`.
 * Returns `undefined` for empty or invalid values.
 */
export function sanitizeHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) return undefined;
  const hex = match[1].toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}

export function isValidHexColor(value: unknown): boolean {
  return sanitizeHexColor(value) !== undefined;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = sanitizeHexColor(hex);
  if (!clean) return null;
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(16, 17, 20, ${alpha})`;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${clamped})`;
}

/**
 * Computes WCAG 2.1 relative luminance in [0, 1] for a valid hex color.
 */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const linearize = (channel: number) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linearize(rgb.r) +
    0.7152 * linearize(rgb.g) +
    0.0722 * linearize(rgb.b)
  );
}

/**
 * Computes WCAG 2.1 contrast ratio in [1, 21] between two hex colors.
 */
export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Picks the higher-contrast WCAG foreground text color (`#0f172a` vs `#ffffff`)
 * for any background hex color.
 */
export function getContrastTextColor(
  bgHex: string,
  fallback: "#0f172a" | "#ffffff" = CONTRAST_LIGHT_FG
): "#0f172a" | "#ffffff" {
  const clean = sanitizeHexColor(bgHex);
  if (!clean) return fallback;
  const darkContrast = contrastRatio(clean, CONTRAST_DARK_FG);
  const lightContrast = contrastRatio(clean, CONTRAST_LIGHT_FG);
  return darkContrast > lightContrast ? CONTRAST_DARK_FG : CONTRAST_LIGHT_FG;
}

function blendHex(hexA: string, hexB: string, ratioB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return hexA;
  const t = Math.max(0, Math.min(1, ratioB));
  const mix = (x: number, y: number) =>
    Math.round(x * (1 - t) + y * t)
      .toString(16)
      .padStart(2, "0");
  return `#${mix(a.r, b.r)}${mix(a.g, b.g)}${mix(a.b, b.b)}`;
}

/**
 * Ensures a solid brand fill background + contrasting foreground pair meets
 * WCAG AA (`minRatio`, default 4.5:1) while preserving the brand hue.
 * If the color already satisfies `minRatio` with `#0f172a` or `#ffffff`,
 * the original hex color is returned unchanged.
 */
export function readableFillWithContrast(
  bgHex: string,
  minRatio = 4.5,
  fallbackBg = "#047857"
): { backgroundColor: string; color: "#0f172a" | "#ffffff" } {
  const clean = sanitizeHexColor(bgHex) || sanitizeHexColor(fallbackBg) || "#047857";
  const initialFg = getContrastTextColor(clean);
  if (contrastRatio(clean, initialFg) >= minRatio) {
    return { backgroundColor: clean, color: initialFg };
  }

  // Pick the direction (darken for white text vs lighten for dark text) that
  // reaches `minRatio` in the fewest blend steps so the brand color stays recognizable.
  for (let step = 1; step <= 16; step++) {
    const t = step * 0.0625;
    const darker = blendHex(clean, CONTRAST_DARK_FG, t);
    const darkPairOk = contrastRatio(darker, CONTRAST_LIGHT_FG) >= minRatio;
    const lighter = blendHex(clean, CONTRAST_LIGHT_FG, t);
    const lightPairOk = contrastRatio(lighter, CONTRAST_DARK_FG) >= minRatio;

    if (darkPairOk && lightPairOk) {
      return initialFg === CONTRAST_LIGHT_FG
        ? { backgroundColor: darker, color: CONTRAST_LIGHT_FG }
        : { backgroundColor: lighter, color: CONTRAST_DARK_FG };
    }
    if (darkPairOk) return { backgroundColor: darker, color: CONTRAST_LIGHT_FG };
    if (lightPairOk) return { backgroundColor: lighter, color: CONTRAST_DARK_FG };
  }

  return { backgroundColor: CONTRAST_DARK_FG, color: CONTRAST_LIGHT_FG };
}

/**
 * Ensures an accent/link/icon color remains legible on a given surface hex
 * background (e.g. lightening a deep purple on `#181a1f` or darkening bright
 * yellow on `#ffffff`).
 */
export function readableAccentOnSurface(
  accentHex: string,
  surfaceHex: string,
  minRatio = 4.5
): string {
  const accent = sanitizeHexColor(accentHex);
  const surface = sanitizeHexColor(surfaceHex);
  if (!accent || !surface) return accent || accentHex;
  if (contrastRatio(accent, surface) >= minRatio) return accent;

  const target = relativeLuminance(surface) < 0.25 ? CONTRAST_LIGHT_FG : CONTRAST_DARK_FG;
  for (let step = 1; step <= 16; step++) {
    const candidate = blendHex(accent, target, step * 0.0625);
    if (contrastRatio(candidate, surface) >= minRatio) return candidate;
  }
  return target;
}

/**
 * Normalizes raw `config_data.theme` into a clean `TenantThemeConfig`.
 * Safely ignores legacy string values (e.g. "ocean" / "terracotta") and invalid hex strings.
 */
export function normalizeTenantTheme(raw: unknown): TenantThemeConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { mode: "light" };
  }
  const src = raw as Record<string, unknown>;
  const mode: StorefrontThemeMode = src.mode === "dark" ? "dark" : "light";
  const out: TenantThemeConfig = { mode };

  for (const field of THEME_COLOR_FIELDS) {
    const clean = sanitizeHexColor(src[field]);
    if (clean) out[field] = clean;
  }

  return out;
}

/**
 * Validates an incoming partial theme update payload from settings APIs.
 * Empty string `""` or `null` for a color field is allowed and clears that color.
 */
export function validateTenantThemeUpdate(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return "إعدادات ألوان وثيم الموقع غير صالحة";
  }
  const src = raw as Record<string, unknown>;

  if (src.mode !== undefined && src.mode !== null && src.mode !== "light" && src.mode !== "dark") {
    return "وضع مظهر الموقع يجب أن يكون light أو dark";
  }

  for (const field of THEME_COLOR_FIELDS) {
    const val = src[field];
    if (val === undefined || val === null) continue;
    if (typeof val !== "string") {
      return `قيمة اللون (${field}) غير صالحة`;
    }
    const trimmed = val.trim();
    if (!trimmed) continue;
    if (!sanitizeHexColor(trimmed)) {
      return `قيمة اللون (${field}) يجب أن تكون بصيغة #RGB أو #RRGGBB`;
    }
  }

  return null;
}

/**
 * Merges a partial theme update onto existing `config_data.theme`.
 * Passing `null` resets the tenant theme back to defaults (returns `undefined`).
 * Passing `""` or `null` for an individual color field clears that field while keeping sibling keys.
 */
export function mergeTenantTheme(
  existingRaw: unknown,
  update: Partial<Record<keyof TenantThemeConfig, string | null | undefined>> | null
): TenantThemeConfig | undefined {
  if (update === null) return undefined;
  const current = normalizeTenantTheme(existingRaw);
  const next: TenantThemeConfig = { ...current };

  if (update.mode === "dark" || update.mode === "light") {
    next.mode = update.mode;
  }

  for (const field of THEME_COLOR_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(update, field)) continue;
    const val = update[field];
    if (val === null || val === undefined || (typeof val === "string" && !val.trim())) {
      delete next[field];
    } else {
      const clean = sanitizeHexColor(val);
      if (clean) next[field] = clean;
    }
  }

  return next;
}

/**
 * Resolves effective storefront theme & brand colors with strict precedence:
 * 1) Explicit `config_data.theme` colors (`primaryColor`, `secondaryColor`, `accentColor`)
 * 2) Active custom theme from `config_data.customThemes` matching `forceId`
 *    (`accentColor` -> primary, `badgeBg` -> secondary)
 * 3) Fallback occasion / default colors so tenants without custom colors remain unchanged.
 */
export function resolveTenantTheme(input: ResolveTenantThemeInput = {}): ResolvedTenantTheme {
  const explicit = normalizeTenantTheme(input.theme);
  const defaultMode: StorefrontThemeMode = explicit.mode === "dark" ? "dark" : "light";
  const mode: StorefrontThemeMode =
    input.displayMode === "dark" || input.displayMode === "light"
      ? input.displayMode
      : defaultMode;
  const isDark = mode === "dark";
  const isDefaultMode = mode === defaultMode;

  const forceId = typeof input.forceId === "string" ? input.forceId.trim() : "";
  const matchedCustom =
    input.activeCustomTheme ||
    (forceId && forceId !== "none" && Array.isArray(input.customThemes)
      ? input.customThemes.find((item) => item && item.id === forceId) || null
      : null);

  const customPrimary = sanitizeHexColor(matchedCustom?.accentColor);
  const customSecondary = sanitizeHexColor(matchedCustom?.badgeBg);

  const explicitPrimary = explicit.primaryColor;
  const explicitSecondary = explicit.secondaryColor;
  const explicitAccent = explicit.accentColor;

  const hasBrandColors = Boolean(
    explicitPrimary || explicitSecondary || explicitAccent || customPrimary || customSecondary
  );

  const fallbackPrimary =
    sanitizeHexColor(input.fallbackPrimary) ||
    (isDark ? DARK_DEFAULT_PRIMARY : LIGHT_DEFAULT_PRIMARY);

  const primaryColor = explicitPrimary || customPrimary || fallbackPrimary;
  const secondaryColor = explicitSecondary || customSecondary || primaryColor;
  const accentColor = explicitAccent || secondaryColor;

  const customBackgroundColor = explicit.backgroundColor;
  const customSurfaceColor = explicit.surfaceColor;

  // Custom background/surface belong to the tenant's configured default mode.
  // In the opposite display mode, fall back to readable defaults for that mode.
  const hasCustomBackground = isDefaultMode && Boolean(customBackgroundColor);
  const hasCustomSurface = isDefaultMode && Boolean(customSurfaceColor);

  const backgroundColor =
    hasCustomBackground && customBackgroundColor
      ? customBackgroundColor
      : isDark
        ? DARK_DEFAULT_BG
        : LIGHT_DEFAULT_BG;
  const surfaceColor =
    hasCustomSurface && customSurfaceColor
      ? customSurfaceColor
      : isDark
        ? DARK_DEFAULT_SURFACE
        : LIGHT_DEFAULT_SURFACE;
  const textColor = isDark ? DARK_DEFAULT_TEXT : LIGHT_DEFAULT_TEXT;
  const mutedColor = isDark ? DARK_DEFAULT_MUTED : LIGHT_DEFAULT_MUTED;
  const borderColor = isDark ? DARK_DEFAULT_BORDER : LIGHT_DEFAULT_BORDER;

  return {
    mode,
    defaultMode,
    isDark,
    hasBrandColors,
    hasCustomBackground,
    hasCustomSurface,
    ...(customBackgroundColor ? { customBackgroundColor } : {}),
    ...(customSurfaceColor ? { customSurfaceColor } : {}),
    primaryColor,
    primaryFg: getContrastTextColor(primaryColor),
    secondaryColor,
    secondaryFg: getContrastTextColor(secondaryColor),
    accentColor,
    accentFg: getContrastTextColor(accentColor),
    backgroundColor,
    surfaceColor,
    textColor,
    mutedColor,
    borderColor,
  };
}

/**
 * Adapts an already-resolved tenant theme to a visitor-selected `displayMode`.
 * - Preserves brand colors (primary/secondary/accent + WCAG foregrounds).
 * - Uses the tenant's custom background/surface when `displayMode === defaultMode`.
 * - Uses readable light/dark default backgrounds/surfaces in the opposite mode.
 * - Losslessly restores the exact custom appearance when switching back.
 */
export function adaptResolvedTenantTheme(
  resolved: ResolvedTenantTheme,
  displayMode: StorefrontThemeMode
): ResolvedTenantTheme {
  const defaultMode: StorefrontThemeMode = resolved.defaultMode === "dark" ? "dark" : resolved.defaultMode === "light" ? "light" : resolved.mode;
  const customBackgroundColor =
    resolved.customBackgroundColor ??
    (resolved.hasCustomBackground ? sanitizeHexColor(resolved.backgroundColor) : undefined);
  const customSurfaceColor =
    resolved.customSurfaceColor ??
    (resolved.hasCustomSurface ? sanitizeHexColor(resolved.surfaceColor) : undefined);

  const isDark = displayMode === "dark";
  const isDefaultMode = displayMode === defaultMode;
  const hasCustomBackground = isDefaultMode && Boolean(customBackgroundColor);
  const hasCustomSurface = isDefaultMode && Boolean(customSurfaceColor);

  let primaryColor = resolved.primaryColor;
  let secondaryColor = resolved.secondaryColor;
  let accentColor = resolved.accentColor;

  if (!resolved.hasBrandColors) {
    if (isDark && primaryColor.toLowerCase() === LIGHT_DEFAULT_PRIMARY) {
      primaryColor = DARK_DEFAULT_PRIMARY;
      if (secondaryColor.toLowerCase() === LIGHT_DEFAULT_PRIMARY) secondaryColor = DARK_DEFAULT_PRIMARY;
      if (accentColor.toLowerCase() === LIGHT_DEFAULT_PRIMARY) accentColor = DARK_DEFAULT_PRIMARY;
    } else if (!isDark && primaryColor.toLowerCase() === DARK_DEFAULT_PRIMARY) {
      primaryColor = LIGHT_DEFAULT_PRIMARY;
      if (secondaryColor.toLowerCase() === DARK_DEFAULT_PRIMARY) secondaryColor = LIGHT_DEFAULT_PRIMARY;
      if (accentColor.toLowerCase() === DARK_DEFAULT_PRIMARY) accentColor = LIGHT_DEFAULT_PRIMARY;
    }
  }

  const backgroundColor =
    hasCustomBackground && customBackgroundColor
      ? customBackgroundColor
      : isDark
        ? DARK_DEFAULT_BG
        : LIGHT_DEFAULT_BG;
  const surfaceColor =
    hasCustomSurface && customSurfaceColor
      ? customSurfaceColor
      : isDark
        ? DARK_DEFAULT_SURFACE
        : LIGHT_DEFAULT_SURFACE;

  return {
    ...resolved,
    mode: displayMode,
    defaultMode,
    isDark,
    hasCustomBackground,
    hasCustomSurface,
    ...(customBackgroundColor ? { customBackgroundColor } : {}),
    ...(customSurfaceColor ? { customSurfaceColor } : {}),
    primaryColor,
    primaryFg: getContrastTextColor(primaryColor),
    secondaryColor,
    secondaryFg: getContrastTextColor(secondaryColor),
    accentColor,
    accentFg: getContrastTextColor(accentColor),
    backgroundColor,
    surfaceColor,
    textColor: isDark ? DARK_DEFAULT_TEXT : LIGHT_DEFAULT_TEXT,
    mutedColor: isDark ? DARK_DEFAULT_MUTED : LIGHT_DEFAULT_MUTED,
    borderColor: isDark ? DARK_DEFAULT_BORDER : LIGHT_DEFAULT_BORDER,
  };
}

/**
 * Convenience resolver directly from a raw `config_data` object.
 */
export function resolveTenantThemeFromConfig(
  config: {
    theme?: unknown;
    customThemes?: ReadonlyArray<CustomThemeLike> | null;
    occasionPack?: { forceId?: string | null } | null;
  } | null | undefined,
  options?: {
    activeCustomTheme?: CustomThemeLike | null;
    resolvedThemeId?: string | null;
    fallbackPrimary?: string | null;
    displayMode?: StorefrontThemeMode | null;
  }
): ResolvedTenantTheme {
  return resolveTenantTheme({
    theme: config?.theme,
    customThemes: config?.customThemes,
    forceId: options?.resolvedThemeId ?? config?.occasionPack?.forceId ?? null,
    activeCustomTheme: options?.activeCustomTheme ?? null,
    fallbackPrimary: options?.fallbackPrimary ?? null,
    displayMode: options?.displayMode ?? null,
  });
}

export type TenantThemeCssVars = {
  "--tenant-primary": string;
  "--tenant-primary-fg": string;
  "--tenant-secondary": string;
  "--tenant-secondary-fg": string;
  "--tenant-accent": string;
  "--tenant-accent-fg": string;
  "--tenant-bg": string;
  "--tenant-surface": string;
  "--tenant-text": string;
  "--tenant-muted": string;
  "--tenant-border": string;
};

/**
 * Produces the 11 CSS custom properties for inline style injection on the
 * storefront root wrapper.
 */
export function tenantThemeCssVars(resolved: ResolvedTenantTheme): TenantThemeCssVars {
  return {
    "--tenant-primary": resolved.primaryColor,
    "--tenant-primary-fg": resolved.primaryFg,
    "--tenant-secondary": resolved.secondaryColor,
    "--tenant-secondary-fg": resolved.secondaryFg,
    "--tenant-accent": resolved.accentColor,
    "--tenant-accent-fg": resolved.accentFg,
    "--tenant-bg": resolved.backgroundColor,
    "--tenant-surface": resolved.surfaceColor,
    "--tenant-text": resolved.textColor,
    "--tenant-muted": resolved.mutedColor,
    "--tenant-border": resolved.borderColor,
  };
}

/**
 * Helper to determine if a tenant has any saved non-default theme settings.
 */
export function hasCustomThemeConfig(theme: TenantThemeConfig | null | undefined): boolean {
  if (!theme) return false;
  return (
    theme.mode === "dark" ||
    Boolean(
      theme.primaryColor ||
        theme.secondaryColor ||
        theme.accentColor ||
        theme.backgroundColor ||
        theme.surfaceColor
    )
  );
}
