import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  gbpReturnHost,
  googleTokenError,
  isGoogleReconnectError,
  normalizeGoogleOAuthValue,
} from "@/lib/mken/google-oauth";
import {
  decryptTenantSecret,
  encryptTenantSecret,
  hasTenantSecretsKey,
  redactSecrets,
} from "@/lib/mken/tenant-secrets";
import { canonicalTenantSlug, getServiceRoleDb } from "@/lib/mken/tenant";
import {
  GCAL_SCOPES,
  GCAL_STATE_TTL_MS,
  GCAL_STATE_TTL_SECONDS,
  GCAL_WATCH_TTL_SECONDS,
  GCAL_WEBHOOK_PATH,
  buildEventsListQuery,
  buildExternalBusyBlocks,
  buildGcalAuthUrl,
  buildGcalRedirectUri,
  constantTimeEqualStrings,
  detectAppointmentOverlaps,
  encodeGcalState,
  generateChannelToken,
  generateGcalFlowId,
  generateGcalOAuthNonce,
  hashChannelToken,
  hashGcalOAuthNonce,
  isBusyExternalEvent,
  isMissingGcalTableError,
  isWithinStorageWindow,
  normalizeGoogleEvent,
  parseGcalState,
  publicHttpsOrigin,
  shouldThrottleSync,
  verifyGcalOAuthNonceHash,
  verifyWebhookNotification,
  watchNeedsRenewal,
  type ExternalBusyBlock,
  type GcalCalendarView,
  type GcalConnectionStatus,
  type GcalConnectionView,
  type GcalEventStatus,
  type GcalEventView,
  type GcalOverlapResult,
  type GcalTransparency,
  type GoogleApiEvent,
  type NormalizedGcalEvent,
} from "./google-calendar-sync";

/**
 * Mken Google Calendar read-only sync — DB + Google Calendar API client.
 *
 * Hard rules:
 * - Read-only scopes only; never writes to Google.
 * - Never writes to cal_appointments or cal_customers; never sends WhatsApp/email.
 * - Tokens are AES-256-GCM encrypted at rest and never returned by any API route.
 * - Disconnect never calls oauth2.googleapis.com/revoke: Mken shares one OAuth
 *   client with Google Business Profile and Google Contacts, and revoking a token
 *   can drop those grants for the same Google account.
 * - Missing tables (migration not applied yet) are detected and handled gracefully.
 */

type Db = SupabaseClient;

const CONN_TABLE = "cal_google_connections";
const CAL_TABLE = "cal_google_calendars";
const EVENT_TABLE = "cal_google_events";
const OAUTH_STATE_TABLE = "cal_google_oauth_states";
const DOMAINS_TABLE = "mken_tenant_domains";
const GCAL_API = "https://www.googleapis.com/calendar/v3";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_FETCH_TIMEOUT_MS = 15_000;
const MAX_PAGES_PER_SYNC = 40;
const UPSERT_CHUNK = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUSTOM_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

interface OAuthStateRow {
  id: string;
  tenant_slug: string;
  staff_id: string | null;
  initiator_identity: string;
  nonce_hash: string;
  return_host: string;
  expires_at: string;
  consumed_at: string | null;
}

export const GCAL_MIGRATION_PENDING_MESSAGE =
  "جداول مزامنة Google Calendar غير مُنشأة بعد. طبّق ترحيل قاعدة البيانات 20261229100000_google_calendar_sync.sql.";

interface ConnectionRow {
  id: string;
  tenant_id: string;
  staff_id: string | null;
  google_email: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expiry: string | null;
  granted_scopes: string | null;
  status: GcalConnectionStatus;
  last_error: string | null;
  last_sync_at: string | null;
  created_at?: string | null;
}

interface CalendarRow {
  id: string;
  tenant_id: string;
  connection_id: string;
  staff_id: string | null;
  google_calendar_id: string;
  summary: string | null;
  time_zone: string | null;
  is_primary: boolean;
  is_selected: boolean;
  block_public_availability: boolean;
  sync_token: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_error: string | null;
  watch_channel_id: string | null;
  watch_resource_id: string | null;
  watch_token_hash: string | null;
  watch_expiration: string | null;
}

interface EventRow {
  id: string;
  tenant_id: string;
  connection_id: string;
  calendar_id: string;
  staff_id: string | null;
  google_event_id: string;
  summary: string | null;
  status: GcalEventStatus;
  transparency: GcalTransparency;
  is_all_day: boolean;
  start_at: string;
  end_at: string;
  raw_html_link: string | null;
}

export interface CalendarSyncResult {
  calendarId: string;
  ok: boolean;
  mode: "full" | "incremental";
  recoveredFrom410: boolean;
  upserted: number;
  removed: number;
  unauthorized?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// Environment / helpers
// ---------------------------------------------------------------------------

function tenantKey(tenantSlug: string): string {
  return canonicalTenantSlug(String(tenantSlug || "").trim());
}

function oauthClient(): { clientId: string; clientSecret: string } {
  return {
    clientId: normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_ID, "GOOGLE_CLIENT_ID"),
    clientSecret: normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_SECRET, "GOOGLE_CLIENT_SECRET"),
  };
}

function stateSecret(): string {
  return (
    String(process.env.ADMIN_SESSION_SECRET || "").trim() ||
    normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_SECRET, "GOOGLE_CLIENT_SECRET")
  );
}

