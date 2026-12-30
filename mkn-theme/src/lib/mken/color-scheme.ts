export const COLOR_SCHEME_KEY = "mken-color-scheme";
export const COLOR_SCHEME_EXPLICIT_ATTR = "data-scheme-explicit";
export const COLOR_SCHEME_DEFAULT_ATTR = "data-default-scheme";
export const COLOR_SCHEME_DARK_ENABLED_ATTR = "data-dark-enabled";

export type ColorScheme = "light" | "dark";

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === "light" || value === "dark";
}

/**
 * Reads the visitor's explicit saved color-scheme choice from localStorage.
 * Returns `null` when the visitor has not explicitly chosen a mode yet.
 */
export function readExplicitColorScheme(): ColorScheme | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(COLOR_SCHEME_KEY);
    return isColorScheme(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function readStoredColorScheme(fallback: ColorScheme = "light"): ColorScheme {
  return readExplicitColorScheme() ?? fallback;
}

/**
 * Resolves the effective displayed color scheme:
 * 1) If dark mode is disabled (`darkEnabled === false`), always `"light"`.
 * 2) Otherwise, if the visitor explicitly chose a mode, that choice wins.
 * 3) Otherwise, fall back to the active surface/tenant `defaultScheme`.
 */
export function resolveEffectiveColorScheme(options: {
  darkEnabled: boolean;
  explicitPreference: ColorScheme | null;
  defaultScheme?: ColorScheme | null;
}): ColorScheme {
  if (!options.darkEnabled) return "light";
  if (options.explicitPreference) return options.explicitPreference;
  return options.defaultScheme === "dark" ? "dark" : "light";
}

export function applyColorScheme(
  scheme: ColorScheme,
  options?: { explicit?: boolean }
) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-scheme", scheme);
  root.style.colorScheme = scheme;
  if (options?.explicit === true) {
    root.setAttribute(COLOR_SCHEME_EXPLICIT_ATTR, "true");
  } else if (options?.explicit === false) {
    root.removeAttribute(COLOR_SCHEME_EXPLICIT_ATTR);
  }
}

export function persistColorScheme(scheme: ColorScheme) {
  applyColorScheme(scheme, { explicit: true });
  try {
    window.localStorage.setItem(COLOR_SCHEME_KEY, scheme);
  } catch {
    /* private mode */
  }
}

/**
 * Inline beforeInteractive bootstrap script that aligns `<html data-scheme>`
 * with any explicit visitor choice (or the SSR surface default) before first paint.
 */
export function buildColorSchemeInitScript(): string {
  return `(function(){try{var r=document.documentElement;var allow=r.getAttribute("${COLOR_SCHEME_DARK_ENABLED_ATTR}")!=="false";var def=r.getAttribute("${COLOR_SCHEME_DEFAULT_ATTR}")==="dark"?"dark":"light";var st=localStorage.getItem("${COLOR_SCHEME_KEY}");var exp=st==="dark"||st==="light";var s=!allow?"light":(exp?st:def);r.setAttribute("data-scheme",s);if(exp&&allow){r.setAttribute("${COLOR_SCHEME_EXPLICIT_ATTR}","true");}else{r.removeAttribute("${COLOR_SCHEME_EXPLICIT_ATTR}");}r.style.colorScheme=s;}catch(e){var r=document.documentElement;var def=r.getAttribute("${COLOR_SCHEME_DEFAULT_ATTR}")==="dark"?"dark":"light";var allow=r.getAttribute("${COLOR_SCHEME_DARK_ENABLED_ATTR}")!=="false";var s=allow?def:"light";r.setAttribute("data-scheme",s);r.removeAttribute("${COLOR_SCHEME_EXPLICIT_ATTR}");r.style.colorScheme=s;}})();`;
}
