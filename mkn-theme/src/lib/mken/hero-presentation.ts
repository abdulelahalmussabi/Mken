/**
 * Full-bleed storefront hero: when it is active, and how the header / promo
 * should look before and after the visitor scrolls.
 * Pure helpers so the frame, the home page, and unit tests share one decision.
 */

export const HEADER_SOLID_AFTER_PX = 40;

/** Unchanged frosted header — keep this string stable for non-fullbleed tenants. */
export const HEADER_SOLID_CLASS =
  "sticky top-0 z-40 bg-white/85 dark:bg-[#09090B]/85 backdrop-blur-2xl border-b border-slate-200/80 dark:border-white/10 shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.05)] transition-colors duration-300";

/** Transparent overlay sitting on the hero media, before the visitor scrolls. */
export const HEADER_OVERLAY_CLASS =
  "sticky top-0 z-40 border-b border-transparent bg-transparent bg-gradient-to-b from-black/70 via-black/40 to-transparent text-white shadow-none backdrop-blur-none transition-[background-color,border-color,box-shadow,color,backdrop-filter] duration-500";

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
  isHome: boolean;
  heroVideoUrl?: string | null;
  heroPosterUrl?: string | null;
  heroVideoMobileUrl?: string | null;
  heroImage?: string | null;
}

function hasMedia(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** Full-bleed only on the home page, only when the tenant opted in, and only with hero media. */
export function isFullBleedHero(input: FullBleedInput): boolean {
  if (!input.isHome || input.heroStyle !== "fullbleed") return false;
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

export function brandTitleClass(overlay: boolean): string {
  return overlay
    ? "font-extrabold text-white tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]"
    : "font-extrabold text-foreground tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2";
}

export function brandTaglineClass(overlay: boolean): string {
  return overlay
    ? "text-[11px] text-white/95 font-medium mt-0.5 truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]"
    : "text-[11px] text-muted font-medium mt-0.5 truncate";
}

export function desktopNavShellClass(overlay: boolean): string {
  return overlay
    ? "hidden lg:flex items-center gap-1 bg-slate-950/55 p-1.5 rounded-full border border-white/25 backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.3)]"
    : "hidden lg:flex items-center gap-1 bg-white/60 dark:bg-white/[0.04] p-1.5 rounded-full border border-slate-200/80 dark:border-white/10 backdrop-blur-xl shadow-xs";
}

export function desktopNavLinkClass(overlay: boolean, active: boolean): string {
  const base = "px-3.5 py-1.5 text-xs font-semibold rounded-full transition";
  if (!overlay) {
    return active
      ? `${base} text-foreground bg-surface-2 shadow-xs`
      : `${base} text-muted hover:text-foreground hover:bg-surface-2`;
  }
  return active
    ? `${base} text-white bg-white/25 font-bold shadow-[0_1px_3px_rgba(0,0,0,0.4)]`
    : `${base} text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] hover:text-white hover:bg-white/15`;
}

export function desktopNavBookClass(overlay: boolean): string {
  return overlay
    ? "px-3.5 py-1.5 text-xs font-bold text-slate-950 bg-amber-300 hover:bg-amber-200 border border-amber-200/80 rounded-full transition flex items-center gap-1 shadow-[0_1px_4px_rgba(0,0,0,0.35)]"
    : "px-3.5 py-1.5 text-xs font-bold text-amber-950 dark:text-amber-100 bg-amber-100 dark:bg-amber-950/40 hover:bg-amber-200 border border-amber-300 dark:border-amber-700 rounded-full transition flex items-center gap-1";
}

export function mobileNavShellClass(overlay: boolean): string {
  return overlay
    ? "lg:hidden overflow-x-auto border-t border-white/15 px-3 py-2 flex items-center gap-1.5"
    : "lg:hidden overflow-x-auto border-t border-line px-3 py-2 flex items-center gap-1";
}

export function mobileNavLinkClass(overlay: boolean, active: boolean): string {
  const base = "shrink-0 px-3 py-1.5 text-[11px] font-bold rounded-full";
  if (!overlay) {
    return active ? `${base} bg-surface-2 text-foreground` : `${base} text-muted bg-surface/80`;
  }
  return active
    ? `${base} bg-white text-slate-950 border border-white shadow-[0_2px_8px_rgba(0,0,0,0.35)]`
    : `${base} text-white bg-slate-950/55 border border-white/25 hover:bg-slate-950/75 backdrop-blur-md shadow-[0_1px_4px_rgba(0,0,0,0.35)]`;
}

export function visitorLoginClass(overlay: boolean): string {
  return overlay
    ? "hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950/55 border border-white/30 text-xs font-bold text-white hover:bg-slate-950/75 hover:border-white/50 backdrop-blur-md shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors"
    : "hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-line text-xs font-bold text-foreground hover:border-emerald-500/50";
}

export function visitorLogoutClass(overlay: boolean): string {
  return overlay
    ? "p-2 rounded-xl border cursor-pointer bg-slate-950/55 border-white/30 text-white hover:bg-slate-950/75 hover:border-white/50 backdrop-blur-md shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition-colors"
    : "p-2 rounded-xl border cursor-pointer bg-surface border-line text-muted hover:text-foreground";
}
