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
  serviceAreaCenter?: { lat?: number; lng?: number };
  rawLocation?: string;
}

export interface LocationMapCoordinates {
  lat: number;
  lng: number;
}

/** Extract coordinates from common Google Maps URL patterns */
export function extractCoordinatesFromMapsUrl(url?: string): LocationMapCoordinates | null {
  if (!url || typeof url !== "string") return null;

  // 1. /@24.4672,39.6111
  const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }

  // 2. !3d24.4672!4d39.6111
  const d3dMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (d3dMatch) {
    const lat = parseFloat(d3dMatch[1]);
    const lng = parseFloat(d3dMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }

  // 3. ?q=24.4672,39.6111 or &query=24.4672,39.6111 or ll=...
  const qMatch = url.match(/[?&](?:q|query|ll|loc)=(-?\d+\.\d+)(?:,|%2C|\+)(-?\d+\.\d+)/i);
  if (qMatch) {
    const lat = parseFloat(qMatch[1]);
    const lng = parseFloat(qMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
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
  const isGeneric =
    !candidate ||
    candidate === "الفرع الرئيسي" ||
    candidate === "الفرع الرئيسي." ||
    candidate === "الرئيسي" ||
    candidate === "فرع رئيسي";

  if (isGeneric) {
    const fallback = (fallbackBusinessName || "").trim();
    if (!fallback || fallback === "الفرع الرئيسي" || fallback === "الرئيسي") return "الموقع المعتمد";
    return fallback;
  }
  return candidate;
}

/**
 * Resolve numeric coordinates using strict priority:
 * 1. Exact `latitude` & `longitude` (or `lat` / `lng`) on target
 * 2. `serviceAreaCenter` ({ lat, lng })
 * 3. Coordinates extracted from full Google Maps URL
 */
export function resolveCoordinates(location: LocationTarget): LocationMapCoordinates | null {
  // Priority 1: Direct coordinates
  const lat = typeof location.lat === "number" && Number.isFinite(location.lat)
    ? location.lat
    : typeof location.latitude === "number" && Number.isFinite(location.latitude)
      ? location.latitude
      : undefined;

  const lng = typeof location.lng === "number" && Number.isFinite(location.lng)
    ? location.lng
    : typeof location.longitude === "number" && Number.isFinite(location.longitude)
      ? location.longitude
      : undefined;

  if (lat !== undefined && lng !== undefined) {
    return { lat, lng };
  }

  // Priority 2: Service area center coordinates
  if (location.serviceAreaCenter) {
    const sLat = location.serviceAreaCenter.lat;
    const sLng = location.serviceAreaCenter.lng;
    if (typeof sLat === "number" && Number.isFinite(sLat) && typeof sLng === "number" && Number.isFinite(sLng)) {
      return { lat: sLat, lng: sLng };
    }
  }

  // Priority 3: Extracted coordinates from maps URL
  if (location.googleMapsUrl) {
    const extracted = extractCoordinatesFromMapsUrl(location.googleMapsUrl);
    if (extracted) return extracted;
  }

  return null;
}

/**
 * Strict Priority Map Embed iframe URL Builder:
 * Priority 1: Exact coordinates `lat` & `lng` (stored or extracted) -> maps.google.com/maps?q=${lat},${lng}&hl=ar&z=16&output=embed
 * Priority 2: serviceAreaCenter ({ lat, lng })
 * Priority 3: Extracted coordinates from URL
 * Priority 4: Actual registered businessName + registered location / district / city (NEVER "الفرع الرئيسي")
 */
export function resolveMapEmbedSrc(
  location: LocationTarget,
  defaultBusinessName = "",
  fallbackLocation = ""
): string {
  const coords = resolveCoordinates(location);
  if (coords) {
    return `https://maps.google.com/maps?q=${coords.lat},${coords.lng}&hl=ar&z=16&output=embed`;
  }

  const businessName = getCleanBusinessName(location.businessName || location.name, defaultBusinessName);
  const district = (location.district || "").replace(/^حي\s+/, "").trim();
  const address = (location.address || location.rawLocation || fallbackLocation || "").replace(/،/g, " ").trim();
  const city = (location.city || "").trim();

  const queryParts: string[] = [];
  if (businessName && businessName !== "الموقع المعتمد") {
    queryParts.push(businessName);
  }

  if (address && !address.includes(businessName)) {
    queryParts.push(address);
  } else {
    if (district) queryParts.push(district);
    if (city && !district.includes(city)) queryParts.push(city);
  }

  const query = queryParts.filter(Boolean).join(" ").trim() || defaultBusinessName || "المملكة العربية السعودية";

  return `https://maps.google.com/maps?q=${encodeURIComponent(query)}&hl=ar&z=16&output=embed`;
}

/**
 * Strict Priority Directions Link URL Builder:
 * Priority 1: Exact stored `googleMapsUrl` directly (even short links https://maps.app.goo.gl/...)
 * Priority 2: Exact coordinates `lat` & `lng` (+ optional placeId)
 * Priority 3: Actual registered businessName + city (+ optional placeId)
 */
export function resolveGoogleMapsUrl(
  location: LocationTarget,
  defaultBusinessName = "",
  fallbackMapsUrl = ""
): string {
  // Priority 1: If an explicit maps URL is configured, use it directly (never use generic "الفرع الرئيسي" searches)
  const candidateUrl = (location.googleMapsUrl || fallbackMapsUrl || "").trim();
  if (candidateUrl) {
    const isGenericFallback = /الفرع(\+|%20|\s)+الرئيسي/i.test(candidateUrl);
    if (!isGenericFallback) {
      return candidateUrl;
    }
  }

  const placeId = location.placeId || extractPlaceIdFromMapsUrl(candidateUrl) || "";

  // Priority 2: Exact coordinates
  const coords = resolveCoordinates(location);
  if (coords) {
    const placeIdParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : "";
    return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}${placeIdParam}`;
  }

  // Priority 3: Real business name + city
  const businessName = getCleanBusinessName(location.businessName || location.name, defaultBusinessName);
  const city = (location.city || "").trim();
  const query = city ? `${businessName} ${city}` : businessName;
  const placeIdParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : "";

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}${placeIdParam}`;
}
