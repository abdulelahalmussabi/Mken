/**
 * Makkan Hospitality Nightly ARI, RFC 5545 iCalendar Export/Import, SSRF Guard,
 * Private-Hospitality 29/90 Guardrails, and Commission-Free Referral Attribution Engine.
 *
 * Pure, deterministic TypeScript (zero DB/network side effects) so it is unit-tested
 * directly under Node alongside Postgres (PGlite) RLS/constraint tests.
 *
 * Saudi platform integration note (Ministry of Tourism approved platforms):
 * - Open-standard RFC 5545 iCal feed + availability check (like Airbnb) can be
 *   consumed by any iCal-capable platform (e.g. Gathern has documented two-way iCal;
 *   Liwanee mentions calendar linking without published steps/format — to be tested
 *   in a host account; Homa and Ego Ret have no documented public technical
 *   integration and require private agreement). No platform acceptance is claimed.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const MAX_AVAILABILITY_QUERY_NIGHTS = 180;
export const PRIVATE_HOSPITALITY_MAX_CONSECUTIVE_NIGHTS = 29;
export const PRIVATE_HOSPITALITY_MAX_TOTAL_NIGHTS_PER_PERIOD = 90;

export type LodgingType =
  | "unset"
  | "private_hospitality"
  | "hospitality_facility"
  | "hotel";

export const VALID_ADMIN_LODGING_TYPES = [
  "private_hospitality",
  "hospitality_facility",
  "hotel",
] as const;

export type ValidAdminLodgingType = (typeof VALID_ADMIN_LODGING_TYPES)[number];

export const LODGING_TYPE_LABELS_AR: Record<LodgingType, string> = {
  unset: "غير محدد",
  private_hospitality: "إيواء خاص",
  hospitality_facility: "مرفق ضيافة سياحية (شقق مخدومة، منتجع)",
  hotel: "فندق",
};

export const PRIVATE_HOSPITALITY_BOOKING_NOTE_AR = "الحجز متاح عبر المنصات المرخّصة";

export interface NightlyUnitConfig {
  id: string;
  tenantId: string;
  resourceId: string;
  roomTypeId?: string | null;
  publicSlug: string;
  name: string;
  capacity: number;
  isActive: boolean;
  /** Flagged per unit ONLY after classification is verified (never assumed for furnished apartments). */
  isPrivateHospitality: boolean;
  hospitalityClassification?: string;
  licenceNumber?: string | null;
  licencePeriodStart?: string | null;
  licencePeriodEnd?: string | null;
  shomoosStatus?: "not_applicable" | "pending" | "verified" | "suspended";
  /** Saudi Ministry of Tourism licensing compliance fields (2026-09-11 regulation). */
  lodgingType?: LodgingType;
  licenseNumber?: string | null;
  licenseExpiresOn?: string | null; // YYYY-MM-DD
  classification?: string | null;
}

export interface NightlyInventoryDay {
  stayDate: string; // YYYY-MM-DD
  availableCount: number;
  nightlyRate?: number | null; // merchant-entered only, never hardcoded
  currency?: string;
  minStay: number;
  maxStay?: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  stopSell: boolean;
}

export type NightlyBookingSource =
  | "direct"
  | "merchant"
  | "referral"
  | "external_ical"
  | "external_ota";

export interface NightlyBookingRecord {
  id: string;
  tenantId: string;
  resourceId: string;
  checkinDate: string; // YYYY-MM-DD
  checkoutDate: string; // YYYY-MM-DD
  status: "booked" | "confirmed" | "checked_in" | "checked_out" | "cancelled" | "no_show";
  source: NightlyBookingSource;
  customerEmail?: string | null;
  externalChannel?: string | null;
  externalReservationId?: string | null;
  externalUid?: string | null;
  referralCode?: string | null;
}

export interface NightlyAvailabilityResult {
  available: boolean;
  nights: number;
  minStay: number;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  stopSell: boolean;
  lastSyncAt: string | null;
  reason?: string;
}

// ---------------------------------------------------------------------------
// Date Helpers (UTC date-only YYYY-MM-DD, no DST ambiguity)
// ---------------------------------------------------------------------------

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RIYADH_OFFSET_MS = 3 * 60 * 60_000;

