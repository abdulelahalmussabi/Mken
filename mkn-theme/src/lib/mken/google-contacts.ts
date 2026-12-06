import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import {
  CONTACTS_GROUP_NAME,
  backfillOutcome,
  chunkList,
  contactsForExport,
  googlePersonBody,
  isMissingSchemaError,
  isRetryableGoogleStatus,
  isRunningStale,
  normalizeSaudiE164,
  phoneLookupVariants,
  toPublicContactsStatus,
  type ContactsSyncPublicStatus,
  type ExportCustomer,
} from "@/lib/mken/contact-format";
import {
  backfillCustomersFromAppointments,
  countTenantCustomers,
  findOrCreateCustomer,
  loadCustomerForTenant,
} from "@/lib/mken/customer-directory";
import {
  encodeScopedOAuthState,
  googleTokenError,
  normalizeGoogleOAuthValue,
  revokeGoogleOAuthToken,
} from "@/lib/mken/google-oauth";
import { getServiceRoleDb } from "@/lib/mken/tenant";

/** Separate from the Business Profile callback. Do not reuse GOOGLE_REDIRECT_URI. */
export const CONTACTS_OAUTH_CALLBACK_PATH = "/api/google-contacts/callback";
const CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts";
const SYNC_TABLE = "mken_google_contacts_sync";
const LOG_TABLE = "mken_google_contacts_sync_log";
const BATCH_SIZE = 50;
const BATCH_PAUSE_MS = 1200;
/** Stays under the route maxDuration of 300s, including one in-flight Google call. */
const SYNC_BUDGET_MS = 210_000;
const GOOGLE_FETCH_TIMEOUT_MS = 12_000;
const syncDeadline = new AsyncLocalStorage<number>();

function pastSyncDeadline(): boolean {
  const at = syncDeadline.getStore() || 0;
  return at > 0 && Date.now() > at;
}

function skipReasonMessage(reason: string): string {
  if (reason === "migration") return "جدول مزامنة جهات الاتصال غير مُنشأ. طبّق ترحيل قاعدة البيانات.";
  if (reason === "column") return "عمود google_contact_resource_name غير موجود. طبّق ترحيل قاعدة البيانات.";
  if (reason === "token") return "تعذّر تجديد توكن جهات الاتصال";
  if (reason === "group") return "تعذّر تجهيز مجموعة عملاء مكّن";
  if (reason === "db") return "قاعدة البيانات غير مهيأة على الخادم";
  return reason.slice(0, 300);
}

type SyncRow = {
  tenant_slug: string;
  enabled?: boolean | null;
  refresh_token?: string | null;
  access_token?: string | null;
  token_expiry?: string | null;
  group_resource_name?: string | null;
  last_export_at?: string | null;
  last_sync_at?: string | null;
  last_error?: string | null;
  sync_status?: string | null;
  consent_accepted_at?: string | null;
  updated_at?: string | null;
};

type Db = NonNullable<ReturnType<typeof getServiceRoleDb>>;

export function contactsRedirectUri(): string {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.mken.live").replace(/\/$/, "");
  return `${site}${CONTACTS_OAUTH_CALLBACK_PATH}`.replace("://mken.live/", "://www.mken.live/");
}

export function buildContactsAuthUrl(
  tenantSlug: string,
  requestHost = ""
): { url?: string; error?: string } {
  const clientId = normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_ID, "GOOGLE_CLIENT_ID");
  if (!clientId) return { error: "GOOGLE_CLIENT_ID غير معيّن على الخادم" };
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: contactsRedirectUri(),
    response_type: "code",
    scope: CONTACTS_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: encodeScopedOAuthState("contacts", tenantSlug, requestHost),
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
}

function scheduleAfterResponse(task: () => Promise<void>): void {
  const run = async () => {
    try {
      await task();
    } catch {
      /* the task records its own terminal status */
    }
  };
  try {
    after(() => run());
  } catch {
    void run();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function peopleErrorMessage(status: number, json: { error?: { message?: string; status?: string } }): string {
  const message = json?.error?.message || "";
  const code = json?.error?.status || "";
  if (/people\.googleapis\.com|People API has not been used|accessNotConfigured|SERVICE_DISABLED/i.test(message)) {
    return "فعّل People API في Google Cloud Console ثم أعد المحاولة.";
  }
  if (status === 403 && /insufficient|permission/i.test(`${message} ${code}`)) {
    return "صلاحية جهات الاتصال غير ممنوحة. افصل الربط ثم أعد الموافقة على نطاق contacts.";
  }
  if (status === 429) return "تجاوزنا حد طلبات جوجل مؤقتاً. أعد المزامنة بعد قليل.";
  return (message || "تعذّرت مزامنة جهة الاتصال").slice(0, 300);
}

async function googleJson(
  token: string,
  url: string,
  init?: RequestInit,
  attempt = 0
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  if (pastSyncDeadline()) {
    return { ok: false, status: 408, json: { error: { message: "انتهت مهلة المزامنة" } } };
  }
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  const budgetLeft = syncDeadline.getStore() ? Math.max(1000, (syncDeadline.getStore() || 0) - Date.now()) : GOOGLE_FETCH_TIMEOUT_MS;
  const timeout = Math.min(GOOGLE_FETCH_TIMEOUT_MS, budgetLeft);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeout) });
  } catch {
    return { ok: false, status: 408, json: { error: { message: "انتهت مهلة طلب جوجل" } } };
  }
  if (isRetryableGoogleStatus(res.status) && attempt < 5 && !pastSyncDeadline()) {
    const retryAfter = Number(res.headers.get("retry-after"));
    const backoff =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(15000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
    const wait = Math.min(8000, backoff);
    await sleep(wait);
    return googleJson(token, url, init, attempt + 1);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, json };
}

