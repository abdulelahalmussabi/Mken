/**
 * Shared client + server constants for `mken-client-media` uploads.
 */

export const CLIENT_MEDIA_BUCKET = "mken-client-media";

export const ALLOWED_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_VIDEO_MIMES = [
  "video/mp4",
  "video/webm",
] as const;

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

export type MediaAcceptKind = "image" | "video" | "auto";

export function isAllowedImageMime(mime: string): boolean {
  return (ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime.toLowerCase());
}

export function isAllowedVideoMime(mime: string): boolean {
  return (ALLOWED_VIDEO_MIMES as readonly string[]).includes(mime.toLowerCase());
}

export function extensionForMediaMime(mime: string): string | null {
  switch (mime.toLowerCase()) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    default:
      return null;
  }
}

export function acceptAttributeForKind(kind: MediaAcceptKind): string {
  if (kind === "image") return ALLOWED_IMAGE_MIMES.join(",");
  if (kind === "video") return ALLOWED_VIDEO_MIMES.join(",");
  return [...ALLOWED_IMAGE_MIMES, ...ALLOWED_VIDEO_MIMES].join(",");
}
