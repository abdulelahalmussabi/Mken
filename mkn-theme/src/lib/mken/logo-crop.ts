/**
 * Crop empty padding and knock out flat boards around a logo
 * (transparent PNGs, Gemini cutouts, black/white JPEG boards).
 * Pure pixel math — no DOM. The client uploader draws to a canvas then calls this.
 */

export const MAX_LOGO_DATA_CHARS = 700_000;
export const MAX_LOGO_EDGE = 512;
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

export type PixelBuffer = {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
};

export type CropRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type LogoTone = "dark" | "mid" | "light" | "dual";

export const LOGO_GLOW_MODES = ["auto", "off", "custom"] as const;
export type LogoGlowMode = (typeof LOGO_GLOW_MODES)[number];

export const DEFAULT_LOGO_GLOW_COLOR = "#ffffff";

const HEX_COLOR_3_RE = /^#([0-9a-f]{3})$/i;
const HEX_COLOR_6_RE = /^#([0-9a-f]{6})$/i;

export function isValidHexColor(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return HEX_COLOR_3_RE.test(trimmed) || HEX_COLOR_6_RE.test(trimmed);
}

/**
 * Normalize a #RGB or #RRGGBB hex string to lowercase #rrggbb.
 * Returns "" for any invalid or non-hex value to prevent CSS injection.
 */
export function normalizeHexColor(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const match6 = HEX_COLOR_6_RE.exec(trimmed);
  if (match6) return `#${match6[1].toLowerCase()}`;
  const match3 = HEX_COLOR_3_RE.exec(trimmed);
  if (match3) {
    const [r, g, b] = match3[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "";
}

export function hexColorToRgbChannels(value: unknown): string {
  const hex = normalizeHexColor(value);
  if (!hex) return "";
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `${r} ${g} ${b}`;
}

export function normalizeLogoGlowMode(value: unknown): LogoGlowMode {
  return value === "off" || value === "custom" ? value : "auto";
}

/**
 * Resolve effective overlay logo glow config.
 * Invalid modes fall back to "auto"; "custom" with an invalid or empty hex color
 * also falls back to "auto" so arbitrary CSS can never be injected.
 */
export function resolveLogoGlow(
  mode: unknown,
  color: unknown
): { mode: LogoGlowMode; color: string } {
  const normalizedMode = normalizeLogoGlowMode(mode);
  const normalizedColor = normalizeHexColor(color);
  if (normalizedMode === "custom") {
    if (!normalizedColor) return { mode: "auto", color: "" };
    return { mode: "custom", color: normalizedColor };
  }
  return { mode: normalizedMode, color: normalizedColor };
}

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Classify a transparent logo's visible pixels into a contrast tone for overlay headers:
 * - "dark": truly dark/black/charcoal logos that need a restrained light edge over dark heroes
 * - "mid": gold and mid-tone saturated logos that stay crisp with only a subtle dark contact shadow
 * - "light": predominantly white/very-light logos that need a restrained dark edge
 * - "dual": mixed light+dark logos or unreadable/empty buffers that need a restrained dual fallback
 */
export function classifyLogoTone(
  image: PixelBuffer,
  alphaThreshold = 32
): LogoTone {
  const { data } = image;
  let totalWeight = 0;
  let weightedLuminance = 0;
  let lightWeight = 0;
  let darkWeight = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < alphaThreshold) continue;
    const w = a / 255;
    const lum =
      0.2126 * srgbChannelToLinear(data[i]) +
      0.7152 * srgbChannelToLinear(data[i + 1]) +
      0.0722 * srgbChannelToLinear(data[i + 2]);
    totalWeight += w;
    weightedLuminance += lum * w;
    if (lum >= 0.65) lightWeight += w;
    if (lum <= 0.14) darkWeight += w;
  }

  if (totalWeight <= 0) return "dual";

  const meanLuminance = weightedLuminance / totalWeight;
  const lightRatio = lightWeight / totalWeight;
  const darkRatio = darkWeight / totalWeight;

  if (lightRatio >= 0.25 && darkRatio >= 0.25) return "dual";
  if (meanLuminance >= 0.62 && darkRatio < 0.2) return "light";
  if (meanLuminance <= 0.14 && lightRatio < 0.15) return "dark";
  return "mid";
}

