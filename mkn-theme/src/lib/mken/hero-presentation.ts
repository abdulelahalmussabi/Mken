/**
 * Full-bleed storefront hero: when it is active, and how the header / promo
 * should look before and after the visitor scrolls.
 * Pure helpers so the frame, the home page, and unit tests share one decision.
 */

import type { HeaderSize } from "@/lib/mken/pages";

export type { HeaderSize };

export const HEADER_SOLID_AFTER_PX = 40;

/** Unchanged frosted header — keep this string stable for non-fullbleed tenants. */
export const HEADER_SOLID_CLASS =
  "sticky top-0 z-40 bg-white/85 dark:bg-[#09090B]/85 backdrop-blur-2xl border-b border-slate-200/80 dark:border-white/10 shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.05)] transition-colors duration-300";

/** Transparent overlay sitting on the hero media, before the visitor scrolls. */
export const HEADER_OVERLAY_CLASS =
  "sticky top-0 z-40 border-b border-transparent bg-transparent text-white shadow-none backdrop-blur-none transition-[background-color,border-color,box-shadow,color,backdrop-filter] duration-500";

/** Same frosted chrome as the solid header, with a slower cross-fade out of the overlay. */
export const HEADER_OVERLAY_SCROLLED_CLASS =
  "sticky top-0 z-40 bg-white/85 dark:bg-[#09090B]/85 backdrop-blur-2xl border-b border-slate-200/80 dark:border-white/10 shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.05)] transition-[background-color,border-color,box-shadow,color,backdrop-filter] duration-500";

export const PROMO_SOLID_CLASS =
  "w-full py-3 px-4 text-center text-xs font-bold border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 flex items-center justify-center gap-2 flex-wrap shadow-xs transition-colors";

/** Glassy strip over the hero media. White type, dark translucent plate. */
export const PROMO_GLASS_CLASS =
  "w-full py-2.5 px-4 text-center text-xs font-bold rounded-2xl border border-white/25 bg-black/40 text-white shadow-[0_10px_40px_rgba(0,0,0,0.28)] backdrop-blur-md flex items-center justify-center gap-2 flex-wrap";

export const PROMO_COUPON_SOLID_CLASS =
  "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/80 text-amber-950 dark:text-amber-200 border border-amber-300 dark:border-amber-700/80 hover:bg-amber-200 dark:hover:bg-amber-800 transition-colors cursor-pointer mr-2 shadow-xs";

export const PROMO_COUPON_GLASS_CLASS =
  "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 text-white border border-white/35 hover:bg-white/25 transition-colors cursor-pointer mr-2";

export const PROMO_CTA_SOLID_CLASS =
  "underline text-amber-800 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 font-bold mr-2 transition-colors";

export const PROMO_CTA_GLASS_CLASS =
  "underline text-white hover:text-white/80 font-bold mr-2 transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]";

export interface FullBleedInput {
  heroStyle?: string | null;
  heroVideoAsBackground?: boolean | null;
  isHome: boolean;
  heroVideoUrl?: string | null;
  heroPosterUrl?: string | null;
  heroVideoMobileUrl?: string | null;
  heroImage?: string | null;
}