async function loadSyncRow(db: Db, slug: string): Promise<{ row: SyncRow | null; missing: boolean; error?: string }> {
  const { data, error } = await db.from(SYNC_TABLE).select("*").eq("tenant_slug", slug).maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return { row: null, missing: true };
    return { row: null, missing: false, error: error.message };
  }
  return { row: (data as SyncRow | null) || null, missing: false };
}

async function logSync(
  slug: string,
  customerId: string | null,
  action: string,
  ok: boolean,
  message: string,
  options?: { updateStatus?: boolean }
): Promise<void> {
  const db = getServiceRoleDb();
  if (!db) return;
  const text = message.slice(0, 300);
  const now = new Date().toISOString();
  const inserted = await db.from(LOG_TABLE).insert({
    tenant_slug: slug,
    customer_id: customerId,
    action,
    ok,
    error_message: ok ? null : text,
  });
  if (inserted.error && !isMissingSchemaError(inserted.error)) {
    /* keep going; the settings row still records the latest error */
  }
  if (!ok && options?.updateStatus !== false) {
    await db
      .from(SYNC_TABLE)
      .update({ last_error: text, sync_status: "error", last_sync_at: now, updated_at: now })
      .eq("tenant_slug", slug);
  }
}

async function freshAccessToken(
  db: Db,
  slug: string,
  row: SyncRow
): Promise<{ token?: string; error?: string }> {
  const refreshToken = (row.refresh_token || "").trim();
  if (!refreshToken) return { error: "حساب جهات اتصال جوجل غير مربوط" };
  const stillValid =
    row.access_token &&
    row.token_expiry &&
    new Date(row.token_expiry).getTime() - Date.now() >= 60_000;
  if (stillValid && row.access_token) return { token: row.access_token };

  const clientId = normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_ID, "GOOGLE_CLIENT_ID");
  const clientSecret = normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_SECRET, "GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) return { error: "GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET غير معيّنين" };

  const refreshRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const tokenData = (await refreshRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!refreshRes.ok || !tokenData.access_token) {
    return { error: googleTokenError(tokenData) };
  }
  const expiry = new Date(Date.now() + (tokenData.expires_in || 3600) * 1000).toISOString();
  await db
    .from(SYNC_TABLE)
    .update({
      access_token: tokenData.access_token,
      token_expiry: expiry,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_slug", slug);
  return { token: tokenData.access_token };
}

async function resourceColumnReady(db: Db, slug: string): Promise<boolean> {
  const probe = await db
    .from("mken_customers")
    .select("google_contact_resource_name")
    .eq("tenant_slug", slug)
    .limit(1);
  return !isMissingSchemaError(probe.error);
}

async function ensureGroup(
  token: string,
  existing: string | null
): Promise<{ resourceName?: string; error?: string }> {
  if (existing) {
    const check = await googleJson(token, `https://people.googleapis.com/v1/${existing}`);
    if (check.ok) return { resourceName: existing };
  }
  const listed = await googleJson(token, "https://people.googleapis.com/v1/contactGroups?pageSize=200");
  if (!listed.ok && listed.status !== 404) {
    return { error: peopleErrorMessage(listed.status, listed.json as { error?: { message?: string; status?: string } }) };
  }
  const groups = (listed.json.contactGroups as Array<{ name?: string; resourceName?: string; groupType?: string }> | undefined) || [];
  const found = groups.find(
    (group) => group.name === CONTACTS_GROUP_NAME && group.groupType !== "SYSTEM_CONTACT_GROUP"
  );
  if (found?.resourceName) return { resourceName: found.resourceName };
  const created = await googleJson(token, "https://people.googleapis.com/v1/contactGroups", {
    method: "POST",
    body: JSON.stringify({ contactGroup: { name: CONTACTS_GROUP_NAME } }),
  });
  const resourceName = (created.json.resourceName as string | undefined) || "";
  if (!created.ok || !resourceName) {
    return { error: peopleErrorMessage(created.status, created.json as { error?: { message?: string; status?: string } }) };
  }
  return { resourceName };
}

async function searchGoogleContact(token: string, e164: string): Promise<{ resourceName?: string; error?: string }> {
  const url = new URL("https://people.googleapis.com/v1/people:searchContacts");
  url.searchParams.set("query", e164);
  url.searchParams.set("readMask", "names,phoneNumbers");
  url.searchParams.set("pageSize", "10");
  let result = await googleJson(token, url.toString());
  if (!result.ok) {
    return { error: peopleErrorMessage(result.status, result.json as { error?: { message?: string; status?: string } }) };
  }
  let matches = (result.json.results as Array<{ person?: { resourceName?: string; phoneNumbers?: Array<{ value?: string }> } }> | undefined) || [];
  if (!matches.length) {
    await sleep(400);
    result = await googleJson(token, url.toString());
    if (!result.ok) {
      return { error: peopleErrorMessage(result.status, result.json as { error?: { message?: string; status?: string } }) };
    }
    matches = (result.json.results as typeof matches) || [];
  }
  for (const item of matches) {
    const phones = item.person?.phoneNumbers || [];
    if (phones.some((phone) => normalizeSaudiE164(phone.value || "") === e164) && item.person?.resourceName) {
      return { resourceName: item.person.resourceName };
    }
  }
  return {};
}

async function listConnectionPhones(token: string): Promise<{ map: Map<string, string>; ok: boolean }> {
  const map = new Map<string, string>();
  let pageToken = "";
  let ok = true;
  for (let page = 0; page < 20; page += 1) {
    if (pastSyncDeadline()) {
      ok = false;
      break;
    }
    const url = new URL("https://people.googleapis.com/v1/people/me/connections");
    url.searchParams.set("personFields", "phoneNumbers,metadata");
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("sources", "READ_SOURCE_TYPE_CONTACT");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const listed = await googleJson(token, url.toString());
    if (!listed.ok) {
      ok = false;
      break;
    }
    const connections = (listed.json.connections as Array<{ resourceName?: string; phoneNumbers?: Array<{ value?: string }> }> | undefined) || [];
    for (const person of connections) {
      if (!person.resourceName) continue;
      for (const phone of person.phoneNumbers || []) {
        const e164 = normalizeSaudiE164(phone.value || "");
        if (e164 && !map.has(e164)) map.set(e164, person.resourceName);
      }
    }
    pageToken = String(listed.json.nextPageToken || "");
    if (!pageToken) break;
    await sleep(BATCH_PAUSE_MS);
  }
  return { map, ok };
}

async function updateGoogleContact(
  token: string,
  resourceName: string,
  contact: { name: string; phone: string; email?: string }
): Promise<{ resourceName?: string; error?: string; notFound?: boolean }> {
  const current = await googleJson(
    token,
    `https://people.googleapis.com/v1/${resourceName}?personFields=metadata,names,phoneNumbers,emailAddresses`
  );
  if (current.status === 404) return { notFound: true };
  if (!current.ok) {
    return { error: peopleErrorMessage(current.status, current.json as { error?: { message?: string; status?: string } }) };
  }
  const etag = String(current.json.etag || "");
  if (!etag) return { error: "جهة الاتصال في جوجل بلا etag" };
  const built = googlePersonBody(contact);
  const updated = await googleJson(
    token,
    `https://people.googleapis.com/v1/${resourceName}:updateContact?updatePersonFields=${encodeURIComponent(built.updateMask)}`,
    { method: "PATCH", body: JSON.stringify({ etag, ...built.person }) }
  );
  if (updated.status === 404) return { notFound: true };
  if (!updated.ok) {
    return { error: peopleErrorMessage(updated.status, updated.json as { error?: { message?: string; status?: string } }) };
  }
  return { resourceName: String(updated.json.resourceName || resourceName) };
}

async function createGoogleContact(
  token: string,
  groupResource: string,
  contact: { name: string; phone: string; email?: string }
): Promise<{ resourceName?: string; error?: string }> {
  const built = googlePersonBody(contact);
  const created = await googleJson(token, "https://people.googleapis.com/v1/people:createContact", {
    method: "POST",
    body: JSON.stringify({
      ...built.person,
      memberships: [{ contactGroupMembership: { contactGroupResourceName: groupResource } }],
    }),
  });
  const resourceName = String(created.json.resourceName || "");
  if (!created.ok || !resourceName) {
    return { error: peopleErrorMessage(created.status, created.json as { error?: { message?: string; status?: string } }) };
  }
  return { resourceName };
}

async function addToGroup(token: string, groupResource: string, resourceNames: string[]): Promise<void> {
  for (const chunk of chunkList(resourceNames.filter(Boolean), 200)) {
    const modified = await googleJson(token, `https://people.googleapis.com/v1/${groupResource}/members:modify`, {
      method: "POST",
      body: JSON.stringify({ resourceNamesToAdd: chunk }),
    });
    if (!modified.ok) {
      const message = peopleErrorMessage(modified.status, modified.json as { error?: { message?: string; status?: string } });
      if (!/already|duplicate|exists/i.test(message)) {
        /* membership failure is logged by the caller when the contact itself failed */
      }
    }
    await sleep(300);
  }
}

async function saveResourceName(db: Db, slug: string, customerId: string, resourceName: string, phone: string): Promise<boolean> {
  const now = new Date().toISOString();
  const updated = await db
    .from("mken_customers")
    .update({ google_contact_resource_name: resourceName, updated_at: now })
    .eq("tenant_slug", slug)
    .eq("id", customerId);
  if (isMissingSchemaError(updated.error)) return false;
  const variants = phoneLookupVariants(phone);
  if (variants.length) {
    await db
      .from("mken_customers")
      .update({ google_contact_resource_name: resourceName })
      .eq("tenant_slug", slug)
      .in("phone", variants)
      .is("google_contact_resource_name", null);
  }
  return true;
}

async function localResourceForPhone(db: Db, slug: string, phone: string): Promise<string | null> {
  const variants = phoneLookupVariants(phone);
  if (!variants.length) return null;
  const found = await db
    .from("mken_customers")
    .select("google_contact_resource_name")
    .eq("tenant_slug", slug)
    .in("phone", variants)
    .not("google_contact_resource_name", "is", null)
    .limit(1);
  if (found.error) return null;
  const name = (found.data?.[0] as { google_contact_resource_name?: string | null } | undefined)?.google_contact_resource_name;
  return name || null;
}

async function upsertOneContact(
  token: string,
  groupResource: string,
  contact: { name: string; phone: string; email?: string },
  knownResource: string | null,
  allowSearch: boolean
): Promise<{ resourceName?: string; error?: string }> {
  let resource = knownResource || "";
  if (resource) {
    const updated = await updateGoogleContact(token, resource, contact);
    if (updated.notFound) resource = "";
    else if (updated.error) return { error: updated.error };
    else resource = updated.resourceName || resource;
  }
  if (!resource && allowSearch) {
    const found = await searchGoogleContact(token, contact.phone);
    if (found.error) return { error: found.error };
    if (found.resourceName) {
      const updated = await updateGoogleContact(token, found.resourceName, contact);
      if (updated.error) return { error: updated.error };
      resource = updated.resourceName || found.resourceName;
    }
  }
  if (!resource) return createGoogleContact(token, groupResource, contact);
  await addToGroup(token, groupResource, [resource]);
  return { resourceName: resource };
}

async function prepareSync(
  slug: string
): Promise<{ db: Db; token: string; group: string; row: SyncRow } | { skip: string; detail?: string } | null> {
  const db = getServiceRoleDb();
  if (!db) return null;
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing) return { skip: "migration" };
  if (loaded.error) return { skip: loaded.error };
  const row = loaded.row;
  if (!row?.enabled) return { skip: "disabled" };
  if (!row.refresh_token) {
    const detail = "حساب جهات اتصال جوجل غير مربوط";
    await logSync(slug, null, "sync", false, detail);
    return { skip: "token", detail };
  }
  if (!(await resourceColumnReady(db, slug))) {
    const detail = "عمود google_contact_resource_name غير موجود. طبّق ترحيل قاعدة البيانات.";
    await logSync(slug, null, "sync", false, detail);
    return { skip: "column", detail };
  }
  const token = await freshAccessToken(db, slug, row);
  if (!token.token) {
    const detail = token.error || "تعذّر تجديد توكن جهات الاتصال";
    await logSync(slug, null, "sync", false, detail);
    return { skip: "token", detail };
  }
  const group = await ensureGroup(token.token, row.group_resource_name || null);
  if (!group.resourceName) {
    const detail = group.error || "تعذّر تجهيز مجموعة عملاء مكّن";
    await logSync(slug, null, "sync", false, detail);
    return { skip: "group", detail };
  }
  if (group.resourceName !== row.group_resource_name) {
    await db.from(SYNC_TABLE).update({ group_resource_name: group.resourceName, updated_at: new Date().toISOString() }).eq("tenant_slug", slug);
  }
  return { db, token: token.token, group: group.resourceName, row };
}

