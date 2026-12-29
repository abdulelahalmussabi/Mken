import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Mken Google Calendar read-only sync — PURE logic (no DB, no network).
 *
 * Event normalization (timed / all-day / recurring instances / cancellations),
 * busy-vs-free classification, overlap detection against Mken appointments,
 * sync throttling, push-channel token hashing/verification, signed OAuth state
 * and graceful missing-table detection. Everything here is deterministic and
 * unit-tested in tests/google-calendar-sync.test.cjs.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Narrowest read-only scopes: owned-calendar events + calendar list (no write access). */
export const GCAL_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.owned.readonly",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
] as const;

export const GCAL_OAUTH_CALLBACK_PATH = "/api/google-calendar/callback";
export const GCAL_OAUTH_COMPLETE_PATH = "/api/calendar/google/complete";
export const GCAL_OAUTH_NONCE_COOKIE = "mken_gcal_oauth_nonce";
export const GCAL_OAUTH_NONCE_COOKIE_PATH = "/api/calendar/google";
export const GCAL_WEBHOOK_PATH = "/api/webhooks/google-calendar";
export const GCAL_STATE_PURPOSE = "gcal2";
export const GCAL_OWNER_STAFF_KEY = "owner";
export const GCAL_STATE_TTL_MS = 20 * 60 * 1000;
export const GCAL_STATE_TTL_SECONDS = Math.floor(GCAL_STATE_TTL_MS / 1000);

/** Initial windowed sync: 30 days back, 180 days ahead. */
export const GCAL_INITIAL_PAST_DAYS = 30;
export const GCAL_INITIAL_FUTURE_DAYS = 180;
/** Hard storage bounds for incremental results (recurring expansions can reach far ahead). */
export const GCAL_STORAGE_PAST_DAYS = 60;
export const GCAL_STORAGE_FUTURE_DAYS = 366;

/** Background auto-sync when /admin/calendar loads: skip if synced within the last 5 minutes. */
export const GCAL_AUTO_SYNC_THROTTLE_MS = 5 * 60 * 1000;
/** Cron renews push channels expiring within the next 36 hours. */
export const GCAL_WATCH_RENEW_WINDOW_MS = 36 * 60 * 60 * 1000;
/** Requested push channel TTL (Google caps it; 7 days). */
export const GCAL_WATCH_TTL_SECONDS = 7 * 24 * 60 * 60;

/** All-day events are anchored to Asia/Riyadh day boundaries. */
export const RIYADH_UTC_OFFSET = "+03:00";

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type GcalConnectionStatus = "active" | "reconnect_required" | "error" | "disconnected";
export type GcalEventStatus = "confirmed" | "tentative" | "cancelled";
export type GcalTransparency = "opaque" | "transparent";

/** Subset of a Google Calendar API `Event` resource that Mken reads. */
export interface GoogleApiEvent {
  id?: string;
  status?: string;
  summary?: string;
  transparency?: string;
  visibility?: string;
  recurringEventId?: string;
  etag?: string;
  updated?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
}

/** Normalized columns for a cal_google_events row (context columns are added by the caller). */
export interface NormalizedGcalEvent {
  google_event_id: string;
  recurring_event_id: string | null;
  summary: string | null;
  status: GcalEventStatus;
  transparency: GcalTransparency;
  visibility: string | null;
  is_all_day: boolean;
  start_at: string;
  end_at: string;
  etag: string | null;
  google_updated_at: string | null;
  raw_html_link: string | null;
}

export type NormalizeResult =
  | { kind: "upsert"; row: NormalizedGcalEvent }
  | { kind: "cancelled"; googleEventId: string; recurringEventId: string | null }
  | { kind: "skip"; reason: string };

/** Sanitized external event exposed to the admin UI (no tokens, no raw payloads). */
export interface GcalEventView {
  id: string;
  calendarId: string;
  connectionId: string;
  staffId: string | null;
  staffName: string | null;
  calendarSummary: string | null;
  summary: string | null;
  status: GcalEventStatus;
  transparency: GcalTransparency;
  isBusy: boolean;
  isAllDay: boolean;
  startAt: string;
  endAt: string;
  htmlLink: string | null;
  blocksAvailability: boolean;
}