function hasMedia(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** True when the tenant configured a desktop or mobile hero video URL. */
export function hasHeroVideo(
  input: Pick<FullBleedInput, "heroVideoUrl" | "heroVideoMobileUrl">
): boolean {
  return hasMedia(input.heroVideoUrl) || hasMedia(input.heroVideoMobileUrl);
}

/**
 * Resolves the effective hero layout style.
 * Whenever a tenant has a non-empty `heroVideoUrl` or `heroVideoMobileUrl`,
 * full-bleed background playback is the default unless explicitly opted out
 * via `heroVideoAsBackground: false`. Tenants without a hero video keep their
 * existing behavior unchanged (`"fullbleed"` only if explicitly selected).
 */
export function resolveHeroStyle(input: {
  heroStyle?: string | null;
  heroVideoUrl?: string | null;
  heroVideoMobileUrl?: string | null;
  heroVideoAsBackground?: boolean | null;
}): "card" | "fullbleed" {
  if (input.heroStyle === "fullbleed") return "fullbleed";
  if (hasHeroVideo(input) && input.heroVideoAsBackground !== false) {
    return "fullbleed";
  }
  return "card";
}

/**
 * Full-bleed on the home page when `resolveHeroStyle` evaluates to `"fullbleed"`
 * (explicitly selected OR defaulted because a hero video is present) and at
 * least one hero media source is available.
 */
export function isFullBleedHero(input: FullBleedInput): boolean {
  if (!input.isHome) return false;
  if (resolveHeroStyle(input) !== "fullbleed") return false;
  return (
    hasMedia(input.heroVideoUrl) ||
    hasMedia(input.heroPosterUrl) ||
    hasMedia(input.heroVideoMobileUrl) ||
    hasMedia(input.heroImage)
  );
}

/** Transparent header until the visitor scrolls past the threshold. */
export function headerOverlayActive(fullBleedHome: boolean, scrollY: number): boolean {
  if (!fullBleedHome) return false;
  const y = Number.isFinite(scrollY) ? scrollY : 0;
  return y <= HEADER_SOLID_AFTER_PX;
}

export function storefrontHeaderClass(fullBleedHome: boolean, scrollY: number): string {
  if (!fullBleedHome) return HEADER_SOLID_CLASS;
  return headerOverlayActive(fullBleedHome, scrollY) ? HEADER_OVERLAY_CLASS : HEADER_OVERLAY_SCROLLED_CLASS;
}

export function promoBannerClass(glass: boolean): string {
  return glass ? PROMO_GLASS_CLASS : PROMO_SOLID_CLASS;
}

export function promoCouponClass(glass: boolean): string {
  return glass ? PROMO_COUPON_GLASS_CLASS : PROMO_COUPON_SOLID_CLASS;
}

export function promoCtaClass(glass: boolean): string {
  return glass ? PROMO_CTA_GLASS_CLASS : PROMO_CTA_SOLID_CLASS;
}

export function headerBarContainerClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 min-h-[76px] lg:min-h-[84px] py-2 flex items-center justify-between gap-1 sm:gap-3 lg:gap-4";
  }
  return "max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 min-h-20 py-2 flex items-center justify-between gap-2 sm:gap-3";
}

export function headerBrandClusterClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "flex items-center gap-1 sm:gap-2 min-w-0 flex-1";
  }
  return "flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 lg:flex-initial";
}

export function headerBrandLinkClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "flex items-center gap-2 sm:gap-3 min-w-0 flex-1 sm:flex-initial max-w-full";
  }
  return "flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 sm:flex-initial";
}

export function headerLogoClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "h-[60px] max-w-[6.5rem] sm:h-[64px] sm:max-w-[7.5rem] lg:h-[68px] lg:max-w-[9rem] shrink-0";
  }
  return "h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0";
}

export function headerLogoFallbackClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "w-[60px] h-[60px] sm:w-[64px] sm:h-[64px] lg:w-[68px] lg:h-[68px] rounded-2xl flex items-center justify-center font-black text-2xl text-white shadow-lg shrink-0 ring-1 ring-white/20";
  }
  return "w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center font-black text-xl text-white shadow-lg shrink-0 ring-1 ring-white/20";
}

export function headerUtilityActionsClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "flex items-center gap-1 sm:gap-2 shrink-0";
  }
  return "flex items-center gap-1.5 sm:gap-2 shrink-0";
}

export function headerBookCtaSizeClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "w-8 h-9 sm:w-10 sm:h-10 lg:w-auto lg:h-auto lg:px-4 lg:py-2 whitespace-nowrap";
  }
  return "w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2";
}

export function brandTitleClass(overlay: boolean, headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return overlay
      ? "font-extrabold text-white tracking-tight text-sm sm:text-base lg:text-lg leading-snug drop-shadow-[0_2px_8px_rgba(0,0,0,0.75)]"
      : "font-extrabold text-foreground tracking-tight text-sm sm:text-base lg:text-lg leading-snug";
  }
  return overlay
    ? "font-extrabold text-white tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.75)]"
    : "font-extrabold text-foreground tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2";
}

export function brandTaglineClass(overlay: boolean, headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return overlay
      ? "hidden sm:block text-xs text-white/90 font-medium mt-0.5 truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
      : "hidden sm:block text-xs text-muted font-medium mt-0.5 truncate";
  }
  return overlay
    ? "text-[11px] text-white/90 font-medium mt-0.5 truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
    : "text-[11px] text-muted font-medium mt-0.5 truncate";
}

export function largeDesktopNavRowClass(overlay: boolean): string {
  return overlay
    ? "hidden lg:block border-t border-white/15"
    : "hidden lg:block border-t border-line";
}