async function syncPreparedCustomer(
  prepared: { db: Db; token: string; group: string },
  slug: string,
  customer: { id: string; name: string; phone: string; email?: string },
  knownResource: string | null
): Promise<void> {
  const phone = normalizeSaudiE164(customer.phone);
  if (!phone) return;
  const local = knownResource || (await localResourceForPhone(prepared.db, slug, phone));
  const result = await upsertOneContact(
    prepared.token,
    prepared.group,
    { name: customer.name, phone, email: customer.email },
      local,
      true
    );
  if (result.error || !result.resourceName) {
    await logSync(slug, customer.id, "upsert", false, result.error || "تعذّرت مزامنة العميل");
    return;
  }
  const saved = await saveResourceName(prepared.db, slug, customer.id, result.resourceName, phone);
  if (!saved) {
    await logSync(slug, customer.id, "upsert", false, "تعذّر حفظ معرّف جهة الاتصال. طبّق ترحيل قاعدة البيانات.");
    return;
  }
  const now = new Date().toISOString();
  await prepared.db
    .from(SYNC_TABLE)
    .update({ sync_status: "done", last_error: null, last_sync_at: now, updated_at: now })
    .eq("tenant_slug", slug);
}

export function notifyCustomerContacts(input: {
  tenantSlug: string;
  name: string;
  phone: string;
  email?: string | null;
  customerId?: string | null;
  preserveExistingName?: boolean;
}): void {
  const slug = input.tenantSlug.trim().toLowerCase();
  if (!slug || !normalizeSaudiE164(input.phone)) return;
  scheduleAfterResponse(async () => {
    try {
      const db = getServiceRoleDb();
      if (!db) return;
      const saved = await findOrCreateCustomer(db, {
        tenantSlug: slug,
        name: input.name,
        phone: input.phone,
        email: input.email,
        id: input.customerId,
        preserveExistingName: input.preserveExistingName,
      });
      if (!saved) return;
      const prepared = await prepareSync(slug);
      if (!prepared || "skip" in prepared) return;
      await syncPreparedCustomer(prepared, slug, saved, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذّرت مزامنة العميل";
      await logSync(slug, input.customerId || null, "upsert", false, message);
    }
  });
}

async function loadCustomersWithResources(db: Db, slug: string): Promise<ExportCustomer[]> {
  const rows: ExportCustomer[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await db
      .from("mken_customers")
      .select("id, tenant_slug, name, phone, email, created_at, google_contact_resource_name")
      .eq("tenant_slug", slug)
      .order("created_at", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data?.length) break;
    for (const row of data) {
      const record = row as {
        id: string;
        tenant_slug?: string | null;
        name?: string | null;
        phone?: string | null;
        email?: string | null;
        created_at?: string | null;
        google_contact_resource_name?: string | null;
      };
      rows.push({
        id: record.id,
        tenantSlug: slug,
        name: record.name || "",
        phone: record.phone || "",
        email: record.email || "",
        createdAt: record.created_at || null,
        resourceName: record.google_contact_resource_name || null,
      });
    }
    if (data.length < pageSize) break;
  }
  return rows;
}

export async function backfillTenantContacts(slug: string): Promise<void> {
  const key = slug.trim().toLowerCase();
  await syncDeadline.run(Date.now() + SYNC_BUDGET_MS, () => runBackfill(key));
}

async function finalizeBackfill(slug: string, outcome: "done" | "partial" | "error", lastError: string | null): Promise<void> {
  const db = getServiceRoleDb();
  if (!db) return;
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing || !loaded.row) return;
  const now = new Date().toISOString();
  if (loaded.row.enabled === false) {
    if (loaded.row.sync_status === "running") {
      await db.from(SYNC_TABLE).update({ sync_status: "idle", updated_at: now }).eq("tenant_slug", slug);
    }
    return;
  }
  await db
    .from(SYNC_TABLE)
    .update({
      sync_status: outcome,
      last_error: lastError ? lastError.slice(0, 300) : null,
      last_sync_at: now,
      updated_at: now,
    })
    .eq("tenant_slug", slug);
}