export function gcalRedirectUri(): string {
  return buildGcalRedirectUri({
    GOOGLE_CALENDAR_REDIRECT_URI: process.env.GOOGLE_CALENDAR_REDIRECT_URI,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
}

/** OAuth client id/secret, a state-signing secret and the token encryption key must all exist. */
export function isGcalOAuthConfigured(): boolean {
  const { clientId, clientSecret } = oauthClient();
  return Boolean(clientId && clientSecret && stateSecret() && hasTenantSecretsKey());
}

function pushCallbackUrl(): string | null {
  const origin = publicHttpsOrigin(process.env.NEXT_PUBLIC_SITE_URL || "https://www.mken.live");
  return origin ? `${origin}${GCAL_WEBHOOK_PATH}` : null;
}

function safeError(input: unknown): string {
  return redactSecrets(input).slice(0, 300);
}

function nowIso(): string {
  return new Date().toISOString();
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function requireDb(): Db | null {
  return getServiceRoleDb();
}

async function googleApi(
  token: string,
  url: string,
  init?: { method?: string; body?: unknown }
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (init?.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(url, {
      method: init?.method || "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 408, json: { error: { message: "Google request timed out" } } };
  }
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }
  return { ok: res.ok, status: res.status, json };
}

function googleErrorMessage(status: number, json: Record<string, unknown>): string {
  const err = (json.error || {}) as { message?: string; status?: string };
  const message = String(err.message || "");
  if (/calendar-json\.googleapis\.com|Calendar API has not been used|accessNotConfigured|SERVICE_DISABLED/i.test(message)) {
    return "فعّل Google Calendar API في Google Cloud Console ثم أعد المحاولة.";
  }
  if (status === 403 && /insufficient|scope|permission/i.test(`${message} ${err.status || ""}`)) {
    return "صلاحية قراءة التقويم غير ممنوحة. أعد ربط Google Calendar ووافق على صلاحيات القراءة.";
  }
  if (status === 429) return "تجاوزنا حد طلبات Google مؤقتاً. ستُعاد المزامنة لاحقاً.";
  return safeError(message || `Google Calendar API error (${status})`);
}

// ---------------------------------------------------------------------------
// Missing-table probe + staff ownership
// ---------------------------------------------------------------------------

export async function isGcalMigrationPending(db?: Db | null): Promise<boolean> {
  const client = db || requireDb();
  if (!client) return false;
  const { error } = await client.from(CONN_TABLE).select("id").limit(1);
  return isMissingGcalTableError(error);
}

/** A provided staffId must be a UUID that belongs to this tenant's cal_staff. */
export async function staffBelongsToTenant(db: Db, tenantId: string, staffId: string): Promise<boolean> {
  if (!UUID_RE.test(String(staffId || ""))) return false;
  const { data, error } = await db
    .from("cal_staff")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("id", staffId)
    .maybeSingle();
  if (error || !data) return false;
  return String((data as { id?: string }).id || "") === staffId;
}

async function loadConnection(db: Db, tenantId: string, connectionId: string): Promise<ConnectionRow | null> {
  if (!UUID_RE.test(String(connectionId || ""))) return null;
  const { data, error } = await db
    .from(CONN_TABLE)
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", connectionId)
    .maybeSingle();
  if (error || !data) return null;
  return data as ConnectionRow;
}

async function findConnectionForStaff(db: Db, tenantId: string, staffId: string | null): Promise<ConnectionRow | null> {
  let query = db.from(CONN_TABLE).select("*").eq("tenant_id", tenantId);
  query = staffId ? query.eq("staff_id", staffId) : query.is("staff_id", null);
  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  return data as ConnectionRow;
}

// ---------------------------------------------------------------------------
// OAuth connect + callback state validation + atomic completion consumption
// ---------------------------------------------------------------------------

function extractStrictHostname(raw: string): string | null {
  const first = String(raw || "").split(",")[0]?.trim() || "";
  if (!first || /[\s/\\@#?'"<>]/.test(first)) return null;
  const host = first.replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
  if (!host || host.length > 253) return null;
  return host;
}

/**
 * Validates an OAuth return host via `gbpReturnHost` (platform hosts, tenant
 * subdomains, known custom hosts), and additionally permits active custom
 * domains registered to `tenantSlug` in `mken_tenant_domains`. Never returns
 * an untrusted or cross-tenant host.
 */
export async function resolveGcalReturnHost(
  hostname: string,
  tenantSlug: string,
  db?: Db | null
): Promise<string> {
  const tid = tenantSlug ? tenantKey(tenantSlug) : "";
  const validated = gbpReturnHost(hostname || "", tid);
  const candidate = extractStrictHostname(hostname || "");
  if (!candidate || candidate === validated) return validated;

  if (
    !tid ||
    !CUSTOM_HOST_RE.test(candidate) ||
    candidate === "mken.live" ||
    candidate === "www.mken.live" ||
    candidate.endsWith(".mken.live") ||
    candidate.endsWith(".vercel.app") ||
    candidate.endsWith(".localhost") ||
    candidate === "localhost" ||
    candidate === "127.0.0.1"
  ) {
    return validated;
  }

  const client = db ?? requireDb();
  if (!client) return validated;
  try {
    const { data, error } = await client
      .from(DOMAINS_TABLE)
      .select("tenant_slug")
      .eq("hostname", candidate)
      .eq("status", "active")
      .maybeSingle();
    if (!error && data) {
      const boundSlug = tenantKey(String((data as { tenant_slug?: string | null }).tenant_slug || ""));
      if (boundSlug && boundSlug === tid) return candidate;
    }
  } catch {
    // Fail closed to gbpReturnHost fallback
  }
  return validated;
}

export async function beginGcalConnect(input: {
  tenantSlug: string;
  staffId: string | null;
  requestHost: string;
  initiatorIdentity: string;
  now?: number;
}): Promise<{
  url?: string;
  browserNonce?: string;
  returnHost?: string;
  maxAgeSeconds?: number;
  error?: string;
  status?: number;
}> {
  const db = requireDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 500 };
  if (!isGcalOAuthConfigured()) {
    return { error: "إعدادات Google OAuth أو مفتاح تشفير التوكنات غير مهيأة على الخادم", status: 503 };
  }
  if (await isGcalMigrationPending(db)) return { error: GCAL_MIGRATION_PENDING_MESSAGE, status: 409 };
  const tid = tenantKey(input.tenantSlug);
  const initiatorIdentity = String(input.initiatorIdentity || "").trim();
  if (!tid || !initiatorIdentity) {
    return { error: "الجلسة غير صالحة لبدء ربط Google Calendar", status: 401 };
  }
  if (input.staffId && !(await staffBelongsToTenant(db, tid, input.staffId))) {
    return { error: "الموظف غير موجود في هذه المنشأة", status: 404 };
  }

  const returnHost = await resolveGcalReturnHost(input.requestHost || "www.mken.live", tid, db);
  const flowId = generateGcalFlowId();
  const browserNonce = generateGcalOAuthNonce();
  const nonceHash = hashGcalOAuthNonce(browserNonce);
  const nowMs = input.now ?? Date.now();
  const expiresAtMs = nowMs + GCAL_STATE_TTL_MS;
  const expiresAtIso = new Date(expiresAtMs).toISOString();

  const { error: insertErr } = await db.from(OAUTH_STATE_TABLE).insert({
    id: flowId,
    tenant_slug: tid,
    staff_id: input.staffId || null,
    initiator_identity: initiatorIdentity,
    nonce_hash: nonceHash,
    return_host: returnHost,
    expires_at: expiresAtIso,
    consumed_at: null,
  });
  if (insertErr) {
    if (isMissingGcalTableError(insertErr)) {
      return { error: GCAL_MIGRATION_PENDING_MESSAGE, status: 409 };
    }
    return { error: safeError(insertErr.message), status: 500 };
  }

  const { clientId } = oauthClient();
  const state = encodeGcalState({
    flowId,
    tenantSlug: tid,
    returnHost,
    secret: stateSecret(),
    expiresAtMs,
  });
  return {
    url: buildGcalAuthUrl({ clientId, redirectUri: gcalRedirectUri(), state }),
    browserNonce,
    returnHost,
    maxAgeSeconds: GCAL_STATE_TTL_SECONDS,
  };
}

export async function parseGcalCallbackState(
  state: string,
  now: number = Date.now()
): Promise<{
  flowId?: string;
  tenantSlug?: string;
  returnHost?: string;
  error?: string;
}> {
  const parsed = parseGcalState(state, stateSecret(), now);
  if (parsed.error) {
    const message =
      parsed.error === "expired"
        ? "انتهت صلاحية طلب الربط. أعد المحاولة."
        : parsed.error === "missing"
          ? "حالة الربط ناقصة"
          : "حالة الربط غير صالحة";
    return { error: message };
  }
  const tenantSlug = tenantKey(parsed.tenantSlug || "");
  const returnHost = await resolveGcalReturnHost(parsed.returnHost || "", tenantSlug);
  return {
    flowId: parsed.flowId,
    tenantSlug,
    returnHost,
  };
}

/**
 * Verifies session + browser nonce binding and atomically marks the pending
 * server-side OAuth state row as consumed BEFORE exchanging the authorization code.
 */
export async function consumeGcalOAuthState(input: {
  flowId: string;
  tenantSlug: string;
  initiatorIdentity: string;
  cookieNonce: string;
  returnHost: string;
  now?: Date;
}): Promise<
  | { ok: true; staffId: string | null; returnHost: string }
  | { ok: false; error: string }
> {
  const db = requireDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة على الخادم" };

  const flowId = String(input.flowId || "").trim();
  const tid = tenantKey(input.tenantSlug);
  const initiatorIdentity = String(input.initiatorIdentity || "").trim();
  const cookieNonce = String(input.cookieNonce || "").trim();
  if (!flowId || !tid || !initiatorIdentity || !cookieNonce) {
    return { ok: false, error: "تعذّر التحقق من جلسة الربط. أعد المحاولة." };
  }

  const validatedReturnHost = await resolveGcalReturnHost(input.returnHost || "", tid, db);
  const nowDate = input.now ?? new Date();
  const nowIsoStr = nowDate.toISOString();

  // Read pending row first to perform constant-time checks on principal + nonce hash
  const { data: pending, error: readErr } = await db
    .from(OAUTH_STATE_TABLE)
    .select("id, tenant_slug, staff_id, initiator_identity, nonce_hash, return_host, expires_at, consumed_at")
    .eq("id", flowId)
    .maybeSingle();

  if (readErr) {
    if (isMissingGcalTableError(readErr)) {
      return { ok: false, error: GCAL_MIGRATION_PENDING_MESSAGE };
    }
    return { ok: false, error: safeError(readErr.message) };
  }
  if (!pending) {
    return { ok: false, error: "طلب الربط غير موجود أو منتهي الصلاحية. أعد المحاولة." };
  }

  const row = pending as OAuthStateRow;
  if (row.consumed_at !== null && row.consumed_at !== undefined) {
    return { ok: false, error: "تم استخدام طلب الربط مسبقاً. أعد المحاولة." };
  }
  const expMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expMs) || expMs <= nowDate.getTime()) {
    return { ok: false, error: "انتهت صلاحية طلب الربط. أعد المحاولة." };
  }
  if (tenantKey(row.tenant_slug) !== tid) {
    return { ok: false, error: "طلب الربط لا يطابق المنشأة الحالية." };
  }
  if (!constantTimeEqualStrings(row.initiator_identity, initiatorIdentity)) {
    return { ok: false, error: "جلسة المستخدم لا تطابق الجلسة التي بدأت الربط." };
  }
  if (!verifyGcalOAuthNonceHash(cookieNonce, row.nonce_hash)) {
    return { ok: false, error: "متصفح إكمال الربط لا يطابق المتصفح الذي بدأ الطلب." };
  }
  if (row.return_host !== validatedReturnHost) {
    return { ok: false, error: "نطاق إكمال الربط غير مطابق." };
  }

  // Atomic single-use conditional update before exchanging any Google OAuth code
  const cookieNonceHash = hashGcalOAuthNonce(cookieNonce);
  const { data: updated, error: updateErr } = await db
    .from(OAUTH_STATE_TABLE)
    .update({ consumed_at: nowIsoStr })
    .eq("id", flowId)
    .eq("tenant_slug", tid)
    .eq("initiator_identity", initiatorIdentity)
    .eq("nonce_hash", cookieNonceHash)
    .eq("return_host", validatedReturnHost)
    .is("consumed_at", null)
    .gt("expires_at", nowIsoStr)
    .select("id, tenant_slug, staff_id, return_host, consumed_at");

  if (updateErr) {
    if (isMissingGcalTableError(updateErr)) {
      return { ok: false, error: GCAL_MIGRATION_PENDING_MESSAGE };
    }
    return { ok: false, error: safeError(updateErr.message) };
  }

  const rows = Array.isArray(updated) ? (updated as Array<{ staff_id?: string | null; return_host?: string }>) : [];
  if (rows.length !== 1) {
    return { ok: false, error: "تم استخدام طلب الربط مسبقاً أو انتهت صلاحيته. أعد المحاولة." };
  }

  return {
    ok: true,
    staffId: rows[0].staff_id || null,
    returnHost: rows[0].return_host || validatedReturnHost,
  };
}

export async function completeGcalOAuth(input: {
  tenantSlug: string;
  staffId: string | null;
  code: string;
}): Promise<{ ok: boolean; connectionId?: string; error?: string }> {
  const db = requireDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة على الخادم" };
  if (!isGcalOAuthConfigured()) return { ok: false, error: "إعدادات Google OAuth غير مهيأة على الخادم" };
  if (await isGcalMigrationPending(db)) return { ok: false, error: GCAL_MIGRATION_PENDING_MESSAGE };

  const tid = tenantKey(input.tenantSlug);
  const staffId = input.staffId || null;
  if (staffId && !(await staffBelongsToTenant(db, tid, staffId))) {
    return { ok: false, error: "الموظف غير موجود في هذه المنشأة" };
  }

  const { clientId, clientSecret } = oauthClient();
  let tokenRes: Response;
  try {
    tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: input.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: gcalRedirectUri(),
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "تعذّر الاتصال بخادم Google" };
  }
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    return { ok: false, error: safeError(googleTokenError(tokenData)) };
  }
  const granted = String(tokenData.scope || "");
  if (granted && !GCAL_SCOPES.every((scope) => granted.includes(scope))) {
    return { ok: false, error: "لم تُمنح صلاحيات قراءة التقويم كاملة. أعد الربط ووافق على جميع الصلاحيات المطلوبة." };
  }

  const existing = await findConnectionForStaff(db, tid, staffId);
  const refreshEncrypted = tokenData.refresh_token
    ? encryptTenantSecret(tokenData.refresh_token)
    : existing?.refresh_token_encrypted || null;
  if (!refreshEncrypted) {
    return { ok: false, error: "لم يُرجع Google رمز التحديث. افصل التطبيق من حساب Google ثم أعد الربط." };
  }
  const patch = {
    tenant_id: tid,
    staff_id: staffId,
    access_token_encrypted: encryptTenantSecret(tokenData.access_token),
    refresh_token_encrypted: refreshEncrypted,
    token_expiry: new Date(Date.now() + (tokenData.expires_in || 3600) * 1000).toISOString(),
    granted_scopes: granted || GCAL_SCOPES.join(" "),
    status: "active" as GcalConnectionStatus,
    last_error: null,
    updated_at: nowIso(),
  };

  let connectionId = existing?.id || "";
  if (existing) {
    const { error } = await db.from(CONN_TABLE).update(patch).eq("tenant_id", tid).eq("id", existing.id);
    if (error) return { ok: false, error: safeError(error.message) };
  } else {
    const { data, error } = await db.from(CONN_TABLE).insert(patch).select("id").single();
    if (error || !data) return { ok: false, error: safeError(error?.message || "تعذّر حفظ الربط") };
    connectionId = String((data as { id: string }).id);
  }

  const conn = await loadConnection(db, tid, connectionId);
  if (!conn) return { ok: false, error: "تعذّر تحميل الربط بعد الحفظ" };

  const listed = await refreshCalendarList(db, conn, tokenData.access_token);
  if (listed.error) {
    await db
      .from(CONN_TABLE)
      .update({ status: "error", last_error: listed.error, updated_at: nowIso() })
      .eq("tenant_id", tid)
      .eq("id", connectionId);
    return { ok: false, connectionId, error: listed.error };
  }

  await syncConnectionRow(db, conn, { accessToken: tokenData.access_token, ensurePush: true });
  return { ok: true, connectionId };
}

// ---------------------------------------------------------------------------
// Access token refresh (marks reconnect_required on invalid_grant / revoked / expired)
// ---------------------------------------------------------------------------

async function markConnection(
  db: Db,
  conn: ConnectionRow,
  status: GcalConnectionStatus,
  message: string | null
): Promise<void> {
  await db
    .from(CONN_TABLE)
    .update({ status, last_error: message ? safeError(message) : null, updated_at: nowIso() })
    .eq("tenant_id", conn.tenant_id)
    .eq("id", conn.id);
  conn.status = status;
  conn.last_error = message ? safeError(message) : null;
}

export async function freshGcalAccessToken(
  db: Db,
  conn: ConnectionRow,
  options: { markStatus?: boolean; forceRefresh?: boolean } = {}
): Promise<{ token?: string; error?: string; reconnectRequired?: boolean }> {
  const markStatus = options.markStatus !== false;
  let accessToken = "";
  let refreshToken = "";
  try {
    accessToken = conn.access_token_encrypted ? decryptTenantSecret(conn.access_token_encrypted) : "";
    refreshToken = conn.refresh_token_encrypted ? decryptTenantSecret(conn.refresh_token_encrypted) : "";
  } catch (err) {
    const message = `تعذّر فك تشفير توكن Google: ${safeError(err)}`;
    if (markStatus) await markConnection(db, conn, "error", message);
    return { error: message };
  }

  const expiry = conn.token_expiry ? Date.parse(conn.token_expiry) : 0;
  if (!options.forceRefresh && accessToken && Number.isFinite(expiry) && expiry - Date.now() >= 60_000) {
    return { token: accessToken };
  }
  if (!refreshToken) {
    const message = "صلاحية ربط جوجل انتهت أو نُقضت. أعد الربط.";
    if (markStatus) await markConnection(db, conn, "reconnect_required", message);
    return { error: message, reconnectRequired: true };
  }

  const { clientId, clientSecret } = oauthClient();
  if (!clientId || !clientSecret) return { error: "GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET غير معيّنين" };

  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    });
  } catch {
    return { error: "تعذّر الاتصال بخادم Google لتجديد التوكن" };
  }
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    const message = googleTokenError(data);
    const reconnect =
      data.error === "invalid_grant" || isGoogleReconnectError(message) || isGoogleReconnectError(String(data.error_description || ""));
    if (markStatus) await markConnection(db, conn, reconnect ? "reconnect_required" : "error", message);
    return { error: safeError(message), reconnectRequired: reconnect };
  }

  const tokenExpiry = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
  const encrypted = encryptTenantSecret(data.access_token);
  await db
    .from(CONN_TABLE)
    .update({ access_token_encrypted: encrypted, token_expiry: tokenExpiry, updated_at: nowIso() })
    .eq("tenant_id", conn.tenant_id)
    .eq("id", conn.id);
  conn.access_token_encrypted = encrypted;
  conn.token_expiry = tokenExpiry;
  return { token: data.access_token };
}

