import { randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import { fetchTenantRow, getServiceRoleDb, isPlatformSlug } from "@/lib/mken/tenant";
import { decryptTenantSecret, encryptTenantSecret } from "@/lib/mken/tenant-secrets";
import { sellerFromConfig } from "@/lib/mken/sale-math";
import {
  buildExistingCustomerPublicPatch,
  isDateBlockedBySpecialHours,
  isMissingCalendarSchemaError,
  normalizeCustomerEmail,
  normalizeIdempotencyKey,
} from "./engine";
import type { CalendarSpecialHours, SpecialHoursKind, TimeShift } from "./types";
import {
  buildNightlyBookingConfirmation,
  buildUnitIcalFeed,
  computeLicenseYearWindow,
  computeNightlyVatBreakdown,
  enumerateStayDates,
  evaluateLodgingBookingGate,
  evaluateNightlyAvailability,
  evaluatePrivateHospitalityStayLimits,
  hashFeedToken,
  isNightlyCheckinInPast,
  isPrivateOrBlockedIp,
  isValidIsoDate,
  isValidLodgingType,
  normalizeGuestPhone,
  normalizeReferralCode,
  parseIcalEvents,
  reconcileIcalImport,
  redactFeedUrlForLog,
  resolveHospitalitySettingsFromConfig,
  resolveUnitLicenseExpiresOn,
  resolveUnitLicenseNumber,
  resolveUnitLodgingType,
  validateExternalIcalUrl,
  validateNightlyMinStayForLodgingType,
  validateReferralCodeForTenant,
  verifyFeedTokenConstantTime,
  type BilingualNightlyConfirmation,
  type BilingualNightlyPolicies,
  type LodgingGateReason,
  type LodgingType,
  type NightlyBookingRecord,
  type NightlyInventoryDay,
  type NightlyUnitConfig,
  type PrivateHospitalityStayLimitsResult,
  type ReferralCodeRecord,
  type ResolvedHospitalitySettings,
} from "./hospitality-engine";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ICAL_BYTES = 1_048_576; // 1 MB
const ICAL_FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

// Sliding-window rate limiter for public availability queries (per IP)
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 60;
const rateBuckets = new Map<string, number[]>();

export function checkPublicRateLimit(key: string, nowMs = Date.now()): boolean {
  const cutoff = nowMs - RATE_WINDOW_MS;
  const list = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (list.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(nowMs);
  rateBuckets.set(key, list);
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.every((ts) => ts <= cutoff)) rateBuckets.delete(k);
    }
  }
  return true;
}

function requireDb() {
  const db = getServiceRoleDb();
  if (!db) return { db: null, error: "قاعدة البيانات غير مهيأة" };
  return { db, error: null as string | null };
}

/**
 * Resolves tenant strictly from bound host or route param (never body/query).
 * Fails closed with null on mismatch, platform slug, or unknown tenant.
 */
export async function resolvePublicTenantFailClosed(
  request: Request,
  routeTenant: string
): Promise<string | null> {
  const cleanRoute = canonicalTenantSlug(String(routeTenant || "").trim());
  const bound = await resolveBoundTenant(request);
  const cleanBound = bound ? canonicalTenantSlug(bound) : "";

  if (cleanBound && cleanRoute && cleanBound !== cleanRoute) {
    return null;
  }
  const tenantId = cleanBound || cleanRoute;
  if (!tenantId || isPlatformSlug(tenantId)) return null;

  const tenant = await fetchTenantRow(tenantId);
  if (!tenant) return null;
  return tenantId;
}

function mapNightlyUnit(row: Record<string, unknown>): NightlyUnitConfig {
  const isPrivateLegacy = row.is_private_hospitality === true;
  const lodgingType: LodgingType = isValidLodgingType(row.lodging_type)
    ? row.lodging_type
    : isPrivateLegacy
      ? "private_hospitality"
      : "unset";
  const licenseNumber =
    ((row.license_number as string) || (row.licence_number as string) || "").trim() || null;
  const licenseExpiresOn =
    ((row.license_expires_on as string) || (row.licence_period_end as string) || "").trim() || null;
  const classification = ((row.classification as string) || "").trim() || null;

  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    resourceId: String(row.resource_id),
    roomTypeId: (row.room_type_id as string) || null,
    publicSlug: String(row.public_slug),
    name: String(row.name),
    capacity: Number(row.capacity || 1),
    isActive: row.is_active !== false,
    isPrivateHospitality: lodgingType === "private_hospitality" || isPrivateLegacy,
    hospitalityClassification: String(row.hospitality_classification || "unverified"),
    licenceNumber: (row.licence_number as string) || licenseNumber,
    licencePeriodStart: (row.licence_period_start as string) || null,
    licencePeriodEnd: (row.licence_period_end as string) || licenseExpiresOn,
    shomoosStatus:
      (row.shomoos_status as NightlyUnitConfig["shomoosStatus"]) || "not_applicable",
    lodgingType,
    licenseNumber,
    licenseExpiresOn,
    classification,
  };
}

export async function listTenantNightlyUnits(tenantId: string): Promise<NightlyUnitConfig[]> {
  const { db } = requireDb();
  if (!db) return [];
  const { data } = await db
    .from("cal_nightly_units")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });
  return (data || []).map((row) => mapNightlyUnit(row as Record<string, unknown>));
}

export async function tenantHasNightlyUnits(tenantId: string): Promise<boolean> {
  const { db } = requireDb();
  if (!db) return false;
  const { data, error } = await db
    .from("cal_nightly_units")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .limit(1);
  if (error) return false;
  return Array.isArray(data) && data.length > 0;
}

export async function getTenantHospitalitySettings(
  tenantId: string
): Promise<ResolvedHospitalitySettings> {
  const tenantRow = await fetchTenantRow(tenantId);
  return resolveHospitalitySettingsFromConfig(tenantRow?.config_data);
}