async function runBackfill(key: string): Promise<void> {
  let outcome: "done" | "partial" | "error" = "done";
  let lastError: string | null = null;
  let seedError: string | null = null;
  try {
    const seeded = await backfillCustomersFromAppointments(key);
    if (seeded.error) {
      seedError = seeded.error;
      await logSync(key, null, "backfill", false, seedError, { updateStatus: false });
    }
    const prepared = await prepareSync(key);
    if (!prepared || "skip" in prepared) {
      const reason = !prepared ? "db" : prepared.skip;
      if (reason !== "disabled") {
        outcome = "error";
        lastError = (prepared && prepared.detail) || skipReasonMessage(reason);
        const alreadyLogged = reason === "column" || reason === "token" || reason === "group";
        if (!alreadyLogged) await logSync(key, null, "backfill", false, lastError, { updateStatus: false });
      }
      return;
    }
    const now = new Date().toISOString();
    await prepared.db.from(SYNC_TABLE).update({ sync_status: "running", last_error: null, updated_at: now }).eq("tenant_slug", key);
    const rows = await loadCustomersWithResources(prepared.db, key);
    const { contacts } = contactsForExport(rows, key, { scope: "all" });
    if (!contacts.length) {
      outcome = seedError ? "partial" : "done";
      lastError = seedError;
      return;
    }
    const listed = await listConnectionPhones(prepared.token);
    const googlePhones = listed.map;
    let failures = 0;
    const touched: string[] = [];
    const knownContacts: Array<{ id: string; name: string; phone: string; email?: string; resourceName: string }> = [];
    const freshContacts: Array<{ id: string; name: string; phone: string; email?: string }> = [];
    for (const contact of contacts) {
      if (!contact.id) continue;
      const known = contact.resourceName || googlePhones.get(contact.phone) || "";
      if (known) {
        knownContacts.push({
          id: contact.id,
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          resourceName: known,
        });
      } else {
        freshContacts.push({ id: contact.id, name: contact.name, phone: contact.phone, email: contact.email });
      }
    }

    const remember = async (id: string, phone: string, resourceName: string) => {
      const saved = await saveResourceName(prepared.db, key, id, resourceName, phone);
      if (!saved) {
        failures += 1;
        await logSync(key, id, "backfill", false, "تعذّر حفظ معرّف جهة الاتصال", { updateStatus: false });
        return;
      }
      touched.push(resourceName);
    };

    for (const chunk of chunkList(knownContacts, BATCH_SIZE)) {
      if (pastSyncDeadline()) {
        if (touched.length) await addToGroup(prepared.token, prepared.group, touched);
        outcome = "partial";
        lastError = "اكتملت دفعة. اضغط إعادة المزامنة لإكمال الباقي.";
        return;
      }
      const url = new URL("https://people.googleapis.com/v1/people:batchGet");
      url.searchParams.set("personFields", "metadata,names,phoneNumbers,emailAddresses");
      for (const contact of chunk) url.searchParams.append("resourceNames", contact.resourceName);
      const got = await googleJson(prepared.token, url.toString());
      if (!got.ok) {
        for (const contact of chunk) {
          failures += 1;
          await logSync(
            key,
            contact.id,
            "backfill",
            false,
            peopleErrorMessage(got.status, got.json as { error?: { message?: string; status?: string } }),
            { updateStatus: false }
          );
        }
        await sleep(BATCH_PAUSE_MS);
        continue;
      }
      const responses =
        (got.json.responses as Array<{ httpStatusCode?: number; person?: { resourceName?: string; etag?: string } }> | undefined) ||
        [];
      const etags = new Map<string, string>();
      for (const response of responses) {
        const name = response.person?.resourceName;
        const code = response.httpStatusCode || 200;
        if (name && response.person?.etag && code < 400) etags.set(name, response.person.etag);
      }
      const payload: Record<string, unknown> = {};
      const included: Array<(typeof chunk)[number]> = [];
      for (const contact of chunk) {
        const etag = etags.get(contact.resourceName);
        if (!etag) {
          freshContacts.push(contact);
          continue;
        }
        const built = googlePersonBody(contact);
        payload[contact.resourceName] = { etag, ...built.person };
        included.push(contact);
      }
      if (included.length) {
        const updated = await googleJson(prepared.token, "https://people.googleapis.com/v1/people:batchUpdateContacts", {
          method: "POST",
          body: JSON.stringify({
            contacts: payload,
            updateMask: "names,phoneNumbers",
            readMask: "metadata,names,phoneNumbers",
          }),
        });
        const updateResult =
          (updated.json.updateResult as Record<string, { httpStatusCode?: number; person?: { resourceName?: string } }> | undefined) ||
          {};
        for (const contact of included) {
          const item = updateResult[contact.resourceName];
          const status = item?.httpStatusCode || updated.status;
          const resourceName = item?.person?.resourceName || contact.resourceName;
          if (!updated.ok || status >= 400) {
            failures += 1;
            await logSync(
              key,
              contact.id,
              "backfill",
              false,
              peopleErrorMessage(status, updated.json as { error?: { message?: string; status?: string } }),
              { updateStatus: false }
            );
            continue;
          }
          await remember(contact.id, contact.phone, resourceName);
        }
      }
      await sleep(BATCH_PAUSE_MS);
    }

    for (const chunk of chunkList(freshContacts, BATCH_SIZE)) {
      if (pastSyncDeadline()) {
        if (touched.length) await addToGroup(prepared.token, prepared.group, touched);
        outcome = "partial";
        lastError = "اكتملت دفعة. اضغط إعادة المزامنة لإكمال الباقي.";
        return;
      }
      if (!listed.ok) {
        for (const contact of chunk) {
          if (pastSyncDeadline()) {
            if (touched.length) await addToGroup(prepared.token, prepared.group, touched);
            outcome = "partial";
            lastError = "اكتملت دفعة. اضغط إعادة المزامنة لإكمال الباقي.";
            return;
          }
          const result = await upsertOneContact(
            prepared.token,
            prepared.group,
            contact,
            null,
            true
          );
          if (result.error || !result.resourceName) {
            failures += 1;
            await logSync(key, contact.id, "backfill", false, result.error || "تعذّرت مزامنة العميل", { updateStatus: false });
            continue;
          }
          await remember(contact.id, contact.phone, result.resourceName);
        }
      } else {
        const created = await googleJson(prepared.token, "https://people.googleapis.com/v1/people:batchCreateContacts", {
          method: "POST",
          body: JSON.stringify({
            contacts: chunk.map((contact) => {
              const built = googlePersonBody(contact);
              return {
                contactPerson: {
                  ...built.person,
                  memberships: [{ contactGroupMembership: { contactGroupResourceName: prepared.group } }],
                },
              };
            }),
            readMask: "metadata,names,phoneNumbers",
          }),
        });
        const createdPeople =
          (created.json.createdPeople as Array<{ httpStatusCode?: number; person?: { resourceName?: string } }> | undefined) ||
          [];
        for (let index = 0; index < chunk.length; index += 1) {
          const contact = chunk[index];
          const item = createdPeople[index];
          const status = item?.httpStatusCode || created.status;
          if (!item?.person?.resourceName || status >= 400) {
            failures += 1;
            await logSync(
              key,
              contact.id,
              "backfill",
              false,
              peopleErrorMessage(status, created.json as { error?: { message?: string; status?: string } }),
              { updateStatus: false }
            );
            continue;
          }
          await remember(contact.id, contact.phone, item.person.resourceName);
        }
      }
      await sleep(BATCH_PAUSE_MS);
    }
    if (touched.length) await addToGroup(prepared.token, prepared.group, touched);
    outcome = backfillOutcome({
      contacts: contacts.length,
      failures,
      synced: touched.length,
      timedOut: false,
    });
    lastError =
      outcome === "done" ? null : `تعذّرت مزامنة ${failures} من العملاء. راجع السجل.`;
    if (outcome === "done" && seedError) {
      outcome = "partial";
      lastError = seedError;
    }
  } catch (error) {
    outcome = "error";
    lastError = error instanceof Error ? error.message : "توقفت المزامنة";
    try {
      await logSync(key, null, "backfill", false, lastError, { updateStatus: false });
    } catch {
      /* the finally block still closes the row */
    }
  } finally {
    try {
      await finalizeBackfill(key, outcome, lastError);
    } catch {
      /* a stuck running row becomes stale after 10 minutes */
    }
  }
}