// ---------------------------------------------------------------------------
// calendarList.list (owned calendars), primary auto-selected
// ---------------------------------------------------------------------------

async function refreshCalendarList(
  db: Db,
  conn: ConnectionRow,
  token: string
): Promise<{ error?: string; unauthorized?: boolean; count?: number }> {
  const items: Array<{ id?: string; summary?: string; summaryOverride?: string; timeZone?: string; primary?: boolean }> = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ minAccessRole: "owner", maxResults: "250" });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await googleApi(token, `${GCAL_API}/users/me/calendarList?${q.toString()}`);
    if (!res.ok) return { error: googleErrorMessage(res.status, res.json), unauthorized: res.status === 401 };
    const list = Array.isArray(res.json.items) ? (res.json.items as typeof items) : [];
    items.push(...list);
    pageToken = String(res.json.nextPageToken || "");
    if (!pageToken) break;
  }

  const { data: existingData } = await db
    .from(CAL_TABLE)
    .select("*")
    .eq("tenant_id", conn.tenant_id)
    .eq("connection_id", conn.id);
  const existing = new Map<string, CalendarRow>();
  for (const row of (existingData || []) as CalendarRow[]) existing.set(row.google_calendar_id, row);

  const seen = new Set<string>();
  let primaryEmail: string | null = null;
  for (const item of items) {
    const googleCalendarId = String(item.id || "").trim();
    if (!googleCalendarId) continue;
    seen.add(googleCalendarId);
    const isPrimary = item.primary === true;
    if (isPrimary && googleCalendarId.includes("@")) primaryEmail = googleCalendarId.slice(0, 320);
    const summary = String(item.summaryOverride || item.summary || googleCalendarId).slice(0, 300);
    const prior = existing.get(googleCalendarId);
    if (prior) {
      await db
        .from(CAL_TABLE)
        .update({
          summary,
          time_zone: item.timeZone || null,
          is_primary: isPrimary,
          staff_id: conn.staff_id,
          updated_at: nowIso(),
        })
        .eq("tenant_id", conn.tenant_id)
        .eq("id", prior.id);
    } else {
      await db.from(CAL_TABLE).insert({
        tenant_id: conn.tenant_id,
        connection_id: conn.id,
        staff_id: conn.staff_id,
        google_calendar_id: googleCalendarId,
        summary,
        time_zone: item.timeZone || null,
        is_primary: isPrimary,
        is_selected: isPrimary,
        block_public_availability: true,
      });
    }
  }

  // Calendars no longer owned/listed: stop push + drop local cache (events cascade)
  for (const [googleCalendarId, row] of existing) {
    if (seen.has(googleCalendarId)) continue;
    await stopWatchChannel(row, token);
    await db.from(EVENT_TABLE).delete().eq("tenant_id", conn.tenant_id).eq("calendar_id", row.id);
    await db.from(CAL_TABLE).delete().eq("tenant_id", conn.tenant_id).eq("id", row.id);
  }

  if (primaryEmail) {
    await db
      .from(CONN_TABLE)
      .update({ google_email: primaryEmail, updated_at: nowIso() })
      .eq("tenant_id", conn.tenant_id)
      .eq("id", conn.id);
    conn.google_email = primaryEmail;
  }
  return { count: seen.size };
}