export async function getPublicNightlyUnitGate(
  tenantId: string,
  unitKey: string
): Promise<{
  found: boolean;
  lodgingType?: LodgingType;
  directBookingAllowed: boolean;
  onlinePaymentAllowed: boolean;
  reason?: LodgingGateReason;
  message?: string;
}> {
  const unit = await findTenantUnit(tenantId, unitKey);
  if (!unit || !unit.isActive) {
    return { found: false, directBookingAllowed: false, onlinePaymentAllowed: false };
  }
  const gate = evaluateLodgingBookingGate({ unit });
  return {
    found: true,
    lodgingType: gate.lodgingType,
    directBookingAllowed: gate.directBookingAllowed,
    onlinePaymentAllowed: gate.onlinePaymentAllowed,
    reason: gate.reason,
    message: gate.message,
  };
}

async function findTenantUnit(
  tenantId: string,
  unitKey: string
): Promise<NightlyUnitConfig | null> {
  const { db } = requireDb();
  if (!db) return null;
  const cleanKey = String(unitKey || "").trim().toLowerCase();
  if (!cleanKey) return null;

  const bySlug = await db
    .from("cal_nightly_units")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("public_slug", cleanKey)
    .maybeSingle();

  if (bySlug.data) return mapNightlyUnit(bySlug.data as Record<string, unknown>);

  if (UUID_RE.test(cleanKey)) {
    const byRes = await db
      .from("cal_nightly_units")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("resource_id", cleanKey)
      .maybeSingle();
    if (byRes.data) return mapNightlyUnit(byRes.data as Record<string, unknown>);
  }

  return null;
}

// ---------------------------------------------------------------------------
// Part C — Token-Authenticated iCalendar Feed Export
// ---------------------------------------------------------------------------

export async function exportUnitIcalFeed(
  tenantId: string,
  unitKey: string,
  providedToken: string | null
): Promise<{ ok: true; ics: string } | { ok: false }> {
  if (!providedToken) return { ok: false };
  const { db } = requireDb();
  if (!db) return { ok: false };

  const unit = await findTenantUnit(tenantId, unitKey);
  if (!unit || !unit.isActive) return { ok: false };

  const { data: tokenRow } = await db
    .from("cal_ical_feed_tokens")
    .select("token_hash, is_active")
    .eq("tenant_id", tenantId)
    .eq("resource_id", unit.resourceId)
    .maybeSingle();

  if (
    !tokenRow ||
    tokenRow.is_active === false ||
    !verifyFeedTokenConstantTime(providedToken, String(tokenRow.token_hash || ""))
  ) {
    return { ok: false };
  }

  // Select ONLY non-PII date/status/source fields
  const { data: bookings } = await db
    .from("cal_nightly_bookings")
    .select("id, checkin_date, checkout_date, status, source")
    .eq("tenant_id", tenantId)
    .eq("resource_id", unit.resourceId)
    .in("status", ["booked", "confirmed", "checked_in"])
    .order("checkin_date", { ascending: true });

  const ics = buildUnitIcalFeed({
    tenantSlug: tenantId,
    unitPublicSlug: unit.publicSlug,
    bookings: (bookings || []).map((b: Record<string, unknown>) => ({
      id: String(b.id),
      checkinDate: String(b.checkin_date),
      checkoutDate: String(b.checkout_date),
      status: String(b.status),
      source: String(b.source || "direct"),
    })),
  });

  return { ok: true, ics };
}

export async function rotateUnitIcalFeedToken(
  tenantId: string,
  resourceId: string
): Promise<{ token?: string; feedPath?: string; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error: error || "DB unavailable", status: 500 };

  const unit = await findTenantUnit(tenantId, resourceId);
  if (!unit) return { error: "الوحدة غير موجودة", status: 404 };

  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashFeedToken(rawToken);
  const nowIso = new Date().toISOString();

  const { error: upsertErr } = await db.from("cal_ical_feed_tokens").upsert(
    {
      tenant_id: tenantId,
      resource_id: unit.resourceId,
      token_hash: tokenHash,
      is_active: true,
      rotated_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: "tenant_id,resource_id" }
  );

  if (upsertErr) return { error: upsertErr.message, status: 500 };

  return {
    token: rawToken,
    feedPath: `/api/public/calendar/${encodeURIComponent(tenantId)}/resources/${encodeURIComponent(unit.publicSlug)}.ics?token=${rawToken}`,
  };
}

// ---------------------------------------------------------------------------
// Part D — SSRF-Safe External iCal Fetcher & Idempotent Importer
// ---------------------------------------------------------------------------

async function assertHostResolvesPublicly(hostname: string): Promise<boolean> {
  try {
    const records = await dnsLookup(hostname, { all: true });
    if (!records.length) return false;
    return records.every((rec) => !isPrivateOrBlockedIp(rec.address));
  } catch {
    return false;
  }
}

export async function fetchExternalIcalSafely(
  rawUrl: string
): Promise<{ ok: true; text: string } | { ok: false; errorCode: string }> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = validateExternalIcalUrl(currentUrl);
    if (!validated.ok) return { ok: false, errorCode: validated.reason };

    const dnsOk = await assertHostResolvesPublicly(validated.url.hostname);
    if (!dnsOk) return { ok: false, errorCode: "blocked_dns_resolution" };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ICAL_FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(validated.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/calendar, text/plain;q=0.5",
          "User-Agent": "Makkan-iCal-Sync/1.0",
        },
      });
      clearTimeout(timer);

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location || hop === MAX_REDIRECTS) {
          return { ok: false, errorCode: "redirect_blocked" };
        }
        currentUrl = new URL(location, validated.url).toString();
        continue;
      }

      if (!res.ok) return { ok: false, errorCode: `http_${res.status}` };

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const contentLen = Number(res.headers.get("content-length") || 0);
      if (contentLen > MAX_ICAL_BYTES) {
        return { ok: false, errorCode: "payload_too_large" };
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_ICAL_BYTES) {
        return { ok: false, errorCode: "payload_too_large" };
      }

      const text = buf.toString("utf8");
      const validMime =
        contentType.includes("text/calendar") ||
        (contentType.includes("text/plain") && text.includes("BEGIN:VCALENDAR"));
      if (!validMime || !text.includes("BEGIN:VCALENDAR")) {
        return { ok: false, errorCode: "invalid_ical_content_type" };
      }

      return { ok: true, text };
    } catch {
      clearTimeout(timer);
      return { ok: false, errorCode: "fetch_timeout_or_network_error" };
    }
  }

  return { ok: false, errorCode: "too_many_redirects" };
}

