'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');
const MKN_SRC = path.join(ROOT, 'mkn-theme', 'src');

function loadTsModule(relPath, mocks = {}, cache = new Map()) {
  const normRel = relPath.replace(/\\/g, '/');
  if (cache.has(normRel)) return cache.get(normRel);
  const fullPath = path.join(ROOT, normRel);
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
  cache.set(normRel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith('@/')) {
      const target = path.join(MKN_SRC, id.slice(2));
      for (const ext of ['.ts', '.tsx', '.js', '.cjs']) {
        if (fs.existsSync(target + ext)) {
          return loadTsModule(path.relative(ROOT, target + ext), mocks, cache);
        }
      }
      if (fs.existsSync(path.join(target, 'index.ts'))) {
        return loadTsModule(path.relative(ROOT, path.join(target, 'index.ts')), mocks, cache);
      }
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(normRel, mod.exports);
  return mod.exports;
}

class MockNextResponse {
  constructor(body, init = {}) {
    this.status = init.status || 200;
    this.body = body;
    this.headers = new Headers(init.headers || {});
  }
  static json(data, init = {}) {
    return new MockNextResponse(data, init);
  }
}

function makeInMemoryDb(initial = {}) {
  const state = {
    tenants: initial.tenants || {},
    platformPin: initial.platformPin !== undefined ? initial.platformPin : [],
    operators: initial.operators || [],
    capabilities: initial.capabilities || [],
    channels: initial.channels || [],
    audit: initial.audit || [],
    contacts: initial.contacts || [],
    logs: initial.logs || [],
    outbox: initial.outbox || [],
    errors: initial.errors || {},
    insertErrors: initial.insertErrors || {},
  };

  function filterRows(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.op === 'eq') return row[f.col] === f.val;
        if (f.op === 'neq') return row[f.col] !== f.val;
        if (f.op === 'is') {
          if (f.val === null) return row[f.col] === null || row[f.col] === undefined;
          return row[f.col] === f.val;
        }
        return true;
      })
    );
  }

  function projectRow(row, selectCols) {
    if (!selectCols || selectCols.trim() === '*') return { ...row };
    const cols = selectCols
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const out = {};
    for (const c of cols) {
      if (Object.prototype.hasOwnProperty.call(row, c)) {
        out[c] = row[c];
      }
    }
    return out;
  }

  function listFor(table) {
    if (table === 'mken_saas_clients') return Object.values(state.tenants);
    if (table === 'mken_whatsapp_platform_channel') return state.platformPin;
    if (table === 'platform_operators') return state.operators;
    if (table === 'mken_platform_operator_capabilities') return state.capabilities;
    if (table === 'mken_whatsapp_channels') return state.channels;
    if (table === 'mken_whatsapp_admin_audit') return state.audit;
    if (table === 'mken_whatsapp_contacts') return state.contacts;
    if (table === 'mken_whatsapp_logs') return state.logs;
    if (table === 'mken_whatsapp_outbox') return state.outbox;
    return [];
  }

  function makeQuery(table) {
    const filters = [];
    let selectCols = '*';
    let orderBy = null;
    let limitCount = null;
    let isHeadCount = false;

    const builder = {
      select(cols, opts) {
        if (typeof cols === 'string') selectCols = cols;
        if (opts && opts.head) isHeadCount = true;
        return builder;
      },
      eq(col, val) {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      neq(col, val) {
        filters.push({ op: 'neq', col, val });
        return builder;
      },
      is(col, val) {
        filters.push({ op: 'is', col, val });
        return builder;
      },
      order(col, opts = {}) {
        orderBy = { col, asc: opts.ascending !== false };
        return builder;
      },
      limit(n) {
        limitCount = n;
        return builder;
      },
      async maybeSingle() {
        const res = await builder;
        if (res.error) return { data: null, error: res.error };
        return { data: res.data && res.data[0] ? res.data[0] : null, error: null };
      },
      then(resolve) {
        if (state.errors[table]) {
          resolve({ data: null, count: null, error: state.errors[table] });
          return;
        }
        let rows = filterRows(listFor(table), filters);
        if (orderBy) {
          rows = rows.slice().sort((a, b) => {
            const av = String(a[orderBy.col] || '');
            const bv = String(b[orderBy.col] || '');
            return orderBy.asc ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (limitCount != null) rows = rows.slice(0, limitCount);
        if (isHeadCount) {
          resolve({ data: null, count: rows.length, error: null });
          return;
        }
        resolve({ data: rows.map((r) => projectRow(r, selectCols)), error: null });
      },
      insert(payload) {
        if (state.insertErrors[table]) {
          const err = state.insertErrors[table];
          return {
            select() {
              return {
                async maybeSingle() {
                  return { data: null, error: err };
                },
                then(resolve) {
                  resolve({ data: null, error: err });
                },
              };
            },
            then(resolve) {
              resolve({ data: null, error: err });
            },
          };
        }
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((it) => ({
          id: it.id || `id-${Math.random().toString(36).slice(2, 10)}`,
          created_at: it.created_at || new Date().toISOString(),
          ...it,
        }));
        listFor(table).push(...inserted);
        return {
          select(cols) {
            const projected = inserted.map((r) => projectRow(r, cols));
            return {
              async maybeSingle() {
                return { data: projected[0] || null, error: null };
              },
              then(resolve) {
                resolve({ data: projected, error: null });
              },
            };
          },
          then(resolve) {
            resolve({ data: inserted, error: null });
          },
        };
      },
      upsert(payload, opts = {}) {
        if (state.insertErrors[table]) {
          const err = state.insertErrors[table];
          return {
            select() {
              return {
                async maybeSingle() {
                  return { data: null, error: err };
                },
                then(resolve) {
                  resolve({ data: null, error: err });
                },
              };
            },
            then(resolve) {
              resolve({ data: null, error: err });
            },
          };
        }
        const conflictCols = String(opts.onConflict || '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        const list = listFor(table);
        const existingIdx = conflictCols.length
          ? list.findIndex((r) => conflictCols.every((c) => r[c] === payload[c]))
          : -1;
        let saved;
        if (existingIdx >= 0) {
          saved = { ...list[existingIdx], ...payload };
          list[existingIdx] = saved;
        } else {
          saved = { id: payload.id || `id-${Math.random().toString(36).slice(2, 10)}`, ...payload };
          list.push(saved);
        }
        return {
          select(cols) {
            const projected = projectRow(saved, cols);
            return {
              async maybeSingle() {
                return { data: projected, error: null };
              },
              then(resolve) {
                resolve({ data: [projected], error: null });
              },
            };
          },
          then(resolve) {
            resolve({ data: [saved], error: null });
          },
        };
      },
      update(patch) {
        const updFilters = [];
        let updSelectCols = '*';
        const upd = {
          eq(col, val) {
            updFilters.push({ op: 'eq', col, val });
            return upd;
          },
          is(col, val) {
            updFilters.push({ op: 'is', col, val });
            return upd;
          },
          select(cols) {
            if (typeof cols === 'string') updSelectCols = cols;
            return upd;
          },
          then(resolve) {
            if (state.insertErrors[table]) {
              resolve({ data: null, error: state.insertErrors[table] });
              return;
            }
            const matches = filterRows(listFor(table), updFilters);
            for (const row of matches) Object.assign(row, patch);
            resolve({ data: matches.map((r) => projectRow(r, updSelectCols)), error: null });
          },
        };
        return upd;
      },
    };
    return builder;
  }

  return {
    state,
    from(table) {
      return makeQuery(table);
    },
  };
}

async function run() {
  const prevEncKey = process.env.TOKEN_ENCRYPTION_KEY;
  const prevVerifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const prevFetch = global.fetch;

  process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-platform-wa-foundation-key-32b';
  delete process.env.WHATSAPP_VERIFY_TOKEN;

  try {
    const secrets = loadTsModule('mkn-theme/src/lib/mken/tenant-secrets.ts');
    const capsMod = loadTsModule('mkn-theme/src/lib/auth/platform-whatsapp-capabilities.ts');
    const opScopeMod = loadTsModule('mkn-theme/src/lib/auth/operator-scope.ts');

    const FAKE_PLATFORM_TOKEN = 'EAAGfakePlatformSecretToken0000111122223333';
    const FAKE_GATEWAY_TOKEN = 'gw_secret_token_999888777';
    const FAKE_WEBHOOK_SECRET = 'whsec_fake_webhook_secret_444';
    const FAKE_OP_HASH = 'scrypt$16384$8$1$fakesalt$fakehashdigest00001111';
    const ENC_PLATFORM_TOKEN = secrets.encryptTenantSecret(FAKE_PLATFORM_TOKEN);
    const ENC_GATEWAY_TOKEN = secrets.encryptTenantSecret(FAKE_GATEWAY_TOKEN);
    const ENC_WEBHOOK_SECRET = secrets.encryptTenantSecret(FAKE_WEBHOOK_SECRET);

    const PLATFORM_PID = '900100200300';
    const PLATFORM_WABA = '800100200300';

    const OP_ACTIVE_ID = '11111111-2222-4333-8444-555555555551';
    const OP_INACTIVE_ID = '11111111-2222-4333-8444-555555555552';
    const OP_WRONG_ROLE_ID = '11111111-2222-4333-8444-555555555553';

    function makeBaseDb() {
      return makeInMemoryDb({
        platformPin: [
          {
            id: true,
            tenant_slug: 'default',
            display_phone_number: '966543530333',
            phone_number_id: PLATFORM_PID,
            waba_id: PLATFORM_WABA,
          },
        ],
        tenants: {
          default: {
            tenant_slug: 'default',
            business_name: 'Mken Platform',
            config_data: {
              whatsappApi: {
                enabled: true,
                provider: 'whatsapp_business',
                phoneNumberId: PLATFORM_PID,
                wabaId: PLATFORM_WABA,
                displayPhoneNumber: '966543530333',
                token: ENC_PLATFORM_TOKEN,
                webhookSecret: ENC_WEBHOOK_SECRET,
                connectionState: 'connected',
                gateway: {
                  provider: '',
                  instanceId: '',
                  accountSid: '',
                  fromNumber: '',
                  token: ENC_GATEWAY_TOKEN,
                },
              },
            },
          },
          merchant: {
            tenant_slug: 'merchant',
            business_name: 'Merchant A',
            config_data: {
              whatsappApi: {
                enabled: true,
                provider: 'whatsapp_business',
                phoneNumberId: '777111222333',
                wabaId: '666111222333',
                displayPhoneNumber: '966500000001',
                token: secrets.encryptTenantSecret('EAAGfakeMerchantToken000011112222'),
                connectionState: 'connected',
              },
            },
          },
        },
        operators: [
          {
            id: OP_ACTIVE_ID,
            email: 'social@mken.live',
            password_hash: FAKE_OP_HASH,
            display_name: 'Mken Social Ops',
            role: 'operator',
            active: true,
          },
          {
            id: OP_INACTIVE_ID,
            email: 'inactive@mken.live',
            password_hash: FAKE_OP_HASH,
            display_name: 'Inactive Ops',
            role: 'operator',
            active: false,
          },
          {
            id: OP_WRONG_ROLE_ID,
            email: 'weird@mken.live',
            password_hash: FAKE_OP_HASH,
            display_name: 'Wrong Role',
            role: 'client',
            active: true,
          },
        ],
        capabilities: [],
        contacts: [{ tenant_slug: 'merchant', phone: '966559990001', display_name: 'Merchant Customer' }],
        logs: [{ id: 'log-m1', tenant_slug: 'merchant', phone: '966559990001', body: 'merchant secret msg' }],
      });
    }

    let currentSession = null;
    let currentBoundTenant = null;
    let activeDb = makeBaseDb();

    const tenantMock = {
      TENANT_TABLE: 'mken_saas_clients',
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
      getTenantDb: () => activeDb,
      getServiceRoleDb: () => activeDb,
      fetchTenantRow: async (slug) => (activeDb ? activeDb.state.tenants[String(slug || '').toLowerCase()] || null : null),
      writeTenantConfig: async (slug, config_data) => {
        const k = String(slug || '').toLowerCase();
        activeDb.state.tenants[k] = { ...(activeDb.state.tenants[k] || { tenant_slug: k }), config_data };
        return { row: activeDb.state.tenants[k] };
      },
    };

    const sharedMocks = {
      'next/server': { NextResponse: MockNextResponse },
      '@/lib/auth/session': {
        readAdminSession: async () => currentSession,
      },
      '@/lib/mken/bound-host': {
        resolveBoundTenant: async () => currentBoundTenant,
      },
      '@/lib/mken/tenant': tenantMock,
      '@/lib/mken/tenant-secrets': secrets,
      '@/server/platform/_lib/cst-time-guard': require('../mkn-theme/src/server/platform/_lib/cst-time-guard'),
    };

    const moduleCache = new Map();
    const auditMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp-audit.ts', sharedMocks, moduleCache);
    const platformWaMod = loadTsModule('mkn-theme/src/lib/mken/platform-whatsapp.ts', sharedMocks, moduleCache);
    const isolationMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp-isolation.ts', sharedMocks, moduleCache);
    const whatsappMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp.ts', sharedMocks, moduleCache);
    const channelRoute = loadTsModule('mkn-theme/src/app/api/platform-whatsapp/channel/route.ts', sharedMocks, moduleCache);
    const capsRoute = loadTsModule('mkn-theme/src/app/api/platform-whatsapp/capabilities/route.ts', sharedMocks, moduleCache);

    function assertNoSecretsLeaked(obj, label) {
      const json = JSON.stringify(obj);
      assert(!json.includes(FAKE_PLATFORM_TOKEN), `${label}: leaked platform token`);
      assert(!json.includes(FAKE_GATEWAY_TOKEN), `${label}: leaked gateway token`);
      assert(!json.includes(FAKE_WEBHOOK_SECRET), `${label}: leaked webhook secret`);
      assert(!json.includes(FAKE_OP_HASH), `${label}: leaked operator password hash`);
      assert(!json.includes('enc:v1:'), `${label}: leaked encrypted secret blob`);
      assert(!json.includes('"password_hash":'), `${label}: leaked password_hash key`);
      assert(!json.includes('"passwordHash":'), `${label}: leaked passwordHash key`);
      assert(!json.includes('"token":'), `${label}: leaked token key`);
      assert(!json.includes('"gatewayToken":'), `${label}: leaked gatewayToken key`);
      assert(!json.includes('"webhookSecret":'), `${label}: leaked webhookSecret key`);
    }

    // =========================================================================
    // 1. Capabilities constants & client-safety check
    // =========================================================================
    assert.deepStrictEqual([...capsMod.PLATFORM_WA_CAPABILITIES], [
      'platform_wa.read',
      'platform_wa.reply',
      'platform_wa.template',
      'platform_wa.campaign_draft',
    ]);
    assert.strictEqual(capsMod.PLATFORM_WA_CAMPAIGN_APPROVE, 'platform_wa.campaign_approve');
    assert.strictEqual(capsMod.isGrantablePlatformWaCapability('platform_wa.read'), true);
    assert.strictEqual(capsMod.isGrantablePlatformWaCapability('platform_wa.campaign_approve'), false);
    assert.strictEqual(capsMod.isGrantablePlatformWaCapability('platform_wa.unknown'), false);
    assert.strictEqual(capsMod.isPlatformWaCapability('platform_wa.campaign_approve'), true);
    console.log('✓ 1. Capabilities constants and grantable validation');

    // =========================================================================
    // 2. Resolver returns pinned default channel and fails closed on every violation
    // =========================================================================
    activeDb = makeBaseDb();
    const okChan = await platformWaMod.resolvePlatformWhatsappChannel(activeDb);
    assert.strictEqual(okChan.ok, true);
    assert.deepStrictEqual(okChan.channel, {
      tenantSlug: 'default',
      displayPhoneNumber: '966543530333',
      enabled: true,
      provider: 'whatsapp_business',
      connectionState: 'connected',
      tokenSet: true,
    });
    assertNoSecretsLeaked(okChan, 'resolvePlatformWhatsappChannel');

    // 2a. Pin table missing (migration not applied) -> fail closed
    const dbNoTable = makeBaseDb();
    dbNoTable.state.errors.mken_whatsapp_platform_channel = { code: '42P01', message: 'relation does not exist' };
    const resNoTable = await platformWaMod.resolvePlatformWhatsappChannel(dbNoTable);
    assert.strictEqual(resNoTable.ok, false);
    assert.strictEqual(resNoTable.status, 503);

    // 2b. Pin row missing -> fail closed
    const dbNoPin = makeBaseDb();
    dbNoPin.state.platformPin = [];
    const resNoPin = await platformWaMod.resolvePlatformWhatsappChannel(dbNoPin);
    assert.strictEqual(resNoPin.ok, false);

    // 2c. Provider differs -> fail closed
    const dbWrongProvider = makeBaseDb();
    dbWrongProvider.state.tenants.default.config_data.whatsappApi.provider = 'ultramsg';
    const resWrongProvider = await platformWaMod.resolvePlatformWhatsappChannel(dbWrongProvider);
    assert.strictEqual(resWrongProvider.ok, false);
    assert.strictEqual(resWrongProvider.code, 'provider_mismatch');

    // 2d. Missing phoneNumberId -> fail closed
    const dbMissingPid = makeBaseDb();
    dbMissingPid.state.tenants.default.config_data.whatsappApi.phoneNumberId = '';
    const resMissingPid = await platformWaMod.resolvePlatformWhatsappChannel(dbMissingPid);
    assert.strictEqual(resMissingPid.ok, false);
    assert.strictEqual(resMissingPid.code, 'phone_number_id_mismatch');

    // 2e. Mismatched phoneNumberId -> fail closed
    const dbDiffPid = makeBaseDb();
    dbDiffPid.state.tenants.default.config_data.whatsappApi.phoneNumberId = '111999888777';
    const resDiffPid = await platformWaMod.resolvePlatformWhatsappChannel(dbDiffPid);
    assert.strictEqual(resDiffPid.ok, false);
    assert.strictEqual(resDiffPid.code, 'phone_number_id_mismatch');

    // 2f. Another tenant shares phoneNumberId in mken_saas_clients -> fail closed
    const dbSharedPid = makeBaseDb();
    dbSharedPid.state.tenants.merchant.config_data.whatsappApi.phoneNumberId = PLATFORM_PID;
    const resSharedPid = await platformWaMod.resolvePlatformWhatsappChannel(dbSharedPid);
    assert.strictEqual(resSharedPid.ok, false);
    assert.strictEqual(resSharedPid.code, 'asset_collision');

    // 2g. Another tenant shares phoneNumberId in mken_whatsapp_channels -> fail closed
    const dbSharedChannel = makeBaseDb();
    dbSharedChannel.state.channels.push({ tenant_slug: 'merchant', phone_number_id: PLATFORM_PID, waba_id: 'other' });
    const resSharedChannel = await platformWaMod.resolvePlatformWhatsappChannel(dbSharedChannel);
    assert.strictEqual(resSharedChannel.ok, false);
    assert.strictEqual(resSharedChannel.code, 'asset_collision');
    console.log('✓ 2. Platform channel resolver returns redacted pin and fails closed on every mismatch/collision');

    // =========================================================================
    // 3. Guard: auth, roles, live operator DB reload, capabilities, bound host, overrides
    // =========================================================================
    activeDb = makeBaseDb();
    currentBoundTenant = null;
    const baseReq = () => new Request('https://www.mken.live/api/platform-whatsapp/channel');

    // 3a. Anonymous -> 401
    currentSession = null;
    const gAnon = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gAnon.ok, false);
    assert.strictEqual(gAnon.status, 401);

    // 3b. Client -> 403
    currentSession = { email: 'owner@merchant.sa', role: 'client', clientSlug: 'merchant' };
    const gClient = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gClient.ok, false);
    assert.strictEqual(gClient.status, 403);

    // 3c. Operator without grant -> 403
    currentSession = { email: 'social@mken.live', role: 'operator' };
    const gOpNoGrant = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gOpNoGrant.ok, false);
    assert.strictEqual(gOpNoGrant.status, 403);

    // 3d. Operator with unrevoked grant -> allowed by helper
    activeDb.state.capabilities.push({
      id: 'cap-1',
      operator_id: OP_ACTIVE_ID,
      capability: 'platform_wa.read',
      granted_by: 'admin@mken.live',
      granted_at: new Date().toISOString(),
      revoked_at: null,
      revoked_by: null,
    });
    const gOpGranted = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gOpGranted.ok, true);
    assert.strictEqual(gOpGranted.tenantSlug, 'default');
    assert.strictEqual(gOpGranted.actorRole, 'operator');

    // Operator cannot use ungranted capability or campaign_approve
    const gOpReply = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.reply');
    assert.strictEqual(gOpReply.ok, false);
    assert.strictEqual(gOpReply.status, 403);
    const gOpApprove = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.campaign_approve');
    assert.strictEqual(gOpApprove.ok, false);
    assert.strictEqual(gOpApprove.status, 403);

    // 3e. Revoked grant -> 403
    activeDb.state.capabilities[0].revoked_at = new Date().toISOString();
    activeDb.state.capabilities[0].revoked_by = 'admin@mken.live';
    const gOpRevoked = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gOpRevoked.ok, false);
    assert.strictEqual(gOpRevoked.status, 403);

    // 3f. Inactive operator even with unrevoked grant -> 403
    activeDb.state.capabilities.push({
      id: 'cap-inactive',
      operator_id: OP_INACTIVE_ID,
      capability: 'platform_wa.read',
      granted_by: 'admin@mken.live',
      granted_at: new Date().toISOString(),
      revoked_at: null,
      revoked_by: null,
    });
    currentSession = { email: 'inactive@mken.live', role: 'operator' };
    const gOpInactive = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gOpInactive.ok, false);
    assert.strictEqual(gOpInactive.status, 403);

    // 3g. Operator with wrong role in DB -> 403
    activeDb.state.capabilities.push({
      id: 'cap-wrong-role',
      operator_id: OP_WRONG_ROLE_ID,
      capability: 'platform_wa.read',
      granted_by: 'admin@mken.live',
      granted_at: new Date().toISOString(),
      revoked_at: null,
      revoked_by: null,
    });
    currentSession = { email: 'weird@mken.live', role: 'operator' };
    const gOpWrongRole = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gOpWrongRole.ok, false);
    assert.strictEqual(gOpWrongRole.status, 403);

    // 3h. Bound tenant host -> 403 even for super admin
    currentSession = { email: 'admin@mken.live', role: 'super' };
    currentBoundTenant = 'merchant';
    const gBound = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.read');
    assert.strictEqual(gBound.ok, false);
    assert.strictEqual(gBound.status, 403);
    currentBoundTenant = null;

    // 3i. Super admin allowed for all capabilities including campaign_approve
    const gSuper = await platformWaMod.requirePlatformWhatsappAccess(baseReq(), 'platform_wa.campaign_approve');
    assert.strictEqual(gSuper.ok, true);
    assert.strictEqual(gSuper.tenantSlug, 'default');
    assert.strictEqual(gSuper.actorRole, 'super');
    console.log('✓ 3. Guard enforces 401/403 across anonymous, client, operator, revoked, inactive, bound host, super');

    // =========================================================================
    // 4. Request overrides rejected; no merchant data returned
    // =========================================================================
    currentSession = { email: 'admin@mken.live', role: 'super' };
    for (const q of [
      '?client=merchant',
      '?tenant=merchant',
      '?tenantSlug=merchant',
      '?tenant_slug=merchant',
      '?channel=merchant',
      '?phoneNumberId=777111222333',
    ]) {
      const ovRes = await channelRoute.GET(new Request(`https://www.mken.live/api/platform-whatsapp/channel${q}`));
      assert.strictEqual(ovRes.status, 403, `Query override ${q} must return 403`);
      assert(!JSON.stringify(ovRes.body).includes('Merchant Customer'), 'Must never return merchant contact');
      assert(!JSON.stringify(ovRes.body).includes('merchant secret msg'), 'Must never return merchant log');
    }

    for (const bodyOverride of [
      { action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.read', tenantSlug: 'merchant' },
      { action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.read', client: 'merchant' },
      { action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.read', phoneNumberId: '777111222333' },
    ]) {
      const ovPost = await capsRoute.POST(
        new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(bodyOverride),
        })
      );
      assert.strictEqual(ovPost.status, 403, `Body override ${Object.keys(bodyOverride).join(',')} must return 403`);
    }
    console.log('✓ 4. Query and body tenant/channel override fields rejected with 403');

    // =========================================================================
    // 5. Operator allowlist still blocks all WhatsApp APIs/pages; PR 1 APIs reject operators
    // =========================================================================
    const blockedOperatorApis = [
      ['/api/whatsapp-inbox', 'GET'],
      ['/api/whatsapp-inbox', 'POST'],
      ['/api/whatsapp-logs', 'GET'],
      ['/api/whatsapp-logs/123', 'DELETE'],
      ['/api/whatsapp-settings', 'GET'],
      ['/api/whatsapp-settings', 'PUT'],
      ['/api/whatsapp-templates', 'GET'],
      ['/api/whatsapp-usage', 'GET'],
      ['/api/platform-whatsapp/channel', 'GET'],
      ['/api/platform-whatsapp/capabilities', 'GET'],
      ['/api/platform-whatsapp/capabilities', 'POST'],
    ];
    for (const [pathname, method] of blockedOperatorApis) {
      assert.strictEqual(
        opScopeMod.operatorScopedRequestAllowed(pathname, method),
        false,
        `Operator allowlist must block ${method} ${pathname}`
      );
    }
    assert.strictEqual(opScopeMod.operatorScopedPageAllowed('/admin/messages'), false);

    // Even an operator with active platform_wa.read is rejected by PR 1 management endpoints
    activeDb = makeBaseDb();
    activeDb.state.capabilities.push({
      id: 'cap-op-read',
      operator_id: OP_ACTIVE_ID,
      capability: 'platform_wa.read',
      granted_by: 'admin@mken.live',
      granted_at: new Date().toISOString(),
      revoked_at: null,
      revoked_by: null,
    });
    currentSession = { email: 'social@mken.live', role: 'operator' };

    const opChanRes = await channelRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/channel'));
    assert.strictEqual(opChanRes.status, 403, 'PR 1 channel GET must reject operators');

    const opCapsGet = await capsRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/capabilities'));
    assert.strictEqual(opCapsGet.status, 403, 'PR 1 capabilities GET must reject operators');

    const opCapsPost = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.reply' }),
      })
    );
    assert.strictEqual(opCapsPost.status, 403, 'PR 1 capabilities POST must reject operators');
    assert.strictEqual(capsRoute.DELETE, undefined, 'Capabilities API must not expose a DELETE handler');
    console.log('✓ 5. Operator allowlist and PR 1 management APIs block operators');

    // =========================================================================
    // 6. Super-admin APIs: channel read, grant, soft-revoke, validation, Cache-Control, no secret leaks
    // =========================================================================
    activeDb = makeBaseDb();
    currentSession = { email: 'admin@mken.live', role: 'super' };

    const superChanRes = await channelRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/channel'));
    assert.strictEqual(superChanRes.status, 200);
    assert.strictEqual(superChanRes.headers.get('cache-control'), 'private, no-store');
    assert.strictEqual(superChanRes.body.channel.tenantSlug, 'default');
    assert.strictEqual(superChanRes.body.channel.displayPhoneNumber, '966543530333');
    assertNoSecretsLeaked(superChanRes.body, 'GET /api/platform-whatsapp/channel');

    // Reject unknown capability and platform_wa.campaign_approve
    const badCapUnknown = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.delete_all' }),
      })
    );
    assert.strictEqual(badCapUnknown.status, 400);

    const badCapApprove = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.campaign_approve' }),
      })
    );
    assert.strictEqual(badCapApprove.status, 400);

    // Reject granting to inactive operator
    const badGrantInactive = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorId: OP_INACTIVE_ID, capability: 'platform_wa.read' }),
      })
    );
    assert.strictEqual(badGrantInactive.status, 400);

    // Grant capability to active operator
    const grantRes = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorEmail: 'social@mken.live', capability: 'platform_wa.read' }),
      })
    );
    assert.strictEqual(grantRes.status, 200);
    assert.strictEqual(grantRes.headers.get('cache-control'), 'private, no-store');
    assert.strictEqual(grantRes.body.grant.active, true);
    assert.strictEqual(grantRes.body.grant.operatorEmail, 'social@mken.live');
    assertNoSecretsLeaked(grantRes.body, 'POST grant');

    // GET list returns operators & grants with no password hash
    const listRes = await capsRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/capabilities'));
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listRes.headers.get('cache-control'), 'private, no-store');
    assert.strictEqual(listRes.body.grants.length, 1);
    assertNoSecretsLeaked(listRes.body, 'GET capabilities');

    // Soft-revoke capability (row stays in table with revoked_at and revoked_by set)
    const revokeRes = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.read' }),
      })
    );
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.body.grant.active, false);
    assert.ok(revokeRes.body.grant.revokedAt, 'revokedAt must be set');
    assert.strictEqual(revokeRes.body.grant.revokedBy, 'admin@mken.live');
    assert.strictEqual(activeDb.state.capabilities.length, 1, 'Revoke must soft-update, never delete row');
    assertNoSecretsLeaked(revokeRes.body, 'POST revoke');
    console.log('✓ 6. Super-admin APIs grant, list, soft-revoke, set Cache-Control, and never leak secrets');

    // =========================================================================
    // 7. Strict audit: writes for super & operator; 503 + zero side effects on failure; zero PII/tokens
    // =========================================================================
    activeDb = makeBaseDb();
    const superAudit = await auditMod.writeStrictWhatsappAudit(activeDb, {
      session: { email: 'admin@mken.live', role: 'super' },
      action: 'platform_wa.channel_read',
      resource: `channel Bearer ${FAKE_PLATFORM_TOKEN} phone=966551234567 enc=${ENC_PLATFORM_TOKEN}`,
      outcome: 'allowed',
    });
    assert.strictEqual(superAudit.ok, true);

    const opAudit = await auditMod.writeStrictWhatsappAudit(activeDb, {
      session: { email: 'social@mken.live', role: 'operator' },
      action: 'platform_wa.denied',
      resource: 'attempt 0559876543',
      outcome: 'denied',
    });
    assert.strictEqual(opAudit.ok, true);

    assert.strictEqual(activeDb.state.audit.length, 2);
    assert.strictEqual(activeDb.state.audit[0].tenant_slug, 'default');
    assert.strictEqual(activeDb.state.audit[0].actor_role, 'super');
    assert.strictEqual(activeDb.state.audit[1].tenant_slug, 'default');
    assert.strictEqual(activeDb.state.audit[1].actor_role, 'operator');

    const auditDump = JSON.stringify(activeDb.state.audit);
    assert(!auditDump.includes(FAKE_PLATFORM_TOKEN), 'Audit row must not contain token');
    assert(!auditDump.includes('enc:v1:'), 'Audit row must not contain encrypted secret');
    assert(!auditDump.includes('966551234567'), 'Audit row must not contain customer phone number');
    assert(!auditDump.includes('0559876543'), 'Audit row must not contain local phone number');

    // Reject unknown action & client role
    const badAuditAction = await auditMod.writeStrictWhatsappAudit(activeDb, {
      session: { email: 'admin@mken.live', role: 'super' },
      action: 'evil_unlisted_action',
      resource: 'x',
      outcome: 'allowed',
    });
    assert.strictEqual(badAuditAction.ok, false);
    const badAuditRole = await auditMod.writeStrictWhatsappAudit(activeDb, {
      session: { email: 'owner@merchant.sa', role: 'client' },
      action: 'platform_wa.channel_read',
      resource: 'x',
      outcome: 'allowed',
    });
    assert.strictEqual(badAuditRole.ok, false);

    // Failing audit insert -> 503 and NO data returned, NO capability mutated
    activeDb = makeBaseDb();
    activeDb.state.insertErrors.mken_whatsapp_admin_audit = { message: 'audit table write error' };
    currentSession = { email: 'admin@mken.live', role: 'super' };

    const chanAuditFail = await channelRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/channel'));
    assert.strictEqual(chanAuditFail.status, 503);
    assert.strictEqual(chanAuditFail.body.channel, undefined, 'Must not return channel data when audit fails');

    const capGetAuditFail = await capsRoute.GET(new Request('https://www.mken.live/api/platform-whatsapp/capabilities'));
    assert.strictEqual(capGetAuditFail.status, 503);
    assert.strictEqual(capGetAuditFail.body.grants, undefined, 'Must not return grants when audit fails');

    const capPostAuditFail = await capsRoute.POST(
      new Request('https://www.mken.live/api/platform-whatsapp/capabilities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'grant', operatorId: OP_ACTIVE_ID, capability: 'platform_wa.read' }),
      })
    );
    assert.strictEqual(capPostAuditFail.status, 503);
    assert.strictEqual(activeDb.state.capabilities.length, 0, 'Capability MUST NOT be granted if audit insert fails');
    console.log('✓ 7. Strict audit logs super & operator, redacts secrets/phones, and fails closed with 503');

    // =========================================================================
    // 8. Platform asset protection in whatsapp.ts + token rotation + existing merchant isolation
    // =========================================================================
    activeDb = makeBaseDb();

    // 8a. Merchant cannot save platform's phoneNumberId or wabaId
    const merchStealPid = await whatsappMod.saveWhatsappApi('merchant', {
      provider: 'whatsapp_business',
      phoneNumberId: PLATFORM_PID,
    });
    assert(merchStealPid.error, 'Merchant saving platform phoneNumberId must be rejected');

    const merchStealWaba = await whatsappMod.saveWhatsappApi('merchant', {
      provider: 'whatsapp_business',
      wabaId: PLATFORM_WABA,
    });
    assert(merchStealWaba.error, 'Merchant saving platform wabaId must be rejected');

    // 8b. Default tenant cannot change phoneNumberId, wabaId, displayPhoneNumber, or provider away from pin
    const defChangePid = await whatsappMod.saveWhatsappApi('default', {
      phoneNumberId: '555444333222',
    });
    assert(defChangePid.error, 'Default changing phoneNumberId away from pin must be rejected');

    const defChangeWaba = await whatsappMod.saveWhatsappApi('default', {
      wabaId: '555444333111',
    });
    assert(defChangeWaba.error, 'Default changing wabaId away from pin must be rejected');

    const defChangeDisplay = await whatsappMod.saveWhatsappApi('default', {
      displayPhoneNumber: '966500009999',
    });
    assert(defChangeDisplay.error, 'Default changing displayPhoneNumber away from pin must be rejected');

    const defChangeProvider = await whatsappMod.saveWhatsappApi('default', {
      provider: 'ultramsg',
    });
    assert(defChangeProvider.error, 'Default changing provider away from whatsapp_business must be rejected');

    // 8c. Disconnecting pinned default channel is rejected
    const defDisconnect = await whatsappMod.disconnectMerchantWhatsapp('default');
    assert(defDisconnect.error, 'Disconnecting pinned default platform channel must be rejected');

    // 8d. Fail closed when uniqueness DB query errors
    const dbUniqErr = makeBaseDb();
    dbUniqErr.state.errors.mken_saas_clients = { message: 'db unreachable' };
    activeDb = dbUniqErr;
    const saveOnDbErr = await whatsappMod.saveWhatsappApi('merchant', {
      provider: 'whatsapp_business',
      phoneNumberId: '123456789000',
    });
    assert(saveOnDbErr.error, 'saveWhatsappApi must fail closed when uniqueness DB check fails');

    // 8e. Token rotation for pinned default channel still works!
    activeDb = makeBaseDb();
    const newPlatformToken = 'EAAGrotatedPlatformToken9999888877776666';
    const rotRes = await whatsappMod.rotateMerchantWhatsappToken('default', newPlatformToken);
    assert.strictEqual(rotRes.error, undefined, `Token rotation for default should succeed: ${rotRes.error}`);
    assert.strictEqual(rotRes.config.tokenSet, true);
    assertNoSecretsLeaked(rotRes.config, 'rotateMerchantWhatsappToken');
    const savedDefaultWa = activeDb.state.tenants.default.config_data.whatsappApi;
    assert.strictEqual(secrets.decryptTenantSecret(savedDefaultWa.token), newPlatformToken);
    assert.strictEqual(savedDefaultWa.phoneNumberId, PLATFORM_PID);

    // 8f. If pin table does not exist yet (migration not applied), existing saving keeps working
    const dbPreMig = makeBaseDb();
    dbPreMig.state.errors.mken_whatsapp_platform_channel = { code: '42P01', message: 'relation does not exist' };
    activeDb = dbPreMig;
    const preMigSave = await whatsappMod.saveWhatsappApi('merchant', {
      provider: 'whatsapp_business',
      phoneNumberId: '777111222333',
      displayPhoneNumber: '966500000001',
    });
    assert.strictEqual(preMigSave.error, undefined, `Pre-migration save should keep working: ${preMigSave.error}`);

    // 8g. Existing assertMerchantChannelIsolation still blocks merchant customer events on default
    assert.strictEqual(
      isolationMod.assertMerchantChannelIsolation({
        tenantSlug: 'merchant',
        credentialsSlug: 'default',
        eventType: 'confirmation',
      }).ok,
      false
    );
    assert.strictEqual(
      isolationMod.assertMerchantChannelIsolation({
        tenantSlug: 'merchant',
        credentialsSlug: 'default',
        eventType: 'crm_reply',
      }).ok,
      false
    );
    assert.strictEqual(
      isolationMod.assertMerchantChannelIsolation({
        tenantSlug: 'merchant',
        credentialsSlug: 'default',
        eventType: 'subscription_reminder',
      }).ok,
      true
    );
    assert.strictEqual(
      isolationMod.assertMerchantChannelIsolation({
        tenantSlug: 'default',
        credentialsSlug: 'default',
        eventType: 'crm_reply',
      }).ok,
      true
    );
    console.log('✓ 8. Platform asset guards, fail-closed uniqueness, default token rotation, and channel isolation');

    // =========================================================================
    // 9. Migration files static checks + PGlite execution (idempotency & triggers)
    // =========================================================================
    const mig1Path = path.join(ROOT, 'db', 'migrations', '2027-01-01-whatsapp-platform-channel.sql');
    const mig2Path = path.join(ROOT, 'db', 'migrations', '2027-01-01-whatsapp-logs-revoke-client-grants.sql');
    assert.ok(fs.existsSync(mig1Path), 'Migration 1 file must exist');
    assert.ok(fs.existsSync(mig2Path), 'Migration 2 file must exist');
    assert.notStrictEqual(mig1Path, mig2Path, 'The two migrations must be separate files');

    const mig1Sql = fs.readFileSync(mig1Path, 'utf8');
    const mig2Sql = fs.readFileSync(mig2Path, 'utf8');

    // Static checks
    assert.match(mig1Sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(mig1Sql, /FORCE ROW LEVEL SECURITY/i);
    assert.match(mig1Sql, /REVOKE ALL ON TABLE.*FROM PUBLIC/i);
    assert.match(mig1Sql, /REVOKE ALL ON TABLE.*FROM anon/i);
    assert.match(mig1Sql, /REVOKE ALL ON TABLE.*FROM authenticated/i);
    assert.match(mig1Sql, /GRANT SELECT, INSERT, UPDATE ON TABLE.*TO service_role/i);
    assert(!/INSERT\s+INTO\s+public\.mken_platform_operator_capabilities/i.test(mig1Sql), 'Migration must seed NO operator grants');
    assert(!/EAA[A-Za-z0-9_-]{10,}/.test(mig1Sql), 'Migration 1 must contain no tokens');
    assert(!/enc:v1:/.test(mig1Sql), 'Migration 1 must contain no encrypted secrets');
    assert(!/mken_whatsapp_logs/i.test(mig1Sql), 'Migration 1 must stay separate from mken_whatsapp_logs grant revocation');

    assert.match(mig2Sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(mig2Sql, /REVOKE ALL ON TABLE public\.mken_whatsapp_logs FROM PUBLIC/i);
    assert.match(mig2Sql, /REVOKE ALL ON TABLE public\.mken_whatsapp_logs FROM anon/i);
    assert.match(mig2Sql, /REVOKE ALL ON TABLE public\.mken_whatsapp_logs FROM authenticated/i);
    assert.match(mig2Sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.mken_whatsapp_logs TO service_role/i);
    assert(!/EAA[A-Za-z0-9_-]{10,}/.test(mig2Sql), 'Migration 2 must contain no tokens');

    // PGlite execution (local in-memory Postgres, never connects to Supabase)
    const { PGlite } = require('@electric-sql/pglite');
    const stubSchema = `
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;

      CREATE TABLE public.platform_operators (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text NOT NULL,
        password_hash text NOT NULL,
        display_name text NOT NULL DEFAULT '',
        role text NOT NULL DEFAULT 'operator',
        active boolean NOT NULL DEFAULT true
      );

      CREATE TABLE public.mken_saas_clients (
        tenant_slug text PRIMARY KEY,
        config_data jsonb
      );

      CREATE TABLE public.mken_whatsapp_channels (
        tenant_slug text PRIMARY KEY,
        waba_id text,
        phone_number_id text,
        display_phone_number text
      );

      CREATE TABLE public.mken_whatsapp_admin_audit (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_id text NOT NULL,
        actor_role text NOT NULL,
        tenant_slug text NOT NULL,
        action text NOT NULL,
        resource text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE public.mken_whatsapp_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_slug text NOT NULL,
        phone text,
        body text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      GRANT ALL ON TABLE public.mken_whatsapp_logs TO anon, authenticated;
    `;

    const pg = new PGlite();
    await pg.exec(stubSchema);
    await pg.exec(`
      INSERT INTO public.mken_saas_clients (tenant_slug, config_data) VALUES
        ('default', '{"whatsappApi":{"enabled":true,"provider":"whatsapp_business","phoneNumberId":"${PLATFORM_PID}","wabaId":"${PLATFORM_WABA}"}}'::jsonb),
        ('merchant', '{"whatsappApi":{"enabled":true,"provider":"whatsapp_business","phoneNumberId":"777111222333","wabaId":"666111222333"}}'::jsonb);
    `);

    // Run both migrations TWICE to prove idempotency & syntax
    await pg.exec(mig1Sql);
    await pg.exec(mig1Sql);
    await pg.exec(mig2Sql);
    await pg.exec(mig2Sql);

    // Check pinned row & zero seeded capabilities
    const pinRes = await pg.query('SELECT * FROM public.mken_whatsapp_platform_channel');
    assert.strictEqual(pinRes.rows.length, 1);
    assert.strictEqual(pinRes.rows[0].tenant_slug, 'default');
    assert.strictEqual(pinRes.rows[0].display_phone_number, '966543530333');
    assert.strictEqual(pinRes.rows[0].phone_number_id, PLATFORM_PID);
    assert.strictEqual(pinRes.rows[0].waba_id, PLATFORM_WABA);

    const capsSeeded = await pg.query('SELECT COUNT(*)::int AS cnt FROM public.mken_platform_operator_capabilities');
    assert.strictEqual(capsSeeded.rows[0].cnt, 0, 'No operator capabilities should be seeded');

    // Check RLS & grants
    const rlsInfo = await pg.query(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('mken_platform_operator_capabilities', 'mken_whatsapp_platform_channel', 'mken_whatsapp_logs')
      ORDER BY relname
    `);
    const rlsMap = Object.fromEntries(rlsInfo.rows.map((r) => [r.relname, r]));
    assert.strictEqual(rlsMap.mken_platform_operator_capabilities.relrowsecurity, true);
    assert.strictEqual(rlsMap.mken_platform_operator_capabilities.relforcerowsecurity, true);
    assert.strictEqual(rlsMap.mken_whatsapp_platform_channel.relrowsecurity, true);
    assert.strictEqual(rlsMap.mken_whatsapp_platform_channel.relforcerowsecurity, true);
    assert.strictEqual(rlsMap.mken_whatsapp_logs.relrowsecurity, true);

    const privs = await pg.query(`
      SELECT
        has_table_privilege('anon', 'public.mken_platform_operator_capabilities', 'SELECT') AS anon_caps,
        has_table_privilege('authenticated', 'public.mken_platform_operator_capabilities', 'SELECT') AS auth_caps,
        has_table_privilege('service_role', 'public.mken_platform_operator_capabilities', 'INSERT') AS svc_caps,
        has_table_privilege('anon', 'public.mken_whatsapp_platform_channel', 'SELECT') AS anon_pin,
        has_table_privilege('authenticated', 'public.mken_whatsapp_platform_channel', 'SELECT') AS auth_pin,
        has_table_privilege('service_role', 'public.mken_whatsapp_platform_channel', 'UPDATE') AS svc_pin,
        has_table_privilege('anon', 'public.mken_whatsapp_logs', 'SELECT') AS anon_logs,
        has_table_privilege('authenticated', 'public.mken_whatsapp_logs', 'SELECT') AS auth_logs,
        has_table_privilege('service_role', 'public.mken_whatsapp_logs', 'DELETE') AS svc_logs
    `);
    const p = privs.rows[0];
    assert.strictEqual(p.anon_caps, false);
    assert.strictEqual(p.auth_caps, false);
    assert.strictEqual(p.svc_caps, true);
    assert.strictEqual(p.anon_pin, false);
    assert.strictEqual(p.auth_pin, false);
    assert.strictEqual(p.svc_pin, true);
    assert.strictEqual(p.anon_logs, false);
    assert.strictEqual(p.auth_logs, false);
    assert.strictEqual(p.svc_logs, true);

    // Check trigger blocks merchant claiming platform phone_number_id / waba_id
    await assert.rejects(
      () =>
        pg.query(
          `INSERT INTO public.mken_whatsapp_channels (tenant_slug, phone_number_id) VALUES ('merchant', $1)`,
          [PLATFORM_PID]
        ),
      /belongs to the platform channel/i
    );
    await assert.rejects(
      () =>
        pg.query(
          `INSERT INTO public.mken_whatsapp_channels (tenant_slug, waba_id) VALUES ('merchant', $1)`,
          [PLATFORM_WABA]
        ),
      /belongs to the platform channel/i
    );

    // Check trigger blocks default mismatching pin, and allows matching default row
    await assert.rejects(
      () =>
        pg.query(
          `INSERT INTO public.mken_whatsapp_channels (tenant_slug, phone_number_id, waba_id, display_phone_number)
           VALUES ('default', '999999999', $1, '966543530333')`,
          [PLATFORM_WABA]
        ),
      /does not match the pinned channel/i
    );
    await pg.query(
      `INSERT INTO public.mken_whatsapp_channels (tenant_slug, phone_number_id, waba_id, display_phone_number)
       VALUES ('default', $1, $2, '+966 54 353 0333')`,
      [PLATFORM_PID, PLATFORM_WABA]
    );
    await assert.rejects(
      () =>
        pg.query(
          `UPDATE public.mken_whatsapp_channels SET display_phone_number = '966500001111' WHERE tenant_slug = 'default'`
        ),
      /does not match the pinned channel/i
    );

    // Check migration 1 aborts when another tenant already owns the platform asset
    const pgCollision = new PGlite();
    await pgCollision.exec(stubSchema);
    await pgCollision.exec(`
      INSERT INTO public.mken_saas_clients (tenant_slug, config_data) VALUES
        ('default', '{"whatsappApi":{"phoneNumberId":"${PLATFORM_PID}","wabaId":"${PLATFORM_WABA}"}}'::jsonb),
        ('merchant', '{"whatsappApi":{"phoneNumberId":"${PLATFORM_PID}"}}'::jsonb);
    `);
    await assert.rejects(() => pgCollision.exec(mig1Sql), /also configured on another tenant/i);

    await pg.close();
    await pgCollision.close();
    console.log('✓ 9. Both migrations verified statically and executed twice in PGlite (idempotent, RLS, grants, triggers)');

    console.log('\nALL PLATFORM WHATSAPP FOUNDATION TESTS PASSED');
  } finally {
    if (prevEncKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prevEncKey;
    if (prevVerifyToken === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
    else process.env.WHATSAPP_VERIFY_TOKEN = prevVerifyToken;
    global.fetch = prevFetch;
  }
}

run().catch((err) => {
  console.error('❌ Platform WhatsApp foundation test failed:', err);
  process.exit(1);
});