// ---------------------------------------------------------------------------
// Push (watch) channels
// ---------------------------------------------------------------------------

async function stopWatchChannel(cal: CalendarRow, token: string | null): Promise<void> {
  if (!cal.watch_channel_id || !cal.watch_resource_id || !token) return;
  try {
    await googleApi(token, `${GCAL_API}/channels/stop`, {
      method: "POST",
      body: { id: cal.watch_channel_id, resourceId: cal.watch_resource_id },
    });
  } catch {
    /* best-effort: channel expires on its own */
  }
}

async function clearWatchColumns(db: Db, cal: CalendarRow): Promise<void> {
  await db
    .from(CAL_TABLE)
    .update({
      watch_channel_id: null,
      watch_resource_id: null,
      watch_token_hash: null,
      watch_expiration: null,
      updated_at: nowIso(),
    })
    .eq("tenant_id", cal.tenant_id)
    .eq("id", cal.id);
  cal.watch_channel_id = null;
  cal.watch_resource_id = null;
  cal.watch_token_hash = null;
  cal.watch_expiration = null;
}

/** Registers (or renews) a push channel when a public HTTPS site URL is available. */
async function ensureWatchChannel(
  db: Db,
  cal: CalendarRow,
  token: string,
  options: { force?: boolean } = {}
): Promise<{ registered: boolean; skipped?: string }> {
  const address = pushCallbackUrl();
  if (!address) return { registered: false, skipped: "no_public_https" };
  if (!options.force && cal.watch_channel_id && !watchNeedsRenewal(cal.watch_expiration)) {
    return { registered: false, skipped: "fresh" };
  }
  if (cal.watch_channel_id) {
    await stopWatchChannel(cal, token);
    await clearWatchColumns(db, cal);
  }
  const channelId = randomUUID();
  const channelToken = generateChannelToken();
  const res = await googleApi(
    token,
    `${GCAL_API}/calendars/${encodeURIComponent(cal.google_calendar_id)}/events/watch`,
    {
      method: "POST",
      body: {
        id: channelId,
        type: "web_hook",
        address,
        token: channelToken,
        params: { ttl: String(GCAL_WATCH_TTL_SECONDS) },
      },
    }
  );
  if (!res.ok) return { registered: false, skipped: googleErrorMessage(res.status, res.json) };
  const expMs = Number(res.json.expiration);
  const watch = {
    watch_channel_id: channelId,
    watch_resource_id: String(res.json.resourceId || "") || null,
    watch_token_hash: hashChannelToken(channelToken),
    watch_expiration: Number.isFinite(expMs) && expMs > 0 ? new Date(expMs).toISOString() : null,
  };
  await db
    .from(CAL_TABLE)
    .update({ ...watch, updated_at: nowIso() })
    .eq("tenant_id", cal.tenant_id)
    .eq("id", cal.id);
  Object.assign(cal, watch);
  return { registered: true };
}

