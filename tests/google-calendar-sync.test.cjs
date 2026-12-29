#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "mkn-theme");
const THEME_SRC = path.join(THEME, "src");
const ts = require(path.join(THEME, "node_modules", "typescript"));

const MIGRATION_SQL = path.join(
  ROOT,
  "supabase",
  "migrations",
  "20261229100000_google_calendar_sync.sql"
);
const ROLLBACK_SQL = path.join(
  ROOT,
  "supabase",
  "migrations",
  "20261229100000_google_calendar_sync.rollback.sql"
);

// ---------------------------------------------------------------------------
// Minimal TypeScript module loader supporting `@/` path alias + mock overrides
// ---------------------------------------------------------------------------

function createTsLoader(mockOverrides = {}) {
  const cache = new Map();

  function resolveFile(basePath) {
    const candidates = [
      basePath,
      `${basePath}.ts`,
      `${basePath}.tsx`,
      path.join(basePath, "index.ts"),
      path.join(basePath, "index.tsx"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  }

  function loadTs(filePath) {
    const resolved = resolveFile(filePath);
    if (!resolved) throw new Error(`Cannot resolve TS file: ${filePath}`);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const src = fs.readFileSync(resolved, "utf8");
    const { outputText } = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: resolved,
    });
    const mod = { exports: {} };
    cache.set(resolved, mod);

    const localRequire = (spec) => {
      if (Object.prototype.hasOwnProperty.call(mockOverrides, spec)) {
        return mockOverrides[spec];
      }
      if (spec.startsWith("@/")) {
        const target = path.join(THEME_SRC, spec.slice(2));
        const tsFile = resolveFile(target);
        if (tsFile) return loadTs(tsFile);
      }
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(resolved), spec);
        const tsFile = resolveFile(target);
        if (tsFile) return loadTs(tsFile);
      }
      return require(spec);
    };

    const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
    fn(localRequire, mod, mod.exports, resolved, path.dirname(resolved));
    return mod.exports;
  }

  return loadTs;
}

// ---------------------------------------------------------------------------
// In-memory Supabase mock DB for testing sync, 410 recovery, webhook, cron,
// disconnect, and missing-table graceful fallback
// ---------------------------------------------------------------------------