export async function registerExternalIcalFeed(
  tenantId: string,
  input: { resourceId: string; feedUrl: string; externalChannel?: string; label?: string }
): Promise<{ feedId?: string; redactedUrl?: string; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error: error || "DB unavailable", status: 500 };

  const unit = await findTenantUnit(tenantId, input.resourceId);
  if (!unit) return { error: "الوحدة غير موجودة", status: 404 };

  const validated = validateExternalIcalUrl(input.feedUrl);
  if (!validated.ok) {
    return { error: `رابط iCal غير مسموح (${validated.reason})`, status: 400 };
  }

  let encryptedUrl: string;
  try {
    encryptedUrl = encryptTenantSecret(validated.url.toString());
  } catch {
    return { error: "مفتاح تشفير الروابط غير مهيّأ على الخادم", status: 500 };
  }

  const { data, error: insErr } = await db
    .from("cal_ical_import_feeds")
    .insert({
      tenant_id: tenantId,
      resource_id: unit.resourceId,
      external_channel: (input.externalChannel || "external_ical").trim().toLowerCase().slice(0, 64),
      label: input.label ? String(input.label).trim().slice(0, 120) : null,
      feed_url_encrypted: encryptedUrl,
      is_active: true,
    })
    .select("id")
    .single();

  if (insErr || !data) return { error: insErr?.message || "تعذّر حفظ الرابط", status: 500 };
  return {
    feedId: String((data as Record<string, unknown>).id),
    redactedUrl: redactFeedUrlForLog(validated.url.toString()),
  };
}

export async function syncExternalIcalFeed(
  tenantId: string,
  feedId: string
): Promise<{
  ok: boolean;
  status: "ok" | "partial_conflict" | "error";
  eventsSeen: number;
  eventsAdded: number;
  eventsRemoved: number;
  conflictsCount: number;
  syncedAt: string;
  errorCode?: string;
}> {
  const syncedAt = new Date().toISOString();
  const { db } = requireDb();
  if (!db) {
    return {
      ok: false,
      status: "error",
      eventsSeen: 0,
      eventsAdded: 0,
      eventsRemoved: 0,
      conflictsCount: 0,
      syncedAt,
      errorCode: "db_unavailable",
    };
  }

  const { data: feedRow } = await db
    .from("cal_ical_import_feeds")
    .select("*")
    .eq("id", feedId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!feedRow) {
    return {
      ok: false,
      status: "error",
      eventsSeen: 0,
      eventsAdded: 0,
      eventsRemoved: 0,
      conflictsCount: 0,
      syncedAt,
      errorCode: "feed_not_found",
    };
  }

  const resourceId = String(feedRow.resource_id);
  const externalChannel = String(feedRow.external_channel || "external_ical");

  let feedUrl: string;
  try {
    feedUrl = decryptTenantSecret(String(feedRow.feed_url_encrypted || ""));
  } catch {
    await db.from("cal_ical_sync_logs").insert({
      tenant_id: tenantId,
      resource_id: resourceId,
      feed_id: feedId,
      status: "error",
      error_code: "decrypt_failed",
      synced_at: syncedAt,
    });
    return {
      ok: false,
      status: "error",
      eventsSeen: 0,
      eventsAdded: 0,
      eventsRemoved: 0,
      conflictsCount: 0,
      syncedAt,
      errorCode: "decrypt_failed",
    };
  }

  const fetched = await fetchExternalIcalSafely(feedUrl);
  if (!fetched.ok) {
    await db.from("cal_ical_sync_logs").insert({
      tenant_id: tenantId,
      resource_id: resourceId,
      feed_id: feedId,
      status: "error",
      error_code: fetched.errorCode,
      synced_at: syncedAt,
    });
    await db
      .from("cal_ical_import_feeds")
      .update({
        last_sync_at: syncedAt,
        last_sync_status: "error",
        updated_at: syncedAt,
      })
      .eq("id", feedId)
      .eq("tenant_id", tenantId);
    return {
      ok: false,
      status: "error",
      eventsSeen: 0,
      eventsAdded: 0,
      eventsRemoved: 0,
      conflictsCount: 0,
      syncedAt,
      errorCode: fetched.errorCode,
    };
  }

  const incomingEvents = parseIcalEvents(fetched.text);

  const { data: allBookings } = await db
    .from("cal_nightly_bookings")
    .select("id, checkin_date, checkout_date, status, source, external_channel, external_uid")
    .eq("tenant_id", tenantId)
    .eq("resource_id", resourceId)
    .in("status", ["booked", "confirmed", "checked_in"]);

  const rows = (allBookings || []) as Array<Record<string, unknown>>;
  const existingExternalBlocks = rows
    .filter((r) => r.source === "external_ical" && r.external_channel === externalChannel && r.external_uid)
    .map((r) => ({
      id: String(r.id),
      externalUid: String(r.external_uid),
      checkinDate: String(r.checkin_date),
      checkoutDate: String(r.checkout_date),
    }));

  const existingDirectBookings = rows
    .filter((r) => r.source !== "external_ical")
    .map((r) => ({
      id: String(r.id),
      checkinDate: String(r.checkin_date),
      checkoutDate: String(r.checkout_date),
      status: String(r.status),
    }));

  const plan = reconcileIcalImport({
    incomingEvents,
    existingExternalBlocks,
    existingDirectBookings,
  });

  let added = 0;
  for (const ev of plan.toInsert) {
    const { error: insErr } = await db.from("cal_nightly_bookings").insert({
      tenant_id: tenantId,
      resource_id: resourceId,
      checkin_date: ev.checkinDate,
      checkout_date: ev.checkoutDate,
      guests: 1,
      status: "confirmed",
      source: "external_ical",
      external_channel: externalChannel,
      external_reservation_id: ev.uid,
      external_uid: ev.uid,
    });
    if (!insErr) {
      added++;
    } else if (insErr.code === "23P01" || String(insErr.message || "").includes("cal_nightly_bookings_no_overlap")) {
      plan.conflicts.push({
        externalUid: ev.uid,
        checkinDate: ev.checkinDate,
        checkoutDate: ev.checkoutDate,
        conflictingBookingId: "concurrent_booking",
        reason: "overlaps_direct_booking",
      });
    }
  }

  for (const upd of plan.toUpdate) {
    const { error: updErr } = await db
      .from("cal_nightly_bookings")
      .update({
        checkin_date: upd.event.checkinDate,
        checkout_date: upd.event.checkoutDate,
        updated_at: syncedAt,
      })
      .eq("id", upd.id)
      .eq("tenant_id", tenantId);
    if (updErr && (updErr.code === "23P01" || String(updErr.message || "").includes("cal_nightly_bookings_no_overlap"))) {
      plan.conflicts.push({
        externalUid: upd.event.uid,
        checkinDate: upd.event.checkinDate,
        checkoutDate: upd.event.checkoutDate,
        conflictingBookingId: "concurrent_booking",
        reason: "overlaps_direct_booking",
      });
    }
  }

  let removed = 0;
  if (plan.toRemoveIds.length > 0) {
    const { data: cancelled } = await db
      .from("cal_nightly_bookings")
      .update({ status: "cancelled", updated_at: syncedAt })
      .eq("tenant_id", tenantId)
      .eq("source", "external_ical")
      .in("id", plan.toRemoveIds)
      .select("id");
    removed = Array.isArray(cancelled) ? cancelled.length : 0;
  }

  const syncStatus: "ok" | "partial_conflict" =
    plan.conflicts.length > 0 ? "partial_conflict" : "ok";

  await db.from("cal_ical_sync_logs").insert({
    tenant_id: tenantId,
    resource_id: resourceId,
    feed_id: feedId,
    status: syncStatus,
    events_seen: incomingEvents.length,
    events_added: added,
    events_removed: removed,
    conflicts_count: plan.conflicts.length,
    conflict_details: plan.conflicts,
    synced_at: syncedAt,
  });

  await db
    .from("cal_ical_import_feeds")
    .update({
      last_sync_at: syncedAt,
      last_sync_status: syncStatus,
      last_events_seen: incomingEvents.length,
      last_events_added: added,
      last_events_removed: removed,
      last_conflicts_count: plan.conflicts.length,
      updated_at: syncedAt,
    })
    .eq("id", feedId)
    .eq("tenant_id", tenantId);

  return {
    ok: true,
    status: syncStatus,
    eventsSeen: incomingEvents.length,
    eventsAdded: added,
    eventsRemoved: removed,
    conflictsCount: plan.conflicts.length,
    syncedAt,
  };
}