// ---------------------------------------------------------------------------
// Sync engine: initial windowed, incremental syncToken, 410 Gone recovery
// ---------------------------------------------------------------------------

/** Deletes cached external events for ONE calendar only (never cal_appointments). */
async function clearCalendarEventCache(db: Db, cal: CalendarRow): Promise<void> {
  await db.from(EVENT_TABLE).delete().eq("tenant_id", cal.tenant_id).eq("calendar_id", cal.id);
}

async function applyEventPage(
  db: Db,
  cal: CalendarRow,
  items: GoogleApiEvent[],
  now: Date
): Promise<{ upserted: number; removed: number; error?: string }> {
  const upserts: Array<NormalizedGcalEvent & Record<string, unknown>> = [];
  const removeIds: string[] = [];
  const removeSeries: string[] = [];
  const stamp = now.toISOString();

  for (const item of items) {
    const normalized = normalizeGoogleEvent(item);
    if (normalized.kind === "cancelled") {
      removeIds.push(normalized.googleEventId);
      if (!normalized.recurringEventId) {
        removeSeries.push(normalized.googleEventId);
      }
    } else if (normalized.kind === "upsert") {
      if (!isWithinStorageWindow(normalized.row, now)) {
        removeIds.push(normalized.row.google_event_id);
        continue;
      }
      upserts.push({
        ...normalized.row,
        tenant_id: cal.tenant_id,
        connection_id: cal.connection_id,
        calendar_id: cal.id,
        staff_id: cal.staff_id,
        updated_at: stamp,
      });
    }
  }

  let upserted = 0;
  for (const part of chunk(upserts, UPSERT_CHUNK)) {
    const { error } = await db.from(EVENT_TABLE).upsert(part, { onConflict: "calendar_id,google_event_id" });
    if (error) return { upserted, removed: 0, error: safeError(error.message) };
    upserted += part.length;
  }

  let removed = 0;
  for (const part of chunk(removeIds, UPSERT_CHUNK)) {
    const { error } = await db
      .from(EVENT_TABLE)
      .delete()
      .eq("tenant_id", cal.tenant_id)
      .eq("calendar_id", cal.id)
      .in("google_event_id", part);
    if (error) return { upserted, removed, error: safeError(error.message) };
    removed += part.length;
  }
  // A cancelled recurring master removes all of its cached instances
  for (const part of chunk(removeSeries, UPSERT_CHUNK)) {
    await db
      .from(EVENT_TABLE)
      .delete()
      .eq("tenant_id", cal.tenant_id)
      .eq("calendar_id", cal.id)
      .in("recurring_event_id", part);
  }
  return { upserted, removed };
}

export async function syncGcalCalendarRow(
  db: Db,
  cal: CalendarRow,
  token: string,
  now: Date = new Date()
): Promise<CalendarSyncResult> {
  let syncToken: string | null = cal.sync_token || null;
  let mode: "full" | "incremental" = syncToken ? "incremental" : "full";
  let recoveredFrom410 = false;
  let upserted = 0;
  let removed = 0;
  let pageToken: string | null = null;
  let nextSyncToken: string | null = null;

  const fail = async (message: string, unauthorized = false): Promise<CalendarSyncResult> => {
    await db
      .from(CAL_TABLE)
      .update({ last_sync_status: "error", last_error: safeError(message), updated_at: nowIso() })
      .eq("tenant_id", cal.tenant_id)
      .eq("id", cal.id);
    return {
      calendarId: cal.id,
      ok: false,
      mode,
      recoveredFrom410,
      upserted,
      removed,
      unauthorized: unauthorized || undefined,
      error: safeError(message),
    };
  };

  let clearedForFull = false;

  for (let page = 0; page < MAX_PAGES_PER_SYNC; page++) {
    const query = buildEventsListQuery({ syncToken, pageToken, now });
    const res = await googleApi(
      token,
      `${GCAL_API}/calendars/${encodeURIComponent(cal.google_calendar_id)}/events?${query.toString()}`
    );

    if (res.status === 410 && mode === "incremental" && !recoveredFrom410) {
      // Sync token invalidated: clear token + this calendar's cached events, then full windowed resync.
      recoveredFrom410 = true;
      mode = "full";
      syncToken = null;
      pageToken = null;
      await db
        .from(CAL_TABLE)
        .update({ sync_token: null, updated_at: nowIso() })
        .eq("tenant_id", cal.tenant_id)
        .eq("id", cal.id);
      cal.sync_token = null;
      await clearCalendarEventCache(db, cal);
      clearedForFull = true;
      page = -1;
      continue;
    }
    if (!res.ok) return fail(googleErrorMessage(res.status, res.json), res.status === 401);

    if (mode === "full" && !clearedForFull) {
      await clearCalendarEventCache(db, cal);
      clearedForFull = true;
    }

    const items = Array.isArray(res.json.items) ? (res.json.items as GoogleApiEvent[]) : [];
    const applied = await applyEventPage(db, cal, items, now);
    upserted += applied.upserted;
    removed += applied.removed;
    if (applied.error) return fail(applied.error);

    pageToken = res.json.nextPageToken ? String(res.json.nextPageToken) : null;
    if (res.json.nextSyncToken) nextSyncToken = String(res.json.nextSyncToken);
    if (!pageToken) break;
  }

  const finishedAt = nowIso();
  await db
    .from(CAL_TABLE)
    .update({
      sync_token: nextSyncToken,
      last_sync_at: finishedAt,
      last_sync_status: recoveredFrom410 ? "ok_full_resync" : "ok",
      last_error: null,
      updated_at: finishedAt,
    })
    .eq("tenant_id", cal.tenant_id)
    .eq("id", cal.id);
  cal.sync_token = nextSyncToken;
  cal.last_sync_at = finishedAt;
  return { calendarId: cal.id, ok: true, mode, recoveredFrom410, upserted, removed };
}