export async function fetchContactsSyncStatus(slug: string): Promise<ContactsSyncPublicStatus> {
  const counts = await countTenantCustomers(slug);
  const db = getServiceRoleDb();
  if (!db) {
    return { ...toPublicContactsStatus(null, false), ...counts };
  }
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing) return { ...toPublicContactsStatus(null, false), ...counts };
  const recent = await db
    .from(LOG_TABLE)
    .select("created_at, customer_id, error_message")
    .eq("tenant_slug", slug)
    .eq("ok", false)
    .order("created_at", { ascending: false })
    .limit(8);
  const recentErrors = recent.error
    ? []
    : ((recent.data || []) as Array<{ created_at?: string; customer_id?: string | null; error_message?: string | null }>).map(
        (row) => ({
          at: row.created_at || "",
          customerId: row.customer_id || null,
          message: (row.error_message || "").slice(0, 300),
        })
      );
  return { ...toPublicContactsStatus(loaded.row, true, recentErrors), ...counts };
}

export async function completeContactsOAuth(slug: string, code: string): Promise<{ error?: string }> {
  const key = slug.trim().toLowerCase();
  const clientId = normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_ID, "GOOGLE_CLIENT_ID");
  const clientSecret = normalizeGoogleOAuthValue(process.env.GOOGLE_CLIENT_SECRET, "GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) return { error: "GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET غير معيّنين على الخادم" };
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم" };

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: contactsRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) return { error: googleTokenError(tokenData) };
  if (!tokenData.refresh_token) {
    await revokeGoogleOAuthToken(tokenData.access_token);
    return { error: "جوجل لم يُرجع رمز التحديث. أعد الربط ووافق على صلاحية جهات الاتصال." };
  }

  const now = new Date().toISOString();
  const expiry = new Date(Date.now() + (tokenData.expires_in || 3600) * 1000).toISOString();
  const existing = await loadSyncRow(db, key);
  if (existing.missing) {
    await revokeGoogleOAuthToken(tokenData.refresh_token);
    return { error: "جدول مزامنة جهات الاتصال غير مُنشأ. طبّق ترحيل قاعدة البيانات ثم أعد الربط." };
  }
  const saved = await db.from(SYNC_TABLE).upsert(
    {
      tenant_slug: key,
      enabled: true,
      refresh_token: tokenData.refresh_token,
      access_token: tokenData.access_token,
      token_expiry: expiry,
      sync_status: "running",
      last_error: null,
      consent_accepted_at: existing.row?.consent_accepted_at || now,
      updated_at: now,
    },
    { onConflict: "tenant_slug" }
  );
  if (saved.error) {
    await revokeGoogleOAuthToken(tokenData.refresh_token);
    if (isMissingSchemaError(saved.error)) {
      return { error: "جدول مزامنة جهات الاتصال غير مُنشأ. طبّق ترحيل قاعدة البيانات ثم أعد الربط." };
    }
    return { error: "تعذّر حفظ ربط جهات الاتصال" };
  }
  scheduleAfterResponse(() => backfillTenantContacts(key));
  return {};
}