export async function deactivateExternalIcalFeed(
  tenantId: string,
  feedId: string
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { ok: false, error: error || "DB unavailable", status: 500 };

  const { data, error: updErr } = await db
    .from("cal_ical_import_feeds")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", feedId)
    .eq("tenant_id", tenantId)
    .select("id")
    .maybeSingle();

  if (updErr) return { ok: false, error: updErr.message, status: 500 };
  if (!data) return { ok: false, error: "رابط التغذية غير موجود", status: 404 };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Part E — Public Read-Only Availability Query
// ---------------------------------------------------------------------------

async function resolveTenantTradeAndPolicies(tenantId: string): Promise<{
  tradeNameAr: string;
  tradeNameEn: string;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  policies: BilingualNightlyPolicies;
}> {
  const tenantRow = await fetchTenantRow(tenantId);
  const cfg = tenantRow?.config_data;
  const seller = sellerFromConfig(cfg, tenantRow?.business_name || tenantId);
  const brandBag =
    cfg && typeof cfg === "object"
      ? ((cfg as { brand?: Record<string, unknown> }).brand || {})
      : {};
  const tradeNameEn =
    (typeof brandBag.nameEn === "string" && brandBag.nameEn.trim()) ||
    (typeof brandBag.name_en === "string" && brandBag.name_en.trim()) ||
    seller.sellerName;
  const resolved = resolveHospitalitySettingsFromConfig(cfg);
  return {
    tradeNameAr: seller.sellerName,
    tradeNameEn,
    vatRegistered: resolved.vatRegistered,
    pricesIncludeVat: resolved.pricesIncludeVat,
    policies: resolved.policies,
  };
}

export async function queryPublicUnitAvailability(params: {
  tenantId: string;
  resourceKey: string;
  checkin: string;
  checkout: string;
  guests: number;
}): Promise<
  | {
      ok: true;
      resourceSlug: string;
      unitName: string;
      tradeNameAr: string;
      tradeNameEn: string;
      capacity: number;
      available: boolean;
      nights: number;
      minStay: number;
      maxStay: number | null;
      closedToArrival: boolean;
      closedToDeparture: boolean;
      stopSell: boolean;
      lastSyncAt: string | null;
      lodgingType: LodgingType;
      licenseNumber: string | null;
      classification: string | null;
      directBookingAllowed: boolean;
      onlinePaymentAllowed: boolean;
      bookingGateReason: LodgingGateReason;
      bookingGateMessage: string | null;
      nightlyRate: number | null;
      totalPrice: number | null;
      subtotal: number | null;
      vatRegistered: boolean;
      pricesIncludeVat: boolean;
      vatRate: number;
      vatPercent: number;
      vatAmount: number | null;
      totalInclVat: number | null;
      currency: string;
      policies: BilingualNightlyPolicies;
    }
  | { ok: false; status: number }
> {
  const { tenantId, resourceKey, checkin, checkout, guests } = params;
  const { db } = requireDb();
  if (!db) return { ok: false, status: 503 };

  const unit = await findTenantUnit(tenantId, resourceKey);
  if (!unit || !unit.isActive) return { ok: false, status: 404 };

  if (!isValidIsoDate(checkin) || !isValidIsoDate(checkout)) {
    return { ok: false, status: 400 };
  }

  const [invRes, bookRes, feedRes, specialRes, resRow] = await Promise.all([
    db
      .from("cal_nightly_inventory")
      .select(
        "stay_date, available_count, nightly_rate, currency, min_stay, max_stay, closed_to_arrival, closed_to_departure, stop_sell"
      )
      .eq("tenant_id", tenantId)
      .eq("resource_id", unit.resourceId)
      .gte("stay_date", checkin)
      .lte("stay_date", checkout),
    db
      .from("cal_nightly_bookings")
      .select("id, tenant_id, resource_id, checkin_date, checkout_date, status, source")
      .eq("tenant_id", tenantId)
      .eq("resource_id", unit.resourceId)
      .in("status", ["booked", "confirmed", "checked_in"])
      .lt("checkin_date", checkout)
      .gt("checkout_date", checkin),
    db
      .from("cal_ical_import_feeds")
      .select("last_sync_at")
      .eq("tenant_id", tenantId)
      .eq("resource_id", unit.resourceId)
      .eq("is_active", true)
      .order("last_sync_at", { ascending: false })
      .limit(1),
    db
      .from("cal_special_hours")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("is_closed", true)
      .lte("date_from", checkout)
      .gte("date_to", checkin),
    db
      .from("cal_resources")
      .select("branch_id")
      .eq("tenant_id", tenantId)
      .eq("id", unit.resourceId)
      .maybeSingle(),
  ]);

  const inventoryDays: NightlyInventoryDay[] = (invRes.data || []).map(
    (r: Record<string, unknown>) => ({
      stayDate: String(r.stay_date),
      availableCount: Number(r.available_count ?? 1),
      nightlyRate: r.nightly_rate !== null && r.nightly_rate !== undefined ? Number(r.nightly_rate) : null,
      currency: String(r.currency || "SAR"),
      minStay: Number(r.min_stay ?? 1),
      maxStay: r.max_stay !== null && r.max_stay !== undefined ? Number(r.max_stay) : null,
      closedToArrival: Boolean(r.closed_to_arrival),
      closedToDeparture: Boolean(r.closed_to_departure),
      stopSell: Boolean(r.stop_sell),
    })
  );

  const activeBookings: NightlyBookingRecord[] = (bookRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      resourceId: String(r.resource_id),
      checkinDate: String(r.checkin_date),
      checkoutDate: String(r.checkout_date),
      status: r.status as NightlyBookingRecord["status"],
      source: r.source as NightlyBookingRecord["source"],
    })
  );

  const lastSyncAt =
    (feedRes.data?.[0] as { last_sync_at?: string | null } | undefined)?.last_sync_at || null;

  const specialHours: CalendarSpecialHours[] = ((specialRes.data || []) as Array<Record<string, unknown>>).map(
    (r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      branchId: (r.branch_id as string) || null,
      staffId: (r.staff_id as string) || null,
      resourceId: (r.resource_id as string) || null,
      dateFrom: String(r.date_from || ""),
      dateTo: String(r.date_to || ""),
      isClosed: Boolean(r.is_closed),
      shifts: Array.isArray(r.shifts) ? (r.shifts as TimeShift[]) : [],
      label: (r.label as string) || null,
      kind: (r.kind as SpecialHoursKind) || "closed",
    })
  );
  const unitBranchId = ((resRow.data as { branch_id?: string | null } | null)?.branch_id) || null;
  const candidateStayDates = enumerateStayDates(checkin, checkout);
  const closedDates = candidateStayDates.filter((d) =>
    isDateBlockedBySpecialHours(d, specialHours, {
      branchId: unitBranchId,
      resourceId: unit.resourceId,
    })
  );

  const evalRes = evaluateNightlyAvailability({
    unit,
    checkin,
    checkout,
    guests,
    inventoryDays,
    activeBookings,
    lastSyncAt,
    closedDates,
  });

  if (evalRes.reason === "invalid_dates" || evalRes.reason === "range_exceeds_max") {
    return { ok: false, status: 400 };
  }

  const gate = evaluateLodgingBookingGate({ unit });
  const stayDates = enumerateStayDates(checkin, checkout);
  const invByDate = new Map(inventoryDays.map((d) => [d.stayDate, d]));
  let currency = "SAR";
  let rateSum = 0;
  let ratedDays = 0;
  let firstRate: number | null = null;
  for (const day of stayDates) {
    const inv = invByDate.get(day);
    if (inv?.currency) currency = inv.currency;
    if (inv && inv.nightlyRate !== null && inv.nightlyRate !== undefined) {
      if (firstRate === null) firstRate = inv.nightlyRate;
      rateSum += inv.nightlyRate;
      ratedDays++;
    }
  }
  const totalPrice =
    stayDates.length > 0 && ratedDays === stayDates.length
      ? Math.round(rateSum * 100) / 100
      : null;
  const nightlyRate =
    totalPrice !== null && stayDates.length > 0
      ? Math.round((totalPrice / stayDates.length) * 100) / 100
      : firstRate;
  const { tradeNameAr, tradeNameEn, vatRegistered, pricesIncludeVat, policies } =
    await resolveTenantTradeAndPolicies(tenantId);
  const vat = computeNightlyVatBreakdown(totalPrice, {
    currency,
    vatRegistered,
    pricesIncludeVat,
  });

  return {
    ok: true,
    resourceSlug: unit.publicSlug,
    unitName: unit.name,
    tradeNameAr,
    tradeNameEn,
    capacity: unit.capacity,
    available: evalRes.available,
    nights: evalRes.nights,
    minStay: evalRes.minStay,
    maxStay: evalRes.maxStay,
    closedToArrival: evalRes.closedToArrival,
    closedToDeparture: evalRes.closedToDeparture,
    stopSell: evalRes.stopSell,
    lastSyncAt: evalRes.lastSyncAt,
    lodgingType: gate.lodgingType,
    licenseNumber: resolveUnitLicenseNumber(unit),
    classification: unit.classification || null,
    directBookingAllowed: gate.directBookingAllowed,
    onlinePaymentAllowed: gate.onlinePaymentAllowed,
    bookingGateReason: gate.reason,
    bookingGateMessage: gate.allowed ? null : gate.message || null,
    nightlyRate,
    totalPrice,
    subtotal: vat.subtotal,
    vatRegistered: vat.vatRegistered,
    pricesIncludeVat: vat.pricesIncludeVat,
    vatRate: vat.vatRate,
    vatPercent: vat.vatPercent,
    vatAmount: vat.vatAmount,
    totalInclVat: vat.totalInclVat,
    currency: vat.currency,
    policies,
  };
}