export function desktopNavShellClass(
  overlay: boolean,
  headerSize: HeaderSize = "default"
): string {
  if (headerSize === "large") {
    return overlay
      ? "inline-flex items-center gap-1 max-w-full overflow-x-auto bg-black/25 p-1.5 rounded-full border border-white/25 backdrop-blur-md shadow-none"
      : "inline-flex items-center gap-1 max-w-full overflow-x-auto bg-white/60 dark:bg-white/[0.04] p-1.5 rounded-full border border-slate-200/80 dark:border-white/10 backdrop-blur-xl shadow-xs";
  }
  return overlay
    ? "hidden lg:flex items-center gap-1 bg-black/25 p-1.5 rounded-full border border-white/25 backdrop-blur-md shadow-none"
    : "hidden lg:flex items-center gap-1 bg-white/60 dark:bg-white/[0.04] p-1.5 rounded-full border border-slate-200/80 dark:border-white/10 backdrop-blur-xl shadow-xs";
}

export function desktopNavLinkClass(
  overlay: boolean,
  active: boolean,
  headerSize: HeaderSize = "default"
): string {
  const base =
    headerSize === "large"
      ? "px-4 py-2 text-[15px] font-semibold rounded-full transition whitespace-nowrap shrink-0"
      : "px-3.5 py-1.5 text-xs font-semibold rounded-full transition";
  if (!overlay) {
    return active
      ? `${base} text-foreground bg-surface-2 shadow-xs`
      : `${base} text-muted hover:text-foreground hover:bg-surface-2`;
  }
  return active
    ? `${base} text-white bg-white/20 shadow-[0_1px_2px_rgba(0,0,0,0.35)]`
    : `${base} text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] hover:text-white hover:bg-white/15`;
}

export function desktopNavBookLinkClass(headerSize: HeaderSize = "default"): string {
  if (headerSize === "large") {
    return "px-4 py-2 text-[15px] gap-1.5 font-bold text-amber-950 dark:text-amber-100 bg-amber-100 dark:bg-amber-950/40 hover:bg-amber-200 border border-amber-300 dark:border-amber-700 rounded-full transition flex items-center whitespace-nowrap shrink-0";
  }
  return "px-3.5 py-1.5 text-xs gap-1 font-bold text-amber-950 dark:text-amber-100 bg-amber-100 dark:bg-amber-950/40 hover:bg-amber-200 border border-amber-300 dark:border-amber-700 rounded-full transition flex items-center";
}

export function mobileNavShellClass(
  overlay: boolean,
  headerSize: HeaderSize = "default"
): string {
  if (headerSize === "large") {
    return overlay
      ? "lg:hidden overflow-x-auto border-t border-white/15 px-2.5 sm:px-6 py-2 flex items-center justify-between sm:justify-center gap-1 sm:gap-2"
      : "lg:hidden overflow-x-auto border-t border-line px-2.5 sm:px-6 py-2 flex items-center justify-between sm:justify-center gap-1 sm:gap-2";
  }
  return overlay
    ? "lg:hidden overflow-x-auto border-t border-white/15 px-3 py-2 flex items-center gap-1"
    : "lg:hidden overflow-x-auto border-t border-line px-3 py-2 flex items-center gap-1";
}

export function mobileNavLinkClass(
  overlay: boolean,
  active: boolean,
  headerSize: HeaderSize = "default"
): string {
  const base =
    headerSize === "large"
      ? "shrink-0 px-2 sm:px-3.5 py-1.5 text-sm font-bold rounded-full whitespace-nowrap"
      : "shrink-0 px-3 py-1.5 text-[11px] font-bold rounded-full";
  if (!overlay) {
    return active ? `${base} bg-surface-2 text-foreground` : `${base} text-muted bg-surface/80`;
  }
  return active
    ? `${base} bg-white/25 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]`
    : `${base} text-white bg-white/10 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]`;
}

export function visitorLoginClass(
  overlay: boolean,
  headerSize: HeaderSize = "default"
): string {
  if (headerSize === "large") {
    return overlay
      ? "hidden sm:inline-flex items-center justify-center gap-1.5 w-10 h-10 xl:w-auto xl:h-auto xl:px-3 xl:py-2 rounded-xl bg-white/10 border border-white/30 text-xs font-bold text-white hover:bg-white/20 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] shrink-0 whitespace-nowrap"
      : "hidden sm:inline-flex items-center justify-center gap-1.5 w-10 h-10 xl:w-auto xl:h-auto xl:px-3 xl:py-2 rounded-xl bg-surface border border-line text-xs font-bold text-foreground hover:border-emerald-500/50 shrink-0 whitespace-nowrap";
  }
  return overlay
    ? "hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 border border-white/30 text-xs font-bold text-white hover:bg-white/20 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
    : "hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-line text-xs font-bold text-foreground hover:border-emerald-500/50";
}