export async function beginContactsConnect(
  slug: string,
  requestHost: string,
  consent: boolean
): Promise<{ url?: string; error?: string; status?: number }> {
  if (!consent) {
    return { error: "يلزم الموافقة على مشاركة أسماء العملاء وأرقامهم مع جهات اتصال جوجل", status: 400 };
  }
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing) {
    return { error: "طبّق ترحيل قاعدة البيانات قبل ربط جهات اتصال جوجل. التصدير اليدوي يعمل بدون هذا الترحيل.", status: 409 };
  }
  const built = buildContactsAuthUrl(slug, requestHost);
  if (built.error || !built.url) return { error: built.error || "تعذّر بدء الربط", status: 503 };
  return { url: built.url };
}

export async function setContactsSyncEnabled(
  slug: string,
  enabled: boolean,
  consent: boolean,
  requestHost: string
): Promise<{ error?: string; status?: number; url?: string; needsConnect?: boolean }> {
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing) {
    return { error: "المزامنة غير متاحة حتى يُطبَّق ترحيل قاعدة البيانات", status: 409 };
  }
  if (!enabled) {
    const { error } = await db
      .from(SYNC_TABLE)
      .update({ enabled: false, sync_status: "idle", updated_at: new Date().toISOString() })
      .eq("tenant_slug", slug);
    if (error && !isMissingSchemaError(error)) return { error: "تعذّر إيقاف المزامنة", status: 500 };
    return {};
  }
  if (!loaded.row?.refresh_token) {
    const connect = await beginContactsConnect(slug, requestHost, consent);
    return { ...connect, needsConnect: true };
  }
  if (!consent && !loaded.row.consent_accepted_at) {
    return { error: "يلزم الموافقة على مشاركة البيانات قبل تفعيل المزامنة", status: 400 };
  }
  if (
    loaded.row.enabled &&
    loaded.row.sync_status === "running" &&
    !isRunningStale(loaded.row.sync_status, loaded.row.updated_at)
  ) {
    return {};
  }
  const now = new Date().toISOString();
  const { error } = await db
    .from(SYNC_TABLE)
    .update({
      enabled: true,
      sync_status: "running",
      last_error: null,
      consent_accepted_at: loaded.row.consent_accepted_at || now,
      updated_at: now,
    })
    .eq("tenant_slug", slug);
  if (error) return { error: "تعذّر تفعيل المزامنة", status: 500 };
  scheduleAfterResponse(() => backfillTenantContacts(slug));
  return {};
}