async function syncConnectionRow(
  db: Db,
  conn: ConnectionRow,
  options: { accessToken?: string; calendarId?: string | null; ensurePush?: boolean; refreshList?: boolean } = {}
): Promise<{ ok: boolean; results: CalendarSyncResult[]; error?: string }> {
  let token = options.accessToken || "";
  if (!token) {
    const fresh = await freshGcalAccessToken(db, conn);
    if (!fresh.token) return { ok: false, results: [], error: fresh.error };
    token = fresh.token;
  }

  if (options.refreshList) {
    let listed = await refreshCalendarList(db, conn, token);
    if (listed.unauthorized && !options.accessToken) {
      const refreshed = await freshGcalAccessToken(db, conn, { forceRefresh: true });
      if (!refreshed.token) return { ok: false, results: [], error: refreshed.error };
      token = refreshed.token;
      listed = await refreshCalendarList(db, conn, token);
    }
    if (listed.error) {
      await markConnection(db, conn, listed.unauthorized ? "reconnect_required" : "error", listed.error);
      return { ok: false, results: [], error: listed.error };
    }
  }

  let query = db
    .from(CAL_TABLE)
    .select("*")
    .eq("tenant_id", conn.tenant_id)
    .eq("connection_id", conn.id)
    .eq("is_selected", true);
  if (options.calendarId) query = query.eq("id", options.calendarId);
  const { data, error } = await query;
  if (error) return { ok: false, results: [], error: safeError(error.message) };

  const results: CalendarSyncResult[] = [];
  for (const cal of (data || []) as CalendarRow[]) {
    if (options.ensurePush) await ensureWatchChannel(db, cal, token);
    let res = await syncGcalCalendarRow(db, cal, token);
    if (res.unauthorized && !options.accessToken) {
      const refreshed = await freshGcalAccessToken(db, conn, { forceRefresh: true });
      if (!refreshed.token) {
        results.push(res);
        return { ok: false, results, error: refreshed.error };
      }
      token = refreshed.token;
      res = await syncGcalCalendarRow(db, cal, token);
    }
    results.push(res);
  }

  const unauthorizedResult = results.find((r) => r.unauthorized);
  const failed = results.find((r) => !r.ok);
  const finishedAt = nowIso();
  const nextStatus: GcalConnectionStatus = unauthorizedResult ? "reconnect_required" : "active";
  await db
    .from(CONN_TABLE)
    .update({
      status: nextStatus,
      last_sync_at: finishedAt,
      last_error: failed?.error || null,
      updated_at: finishedAt,
    })
    .eq("tenant_id", conn.tenant_id)
    .eq("id", conn.id);
  conn.status = nextStatus;
  conn.last_sync_at = finishedAt;
  return { ok: !failed, results, error: failed?.error };
}

// ---------------------------------------------------------------------------
// Public service API (used by routes)
// ---------------------------------------------------------------------------

function toConnectionView(row: ConnectionRow, staffNames: Map<string, string>): GcalConnectionView {
  return {
    id: row.id,
    staffId: row.staff_id || null,
    staffName: row.staff_id ? staffNames.get(row.staff_id) || null : null,
    googleEmail: row.google_email || null,
    status: row.status,
    lastError: row.last_error ? safeError(row.last_error) : null,
    lastSyncAt: row.last_sync_at || null,
    grantedScopes: row.granted_scopes || null,
    createdAt: row.created_at || null,
  };
}

function toCalendarView(row: CalendarRow): GcalCalendarView {
  return {
    id: row.id,
    connectionId: row.connection_id,
    staffId: row.staff_id || null,
    googleCalendarId: row.google_calendar_id,
    summary: row.summary || null,
    timeZone: row.time_zone || null,
    isPrimary: Boolean(row.is_primary),
    isSelected: Boolean(row.is_selected),
    blockPublicAvailability: row.block_public_availability !== false,
    lastSyncAt: row.last_sync_at || null,
    lastSyncStatus: row.last_sync_status || null,
    lastError: row.last_error ? safeError(row.last_error) : null,
    pushEnabled: Boolean(row.watch_channel_id),
    watchExpiration: row.watch_expiration || null,
  };
}

export async function getGcalOverview(
  tenantSlug: string,
  window: { fromIso: string; toIso: string }
): Promise<{
  migrationPending: boolean;
  connections: GcalConnectionView[];
  calendars: GcalCalendarView[];
  events: GcalEventView[];
  overlaps: GcalOverlapResult;
  error?: string;
}> {
  const empty = { connections: [], calendars: [], events: [], overlaps: { appointmentIds: [], eventIds: [], pairs: [] } };
  const db = requireDb();
  if (!db) return { migrationPending: false, ...empty, error: "قاعدة البيانات غير مهيأة على الخادم" };
  const tid = tenantKey(tenantSlug);

  const connRes = await db.from(CONN_TABLE).select("*").eq("tenant_id", tid).order("created_at", { ascending: true });
  if (connRes.error) {
    if (isMissingGcalTableError(connRes.error)) return { migrationPending: true, ...empty };
    return { migrationPending: false, ...empty, error: safeError(connRes.error.message) };
  }
  const [calRes, eventRes, staffRes, apptRes] = await Promise.all([
    db.from(CAL_TABLE).select("*").eq("tenant_id", tid).order("is_primary", { ascending: false }),
    db
      .from(EVENT_TABLE)
      .select("id, tenant_id, connection_id, calendar_id, staff_id, google_event_id, summary, status, transparency, is_all_day, start_at, end_at, raw_html_link")
      .eq("tenant_id", tid)
      .neq("status", "cancelled")
      .lt("start_at", window.toIso)
      .gt("end_at", window.fromIso)
      .order("start_at", { ascending: true })
      .limit(1000),
    db.from("cal_staff").select("id, name").eq("tenant_id", tid),
    db
      .from("cal_appointments")
      .select("id, staff_id, status, start_at, end_at")
      .eq("tenant_id", tid)
      .in("status", ["booked", "confirmed"])
      .lt("start_at", window.toIso)
      .gt("end_at", window.fromIso),
  ]);
  if (calRes.error && isMissingGcalTableError(calRes.error)) return { migrationPending: true, ...empty };
  if (eventRes.error && isMissingGcalTableError(eventRes.error)) return { migrationPending: true, ...empty };

  const staffNames = new Map<string, string>();
  for (const s of (staffRes.data || []) as Array<{ id: string; name: string }>) staffNames.set(s.id, s.name);

  const calendars = ((calRes.data || []) as CalendarRow[]);
  const calById = new Map(calendars.map((c) => [c.id, c]));
  const events: GcalEventView[] = [];
  for (const e of (eventRes.data || []) as EventRow[]) {
    const cal = calById.get(e.calendar_id);
    if (!cal || !cal.is_selected) continue;
    const busy = isBusyExternalEvent(e);
    events.push({
      id: e.id,
      calendarId: e.calendar_id,
      connectionId: e.connection_id,
      staffId: e.staff_id || null,
      staffName: e.staff_id ? staffNames.get(e.staff_id) || null : null,
      calendarSummary: cal.summary || null,
      summary: e.summary || null,
      status: e.status,
      transparency: e.transparency,
      isBusy: busy,
      isAllDay: Boolean(e.is_all_day),
      startAt: new Date(e.start_at).toISOString(),
      endAt: new Date(e.end_at).toISOString(),
      htmlLink: e.raw_html_link || null,
      blocksAvailability: busy && cal.block_public_availability !== false,
    });
  }

  const appointments = ((apptRes.data || []) as Array<{ id: string; staff_id: string | null; status: string; start_at: string; end_at: string }>).map(
    (a) => ({ id: a.id, staffId: a.staff_id || null, status: a.status, startAt: a.start_at, endAt: a.end_at })
  );
  const overlaps = detectAppointmentOverlaps(appointments, events);

  return {
    migrationPending: false,
    connections: ((connRes.data || []) as ConnectionRow[]).map((c) => toConnectionView(c, staffNames)),
    calendars: calendars.map(toCalendarView),
    events,
    overlaps,
  };
}

