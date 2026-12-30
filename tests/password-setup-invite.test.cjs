#!/usr/bin/env node
"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, "mkn-theme", "node_modules", pkg),
    path.join(ROOT, "..", "..", "mkn-theme", "node_modules", pkg),
    pkg,
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error(`Could not resolve ${pkg} for tests`);
}

const ts = resolveFromTheme("typescript");
const React = resolveFromTheme("react");
const ReactDOMServer = resolveFromTheme("react-dom/server");

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return resolveFromTheme("react/jsx-runtime");
    if (id.startsWith("@/") || id.startsWith("./") || id.startsWith("../")) {
      const base = id.startsWith("@/")
        ? path.join("mkn-theme", "src", id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.json`,
        path.join(base, "index.ts"),
        path.join(base, "index.tsx"),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`missing module ${id} (from ${rel})`);
      if (found.endsWith(".json")) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), "utf8"));
      }
      return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(id);
  };

  const fn = new Function("require", "module", "exports", "__filename", "__dirname", transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function createNextServerStub() {
  class MockNextResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status || 200;
      this.headers = new Headers(init.headers || {});
      this._cookies = new Map();
      this.cookies = {
        set: (name, value, opts) => {
          this._cookies.set(name, { name, value, opts });
        },
        get: (name) => this._cookies.get(name),
      };
    }
    async json() {
      return this._body;
    }
    static json(body, init = {}) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
}

/**
 * In-memory atomic mock Supabase client supporting the exact PostgREST query
 * operators used by invite/setup/login (.select, .update, .eq, .is, .ilike,
 * .filter on JSON paths, .or, .limit, .maybeSingle) plus optional race hooks.
 */
function createMockSupabase(initialState = {}) {
  const tenants = new Map();
  for (const row of initialState.tenants || []) {
    tenants.set(row.tenant_slug, JSON.parse(JSON.stringify(row)));
  }
  const operators = (initialState.operators || []).map((r) => ({ ...r }));
  let onBeforeUpdate = null;

  function readJsonPath(row, colSpec) {
    if (!colSpec.includes("->")) return row[colSpec];
    // Supports patterns like config_data->>adminEmail or config_data->passwordSetupInvite->>tokenHash
    const parts = colSpec.replace(/->>/g, "->").split("->");
    let cur = row;
    for (const part of parts) {
      if (cur == null || typeof cur !== "object") return undefined;
      cur = cur[part];
    }
    return cur == null ? null : String(cur);
  }

  function matchesIlike(actual, pattern) {
    if (actual == null) return false;
    const escaped = String(pattern)
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/%/g, ".*")
      .replace(/_/g, ".");
    return new RegExp(`^${escaped}$`, "i").test(String(actual));
  }

  function matchesFilters(row, filters) {
    for (const f of filters) {
      if (f.kind === "eq") {
        const val = readJsonPath(row, f.col);
        if (val !== f.val) return false;
      } else if (f.kind === "is") {
        const val = readJsonPath(row, f.col);
        if (f.val === null) {
          if (val !== null && val !== undefined) return false;
        } else if (val !== f.val) {
          return false;
        }
      } else if (f.kind === "ilike") {
        const val = readJsonPath(row, f.col);
        if (!matchesIlike(val, f.val)) return false;
      } else if (f.kind === "or") {
        const clauses = String(f.expr).split(",");
        const anyMatch = clauses.some((clause) => {
          const m = clause.match(/^([^.]+)\.ilike\.(.+)$/);
          if (!m) return false;
          return matchesIlike(readJsonPath(row, m[1]), m[2]);
        });
        if (!anyMatch) return false;
      }
    }
    return true;
  }

  function from(table) {
    const state = {
      mode: "select",
      patch: null,
      filters: [],
      limitCount: null,
      single: false,
    };

    const builder = {
      select() {
        return builder;
      },
      update(patch) {
        state.mode = "update";
        state.patch = JSON.parse(JSON.stringify(patch));
        return builder;
      },
      eq(col, val) {
        state.filters.push({ kind: "eq", col, val });
        return builder;
      },
      is(col, val) {
        state.filters.push({ kind: "is", col, val });
        return builder;
      },
      ilike(col, val) {
        state.filters.push({ kind: "ilike", col, val });
        return builder;
      },
      filter(col, op, val) {
        if (op === "eq") state.filters.push({ kind: "eq", col, val });
        else if (op === "ilike") state.filters.push({ kind: "ilike", col, val });
        else if (op === "is") state.filters.push({ kind: "is", col, val });
        return builder;
      },
      or(expr) {
        state.filters.push({ kind: "or", expr });
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      maybeSingle() {
        state.single = true;
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };

    async function execute() {
      if (table === "platform_operators") {
        let rows = operators.filter((r) => matchesFilters(r, state.filters));
        if (state.limitCount != null) rows = rows.slice(0, state.limitCount);
        if (state.single) return { data: rows[0] ? { ...rows[0] } : null, error: null };
        return { data: rows.map((r) => ({ ...r })), error: null };
      }

      if (table !== "mken_saas_clients") {
        return { data: state.single ? null : [], error: null };
      }

      if (state.mode === "update") {
        if (typeof onBeforeUpdate === "function") {
          const hook = onBeforeUpdate;
          await hook({ tenants, filters: state.filters, patch: state.patch });
        }
        const matched = [];
        for (const [slug, row] of tenants.entries()) {
          if (matchesFilters(row, state.filters)) {
            const updated = { ...row, ...JSON.parse(JSON.stringify(state.patch)) };
            tenants.set(slug, updated);
            matched.push({ tenant_slug: slug, ...JSON.parse(JSON.stringify(updated)) });
          }
        }
        return { data: matched, error: null };
      }

      let rows = [];
      for (const row of tenants.values()) {
        if (matchesFilters(row, state.filters)) {
          rows.push(JSON.parse(JSON.stringify(row)));
        }
      }
      if (state.limitCount != null) rows = rows.slice(0, state.limitCount);
      if (state.single) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null };
    }

    return builder;
  }

  return {
    from,
    auth: {
      signInWithPassword: async () => ({
        data: { user: null, session: null },
        error: { message: "Invalid login credentials" },
      }),
      signOut: async () => ({ error: null }),
    },
    tenants,
    setOnBeforeUpdate(fn) {
      onBeforeUpdate = fn;
    },
  };
}

const SUPABASE_ANON_ENV_KEYS = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_ANON_KEY",
];

async function withSupabaseAnonEnv(overrides, fn) {
  const saved = {};
  for (const key of SUPABASE_ANON_ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined || value === null) delete process.env[key];
      else process.env[key] = String(value);
    }
  }
  try {
    return await fn();
  } finally {
    for (const key of SUPABASE_ANON_ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

function buildTestHarness(initialState = {}) {
  if (!process.env.ADMIN_SESSION_SECRET) {
    process.env.ADMIN_SESSION_SECRET = "test-" + crypto.randomBytes(24).toString("hex");
  }

  const mockDb = createMockSupabase(initialState);
  const nextServerStub = createNextServerStub();
  let activeSession = null;
  let activeBoundTenant = null;
  let activeRequestHost = "www.mken.live";
  let serviceDbGetter = () => mockDb;
  let supabaseClientFactory = () => mockDb;
  let boundTenantResolver = async () => activeBoundTenant;

  const nextHeadersStub = {
    cookies: async () => ({
      get: () => undefined,
    }),
    headers: async () => new Headers({ host: activeRequestHost }),
  };

  const cache = new Map();
  const baseStubs = {
    "next/server": nextServerStub,
    "next/headers": nextHeadersStub,
    "@supabase/supabase-js": { createClient: (...args) => supabaseClientFactory(...args) },
  };

  const sessionMod = loadTs("mkn-theme/src/lib/auth/session.ts", baseStubs, cache);
  const reservedMod = loadTs("mkn-theme/src/lib/mken/reserved-slugs.ts", baseStubs, cache);
  const operatorScopeMod = loadTs("mkn-theme/src/lib/auth/operator-scope.ts", baseStubs, cache);
  const tenantMod = loadTs("mkn-theme/src/lib/mken/tenant.ts", baseStubs, cache);

  const routeStubs = {
    ...baseStubs,
    "@/lib/auth/session": {
      ...sessionMod,
      readAdminSession: async () => activeSession,
    },
    "@/lib/mken/bound-host": {
      CROSS_TENANT_HOST: "هذا النطاق مخصص لمنشأة أخرى. سجّل الدخول من نطاق منشأتك.",
      hostnameFromHeaders: (h) => (h.get("x-forwarded-host") || h.get("host") || "").split(":")[0].toLowerCase(),
      resolveBoundTenant: async (...args) => boundTenantResolver(...args),
      resolveBoundTenantFromHostname: async (...args) => boundTenantResolver(...args),
      pinAdminSessionToBoundHost: (session, boundSlug) => {
        if (!session) return null;
        if (!boundSlug) return session;
        if (session.role === "operator") return null;
        if (session.role === "super") return { ...session, role: "client", clientSlug: boundSlug };
        const s = (session.clientSlug || "").toLowerCase();
        if (s && s !== boundSlug) return null;
        return { ...session, role: "client", clientSlug: boundSlug };
      },
      pinStaffSessionToBoundHost: (s) => s,
    },
    "@/lib/mken/tenant": {
      ...tenantMod,
      getServiceRoleDb: () => serviceDbGetter(),
      getTenantDb: () => serviceDbGetter(),
      findTenantByAdminEmail: async (email) => {
        const db = serviceDbGetter();
        if (!db) return null;
        const res = await db
          .from("mken_saas_clients")
          .select("tenant_slug, config_data")
          .or(`email.ilike.${email},config_data->>adminEmail.ilike.${email}`)
          .limit(1);
        return res.data && res.data.length ? res.data[0] : null;
      },
    },
    "@/lib/mken/saas-guard": {
      featuresForSession: async () => ({
        tier: "saver",
        planId: "saver",
        name: "صفحة ويب",
        billingCycle: "annual",
        isTrial: false,
        pageOnly: true,
        hasInvoices: false,
        hasCustomDomain: false,
      }),
      subscriptionNoticeForSession: async () => null,
    },
  };

  const routeCache = new Map();
  const inviteLib = loadTs("mkn-theme/src/lib/auth/password-setup-invite.ts", routeStubs, routeCache);
  const inviteRoute = loadTs("mkn-theme/src/app/api/clients/[slug]/invite/route.ts", routeStubs, routeCache);
  const setupRoute = loadTs("mkn-theme/src/app/api/auth/setup-password/route.ts", routeStubs, routeCache);
  const loginRoute = loadTs("mkn-theme/src/app/api/admin/login/route.ts", routeStubs, routeCache);

  return {
    mockDb,
    sessionMod,
    reservedMod,
    operatorScopeMod,
    inviteLib,
    inviteRoute,
    setupRoute,
    loginRoute,
    setSession: (s) => {
      activeSession = s;
    },
    setBoundTenant: (b) => {
      activeBoundTenant = b;
    },
    setRequestHost: (h) => {
      activeRequestHost = h;
    },
    setServiceDbGetter: (fn) => {
      serviceDbGetter = fn;
    },
    setSupabaseClientFactory: (fn) => {
      supabaseClientFactory = fn;
    },
    setBoundTenantResolver: (fn) => {
      boundTenantResolver = fn;
    },
  };
}

function assertNoStoreHeaders(res) {
  const cc = (res.headers.get("cache-control") || "").toLowerCase();
  assert.ok(cc.includes("no-store"), `Expected Cache-Control: no-store, got: ${cc}`);
  const robots = (res.headers.get("x-robots-tag") || "").toLowerCase();
  assert.ok(robots.includes("noindex"), `Expected X-Robots-Tag: noindex, got: ${robots}`);
  const ref = (res.headers.get("referrer-policy") || "").toLowerCase();
  assert.equal(ref, "no-referrer", `Expected Referrer-Policy: no-referrer, got: ${ref}`);
}

describe("1. Token generation, SHA-256 hashing, constant-time verify & expiry", () => {
  it("generates 32 random bytes base64url, stores only SHA-256 hex, and verifies in constant time", async () => {
    const { inviteLib, sessionMod } = buildTestHarness();
    const now = Date.parse("2026-12-30T12:00:00.000Z");
    const generated = await inviteLib.generatePasswordSetupInvite(
      "Owner@BestStore.test",
      "admin@mken.live",
      72,
      now
    );

    assert.equal(Buffer.from(generated.rawToken, "base64url").length, 32);
    assert.match(generated.rawToken, /^[A-Za-z0-9_-]{43}$/);
    assert.match(generated.invite.tokenHash, /^[0-9a-f]{64}$/);
    assert.notEqual(generated.invite.tokenHash, generated.rawToken);
    assert.equal(generated.invite.tokenHash, await sessionMod.sha256Hex(generated.rawToken));
    assert.equal(generated.invite.email, "owner@beststore.test");
    assert.equal(generated.invite.createdBy, "admin@mken.live");
    assert.equal(
      Date.parse(generated.invite.expiresAt) - Date.parse(generated.invite.createdAt),
      72 * 60 * 60 * 1000
    );

    // Valid before expiry
    const ok = await inviteLib.verifyPasswordSetupInvite(
      generated.invite,
      generated.rawToken,
      now + 71 * 60 * 60 * 1000
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.email, "owner@beststore.test");

    // Wrong token fails as invalid
    const wrong = await inviteLib.verifyPasswordSetupInvite(
      generated.invite,
      "wrong-token-of-sufficient-length-1234567890",
      now + 1000
    );
    assert.equal(wrong.ok, false);
    assert.equal(wrong.reason, "invalid");

    // Expired with valid token fails as expired
    const expired = await inviteLib.verifyPasswordSetupInvite(
      generated.invite,
      generated.rawToken,
      now + 72 * 60 * 60 * 1000 + 1
    );
    assert.equal(expired.ok, false);
    assert.equal(expired.reason, "expired");

    // Expired with WRONG token still reports "invalid" (does not leak expiry to unauthenticated probe)
    const expiredWrong = await inviteLib.verifyPasswordSetupInvite(
      generated.invite,
      "wrong-token-of-sufficient-length-1234567890",
      now + 72 * 60 * 60 * 1000 + 1
    );
    assert.equal(expiredWrong.ok, false);
    assert.equal(expiredWrong.reason, "invalid");
  });
});

describe("2. Reserved slug, canonical link origin, headers & legacy auth scrubbing", () => {
  it("reserves setup-password in PLATFORM_SYSTEM_SLUGS and configures no-referrer + no-store + noindex", () => {
    const { reservedMod, inviteLib } = buildTestHarness();
    assert.equal(reservedMod.PLATFORM_SYSTEM_SLUGS.has("setup-password"), true);
    assert.equal(reservedMod.isReservedSlug("setup-password"), true);
    assert.equal(reservedMod.isReservedSlug("SETUP-PASSWORD"), true);

    const url = inviteLib.buildPasswordSetupUrl("beststore", "sample_token_123");
    assert.equal(url, "https://www.mken.live/setup-password?slug=beststore&token=sample_token_123");

    const nextCfg = readText("mkn-theme/next.config.ts");
    assert.ok(nextCfg.includes('source: "/setup-password"'));
    assert.ok(nextCfg.includes('key: "Referrer-Policy", value: "no-referrer"'));
    assert.ok(nextCfg.includes('source: "/api/auth/setup-password"'));
    assert.ok(nextCfg.includes('source: "/api/clients/:slug/invite"'));

    const layoutSrc = readText("mkn-theme/src/app/setup-password/layout.tsx");
    assert.ok(layoutSrc.includes('referrer: "no-referrer"'));
    assert.ok(layoutSrc.includes("index: false"));

    const proxySrc = readText("mkn-theme/src/proxy.ts");
    assert.ok(proxySrc.includes('pathname === "/setup-password"'));
    assert.ok(proxySrc.includes('next.headers.set("Referrer-Policy", "no-referrer")'));

    const authJs = readText("mkn-theme/src/server/platform/_lib/handlers/auth.js");
    assert.ok(authJs.includes("delete data.passwordSetupInvite;"));
    assert.ok(authJs.includes("'passwordSetupInvite'"));
  });

  it("ignores spoofed Host / X-Forwarded-Host headers when generating invite links", async () => {
    const h = buildTestHarness({
      tenants: [
        {
          tenant_slug: "beststore",
          business_name: "المخزن الأفضل",
          email: "info@beststore.test",
          phone: "0551234567",
          subscription_status: "active",
          config_data: { brand: { name: "المخزن الأفضل" }, phone: "0551234567" },
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    h.setSession({ email: "admin@mken.live", role: "super" });

    const req = new Request("https://evil.attacker.example/api/clients/beststore/invite", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "evil.attacker.example",
        "x-forwarded-host": "phishing.example.org",
        "x-forwarded-proto": "http",
      },
      body: JSON.stringify({ adminEmail: "owner@beststore-demo.test" }),
    });

    const res = await h.inviteRoute.POST(req, { params: Promise.resolve({ slug: "beststore" }) });
    assert.equal(res.status, 200);
    assertNoStoreHeaders(res);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.ok(
      body.setupUrl.startsWith("https://www.mken.live/setup-password?slug=beststore&token="),
      `Expected canonical origin, got ${body.setupUrl}`
    );
    assert.equal(body.setupUrl.includes("evil.attacker.example"), false);
    assert.equal(body.setupUrl.includes("phishing.example.org"), false);
    assert.ok(body.whatsappShareUrl.startsWith("https://wa.me/966551234567?text="));
    assert.ok(decodeURIComponent(body.whatsappShareUrl).includes(body.setupUrl));
  });
});

describe("3. Authorization on /api/clients/[slug]/invite", () => {
  const baseTenant = {
    tenant_slug: "beststore",
    business_name: "المخزن الأفضل",
    email: "info@beststore.test",
    phone: "0551234567",
    subscription_status: "active",
    config_data: { brand: { name: "المخزن الأفضل" } },
    updated_at: "2026-12-30T10:00:00.000Z",
  };

  it("blocks /api/clients/[slug]/invite in operator-scope allowlist", () => {
    const { operatorScopeMod } = buildTestHarness();
    assert.equal(operatorScopeMod.operatorScopedRequestAllowed("/api/clients/beststore/invite", "GET"), false);
    assert.equal(operatorScopeMod.operatorScopedRequestAllowed("/api/clients/beststore/invite", "POST"), false);
    assert.equal(operatorScopeMod.operatorScopedRequestAllowed("/api/clients/beststore/invite", "DELETE"), false);
    // Regular client profile PUT remains allowed for onboarding operators
    assert.equal(operatorScopeMod.operatorScopedRequestAllowed("/api/clients/beststore", "PUT"), true);
  });

  it("allows only platform super admin and rejects operator, sales, queue-staff, client, bound-host, and anonymous", async () => {
    const h = buildTestHarness({ tenants: [baseTenant] });
    const ctx = { params: Promise.resolve({ slug: "beststore" }) };

    const deniedCases = [
      { name: "anonymous", session: null, bound: null, status: 401 },
      // Staff cookie only -> readAdminSession() returns null
      { name: "queue staff (staff cookie only)", session: null, bound: null, status: 401 },
      { name: "operator (Muse)", session: { email: "muse@mken.live", role: "operator" }, bound: null, status: 403 },
      {
        name: "sales-access session",
        session: { email: "cashier@beststore.test", role: "client", clientSlug: "beststore", access: "sales" },
        bound: null,
        status: 403,
      },
      {
        name: "sales-scoped super anomaly",
        session: { email: "admin@mken.live", role: "super", access: "sales" },
        bound: null,
        status: 403,
      },
      {
        name: "queue-role session",
        session: { email: "desk@beststore.test", role: "client", clientSlug: "beststore", queueRole: "receptionist" },
        bound: null,
        status: 403,
      },
      {
        name: "tenant client admin",
        session: { email: "owner@beststore.test", role: "client", clientSlug: "beststore" },
        bound: null,
        status: 403,
      },
      {
        name: "super admin on bound tenant host",
        session: { email: "admin@mken.live", role: "super" },
        bound: "beststore",
        status: 403,
      },
    ];

    for (const c of deniedCases) {
      h.setSession(c.session);
      h.setBoundTenant(c.bound);

      const getRes = await h.inviteRoute.GET(
        new Request("https://www.mken.live/api/clients/beststore/invite", { method: "GET" }),
        ctx
      );
      assert.equal(getRes.status, c.status, `GET should return ${c.status} for ${c.name}`);
      assertNoStoreHeaders(getRes);

      const postRes = await h.inviteRoute.POST(
        new Request("https://www.mken.live/api/clients/beststore/invite", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ adminEmail: "owner@beststore.test" }),
        }),
        ctx
      );
      assert.equal(postRes.status, c.status, `POST should return ${c.status} for ${c.name}`);
      assertNoStoreHeaders(postRes);

      const delRes = await h.inviteRoute.DELETE(
        new Request("https://www.mken.live/api/clients/beststore/invite", { method: "DELETE" }),
        ctx
      );
      assert.equal(delRes.status, c.status, `DELETE should return ${c.status} for ${c.name}`);
      assertNoStoreHeaders(delRes);
    }

    // Platform super admin allowed
    h.setSession({ email: "admin@mken.live", role: "super" });
    h.setBoundTenant(null);
    const okGet = await h.inviteRoute.GET(
      new Request("https://www.mken.live/api/clients/beststore/invite", { method: "GET" }),
      ctx
    );
    assert.equal(okGet.status, 200);
    assertNoStoreHeaders(okGet);
    const getBody = await okGet.json();
    assert.equal(getBody.success, true);
    assert.equal(getBody.invite.status, "none");
    assert.equal("tokenHash" in getBody.invite, false);
  });
});

describe("4. Email validation & collision prevention", () => {
  it("rejects malformed emails and emails belonging to super-admin, operators, or other tenants", async () => {
    const prevOpEnv = process.env.ADMIN_OPERATOR_EMAIL;
    process.env.ADMIN_OPERATOR_EMAIL = "env-operator@mken.live";

    try {
      const h = buildTestHarness({
        tenants: [
          {
            tenant_slug: "beststore",
            business_name: "المخزن الأفضل",
            email: "contact@beststore.test",
            subscription_status: "active",
            config_data: { brand: { name: "المخزن الأفضل" }, customField: "keep-me" },
            updated_at: "2026-12-30T10:00:00.000Z",
          },
          {
            tenant_slug: "otherstore",
            business_name: "متجر آخر",
            email: "row-other@example.test",
            subscription_status: "active",
            config_data: { adminEmail: "cfg-other@example.test" },
            updated_at: "2026-12-30T10:00:00.000Z",
          },
        ],
        operators: [{ email: "muse@mken.live", active: true }],
      });
      h.setSession({ email: "admin@mken.live", role: "super" });
      const ctx = { params: Promise.resolve({ slug: "beststore" }) };

      async function postEmail(email) {
        return h.inviteRoute.POST(
          new Request("https://www.mken.live/api/clients/beststore/invite", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ adminEmail: email }),
          }),
          ctx
        );
      }

      // Invalid formats -> 400
      for (const bad of ["", "not-an-email", "a..b@example.com", "user@localhost", "a,b@example.com", "a%b@example.com"]) {
        const res = await postEmail(bad);
        assert.equal(res.status, 400, `Expected 400 for invalid email ${JSON.stringify(bad)}`);
      }

      // Collisions -> 409
      for (const collided of [
        "admin@mken.live",
        "ADMIN@MKEM.LIVE",
        "env-operator@mken.live",
        "muse@mken.live",
        "row-other@example.test",
        "CFG-OTHER@EXAMPLE.TEST",
        "rewa@mken.live", // DEFAULT_CLIENTS seed collision
      ]) {
        const res = await postEmail(collided);
        assert.equal(res.status, 409, `Expected 409 for colliding email ${collided}`);
      }

      // Unique email for beststore -> 200 and preserves existing config keys
      const okRes = await postEmail("Owner.Best@Example.Test");
      assert.equal(okRes.status, 200);
      const stored = h.mockDb.tenants.get("beststore");
      assert.equal(stored.config_data.adminEmail, "owner.best@example.test");
      assert.equal(stored.config_data.customField, "keep-me");
      assert.equal(stored.config_data.passwordSetupInvite.email, "owner.best@example.test");
      assert.equal(typeof stored.config_data.passwordSetupInvite.tokenHash, "string");
    } finally {
      if (prevOpEnv === undefined) delete process.env.ADMIN_OPERATOR_EMAIL;
      else process.env.ADMIN_OPERATOR_EMAIL = prevOpEnv;
    }
  });
});

describe("5. Password policy validation (server-side)", () => {
  it("enforces min 8, max 128, letters+digits, and required matching confirmation", () => {
    const { inviteLib } = buildTestHarness();
    const check = inviteLib.validateNewClientPasswordWithConfirm;

    assert.equal(check("Short1a", "Short1a").ok, false); // < 8
    assert.equal(check("a".repeat(120) + "1".repeat(9), "a".repeat(120) + "1".repeat(9)).ok, false); // > 128
    assert.equal(check("OnlyLettersHere", "OnlyLettersHere").ok, false); // no digits
    assert.equal(check("1234567890", "1234567890").ok, false); // no letters
    assert.equal(check("ValidPass2026", "").ok, false); // confirm missing
    assert.equal(check("ValidPass2026", undefined).ok, false); // confirm omitted
    assert.equal(check("ValidPass2026", "ValidPass2027").ok, false); // confirm mismatch

    const ok = check("ValidPass2026", "ValidPass2026");
    assert.equal(ok.ok, true);
    assert.equal(ok.cleanPassword, "ValidPass2026");
  });
});

describe("6. Regeneration, revocation, single-use atomicity, concurrency & /api/admin/login compatibility", () => {
  it("invalidates previous link on regeneration and clears on revoke", async () => {
    const h = buildTestHarness({
      tenants: [
        {
          tenant_slug: "beststore",
          business_name: "المخزن الأفضل",
          email: "info@beststore.test",
          subscription_status: "active",
          config_data: { brand: { name: "المخزن الأفضل" } },
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    h.setSession({ email: "admin@mken.live", role: "super" });
    const ctx = { params: Promise.resolve({ slug: "beststore" }) };

    const r1 = await h.inviteRoute.POST(
      new Request("https://www.mken.live/api/clients/beststore/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminEmail: "first@beststore.test" }),
      }),
      ctx
    );
    const tok1 = new URL((await r1.json()).setupUrl).searchParams.get("token");

    // Regenerate
    const r2 = await h.inviteRoute.POST(
      new Request("https://www.mken.live/api/clients/beststore/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminEmail: "second@beststore.test" }),
      }),
      ctx
    );
    const tok2 = new URL((await r2.json()).setupUrl).searchParams.get("token");
    assert.notEqual(tok1, tok2);

    // Old token fails
    const v1 = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=beststore", {
        headers: { "x-setup-token": tok1, "x-forwarded-for": "10.0.0.1" },
      })
    );
    assert.equal(v1.status, 400);
    assertNoStoreHeaders(v1);

    // New token succeeds and shows updated email
    const v2 = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=beststore", {
        headers: { "x-setup-token": tok2, "x-forwarded-for": "10.0.0.2" },
      })
    );
    assert.equal(v2.status, 200);
    assertNoStoreHeaders(v2);
    const v2Body = await v2.json();
    assert.equal(v2Body.valid, true);
    assert.equal(v2Body.adminEmail, "second@beststore.test");

    // Revoke invalidates token 2
    const del = await h.inviteRoute.DELETE(
      new Request("https://www.mken.live/api/clients/beststore/invite", { method: "DELETE" }),
      ctx
    );
    assert.equal(del.status, 200);
    const v2AfterRevoke = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=beststore", {
        headers: { "x-setup-token": tok2, "x-forwarded-for": "10.0.0.3" },
      })
    );
    assert.equal(v2AfterRevoke.status, 400);
  });

  it("enforces atomic single-use under concurrent submits, preserves concurrent config edits, and signs in through /api/admin/login", async () => {
    const h = buildTestHarness({
      tenants: [
        {
          tenant_slug: "beststore",
          business_name: "المخزن الأفضل",
          email: "info@beststore.test",
          subscription_status: "active",
          config_data: {
            brand: { name: "المخزن الأفضل" },
            phone: "0550001111",
          },
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    h.setSession({ email: "admin@mken.live", role: "super" });

    const genRes = await h.inviteRoute.POST(
      new Request("https://www.mken.live/api/clients/beststore/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminEmail: "merchant@beststore.test" }),
      }),
      { params: Promise.resolve({ slug: "beststore" }) }
    );
    const genBody = await genRes.json();
    const rawTok = new URL(genBody.setupUrl).searchParams.get("token");

    // Simulate an unrelated concurrent edit to config_data.brand.tagline right before the first CAS write
    let injectedUnrelatedEdit = false;
    h.mockDb.setOnBeforeUpdate(async ({ tenants }) => {
      if (!injectedUnrelatedEdit) {
        injectedUnrelatedEdit = true;
        const cur = tenants.get("beststore");
        tenants.set("beststore", {
          ...cur,
          config_data: {
            ...cur.config_data,
            brand: { ...cur.config_data.brand, tagline: "تحديث متزامن يجب الحفاظ عليه" },
          },
          updated_at: "2026-12-30T10:05:00.000Z",
        });
      }
    });

    const chosenCred = "StoreSecret#2026";
    // Fire two concurrent submissions with the same token
    const submitReq = (ip) =>
      new Request("https://www.mken.live/api/auth/setup-password", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify({
          slug: "beststore",
          token: rawTok,
          password: chosenCred,
          confirmPassword: chosenCred,
        }),
      });

    const [resA, resB] = await Promise.all([
      h.setupRoute.POST(submitReq("10.1.0.1")),
      h.setupRoute.POST(submitReq("10.1.0.2")),
    ]);

    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [200, 400], `Exactly one concurrent submission may succeed, got ${statuses}`);

    const winnerRes = resA.status === 200 ? resA : resB;
    assertNoStoreHeaders(winnerRes);
    const winnerBody = await winnerRes.json();
    assert.equal(winnerBody.success, true);
    assert.equal(winnerBody.loggedIn, true);
    assert.equal(winnerBody.adminEmail, "merchant@beststore.test");

    // Verify issued session cookie is scoped strictly to tenant "beststore" as role "client"
    const sessionCookie = winnerRes.cookies.get(h.sessionMod.ADMIN_COOKIE);
    assert.ok(sessionCookie && sessionCookie.value, "Expected mkn_admin_session cookie");
    const decodedSession = await h.sessionMod.verifySessionToken(sessionCookie.value);
    assert.deepEqual(decodedSession, {
      email: "merchant@beststore.test",
      role: "client",
      clientSlug: "beststore",
    });

    // Verify concurrent unrelated edit was preserved, invite removed, and hash stored
    const rowAfter = h.mockDb.tenants.get("beststore");
    assert.equal(rowAfter.config_data.brand.tagline, "تحديث متزامن يجب الحفاظ عليه");
    assert.equal(rowAfter.config_data.phone, "0550001111");
    assert.equal(rowAfter.config_data.passwordSetupInvite, undefined);
    assert.equal(rowAfter.config_data.adminEmail, "merchant@beststore.test");
    assert.equal(
      rowAfter.config_data.adminPasswordHash,
      await h.sessionMod.sha256Hex(chosenCred)
    );
    assert.ok(rowAfter.config_data.passwordSetAt);

    // Re-use after consumption fails
    const reuseRes = await h.setupRoute.POST(submitReq("10.1.0.3"));
    assert.equal(reuseRes.status, 400);

    // End-to-end verification: the stored hash logs in via /api/admin/login unchanged,
    // and wrong passwords return 401 deterministically whether Supabase env vars are unset,
    // set with auth rejection, or throwing inside createClient/signInWithPassword.
    const postLogin = (email, cred, ip) =>
      h.loginRoute.POST(
        new Request("https://www.mken.live/api/admin/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": ip },
          body: JSON.stringify({ email, password: cred }),
        })
      );

    await withSupabaseAnonEnv(null, async () => {
      const loginOk = await postLogin("MERCHANT@BESTSTORE.TEST", chosenCred, "10.2.0.1");
      assert.equal(loginOk.status, 200);
      const loginOkBody = await loginOk.json();
      assert.equal(loginOkBody.success, true);
      assert.equal(loginOkBody.role, "client");
      assert.equal(loginOkBody.clientSlug, "beststore");

      const loginWrong = await postLogin("merchant@beststore.test", "WrongPassword999", "10.2.0.2");
      assert.equal(loginWrong.status, 401);
    });

    await withSupabaseAnonEnv(
      { SUPABASE_URL: "https://dummy-project.supabase.test", SUPABASE_KEY: "dummy-anon-key" },
      async () => {
        // Mock Supabase client rejecting invalid credentials
        const loginOk = await postLogin("MERCHANT@BESTSTORE.TEST", chosenCred, "10.2.0.3");
        assert.equal(loginOk.status, 200);

        const loginWrong = await postLogin("merchant@beststore.test", "WrongPassword999", "10.2.0.4");
        assert.equal(loginWrong.status, 401);

        // Production fix stands on its own when createClient throws
        h.setSupabaseClientFactory(() => {
          throw new Error("Simulated createClient failure");
        });
        const loginWrongClientThrow = await postLogin("merchant@beststore.test", "WrongPassword999", "10.2.0.5");
        assert.equal(loginWrongClientThrow.status, 401);
        const loginOkClientThrow = await postLogin("MERCHANT@BESTSTORE.TEST", chosenCred, "10.2.0.6");
        assert.equal(loginOkClientThrow.status, 200);

        // Production fix stands on its own when signInWithPassword throws
        h.setSupabaseClientFactory(() => ({
          auth: {
            signInWithPassword: async () => {
              throw new Error("Simulated auth network failure");
            },
            signOut: async () => ({ error: null }),
          },
        }));
        const loginWrongSignInThrow = await postLogin("merchant@beststore.test", "WrongPassword999", "10.2.0.7");
        assert.equal(loginWrongSignInThrow.status, 401);
        const loginOkSignInThrow = await postLogin("MERCHANT@BESTSTORE.TEST", chosenCred, "10.2.0.8");
        assert.equal(loginOkSignInThrow.status, 200);
      }
    );
  });
});

describe("7. Blocked subscription, generic slug errors, cross-tenant host & IP+token rate limiting", () => {
  it("refuses blocked subscriptions, returns identical generic errors for missing slug vs bad token, and blocks cross-tenant host", async () => {
    const h = buildTestHarness({
      tenants: [
        {
          tenant_slug: "suspendedstore",
          business_name: "متجر موقوف",
          subscription_status: "suspended",
          config_data: { brand: { name: "متجر موقوف" } },
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    h.setSession({ email: "admin@mken.live", role: "super" });
    const genRes = await h.inviteRoute.POST(
      new Request("https://www.mken.live/api/clients/suspendedstore/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminEmail: "owner@suspended.test" }),
      }),
      { params: Promise.resolve({ slug: "suspendedstore" }) }
    );
    const validTok = new URL((await genRes.json()).setupUrl).searchParams.get("token");

    // Non-existent slug vs existing slug with wrong token -> IDENTICAL status & message
    const missingSlugRes = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=does-not-exist-xyz", {
        headers: { "x-setup-token": "invalid-token-0123456789abcdef", "x-forwarded-for": "10.3.0.1" },
      })
    );
    const wrongTokRes = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=suspendedstore", {
        headers: { "x-setup-token": "invalid-token-0123456789abcdef", "x-forwarded-for": "10.3.0.2" },
      })
    );
    assert.equal(missingSlugRes.status, 400);
    assert.equal(wrongTokRes.status, 400);
    assert.equal((await missingSlugRes.json()).message, (await wrongTokRes.json()).message);

    // Valid token on suspended tenant -> 403 on GET and POST
    const blockedGet = await h.setupRoute.GET(
      new Request("https://www.mken.live/api/auth/setup-password?slug=suspendedstore", {
        headers: { "x-setup-token": validTok, "x-forwarded-for": "10.3.0.3" },
      })
    );
    assert.equal(blockedGet.status, 403);
    assertNoStoreHeaders(blockedGet);

    const blockedPost = await h.setupRoute.POST(
      new Request("https://www.mken.live/api/auth/setup-password", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.3.0.4" },
        body: JSON.stringify({
          slug: "suspendedstore",
          token: validTok,
          password: "ValidPass2026",
          confirmPassword: "ValidPass2026",
        }),
      })
    );
    assert.equal(blockedPost.status, 403);
    assertNoStoreHeaders(blockedPost);

    // Cross-tenant host rejected before consuming
    h.setBoundTenant("other-tenant");
    const crossHostRes = await h.setupRoute.POST(
      new Request("https://other-tenant.mken.live/api/auth/setup-password", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.3.0.5" },
        body: JSON.stringify({
          slug: "suspendedstore",
          token: validTok,
          password: "ValidPass2026",
          confirmPassword: "ValidPass2026",
        }),
      })
    );
    assert.equal(crossHostRes.status, 403);
  });

  it("rate-limits both by IP and by token hash (even across rotating IPs)", async () => {
    const { inviteLib } = buildTestHarness();
    const limiter = inviteLib.createSetupRateLimiter({
      windowMs: 60_000,
      ipMax: 3,
      tokenMax: 2,
    });
    const t0 = 1_700_000_000_000;

    // Token-hash limit hits after 2 attempts even when IP rotates on every request
    assert.equal((await limiter.check("192.0.2.1", "tok-shared-abc1234567890", t0)).limited, false);
    assert.equal((await limiter.check("192.0.2.2", "tok-shared-abc1234567890", t0 + 100)).limited, false);
    const tokenLimited = await limiter.check("192.0.2.3", "tok-shared-abc1234567890", t0 + 200);
    assert.equal(tokenLimited.limited, true);
    assert.equal(tokenLimited.scope, "token");
    assert.ok(tokenLimited.retryAfterSec >= 1);

    // IP limit hits after 3 attempts even with distinct tokens
    limiter.reset();
    assert.equal((await limiter.check("198.51.100.9", "tok-a-1234567890123456", t0)).limited, false);
    assert.equal((await limiter.check("198.51.100.9", "tok-b-1234567890123456", t0 + 10)).limited, false);
    assert.equal((await limiter.check("198.51.100.9", "tok-c-1234567890123456", t0 + 20)).limited, false);
    const ipLimited = await limiter.check("198.51.100.9", "tok-d-1234567890123456", t0 + 30);
    assert.equal(ipLimited.limited, true);
    assert.equal(ipLimited.scope, "ip");
  });

  it("returns HTTP 429 with Retry-After and no-store headers on /api/auth/setup-password when rate limited", async () => {
    const h = buildTestHarness({
      tenants: [
        {
          tenant_slug: "beststore",
          business_name: "المخزن الأفضل",
          subscription_status: "active",
          config_data: { brand: { name: "المخزن الأفضل" } },
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    h.inviteLib.setupPasswordRateLimiter.reset();

    const sharedTok = "repeated-probe-token-0123456789abcdef";
    let lastRes = null;
    for (let i = 0; i < h.inviteLib.SETUP_TOKEN_RATE_LIMIT + 1; i++) {
      lastRes = await h.setupRoute.GET(
        new Request("https://www.mken.live/api/auth/setup-password?slug=beststore", {
          headers: {
            "x-setup-token": sharedTok,
            "x-forwarded-for": `203.0.113.${i + 1}`,
          },
        })
      );
    }
    assert.equal(lastRes.status, 429);
    assertNoStoreHeaders(lastRes);
    assert.ok(Number(lastRes.headers.get("retry-after")) >= 1);
  });
});

describe("8. Super-admin-only UI rendering & no token logging", () => {
  it("renders TenantAdminInviteCard only for super admin and never logs tokens/passwords in routes", () => {
    const i18n = loadTs("mkn-theme/src/lib/i18n/index.ts");
    const iconProxy = new Proxy(
      {},
      {
        get: (_, name) => (props) => React.createElement("svg", { "data-icon": String(name), ...props }),
      }
    );

    function renderCard(isSuperAdmin) {
      const mod = loadTs(
        "mkn-theme/src/components/admin/TenantAdminInviteCard.tsx",
        {
          "lucide-react": iconProxy,
          "@/context/AdminContext": { useAdmin: () => ({ isSuperAdmin }) },
          "@/context/AppContext": { useApp: () => ({ showToast: () => {} }) },
          "@/context/LanguageContext": {
            useLanguage: () => ({ locale: "ar", t: i18n.createTranslator("ar") }),
          },
        },
        new Map()
      );
      return ReactDOMServer.renderToStaticMarkup(
        React.createElement(mod.TenantAdminInviteCard, {
          slug: "beststore",
          initialAdminEmail: "owner@beststore.test",
        })
      );
    }

    assert.equal(renderCard(false), "", "Non-super-admin must not see TenantAdminInviteCard");
    const superHtml = renderCard(true);
    assert.ok(superHtml.includes("دخول مدير المنشأة"), "Super admin must see the section title");
    assert.ok(superHtml.includes("مشرف المنصة فقط"));

    // Verify no console logging in invite/setup routes
    for (const rel of [
      "mkn-theme/src/lib/auth/password-setup-invite.ts",
      "mkn-theme/src/app/api/clients/[slug]/invite/route.ts",
      "mkn-theme/src/app/api/auth/setup-password/route.ts",
    ]) {
      const src = readText(rel);
      assert.equal(/\bconsole\.(?:log|warn|error|info|debug)\b/.test(src), false, `Must not console-log in ${rel}`);
    }
  });
});

describe("9. Fake/unverifiable tokens return generic 4xx even when DB errors, throws, or is unconfigured", () => {
  const sampleCred = "ValidPass2026";
  const fakeTokens = ["fake", "fake-token-0123456789abcdef0123456789abcdef"];

  function createErrorDb(errObj) {
    const chain = {
      select: () => chain,
      update: () => chain,
      eq: () => chain,
      is: () => chain,
      ilike: () => chain,
      filter: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: null, error: errObj }),
      then: (resolve, reject) => Promise.resolve({ data: null, error: errObj }).then(resolve, reject),
    };
    return { from: () => chain };
  }

  function createAsyncThrowingDb(errMessage) {
    const chain = {
      select: () => chain,
      update: () => chain,
      eq: () => chain,
      is: () => chain,
      ilike: () => chain,
      filter: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        throw new Error(errMessage);
      },
      then: (resolve, reject) => Promise.reject(new Error(errMessage)).then(resolve, reject),
    };
    return { from: () => chain };
  }

  it("returns generic 400 (no-store, no detail leak) for GET and POST when DB returns an error, throws, or is unconfigured", async () => {
    const scenarios = [
      {
        name: "DB returns permission denied error",
        secretDetail: "permission denied for table mken_saas_clients",
        configure: (h) => {
          h.setServiceDbGetter(() =>
            createErrorDb({ code: "42501", message: "permission denied for table mken_saas_clients" })
          );
        },
      },
      {
        name: "DB returns invalid API key error",
        secretDetail: "Invalid API key",
        configure: (h) => {
          h.setServiceDbGetter(() => createErrorDb({ message: "Invalid API key" }));
        },
      },
      {
        name: "DB client factory throws synchronously",
        secretDetail: "Invalid supabaseUrl internal-secret",
        configure: (h) => {
          h.setServiceDbGetter(() => {
            throw new Error("Invalid supabaseUrl internal-secret");
          });
        },
      },
      {
        name: "DB client .from() throws synchronously",
        secretDetail: "sync-from-boom",
        configure: (h) => {
          h.setServiceDbGetter(() => ({
            from: () => {
              throw new Error("sync-from-boom");
            },
          }));
        },
      },
      {
        name: "DB client query rejects asynchronously",
        secretDetail: "ECONNREFUSED db.internal",
        configure: (h) => {
          h.setServiceDbGetter(() => createAsyncThrowingDb("ECONNREFUSED db.internal"));
        },
      },
      {
        name: "DB not configured (getServiceRoleDb returns null)",
        secretDetail: "SUPABASE_SERVICE_ROLE_KEY",
        configure: (h) => {
          h.setServiceDbGetter(() => null);
        },
      },
      {
        name: "bound-host resolution throws",
        secretDetail: "custom-domain-db-error",
        configure: (h) => {
          h.setBoundTenantResolver(async () => {
            throw new Error("custom-domain-db-error");
          });
        },
      },
    ];

    let ipCounter = 1;
    for (const scenario of scenarios) {
      const h = buildTestHarness();
      h.inviteLib.setupPasswordRateLimiter.reset();
      scenario.configure(h);

      for (const fakeTok of fakeTokens) {
        const getIp = `198.51.100.${ipCounter++}`;
        const getRes = await h.setupRoute.GET(
          new Request("https://preview.example.vercel.app/api/auth/setup-password?slug=beststore", {
            headers: {
              "x-setup-token": fakeTok,
              "x-forwarded-for": getIp,
            },
          })
        );
        assert.equal(
          getRes.status,
          400,
          `GET should return 400 for ${scenario.name} (token=${fakeTok}), got ${getRes.status}`
        );
        assertNoStoreHeaders(getRes);
        const getBody = await getRes.json();
        assert.equal(getBody.valid, false);
        assert.equal(getBody.message, h.inviteLib.INVALID_INVITE_MESSAGE);
        assert.equal(JSON.stringify(getBody).includes(scenario.secretDetail), false);

        const postIp = `198.51.100.${ipCounter++}`;
        const postRes = await h.setupRoute.POST(
          new Request("https://preview.example.vercel.app/api/auth/setup-password", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-forwarded-for": postIp,
            },
            body: JSON.stringify({
              slug: "beststore",
              token: fakeTok,
              password: sampleCred,
              confirmPassword: sampleCred,
            }),
          })
        );
        assert.equal(
          postRes.status,
          400,
          `POST should return 400 for ${scenario.name} (token=${fakeTok}), got ${postRes.status}`
        );
        assertNoStoreHeaders(postRes);
        const postBody = await postRes.json();
        assert.equal(postBody.success, false);
        assert.equal(postBody.message, h.inviteLib.INVALID_INVITE_MESSAGE);
        assert.equal(JSON.stringify(postBody).includes(scenario.secretDetail), false);
      }
    }
  });

  it("keeps rate limiting active on /api/auth/setup-password even when DB is not configured", async () => {
    const h = buildTestHarness();
    h.inviteLib.setupPasswordRateLimiter.reset();
    h.setServiceDbGetter(() => null);

    const sharedTok = "unconfigured-db-probe-token-0123456789";
    let lastRes = null;
    for (let i = 0; i < h.inviteLib.SETUP_TOKEN_RATE_LIMIT + 1; i++) {
      lastRes = await h.setupRoute.GET(
        new Request("https://preview.example.vercel.app/api/auth/setup-password?slug=beststore", {
          headers: {
            "x-setup-token": sharedTok,
            "x-forwarded-for": `203.0.113.${50 + i}`,
          },
        })
      );
    }
    assert.equal(lastRes.status, 429);
    assertNoStoreHeaders(lastRes);
    assert.ok(Number(lastRes.headers.get("retry-after")) >= 1);
  });

  it("keeps 503 on admin invite API for missing/unusable DB and never leaks internal error details", async () => {
    const h = buildTestHarness();
    h.setSession({ email: "admin@mken.live", role: "super" });
    const ctx = { params: Promise.resolve({ slug: "beststore" }) };

    h.setServiceDbGetter(() => null);
    const missingGet = await h.inviteRoute.GET(
      new Request("https://www.mken.live/api/clients/beststore/invite", { method: "GET" }),
      ctx
    );
    assert.equal(missingGet.status, 503);
    assertNoStoreHeaders(missingGet);

    h.setServiceDbGetter(() => {
      throw new Error("secret-service-url-detail");
    });
    const throwingCreatePost = await h.inviteRoute.POST(
      new Request("https://www.mken.live/api/clients/beststore/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminEmail: "owner@beststore.test" }),
      }),
      ctx
    );
    assert.equal(throwingCreatePost.status, 503);
    assertNoStoreHeaders(throwingCreatePost);
    assert.equal(JSON.stringify(await throwingCreatePost.json()).includes("secret-service-url-detail"), false);

    h.setServiceDbGetter(() => createAsyncThrowingDb("secret-postgres-detail"));
    const throwingQueryDel = await h.inviteRoute.DELETE(
      new Request("https://www.mken.live/api/clients/beststore/invite", { method: "DELETE" }),
      ctx
    );
    assert.equal(throwingQueryDel.status, 500);
    assertNoStoreHeaders(throwingQueryDel);
    assert.equal(JSON.stringify(await throwingQueryDel.json()).includes("secret-postgres-detail"), false);
  });
});
