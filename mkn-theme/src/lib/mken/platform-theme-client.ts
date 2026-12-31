"use client";

export interface PlatformThemePayload {
  success?: boolean;
  theme?: string;
  logo?: string;
}

let inFlight: Promise<PlatformThemePayload | null> | null = null;
let cached: { at: number; data: PlatformThemePayload } | null = null;
const CACHE_TTL_MS = 30_000;

/**
 * Deduplicates public GET /api/platform/theme across AdminProvider and OccasionProvider
 * so initial page load sends one request instead of two.
 */
export function fetchPlatformTheme(forceFresh = false): Promise<PlatformThemePayload | null> {
  if (!forceFresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return Promise.resolve(cached.data);
  }
  if (!forceFresh && inFlight) {
    return inFlight;
  }
  const req = fetch("/api/platform/theme")
    .then(async (res) => {
      const data = (await res.json().catch(() => null)) as PlatformThemePayload | null;
      if (res.ok && data?.success) {
        cached = { at: Date.now(), data };
        return data;
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlight === req) inFlight = null;
    });
  inFlight = req;
  return req;
}

export function updateCachedPlatformTheme(patch: Partial<PlatformThemePayload>): void {
  cached = {
    at: Date.now(),
    data: {
      ...(cached?.data ?? { success: true }),
      ...patch,
      success: true,
    },
  };
}