// ---------------------------------------------------------------------------
// Part F — Commission-Free Referral Attribution & Direct Nightly Booking
// ---------------------------------------------------------------------------

export async function resolveTenantReferralCode(
  tenantId: string,
  rawCode: string | null | undefined,
  resourceId?: string | null
): Promise<{
  valid: boolean;
  code?: string;
  discountType: "none" | "percent" | "fixed";
  discountValue: number;
  commissionPercent: number;
  reason?: string;
}> {
  const code = normalizeReferralCode(rawCode);
  if (!code) {
    return { valid: false, discountType: "none", discountValue: 0, commissionPercent: 0, reason: "empty" };
  }
  const { db } = requireDb();
  if (!db) {
    return { valid: false, discountType: "none", discountValue: 0, commissionPercent: 0, reason: "db_unavailable" };
  }

  const { data } = await db
    .from("cal_referral_codes")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("code", code)
    .maybeSingle();

  const record: ReferralCodeRecord | null = data
    ? {
        id: String(data.id),
        tenantId: String(data.tenant_id),
        resourceId: (data.resource_id as string) || null,
        code: String(data.code),
        label: (data.label as string) || null,
        discountType: (data.discount_type as ReferralCodeRecord["discountType"]) || "none",
        discountValue: Number(data.discount_value || 0),
        commissionPercent: Number(data.commission_percent || 0),
        isActive: data.is_active !== false,
        expiresAt: (data.expires_at as string) || null,
        revokedAt: (data.revoked_at as string) || null,
      }
    : null;

  return validateReferralCodeForTenant({ record, tenantId, resourceId });
}

