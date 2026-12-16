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

  for (const day of stayDates) {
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

  // Private-hospitality 29/90-night guardrails (applied ONLY to flagged units)
  if (unit.isPrivateHospitality) {
    const cap = PRIVATE_HOSPITALITY_MAX_CONSECUTIVE_NIGHTS;
    effectiveMaxStay = effectiveMaxStay === null ? cap : Math.min(effectiveMaxStay, cap);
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
    unit.isPrivateHospitality &&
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
    unit.isPrivateHospitality &&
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