/** Throttled background sync (skips connections synced within the last 5 minutes). */
export async function runGcalAutoSync(tenantSlug: string): Promise<{ ran: number; skipped: number }> {
  const db = requireDb();
  if (!db) return { ran: 0, skipped: 0 };
  const tid = tenantKey(tenantSlug);
  const { data, error } = await db.from(CONN_TABLE).select("*").eq("tenant_id", tid).eq("status", "active");
  if (error) return { ran: 0, skipped: 0 };
  let ran = 0;
  let skipped = 0;
  for (const conn of (data || []) as ConnectionRow[]) {
    if (shouldThrottleSync(conn.last_sync_at)) {
      skipped++;
      continue;
    }
    ran++;
    try {
      await syncConnectionRow(db, conn);
    } catch {
      /* recorded per calendar; never blocks the admin page */
    }
  }
  return { ran, skipped };
}

export async function syncGcalNow(
  tenantSlug: string,
  target: { connectionId?: string | null; calendarId?: string | null } = {}
): Promise<{ ok: boolean; results: CalendarSyncResult[]; error?: string; status?: number }> {
  const db = requireDb();
  if (!db) return { ok: false, results: [], error: "قاعدة البيانات غير مهيأة على الخادم", status: 500 };
  if (await isGcalMigrationPending(db)) return { ok: false, results: [], error: GCAL_MIGRATION_PENDING_MESSAGE, status: 409 };
  const tid = tenantKey(tenantSlug);

  let connections: ConnectionRow[] = [];
  let calendarId: string | null = null;
  if (target.calendarId) {
    if (!UUID_RE.test(target.calendarId)) return { ok: false, results: [], error: "معرّف التقويم غير صالح", status: 400 };
    const { data } = await db.from(CAL_TABLE).select("*").eq("tenant_id", tid).eq("id", target.calendarId).maybeSingle();
    const cal = data as CalendarRow | null;
    if (!cal) return { ok: false, results: [], error: "التقويم غير موجود", status: 404 };
    const conn = await loadConnection(db, tid, cal.connection_id);
    if (!conn) return { ok: false, results: [], error: "الربط غير موجود", status: 404 };
    connections = [conn];
    calendarId = cal.id;
  } else if (target.connectionId) {
    const conn = await loadConnection(db, tid, target.connectionId);
    if (!conn) return { ok: false, results: [], error: "الربط غير موجود", status: 404 };
    connections = [conn];
  } else {
    const { data } = await db.from(CONN_TABLE).select("*").eq("tenant_id", tid).neq("status", "disconnected");
    connections = (data || []) as ConnectionRow[];
  }

  const results: CalendarSyncResult[] = [];
  let firstError: string | undefined;
  for (const conn of connections) {
    const res = await syncConnectionRow(db, conn, { calendarId, ensurePush: true, refreshList: !calendarId });
    results.push(...res.results);
    if (!res.ok && !firstError) firstError = res.error;
  }
  return { ok: !firstError, results, error: firstError };
}

export async function selectGcalCalendars(
  tenantSlug: string,
  connectionId: string,
  selections: Array<{ calendarId: string; isSelected: boolean; blockPublicAvailability: boolean }>
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const db = requireDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة على الخادم", status: 500 };
  if (await isGcalMigrationPending(db)) return { ok: false, error: GCAL_MIGRATION_PENDING_MESSAGE, status: 409 };
  const tid = tenantKey(tenantSlug);
  const conn = await loadConnection(db, tid, connectionId);
  if (!conn) return { ok: false, error: "الربط غير موجود", status: 404 };

  const { data } = await db.from(CAL_TABLE).select("*").eq("tenant_id", tid).eq("connection_id", conn.id);
  const byId = new Map(((data || []) as CalendarRow[]).map((c) => [c.id, c]));

  let token: string | null = null;
  const getToken = async (): Promise<string | null> => {
    if (token) return token;
    const fresh = await freshGcalAccessToken(db, conn);
    token = fresh.token || null;
    return token;
  };

  for (const sel of selections.slice(0, 100)) {
    const cal = byId.get(sel.calendarId);
    if (!cal) continue;
    const wasSelected = Boolean(cal.is_selected);
    await db
      .from(CAL_TABLE)
      .update({
        is_selected: sel.isSelected,
        block_public_availability: sel.blockPublicAvailability,
        ...(sel.isSelected ? {} : { sync_token: null }),
        updated_at: nowIso(),
      })
      .eq("tenant_id", tid)
      .eq("id", cal.id);
    cal.is_selected = sel.isSelected;
    cal.block_public_availability = sel.blockPublicAvailability;

    if (wasSelected && !sel.isSelected) {
      await stopWatchChannel(cal, await getToken());
      await clearWatchColumns(db, cal);
      await clearCalendarEventCache(db, cal);
      cal.sync_token = null;
    } else if (!wasSelected && sel.isSelected && conn.status === "active") {
      const accessToken = await getToken();
      if (accessToken) {
        await ensureWatchChannel(db, cal, accessToken);
        await syncGcalCalendarRow(db, cal, accessToken);
      }
    }
  }
  return { ok: true };
}

/**
 * Disconnect: stops push channels (best-effort) and deletes local tokens, calendars
 * and cached external events. Intentionally does NOT revoke the Google grant.
 */
