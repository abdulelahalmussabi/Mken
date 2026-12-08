'use strict';

const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function listFiles(dirRel, exts) {
  const out = [];
  const start = path.join(ROOT, dirRel);
  if (!fs.existsSync(start)) return out;
  const stack = [start];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.next') continue;
        stack.push(full);
      } else if (exts.some((ext) => entry.name.endsWith(ext))) {
        out.push(full);
      }
    }
  }
  return out;
}

function loadTsModule(relPath, mocks) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (id) => {
    if (mocks && Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!found) throw new Error('Missing aliased module: ' + id);
      return loadTsModule(found, mocks);
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function testMigrationAndSqlHardening() {
  const migrationPath = 'supabase/migrations/20261207223000_lock_mken_saas_clients.sql';
  const migration = read(migrationPath);
  assert.ok(/ENABLE ROW LEVEL SECURITY/i.test(migration), 'Migration must enable RLS');
  assert.ok(migration.includes('DROP POLICY IF EXISTS "Full access for all operations" ON public.mken_saas_clients'), 'Migration must drop permissive policy');
  assert.ok(/REVOKE ALL ON TABLE public\.mken_saas_clients FROM PUBLIC,\s*anon,\s*authenticated/i.test(migration), 'Migration must revoke PUBLIC/anon/authenticated');
  assert.ok(/GRANT ALL ON TABLE public\.mken_saas_clients TO service_role/i.test(migration), 'Migration must grant to service_role');
  assert.ok(/FOR ALL\s+TO service_role/i.test(migration), 'Migration must restrict policy to service_role');
  assert.ok(!/FORCE ROW LEVEL SECURITY/i.test(migration), 'Must not force RLS so SECURITY DEFINER mken_get_public_config still works');

  const setupSql = read('scripts/setup-db.sql');
  assert.ok(setupSql.includes('REVOKE ALL ON TABLE mken_saas_clients FROM PUBLIC, anon, authenticated;'));
  assert.ok(setupSql.includes('CREATE POLICY "service_role_full_access_mken_saas_clients" ON mken_saas_clients FOR ALL TO service_role'));
  assert.ok(!setupSql.includes('CREATE POLICY "Allow owner manage client" ON mken_saas_clients'));

  const browserDb = read('mkn-theme/public/js/supabase-db.js');
  assert.ok(browserDb.includes('REVOKE ALL ON TABLE mken_saas_clients FROM PUBLIC, anon, authenticated;'));
  assert.ok(!browserDb.includes('CREATE POLICY "Allow owner manage client" ON mken_saas_clients'));
}

function testZeroBrowserOrAnonCallers() {
  const publicFiles = listFiles('mkn-theme/public', ['.js', '.html']);
  for (const file of publicFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const match = content.match(/\.from\(\s*['"`]mken_saas_clients['"`]\s*\)/);
    assert.ok(!match, 'Public browser asset must not query mken_saas_clients directly: ' + path.relative(ROOT, file));
  }

  for (const relDir of ['mkn-theme/src/context', 'mkn-theme/src/components']) {
    for (const file of listFiles(relDir, ['.ts', '.tsx', '.js', '.jsx'])) {
      const content = fs.readFileSync(file, 'utf8');
      assert.ok(!/\.from\(\s*['"`]mken_saas_clients['"`]\s*\)/.test(content), 'Client component/context must not query mken_saas_clients: ' + path.relative(ROOT, file));
    }
  }

  const linkEnv = read('scripts/link-theme-env.cjs');
  assert.ok(!linkEnv.includes('source.SUPABASE_SERVICE_ROLE_KEY = source.SUPABASE_KEY'), 'link-theme-env.cjs must never copy anon key into SUPABASE_SERVICE_ROLE_KEY');

  for (const scriptRel of [
    'scripts/whatsapp-scheduler.mjs',
    'scripts/verify-tenant-bridge.cjs',
    'scripts/check-admin-tenant.cjs',
    'scripts/check-all-users.cjs',
    'scripts/compare-mahrusa-tenants.cjs',
    'scripts/inspect-almahrusa-config.cjs',
    'scripts/inspect-almahrusa-services.cjs',
    'scripts/inspect-occasion-config.cjs',
    'scripts/inspect-services-summary.cjs',
    'scripts/inspect-tenant.cjs',
    'scripts/merge-mahrusa-tenants.cjs',
    'scripts/query-tenant-config.cjs',
    'scripts/query-tenant-config.js',
    'scripts/test-live-login.cjs',
  ]) {
    const src = read(scriptRel);
    assert.ok(!src.includes("from('mken_saas_clients')") || src.includes('SUPABASE_SERVICE_ROLE_KEY'), scriptRel + ' must use SUPABASE_SERVICE_ROLE_KEY rather than anon supabase-config');
    if (scriptRel !== 'scripts/test-live-login.cjs') {
      assert.ok(!src.includes('/api/v1/auth/supabase-config'), scriptRel + ' must not fetch anon supabase-config for mken_saas_clients queries');
    }
  }
}

function testGetTenantDbUsesServiceRoleOnly() {
  const prevEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_KEY: process.env.SUPABASE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  };
  const calls = [];
  const fakeSupabaseJs = {
    createClient(url, key) {
      calls.push({ url, key });
      return { url, key };
    },
  };

  try {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_KEY = 'public-client-value';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-next-value';
    process.env.SUPABASE_ANON_KEY = 'public-fallback-value';

    const modNoService = loadTsModule('mkn-theme/src/lib/mken/tenant.ts', {
      '@supabase/supabase-js': fakeSupabaseJs,
    });
    assert.strictEqual(modNoService.getTenantDb(), null, 'getTenantDb must return null when only anon keys exist');
    assert.strictEqual(calls.length, 0);

    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-role-unit-check';
    const modWithService = loadTsModule('mkn-theme/src/lib/mken/tenant.ts', {
      '@supabase/supabase-js': fakeSupabaseJs,
    });
    const db = modWithService.getTenantDb();
    assert.ok(db, 'getTenantDb must return client when SUPABASE_SERVICE_ROLE_KEY is configured');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].key, 'srv-role-unit-check');
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function testMerchantTenantsRoute() {
  const routeSrc = read('mkn-theme/src/app/api/merchant/tenants/route.ts');
  assert.ok(routeSrc.includes('getServiceRoleDb'));

  let queriedWithEq = null;
  const fakeDb = {
    auth: {
      async getUser(jwt) {
        if (jwt === 'valid-jwt-u1') return { data: { user: { id: 'user-1' } }, error: null };
        return { data: { user: null }, error: { message: 'invalid' } };
      },
    },
    from(table) {
      assert.strictEqual(table, 'mken_saas_clients');
      return {
        select(cols) {
          assert.strictEqual(cols, 'tenant_slug, business_name');
          return {
            async eq(col, val) {
              queriedWithEq = { col, val };
              return {
                data: [
                  { tenant_slug: 'shop-a', business_name: 'Shop A' },
                  { tenant_slug: '_mken_platform', business_name: 'Internal' },
                  { tenant_slug: 'shop-a', business_name: 'Dup' },
                ],
                error: null,
              };
            },
          };
        },
      };
    },
  };

  const nextResponseMock = {
    NextResponse: {
      json(body, init) {
        return { status: (init && init.status) || 200, body };
      },
    },
  };

  const mod = loadTsModule('mkn-theme/src/app/api/merchant/tenants/route.ts', {
    'next/server': nextResponseMock,
    '@/lib/mken/tenant': {
      TENANT_TABLE: 'mken_saas_clients',
      getServiceRoleDb: () => fakeDb,
      isPlatformSlug: (slug) => slug === '_mken_platform',
    },
    '@/lib/supabase/server': {
      createClientServer: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
    },
  });

  const unauthRes = await mod.GET(new Request('http://localhost/api/merchant/tenants'));
  assert.strictEqual(unauthRes.status, 401);

  const authRes = await mod.GET(new Request('http://localhost/api/merchant/tenants', {
    headers: { Authorization: 'Bearer valid-jwt-u1' },
  }));
  assert.strictEqual(authRes.status, 200);
  assert.deepStrictEqual(queriedWithEq, { col: 'owner_id', val: 'user-1' });
  assert.deepStrictEqual(authRes.body.tenants, [{ slug: 'shop-a', name: 'Shop A' }]);
}

function createFakeAuthSupabase(initialRows, initialUsers) {
  const rows = initialRows.map((r) => JSON.parse(JSON.stringify(r)));
  const users = new Map(Object.entries(initialUsers || {}));
  const deletedUsers = [];

  function findRow(filters) {
    return rows.find((r) => filters.every((f) => (f.type === 'eq' ? r[f.col] === f.val : true)));
  }

  return {
    rows,
    deletedUsers,
    auth: {
      async getUser(jwt) {
        const u = users.get(jwt);
        if (!u) return { data: { user: null }, error: { message: 'invalid' } };
        return { data: { user: u }, error: null };
      },
      admin: {
        async createUser({ email }) {
          const id = 'new-user-' + (users.size + 1);
          const u = { id, email, email_confirmed_at: new Date().toISOString() };
          users.set('jwt-' + id, u);
          return { data: { user: u }, error: null };
        },
        async deleteUser(id) {
          deletedUsers.push(id);
          return { data: {}, error: null };
        },
      },
    },
    from(table) {
      assert.strictEqual(table, 'mken_saas_clients');
      const state = { filters: [], updateData: null };
      const chain = {
        select() { return chain; },
        eq(col, val) { state.filters.push({ type: 'eq', col, val }); return chain; },
        is(col, val) { state.filters.push({ type: 'eq', col, val }); return chain; },
        limit() { return chain; },
        async maybeSingle() {
          if (state.updateData) {
            const row = findRow(state.filters);
            if (row) Object.assign(row, JSON.parse(JSON.stringify(state.updateData)));
            return { data: row || null, error: null };
          }
          return { data: findRow(state.filters) || null, error: null };
        },
        update(patch) {
          state.updateData = patch;
          return {
            eq(col, val) {
              state.filters.push({ type: 'eq', col, val });
              const row = findRow(state.filters);
              if (row) Object.assign(row, JSON.parse(JSON.stringify(patch)));
              return { error: null, is() { return { error: null }; } };
            },
          };
        },
        async insert(doc) {
          if (doc.tenant_slug === 'trigger-insert-fail') {
            return { error: { message: 'forced insert error' } };
          }
          rows.push(JSON.parse(JSON.stringify(doc)));
          return { error: null };
        },
      };
      return chain;
    },
  };
}

function makeMockRes() {
  const out = { statusCode: 200, body: null };
  const res = {
    status(code) { out.statusCode = code; return res; },
    json(payload) { out.body = payload; return out; },
    setHeader() {},
  };
  return { res, out };
}

function makeMockReq(opts) {
  return Object.assign({
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, opts);
}

async function testAuthHandlerEndpoints() {
  const prevLoad = Module._load;
  const authPath = path.join(ROOT, 'mkn-theme/src/server/platform/_lib/handlers/auth.js');
  const sbEnvPath = path.join(ROOT, 'mkn-theme/src/server/platform/_lib/supabase-env.js');

  const fakeSb = createFakeAuthSupabase(
    [
      {
        id: 'row-demo',
        tenant_slug: 'demo',
        owner_id: 'owner-1',
        business_name: 'Demo Club',
        email: 'owner1@example.com',
        phone: '966500000001',
        subscription_status: 'active',
        subscription_start: null,
        subscription_end: '2027-01-01T00:00:00.000Z',
        subscription_tier: 'pro',
        config_data: {
          brand: { name: 'Demo Club', tagline: 'hi', logo: '' },
          whatsappApi: { enabled: true, provider: 'meta', token: 'wa-secret-val', instanceId: 'inst-1', phoneNumberId: 'pn-1' },
          payment: { enabled: true, publishableKey: 'pk-pub', secretKey: 'sk-priv' },
          zatcaConfig: { vatNumber: '300000000000003', secret: 'z-priv', certificate: 'z-cert' },
          adminPasswordHash: 'hash-val',
          adminEmail: 'owner1@example.com',
          gbp: { accessToken: 'gbp-tok' },
          adsGoogle: { refreshToken: 'gads-tok' },
          adsMeta: { token: 'meta-tok' },
          hockeyCoaching: {
            coachName: 'Coach A',
            coachPin: '4321',
            players: [{ id: 'pl-2', name: 'Expired', phone: '966500000099', status: 'expired' }],
            activePoll: {
              question: 'Next?',
              status: 'active',
              timings: [{ id: 't1', label: '5 PM', votes: 0 }],
              locations: [{ id: 'l1', name: 'Rink', votes: 0 }],
              votedPhones: [],
            },
          },
        },
      },
    ],
    {
      'jwt-owner-1': { id: 'owner-1', email: 'owner1@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
      'jwt-other': { id: 'other-2', email: 'other2@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
    }
  );

  const prevEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    ADMIN_PIN: process.env.ADMIN_PIN,
  };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-role-test-value';
  process.env.ADMIN_PIN = '987654';

  delete require.cache[authPath];
  Module._load = function (request, parent, isMain) {
    if (request === '@supabase/supabase-js') {
      return { createClient: () => fakeSb };
    }
    return prevLoad.apply(this, arguments);
  };

  let authHandler;
  try {
    delete require.cache[sbEnvPath];
    authHandler = require(authPath);
  } finally {
    Module._load = prevLoad;
  }

  try {
    // 1. GET public-config scrubs secrets
    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({ method: 'GET', url: '/api/v1/auth/public-config?tenant=demo', query: { type: 'public-config', tenant: 'demo' } }), res);
      assert.strictEqual(out.statusCode, 200);
      assert.strictEqual(out.body.success, true);
      const cfg = out.body.config;
      assert.strictEqual(cfg.whatsappApi.token, undefined);
      assert.strictEqual(cfg.whatsappApi.instanceId, undefined);
      assert.strictEqual(cfg.payment.secretKey, undefined);
      assert.strictEqual(cfg.zatcaConfig.secret, undefined);
      assert.strictEqual(cfg.zatcaConfig.certificate, undefined);
      assert.strictEqual(cfg.zatcaConfig.vatNumber, '300000000000003');
      assert.strictEqual(cfg.adminPasswordHash, undefined);
      assert.strictEqual(cfg.gbp, undefined);
      assert.strictEqual(cfg.hockeyCoaching.coachPin, undefined);
      assert.strictEqual(cfg.hockeyCoaching.coachName, 'Coach A');
    }

    // 2. verify-coach-pin issues HMAC coachToken & coaching-update rejects unauthorized vs accepts coachToken preserving coachPin
    let coachToken = '';
    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/admin-login?action=verify-coach-pin',
        query: { type: 'admin-login', action: 'verify-coach-pin' },
        body: { tenantSlug: 'demo', pin: '4321', coachingType: 'hockeyCoaching' },
      }), res);
      assert.strictEqual(out.statusCode, 200);
      assert.strictEqual(out.body.success, true);
      assert.ok(out.body.coachToken, 'verify-coach-pin must issue HMAC coachToken');
      coachToken = out.body.coachToken;
    }

    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/coaching-update',
        query: { type: 'coaching-update' },
        body: { tenantSlug: 'demo', coachingType: 'hockeyCoaching', sectionData: { coachName: 'Hacked' } },
      }), res);
      assert.strictEqual(out.statusCode, 401);
    }

    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/coaching-update',
        query: { type: 'coaching-update' },
        body: {
          tenantSlug: 'demo',
          coachingType: 'hockeyCoaching',
          coachToken,
          sectionData: { coachName: 'Coach Updated', players: fakeSb.rows[0].config_data.hockeyCoaching.players, activePoll: fakeSb.rows[0].config_data.hockeyCoaching.activePoll },
        },
      }), res);
      assert.strictEqual(out.statusCode, 200);
      assert.strictEqual(fakeSb.rows[0].config_data.hockeyCoaching.coachName, 'Coach Updated');
      assert.strictEqual(fakeSb.rows[0].config_data.hockeyCoaching.coachPin, '4321', 'coaching-update must preserve coachPin when omitted');
    }

    // 3. coaching-vote records vote, blocks duplicate phone and expired player, scrubs coachPin
    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/coaching-vote',
        query: { type: 'coaching-vote' },
        body: { tenantSlug: 'demo', coachingType: 'hockeyCoaching', timeId: 't1', locId: 'l1', voterName: 'Ali', voterPhone: '0551112233' },
      }), res);
      assert.strictEqual(out.statusCode, 200);
      assert.strictEqual(out.body.coachingData.coachPin, undefined);
      assert.strictEqual(out.body.coachingData.activePoll.timings[0].votes, 1);

      const dup = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/coaching-vote',
        query: { type: 'coaching-vote' },
        body: { tenantSlug: 'demo', coachingType: 'hockeyCoaching', timeId: 't1', locId: 'l1', voterName: 'Ali', voterPhone: '0551112233' },
      }), dup.res);
      assert.strictEqual(dup.out.statusCode, 409);

      const exp = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/coaching-vote',
        query: { type: 'coaching-vote' },
        body: { tenantSlug: 'demo', coachingType: 'hockeyCoaching', timeId: 't1', locId: 'l1', voterName: 'Exp', voterPhone: '0500000099' },
      }), exp.res);
      assert.strictEqual(exp.out.statusCode, 403);
    }

    // 4. tenant-client resolve-session & save-config RBAC + secret preservation
    {
      const { res, out } = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/tenant-client',
        query: { type: 'tenant-client' },
        headers: { authorization: 'Bearer jwt-owner-1' },
        body: { action: 'resolve-session' },
      }), res);
      assert.strictEqual(out.statusCode, 200);
      assert.strictEqual(out.body.tenantSlug, 'demo');

      const forbiddenSave = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/tenant-client',
        query: { type: 'tenant-client' },
        headers: { authorization: 'Bearer jwt-other' },
        body: { action: 'save-config', tenantSlug: 'demo', configData: { brand: { name: 'Bad' } } },
      }), forbiddenSave.res);
      assert.strictEqual(forbiddenSave.out.statusCode, 403);

      const ownerSave = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/tenant-client',
        query: { type: 'tenant-client' },
        headers: { authorization: 'Bearer jwt-owner-1' },
        body: { action: 'save-config', tenantSlug: 'demo', configData: { brand: { name: 'Updated Club' } } },
      }), ownerSave.res);
      assert.strictEqual(ownerSave.out.statusCode, 200);
      assert.strictEqual(fakeSb.rows[0].config_data.brand.name, 'Updated Club');
      assert.strictEqual(fakeSb.rows[0].config_data.whatsappApi.token, 'wa-secret-val', 'save-config must preserve whatsapp secret');
      assert.strictEqual(fakeSb.rows[0].config_data.payment.secretKey, 'sk-priv', 'save-config must preserve payment secret');
    }

    // 5. register-client-public validates & rolls back auth user on DB insert failure
    {
      const reservedRes = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/register-client-public',
        query: { type: 'register-client-public' },
        body: { tenantSlug: 'admin', businessName: 'X', email: 'x@example.com', password: 'sample-input-99', phone: '966500000002' },
      }), reservedRes.res);
      assert.strictEqual(reservedRes.out.statusCode, 400);

      const okReg = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/register-client-public',
        query: { type: 'register-client-public' },
        body: { tenantSlug: 'newshop', businessName: 'New Shop', email: 'new@example.com', password: 'sample-input-99', phone: '966500000003' },
      }), okReg.res);
      assert.strictEqual(okReg.out.statusCode, 200);
      assert.strictEqual(okReg.out.body.tenantSlug, 'newshop');

      const dupSlug = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/register-client-public',
        query: { type: 'register-client-public' },
        body: { tenantSlug: 'newshop', businessName: 'X', email: 'x@example.com', password: 'sample-input-99', phone: '966500000002' },
      }), dupSlug.res);
      assert.strictEqual(dupSlug.out.statusCode, 409);

      const rollbackReg = makeMockRes();
      await authHandler(makeMockReq({
        method: 'POST',
        url: '/api/v1/auth/register-client-public',
        query: { type: 'register-client-public' },
        body: { tenantSlug: 'trigger-insert-fail', businessName: 'Fail', email: 'fail@example.com', password: 'sample-input-99', phone: '966500000004' },
      }), rollbackReg.res);
      assert.strictEqual(rollbackReg.out.statusCode, 500);
      assert.ok(fakeSb.deletedUsers.length >= 1, 'Failed registration insert must roll back auth user');
    }
  } finally {
    delete require.cache[authPath];
    delete require.cache[sbEnvPath];
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  testMigrationAndSqlHardening();
  testZeroBrowserOrAnonCallers();
  testGetTenantDbUsesServiceRoleOnly();
  await testMerchantTenantsRoute();
  await testAuthHandlerEndpoints();
  console.log('saas-clients-lock.test.cjs: all assertions passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
