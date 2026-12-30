export interface LocationTarget {
  name?: string;
  businessName?: string;
  city?: string;
  district?: string;
  address?: string;
  googleMapsUrl?: string;
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
  placeId?: string;
}

export interface LocationMapCoordinates {
  lat: number;
  lng: number;
}

export interface LocationVisibilityConfigInput {
  location?: unknown;
  mapsUrl?: unknown;
  google_place_id?: unknown;
  googleBusiness?: { mapsUrl?: unknown } | null;
  social?: Record<string, { enabled?: unknown; value?: unknown } | string | undefined> | null;
  serviceArea?: {
    enabled?: unknown;
    displayOnHomepage?: unknown;
    city?: unknown;
    center?: { lat?: unknown; lng?: unknown } | null;
  } | null;
  locationConfig?: {
    mode?: unknown;
    primaryLocation?: {
      name?: unknown;
      city?: unknown;
      district?: unknown;
      address?: unknown;
      googleMapsUrl?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      lat?: unknown;
      lng?: unknown;
      placeId?: unknown;
    } | null;
    branches?: Array<{
      city?: unknown;
      district?: unknown;
      address?: unknown;
      googleMapsUrl?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      lat?: unknown;
      lng?: unknown;
      placeId?: unknown;
    }> | null;
    coverageRegions?: unknown;
  } | null;
  pages?: {
    home?: {
      showLocation?: unknown;
    } | null;
  } | null;
}

export interface LocationVisibilityInput {
  config?: LocationVisibilityConfigInput | null;
  seedLocationConfig?: LocationVisibilityConfigInput["locationConfig"] | null;
  seedLocation?: string | null;
  showLocation?: boolean | null;
}

