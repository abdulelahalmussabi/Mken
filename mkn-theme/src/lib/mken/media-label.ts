/**
 * Client-safe helpers for formatting media URLs into short human-readable labels
 * and safe preview sources on admin forms.
 */

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif|svg)$/i;
const OPAQUE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f-]{16,}$/i;

export function resolvePreviewImageSrc(rawUrl: string | null | undefined): string {
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return "";
  if (clean.startsWith("assets/")) return `/${clean}`;
  return clean;
}

/**
 * Turns a potentially long storage/CDN image URL into a short display label
 * (clean file name when available, otherwise `fallbackUploaded` e.g. «صورة مرفوعة»).
 */
export function formatMediaShortLabel(
  rawUrl: string | null | undefined,
  fallbackUploaded: string,
  fallbackEmpty = ""
): string {
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return fallbackEmpty;
  if (/^data:image\//i.test(clean)) return fallbackUploaded;

  let pathname = clean;
  try {
    const parsed = new URL(clean, "https://mken.invalid");
    pathname = parsed.pathname || "";
  } catch {
    pathname = clean.split(/[?#]/)[0] || "";
  }

  const segments = pathname.split("/").filter(Boolean);
  const rawLast = segments[segments.length - 1] || "";
  let segment = rawLast;
  try {
    segment = decodeURIComponent(rawLast);
  } catch {
    // keep rawLast
  }
  segment = segment.trim();

  if (!segment || !IMAGE_EXT_RE.test(segment)) {
    return fallbackUploaded;
  }

  const dotIdx = segment.lastIndexOf(".");
  const stem = dotIdx > 0 ? segment.slice(0, dotIdx) : segment;
  const ext = dotIdx > 0 ? segment.slice(dotIdx) : "";

  if (OPAQUE_UUID_RE.test(stem)) {
    return fallbackUploaded;
  }

  if (segment.length <= 34) {
    return segment;
  }

  return `${stem.slice(0, 18)}…${ext}`;
}