export function riyadhTodayIsoDate(now: Date = new Date()): string {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

export function isNightlyCheckinInPast(checkin: string, now: Date = new Date()): boolean {
  if (!isValidIsoDate(checkin)) return true;
  return checkin < riyadhTodayIsoDate(now);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function diffNights(checkin: string, checkout: string): number {
  if (!isValidIsoDate(checkin) || !isValidIsoDate(checkout)) return -1;
  const start = Date.parse(`${checkin}T00:00:00Z`);
  const end = Date.parse(`${checkout}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function enumerateStayDates(checkin: string, checkout: string): string[] {
  const nights = diffNights(checkin, checkout);
  if (nights <= 0 || nights > MAX_AVAILABILITY_QUERY_NIGHTS) return [];
  const startMs = Date.parse(`${checkin}T00:00:00Z`);
  const dates: string[] = [];
  for (let i = 0; i < nights; i++) {
    dates.push(new Date(startMs + i * 86_400_000).toISOString().slice(0, 10));
  }
  return dates;
}

export function datesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

// ---------------------------------------------------------------------------
// Nightly ARI Availability + Private-Hospitality 29/90 Guardrails
// ---------------------------------------------------------------------------

export function evaluateNightlyAvailability(params: {
  unit: NightlyUnitConfig;
  checkin: string;
  checkout: string;
  guests: number;
  inventoryDays: NightlyInventoryDay[];
  activeBookings: NightlyBookingRecord[];
  lastSyncAt?: string | null;
  /** Prior total nights for the same guest in this unit during the active licence period (if known). */
  guestPriorNightsInPeriod?: number;
  /** ISO YYYY-MM-DD dates closed via cal_special_hours (holidays/closures on tenant, branch, or resource). */
  closedDates?: string[];
}): NightlyAvailabilityResult {
  const {
    unit,
    checkin,
    checkout,
    guests,
    inventoryDays,
    activeBookings,
    lastSyncAt = null,
    guestPriorNightsInPeriod = 0,
    closedDates = [],
  } = params;

  const nights = diffNights(checkin, checkout);
  if (!isValidIsoDate(checkin) || !isValidIsoDate(checkout) || nights <= 0) {
    return {
      available: false,
      nights: Math.max(0, nights),
      minStay: 1,
      maxStay: null,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "invalid_dates",
    };
  }

  if (nights > MAX_AVAILABILITY_QUERY_NIGHTS) {
    return {
      available: false,
      nights,
      minStay: 1,
      maxStay: MAX_AVAILABILITY_QUERY_NIGHTS,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "range_exceeds_max",
    };
  }

  const invByDate = new Map(inventoryDays.map((d) => [d.stayDate, d]));
  const stayDates = enumerateStayDates(checkin, checkout);

  const checkinDay = invByDate.get(checkin);
  const checkoutDay = invByDate.get(checkout);

  let effectiveMinStay = checkinDay?.minStay ?? 1;
  let effectiveMaxStay: number | null =
    checkinDay?.maxStay !== undefined && checkinDay?.maxStay !== null
      ? checkinDay.maxStay
      : null;
  const closedToArrival = Boolean(checkinDay?.closedToArrival);
  const closedToDeparture = Boolean(checkoutDay?.closedToDeparture);
  let anyStopSell = false;
  let anySoldOut = false;
  const closedDateSet = new Set(closedDates);
  let anyClosedHoliday = false;

  for (const day of stayDates) {
    if (closedDateSet.has(day)) {
      anyClosedHoliday = true;
    }
    const inv = invByDate.get(day);
    if (inv) {
      if (inv.stopSell) anyStopSell = true;
      if (inv.minStay > effectiveMinStay) effectiveMinStay = inv.minStay;
      if (inv.maxStay !== undefined && inv.maxStay !== null) {
        effectiveMaxStay =
          effectiveMaxStay === null ? inv.maxStay : Math.min(effectiveMaxStay, inv.maxStay);
      }
    }
    const baseAvail = inv ? inv.availableCount : 1;
    const overlappingCount = activeBookings.filter(
      (b) =>
        (b.status === "booked" || b.status === "confirmed" || b.status === "checked_in") &&
        b.checkinDate <= day &&
        b.checkoutDate > day
    ).length;

    if (baseAvail - overlappingCount <= 0) {
      anySoldOut = true;
    }
  }

  // Private-hospitality 29/90-night guardrails (applied ONLY to private_hospitality units)
  const resolvedLodgingType = resolveUnitLodgingType(unit);
  const isPrivateHospitality = resolvedLodgingType === "private_hospitality";
  const isFacilityOrHotel =
    resolvedLodgingType === "hospitality_facility" || resolvedLodgingType === "hotel";
  if (isPrivateHospitality) {
    const cap = PRIVATE_HOSPITALITY_MAX_CONSECUTIVE_NIGHTS;
    effectiveMaxStay = effectiveMaxStay === null ? cap : Math.min(effectiveMaxStay, cap);
  }
  // Saudi Ministry of Tourism rule: hospitality_facility & hotel cannot impose min_stay > 1
  if (isFacilityOrHotel && effectiveMinStay > 1) {
    effectiveMinStay = 1;
  }

  if (!unit.isActive) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival,
      closedToDeparture,
      stopSell: anyStopSell,
      lastSyncAt,
      reason: "unit_inactive",
    };
  }

  if (!Number.isInteger(guests) || guests < 1 || guests > unit.capacity) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival,
      closedToDeparture,
      stopSell: anyStopSell,
      lastSyncAt,
      reason: "guests_exceed_capacity",
    };
  }

  if (anyClosedHoliday) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival,
      closedToDeparture,
      stopSell: true,
      lastSyncAt,
      reason: "holiday_or_closure",
    };
  }

  if (anyStopSell) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival,
      closedToDeparture,
      stopSell: true,
      lastSyncAt,
      reason: "stop_sell",
    };
  }

  if (closedToArrival) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: true,
      closedToDeparture,
      stopSell: false,
      lastSyncAt,
      reason: "closed_to_arrival",
    };
  }

  if (closedToDeparture) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: true,
      stopSell: false,
      lastSyncAt,
      reason: "closed_to_departure",
    };
  }

  if (nights < effectiveMinStay) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "below_min_stay",
    };
  }

  if (
    isPrivateHospitality &&
    nights > PRIVATE_HOSPITALITY_MAX_CONSECUTIVE_NIGHTS
  ) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "private_hospitality_max_29_consecutive_nights",
    };
  }

  if (
    isPrivateHospitality &&
    guestPriorNightsInPeriod + nights > PRIVATE_HOSPITALITY_MAX_TOTAL_NIGHTS_PER_PERIOD
  ) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "private_hospitality_max_90_total_nights",
    };
  }

  if (effectiveMaxStay !== null && nights > effectiveMaxStay) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "above_max_stay",
    };
  }

  if (anySoldOut) {
    return {
      available: false,
      nights,
      minStay: effectiveMinStay,
      maxStay: effectiveMaxStay,
      closedToArrival: false,
      closedToDeparture: false,
      stopSell: false,
      lastSyncAt,
      reason: "unavailable_dates",
    };
  }

  return {
    available: true,
    nights,
    minStay: effectiveMinStay,
    maxStay: effectiveMaxStay,
    closedToArrival: false,
    closedToDeparture: false,
    stopSell: false,
    lastSyncAt,
  };
}

// ---------------------------------------------------------------------------
// Token Hashing & Constant-Time Comparison (iCal Feed Auth)
// ---------------------------------------------------------------------------

export function hashFeedToken(rawToken: string): string {
  return createHash("sha256").update(String(rawToken || "").trim(), "utf8").digest("hex");
}

export function verifyFeedTokenConstantTime(
  providedToken: string | null | undefined,
  storedTokenHash: string | null | undefined
): boolean {
  if (!providedToken || !storedTokenHash) return false;
  const candidateHex = hashFeedToken(providedToken);
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(storedTokenHash.trim(), "hex");
  if (a.length !== 32 || b.length !== 32) return false;
  return timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// RFC 5545 iCalendar Export (Zero PII — Generic "Booked" / "Blocked" Only)
// ---------------------------------------------------------------------------

function toIcalDate(isoDate: string): string {
  return isoDate.replace(/-/g, "");
}

function toIcalTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function buildUnitIcalFeed(params: {
  tenantSlug: string;
  unitPublicSlug: string;
  bookings: Array<{
    id: string;
    checkinDate: string;
    checkoutDate: string;
    status: string;
    source: string;
  }>;
  now?: Date;
}): string {
  const { tenantSlug, unitPublicSlug, bookings, now = new Date() } = params;
  const dtStamp = toIcalTimestamp(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Makkan//Hospitality Calendar Feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  const active = bookings
    .filter(
      (b) =>
        (b.status === "booked" || b.status === "confirmed" || b.status === "checked_in") &&
        isValidIsoDate(b.checkinDate) &&
        isValidIsoDate(b.checkoutDate) &&
        b.checkoutDate > b.checkinDate
    )
    .sort((a, b) => a.checkinDate.localeCompare(b.checkinDate));

  for (const b of active) {
    // Opaque deterministic UID — never leaks internal DB primary keys or guest PII
    const opaqueUid = createHash("sha256")
      .update(`${tenantSlug}:${unitPublicSlug}:${b.id}`, "utf8")
      .digest("hex")
      .slice(0, 24);
    const summary = b.source === "external_ical" ? "Blocked" : "Booked";

    lines.push(
      "BEGIN:VEVENT",
      `UID:${opaqueUid}@mken.live`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${toIcalDate(b.checkinDate)}`,
      `DTEND;VALUE=DATE:${toIcalDate(b.checkoutDate)}`,
      "STATUS:CONFIRMED",
      `SUMMARY:${summary}`,
      "END:VEVENT"
    );
  }

  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}

// ---------------------------------------------------------------------------
// RFC 5545 iCalendar Parser & Idempotent Reconciler
// ---------------------------------------------------------------------------

export interface ParsedIcalEvent {
  uid: string;
  checkinDate: string; // YYYY-MM-DD
  checkoutDate: string; // YYYY-MM-DD
}

function parseIcalDateValue(raw: string): string | null {
  const cleaned = raw.trim();
  // Matches YYYYMMDD or YYYYMMDDTHHMMSS(Z)
  const m = cleaned.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return isValidIsoDate(iso) ? iso : null;
}

export function parseIcalEvents(icsText: string): ParsedIcalEvent[] {
  if (!icsText || typeof icsText !== "string") return [];
  // RFC 5545 line unfolding (CRLF or LF followed by single space or tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const rawLines = unfolded.split(/\r?\n/);

  const events: ParsedIcalEvent[] = [];
  const seenUids = new Set<string>();
  let inEvent = false;
  let uid = "";
  let dtStart = "";
  let dtEnd = "";
  let status = "";

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      inEvent = true;
      uid = "";
      dtStart = "";
      dtEnd = "";
      status = "";
      continue;
    }
    if (trimmed === "END:VEVENT") {
      if (inEvent && status !== "CANCELLED") {
        const checkin = parseIcalDateValue(dtStart);
        let checkout = parseIcalDateValue(dtEnd);
        if (checkin && !checkout) {
          // Single-day VEVENT without DTEND defaults to 1 night
          const nextMs = Date.parse(`${checkin}T00:00:00Z`) + 86_400_000;
          checkout = new Date(nextMs).toISOString().slice(0, 10);
        }
        if (checkin && checkout && checkout > checkin) {
          const finalUid =
            uid ||
            `anon-${createHash("sha256")
              .update(`${checkin}:${checkout}`, "utf8")
              .digest("hex")
              .slice(0, 16)}`;
          if (!seenUids.has(finalUid)) {
            seenUids.add(finalUid);
            events.push({ uid: finalUid, checkinDate: checkin, checkoutDate: checkout });
          }
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;
    const propPart = trimmed.slice(0, colonIdx).toUpperCase();
    const valPart = trimmed.slice(colonIdx + 1).trim();
    const propName = propPart.split(";")[0];

    if (propName === "UID") uid = valPart.slice(0, 200);
    else if (propName === "DTSTART") dtStart = valPart;
    else if (propName === "DTEND") dtEnd = valPart;
    else if (propName === "STATUS") status = valPart.toUpperCase();
  }

  return events;
}

export interface IcalConflictRecord {
  externalUid: string;
  checkinDate: string;
  checkoutDate: string;
  conflictingBookingId: string;
  reason: "overlaps_direct_booking";
}

export interface IcalReconcilePlan {
  toInsert: ParsedIcalEvent[];
  toUpdate: Array<{ id: string; event: ParsedIcalEvent }>;
  toRemoveIds: string[];
  unchangedCount: number;
  conflicts: IcalConflictRecord[];
}

/**
 * Computes an idempotent reconciliation plan for an external iCal feed:
 * - Never duplicates an already-imported UID with identical dates.
 * - Updates dates if an imported UID moved and does not collide with a direct booking.
 * - Removes previously imported blocks whose UID disappeared from the feed.
 * - NEVER overwrites or cancels a direct Mken booking; flags any overlap as a conflict.
 */
export function reconcileIcalImport(params: {
  incomingEvents: ParsedIcalEvent[];
  existingExternalBlocks: Array<{
    id: string;
    externalUid: string;
    checkinDate: string;
    checkoutDate: string;
  }>;
  existingDirectBookings: Array<{
    id: string;
    checkinDate: string;
    checkoutDate: string;
    status: string;
  }>;
}): IcalReconcilePlan {
  const { incomingEvents, existingExternalBlocks, existingDirectBookings } = params;

  const activeDirect = existingDirectBookings.filter(
    (b) => b.status === "booked" || b.status === "confirmed" || b.status === "checked_in"
  );

  const existingByUid = new Map(existingExternalBlocks.map((b) => [b.externalUid, b]));
  const incomingUidSet = new Set(incomingEvents.map((e) => e.uid));

  const toInsert: ParsedIcalEvent[] = [];
  const toUpdate: Array<{ id: string; event: ParsedIcalEvent }> = [];
  const conflicts: IcalConflictRecord[] = [];
  let unchangedCount = 0;

  for (const ev of incomingEvents) {
    const existing = existingByUid.get(ev.uid);
    const directCollision = activeDirect.find((d) =>
      datesOverlap(ev.checkinDate, ev.checkoutDate, d.checkinDate, d.checkoutDate)
    );

    if (directCollision) {
      conflicts.push({
        externalUid: ev.uid,
        checkinDate: ev.checkinDate,
        checkoutDate: ev.checkoutDate,
        conflictingBookingId: directCollision.id,
        reason: "overlaps_direct_booking",
      });
      continue;
    }

    if (!existing) {
      toInsert.push(ev);
    } else if (
      existing.checkinDate !== ev.checkinDate ||
      existing.checkoutDate !== ev.checkoutDate
    ) {
      toUpdate.push({ id: existing.id, event: ev });
    } else {
      unchangedCount++;
    }
  }

  const toRemoveIds = existingExternalBlocks
    .filter((b) => !incomingUidSet.has(b.externalUid))
    .map((b) => b.id);

  return {
    toInsert,
    toUpdate,
    toRemoveIds,
    unchangedCount,
    conflicts,
  };
}

// ---------------------------------------------------------------------------
// SSRF Protection for External iCal Feed URLs
// ---------------------------------------------------------------------------

export function isPrivateOrBlockedIp(ip: string): boolean {
  const raw = ip.trim().toLowerCase();
  const ver = isIP(raw);
  if (ver === 4) {
    const parts = raw.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (ver === 6) {
    if (raw === "::1" || raw === "::") return true;
    if (raw.startsWith("fc") || raw.startsWith("fd")) return true; // fc00::/7 ULA
    if (raw.startsWith("fe8") || raw.startsWith("fe9") || raw.startsWith("fea") || raw.startsWith("feb")) {
      return true; // fe80::/10 link-local
    }
    if (raw.startsWith("::ffff:")) {
      const mappedV4 = raw.slice("::ffff:".length);
      return isPrivateOrBlockedIp(mappedV4);
    }
    return false;
  }
  return false;
}

export function validateExternalIcalUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials_in_url_forbidden" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, reason: "blocked_host" };
  }

  if (isIP(host) && isPrivateOrBlockedIp(host)) {
    return { ok: false, reason: "blocked_private_ip" };
  }

  return { ok: true, url: parsed };
}

/** Redacts query/token from a feed URL so full tokenized URLs are never logged. */
export function redactFeedUrlForLog(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.hostname}/[redacted]`;
  } catch {
    return "[invalid-url]";
  }
}

// ---------------------------------------------------------------------------
// Commission-Free Referral Attribution Validation
// ---------------------------------------------------------------------------

export interface ReferralCodeRecord {
  id: string;
  tenantId: string;
  resourceId?: string | null;
  code: string;
  label?: string | null;
  discountType: "none" | "percent" | "fixed";
  discountValue: number;
  commissionPercent: number;
  isActive: boolean;
  expiresAt?: string | null;
  revokedAt?: string | null;
}

export function normalizeReferralCode(raw: string | null | undefined): string {
  const cleaned = String(raw || "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,64}$/.test(cleaned)) return "";
  return cleaned;
}

export function validateReferralCodeForTenant(params: {
  record: ReferralCodeRecord | null | undefined;
  tenantId: string;
  resourceId?: string | null;
  now?: Date;
}): {
  valid: boolean;
  reason?: string;
  code?: string;
  discountType: "none" | "percent" | "fixed";
  discountValue: number;
  commissionPercent: number;
} {
  const { record, tenantId, resourceId = null, now = new Date() } = params;
  const empty = {
    valid: false,
    discountType: "none" as const,
    discountValue: 0,
    commissionPercent: 0,
  };

  if (!record) return { ...empty, reason: "not_found" };
  if (record.tenantId.toLowerCase() !== tenantId.trim().toLowerCase()) {
    return { ...empty, reason: "cross_tenant_mismatch" };
  }
  if (!record.isActive || record.revokedAt) {
    return { ...empty, reason: "revoked_or_inactive" };
  }
  if (record.expiresAt && Date.parse(record.expiresAt) <= now.getTime()) {
    return { ...empty, reason: "expired" };
  }
  if (record.resourceId && resourceId && record.resourceId !== resourceId) {
    return { ...empty, reason: "resource_mismatch" };
  }

  return {
    valid: true,
    code: record.code,
    discountType: record.discountType || "none",
    discountValue: Number(record.discountValue || 0),
    commissionPercent: Number(record.commissionPercent || 0),
  };
}

// ---------------------------------------------------------------------------
// Saudi Tourism Licensing Compliance (Ministry of Tourism — 2026-09-11)
// ---------------------------------------------------------------------------

export function isValidLodgingType(value: unknown): value is LodgingType {
  return (
    value === "unset" ||
    value === "private_hospitality" ||
    value === "hospitality_facility" ||
    value === "hotel"
  );
}

export function isValidAdminLodgingType(value: unknown): value is ValidAdminLodgingType {
  return (
    value === "private_hospitality" ||
    value === "hospitality_facility" ||
    value === "hotel"
  );
}

export function resolveUnitLodgingType(
  unit: Pick<NightlyUnitConfig, "lodgingType" | "isPrivateHospitality">
): LodgingType {
  if (isValidLodgingType(unit.lodgingType)) return unit.lodgingType;
  if (unit.isPrivateHospitality === true) return "private_hospitality";
  return "unset";
}

export function resolveUnitLicenseNumber(
  unit: Pick<NightlyUnitConfig, "licenseNumber" | "licenceNumber">
): string | null {
  const raw = unit.licenseNumber ?? unit.licenceNumber ?? "";
  const trimmed = String(raw).trim();
  return trimmed ? trimmed : null;
}

export function resolveUnitLicenseExpiresOn(
  unit: Pick<NightlyUnitConfig, "licenseExpiresOn" | "licencePeriodEnd">
): string | null {
  const raw = unit.licenseExpiresOn ?? unit.licencePeriodEnd ?? "";
  const trimmed = String(raw).trim();
  return trimmed ? trimmed : null;
}

const ARABIC_INDIC_DIGITS: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

/**
 * Normalizes guest phone numbers for per-unit 90-night stay limit matching.
 * Converts Arabic/Persian digits, strips formatting, and canonicalizes Saudi mobile
 * formats (+9665..., 009665..., 05..., 5...) to 9665XXXXXXXX.
 */
export function normalizeGuestPhone(raw: string | null | undefined): string {
  if (!raw) return "";
  const ascii = String(raw).replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGITS[ch] || ch);
  let digits = ascii.replace(/\D+/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (digits.startsWith("96605") && digits.length === 13) {
    digits = `966${digits.slice(4)}`;
  } else if (digits.startsWith("05") && digits.length === 10) {
    digits = `966${digits.slice(1)}`;
  } else if (digits.startsWith("5") && digits.length === 9) {
    digits = `966${digits}`;
  }

  return digits.length >= 7 ? digits : "";
}

export function addDaysIsoDate(isoDate: string, days: number): string {
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

export function subtractOneYearIsoDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const targetYear = y - 1;
  // Clamp Feb 29 on leap years to Feb 28 on non-leap years
  const lastDayOfMonth = new Date(Date.UTC(targetYear, m, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfMonth);
  return `${String(targetYear).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function computeLicenseYearWindow(params: {
  licenseExpiresOn?: string | null;
  checkin: string;
  checkout: string;
}): { start: string; end: string; mode: "license_year" | "rolling_365_days" } {
  const { licenseExpiresOn, checkin, checkout } = params;
  const cleanExp = String(licenseExpiresOn || "").trim();
  if (cleanExp && isValidIsoDate(cleanExp)) {
    return {
      start: subtractOneYearIsoDate(cleanExp),
      end: cleanExp,
      mode: "license_year",
    };
  }
  const anchorEnd = isValidIsoDate(checkout) ? checkout : checkin;
  return {
    start: addDaysIsoDate(anchorEnd, -365),
    end: anchorEnd,
    mode: "rolling_365_days",
  };
}

export const SAUDI_VAT_RATE = 0.15;
export const SAUDI_VAT_PERCENT = 15;

export const MIN_STAY_PROHIBITED_FOR_FACILITY_HOTEL_ERROR_AR =
  "لا يُسمح بفرض حد أدنى للإقامة يتجاوز ليلة واحدة لمرافق الضيافة السياحية والفنادق";

/**
 * Rollout enforcement switch for unset/missing-license blocking.
 * Default false so existing units are not broken before classification;
 * set NIGHTLY_LICENSE_GATE_ENFORCED=true after classifying all units.
 */
export function isNightlyLicenseGateEnforced(
  env: Record<string, string | undefined> = process.env
): boolean {
  return String(env?.NIGHTLY_LICENSE_GATE_ENFORCED || "").trim().toLowerCase() === "true";
}

/**
 * Detects Postgres (42703) or PostgREST (PGRST204) errors caused specifically by the
 * new licensing columns not existing yet when the migration has not been applied.
 * Only matches when the error message/details explicitly mentions one of:
 * lodging_type, license_number, license_expires_on, classification.
 */
export function isMissingLicensingColumnError(
  err: { code?: string; message?: string; details?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || "").trim();
  const msg = `${err.message || ""} ${err.details || ""}`.toLowerCase();
  const mentionsLicensingCol =
    msg.includes("lodging_type") ||
    msg.includes("license_number") ||
    msg.includes("license_expires_on") ||
    msg.includes("classification");
  if (!mentionsLicensingCol) return false;
  if (code === "42703" || code === "PGRST204") return true;
  return (
    msg.includes("does not exist") ||
    msg.includes("schema cache") ||
    msg.includes("could not find")
  );
}

export function isHospitalityFacilityOrHotel(lodgingType: LodgingType): boolean {
  return lodgingType === "hospitality_facility" || lodgingType === "hotel";
}

/**
 * Server-side rule: hospitality_facility and hotel units may NOT impose min_stay > 1.
 */
export function validateNightlyMinStayForLodgingType(params: {
  lodgingType: LodgingType;
  minStay: unknown;
}): { ok: true; minStay: number } | { ok: false; error: string } {
  const { lodgingType, minStay } = params;
  if (minStay === undefined || minStay === null || minStay === "") {
    return { ok: true, minStay: 1 };
  }
  const parsed = Number(minStay);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
    return {
      ok: false,
      error: "الحد الأدنى للإقامة يجب أن يكون عدداً صحيحاً بين 1 و 365 ليلة",
    };
  }
  if (isHospitalityFacilityOrHotel(lodgingType) && parsed > 1) {
    return {
      ok: false,
      error: MIN_STAY_PROHIBITED_FOR_FACILITY_HOTEL_ERROR_AR,
    };
  }
  return { ok: true, minStay: parsed };
}

export interface NightlyVatBreakdown {
  subtotal: number | null;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  vatRate: number;
  vatPercent: number;
  vatAmount: number | null;
  totalInclVat: number | null;
  currency: string;
}

function roundSar(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Computes nightly stay VAT breakdown rounded to 2 decimals:
 * - Not VAT registered: no VAT line (vatAmount=null, vatRate=0, totalInclVat=price).
 * - VAT registered + inclusive (default): vat = round(total * 15 / 115), subtotal = round(total - vat).
 * - VAT registered + exclusive: vat = round(subtotal * 0.15), totalInclVat = round(subtotal + vat).
 */
export function computeNightlyVatBreakdown(
  price: number | null | undefined,
  options?:
    | string
    | {
        currency?: string;
        vatRegistered?: boolean;
        pricesIncludeVat?: boolean;
      }
): NightlyVatBreakdown {
  const currency =
    typeof options === "string" ? options : options?.currency || "SAR";
  const vatRegistered =
    typeof options === "string" ? true : options?.vatRegistered === true;
  const pricesIncludeVat =
    typeof options === "string" ? false : options?.pricesIncludeVat !== false;

  if (price === null || price === undefined || !Number.isFinite(price) || price < 0) {
    return {
      subtotal: null,
      vatRegistered,
      pricesIncludeVat,
      vatRate: vatRegistered ? SAUDI_VAT_RATE : 0,
      vatPercent: vatRegistered ? SAUDI_VAT_PERCENT : 0,
      vatAmount: null,
      totalInclVat: null,
      currency,
    };
  }

  const cleanPrice = roundSar(price);

  if (!vatRegistered) {
    return {
      subtotal: cleanPrice,
      vatRegistered: false,
      pricesIncludeVat,
      vatRate: 0,
      vatPercent: 0,
      vatAmount: null,
      totalInclVat: cleanPrice,
      currency,
    };
  }

  if (pricesIncludeVat) {
    const totalInclVat = cleanPrice;
    const vatAmount = roundSar((totalInclVat * 15) / 115);
    const subtotal = roundSar(totalInclVat - vatAmount);
    return {
      subtotal,
      vatRegistered: true,
      pricesIncludeVat: true,
      vatRate: SAUDI_VAT_RATE,
      vatPercent: SAUDI_VAT_PERCENT,
      vatAmount,
      totalInclVat,
      currency,
    };
  }

  const subtotal = cleanPrice;
  const vatAmount = roundSar(subtotal * SAUDI_VAT_RATE);
  const totalInclVat = roundSar(subtotal + vatAmount);
  return {
    subtotal,
    vatRegistered: true,
    pricesIncludeVat: false,
    vatRate: SAUDI_VAT_RATE,
    vatPercent: SAUDI_VAT_PERCENT,
    vatAmount,
    totalInclVat,
    currency,
  };
}

export interface BilingualNightlyPolicies {
  cancellationPolicyAr: string;
  cancellationPolicyEn: string;
  checkinTime: string;
  checkoutTime: string;
  checkinTimeAr: string;
  checkinTimeEn: string;
  checkoutTimeAr: string;
  checkoutTimeEn: string;
}

export interface ResolvedHospitalitySettings {
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  policies: BilingualNightlyPolicies;
}

const DEFAULT_CANCELLATION_POLICY_AR =
  "إلغاء مجاني قبل 24 ساعة من موعد تسجيل الدخول مع استرداد كامل المبلغ؛ بعد ذلك يُخصم رسم ليلة واحدة.";
const DEFAULT_CANCELLATION_POLICY_EN =
  "Free cancellation up to 24 hours before check-in with a full refund; thereafter, one night's charge applies.";

function formatTimeBilingual(hhmm: string): { ar: string; en: string } {
  const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { ar: hhmm, en: hhmm };
  const h24 = Number(m[1]);
  const mins = m[2];
  if (!Number.isInteger(h24) || h24 < 0 || h24 > 23) return { ar: hhmm, en: hhmm };
  const suffixAr = h24 === 12 ? "ظهراً" : h24 < 12 ? "صباحاً" : "مساءً";
  const suffixEn = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const padded24 = `${String(h24).padStart(2, "0")}:${mins}`;
  return {
    ar: `${h12}:${mins} ${suffixAr} (${padded24})`,
    en: `${h12}:${mins} ${suffixEn} (${padded24})`,
  };
}

export function resolveHospitalityPoliciesFromConfig(
  configData: unknown
): BilingualNightlyPolicies {
  const bag =
    configData && typeof configData === "object"
      ? (configData as {
          hospitality?: Record<string, unknown>;
          booking?: Record<string, unknown>;
        })
      : {};
  const src = bag.hospitality || bag.booking || {};

  const cancellationPolicyAr =
    typeof src.cancellationPolicyAr === "string" && src.cancellationPolicyAr.trim()
      ? src.cancellationPolicyAr.trim()
      : DEFAULT_CANCELLATION_POLICY_AR;
  const cancellationPolicyEn =
    typeof src.cancellationPolicyEn === "string" && src.cancellationPolicyEn.trim()
      ? src.cancellationPolicyEn.trim()
      : DEFAULT_CANCELLATION_POLICY_EN;

  const checkinTime =
    typeof src.checkinTime === "string" && /^\d{1,2}:\d{2}$/.test(src.checkinTime.trim())
      ? src.checkinTime.trim()
      : "15:00";
  const checkoutTime =
    typeof src.checkoutTime === "string" && /^\d{1,2}:\d{2}$/.test(src.checkoutTime.trim())
      ? src.checkoutTime.trim()
      : "12:00";

  const ciFmt = formatTimeBilingual(checkinTime);
  const coFmt = formatTimeBilingual(checkoutTime);

  return {
    cancellationPolicyAr,
    cancellationPolicyEn,
    checkinTime,
    checkoutTime,
    checkinTimeAr: ciFmt.ar,
    checkinTimeEn: ciFmt.en,
    checkoutTimeAr: coFmt.ar,
    checkoutTimeEn: coFmt.en,
  };
}

/**
 * Resolves tenant hospitality VAT + policy settings from config_data:
 * - hospitality.pricesIncludeVat defaults to true.
 * - hospitality.vatRegistered defaults to false unless tenant has a VAT number in zatcaConfig.
 */
export function resolveHospitalitySettingsFromConfig(
  configData: unknown
): ResolvedHospitalitySettings {
  const bag =
    configData && typeof configData === "object"
      ? (configData as {
          hospitality?: Record<string, unknown>;
          zatcaConfig?: Record<string, unknown>;
        })
      : {};
  const hosp = bag.hospitality || {};
  const zatca = bag.zatcaConfig || {};
  const hasVatNumber = Boolean(
    String(zatca.vatNumber || zatca.vat || zatca.vat_number || "").trim()
  );

  const vatRegistered =
    typeof hosp.vatRegistered === "boolean" ? hosp.vatRegistered : hasVatNumber;
  const pricesIncludeVat =
    typeof hosp.pricesIncludeVat === "boolean" ? hosp.pricesIncludeVat : true;

  return {
    vatRegistered,
    pricesIncludeVat,
    policies: resolveHospitalityPoliciesFromConfig(configData),
  };
}

const LODGING_TYPE_EN_MAP: Record<LodgingType, string> = {
  unset: "Unset",
  private_hospitality: "Private Hospitality",
  hospitality_facility: "Tourism Hospitality Facility (Serviced Apartments / Resort)",
  hotel: "Hotel",
};

export interface BilingualNightlyConfirmation {
  bookingId: string;
  source: "direct" | "referral";
  referralCode: string | null;
  tradeNameAr: string;
  tradeNameEn: string;
  unitName: string;
  licenseNumber: string | null;
  classificationAr: string;
  classificationEn: string;
  checkinDate: string;
  checkoutDate: string;
  nights: number;
  currency: string;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  vatRate: number;
  vatPercent: number;
  subtotal: number | null;
  vatAmount: number | null;
  totalInclVat: number | null;
  policies: BilingualNightlyPolicies;
}

export function buildNightlyBookingConfirmation(params: {
  bookingId: string;
  source: "direct" | "referral";
  referralCode: string | null;
  tradeNameAr: string;
  tradeNameEn?: string | null;
  unit: Pick<
    NightlyUnitConfig,
    "name" | "lodgingType" | "isPrivateHospitality" | "licenseNumber" | "licenceNumber" | "classification"
  >;
  checkinDate: string;
  checkoutDate: string;
  subtotal: number | null;
  currency?: string;
  vatRegistered?: boolean;
  pricesIncludeVat?: boolean;
  policies: BilingualNightlyPolicies;
}): BilingualNightlyConfirmation {
  const {
    bookingId,
    source,
    referralCode,
    tradeNameAr,
    tradeNameEn,
    unit,
    checkinDate,
    checkoutDate,
    subtotal,
    currency = "SAR",
    vatRegistered = true,
    pricesIncludeVat = false,
    policies,
  } = params;
  const lodgingType = resolveUnitLodgingType(unit);
  const vat = computeNightlyVatBreakdown(subtotal, {
    currency,
    vatRegistered,
    pricesIncludeVat,
  });
  const nights = Math.max(0, diffNights(checkinDate, checkoutDate));
  const cleanClass = (unit.classification || "").trim();

  return {
    bookingId,
    source,
    referralCode,
    tradeNameAr: tradeNameAr.trim() || unit.name,
    tradeNameEn: (tradeNameEn || "").trim() || tradeNameAr.trim() || unit.name,
    unitName: unit.name,
    licenseNumber: resolveUnitLicenseNumber(unit),
    classificationAr: cleanClass || LODGING_TYPE_LABELS_AR[lodgingType],
    classificationEn: cleanClass || LODGING_TYPE_EN_MAP[lodgingType],
    checkinDate,
    checkoutDate,
    nights,
    currency: vat.currency,
    vatRegistered: vat.vatRegistered,
    pricesIncludeVat: vat.pricesIncludeVat,
    vatRate: vat.vatRate,
    vatPercent: vat.vatPercent,
    subtotal: vat.subtotal,
    vatAmount: vat.vatAmount,
    totalInclVat: vat.totalInclVat,
    policies,
  };
}

export interface AdminNightlyUnitValidationResult {
  ok: boolean;
  error?: string;
  data?: {
    lodgingType: ValidAdminLodgingType;
    licenseNumber: string | null;
    licenseExpiresOn: string | null;
    classification: string | null;
    minStay: number;
  };
}

/**
 * Server-side validation for admin nightly unit setup (POST /api/calendar/setup).
 */
export function validateAdminNightlyUnitInput(input: {
  lodgingType?: unknown;
  licenseNumber?: unknown;
  licenseExpiresOn?: unknown;
  classification?: unknown;
  minStay?: unknown;
}): AdminNightlyUnitValidationResult {
  const rawType = typeof input.lodgingType === "string" ? input.lodgingType.trim() : "";
  if (!isValidAdminLodgingType(rawType)) {
    return {
      ok: false,
      error: "يرجى اختيار نوع الإيواء (إيواء خاص / مرفق ضيافة سياحية / فندق)",
    };
  }

  const minStayCheck = validateNightlyMinStayForLodgingType({
    lodgingType: rawType,
    minStay: input.minStay,
  });
  if (!minStayCheck.ok) {
    return { ok: false, error: minStayCheck.error };
  }

  const licenseNumber =
    typeof input.licenseNumber === "string" && input.licenseNumber.trim()
      ? input.licenseNumber.trim().slice(0, 64)
      : null;

  const rawExpires =
    typeof input.licenseExpiresOn === "string" ? input.licenseExpiresOn.trim() : "";
  let licenseExpiresOn: string | null = null;
  if (rawExpires) {
    if (!isValidIsoDate(rawExpires)) {
      return {
        ok: false,
        error: "تاريخ انتهاء الترخيص غير صالح (الصيغة المطلوبة YYYY-MM-DD)",
      };
    }
    licenseExpiresOn = rawExpires;
  }

  const classification =
    typeof input.classification === "string" && input.classification.trim()
      ? input.classification.trim().slice(0, 120)
      : null;

  return {
    ok: true,
    data: {
      lodgingType: rawType,
      licenseNumber,
      licenseExpiresOn,
      classification,
      minStay: minStayCheck.minStay,
    },
  };
}

export type LodgingGateReason =
  | "ok"
  | "legacy_unset_allowed"
  | "lodging_type_unset"
  | "license_number_missing"
  | "license_expired"
  | "private_hospitality_direct_booking_disabled";

export interface LodgingBookingGateResult {
  allowed: boolean;
  directBookingAllowed: boolean;
  onlinePaymentAllowed: boolean;
  lodgingType: LodgingType;
  reason: LodgingGateReason;
  status: number;
  message?: string;
}

/**
 * Server-side licensing & direct-booking gate for nightly units:
 * - Always disables direct booking AND online payment for 'private_hospitality'
 *   (via lodging_type OR legacy is_private_hospitality=true).
 * - Rollout-safe by default (enforced=false): 'unset' and missing license_number
 *   keep legacy booking behavior until NIGHTLY_LICENSE_GATE_ENFORCED=true is enabled.
 * - When enforced=true: rejects 'unset' lodging_type and empty license_number.
 * - Always rejects explicitly expired license_expires_on.
 * - Allows direct booking & payment for 'hospitality_facility' and 'hotel' when valid.
 */
export function evaluateLodgingBookingGate(params: {
  unit: Pick<
    NightlyUnitConfig,
    | "lodgingType"
    | "isPrivateHospitality"
    | "licenseNumber"
    | "licenceNumber"
    | "licenseExpiresOn"
    | "licencePeriodEnd"
  >;
  todayIso?: string;
  enforced?: boolean;
}): LodgingBookingGateResult {
  const {
    unit,
    todayIso = riyadhTodayIsoDate(),
    enforced = isNightlyLicenseGateEnforced(),
  } = params;
  const lodgingType = resolveUnitLodgingType(unit);

  // Always enforce private_hospitality direct-booking & online-payment block
  // based on lodging_type OR legacy is_private_hospitality flag.
  if (lodgingType === "private_hospitality" || unit.isPrivateHospitality === true) {
    return {
      allowed: false,
      directBookingAllowed: false,
      onlinePaymentAllowed: false,
      lodgingType: "private_hospitality",
      reason: "private_hospitality_direct_booking_disabled",
      status: 403,
      message: PRIVATE_HOSPITALITY_BOOKING_NOTE_AR,
    };
  }

  if (lodgingType === "unset") {
    if (!enforced) {
      return {
        allowed: true,
        directBookingAllowed: true,
        onlinePaymentAllowed: true,
        lodgingType,
        reason: "legacy_unset_allowed",
        status: 200,
      };
    }
    return {
      allowed: false,
      directBookingAllowed: false,
      onlinePaymentAllowed: false,
      lodgingType,
      reason: "lodging_type_unset",
      status: 403,
      message: "لا يمكن إتمام الحجز قبل تحديد نوع الإيواء وترخيص الوحدة في إعدادات المنشأة",
    };
  }

  const licenseNumber = resolveUnitLicenseNumber(unit);
  if (!licenseNumber && enforced) {
    return {
      allowed: false,
      directBookingAllowed: false,
      onlinePaymentAllowed: false,
      lodgingType,
      reason: "license_number_missing",
      status: 403,
      message: "لا يمكن إتمام الحجز لعدم توفر رقم ترخيص وزارة السياحة للوحدة",
    };
  }

  const licenseExpiresOn = resolveUnitLicenseExpiresOn(unit);
  if (licenseExpiresOn && (!isValidIsoDate(licenseExpiresOn) || licenseExpiresOn < todayIso)) {
    return {
      allowed: false,
      directBookingAllowed: false,
      onlinePaymentAllowed: false,
      lodgingType,
      reason: "license_expired",
      status: 403,
      message: "انتهت صلاحية ترخيص وزارة السياحة لهذه الوحدة ولا يمكن قبول الحجوزات حالياً",
    };
  }

  return {
    allowed: true,
    directBookingAllowed: true,
    onlinePaymentAllowed: true,
    lodgingType,
    reason: "ok",
    status: 200,
  };
}

export interface PaymentConfigNightlyEvalResult {
  enabled: boolean;
  publishableKey: string | null;
  disabledReason?: string | null;
  disabledMessage?: string | null;
}

/**
 * Evaluates online payment eligibility for /api/public/payment-config:
 * - When resourceKey is absent (e.g. store orders via order.js), preserves base behavior
 *   even if the tenant also has nightly units.
 * - Only applies the nightly licensing gate when resourceKey is given AND resolves to a nightly unit.
 * - When resourceKey is given but does not resolve to a nightly unit, keeps base behavior.
 */
export function evaluatePaymentConfigForNightlyContext(params: {
  baseEnabled: boolean;
  basePublishableKey: string | null;
  resourceKey?: string | null;
  hasNightlyUnits?: boolean;
  unitGate?: {
    found: boolean;
    onlinePaymentAllowed: boolean;
    reason?: string;
    message?: string;
  } | null;
}): PaymentConfigNightlyEvalResult {
  const { baseEnabled, basePublishableKey, resourceKey, unitGate } = params;
  const cleanResource = String(resourceKey || "").trim();

  if (cleanResource && unitGate?.found && !unitGate.onlinePaymentAllowed) {
    return {
      enabled: false,
      publishableKey: null,
      disabledReason: unitGate.reason || "online_payment_disabled",
      disabledMessage: unitGate.message || null,
    };
  }

  return { enabled: baseEnabled, publishableKey: basePublishableKey };
}

export interface PrivateHospitalityStayLimitsResult {
  allowed: boolean;
  reason:
    | "ok"
    | "invalid_dates"
    | "guest_phone_required"
    | "db_error"
    | "max_29_consecutive_nights"
    | "max_90_total_nights";
  status?: number;
  message?: string;
  requestedNights: number;
  priorNightsInWindow: number;
  totalNightsInWindow: number;
  windowStart?: string;
  windowEnd?: string;
  windowMode?: "license_year" | "rolling_365_days";
}

const STAY_COUNT_STATUSES = new Set(["booked", "confirmed", "checked_in", "checked_out"]);

/**
 * Enforces Saudi Ministry of Tourism private hospitality stay limits per unit:
 * 1) Max 29 consecutive nights per booking.
 * 2) Max 90 total nights per guest (matched by normalized phone on both sides) per unit
 *    within the license year (license_expires_on minus 1 year, else rolling 365 days).
 * 3) Requires a valid guest phone for private_hospitality stays so the 90-night check cannot be bypassed.
 *
 * Non-private units (hospitality_facility / hotel) are not subject to 29/90 limits.
 */
export function evaluatePrivateHospitalityStayLimits(params: {
  unit: Pick<
    NightlyUnitConfig,
    "lodgingType" | "isPrivateHospitality" | "licenseExpiresOn" | "licencePeriodEnd"
  >;
  checkin: string;
  checkout: string;
  guestPhone?: string | null;
  existingUnitBookings: Array<{
    id?: string;
    checkinDate: string;
    checkoutDate: string;
    status: string;
    customerPhone?: string | null;
  }>;
  excludeBookingId?: string | null;
  requireGuestPhone?: boolean;
}): PrivateHospitalityStayLimitsResult {
  const {
    unit,
    checkin,
    checkout,
    guestPhone,
    existingUnitBookings,
    excludeBookingId = null,
    requireGuestPhone = true,
  } = params;

  const requestedNights = diffNights(checkin, checkout);
  if (!isValidIsoDate(checkin) || !isValidIsoDate(checkout) || requestedNights <= 0) {
    return {
      allowed: false,
      reason: "invalid_dates",
      status: 400,
      message: "تواريخ الوصول والمغادرة غير صالحة",
      requestedNights: Math.max(0, requestedNights),
      priorNightsInWindow: 0,
      totalNightsInWindow: Math.max(0, requestedNights),
    };
  }

  if (resolveUnitLodgingType(unit) !== "private_hospitality") {
    return {
      allowed: true,
      reason: "ok",
      status: 200,
      requestedNights,
      priorNightsInWindow: 0,
      totalNightsInWindow: requestedNights,
    };
  }

  if (requestedNights > PRIVATE_HOSPITALITY_MAX_CONSECUTIVE_NIGHTS) {
    return {
      allowed: false,
      reason: "max_29_consecutive_nights",
      status: 400,
      message: "الحد الأقصى للإقامة المتصلة في وحدة الإيواء الخاص هو 29 ليلة",
      requestedNights,
      priorNightsInWindow: 0,
      totalNightsInWindow: requestedNights,
    };
  }

  const targetPhone = normalizeGuestPhone(guestPhone);
  if (!targetPhone && requireGuestPhone) {
    return {
      allowed: false,
      reason: "guest_phone_required",
      status: 400,
      message: "رقم جوال النزيل مطلوب للتحقق من حد الإقامة (90 ليلة) لوحدات الإيواء الخاص",
      requestedNights,
      priorNightsInWindow: 0,
      totalNightsInWindow: requestedNights,
    };
  }

  const window = computeLicenseYearWindow({
    licenseExpiresOn: resolveUnitLicenseExpiresOn(unit),
    checkin,
    checkout,
  });

  let priorNightsInWindow = 0;

  if (targetPhone) {
    for (const b of existingUnitBookings) {
      if (excludeBookingId && b.id === excludeBookingId) continue;
      if (!STAY_COUNT_STATUSES.has(b.status)) continue;
      if (!isValidIsoDate(b.checkinDate) || !isValidIsoDate(b.checkoutDate)) continue;
      if (normalizeGuestPhone(b.customerPhone) !== targetPhone) continue;

      const clampedStart = b.checkinDate > window.start ? b.checkinDate : window.start;
      const clampedEnd = b.checkoutDate < window.end ? b.checkoutDate : window.end;
      if (clampedEnd > clampedStart) {
        priorNightsInWindow += diffNights(clampedStart, clampedEnd);
      }
    }
  }

  const totalNightsInWindow = priorNightsInWindow + requestedNights;
  if (totalNightsInWindow > PRIVATE_HOSPITALITY_MAX_TOTAL_NIGHTS_PER_PERIOD) {
    return {
      allowed: false,
      reason: "max_90_total_nights",
      status: 400,
      message: "تجاوز النزيل الحد الأقصى المسموح به (90 ليلة) في هذه الوحدة خلال سنة الترخيص",
      requestedNights,
      priorNightsInWindow,
      totalNightsInWindow,
      windowStart: window.start,
      windowEnd: window.end,
      windowMode: window.mode,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    status: 200,
    requestedNights,
    priorNightsInWindow,
    totalNightsInWindow,
    windowStart: window.start,
    windowEnd: window.end,
    windowMode: window.mode,
  };
}