export async function disconnectContacts(slug: string): Promise<{ error?: string; status?: number }> {
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };
  const loaded = await loadSyncRow(db, slug);
  if (loaded.missing) return { error: "لا يوجد ربط لفصله", status: 409 };
  await revokeGoogleOAuthToken(loaded.row?.refresh_token);
  await revokeGoogleOAuthToken(loaded.row?.access_token);
  const { error } = await db
    .from(SYNC_TABLE)
    .update({
      enabled: false,
      refresh_token: null,
      access_token: null,
      token_expiry: null,
      sync_status: "disconnected",
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_slug", slug);
  if (error && !isMissingSchemaError(error)) return { error: "تعذّر فصل الربط", status: 500 };
  return {};
}

export async function queueCustomerTouch(slug: string, customerId: string): Promise<{ error?: string; status?: number }> {
  const customer = await loadCustomerForTenant(slug, customerId);
  if (!customer) return { error: "العميل غير موجود في هذه المنشأة", status: 404 };
  notifyCustomerContacts({
    tenantSlug: slug,
    customerId: customer.id,
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
  });
  return {};
}

export function queueBackfill(slug: string): void {
  scheduleAfterResponse(() => backfillTenantContacts(slug));
}

export async function requestContactsBackfill(slug: string): Promise<{ error?: string; status?: number }> {
  const key = slug.trim().toLowerCase();
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };
  const loaded = await loadSyncRow(db, key);
  if (loaded.missing) {
    return { error: "المزامنة غير متاحة حتى يُطبَّق ترحيل قاعدة البيانات", status: 409 };
  }
  if (loaded.error) return { error: loaded.error, status: 500 };
  if (!loaded.row?.enabled || !loaded.row.refresh_token) {
    return { error: "فعّل المزامنة واربط حساب جهات اتصال جوجل أولاً", status: 400 };
  }
  if (loaded.row.sync_status === "running" && !isRunningStale(loaded.row.sync_status, loaded.row.updated_at)) {
    return { error: "المزامنة جارية الآن. إن توقفت أكثر من 10 دقائق يمكنك إعادتها.", status: 409 };
  }
  const now = new Date().toISOString();
  const { error } = await db
    .from(SYNC_TABLE)
    .update({ sync_status: "running", last_error: null, updated_at: now })
    .eq("tenant_slug", key);
  if (error) return { error: "تعذّر بدء المزامنة", status: 500 };
  scheduleAfterResponse(() => backfillTenantContacts(key));
  return {};
}