function createMockDb(initialTables = {}, options = {}) {
  const tables = {
    cal_google_connections: [],
    cal_google_calendars: [],
    cal_google_events: [],
    cal_google_oauth_states: [],
    mken_tenant_domains: [],
    cal_appointments: [],
    cal_staff: [],
    ...initialTables,
  };
  const missingTables = new Set(options.missingTables || []);
  let seq = 1;

  function matchesFilters(row, filters) {
    for (const f of filters) {
      const val = row[f.col];
      if (f.op === "eq" && val !== f.val) return false;
      if (f.op === "neq" && val === f.val) return false;
      if (f.op === "is" && (val ?? null) !== f.val) return false;
      if (f.op === "in" && (!Array.isArray(f.val) || !f.val.includes(val))) return false;
      if (f.op === "lt" && !(Date.parse(val) < Date.parse(f.val))) return false;
      if (f.op === "gt" && !(Date.parse(val) > Date.parse(f.val))) return false;
    }
    return true;
  }

  return {
    tables,
    from(tableName) {
      const state = {
        op: "select",
        filters: [],
        payload: null,
        upsertConflict: null,
        orderBy: null,
        limitCount: null,
        singleMode: null,
      };

      const execute = () => {
        if (missingTables.has(tableName)) {
          return {
            data: null,
            error: {
              code: "42P01",
              message: `relation "public.${tableName}" does not exist`,
            },
          };
        }
        const rows = tables[tableName] || (tables[tableName] = []);

        if (state.op === "insert") {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const inserted = items.map((item) => {
            const copy = { id: item.id || randomUUID(), ...item };
            rows.push(copy);
            return { ...copy };
          });
          if (state.singleMode === "single" || state.singleMode === "maybeSingle") {
            return { data: inserted[0] || null, error: null };
          }
          return { data: inserted, error: null };
        }

        if (state.op === "upsert") {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const conflictCols = state.upsertConflict
            ? state.upsertConflict.split(",").map((s) => s.trim())
            : [];
          const out = [];
          for (const item of items) {
            const idx = conflictCols.length
              ? rows.findIndex((r) => conflictCols.every((c) => r[c] === item[c]))
              : -1;
            if (idx >= 0) {
              rows[idx] = { ...rows[idx], ...item };
              out.push({ ...rows[idx] });
            } else {
              const copy = { id: item.id || randomUUID(), ...item };
              rows.push(copy);
              out.push({ ...copy });
            }
          }
          return { data: out, error: null };
        }

        if (state.op === "update") {
          const updated = [];
          for (let i = 0; i < rows.length; i++) {
            if (matchesFilters(rows[i], state.filters)) {
              rows[i] = { ...rows[i], ...state.payload };
              updated.push({ ...rows[i] });
            }
          }
          if (state.singleMode === "maybeSingle" || state.singleMode === "single") {
            return { data: updated[0] || null, error: null };
          }
          return { data: updated, error: null };
        }

        if (state.op === "delete") {
          const remaining = [];
          const deleted = [];
          for (const r of rows) {
            if (matchesFilters(r, state.filters)) deleted.push(r);
            else remaining.push(r);
          }
          tables[tableName] = remaining;
          return { data: deleted, error: null };
        }

        let matched = rows.filter((r) => matchesFilters(r, state.filters)).map((r) => ({ ...r }));
        if (state.orderBy) {
          const { col, ascending } = state.orderBy;
          matched.sort((a, b) => {
            const av = a[col] ?? "";
            const bv = b[col] ?? "";
            if (av === bv) return 0;
            return ascending ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
          });
        }
        if (typeof state.limitCount === "number") {
          matched = matched.slice(0, state.limitCount);
        }
        if (state.singleMode === "maybeSingle" || state.singleMode === "single") {
          return { data: matched[0] || null, error: null };
        }
        return { data: matched, error: null };
      };

      const builder = {
        select() {
          if (state.op === "select") state.op = "select";
          return builder;
        },
        insert(payload) {
          state.op = "insert";
          state.payload = payload;
          return builder;
        },
        upsert(payload, opts = {}) {
          state.op = "upsert";
          state.payload = payload;
          state.upsertConflict = opts.onConflict || null;
          return builder;
        },
        update(payload) {
          state.op = "update";
          state.payload = payload;
          return builder;
        },
        delete() {
          state.op = "delete";
          return builder;
        },
        eq(col, val) {
          state.filters.push({ op: "eq", col, val });
          return builder;
        },
        neq(col, val) {
          state.filters.push({ op: "neq", col, val });
          return builder;
        },
        is(col, val) {
          state.filters.push({ op: "is", col, val });
          return builder;
        },
        in(col, val) {
          state.filters.push({ op: "in", col, val });
          return builder;
        },
        lt(col, val) {
          state.filters.push({ op: "lt", col, val });
          return builder;
        },
        gt(col, val) {
          state.filters.push({ op: "gt", col, val });
          return builder;
        },
        order(col, opts = {}) {
          state.orderBy = { col, ascending: opts.ascending !== false };
          return builder;
        },
        limit(n) {
          state.limitCount = n;
          return builder;
        },
        maybeSingle() {
          state.singleMode = "maybeSingle";
          return Promise.resolve(execute());
        },
        single() {
          state.singleMode = "single";
          return Promise.resolve(execute());
        },
        then(resolve, reject) {
          return Promise.resolve(execute()).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

// ---------------------------------------------------------------------------
// Minimal `next/server` NextResponse mock for route handler integration tests
// ---------------------------------------------------------------------------

function createNextServerMock() {
  function formatSetCookie(name, value, opts = {}) {
    const parts = [`${name}=${encodeURIComponent(String(value ?? ""))}`];
    if (opts.path) parts.push(`Path=${opts.path}`);
    if (typeof opts.maxAge === "number") parts.push(`Max-Age=${opts.maxAge}`);
    if (opts.httpOnly) parts.push("HttpOnly");
    if (opts.secure) parts.push("Secure");
    if (opts.sameSite) {
      const s = String(opts.sameSite).toLowerCase();
      parts.push(`SameSite=${s === "lax" ? "Lax" : s === "strict" ? "Strict" : "None"}`);
    }
    if (opts.domain) parts.push(`Domain=${opts.domain}`);
    return parts.join("; ");
  }

  class MockNextResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status ?? 200;
      this.headers = new Headers(init.headers || {});
      this._setCookies = [];
      this.cookies = {
        set: (name, value, opts = {}) => {
          const serialized = formatSetCookie(name, value, opts);
          this._setCookies.push({ name, value: String(value ?? ""), opts, raw: serialized });
          this.headers.append("set-cookie", serialized);
        },
      };
    }

    async json() {
      return typeof this._body === "string" ? JSON.parse(this._body) : this._body;
    }

    static json(data, init = {}) {
      const headers = new Headers(init.headers || {});
      if (!headers.has("content-type")) headers.set("content-type", "application/json");
      return new MockNextResponse(JSON.stringify(data), { ...init, headers });
    }

    static redirect(url, status = 307) {
      const headers = new Headers({ location: typeof url === "string" ? url : url.toString() });
      return new MockNextResponse(null, { status, headers });
    }
  }

  return { NextResponse: MockNextResponse };
}

function buildOAuthRouteHarness({ db, scopeResolver }) {
  const nextServer = createNextServerMock();
  const loader = createTsLoader({
    "next/server": nextServer,
    "@/lib/mken/tenant": {
      canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
      getServiceRoleDb: () => db,
    },
    "@/lib/mken/saas-guard": {
      gatedTenantScope: async (req, feature) => scopeResolver(req, feature),
    },
  });
  return {
    googleRoute: loader(path.join(THEME_SRC, "app", "api", "calendar", "google", "route.ts")),
    callbackRoute: loader(path.join(THEME_SRC, "app", "api", "google-calendar", "callback", "route.ts")),
    completeRoute: loader(path.join(THEME_SRC, "app", "api", "calendar", "google", "complete", "route.ts")),
    gcalMod: loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts")),
    oauthMod: loader(path.join(THEME_SRC, "lib", "mken", "google-oauth.ts")),
  };
}

function withGcalOAuthEnv(fn) {
  const keys = [
    "TOKEN_ENCRYPTION_KEY",
    "ADMIN_SESSION_SECRET",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "NEXT_PUBLIC_SITE_URL",
    "GOOGLE_CALENDAR_REDIRECT_URI",
  ];
  const prev = {};
  for (const k of keys) prev[k] = process.env[k];
  process.env.TOKEN_ENCRYPTION_KEY = "unit-test-encryption-key-for-gcal-sync";
  process.env.ADMIN_SESSION_SECRET = "unit-test-admin-session-secret-for-gcal";
  process.env.GOOGLE_CLIENT_ID = "unit-gcal-client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "unit-gcal-client-secret";
  process.env.NEXT_PUBLIC_SITE_URL = "https://www.mken.live";
  delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of keys) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    });
}

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✕ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function main() {
  console.log("=== Mken Google Calendar Read-Only Sync Test Suite ===");

  const pureLoader = createTsLoader();
  const syncMod = pureLoader(path.join(THEME_SRC, "lib", "calendar", "google-calendar-sync.ts"));
  const engineMod = pureLoader(path.join(THEME_SRC, "lib", "calendar", "engine.ts"));
  const secretsMod = pureLoader(path.join(THEME_SRC, "lib", "mken", "tenant-secrets.ts"));

  // -------------------------------------------------------------------------
  // 1. OAuth URL scopes, redirect URI, signed state verification/expiry
  // -------------------------------------------------------------------------

  await test("OAuth URL enforces narrowest read-only scopes and offline consent params", () => {
    const uri = syncMod.buildGcalRedirectUri({ NEXT_PUBLIC_SITE_URL: "https://mken.live" });
    assert.equal(uri, "https://www.mken.live/api/google-calendar/callback");

    const explicitUri = syncMod.buildGcalRedirectUri({
      GOOGLE_CALENDAR_REDIRECT_URI: "https://mken.live/api/google-calendar/callback",
      NEXT_PUBLIC_SITE_URL: "https://other.example",
    });
    assert.equal(explicitUri, "https://www.mken.live/api/google-calendar/callback");

    const defaultUri = syncMod.buildGcalRedirectUri({});
    assert.equal(defaultUri, "https://www.mken.live/api/google-calendar/callback");

    const authUrl = new URL(
      syncMod.buildGcalAuthUrl({
        clientId: "cid-123.apps.googleusercontent.com",
        redirectUri: uri,
        state: "signed-state-sample",
      })
    );
    assert.equal(authUrl.origin + authUrl.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(authUrl.searchParams.get("client_id"), "cid-123.apps.googleusercontent.com");
    assert.equal(authUrl.searchParams.get("redirect_uri"), uri);
    assert.equal(authUrl.searchParams.get("response_type"), "code");
    assert.equal(authUrl.searchParams.get("access_type"), "offline");
    assert.equal(authUrl.searchParams.get("prompt"), "consent");
    assert.equal(authUrl.searchParams.get("include_granted_scopes"), "false");
    const scopes = authUrl.searchParams.get("scope").split(" ");
    assert.deepEqual(scopes, [
      "https://www.googleapis.com/auth/calendar.events.owned.readonly",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ]);
  });

  await test("signed HMAC state encodes flowId/tenant/host, verifies timing-safe, rejects tamper, legacy v1 & expiry", () => {
    const signingKey = "test-hmac-signing-key-for-gcal-unit";
    const now = 1_800_000_000_000;
    const flowId = syncMod.generateGcalFlowId();

    const signedState = syncMod.encodeGcalState({
      flowId,
      tenantSlug: "LawFirm",
      returnHost: "lawfirm.mken.live",
      secret: signingKey,
      now,
    });
    const parsed = syncMod.parseGcalState(signedState, signingKey, now + 5 * 60_000);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.flowId, flowId);
    assert.equal(parsed.tenantSlug, "lawfirm");
    assert.equal(parsed.returnHost, "lawfirm.mken.live");

    // Expired after 20 min
    const expired = syncMod.parseGcalState(signedState, signingKey, now + 21 * 60_000);
    assert.equal(expired.error, "expired");

    // Wrong signing key
    const wrongKey = syncMod.parseGcalState(signedState, "wrong-key", now + 1000);
    assert.equal(wrongKey.error, "invalid");

    // Tampered payload
    const rawDecoded = Buffer.from(signedState, "base64url").toString("utf8");
    const tampered = Buffer.from(rawDecoded.replace("lawfirm", "other"), "utf8").toString("base64url");
    assert.equal(syncMod.parseGcalState(tampered, signingKey, now + 1000).error, "invalid");

    // Legacy v1 purpose ("gcal|...") rejected
    const legacyState = Buffer.from(rawDecoded.replace(/^gcal2\|/, "gcal|"), "utf8").toString("base64url");
    assert.equal(syncMod.parseGcalState(legacyState, signingKey, now + 1000).error, "invalid");

    // Missing state
    assert.equal(syncMod.parseGcalState("", signingKey, now).error, "missing");

    // Nonce hash & initiator identity helpers
    const nonce = syncMod.generateGcalOAuthNonce();
    const hash = syncMod.hashGcalOAuthNonce(nonce);
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(syncMod.verifyGcalOAuthNonceHash(nonce, hash), true);
    assert.equal(syncMod.verifyGcalOAuthNonceHash("wrong-nonce", hash), false);
    assert.equal(syncMod.verifyGcalOAuthNonceHash("", hash), false);

    const idA = syncMod.deriveGcalInitiatorIdentity({ email: "Owner@Firm.sa", role: "client", clientSlug: "firm" });
    const idB = syncMod.deriveGcalInitiatorIdentity({ email: "other@firm.sa", role: "client", clientSlug: "firm" });
    const idSuper = syncMod.deriveGcalInitiatorIdentity({ email: "owner@firm.sa", role: "super" });
    assert.ok(idA);
    assert.notEqual(idA, idB);
    assert.notEqual(idA, idSuper);
    assert.equal(syncMod.deriveGcalInitiatorIdentity(null), null);
  });

  // -------------------------------------------------------------------------
  // 1b. Hardened OAuth flow binding integration tests
  // -------------------------------------------------------------------------

  await test("OAuth binding happy path: start -> callback forward (no exchange) -> complete consumes atomically before token exchange", async () => {
    await withGcalOAuthEnv(async () => {
      const staffUuid = "11111111-1111-4111-8111-111111111111";
      const db = createMockDb({
        cal_staff: [{ id: staffUuid, tenant_id: "lawfirm", name: "Lawyer One" }],
      });
      const currentSession = { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" };
      const { googleRoute, callbackRoute, completeRoute } = buildOAuthRouteHarness({
        db,
        scopeResolver: () => ({ slug: "lawfirm", session: currentSession }),
      });

      let tokenExchangeCalls = 0;
      let consumedBeforeExchange = false;
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("oauth2.googleapis.com/token")) {
          tokenExchangeCalls++;
          consumedBeforeExchange = Boolean(db.tables.cal_google_oauth_states[0]?.consumed_at);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              access_token: "gcal-access-tok",
              refresh_token: "gcal-refresh-tok",
              expires_in: 3600,
              scope: syncMod.GCAL_SCOPES.join(" "),
            }),
            text: async () => "{}",
          };
        }
        if (u.includes("/users/me/calendarList")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                items: [{ id: "lawyer@lawfirm.sa", summary: "Lawyer Primary", primary: true }],
              }),
          };
        }
        if (u.includes("/events/watch")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({ resourceId: "res-1", expiration: String(Date.now() + 86400_000) }),
          };
        }
        if (u.includes("/events?")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ items: [], nextSyncToken: "sync-v1" }),
          };
        }
        throw new Error(`Unexpected fetch URL: ${u}`);
      };

      try {
        // 1. Initiate OAuth flow
        const startReq = new Request("https://www.mken.live/api/calendar/google?client=lawfirm", {
          method: "POST",
          headers: { "content-type": "application/json", host: "www.mken.live" },
          body: JSON.stringify({ action: "connect", staffId: staffUuid }),
        });
        const startRes = await googleRoute.POST(startReq);
        assert.equal(startRes.status, 200);
        assert.equal(startRes.headers.get("cache-control"), "no-store");
        const startBody = await startRes.json();
        assert.equal(startBody.success, true);

        const authUrl = new URL(startBody.url);
        assert.equal(authUrl.searchParams.get("redirect_uri"), "https://www.mken.live/api/google-calendar/callback");
        const state = authUrl.searchParams.get("state");
        assert.ok(state);

        // Verify browser nonce cookie attributes and hashed server-side row
        const nonceCookie = startRes._setCookies.find((c) => c.name === syncMod.GCAL_OAUTH_NONCE_COOKIE);
        assert.ok(nonceCookie, "connect must set mken_gcal_oauth_nonce cookie");
        assert.equal(nonceCookie.opts.httpOnly, true);
        assert.equal(nonceCookie.opts.sameSite, "lax");
        assert.equal(nonceCookie.opts.secure, true);
        assert.equal(nonceCookie.opts.path, "/api/calendar/google");
        assert.equal(nonceCookie.opts.maxAge, syncMod.GCAL_STATE_TTL_SECONDS);

        assert.equal(db.tables.cal_google_oauth_states.length, 1);
        const stateRow = db.tables.cal_google_oauth_states[0];
        assert.equal(stateRow.tenant_slug, "lawfirm");
        assert.equal(stateRow.staff_id, staffUuid);
        assert.equal(stateRow.return_host, "www.mken.live");
        assert.equal(stateRow.consumed_at, null);
        assert.notEqual(stateRow.nonce_hash, nonceCookie.value, "raw nonce must never be stored in DB");
        assert.equal(stateRow.nonce_hash, syncMod.hashGcalOAuthNonce(nonceCookie.value));

        // 2. Callback on www.mken.live forwards ONLY (no token exchange)
        const cbReq = new Request(
          `https://www.mken.live/api/google-calendar/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
          { headers: { host: "www.mken.live" } }
        );
        const cbRes = await callbackRoute.GET(cbReq);
        assert.equal(cbRes.status, 302);
        assert.equal(cbRes.headers.get("cache-control"), "no-store");
        assert.equal(tokenExchangeCalls, 0, "callback must never exchange OAuth code");
        assert.equal(db.tables.cal_google_connections.length, 0);
        assert.equal(db.tables.cal_google_oauth_states[0].consumed_at, null);

        const forwardUrl = new URL(cbRes.headers.get("location"));
        assert.equal(forwardUrl.origin, "https://www.mken.live");
        assert.equal(forwardUrl.pathname, "/api/calendar/google/complete");
        assert.equal(forwardUrl.searchParams.get("code"), "auth-code-123");
        assert.equal(forwardUrl.searchParams.get("state"), state);

        // 3. Complete on originating host with matching session + nonce cookie
        const completeReq = new Request(forwardUrl.toString(), {
          headers: {
            host: "www.mken.live",
            cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonceCookie.value)}`,
          },
        });
        const completeRes = await completeRoute.GET(completeReq);
        assert.equal(completeRes.status, 302);
        assert.equal(completeRes.headers.get("cache-control"), "no-store");
        assert.equal(tokenExchangeCalls, 1);
        assert.equal(consumedBeforeExchange, true, "state row must be atomically consumed BEFORE token exchange");
        assert.ok(db.tables.cal_google_oauth_states[0].consumed_at);
        assert.equal(db.tables.cal_google_connections.length, 1);
        assert.equal(db.tables.cal_google_connections[0].tenant_id, "lawfirm");
        assert.equal(db.tables.cal_google_connections[0].staff_id, staffUuid);

        const clearedCookie = completeRes._setCookies.find((c) => c.name === syncMod.GCAL_OAUTH_NONCE_COOKIE);
        assert.ok(clearedCookie, "complete must clear mken_gcal_oauth_nonce cookie");
        assert.equal(clearedCookie.opts.maxAge, 0);
        assert.equal(clearedCookie.opts.path, "/api/calendar/google");

        const doneUrl = new URL(completeRes.headers.get("location"));
        assert.equal(doneUrl.origin, "https://www.mken.live");
        assert.equal(doneUrl.pathname, "/admin/calendar");
        assert.equal(doneUrl.searchParams.get("client"), "lawfirm");
        assert.equal(doneUrl.searchParams.get("gcal_connect"), "success");
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  await test("OAuth binding supports super-admin on www.mken.live, subdomain handoff, custom domain handoff, and localhost", async () => {
    await withGcalOAuthEnv(async () => {
      const scenarios = [
        {
          label: "super-admin on www.mken.live",
          slug: "lawfirm",
          originHost: "www.mken.live",
          expectedOrigin: "https://www.mken.live",
          expectSecure: true,
          session: { email: "super@mken.live", role: "super" },
        },
        {
          label: "tenant subdomain",
          slug: "lawfirm",
          originHost: "lawfirm.mken.live",
          expectedOrigin: "https://lawfirm.mken.live",
          expectSecure: true,
          session: { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
        },
        {
          label: "known custom domain (rewa.care)",
          slug: "rewa",
          originHost: "rewa.care",
          expectedOrigin: "https://rewa.care",
          expectSecure: true,
          session: { email: "owner@rewa.care", role: "client", clientSlug: "rewa" },
        },
        {
          label: "DB active custom domain",
          slug: "clinic",
          originHost: "clinic.example.sa",
          expectedOrigin: "https://clinic.example.sa",
          expectSecure: true,
          session: { email: "owner@clinic.example.sa", role: "client", clientSlug: "clinic" },
          customDomains: [{ tenant_slug: "clinic", hostname: "clinic.example.sa", status: "active" }],
        },
        {
          label: "localhost HTTP dev",
          slug: "lawfirm",
          originHost: "localhost:3000",
          expectedOrigin: "http://localhost",
          expectSecure: false,
          session: { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
        },
      ];

      for (const sc of scenarios) {
        const db = createMockDb({
          mken_tenant_domains: sc.customDomains || [],
        });
        const { googleRoute, callbackRoute, completeRoute } = buildOAuthRouteHarness({
          db,
          scopeResolver: (req) => {
            // Simulate super-admin requiring ?client= on platform host
            if (sc.session.role === "super") {
              const clientParam = new URL(req.url).searchParams.get("client");
              if (!clientParam) return { status: 400, message: "missing client" };
              return { slug: clientParam, session: sc.session };
            }
            return { slug: sc.slug, session: sc.session };
          },
        });

        let exchanges = 0;
        const origFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
          const u = String(url);
          if (u.includes("oauth2.googleapis.com/token")) {
            exchanges++;
            return {
              ok: true,
              status: 200,
              json: async () => ({
                access_token: "at",
                refresh_token: "rt",
                expires_in: 3600,
                scope: syncMod.GCAL_SCOPES.join(" "),
              }),
              text: async () => "{}",
            };
          }
          if (u.includes("/users/me/calendarList")) {
            return { ok: true, status: 200, text: async () => JSON.stringify({ items: [] }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify({ items: [] }) };
        };

        try {
          const startProto = sc.expectSecure ? "https" : "http";
          const startRes = await googleRoute.POST(
            new Request(`${startProto}://${sc.originHost}/api/calendar/google?client=${sc.slug}`, {
              method: "POST",
              headers: { "content-type": "application/json", host: sc.originHost },
              body: JSON.stringify({ action: "connect" }),
            })
          );
          assert.equal(startRes.status, 200, sc.label);
          const nonceCookie = startRes._setCookies.find((c) => c.name === syncMod.GCAL_OAUTH_NONCE_COOKIE);
          assert.equal(nonceCookie.opts.secure, sc.expectSecure, sc.label);
          const state = new URL((await startRes.json()).url).searchParams.get("state");

          // Callback always arrives at www.mken.live and forwards without exchanging code
          const cbRes = await callbackRoute.GET(
            new Request(
              `https://www.mken.live/api/google-calendar/callback?code=c-${sc.slug}&state=${encodeURIComponent(state)}`,
              { headers: { host: "www.mken.live" } }
            )
          );
          assert.equal(cbRes.status, 302, sc.label);
          assert.equal(cbRes.headers.get("cache-control"), "no-store", sc.label);
          assert.equal(exchanges, 0, `${sc.label}: callback must not exchange code`);

          const forwardUrl = new URL(cbRes.headers.get("location"));
          assert.equal(forwardUrl.origin, sc.expectedOrigin, sc.label);
          assert.equal(forwardUrl.pathname, "/api/calendar/google/complete", sc.label);

          // Complete on originating host
          const completeRes = await completeRoute.GET(
            new Request(forwardUrl.toString(), {
              headers: {
                host: sc.originHost,
                cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonceCookie.value)}`,
              },
            })
          );
          assert.equal(completeRes.status, 302, sc.label);
          assert.equal(exchanges, 1, sc.label);
          const doneUrl = new URL(completeRes.headers.get("location"));
          assert.equal(doneUrl.origin, sc.expectedOrigin, sc.label);
          assert.equal(doneUrl.searchParams.get("gcal_connect"), "success", sc.label);
        } finally {
          globalThis.fetch = origFetch;
        }
      }
    });
  });

  await test("OAuth binding rejects foreign browser, missing/different session, different tenant, wrong host, replay, and expired state without exchanging code", async () => {
    await withGcalOAuthEnv(async () => {
      const db = createMockDb();
      let activeScope = {
        slug: "lawfirm",
        session: { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
      };
      const { googleRoute, completeRoute } = buildOAuthRouteHarness({
        db,
        scopeResolver: () => activeScope,
      });

      let tokenExchanges = 0;
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("oauth2.googleapis.com/token")) {
          tokenExchanges++;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              access_token: "at",
              refresh_token: "rt",
              expires_in: 3600,
              scope: syncMod.GCAL_SCOPES.join(" "),
            }),
            text: async () => "{}",
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ items: [] }) };
      };

      try {
        const startRes = await googleRoute.POST(
          new Request("https://lawfirm.mken.live/api/calendar/google", {
            method: "POST",
            headers: { "content-type": "application/json", host: "lawfirm.mken.live" },
            body: JSON.stringify({ action: "connect" }),
          })
        );
        const nonce = startRes._setCookies.find((c) => c.name === syncMod.GCAL_OAUTH_NONCE_COOKIE).value;
        const state = new URL((await startRes.json()).url).searchParams.get("state");
        const completeUrl = `https://lawfirm.mken.live/api/calendar/google/complete?code=code-1&state=${encodeURIComponent(state)}`;

        // 1. Foreign browser — missing cookie
        const missingCookieRes = await completeRoute.GET(
          new Request(completeUrl, { headers: { host: "lawfirm.mken.live" } })
        );
        assert.equal(missingCookieRes.status, 302);
        assert.equal(missingCookieRes.headers.get("cache-control"), "no-store");
        assert.equal(new URL(missingCookieRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 2. Foreign browser — wrong nonce cookie
        const wrongCookieRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=forged-other-browser-nonce`,
            },
          })
        );
        assert.equal(new URL(wrongCookieRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 3. Missing session
        activeScope = { status: 401, message: "unauthenticated" };
        const noSessionRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
            },
          })
        );
        assert.equal(new URL(noSessionRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 4. Different logged-in user in same tenant
        activeScope = {
          slug: "lawfirm",
          session: { email: "colleague@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
        };
        const diffUserRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
            },
          })
        );
        assert.equal(new URL(diffUserRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 5. Different tenant
        activeScope = {
          slug: "otherfirm",
          session: { email: "owner@otherfirm.sa", role: "client", clientSlug: "otherfirm" },
        };
        const diffTenantRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
            },
          })
        );
        assert.equal(new URL(diffTenantRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 6. Wrong completion host (www.mken.live instead of lawfirm.mken.live)
        activeScope = {
          slug: "lawfirm",
          session: { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
        };
        const wrongHostRes = await completeRoute.GET(
          new Request(
            `https://www.mken.live/api/calendar/google/complete?code=code-1&state=${encodeURIComponent(state)}`,
            {
              headers: {
                host: "www.mken.live",
                cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
              },
            }
          )
        );
        assert.equal(new URL(wrongHostRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 0);

        // 7. Legitimate completion succeeds (1st use)
        const okRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
            },
          })
        );
        assert.equal(new URL(okRes.headers.get("location")).searchParams.get("gcal_connect"), "success");
        assert.equal(tokenExchanges, 1);

        // 8. Replay attack with identical state, code, session, and saved cookie -> rejected
        const replayRes = await completeRoute.GET(
          new Request(completeUrl, {
            headers: {
              host: "lawfirm.mken.live",
              cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
            },
          })
        );
        assert.equal(replayRes.status, 302);
        assert.equal(replayRes.headers.get("cache-control"), "no-store");
        assert.equal(new URL(replayRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 1, "replay must never trigger a second token exchange");

        // 9. Expired server-side row -> rejected even if HMAC state has not expired
        const startRes2 = await googleRoute.POST(
          new Request("https://lawfirm.mken.live/api/calendar/google", {
            method: "POST",
            headers: { "content-type": "application/json", host: "lawfirm.mken.live" },
            body: JSON.stringify({ action: "connect" }),
          })
        );
        const nonce2 = startRes2._setCookies.find((c) => c.name === syncMod.GCAL_OAUTH_NONCE_COOKIE).value;
        const state2 = new URL((await startRes2.json()).url).searchParams.get("state");
        db.tables.cal_google_oauth_states[1].expires_at = new Date(Date.now() - 5_000).toISOString();

        const expiredRowRes = await completeRoute.GET(
          new Request(
            `https://lawfirm.mken.live/api/calendar/google/complete?code=code-2&state=${encodeURIComponent(state2)}`,
            {
              headers: {
                host: "lawfirm.mken.live",
                cookie: `${syncMod.GCAL_OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce2)}`,
              },
            }
          )
        );
        assert.equal(new URL(expiredRowRes.headers.get("location")).searchParams.get("gcal_connect"), "error");
        assert.equal(tokenExchanges, 1, "expired state row must not exchange code");
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  await test("OAuth binding prevents open redirects for arbitrary, cross-tenant, and URL-smuggled returnHost values", async () => {
    await withGcalOAuthEnv(async () => {
      const db = createMockDb();
      const { googleRoute, callbackRoute, completeRoute, oauthMod } = buildOAuthRouteHarness({
        db,
        scopeResolver: () => ({
          slug: "lawfirm",
          session: { email: "owner@lawfirm.sa", role: "client", clientSlug: "lawfirm" },
        }),
      });

      const maliciousHosts = [
        "evil.example.com",
        "otherfirm.mken.live",
        "rewa.care", // belongs to rewa, not lawfirm
        "lawfirm.evil.com/.mken.live",
        "evil.com/.vercel.app",
        "evil.com@www.mken.live",
        "https://evil.com",
        "lawfirm.evil.mken.live",
      ];
      for (const badHost of maliciousHosts) {
        assert.equal(
          oauthMod.gbpReturnHost(badHost, "lawfirm"),
          "www.mken.live",
          `gbpReturnHost must reject untrusted host: ${badHost}`
        );
      }

      // Spoofed X-Forwarded-Host during initiation must be normalized to www.mken.live
      const startRes = await googleRoute.POST(
        new Request("https://www.mken.live/api/calendar/google", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "www.mken.live",
            "x-forwarded-host": "evil.example.com",
          },
          body: JSON.stringify({ action: "connect" }),
        })
      );
      assert.equal(startRes.status, 200);
      assert.equal(db.tables.cal_google_oauth_states[0].return_host, "www.mken.live");

      // Even a validly signed state carrying an untrusted returnHost must never redirect there
      const forgedSignedState = syncMod.encodeGcalState({
        flowId: syncMod.generateGcalFlowId(),
        tenantSlug: "lawfirm",
        returnHost: "evil.example.com",
        secret: process.env.ADMIN_SESSION_SECRET,
      });

      const cbRes = await callbackRoute.GET(
        new Request(
          `https://www.mken.live/api/google-calendar/callback?code=c-1&state=${encodeURIComponent(forgedSignedState)}`,
          { headers: { host: "www.mken.live" } }
        )
      );
      assert.equal(cbRes.status, 302);
      assert.equal(cbRes.headers.get("cache-control"), "no-store");
      const cbLoc = new URL(cbRes.headers.get("location"));
      assert.equal(cbLoc.hostname, "www.mken.live");
      assert.notEqual(cbLoc.hostname, "evil.example.com");

      // Callback with tampered/malformed state or Google error never redirects to untrusted host
      const badStateCb = await callbackRoute.GET(
        new Request("https://www.mken.live/api/google-calendar/callback?code=c-1&state=tampered-state", {
          headers: { host: "www.mken.live", "x-forwarded-host": "evil.example.com" },
        })
      );
      assert.equal(badStateCb.status, 302);
      assert.equal(badStateCb.headers.get("cache-control"), "no-store");
      const badLoc = new URL(badStateCb.headers.get("location"));
      assert.equal(badLoc.hostname, "www.mken.live");
      assert.equal(badLoc.pathname, "/admin/calendar");
      assert.equal(badLoc.searchParams.get("gcal_connect"), "error");

      // Complete endpoint with untrusted state returnHost also never redirects to evil.example.com
      const badComplete = await completeRoute.GET(
        new Request(
          `https://www.mken.live/api/calendar/google/complete?code=c-1&state=${encodeURIComponent(forgedSignedState)}`,
          { headers: { host: "www.mken.live" } }
        )
      );
      assert.equal(badComplete.status, 302);
      assert.equal(badComplete.headers.get("cache-control"), "no-store");
      const badCompleteLoc = new URL(badComplete.headers.get("location"));
      assert.equal(badCompleteLoc.hostname, "www.mken.live");
      assert.equal(badCompleteLoc.searchParams.get("gcal_connect"), "error");
    });
  });

  // -------------------------------------------------------------------------
  // 2. Event normalization (timed, all-day, recurring, cancelled, busy/free)
  // -------------------------------------------------------------------------

  await test("event normalization handles timed, all-day (Asia/Riyadh), recurring, cancellations, and busy/free", () => {
    // Timed event
    const timed = syncMod.normalizeGoogleEvent({
      id: "evt-timed-1",
      status: "confirmed",
      summary: "جلسة محكمة تجارية",
      transparency: "opaque",
      visibility: "default",
      etag: '"etag-1"',
      updated: "2026-12-28T10:00:00Z",
      htmlLink: "https://calendar.google.com/calendar/event?eid=abc",
      start: { dateTime: "2026-12-29T10:00:00+03:00" },
      end: { dateTime: "2026-12-29T11:30:00+03:00" },
    });
    assert.equal(timed.kind, "upsert");
    assert.equal(timed.row.is_all_day, false);
    assert.equal(timed.row.start_at, "2026-12-29T07:00:00.000Z");
    assert.equal(timed.row.end_at, "2026-12-29T08:30:00.000Z");
    assert.equal(timed.row.transparency, "opaque");
    assert.equal(syncMod.isBusyExternalEvent(timed.row), true);
    assert.equal(timed.row.raw_html_link, "https://calendar.google.com/calendar/event?eid=abc");

    // All-day event anchored to Asia/Riyadh (+03:00) boundaries
    const allDay = syncMod.normalizeGoogleEvent({
      id: "evt-allday-1",
      status: "confirmed",
      summary: "إجازة سنوية",
      start: { date: "2026-12-30" },
      end: { date: "2026-12-31" },
      htmlLink: "javascript:alert(1)",
    });
    assert.equal(allDay.kind, "upsert");
    assert.equal(allDay.row.is_all_day, true);
    assert.equal(allDay.row.start_at, "2026-12-29T21:00:00.000Z"); // 2026-12-30 00:00 +03:00
    assert.equal(allDay.row.end_at, "2026-12-30T21:00:00.000Z"); // 2026-12-31 00:00 +03:00
    assert.equal(allDay.row.raw_html_link, null); // unsafe link stripped

    // Recurring expanded instance + free (transparent)
    const recurringFree = syncMod.normalizeGoogleEvent({
      id: "series1_20261230T090000Z",
      recurringEventId: "series1",
      status: "tentative",
      summary: "تذكير مراجعة ملفات",
      transparency: "transparent",
      start: { dateTime: "2026-12-30T09:00:00Z" },
      end: { dateTime: "2026-12-30T09:30:00Z" },
    });
    assert.equal(recurringFree.kind, "upsert");
    assert.equal(recurringFree.row.recurring_event_id, "series1");
    assert.equal(recurringFree.row.status, "tentative");
    assert.equal(recurringFree.row.transparency, "transparent");
    assert.equal(syncMod.isBusyExternalEvent(recurringFree.row), false);

    // Cancelled event
    const cancelled = syncMod.normalizeGoogleEvent({
      id: "series1_20261231T090000Z",
      recurringEventId: "series1",
      status: "cancelled",
    });
    assert.equal(cancelled.kind, "cancelled");
    assert.equal(cancelled.googleEventId, "series1_20261231T090000Z");
    assert.equal(cancelled.recurringEventId, "series1");
    assert.equal(syncMod.isBusyExternalEvent({ status: "cancelled", transparency: "opaque" }), false);
  });

  // -------------------------------------------------------------------------
  // 3. Incremental syncToken flow, 410 Gone recovery & Mken appointment safety
  // -------------------------------------------------------------------------

  await test("buildEventsListQuery builds initial windowed sync and incremental syncToken query cleanly", () => {
    const now = new Date("2026-12-29T07:00:00.000Z");
    const fullQ = syncMod.buildEventsListQuery({ now });
    assert.equal(fullQ.get("singleEvents"), "true");
    assert.equal(fullQ.get("showDeleted"), "true");
    assert.equal(fullQ.get("syncToken"), null);
    assert.equal(fullQ.get("timeMin"), "2026-11-29T07:00:00.000Z"); // -30d
    assert.equal(fullQ.get("timeMax"), "2027-06-27T07:00:00.000Z"); // +180d

    const incQ = syncMod.buildEventsListQuery({ syncToken: "sync-tok-123", now });
    assert.equal(incQ.get("syncToken"), "sync-tok-123");
    assert.equal(incQ.get("singleEvents"), "true");
    assert.equal(incQ.get("timeMin"), null);
    assert.equal(incQ.get("timeMax"), null);
  });

  await test("syncGcalCalendarRow supports paginated initial sync, incremental cancellation, and 410 Gone recovery without touching cal_appointments or other calendars", async () => {
    const calAId = "22222222-2222-4222-8222-222222222222";
    const calBId = "33333333-3333-4333-8333-333333333333";
    const connId = "44444444-4444-4444-8444-444444444444";
    const staffId = "55555555-5555-4555-8555-555555555555";
    const now = new Date("2026-12-29T07:00:00.000Z");

    const db = createMockDb({
      cal_appointments: [
        {
          id: "mken-appt-keep",
          tenant_id: "firm-a",
          staff_id: staffId,
          status: "confirmed",
          start_at: "2026-12-30T07:00:00.000Z",
          end_at: "2026-12-30T08:00:00.000Z",
        },
      ],
      cal_google_calendars: [
        {
          id: calAId,
          tenant_id: "firm-a",
          connection_id: connId,
          staff_id: staffId,
          google_calendar_id: "lawyer@example.com",
          summary: "Lawyer Primary",
          is_primary: true,
          is_selected: true,
          block_public_availability: true,
          sync_token: null,
        },
      ],
      cal_google_events: [
        {
          id: "other-cal-evt",
          tenant_id: "firm-a",
          connection_id: connId,
          calendar_id: calBId,
          staff_id: null,
          google_event_id: "keep-me-other-cal",
          status: "confirmed",
          transparency: "opaque",
          start_at: "2026-12-30T09:00:00.000Z",
          end_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });

    const loader = createTsLoader({
      "@/lib/mken/tenant": {
        canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
        getServiceRoleDb: () => db,
      },
    });
    const gcalMod = loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"));

    const origFetch = globalThis.fetch;
    const requestedUrls = [];
    const responses = [];
    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url));
      const next = responses.shift();
      assert.ok(next, `Unexpected fetch call: ${url}`);
      return {
        ok: next.status >= 200 && next.status < 300,
        status: next.status,
        text: async () => JSON.stringify(next.body || {}),
        json: async () => next.body || {},
      };
    };

    try {
      const calRow = db.tables.cal_google_calendars[0];

      // (a) Initial paginated full sync (2 pages -> persists nextSyncToken)
      responses.push(
        {
          status: 200,
          body: {
            items: [
              {
                id: "g-evt-1",
                status: "confirmed",
                summary: "Court Hearing",
                start: { dateTime: "2026-12-30T10:00:00+03:00" },
                end: { dateTime: "2026-12-30T11:00:00+03:00" },
              },
            ],
            nextPageToken: "page-2",
          },
        },
        {
          status: 200,
          body: {
            items: [
              {
                id: "g-evt-2",
                status: "confirmed",
                summary: "Client Meeting",
                start: { dateTime: "2026-12-30T13:00:00+03:00" },
                end: { dateTime: "2026-12-30T14:00:00+03:00" },
              },
            ],
            nextSyncToken: "sync-token-v1",
          },
        }
      );

      const res1 = await gcalMod.syncGcalCalendarRow(db, calRow, "access-tok-1", now);
      assert.equal(res1.ok, true);
      assert.equal(res1.mode, "full");
      assert.equal(res1.recoveredFrom410, false);
      assert.equal(res1.upserted, 2);
      assert.equal(calRow.sync_token, "sync-token-v1");
      assert.equal(
        db.tables.cal_google_events.filter((e) => e.calendar_id === calAId).length,
        2
      );
      assert.ok(requestedUrls[1].includes("pageToken=page-2"));

      // (b) Incremental sync with syncToken (cancels g-evt-2, updates g-evt-1)
      requestedUrls.length = 0;
      responses.push({
        status: 200,
        body: {
          items: [
            {
              id: "g-evt-1",
              status: "confirmed",
              summary: "Court Hearing (Updated)",
              start: { dateTime: "2026-12-30T10:00:00+03:00" },
              end: { dateTime: "2026-12-30T11:30:00+03:00" },
            },
            { id: "g-evt-2", status: "cancelled" },
          ],
          nextSyncToken: "sync-token-v2",
        },
      });

      const res2 = await gcalMod.syncGcalCalendarRow(db, calRow, "access-tok-1", now);
      assert.equal(res2.ok, true);
      assert.equal(res2.mode, "incremental");
      assert.equal(res2.upserted, 1);
      assert.equal(res2.removed, 1);
      assert.equal(calRow.sync_token, "sync-token-v2");
      assert.ok(requestedUrls[0].includes("syncToken=sync-token-v1"));
      assert.equal(requestedUrls[0].includes("timeMin="), false);
      assert.equal(requestedUrls[0].includes("timeMax="), false);
      const calAEventsAfterInc = db.tables.cal_google_events.filter((e) => e.calendar_id === calAId);
      assert.equal(calAEventsAfterInc.length, 1);
      assert.equal(calAEventsAfterInc[0].summary, "Court Hearing (Updated)");

      // (c) 410 Gone recovery: clears sync_token & ONLY calAId events, preserves calBId & cal_appointments
      requestedUrls.length = 0;
      responses.push(
        { status: 410, body: { error: { message: "Sync token is no longer valid" } } },
        {
          status: 200,
          body: {
            items: [
              {
                id: "g-evt-fresh",
                status: "confirmed",
                summary: "Fresh After 410",
                start: { dateTime: "2026-12-31T10:00:00+03:00" },
                end: { dateTime: "2026-12-31T11:00:00+03:00" },
              },
            ],
            nextSyncToken: "sync-token-v3",
          },
        }
      );

      const res3 = await gcalMod.syncGcalCalendarRow(db, calRow, "access-tok-1", now);
      assert.equal(res3.ok, true);
      assert.equal(res3.mode, "full");
      assert.equal(res3.recoveredFrom410, true);
      assert.equal(calRow.sync_token, "sync-token-v3");
      assert.ok(requestedUrls[0].includes("syncToken=sync-token-v2"));
      assert.ok(requestedUrls[1].includes("timeMin="));
      assert.equal(requestedUrls[1].includes("syncToken="), false);

      // Only calAId events were replaced
      const calAEventsAfter410 = db.tables.cal_google_events.filter((e) => e.calendar_id === calAId);
      assert.equal(calAEventsAfter410.length, 1);
      assert.equal(calAEventsAfter410[0].google_event_id, "g-evt-fresh");
      // Other calendar untouched
      assert.equal(
        db.tables.cal_google_events.filter((e) => e.calendar_id === calBId).length,
        1
      );
      // Mken cal_appointments untouched!
      assert.equal(db.tables.cal_appointments.length, 1);
      assert.equal(db.tables.cal_appointments[0].id, "mken-appt-keep");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // -------------------------------------------------------------------------
  // 4. Disconnect must NEVER call oauth2.googleapis.com/revoke + invalid_grant
  // -------------------------------------------------------------------------

  await test("disconnectGcal stops watch channels best-effort, deletes local rows, and NEVER revokes shared Google OAuth grant", async () => {
    const gcalSource = fs.readFileSync(
      path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"),
      "utf8"
    );
    assert.equal(
      gcalSource.includes("revokeGoogleOAuthToken"),
      false,
      "google-calendar.ts must never import or call revokeGoogleOAuthToken"
    );

    const prevEncKey = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = "unit-test-encryption-key-for-gcal-sync";

    const connId = "66666666-6666-4666-8666-666666666666";
    const calId = "77777777-7777-4777-8777-777777777777";
    const encAccess = secretsMod.encryptTenantSecret("test-access-token-sample");
    const encRefresh = secretsMod.encryptTenantSecret("test-refresh-token-sample");

    const db = createMockDb({
      cal_google_connections: [
        {
          id: connId,
          tenant_id: "firm-b",
          staff_id: null,
          google_email: "owner@firm.test",
          access_token_encrypted: encAccess,
          refresh_token_encrypted: encRefresh,
          token_expiry: new Date(Date.now() + 3600_000).toISOString(),
          status: "active",
        },
      ],
      cal_google_calendars: [
        {
          id: calId,
          tenant_id: "firm-b",
          connection_id: connId,
          staff_id: null,
          google_calendar_id: "primary",
          is_selected: true,
          watch_channel_id: "chan-1",
          watch_resource_id: "res-1",
        },
      ],
      cal_google_events: [
        {
          id: "e1",
          tenant_id: "firm-b",
          connection_id: connId,
          calendar_id: calId,
          google_event_id: "ge1",
          start_at: "2026-12-30T07:00:00Z",
          end_at: "2026-12-30T08:00:00Z",
        },
      ],
    });

    const loader = createTsLoader({
      "@/lib/mken/tenant": {
        canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
        getServiceRoleDb: () => db,
      },
    });
    const gcalMod = loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"));

    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method || "GET" });
      return { ok: true, status: 204, text: async () => "", json: async () => ({}) };
    };

    try {
      const res = await gcalMod.disconnectGcal("firm-b", connId);
      assert.equal(res.ok, true);
      assert.equal(db.tables.cal_google_connections.length, 0);
      assert.equal(db.tables.cal_google_calendars.length, 0);
      assert.equal(db.tables.cal_google_events.length, 0);
      assert.ok(calls.some((c) => c.url.includes("/channels/stop")));
      assert.equal(
        calls.some((c) => c.url.includes("oauth2.googleapis.com/revoke")),
        false,
        "disconnect must never call oauth2.googleapis.com/revoke"
      );
    } finally {
      globalThis.fetch = origFetch;
      if (prevEncKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = prevEncKey;
    }
  });

  await test("freshGcalAccessToken marks connection reconnect_required on invalid_grant refresh failure", async () => {
    const prevEncKey = process.env.TOKEN_ENCRYPTION_KEY;
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevCsec = process.env.GOOGLE_CLIENT_SECRET;
    process.env.TOKEN_ENCRYPTION_KEY = "unit-test-encryption-key-for-gcal-sync";
    process.env.GOOGLE_CLIENT_ID = "unit-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "unit-client-sec";

    const connId = "88888888-8888-4888-8888-888888888888";
    const db = createMockDb({
      cal_google_connections: [
        {
          id: connId,
          tenant_id: "firm-c",
          staff_id: null,
          access_token_encrypted: secretsMod.encryptTenantSecret("expired-token"),
          refresh_token_encrypted: secretsMod.encryptTenantSecret("revoked-refresh"),
          token_expiry: new Date(Date.now() - 60_000).toISOString(),
          status: "active",
          last_error: null,
        },
      ],
    });

    const loader = createTsLoader({
      "@/lib/mken/tenant": {
        canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
        getServiceRoleDb: () => db,
      },
    });
    const gcalMod = loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"));

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: "invalid_grant",
        error_description: "Token has been expired or revoked.",
      }),
    });

    try {
      const result = await gcalMod.freshGcalAccessToken(db, db.tables.cal_google_connections[0]);
      assert.equal(result.token, undefined);
      assert.equal(result.reconnectRequired, true);
      assert.equal(db.tables.cal_google_connections[0].status, "reconnect_required");
      assert.ok(db.tables.cal_google_connections[0].last_error);
    } finally {
      globalThis.fetch = origFetch;
      if (prevEncKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = prevEncKey;
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevCsec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevCsec;
    }
  });

  // -------------------------------------------------------------------------
  // 5. Overlap detection & public availability blocking
  // -------------------------------------------------------------------------

  await test("detectAppointmentOverlaps matches same staffId and owner-level unassigned without cross-staff false positives", () => {
    const appointments = [
      {
        id: "appt-lawyer-a",
        staffId: "lawyer-a",
        status: "confirmed",
        startAt: "2026-12-30T07:00:00Z",
        endAt: "2026-12-30T08:00:00Z",
      },
      {
        id: "appt-lawyer-b",
        staffId: "lawyer-b",
        status: "booked",
        startAt: "2026-12-30T07:00:00Z",
        endAt: "2026-12-30T08:00:00Z",
      },
      {
        id: "appt-cancelled",
        staffId: "lawyer-a",
        status: "cancelled",
        startAt: "2026-12-30T07:00:00Z",
        endAt: "2026-12-30T08:00:00Z",
      },
      {
        id: "appt-unassigned",
        staffId: null,
        status: "booked",
        startAt: "2026-12-30T10:00:00Z",
        endAt: "2026-12-30T11:00:00Z",
      },
    ];

    const events = [
      // Overlaps appt-lawyer-a only (not lawyer-b, not cancelled)
      {
        id: "g-busy-a",
        staffId: "lawyer-a",
        status: "confirmed",
        transparency: "opaque",
        startAt: "2026-12-30T07:30:00Z",
        endAt: "2026-12-30T08:30:00Z",
      },
      // Free (transparent) -> must NOT overlap
      {
        id: "g-free-a",
        staffId: "lawyer-a",
        status: "confirmed",
        transparency: "transparent",
        startAt: "2026-12-30T07:00:00Z",
        endAt: "2026-12-30T08:00:00Z",
      },
      // Adjacent half-open [08:00, 09:00) -> must NOT overlap [07:00, 08:00)
      {
        id: "g-adjacent-a",
        staffId: "lawyer-a",
        status: "confirmed",
        transparency: "opaque",
        startAt: "2026-12-30T08:00:00Z",
        endAt: "2026-12-30T09:00:00Z",
      },
      // Owner-level busy event -> overlaps appt-unassigned ONLY (not lawyer-a/b)
      {
        id: "g-owner",
        staffId: null,
        status: "confirmed",
        transparency: "opaque",
        startAt: "2026-12-30T10:15:00Z",
        endAt: "2026-12-30T10:45:00Z",
      },
    ];

    const result = syncMod.detectAppointmentOverlaps(appointments, events);
    assert.deepEqual(result.pairs, [
      { appointmentId: "appt-lawyer-a", eventId: "g-busy-a" },
      { appointmentId: "appt-unassigned", eventId: "g-owner" },
    ]);
    assert.deepEqual(result.appointmentIds.sort(), ["appt-lawyer-a", "appt-unassigned"]);
    assert.deepEqual(result.eventIds.sort(), ["g-busy-a", "g-owner"]);
  });

  await test("computeAvailableSlots blocks busy external events per staffId and unassigned owner-level slots only", () => {
    const baseDate = "2026-12-29"; // Tuesday
    const now = new Date("2026-12-29T05:00:00Z"); // 08:00 Riyadh
    const workingHours = {
      tuesday: { shifts: [{ start: "09:00", end: "12:00" }] },
    };
    const staffService = {
      id: "svc-consult",
      tenantId: "firm-a",
      name: "Legal Consultation",
      category: "legal",
      durationMinutes: 60,
      bufferMinutes: 0,
      price: 300,
      depositAmount: 0,
      cancellationPolicy: "refundable",
      partialRefundPercent: 50,
      currency: "SAR",
      staffRequired: true,
      resourceTypeRequired: null,
      isActive: true,
    };
    const lawyerA = {
      id: "lawyer-a",
      tenantId: "firm-a",
      name: "Lawyer A",
      role: "lawyer",
      color: "#0ea5e9",
      workingHours,
      commissionRate: 0,
      serviceIds: ["svc-consult"],
      isActive: true,
    };
    const lawyerB = {
      id: "lawyer-b",
      tenantId: "firm-a",
      name: "Lawyer B",
      role: "lawyer",
      color: "#10b981",
      workingHours,
      commissionRate: 0,
      serviceIds: ["svc-consult"],
      isActive: true,
    };

    const calendars = [
      { id: "cal-a", is_selected: true, block_public_availability: true },
      { id: "cal-noblock", is_selected: true, block_public_availability: false },
      { id: "cal-owner", is_selected: true, block_public_availability: true },
    ];
    const blocks = syncMod.buildExternalBusyBlocks(
      [
        // 10:00-11:00 Riyadh = 07:00-08:00 UTC -> blocks Lawyer A
        {
          calendar_id: "cal-a",
          staff_id: "lawyer-a",
          status: "confirmed",
          transparency: "opaque",
          start_at: "2026-12-29T07:00:00.000Z",
          end_at: "2026-12-29T08:00:00.000Z",
        },
        // Free (transparent) at 09:00 -> ignored
        {
          calendar_id: "cal-a",
          staff_id: "lawyer-a",
          status: "confirmed",
          transparency: "transparent",
          start_at: "2026-12-29T06:00:00.000Z",
          end_at: "2026-12-29T07:00:00.000Z",
        },
        // Calendar with block_public_availability=false -> ignored
        {
          calendar_id: "cal-noblock",
          staff_id: "lawyer-b",
          status: "confirmed",
          transparency: "opaque",
          start_at: "2026-12-29T07:00:00.000Z",
          end_at: "2026-12-29T08:00:00.000Z",
        },
        // Owner-level busy at 11:00-12:00 Riyadh = 08:00-09:00 UTC
        {
          calendar_id: "cal-owner",
          staff_id: null,
          status: "confirmed",
          transparency: "opaque",
          start_at: "2026-12-29T08:00:00.000Z",
          end_at: "2026-12-29T09:00:00.000Z",
        },
      ],
      calendars
    );
    assert.equal(blocks.length, 2);

    // Lawyer A is blocked at 10:00, free at 09:00 & 11:00 (owner event must NOT block Lawyer A)
    const slotsA = engineMod.computeAvailableSlots({
      date: baseDate,
      service: staffService,
      branchWorkingHours: workingHours,
      staffList: [lawyerA],
      resources: [],
      specialHours: [],
      existingAppointments: [],
      activeSlotHolds: [],
      externalBusyBlocks: blocks,
      requestedStaffId: "lawyer-a",
      slotStepMinutes: 60,
      now,
    });
    assert.deepEqual(
      slotsA.map((s) => s.time),
      ["09:00", "11:00"]
    );

    // Lawyer B is completely unaffected by Lawyer A's event, non-blocking calendar, and owner calendar
    const slotsB = engineMod.computeAvailableSlots({
      date: baseDate,
      service: staffService,
      branchWorkingHours: workingHours,
      staffList: [lawyerB],
      resources: [],
      specialHours: [],
      existingAppointments: [],
      activeSlotHolds: [],
      externalBusyBlocks: blocks,
      requestedStaffId: "lawyer-b",
      slotStepMinutes: 60,
      now,
    });
    assert.deepEqual(
      slotsB.map((s) => s.time),
      ["09:00", "10:00", "11:00"]
    );

    // Unassigned service (staffRequired=false) IS blocked at 11:00 by owner-level event, NOT at 10:00 by Lawyer A
    const slotsUnassigned = engineMod.computeAvailableSlots({
      date: baseDate,
      service: { ...staffService, staffRequired: false },
      branchWorkingHours: workingHours,
      staffList: [],
      resources: [],
      specialHours: [],
      existingAppointments: [],
      activeSlotHolds: [],
      externalBusyBlocks: blocks,
      slotStepMinutes: 60,
      now,
    });
    assert.deepEqual(
      slotsUnassigned.map((s) => s.time),
      ["09:00", "10:00"]
    );
  });

  // -------------------------------------------------------------------------
  // 6. Webhook channel token verification (valid, invalid, missing)
  // -------------------------------------------------------------------------

  await test("webhook channel token verification validates token hash & resource ID in constant time", async () => {
    const token = syncMod.generateChannelToken();
    const tokenHash = syncMod.hashChannelToken(token);
    const row = {
      watch_channel_id: "chan-abc",
      watch_token_hash: tokenHash,
      watch_resource_id: "res-xyz",
    };

    // Valid
    assert.deepEqual(
      syncMod.verifyWebhookNotification(
        { channelId: "chan-abc", channelToken: token, resourceId: "res-xyz" },
        row
      ),
      { ok: true, status: 200 }
    );
    // Invalid token
    assert.deepEqual(
      syncMod.verifyWebhookNotification(
        { channelId: "chan-abc", channelToken: "wrong-token", resourceId: "res-xyz" },
        row
      ),
      { ok: false, status: 401 }
    );
    // Missing token
    assert.deepEqual(
      syncMod.verifyWebhookNotification({ channelId: "chan-abc", channelToken: "", resourceId: "res-xyz" }, row),
      { ok: false, status: 401 }
    );
    // Missing channel ID
    assert.deepEqual(
      syncMod.verifyWebhookNotification({ channelId: "", channelToken: token, resourceId: "res-xyz" }, row),
      { ok: false, status: 401 }
    );
    // Wrong resource ID
    assert.deepEqual(
      syncMod.verifyWebhookNotification(
        { channelId: "chan-abc", channelToken: token, resourceId: "res-other" },
        row
      ),
      { ok: false, status: 401 }
    );

    // End-to-end handleGcalWebhook on sync state vs invalid token
    const db = createMockDb({
      cal_google_calendars: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          tenant_id: "firm-w",
          connection_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          is_selected: true,
          ...row,
        },
      ],
    });
    const loader = createTsLoader({
      "@/lib/mken/tenant": {
        canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
        getServiceRoleDb: () => db,
      },
    });
    const gcalMod = loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"));

    const unauth = await gcalMod.handleGcalWebhook({
      channelId: "chan-abc",
      channelToken: "bad",
      resourceId: "res-xyz",
      resourceState: "exists",
    });
    assert.equal(unauth.status, 401);

    const syncHandshake = await gcalMod.handleGcalWebhook({
      channelId: "chan-abc",
      channelToken: token,
      resourceId: "res-xyz",
      resourceState: "sync",
    });
    assert.equal(syncHandshake.status, 200);
    assert.equal(syncHandshake.body.state, "sync");
  });

  // -------------------------------------------------------------------------
  // 7. Missing-table graceful fallback + throttle + watch renewal helpers
  // -------------------------------------------------------------------------

  await test("missing-table graceful fallback keeps overview, availability, and cron working cleanly", async () => {
    assert.equal(syncMod.isMissingGcalTableError({ code: "42P01", message: "relation does not exist" }), true);
    assert.equal(syncMod.isMissingGcalTableError({ code: "PGRST205", message: "Could not find the table" }), true);
    assert.equal(syncMod.isMissingGcalTableError({ code: "23505", message: "duplicate key" }), false);

    const missingDb = createMockDb(
      {},
      { missingTables: ["cal_google_connections", "cal_google_calendars", "cal_google_events"] }
    );
    const loader = createTsLoader({
      "@/lib/mken/tenant": {
        canonicalTenantSlug: (s) => String(s || "").trim().toLowerCase(),
        getServiceRoleDb: () => missingDb,
      },
    });
    const gcalMod = loader(path.join(THEME_SRC, "lib", "calendar", "google-calendar.ts"));

    const overview = await gcalMod.getGcalOverview("firm-missing", {
      fromIso: "2026-12-29T00:00:00Z",
      toIso: "2026-12-30T00:00:00Z",
    });
    assert.equal(overview.migrationPending, true);
    assert.deepEqual(overview.connections, []);
    assert.deepEqual(overview.calendars, []);
    assert.deepEqual(overview.events, []);

    const blocks = await gcalMod.loadGcalBusyBlocks(
      missingDb,
      "firm-missing",
      "2026-12-29T00:00:00Z",
      "2026-12-30T00:00:00Z"
    );
    assert.deepEqual(blocks, []);

    const cronRes = await gcalMod.runGcalCron();
    assert.equal(cronRes.success, true);
    assert.equal(cronRes.migrationPending, true);
    assert.equal(cronRes.processed, 0);
  });

  await test("throttle check, watch renewal window, and public HTTPS origin helper behave accurately", () => {
    const now = new Date("2026-12-29T10:00:00Z");
    assert.equal(syncMod.shouldThrottleSync(null, now), false);
    assert.equal(syncMod.shouldThrottleSync("2026-12-29T09:57:00Z", now), true); // 3m ago
    assert.equal(syncMod.shouldThrottleSync("2026-12-29T09:54:00Z", now), false); // 6m ago

    assert.equal(syncMod.watchNeedsRenewal(null, now), true);
    assert.equal(syncMod.watchNeedsRenewal("2026-12-30T10:00:00Z", now), true); // 24h <= 36h
    assert.equal(syncMod.watchNeedsRenewal("2026-12-31T10:00:00Z", now), false); // 48h > 36h

    assert.equal(syncMod.publicHttpsOrigin("https://mken.live"), "https://www.mken.live");
    assert.equal(syncMod.publicHttpsOrigin("http://localhost:3000"), null);
    assert.equal(syncMod.publicHttpsOrigin("https://127.0.0.1:3000"), null);
  });

  // -------------------------------------------------------------------------
  // 8. Prepared SQL migration & rollback validation in PGlite + Vercel cron check
  // -------------------------------------------------------------------------

  await test("prepared SQL migration and rollback apply cleanly in Postgres (PGlite) with RLS and partial unique indexes", async () => {
    const sql = fs.readFileSync(MIGRATION_SQL, "utf8");
    const rollback = fs.readFileSync(ROLLBACK_SQL, "utf8");

    assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
    assert.ok(sql.includes("FORCE ROW LEVEL SECURITY"));
    assert.ok(sql.includes("REVOKE ALL ON TABLE"));
    assert.ok(sql.includes("service_role"));

    const pg = new PGlite();
    await pg.exec(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
      CREATE TABLE public.cal_staff (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL);
      CREATE TABLE public.cal_appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL);
      INSERT INTO public.cal_appointments (tenant_id) VALUES ('firm-sql');
    `);
    await pg.exec(sql);

    // Insert 1 owner-level connection + 2 distinct staff connections
    const staff1 = (await pg.query("INSERT INTO public.cal_staff (tenant_id) VALUES ('firm-sql') RETURNING id")).rows[0].id;
    const staff2 = (await pg.query("INSERT INTO public.cal_staff (tenant_id) VALUES ('firm-sql') RETURNING id")).rows[0].id;

    await pg.query(
      "INSERT INTO public.cal_google_connections (tenant_id, staff_id, google_email) VALUES ('firm-sql', NULL, 'owner@firm.sa')"
    );
    await pg.query(
      "INSERT INTO public.cal_google_connections (tenant_id, staff_id, google_email) VALUES ('firm-sql', $1, 'l1@firm.sa')",
      [staff1]
    );
    await pg.query(
      "INSERT INTO public.cal_google_connections (tenant_id, staff_id, google_email) VALUES ('firm-sql', $1, 'l2@firm.sa')",
      [staff2]
    );

    // Duplicate owner-level connection for same tenant must fail partial unique index
    await assert.rejects(
      pg.query(
        "INSERT INTO public.cal_google_connections (tenant_id, staff_id, google_email) VALUES ('firm-sql', NULL, 'owner2@firm.sa')"
      ),
      /unique/i
    );

    // Duplicate staff connection for same (tenant_id, staff_id) must fail partial unique index
    await assert.rejects(
      pg.query(
        "INSERT INTO public.cal_google_connections (tenant_id, staff_id, google_email) VALUES ('firm-sql', $1, 'dup@firm.sa')",
        [staff1]
      ),
      /unique/i
    );

    // Verify cal_google_oauth_states schema, indexes, and atomic single-use conditional UPDATE
    await pg.query(
      `INSERT INTO public.cal_google_oauth_states
         (id, tenant_slug, staff_id, initiator_identity, nonce_hash, return_host, expires_at)
       VALUES
         ('flow-sql-1', 'firm-sql', $1, 'v1:client:owner%40firm.sa:firm-sql:', repeat('a', 64), 'firm-sql.mken.live', now() + interval '15 minutes')`,
      [staff1]
    );
    const firstConsume = await pg.query(
      `UPDATE public.cal_google_oauth_states
         SET consumed_at = now()
       WHERE id = 'flow-sql-1'
         AND tenant_slug = 'firm-sql'
         AND initiator_identity = 'v1:client:owner%40firm.sa:firm-sql:'
         AND nonce_hash = repeat('a', 64)
         AND consumed_at IS NULL
         AND expires_at > now()
       RETURNING id, staff_id, consumed_at`
    );
    assert.equal(firstConsume.rows.length, 1);
    assert.equal(firstConsume.rows[0].staff_id, staff1);

    const replayConsume = await pg.query(
      `UPDATE public.cal_google_oauth_states
         SET consumed_at = now()
       WHERE id = 'flow-sql-1'
         AND tenant_slug = 'firm-sql'
         AND initiator_identity = 'v1:client:owner%40firm.sa:firm-sql:'
         AND nonce_hash = repeat('a', 64)
         AND consumed_at IS NULL
         AND expires_at > now()
       RETURNING id`
    );
    assert.equal(replayConsume.rows.length, 0, "second conditional UPDATE must match 0 rows");

    const stateIndexes = (
      await pg.query(`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'cal_google_oauth_states'
      `)
    ).rows.map((r) => r.indexname);
    assert.ok(stateIndexes.includes("idx_cal_google_oauth_states_expires_at"));
    assert.ok(stateIndexes.includes("idx_cal_google_oauth_states_tenant_created"));

    // RLS enabled + forced, privileges revoked from PUBLIC/anon/authenticated, granted + policy for service_role
    const gcalTables = [
      "cal_google_connections",
      "cal_google_calendars",
      "cal_google_events",
      "cal_google_oauth_states",
    ];
    const rlsRows = (
      await pg.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relname = ANY($1::text[])
         ORDER BY relname`,
        [gcalTables]
      )
    ).rows;
    assert.equal(rlsRows.length, 4);
    for (const r of rlsRows) {
      assert.equal(r.relrowsecurity, true, `${r.relname} must have RLS enabled`);
      assert.equal(r.relforcerowsecurity, true, `${r.relname} must have FORCE RLS`);
    }

    const privRow = (
      await pg.query(`
        SELECT
          has_table_privilege('public', 'public.cal_google_oauth_states', 'SELECT') AS pub_sel,
          has_table_privilege('anon', 'public.cal_google_oauth_states', 'SELECT') AS anon_sel,
          has_table_privilege('anon', 'public.cal_google_oauth_states', 'INSERT') AS anon_ins,
          has_table_privilege('authenticated', 'public.cal_google_oauth_states', 'SELECT') AS auth_sel,
          has_table_privilege('authenticated', 'public.cal_google_oauth_states', 'UPDATE') AS auth_upd,
          has_table_privilege('service_role', 'public.cal_google_oauth_states', 'SELECT') AS svc_sel,
          has_table_privilege('service_role', 'public.cal_google_oauth_states', 'INSERT') AS svc_ins,
          has_table_privilege('service_role', 'public.cal_google_oauth_states', 'UPDATE') AS svc_upd,
          has_table_privilege('service_role', 'public.cal_google_oauth_states', 'DELETE') AS svc_del
      `)
    ).rows[0];
    assert.equal(privRow.pub_sel, false);
    assert.equal(privRow.anon_sel, false);
    assert.equal(privRow.anon_ins, false);
    assert.equal(privRow.auth_sel, false);
    assert.equal(privRow.auth_upd, false);
    assert.equal(privRow.svc_sel, true);
    assert.equal(privRow.svc_ins, true);
    assert.equal(privRow.svc_upd, true);
    assert.equal(privRow.svc_del, true);

    const policies = (
      await pg.query(`
        SELECT policyname, roles
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'cal_google_oauth_states'
      `)
    ).rows;
    assert.equal(policies.length, 1);
    assert.equal(policies[0].policyname, "cal_google_oauth_states_service_role_only");
    assert.ok(String(policies[0].roles).includes("service_role"));

    // Rollback drops only Google Calendar sync tables (including cal_google_oauth_states) and leaves cal_appointments intact
    await pg.exec(rollback);
    const apptCount = (await pg.query("SELECT count(*)::int AS cnt FROM public.cal_appointments")).rows[0].cnt;
    assert.equal(apptCount, 1);
    const remainingGcal = (
      await pg.query(
        `SELECT relname FROM pg_class WHERE relname = ANY($1::text[])`,
        [gcalTables]
      )
    ).rows;
    assert.equal(remainingGcal.length, 0);
    await pg.close();
  });

  await test("API routes and vercel.json daily cron are wired cleanly", () => {
    const requiredRoutes = [
      "src/app/api/google-calendar/callback/route.ts",
      "src/app/api/calendar/google/route.ts",
      "src/app/api/calendar/google/complete/route.ts",
      "src/app/api/webhooks/google-calendar/route.ts",
      "src/app/api/cron/google-calendar-sync/route.ts",
    ];
    for (const rel of requiredRoutes) {
      const full = path.join(THEME, rel);
      assert.ok(fs.existsSync(full), `Missing required route: ${rel}`);
    }

    const callbackSrc = fs.readFileSync(
      path.join(THEME, "src/app/api/google-calendar/callback/route.ts"),
      "utf8"
    );
    assert.equal(
      callbackSrc.includes("completeGcalOAuth"),
      false,
      "google-calendar/callback must never import or invoke completeGcalOAuth"
    );

    const vercelConfig = JSON.parse(fs.readFileSync(path.join(THEME, "vercel.json"), "utf8"));
    const cronEntry = (vercelConfig.crons || []).find(
      (c) => c.path === "/api/cron/google-calendar-sync"
    );
    assert.ok(cronEntry, "mkn-theme/vercel.json must register /api/cron/google-calendar-sync");
    assert.match(cronEntry.schedule, /^\d+\s+\d+\s+\*\s+\*\s+\*$/, "cron must be once per day for Hobby plan");
  });

  console.log(`\nTotal Google Calendar sync tests passed: ${passed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