type Rgba = { r: number; g: number; b: number; a: number };

function pixelAt(image: PixelBuffer, x: number, y: number): Rgba {
  const i = (y * image.width + x) * 4;
  return {
    r: image.data[i],
    g: image.data[i + 1],
    b: image.data[i + 2],
    a: image.data[i + 3],
  };
}

function colorDistance(a: Rgba, b: Rgba): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function cornerSample(image: PixelBuffer): Rgba {
  const points = [
    [2, 2],
    [image.width - 3, 2],
    [2, image.height - 3],
    [image.width - 3, image.height - 3],
  ] as const;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let n = 0;
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
    const p = pixelAt(image, x, y);
    r += p.r;
    g += p.g;
    b += p.b;
    a += p.a;
    n += 1;
  }
  if (!n) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: Math.round(r / n),
    g: Math.round(g / n),
    b: Math.round(b / n),
    a: Math.round(a / n),
  };
}

const HARD_KEY_DISTANCE = 36;
const SOFT_KEY_DISTANCE = 72;

function isBackgroundPixel(pixel: Rgba, background: Rgba, alphaThreshold: number): boolean {
  if (pixel.a < alphaThreshold) return true;
  if (background.a < alphaThreshold) return false;
  return colorDistance(pixel, background) < HARD_KEY_DISTANCE && pixel.a > 200;
}

/** Black / white / gray studio boards — not a saturated brand-color fill. */
function isKnockoutBoard(background: Rgba): boolean {
  if (background.a < 16) return false;
  const lum = (background.r + background.g + background.b) / 3;
  const sat =
    Math.max(background.r, background.g, background.b) -
    Math.min(background.r, background.g, background.b);
  return lum <= 28 || lum >= 227 || sat <= 18;
}

/**
 * Punch a flat corner-sampled board to true alpha so the cutout sits on any theme.
 * Returns true when pixels were changed. Skips saturated fills and empty frames.
 */
export function knockoutBackground(image: PixelBuffer, alphaThreshold = 16): boolean {
  const background = cornerSample(image);
  if (!isKnockoutBoard(background)) return false;

  const data = image.data;
  const backup = new Uint8ClampedArray(data);
  let changed = false;

  for (let i = 0; i < data.length; i += 4) {
    const pixel = {
      r: data[i],
      g: data[i + 1],
      b: data[i + 2],
      a: data[i + 3],
    };
    if (pixel.a < alphaThreshold) continue;
    const distance = colorDistance(pixel, background);
    if (distance < HARD_KEY_DISTANCE) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
      changed = true;
    } else if (distance < SOFT_KEY_DISTANCE) {
      const t = (distance - HARD_KEY_DISTANCE) / (SOFT_KEY_DISTANCE - HARD_KEY_DISTANCE);
      data[i + 3] = Math.round(pixel.a * t);
      changed = true;
    }
  }

  if (!changed || !findContentBounds(image, alphaThreshold)) {
    data.set(backup);
    return false;
  }
  return true;
}

/** Tight bounding box of non-padding pixels, or null if the canvas is empty. */
export function findContentBounds(
  image: PixelBuffer,
  alphaThreshold = 16
): CropRect | null {
  const background = cornerSample(image);
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;

  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (isBackgroundPixel(pixelAt(image, x, y), background, alphaThreshold)) continue;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }
  }

  if (right < 0) return null;
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** Expand the crop slightly so logos are not flush against the box edge. */
export function padCropRect(rect: CropRect, image: PixelBuffer, ratio = 0.04): CropRect {
  const pad = Math.max(2, Math.round(Math.min(rect.width, rect.height) * ratio));
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(image.width, rect.left + rect.width + pad);
  const bottom = Math.min(image.height, rect.top + rect.height + pad);
  return { left, top, width: right - left, height: bottom - top };
}

export function cropWorthApplying(image: PixelBuffer, rect: CropRect): boolean {
  const area = image.width * image.height;
  if (area <= 0) return false;
  const kept = rect.width * rect.height;
  return kept / area < 0.92;
}