export interface ResolvedLocationVisibility {
  explicit: boolean | undefined;
  autoShowLocation: boolean;
  showLocation: boolean;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Returns true only when `lat` and `lng` are finite numbers in valid geographic
 * bounds and are NOT the null-island sentinel `(0, 0)`.
 */
export function isValidCoordinates(lat: unknown, lng: unknown): boolean {
  const latNum = parseFiniteNumber(lat);
  const lngNum = parseFiniteNumber(lng);
  if (latNum === null || lngNum === null) return false;
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return false;
  if (latNum === 0 && lngNum === 0) return false;
  return true;
}

/**
 * Returns true when `center` explicitly carries the `(0, 0)` placeholder pair.
 */
export function isZeroCoordinates(
  center?: { lat?: unknown; lng?: unknown; latitude?: unknown; longitude?: unknown } | null
): boolean {
  if (!center || typeof center !== "object") return false;
  const latNum = parseFiniteNumber(center.lat ?? center.latitude);
  const lngNum = parseFiniteNumber(center.lng ?? center.longitude);
  return latNum === 0 && lngNum === 0;
}

/** Returns clean numeric coordinates or null when missing / invalid / `(0, 0)`. */
export function resolveValidCoordinates(
  lat: unknown,
  lng: unknown
): LocationMapCoordinates | null {
  if (!isValidCoordinates(lat, lng)) return null;
  return {
    lat: parseFiniteNumber(lat)!,
    lng: parseFiniteNumber(lng)!,
  };
}

function hasNonEmptyText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

const GENERIC_COUNTRY_PLACEHOLDERS = new Set([
  "المملكة العربية السعودية",
  "saudi arabia",
]);

function isGenericCountryPlaceholder(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return GENERIC_COUNTRY_PLACEHOLDERS.has(value.trim().toLowerCase());
}

function targetHasRealLocation(target?: {
  city?: unknown;
  district?: unknown;
  address?: unknown;
  googleMapsUrl?: unknown;
  placeId?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  lat?: unknown;
  lng?: unknown;
} | null): boolean {
  if (!target || typeof target !== "object") return false;
  if (hasNonEmptyText(target.address)) return true;
  if (hasNonEmptyText(target.district)) return true;
  if (hasNonEmptyText(target.city)) return true;
  if (hasNonEmptyText(target.googleMapsUrl)) return true;
  if (hasNonEmptyText(target.placeId)) return true;
  if (isValidCoordinates(target.latitude ?? target.lat, target.longitude ?? target.lng)) {
    return true;
  }
  return false;
}

function hasEnabledSocialMap(
  social?: LocationVisibilityConfigInput["social"]
): boolean {
  if (!social || typeof social !== "object") return false;
  for (const key of ["maps", "map"]) {
    const entry = social[key];
    if (!entry) continue;
    if (typeof entry === "string" && entry.trim()) return true;
    if (typeof entry === "object" && entry.enabled === true && hasNonEmptyText(entry.value)) {
      return true;
    }
  }
  return false;
}

/**
 * Automatic visibility detector for storefront location/map sections.
 *
 * Returns `true` when the tenant has a real location:
 * - Non-empty address, district, city, Google Maps URL, placeId, or valid non-zero
 *   coordinates in `locationConfig.primaryLocation` or any branch.
 * - Top-level `mapsUrl`, `googleBusiness.mapsUrl`, `google_place_id`, enabled social map,
 *   or valid non-zero `serviceArea.center` (when serviceArea is not disabled).
 * - Legacy fallback: when `locationConfig` is not explicitly present and `serviceArea.center`
 *   is not `(0, 0)`, a non-empty `serviceArea.city` (when serviceArea is enabled) or a
 *   non-empty non-placeholder `config.location` / seed `location` keeps existing tenants visible.
 *
 * `locationConfig.coverageRegions` alone does NOT count as a real location when there is
 * no real place (city/district/address/maps URL/placeId/valid non-zero coordinates) —
 * genuine coverage-area businesses with a city or valid coordinates (e.g. `ronaq`) still
 * evaluate to `true`.
 *
 * Returns `false` when none of these exist (e.g. demo tenant `dob` with `mode: "coverage"`,
 * empty `locationConfig.primaryLocation`, `coverageRegions: ["المملكة العربية السعودية"]`,
 * `serviceArea.center { lat: 0, lng: 0 }`, and a descriptive non-address `location`).
 */
export function hasRealTenantLocation(input: LocationVisibilityInput): boolean {
  const cfg = input.config || undefined;
  const rawLocCfg =
    cfg?.locationConfig && typeof cfg.locationConfig === "object"
      ? cfg.locationConfig
      : undefined;
  const locCfg = rawLocCfg || input.seedLocationConfig || undefined;

  if (locCfg) {
    if (targetHasRealLocation(locCfg.primaryLocation)) return true;

    if (Array.isArray(locCfg.branches)) {
      for (const branch of locCfg.branches) {
        if (targetHasRealLocation(branch)) return true;
      }
    }
  }

  if (cfg) {
    if (hasNonEmptyText(cfg.mapsUrl)) return true;
    if (hasNonEmptyText(cfg.googleBusiness?.mapsUrl)) return true;
    if (hasNonEmptyText(cfg.google_place_id)) return true;
    if (hasEnabledSocialMap(cfg.social)) return true;

    const area = cfg.serviceArea;
    if (
      area &&
      area.enabled !== false &&
      area.displayOnHomepage !== false &&
      isValidCoordinates(area.center?.lat, area.center?.lng)
    ) {
      return true;
    }
  }

  // Legacy fallbacks for tenants that do not store `locationConfig` yet
  // (e.g. city-only or `config.location`-only tenants), while avoiding showing
  // bogus maps for template defaults paired with `(0, 0)` coordinates or an
  // explicitly empty `locationConfig`.
  const hasExplicitLocationConfig = Boolean(rawLocCfg);
  const zeroCenter = isZeroCoordinates(cfg?.serviceArea?.center);
  if (!hasExplicitLocationConfig && !zeroCenter) {
    const area = cfg?.serviceArea;
    if (
      area &&
      area.enabled !== false &&
      area.displayOnHomepage !== false &&
      hasNonEmptyText(area.city)
    ) {
      return true;
    }
    if (hasNonEmptyText(cfg?.location) && !isGenericCountryPlaceholder(cfg?.location)) {
      return true;
    }
    if (hasNonEmptyText(input.seedLocation) && !isGenericCountryPlaceholder(input.seedLocation)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves effective location/map visibility from `config_data.pages.home.showLocation`:
 * - Explicit `true` -> always show
 * - Explicit `false` -> always hide
 * - `undefined` / `null` -> automatic (`hasRealTenantLocation`)
 */
export function resolveShowLocation(
  input: LocationVisibilityInput
): ResolvedLocationVisibility {
  const pagesHomeShow =
    input.config?.pages &&
    typeof input.config.pages === "object" &&
    input.config.pages.home &&
    typeof input.config.pages.home === "object"
      ? input.config.pages.home.showLocation
      : undefined;

  const explicit =
    typeof input.showLocation === "boolean"
      ? input.showLocation
      : typeof pagesHomeShow === "boolean"
        ? pagesHomeShow
        : undefined;

  const autoShowLocation = hasRealTenantLocation(input);
  const showLocation = explicit !== undefined ? explicit : autoShowLocation;

  return {
    explicit,
    autoShowLocation,
    showLocation,
  };
}

/** Extract coordinates from common Google Maps URL patterns */
export function extractCoordinatesFromMapsUrl(url?: string): LocationMapCoordinates | null {
  if (!url || typeof url !== "string") return null;

  // 1. /@24.4672,39.6111
  const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const coords = resolveValidCoordinates(parseFloat(atMatch[1]), parseFloat(atMatch[2]));
    if (coords) return coords;
  }

  // 2. !3d24.4672!4d39.6111
  const d3dMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (d3dMatch) {
    const coords = resolveValidCoordinates(parseFloat(d3dMatch[1]), parseFloat(d3dMatch[2]));
    if (coords) return coords;
  }

  // 3. ?q=24.4672,39.6111 or &query=24.4672,39.6111 or ll=...
  const qMatch = url.match(/[?&](?:q|query|ll|loc)=(-?\d+\.\d+)(?:,|%2C|\+)(-?\d+\.\d+)/i);
  if (qMatch) {
    const coords = resolveValidCoordinates(parseFloat(qMatch[1]), parseFloat(qMatch[2]));
    if (coords) return coords;
  }

  return null;
}

/** Extract place ID from maps URL if embedded */
export function extractPlaceIdFromMapsUrl(url?: string): string | null {
  if (!url || typeof url !== "string") return null;
  const match = url.match(/[?&](?:query_place_id|place_id|ftid)=([a-zA-Z0-9_-]+)/i);
  return match ? match[1] : null;
}

/** Ensure business name never falls back to generic placeholders like "الفرع الرئيسي" */
export function getCleanBusinessName(rawName?: string, fallbackBusinessName = ""): string {
  const candidate = (rawName || "").trim();
  if (!candidate || candidate === "الفرع الرئيسي" || candidate === "الفرع الرئيسي.") {
    const fallback = (fallbackBusinessName || "").trim();
    if (!fallback || fallback === "الفرع الرئيسي") return "الموقع المعتمد";
    return fallback;
  }
  return candidate;
}

/** Resolve numeric coordinates from explicit fields or embedded URL (rejecting 0,0 and invalid ranges) */
export function resolveCoordinates(location: LocationTarget): LocationMapCoordinates | null {
  const direct = resolveValidCoordinates(
    location.lat ?? location.latitude,
    location.lng ?? location.longitude
  );
  if (direct) {
    return direct;
  }

  if (location.googleMapsUrl) {
    const extracted = extractCoordinatesFromMapsUrl(location.googleMapsUrl);
    if (extracted) return extracted;
  }

  return null;
}

/**
 * Strict Priority Map Embed iframe URL Builder:
 * Priority 1: Exact coordinates `lat` & `lng` (stored or extracted) -> maps.google.com/maps?q=${lat},${lng}&hl=ar&z=16&output=embed
 * Priority 2: Actual registered businessName + district/city (NOT "الفرع الرئيسي")
 */
export function resolveMapEmbedSrc(location: LocationTarget, defaultBusinessName = ""): string {
  const coords = resolveCoordinates(location);
  if (coords) {
    return `https://maps.google.com/maps?q=${coords.lat},${coords.lng}&hl=ar&z=16&output=embed`;
  }

  const businessName = getCleanBusinessName(location.businessName || location.name, defaultBusinessName);
  const district = (location.district || "").replace(/^حي\s+/, "").trim();
  const city = (location.city || "").trim();
  const query = [businessName, district, city].filter(Boolean).join(" ").trim();

  return `https://maps.google.com/maps?q=${encodeURIComponent(query)}&hl=ar&z=16&output=embed`;
}

/**
 * Strict Priority Directions Link URL Builder:
 * Priority 1: Exact coordinates `lat` & `lng` (+ optional placeId)
 * Priority 2: Exact stored `googleMapsUrl` if available, otherwise businessName + city (+ optional placeId)
 */
export function resolveGoogleMapsUrl(location: LocationTarget, defaultBusinessName = ""): string {
  if (location.googleMapsUrl && typeof location.googleMapsUrl === "string") {
    const raw = location.googleMapsUrl.trim();
    const isGenericFallback = /الفرع(\+|%20|\s)+الرئيسي/i.test(raw);
    if (raw.length > 0 && !isGenericFallback) {
      return raw;
    }
  }

  const placeId = location.placeId || extractPlaceIdFromMapsUrl(location.googleMapsUrl) || "";

  const coords = resolveCoordinates(location);
  if (coords) {
    const placeIdParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : "";
    return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}${placeIdParam}`;
  }

  const businessName = getCleanBusinessName(location.businessName || location.name, defaultBusinessName);
  const city = (location.city || "").trim();
  const query = city ? `${businessName} ${city}` : businessName;
  const placeIdParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : "";

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}${placeIdParam}`;
}