/**
 * Server-side enforcement of Saudi Ministry of Tourism private hospitality 29/90-night limits
 * per unit, matching guests by normalized phone on both sides within the license year
 * (license_expires_on minus 1 year, else rolling 365 days).
 * - Requires a valid guest phone for private_hospitality stays (400 if missing).
 * - Fails closed (503) on database unavailability or query errors.
 */
export async function enforcePrivateHospitalityStayLimitsServer(params: {
  tenantId: string;
  unit: NightlyUnitConfig;
  checkin: string;
  checkout: string;
  guestPhone?: string | null;
  excludeBookingId?: string | null;
}): Promise<PrivateHospitalityStayLimitsResult> {
  const { tenantId, unit, checkin, checkout, guestPhone, excludeBookingId } = params;
  if (resolveUnitLodgingType(unit) !== "private_hospitality") {
    return evaluatePrivateHospitalityStayLimits({
      unit,
      checkin,
      checkout,
      guestPhone,
      existingUnitBookings: [],
      excludeBookingId,
    });
  }

  // Validate dates, 29-night consecutive limit, and required guest phone before querying DB
  const preCheck = evaluatePrivateHospitalityStayLimits({
    unit,
    checkin,
    checkout,
    guestPhone,
    existingUnitBookings: [],
    excludeBookingId,
    requireGuestPhone: true,
  });
  if (!preCheck.allowed) return preCheck;

  const normalizedPhone = normalizeGuestPhone(guestPhone);

  const { db } = requireDb();
  if (!db) {
    return {
      allowed: false,
      reason: "db_error",
      status: 503,
      message: "تعذّر التحقق من سجل إقامات النزيل حالياً، يرجى المحاولة لاحقاً",
      requestedNights: preCheck.requestedNights,
      priorNightsInWindow: 0,
      totalNightsInWindow: preCheck.requestedNights,
    };
  }

  const window = computeLicenseYearWindow({
    licenseExpiresOn: resolveUnitLicenseExpiresOn(unit),
    checkin,
    checkout,
  });

  const { data: unitBookings, error: bookingsErr } = await db
    .from("cal_nightly_bookings")
    .select("id, customer_id, checkin_date, checkout_date, status")
    .eq("tenant_id", tenantId)
    .eq("resource_id", unit.resourceId)
    .in("status", ["booked", "confirmed", "checked_in", "checked_out"])
    .lt("checkin_date", window.end)
    .gt("checkout_date", window.start);

  if (bookingsErr) {
    return {
      allowed: false,
      reason: "db_error",
      status: 503,
      message: "تعذّر التحقق من سجل إقامات النزيل حالياً، يرجى المحاولة لاحقاً",
      requestedNights: preCheck.requestedNights,
      priorNightsInWindow: 0,
      totalNightsInWindow: preCheck.requestedNights,
    };
  }

  const rows = (unitBookings || []) as Array<Record<string, unknown>>;
  const customerIds = Array.from(
    new Set(rows.map((r) => (r.customer_id ? String(r.customer_id) : "")).filter(Boolean))
  );

  const phoneByCustomerId = new Map<string, string | null>();
  if (customerIds.length > 0) {
    const { data: custRows, error: custErr } = await db
      .from("cal_customers")
      .select("id, phone")
      .eq("tenant_id", tenantId)
      .in("id", customerIds);
    if (custErr) {
      return {
        allowed: false,
        reason: "db_error",
        status: 503,
        message: "تعذّر التحقق من سجل إقامات النزيل حالياً، يرجى المحاولة لاحقاً",
        requestedNights: preCheck.requestedNights,
        priorNightsInWindow: 0,
        totalNightsInWindow: preCheck.requestedNights,
      };
    }
    for (const c of (custRows || []) as Array<Record<string, unknown>>) {
      phoneByCustomerId.set(String(c.id), (c.phone as string) || null);
    }
  }

  return evaluatePrivateHospitalityStayLimits({
    unit,
    checkin,
    checkout,
    guestPhone: normalizedPhone,
    excludeBookingId,
    requireGuestPhone: true,
    existingUnitBookings: rows.map((r) => ({
      id: String(r.id),
      checkinDate: String(r.checkin_date),
      checkoutDate: String(r.checkout_date),
      status: String(r.status),
      customerPhone: r.customer_id
        ? normalizeGuestPhone(phoneByCustomerId.get(String(r.customer_id)) || null)
        : null,
    })),
  });
}