export interface GcalConnectionView {
  id: string;
  staffId: string | null;
  staffName: string | null;
  googleEmail: string | null;
  status: GcalConnectionStatus;
  lastError: string | null;
  lastSyncAt: string | null;
  grantedScopes: string | null;
  createdAt: string | null;
}

export interface GcalCalendarView {
  id: string;
  connectionId: string;
  staffId: string | null;
  googleCalendarId: string;
  summary: string | null;
  timeZone: string | null;
  isPrimary: boolean;
  isSelected: boolean;
  blockPublicAvailability: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastError: string | null;
  pushEnabled: boolean;
  watchExpiration: string | null;
}

export interface GcalOverlapResult {
  appointmentIds: string[];
  eventIds: string[];
  pairs: Array<{ appointmentId: string; eventId: string }>;
}

export interface ExternalBusyBlock {
  staffId: string | null;
  startAt: string;
  endAt: string;
}

// ---------------------------------------------------------------------------
// OAuth URL + redirect URI + signed state
// ---------------------------------------------------------------------------

/**
 * Callback URI: GOOGLE_CALENDAR_REDIRECT_URI when set, otherwise
 * NEXT_PUBLIC_SITE_URL (or https://www.mken.live) + /api/google-calendar/callback.
 * Apex mken.live is normalized to www.mken.live (the registered redirect origin).
 */
export function buildGcalRedirectUri(env: {
  GOOGLE_CALENDAR_REDIRECT_URI?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}): string {
  const explicit = String(env.GOOGLE_CALENDAR_REDIRECT_URI || "").trim();
  const raw = explicit
    ? explicit
    : `${String(env.NEXT_PUBLIC_SITE_URL || "https://www.mken.live").trim().replace(/\/+$/, "")}${GCAL_OAUTH_CALLBACK_PATH}`;
  return raw.replace("://mken.live/", "://www.mken.live/");
}