export function isBlockedLogoUrl(value: string): boolean {
  return /share\.gemini\.google|gemini\.google\.com\/share/i.test(value.trim());
}

export function isUsableLogoSrc(value: string | undefined | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed || isBlockedLogoUrl(trimmed)) return false;
  if (trimmed.startsWith("data:image/")) return true;
  if (trimmed.startsWith("/") || trimmed.startsWith("assets/")) return true;
  return /^https?:\/\//i.test(trimmed);
}

/** Tab icon URL. Host-only `/api/brand-icon` follows the tenant subdomain. */
export function brandIconPath(slug?: string | null): string {
  const key = (slug || "").trim().toLowerCase();
  return key ? `/api/brand-icon/${encodeURIComponent(key)}` : "/api/brand-icon";
}

/**
 * Serves base64 inline logos through `/api/brand-icon` instead of duplicating
 * large data URLs in the HTML (header, footer, booking bar).
 */
export function resolveLogoRenderSrc(
  logo: string | undefined | null,
  slug?: string | null
): string {
  const trimmed = (logo || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:image/")) {
    return brandIconPath(slug);
  }
  return trimmed;
}

export function applyDocumentIcon(href: string): void {
  if (typeof document === "undefined") return;
  const trimmed = href.trim();
  if (!trimmed) return;
  const existing = document.querySelectorAll<HTMLLinkElement>("link[rel='icon'], link[rel='shortcut icon']");
  if (existing.length) {
    existing.forEach((link) => {
      link.href = trimmed;
      link.removeAttribute("sizes");
    });
  } else {
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = trimmed;
    document.head.appendChild(link);
  }
  let apple = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
  if (!apple) {
    apple = document.createElement("link");
    apple.rel = "apple-touch-icon";
    document.head.appendChild(apple);
  }
  apple.href = trimmed;
}

/** Bump when seed PNGs change so CDN/browser caches drop old opaque boards. */
export const BRAND_CUTOUT_VERSION = "2";

const APEX_ORIGIN = "https://www.mken.live";

function isAbsoluteMedia(path: string): boolean {
  return /^(https?:\/\/|data:|blob:)/i.test(path);
}

function onTenantPublicHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith(".mken.live") && host !== "www.mken.live" && host !== "mken.live";
}

/**
 * Tenant subdomains 404 some `/public` files (e.g. `/almahrusa/hero.web.jpg`).
 * Serve those from the apex host in production and on live tenant hosts.
 */
export function publicMediaSrc(path: string): string {
  const trimmed = (path || "").trim();
  if (!trimmed || isAbsoluteMedia(trimmed)) return trimmed;
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (onTenantPublicHost()) return `${APEX_ORIGIN}${normalized}`;
  if (typeof window === "undefined" && process.env.NODE_ENV === "production") {
    return `${APEX_ORIGIN}${normalized}`;
  }
  return normalized;
}

/** Same-origin in dev; apex in production so tenant hosts do not 404 static brand files. */
export function publicBrandSrc(filename: string): string {
  const file = filename.replace(/^\/+/, "").replace(/^brand\//, "");
  const path =
    process.env.NODE_ENV === "development" ? `/brand/${file}` : `${APEX_ORIGIN}/brand/${file}`;
  return `${path}?v=${BRAND_CUTOUT_VERSION}`;
}

/** JPEG boards or unversioned seed PNGs that still show a black/white plate. */
export function isStaleSeedLogo(value: string): boolean {
  if (!/\/brand\/(rewa|rewaq|almahrusa|mken)\.(png|jpe?g)(\?|$)/i.test(value)) return false;
  if (/\.jpe?g(\?|$)/i.test(value)) return true;
  return !value.includes(`v=${BRAND_CUTOUT_VERSION}`);
}

export function logoValidationError(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isBlockedLogoUrl(trimmed)) {
    return "رابط مشاركة Gemini ليس ملف صورة. نزّل الشعار من Gemini ثم ارفعه كملف PNG.";
  }
  if (trimmed.length > MAX_LOGO_DATA_CHARS) {
    return "الشعار كبير جداً بعد المعالجة. استخدم PNG بخلفية شفافة.";
  }
  return null;
}