export async function createDirectNightlyBooking(params: {
  tenantId: string;
  resourceKey: string;
  checkin: string;
  checkout: string;
  guests: number;
  customerEmail: string;
  customerName: string;
  customerPhone?: string | null;
  referralCode?: string | null;
  marketingOptIn?: boolean;
  notes?: string | null;
  requestedMinStay?: unknown;
  idempotencyKey?: string | null;
}): Promise<{
  ok: boolean;
  bookingId?: string;
  source?: "direct" | "referral";
  referralCode?: string | null;
  confirmation?: BilingualNightlyConfirmation;
  idempotentReplay?: boolean;
  error?: string;
  status?: number;
}> {
  const { db, error } = requireDb();
  if (!db) return { ok: false, error: error || "DB unavailable", status: 503 };

  const idempotencyKey = normalizeIdempotencyKey(params.idempotencyKey);
  if (idempotencyKey) {
    const existingRes = await db
      .from("cal_nightly_bookings")
      .select("id, resource_id, checkin_date, checkout_date, source, referral_code")
      .eq("tenant_id", params.tenantId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (!existingRes.error && existingRes.data) {
      const ex = existingRes.data as Record<string, unknown>;
      return {
        ok: true,
        bookingId: String(ex.id),
        source: ex.source === "referral" ? "referral" : "direct",
        referralCode: (ex.referral_code as string) || null,
        idempotentReplay: true,
      };
    }
  }

  const unit = await findTenantUnit(params.tenantId, params.resourceKey);
  if (!unit || !unit.isActive) return { ok: false, error: "الوحدة غير موجودة", status: 404 };

  // Server-side Saudi Ministry of Tourism licensing & direct-booking gate
  const gate = evaluateLodgingBookingGate({ unit });
  if (!gate.allowed) {
    return {
      ok: false,
      error: gate.message || "لا يمكن إتمام الحجز لهذه الوحدة حالياً",
      status: gate.status,
    };
  }

  // Server-side rule: hospitality_facility & hotel may NOT impose min_stay > 1
  if (params.requestedMinStay !== undefined && params.requestedMinStay !== null && params.requestedMinStay !== "") {
    const minStayCheck = validateNightlyMinStayForLodgingType({
      lodgingType: gate.lodgingType,
      minStay: params.requestedMinStay,
    });
    if (!minStayCheck.ok) {
      return { ok: false, error: minStayCheck.error, status: 400 };
    }
  }

  const email = normalizeCustomerEmail(params.customerEmail);
  if (!email) return { ok: false, error: "البريد الإلكتروني غير صالح", status: 400 };

  // Reject nightly bookings whose check-in is before today in Asia/Riyadh
  if (isNightlyCheckinInPast(params.checkin)) {
    return { ok: false, error: "تاريخ الوصول لا يمكن أن يكون في الماضي", status: 400 };
  }

  // Enforce private hospitality 29 consecutive / 90 license-year nights per unit by normalized phone
  const stayLimits = await enforcePrivateHospitalityStayLimitsServer({
    tenantId: params.tenantId,
    unit,
    checkin: params.checkin,
    checkout: params.checkout,
    guestPhone: params.customerPhone,
  });
  if (!stayLimits.allowed) {
    return {
      ok: false,
      error: stayLimits.message || "تجاوزت مدة الإقامة الحد النظامي المسموح به",
      status: stayLimits.status || 400,
    };
  }

  const avail = await queryPublicUnitAvailability({
    tenantId: params.tenantId,
    resourceKey: unit.publicSlug,
    checkin: params.checkin,
    checkout: params.checkout,
    guests: params.guests,
  });
  if (!avail.ok) return { ok: false, error: "تواريخ غير صالحة", status: avail.status };
  if (!avail.available) {
    return { ok: false, error: "الوحدة غير متاحة في التواريخ المختارة", status: 409 };
  }

  // Validate referral code strictly within this tenant (never accepts another merchant's code)
  let attributedCode: string | null = null;
  let source: "direct" | "referral" = "direct";
  if (params.referralCode) {
    const ref = await resolveTenantReferralCode(params.tenantId, params.referralCode, unit.resourceId);
    if (ref.valid && ref.code) {
      attributedCode = ref.code;
      source = "referral";
    }
  }

  // Lookup customer scoped to (tenant_id, email) — never overwrite existing name/phone or re-enable opt-in
  const marketingOptIn = params.marketingOptIn === true;
  const nowIso = new Date().toISOString();
  const incomingName = String(params.customerName || "").trim().slice(0, 120) || "ضيف";
  const incomingPhone = params.customerPhone
    ? String(params.customerPhone).trim().slice(0, 32)
    : null;

  const { data: existingCust } = await db
    .from("cal_customers")
    .select("*")
    .eq("tenant_id", params.tenantId)
    .eq("email", email)
    .maybeSingle();

  let customerId: string | null = null;
  if (existingCust) {
    const ex = existingCust as Record<string, unknown>;
    customerId = String(ex.id);
    const patch = buildExistingCustomerPublicPatch(
      {
        name: ex.name as string | null,
        phone: ex.phone as string | null,
        total_bookings: Number(ex.total_bookings || 0),
        whatsapp_opt_in: Boolean(ex.whatsapp_opt_in),
        marketing_opt_in: Boolean(ex.marketing_opt_in),
        opted_out_at: (ex.opted_out_at as string | null) ?? null,
        pdpl_consent_at: (ex.pdpl_consent_at as string | null) ?? null,
      },
      { name: incomingName, phone: incomingPhone },
      nowIso
    );
    await db
      .from("cal_customers")
      .update(patch)
      .eq("id", customerId)
      .eq("tenant_id", params.tenantId);
  } else {
    const { data: createdCust } = await db
      .from("cal_customers")
      .insert({
        tenant_id: params.tenantId,
        email,
        name: incomingName,
        phone: incomingPhone,
        total_bookings: 1,
        whatsapp_opt_in: false,
        marketing_opt_in: marketingOptIn,
        pdpl_consent_at: marketingOptIn ? nowIso : null,
      })
      .select("id")
      .single();
    customerId = createdCust ? String((createdCust as Record<string, unknown>).id) : null;
  }

  const baseBookingPayload: Record<string, unknown> = {
    tenant_id: params.tenantId,
    resource_id: unit.resourceId,
    customer_id: customerId,
    customer_email: email,
    checkin_date: params.checkin,
    checkout_date: params.checkout,
    guests: params.guests,
    status: "booked",
    source,
    referral_code: attributedCode,
    notes: params.notes ? String(params.notes).trim().slice(0, 500) : null,
    marketing_opt_in: marketingOptIn,
    pdpl_consent_at: marketingOptIn ? nowIso : null,
  };
  if (idempotencyKey) {
    baseBookingPayload.idempotency_key = idempotencyKey;
  }

  let { data: bookingRow, error: insErr } = await db
    .from("cal_nightly_bookings")
    .insert(baseBookingPayload)
    .select("id")
    .single();

  if (insErr && idempotencyKey && isMissingCalendarSchemaError(insErr)) {
    delete baseBookingPayload.idempotency_key;
    const retry = await db
      .from("cal_nightly_bookings")
      .insert(baseBookingPayload)
      .select("id")
      .single();
    bookingRow = retry.data;
    insErr = retry.error;
  }

  if (insErr && idempotencyKey && insErr.code === "23505") {
    const replay = await db
      .from("cal_nightly_bookings")
      .select("id, source, referral_code")
      .eq("tenant_id", params.tenantId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (replay.data) {
      const ex = replay.data as Record<string, unknown>;
      return {
        ok: true,
        bookingId: String(ex.id),
        source: ex.source === "referral" ? "referral" : "direct",
        referralCode: (ex.referral_code as string) || null,
        idempotentReplay: true,
      };
    }
  }

  if (insErr || !bookingRow) {
    const msg = insErr?.message || "";
    if (insErr?.code === "23P01") {
      return { ok: false, error: "تعارض في التواريخ مع حجز قائم", status: 409 };
    }
    if (msg.includes("PRIVATE_HOSPITALITY_MAX_29")) {
      return { ok: false, error: "الحد الأقصى للإقامة المتصلة في وحدة الضيافة الخاصة هو 29 ليلة", status: 400 };
    }
    if (msg.includes("PRIVATE_HOSPITALITY_MAX_90")) {
      return { ok: false, error: "تجاوز النزيل الحد الأقصى (90 ليلة) في هذه الوحدة خلال فترة الترخيص", status: 400 };
    }
    return { ok: false, error: "تعذّر إنشاء الحجز المباشر", status: 500 };
  }

  const bookingId = String((bookingRow as Record<string, unknown>).id);
  const confirmation = buildNightlyBookingConfirmation({
    bookingId,
    source,
    referralCode: attributedCode,
    tradeNameAr: avail.tradeNameAr,
    tradeNameEn: avail.tradeNameEn,
    unit,
    checkinDate: params.checkin,
    checkoutDate: params.checkout,
    subtotal: avail.totalPrice,
    currency: avail.currency,
    vatRegistered: avail.vatRegistered,
    pricesIncludeVat: avail.pricesIncludeVat,
    policies: avail.policies,
  });

  return {
    ok: true,
    bookingId,
    source,
    referralCode: attributedCode,
    confirmation,
  };
}

export async function getMerchantReferralAndSyncSummary(
  tenantId: string,
  periodDays = 30
): Promise<{
  source: "cal_nightly_bookings";
  periodDays: number;
  periodStart: string;
  periodEnd: string;
  lastSyncAt: string | null;
  countsBySource: Record<string, number>;
  referralBreakdown: Array<{ code: string; bookingsCount: number }>;
  error?: string;
}> {
  const days = Math.max(1, Math.min(365, Math.floor(periodDays)));
  const periodEnd = new Date().toISOString();
  const periodStart = new Date(Date.now() - days * 86_400_000).toISOString();
  const empty = {
    source: "cal_nightly_bookings" as const,
    periodDays: days,
    periodStart,
    periodEnd,
    lastSyncAt: null as string | null,
    countsBySource: { direct: 0, merchant: 0, referral: 0, external_ical: 0, external_ota: 0 },
    referralBreakdown: [] as Array<{ code: string; bookingsCount: number }>,
  };

  const { db, error } = requireDb();
  if (!db) return { ...empty, error: error || "DB unavailable" };

  const [bookRes, syncRes] = await Promise.all([
    db
      .from("cal_nightly_bookings")
      .select("source, referral_code, status")
      .eq("tenant_id", tenantId)
      .gte("created_at", periodStart)
      .neq("status", "cancelled"),
    db
      .from("cal_ical_sync_logs")
      .select("synced_at")
      .eq("tenant_id", tenantId)
      .order("synced_at", { ascending: false })
      .limit(1),
  ]);

  if (bookRes.error) return { ...empty, error: bookRes.error.message };

  const countsBySource: Record<string, number> = {
    direct: 0,
    merchant: 0,
    referral: 0,
    external_ical: 0,
    external_ota: 0,
  };
  const refCounts = new Map<string, number>();

  for (const row of (bookRes.data || []) as Array<{
    source: string;
    referral_code?: string | null;
  }>) {
    const s = row.source || "direct";
    countsBySource[s] = (countsBySource[s] || 0) + 1;
    if (s === "referral" && row.referral_code) {
      refCounts.set(row.referral_code, (refCounts.get(row.referral_code) || 0) + 1);
    }
  }

  return {
    source: "cal_nightly_bookings",
    periodDays: days,
    periodStart,
    periodEnd,
    lastSyncAt:
      (syncRes.data?.[0] as { synced_at?: string | null } | undefined)?.synced_at || null,
    countsBySource,
    referralBreakdown: Array.from(refCounts.entries())
      .map(([code, bookingsCount]) => ({ code, bookingsCount }))
      .sort((a, b) => b.bookingsCount - a.bookingsCount),
  };
}