export function buildGcalAuthUrl(params: { clientId: string; redirectUri: string; state: string }): string {
  const query = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: GCAL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state: params.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`;
}

function signStatePayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex").slice(0, 32);
}

export function constantTimeEqualStrings(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function generateGcalFlowId(): string {
  return randomBytes(24).toString("base64url");
}

export function generateGcalOAuthNonce(): string {
  return randomBytes(32).toString("base64url");
}

export function hashGcalOAuthNonce(nonce: string): string {
  return createHash("sha256").update(String(nonce || ""), "utf8").digest("hex");
}

export function verifyGcalOAuthNonceHash(
  providedNonce: string | null | undefined,
  storedHash: string | null | undefined
): boolean {
  const nonce = String(providedNonce || "");
  const hash = String(storedHash || "").toLowerCase();
  if (!nonce || !/^[0-9a-f]{64}$/.test(hash)) return false;
  const a = Buffer.from(hashGcalOAuthNonce(nonce), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Derives a stable, collision-resistant principal identifier from an authenticated
 * AdminSession so OAuth completion is bound to the exact initiating user and role.
 */
export function deriveGcalInitiatorIdentity(
  session:
    | {
        email?: string | null;
        role?: string | null;
        clientSlug?: string | null;
        access?: string | null;
      }
    | null
    | undefined
): string | null {
  if (!session) return null;
  const role = String(session.role || "").trim().toLowerCase();
  const email = String(session.email || "").trim().toLowerCase();
  if (!role || !email) return null;
  const clientSlug = String(session.clientSlug || "").trim().toLowerCase();
  const access = String(session.access || "").trim().toLowerCase();
  return `v1:${role}:${encodeURIComponent(email)}:${encodeURIComponent(clientSlug)}:${encodeURIComponent(access)}`;
}

export function isLocalhostReturnHost(host: string): boolean {
  const clean = String(host || "").trim().toLowerCase().replace(/:\d+$/, "");
  return clean === "localhost" || clean === "127.0.0.1" || clean.endsWith(".localhost");
}

/** Builds a safe origin for a pre-validated returnHost (`http://` only for localhost). */
export function gcalReturnOrigin(validatedReturnHost: string): string {
  const host = String(validatedReturnHost || "").trim().toLowerCase() || "www.mken.live";
  const proto = isLocalhostReturnHost(host) ? "http" : "https";
  return `${proto}://${host}`;
}

/** Cookie `Secure` attribute: always true on non-localhost hosts or HTTPS requests. */
export function gcalNonceCookieSecure(
  request: { url?: string; headers: { get(name: string): string | null } },
  validatedReturnHost?: string
): boolean {
  const host =
    String(validatedReturnHost || "").trim().toLowerCase() ||
    String(request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
      .split(",")[0]
      ?.trim()
      .split(":")[0]
      .toLowerCase() ||
    "";
  if (!isLocalhostReturnHost(host)) return true;
  const forwardedProto = String(request.headers.get("x-forwarded-proto") || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") return true;
  return String(request.url || "").toLowerCase().startsWith("https://");
}

const STATE_SAFE_RE = /^[A-Za-z0-9._:-]{1,253}$/;

/**
 * Signed state (defense-in-depth):
 * base64url("gcal2|flowId|tenantSlug|returnHost|exp|hmac").
 * Authoritative state (staffId, initiatorIdentity, nonceHash, single-use) lives
 * server-side in `cal_google_oauth_states`.
 */
export function encodeGcalState(input: {
  flowId: string;
  tenantSlug: string;
  returnHost: string;
  secret: string;
  now?: number;
  expiresAtMs?: number;
}): string {
  if (!input.secret) throw new Error("OAuth state secret is required");
  const flowId = String(input.flowId || "").trim();
  const slug = String(input.tenantSlug || "").trim().toLowerCase();
  const host = String(input.returnHost || "").trim().toLowerCase();
  if (!STATE_SAFE_RE.test(flowId) || !STATE_SAFE_RE.test(slug) || !STATE_SAFE_RE.test(host)) {
    throw new Error("Invalid OAuth state input");
  }
  const expNum =
    typeof input.expiresAtMs === "number" && Number.isFinite(input.expiresAtMs)
      ? Math.floor(input.expiresAtMs)
      : (input.now ?? Date.now()) + GCAL_STATE_TTL_MS;
  const exp = String(expNum);
  const payload = `${GCAL_STATE_PURPOSE}|${flowId}|${slug}|${host}|${exp}`;
  return Buffer.from(`${payload}|${signStatePayload(payload, input.secret)}`).toString("base64url");
}

export function parseGcalState(
  state: string,
  secret: string,
  now: number = Date.now()
): {
  flowId?: string;
  tenantSlug?: string;
  returnHost?: string;
  expiresAtMs?: number;
  error?: "missing" | "invalid" | "expired";
} {
  const raw = String(state || "").trim();
  if (!raw) return { error: "missing" };
  if (!secret) return { error: "invalid" };
  let decoded = "";
  try {
    decoded = Buffer.from(raw, "base64url").toString("utf8");
  } catch {
    return { error: "invalid" };
  }
  const parts = decoded.split("|");
  if (parts.length !== 6) return { error: "invalid" };
  const [purpose, flowId, slug, host, exp, sig] = parts;
  if (purpose !== GCAL_STATE_PURPOSE || !flowId || !slug || !host || !exp || !sig) {
    return { error: "invalid" };
  }
  if (!STATE_SAFE_RE.test(flowId) || !STATE_SAFE_RE.test(slug) || !STATE_SAFE_RE.test(host)) {
    return { error: "invalid" };
  }
  const expected = signStatePayload(`${purpose}|${flowId}|${slug}|${host}|${exp}`, secret);
  if (!constantTimeEqualStrings(expected, sig)) return { error: "invalid" };
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < now) return { error: "expired" };
  return {
    flowId,
    tenantSlug: slug.toLowerCase(),
    returnHost: host.toLowerCase(),
    expiresAtMs: expNum,
  };
}

// ---------------------------------------------------------------------------
// Event normalization
// ---------------------------------------------------------------------------

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Converts an all-day `YYYY-MM-DD` to the Asia/Riyadh midnight instant (ISO UTC). */
export function riyadhDayStartIso(date: string): string | null {
  const m = String(date || "").trim().match(ISO_DATE_RE);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00${RIYADH_UTC_OFFSET}`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function toIsoInstant(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function safeHtmlLink(link: string | undefined): string | null {
  const value = String(link || "").trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (!/(^|\.)google\.com$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeStatus(raw: string | undefined): GcalEventStatus {
  if (raw === "tentative") return "tentative";
  if (raw === "cancelled") return "cancelled";
  return "confirmed";
}

/**
 * Normalizes one Google event:
 * - cancelled → `{ kind: "cancelled" }` (caller removes it so it stops showing/blocking)
 * - all-day (start.date) → Asia/Riyadh day boundaries, is_all_day = true (end.date is exclusive)
 * - timed (start.dateTime) → ISO UTC
 * - recurring instances (singleEvents=true) keep `recurringEventId`
 */
export function normalizeGoogleEvent(raw: GoogleApiEvent | null | undefined): NormalizeResult {
  if (!raw || typeof raw !== "object") return { kind: "skip", reason: "empty" };
  const googleEventId = String(raw.id || "").trim();
  if (!googleEventId) return { kind: "skip", reason: "missing_id" };
  const recurringEventId = raw.recurringEventId ? String(raw.recurringEventId).slice(0, 1024) : null;

  if (raw.status === "cancelled") {
    return { kind: "cancelled", googleEventId, recurringEventId };
  }

  let startAt: string | null = null;
  let endAt: string | null = null;
  let isAllDay = false;

  if (raw.start?.date && !raw.start?.dateTime) {
    isAllDay = true;
    startAt = riyadhDayStartIso(raw.start.date);
    endAt = raw.end?.date ? riyadhDayStartIso(raw.end.date) : null;
    if (startAt && !endAt) endAt = new Date(Date.parse(startAt) + DAY_MS).toISOString();
  } else {
    startAt = toIsoInstant(raw.start?.dateTime);
    endAt = toIsoInstant(raw.end?.dateTime);
    if (startAt && !endAt) endAt = startAt;
  }

  if (!startAt || !endAt) return { kind: "skip", reason: "invalid_time" };
  if (Date.parse(endAt) < Date.parse(startAt)) return { kind: "skip", reason: "invalid_range" };

  const summary = typeof raw.summary === "string" ? raw.summary.trim().slice(0, 500) || null : null;

  return {
    kind: "upsert",
    row: {
      google_event_id: googleEventId.slice(0, 1024),
      recurring_event_id: recurringEventId,
      summary,
      status: normalizeStatus(raw.status),
      transparency: raw.transparency === "transparent" ? "transparent" : "opaque",
      visibility: raw.visibility ? String(raw.visibility).slice(0, 32) : null,
      is_all_day: isAllDay,
      start_at: startAt,
      end_at: endAt,
      etag: raw.etag ? String(raw.etag).slice(0, 256) : null,
      google_updated_at: toIsoInstant(raw.updated),
      raw_html_link: safeHtmlLink(raw.htmlLink),
    },
  };
}

/** Busy = not cancelled AND not marked "free" (transparent) in Google. */
export function isBusyExternalEvent(e: { status?: string | null; transparency?: string | null }): boolean {
  return e.status !== "cancelled" && e.transparency !== "transparent";
}

/** Bounds storage of incremental results (e.g. far-future recurring expansions). */
export function isWithinStorageWindow(row: { start_at: string; end_at: string }, now: Date = new Date()): boolean {
  const start = Date.parse(row.start_at);
  const end = Date.parse(row.end_at);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  const min = now.getTime() - GCAL_STORAGE_PAST_DAYS * DAY_MS;
  const max = now.getTime() + GCAL_STORAGE_FUTURE_DAYS * DAY_MS;
  return end >= min && start <= max;
}

// ---------------------------------------------------------------------------
// Sync planning (initial windowed vs incremental syncToken)
// ---------------------------------------------------------------------------

export function initialSyncWindow(now: Date = new Date()): { timeMin: string; timeMax: string } {
  return {
    timeMin: new Date(now.getTime() - GCAL_INITIAL_PAST_DAYS * DAY_MS).toISOString(),
    timeMax: new Date(now.getTime() + GCAL_INITIAL_FUTURE_DAYS * DAY_MS).toISOString(),
  };
}

/**
 * Query parameters for events.list:
 * - full: timeMin/timeMax window, singleEvents=true (expands recurring), showDeleted=true
 * - incremental: syncToken + singleEvents=true; timeMin/timeMax MUST be omitted (Google API rule)
 */
export function buildEventsListQuery(input: {
  syncToken?: string | null;
  pageToken?: string | null;
  now?: Date;
}): URLSearchParams {
  const q = new URLSearchParams();
  q.set("singleEvents", "true");
  q.set("showDeleted", "true");
  q.set("maxResults", "250");
  if (input.syncToken) {
    q.set("syncToken", input.syncToken);
  } else {
    const w = initialSyncWindow(input.now);
    q.set("timeMin", w.timeMin);
    q.set("timeMax", w.timeMax);
  }
  if (input.pageToken) q.set("pageToken", input.pageToken);
  return q;
}

/** True when the last sync is recent enough that an auto-sync should be skipped. */
export function shouldThrottleSync(
  lastSyncAt: string | null | undefined,
  now: Date = new Date(),
  minIntervalMs: number = GCAL_AUTO_SYNC_THROTTLE_MS
): boolean {
  if (!lastSyncAt) return false;
  const last = Date.parse(lastSyncAt);
  if (!Number.isFinite(last)) return false;
  return now.getTime() - last < minIntervalMs;
}

/** True when a push channel is missing or expires within the renewal window. */
export function watchNeedsRenewal(
  watchExpiration: string | null | undefined,
  now: Date = new Date(),
  windowMs: number = GCAL_WATCH_RENEW_WINDOW_MS
): boolean {
  if (!watchExpiration) return true;
  const exp = Date.parse(watchExpiration);
  if (!Number.isFinite(exp)) return true;
  return exp - now.getTime() <= windowMs;
}

/** Push notifications require a public HTTPS callback (never localhost / plain HTTP). */
export function publicHttpsOrigin(siteUrl: string | null | undefined): string | null {
  const raw = String(siteUrl || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^0\.0\.0\.0$/.test(host)) {
      return null;
    }
    const normalizedHost = host === "mken.live" ? "www.mken.live" : host;
    return `https://${normalizedHost}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Push channel token (stored only as SHA-256 hash, verified in constant time)
// ---------------------------------------------------------------------------

export function generateChannelToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashChannelToken(token: string): string {
  return createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

export function verifyChannelToken(provided: string | null | undefined, storedHash: string | null | undefined): boolean {
  const token = String(provided || "");
  const hash = String(storedHash || "").toLowerCase();
  if (!token || !/^[0-9a-f]{64}$/.test(hash)) return false;
  const a = Buffer.from(hashChannelToken(token), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Validates Google push headers against the stored calendar row.
 * Returns 401 when channel id/token are missing or do not match (and resource id if stored).
 */
export function verifyWebhookNotification(
  headers: { channelId?: string | null; channelToken?: string | null; resourceId?: string | null },
  row: { watch_channel_id?: string | null; watch_token_hash?: string | null; watch_resource_id?: string | null } | null
): { ok: boolean; status: 200 | 401 } {
  const channelId = String(headers.channelId || "").trim();
  const token = String(headers.channelToken || "");
  if (!channelId || !token || !row) return { ok: false, status: 401 };
  if (!row.watch_channel_id || !constantTimeEqualStrings(row.watch_channel_id, channelId)) {
    return { ok: false, status: 401 };
  }
  if (!verifyChannelToken(token, row.watch_token_hash)) return { ok: false, status: 401 };
  if (row.watch_resource_id) {
    const resourceId = String(headers.resourceId || "").trim();
    if (!resourceId || !constantTimeEqualStrings(row.watch_resource_id, resourceId)) {
      return { ok: false, status: 401 };
    }
  }
  return { ok: true, status: 200 };
}

// ---------------------------------------------------------------------------
// Availability blocks + overlap detection
// ---------------------------------------------------------------------------

/**
 * Busy external events on selected calendars with block_public_availability = true.
 * staff_id set → blocks that staff member; staff_id NULL (owner-level) → blocks
 * unassigned slots only (never unrelated staff/lawyers).
 */
export function buildExternalBusyBlocks(
  events: Array<{
    calendar_id: string;
    staff_id?: string | null;
    status?: string | null;
    transparency?: string | null;
    start_at: string;
    end_at: string;
  }>,
  calendars: Array<{ id: string; is_selected?: boolean | null; block_public_availability?: boolean | null }>
): ExternalBusyBlock[] {
  const blocking = new Set(
    calendars.filter((c) => c.is_selected === true && c.block_public_availability !== false).map((c) => c.id)
  );
  const out: ExternalBusyBlock[] = [];
  for (const e of events) {
    if (!blocking.has(e.calendar_id)) continue;
    if (!isBusyExternalEvent(e)) continue;
    const s = Date.parse(e.start_at);
    const en = Date.parse(e.end_at);
    if (!Number.isFinite(s) || !Number.isFinite(en) || en <= s) continue;
    out.push({ staffId: e.staff_id || null, startAt: e.start_at, endAt: e.end_at });
  }
  return out;
}

const ACTIVE_APPOINTMENT_STATUSES = new Set(["booked", "confirmed"]);

/**
 * Overlaps between active Mken appointments (booked/confirmed) and busy external
 * Google events. Staff-level events match appointments of the same staff member;
 * owner-level events (staffId NULL) match unassigned appointments (staffId NULL).
 */
export function detectAppointmentOverlaps(
  appointments: Array<{ id: string; staffId?: string | null; status: string; startAt: string; endAt: string }>,
  events: Array<{ id: string; staffId?: string | null; status?: string | null; transparency?: string | null; startAt: string; endAt: string }>
): GcalOverlapResult {
  const pairs: Array<{ appointmentId: string; eventId: string }> = [];
  const apptIds = new Set<string>();
  const eventIds = new Set<string>();
  const busy = events.filter((e) => isBusyExternalEvent(e));
  for (const a of appointments) {
    if (!ACTIVE_APPOINTMENT_STATUSES.has(a.status)) continue;
    const as = Date.parse(a.startAt);
    const ae = Date.parse(a.endAt);
    if (!Number.isFinite(as) || !Number.isFinite(ae) || ae <= as) continue;
    const apptStaff = a.staffId || null;
    for (const e of busy) {
      const evStaff = e.staffId || null;
      if (evStaff !== apptStaff) continue;
      const es = Date.parse(e.startAt);
      const ee = Date.parse(e.endAt);
      if (!Number.isFinite(es) || !Number.isFinite(ee)) continue;
      if (as < ee && es < ae) {
        pairs.push({ appointmentId: a.id, eventId: e.id });
        apptIds.add(a.id);
        eventIds.add(e.id);
      }
    }
  }
  return { appointmentIds: Array.from(apptIds), eventIds: Array.from(eventIds), pairs };
}

// ---------------------------------------------------------------------------
// Graceful missing-table detection
// ---------------------------------------------------------------------------

/** Detects PostgREST / Postgres errors caused by the unapplied Google Calendar migration. */
export function isMissingGcalTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  if (code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205") return true;
  const msg = String(err.message || "").toLowerCase();
  return (
    (msg.includes("does not exist") && (msg.includes("cal_google") || msg.includes("relation"))) ||
    msg.includes("could not find the table") ||
    (msg.includes("schema cache") && msg.includes("cal_google"))
  );
}