export async function disconnectGcal(
  tenantSlug: string,
  connectionId: string
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const db = requireDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة على الخادم", status: 500 };
  if (await isGcalMigrationPending(db)) return { ok: false, error: GCAL_MIGRATION_PENDING_MESSAGE, status: 409 };
  const tid = tenantKey(tenantSlug);
  const conn = await loadConnection(db, tid, connectionId);
  if (!conn) return { ok: false, error: "الربط غير موجود", status: 404 };

  const { data } = await db.from(CAL_TABLE).select("*").eq("tenant_id", tid).eq("connection_id", conn.id);
  const calendars = (data || []) as CalendarRow[];
  if (calendars.some((c) => c.watch_channel_id)) {
    const fresh = await freshGcalAccessToken(db, conn, { markStatus: false }).catch(() => ({ token: undefined }));
    for (const cal of calendars) await stopWatchChannel(cal, fresh.token || null);
  }

  const delEvents = await db.from(EVENT_TABLE).delete().eq("tenant_id", tid).eq("connection_id", conn.id);
  if (delEvents.error) return { ok: false, error: safeError(delEvents.error.message), status: 500 };
  const delCals = await db.from(CAL_TABLE).delete().eq("tenant_id", tid).eq("connection_id", conn.id);
  if (delCals.error) return { ok: false, error: safeError(delCals.error.message), status: 500 };
  const delConn = await db.from(CONN_TABLE).delete().eq("tenant_id", tid).eq("id", conn.id);
  if (delConn.error) return { ok: false, error: safeError(delConn.error.message), status: 500 };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Push webhook
// ---------------------------------------------------------------------------

export async function handleGcalWebhook(headers: {
  channelId?: string | null;
  channelToken?: string | null;
  resourceId?: string | null;
  resourceState?: string | null;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const channelId = String(headers.channelId || "").trim();
  if (!channelId || !headers.channelToken) return { status: 401, body: { success: false } };
  const db = requireDb();
  if (!db) return { status: 500, body: { success: false } };

  const { data, error } = await db.from(CAL_TABLE).select("*").eq("watch_channel_id", channelId).maybeSingle();
  if (error || !data) return { status: 401, body: { success: false } };
  const cal = data as CalendarRow;
  const verified = verifyWebhookNotification(headers, cal);
  if (!verified.ok) return { status: 401, body: { success: false } };

  const state = String(headers.resourceState || "").toLowerCase();
  if (state === "sync") return { status: 200, body: { success: true, state: "sync" } };
  if (state !== "exists" || !cal.is_selected) return { status: 200, body: { success: true, state } };

  const conn = await loadConnection(db, cal.tenant_id, cal.connection_id);
  if (!conn || conn.status !== "active") return { status: 200, body: { success: true, skipped: true } };
  const fresh = await freshGcalAccessToken(db, conn);
  if (!fresh.token) return { status: 200, body: { success: true, skipped: true } };
  const result = await syncGcalCalendarRow(db, cal, fresh.token);
  return { status: 200, body: { success: true, synced: result.ok } };
}

// ---------------------------------------------------------------------------
// Daily cron: renew push channels expiring within 36h + reconciliation sync
// ---------------------------------------------------------------------------

export async function runGcalCron(options: { budgetMs?: number } = {}): Promise<{
  success: boolean;
  migrationPending?: boolean;
  processed: number;
  renewed: number;
  synced: number;
  failed: number;
  message?: string;
}> {
  const db = requireDb();
  if (!db) return { success: false, processed: 0, renewed: 0, synced: 0, failed: 0, message: "قاعدة البيانات غير مهيأة" };
  const deadline = Date.now() + (options.budgetMs ?? 240_000);

  const { data, error } = await db
    .from(CAL_TABLE)
    .select("*")
    .eq("is_selected", true)
    .order("last_sync_at", { ascending: true, nullsFirst: true })
    .limit(100);
  if (error) {
    if (isMissingGcalTableError(error)) {
      return { success: true, migrationPending: true, processed: 0, renewed: 0, synced: 0, failed: 0 };
    }
    return { success: false, processed: 0, renewed: 0, synced: 0, failed: 0, message: safeError(error.message) };
  }

  const calendars = (data || []) as CalendarRow[];
  const byConnection = new Map<string, CalendarRow[]>();
  for (const cal of calendars) {
    const list = byConnection.get(cal.connection_id) || [];
    list.push(cal);
    byConnection.set(cal.connection_id, list);
  }

  let processed = 0;
  let renewed = 0;
  let synced = 0;
  let failed = 0;
  const hasPushUrl = Boolean(pushCallbackUrl());

  for (const [connectionId, cals] of byConnection) {
    if (Date.now() > deadline) break;
    const tenantId = cals[0].tenant_id;
    const conn = await loadConnection(db, tenantId, connectionId);
    if (!conn || conn.status !== "active") continue;
    const fresh = await freshGcalAccessToken(db, conn);
    if (!fresh.token) {
      failed += cals.length;
      continue;
    }
    for (const cal of cals) {
      if (Date.now() > deadline) break;
      processed++;
      if (hasPushUrl && watchNeedsRenewal(cal.watch_expiration)) {
        const watch = await ensureWatchChannel(db, cal, fresh.token, { force: true });
        if (watch.registered) renewed++;
      }
      const res = await syncGcalCalendarRow(db, cal, fresh.token);
      if (res.ok) synced++;
      else failed++;
    }
    await db
      .from(CONN_TABLE)
      .update({ last_sync_at: nowIso(), updated_at: nowIso() })
      .eq("tenant_id", conn.tenant_id)
      .eq("id", conn.id);
  }

  // Best-effort cleanup of expired OAuth state rows older than 24 hours
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await db.from(OAUTH_STATE_TABLE).delete().lt("expires_at", cutoff);
  } catch {
    /* non-fatal */
  }

  return { success: true, processed, renewed, synced, failed };
}

// ---------------------------------------------------------------------------
// Public availability: busy external blocks (gracefully empty if tables missing)
// ---------------------------------------------------------------------------

export async function loadGcalBusyBlocks(
  db: Db,
  tenantId: string,
  fromIso: string,
  toIso: string
): Promise<ExternalBusyBlock[]> {
  try {
    const calRes = await db
      .from(CAL_TABLE)
      .select("id, is_selected, block_public_availability")
      .eq("tenant_id", tenantId)
      .eq("is_selected", true)
      .eq("block_public_availability", true);
    if (calRes.error || !calRes.data || calRes.data.length === 0) return [];
    const calendars = calRes.data as Array<{ id: string; is_selected: boolean; block_public_availability: boolean }>;
    const eventRes = await db
      .from(EVENT_TABLE)
      .select("calendar_id, staff_id, status, transparency, start_at, end_at")
      .eq("tenant_id", tenantId)
      .in("calendar_id", calendars.map((c) => c.id))
      .neq("status", "cancelled")
      .eq("transparency", "opaque")
      .lt("start_at", toIso)
      .gt("end_at", fromIso)
      .limit(2000);
    if (eventRes.error || !eventRes.data) return [];
    return buildExternalBusyBlocks(
      eventRes.data as Array<{ calendar_id: string; staff_id: string | null; status: string; transparency: string; start_at: string; end_at: string }>,
      calendars
    );
  } catch {
    return [];
  }
}
