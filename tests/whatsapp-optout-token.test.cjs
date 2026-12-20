'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');
const cjsSecrets = require('../mkn-theme/src/server/platform/_lib/tenant-secrets.js');

const ROOT = path.join(__dirname, '..');

function loadTs(rel, mocks = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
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
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, mocks, cache);
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function createFakeDb(tables, options = {}) {
  const inserts = [];
  const upserts = [];
  const queriedTables = [];
  const tableErrors = options.tableErrors || {};
  const upsertErrors = options.upsertErrors || {};

  function applyQuery(tableName, filters, orExpr, orderBy) {
    let rows = (tables[tableName] || []).filter((row) => {
      if (!filters.every((fn) => fn(row))) return false;
      if (!orExpr) return true;
      const clauses = orExpr.split(',').map((s) => s.trim());
      return clauses.some((clause) => {
        const [col, op, val] = clause.split('.');
        if (op === 'eq') return String(row[col]) === val;
        return false;
      });
    });

    if (orderBy) {
      const { col, ascending } = orderBy;
      rows = rows.slice().sort((a, b) => {
        const av = a[col] ?? '';
        const bv = b[col] ?? '';
        if (av === bv) return 0;
        const cmp = av < bv ? -1 : 1;
        return ascending ? cmp : -cmp;
      });
    }
    return rows;
  }

  function makeQuery(tableName) {
    const filters = [];
    let orExpr = null;
    let orderBy = null;

    const api = {
      select() {
        queriedTables.push(tableName);
        return api;
      },
      eq(col, val) {
        filters.push((row) => row[col] === val);
        return api;
      },
      or(expr) {
        orExpr = expr;
        return api;
      },
      order(col, opts = {}) {
        orderBy = { col, ascending: opts.ascending !== false };
        return api;
      },
      limit(n) {
        if (tableErrors[tableName]) {
          return Promise.resolve({ data: null, error: tableErrors[tableName] });
        }
        const rows = applyQuery(tableName, filters, orExpr, orderBy);
        return Promise.resolve({ data: rows.slice(0, n), error: null });
      },
      range(from, to) {
        if (tableErrors[tableName]) {
          return Promise.resolve({ data: null, error: tableErrors[tableName] });
        }
        const rows = applyQuery(tableName, filters, orExpr, orderBy);
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      },
      insert(payload) {
        inserts.push({ table: tableName, payload });
        return Promise.resolve({ data: [payload], error: null });
      },
      upsert(payload, opts) {
        upserts.push({ table: tableName, payload, opts });
        if (upsertErrors[tableName]) {
          return Promise.resolve({ data: null, error: upsertErrors[tableName] });
        }
        return Promise.resolve({ data: [payload], error: null });
      },
    };
    return api;
  }

  return {
    inserts,
    upserts,
    queriedTables,
    from(tableName) {
      return makeQuery(tableName);
    },
  };
}

async function run() {
  const prevTokenKey = process.env.TOKEN_ENCRYPTION_KEY;
  const prevLegacyKey = process.env.TENANT_SECRETS_KEY;
  const prevFetch = global.fetch;

  try {
    // 1. AES-GCM encryption / decryption + TOKEN_ENCRYPTION_KEY primary + TENANT_SECRETS_KEY fallback + TS/CJS interop
    process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-primary-token-encryption-key';
    process.env.TENANT_SECRETS_KEY = 'unit-test-legacy-tenant-secrets-key';
    const tsSecrets = loadTs('mkn-theme/src/lib/mken/tenant-secrets.ts');

    const sampleToken = 'EAAG_test_whatsapp_token_1234567890';
    const enc1 = tsSecrets.encryptTenantSecret(sampleToken);
    const enc2 = tsSecrets.encryptTenantSecret(sampleToken);

    assert.ok(enc1.startsWith('enc:v1:'), 'encrypted token must use enc:v1: prefix');
    assert.ok(!enc1.includes(sampleToken), 'ciphertext must not contain plaintext');
    assert.notStrictEqual(enc1, enc2, 'random IV must produce unique ciphertexts');
    assert.strictEqual(tsSecrets.decryptTenantSecret(enc1), sampleToken, 'TS decrypt round-trip');
    assert.strictEqual(cjsSecrets.decryptTenantSecret(enc1), sampleToken, 'CJS decrypts TS ciphertext');

    const cjsEnc = cjsSecrets.encryptTenantSecret(sampleToken);
    assert.strictEqual(tsSecrets.decryptTenantSecret(cjsEnc), sampleToken, 'TS decrypts CJS ciphertext');

    // TOKEN_ENCRYPTION_KEY takes precedence over TENANT_SECRETS_KEY
    delete process.env.TOKEN_ENCRYPTION_KEY;
    assert.throws(
      () => tsSecrets.decryptTenantSecret(enc1),
      'ciphertext encrypted with TOKEN_ENCRYPTION_KEY must not decrypt with a different TENANT_SECRETS_KEY'
    );
    // Fallback to TENANT_SECRETS_KEY when TOKEN_ENCRYPTION_KEY is unset
    const fallbackEnc = tsSecrets.encryptTenantSecret(sampleToken);
    assert.strictEqual(cjsSecrets.decryptTenantSecret(fallbackEnc), sampleToken, 'CJS decrypts TENANT_SECRETS_KEY fallback');
    assert.strictEqual(tsSecrets.decryptTenantSecret(fallbackEnc), sampleToken, 'TS decrypts TENANT_SECRETS_KEY fallback');

    // Tampering must fail GCM authentication
    process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-primary-token-encryption-key';
    const tamperedParts = enc1.split(':');
    tamperedParts[4] = tamperedParts[4].slice(0, -2) + (tamperedParts[4].endsWith('00') ? 'ff' : '00');
    assert.throws(
      () => tsSecrets.decryptTenantSecret(tamperedParts.join(':')),
      'tampered GCM ciphertext must fail auth tag verification'
    );

    // Legacy unencrypted plaintext fallback must still work (even without any key)
    delete process.env.TOKEN_ENCRYPTION_KEY;
    delete process.env.TENANT_SECRETS_KEY;
    assert.strictEqual(
      tsSecrets.decryptTenantSecret('legacy_plain_token_abc'),
      'legacy_plain_token_abc',
      'legacy unencrypted token must be readable without encryption key'
    );
    assert.throws(
      () => tsSecrets.encryptTenantSecret(sampleToken),
      /TOKEN_ENCRYPTION_KEY/,
      'encrypting without TOKEN_ENCRYPTION_KEY / TENANT_SECRETS_KEY must throw'
    );
    assert.throws(
      () => tsSecrets.decryptTenantSecret(enc1),
      /TOKEN_ENCRYPTION_KEY/,
      'decrypting encrypted token without TOKEN_ENCRYPTION_KEY / TENANT_SECRETS_KEY must throw'
    );

    // 2. Opt-out & opt-in keyword matching + sendCampaignWhatsapp skipping DNC (active=true)
    process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-primary-token-encryption-key';
    let tenantRow = {
      tenant_slug: 'clinic-a',
      business_name: 'عيادة النور',
      config_data: {
        brand: { name: 'عيادة النور' },
        whatsappApi: {
          enabled: true,
          provider: 'ultramsg',
          instanceId: 'instance999',
          token: tsSecrets.encryptTenantSecret(sampleToken),
        },
      },
    };

    const fakeDb = createFakeDb({
      mken_appointments: [
        { tenant_slug: 'clinic-a', phone: '0551111111', customer_name: 'أحمد' },
        { tenant_slug: 'clinic-a', phone: '966552222222', customer_name: 'سارة' },
        { tenant_slug: 'clinic-a', phone: '0553333333', customer_name: 'خالد' },
        { tenant_slug: 'clinic-a', phone: '0554444444', customer_name: 'نورة' },
      ],
      mken_orders: [],
      mken_whatsapp_logs: [
        // Old STOP log for 0554444444 who later opted back in (active: false in mken_dnc_list)
        { tenant_slug: 'clinic-a', phone: '966554444444', body: 'STOP', event_type: 'inbound', status: 'received', created_at: '2026-12-01T10:00:00Z' },
      ],
      mken_dnc_list: [
        { tenant_slug: 'clinic-a', phone: '+966551111111', active: true },
        { tenant_slug: 'clinic-a', phone: '0552222222', active: true },
        { tenant_slug: 'clinic-a', phone: '0553333333', active: true },
        { tenant_slug: 'clinic-a', phone: '0554444444', active: false },
      ],
    });

    const writtenConfigs = [];
    const tenantMock = {
      getTenantDb: () => fakeDb,
      getServiceRoleDb: () => fakeDb,
      fetchTenantRow: async () => tenantRow,
      writeTenantConfig: async (slug, config) => {
        writtenConfigs.push({ slug, config });
        tenantRow = { ...tenantRow, config_data: config };
        return { row: tenantRow };
      },
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
    };

    const wa = loadTs('mkn-theme/src/lib/mken/whatsapp.ts', {
      '@/lib/mken/tenant': tenantMock,
    });

    // Opt-out keyword matching (full cst-time-guard.js list + extra phrases)
    assert.strictEqual(wa.isWhatsappOptOutMessage('STOP'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('  stop! '), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('unsubscribe'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('الغاء الاشتراك'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إلغاء الاشتراك'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('توقف'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('وقف'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('قف'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('cancel'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('arret'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إيقاف'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('ايقاف.'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إيقاف الرسائل'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إلغاء موعد'), false, 'appointment cancel must not trigger DNC opt-out');
    assert.strictEqual(wa.isWhatsappOptOutMessage('مرحباً أريد حجز موعد'), false);
    assert.strictEqual(wa.isWhatsappOptOutMessage('nonstop'), false);

    // Opt-in keyword matching
    assert.strictEqual(wa.isWhatsappOptInMessage('تفعيل'), true);
    assert.strictEqual(wa.isWhatsappOptInMessage('START'), true);
    assert.strictEqual(wa.isWhatsappOptInMessage('  start! '), true);
    assert.strictEqual(wa.isWhatsappOptInMessage('إعادة تفعيل'), true);
    assert.strictEqual(wa.isWhatsappOptInMessage('subscribe'), true);
    assert.strictEqual(wa.isWhatsappOptInMessage('مرحباً'), false);

    // Mock fetch to record outbound campaign requests and verify decrypted token
    const sentCalls = [];
    global.fetch = async (url, init) => {
      sentCalls.push({ url: String(url), body: String(init?.body || '') });
      return {
        ok: true,
        status: 200,
        text: async () => '{"sent":"true"}',
      };
    };

    const campaignRes = await wa.sendCampaignWhatsapp(
      'clinic-a',
      'booking',
      'مرحباً {customerName}، عروض {brandName}'
    );

    assert.strictEqual(campaignRes.error, undefined, 'campaign should succeed');
    assert.strictEqual(campaignRes.sent, 1, 'only 1 non-opted-out customer (active=false in DNC) should be sent');
    assert.strictEqual(campaignRes.failed, 0);
    assert.strictEqual(campaignRes.total, 1);
    assert.strictEqual(campaignRes.skippedOptOut, 3, 'all 3 active=true DNC phones must be skipped');
    assert.strictEqual(sentCalls.length, 1, 'fetch must be called once');
    assert.ok(sentCalls[0].body.includes('to=966554444444'), 'opted-in phone (active=false) receives message even if old STOP log exists');
    assert.ok(!sentCalls[0].body.includes('966551111111'), 'DNC phone 1 must never be sent');
    assert.ok(!sentCalls[0].body.includes('966552222222'), 'DNC phone 2 must never be sent');
    assert.ok(!sentCalls[0].body.includes('966553333333'), 'DNC phone 3 must never be sent');
    assert.ok(
      sentCalls[0].body.includes(`token=${encodeURIComponent(sampleToken)}`),
      'server must decrypt AES-GCM token before calling provider'
    );
    assert.ok(
      !fakeDb.queriedTables.includes('mken_whatsapp_logs'),
      'fetchOptedOutPhones must NOT query mken_whatsapp_logs when mken_dnc_list succeeds'
    );

    // 3. fetchOptedOutPhones fallback ONLY on mken_dnc_list error, ordered created_at desc, paginated > 2000 rows
    const bulkLogs = [];
    // Add 2500 normal inbound messages newer than the deep STOP row
    for (let i = 0; i < 2500; i++) {
      bulkLogs.push({
        tenant_slug: 'clinic-b',
        phone: `050${String(1000000 + i).slice(-7)}`,
        body: 'مرحباً',
        event_type: 'inbound',
        status: 'received',
        created_at: new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + i * 1000).toISOString(),
      });
    }
    // Deep STOP beyond 2000 rows (oldest)
    bulkLogs.push({
      tenant_slug: 'clinic-b',
      phone: '0559999001',
      body: 'توقف',
      event_type: 'inbound',
      status: 'received',
      created_at: '2026-11-01T08:00:00Z',
    });
    // Phone that sent STOP earlier, then START later -> must NOT be opted out when ordered created_at desc
    bulkLogs.push({
      tenant_slug: 'clinic-b',
      phone: '0559999002',
      body: 'STOP',
      event_type: 'inbound',
      status: 'received',
      created_at: '2026-11-02T08:00:00Z',
    });
    bulkLogs.push({
      tenant_slug: 'clinic-b',
      phone: '0559999002',
      body: 'START',
      event_type: 'inbound',
      status: 'received',
      created_at: '2026-12-08T12:00:00Z',
    });

    const fallbackDb = createFakeDb(
      { mken_whatsapp_logs: bulkLogs },
      { tableErrors: { mken_dnc_list: { message: 'relation "mken_dnc_list" does not exist' } } }
    );
    const fallbackSet = await wa.fetchOptedOutPhones(fallbackDb, 'clinic-b');
    assert.strictEqual(
      fallbackSet.has('966559999001'),
      true,
      'fallback must paginate past 2000 rows and detect older opt-out'
    );
    assert.strictEqual(
      fallbackSet.has('966559999002'),
      false,
      'fallback ordered by created_at desc must honor newer START over older STOP'
    );

    // 4. Inbound webhook route: opt-out error check (item 2) & opt-in support (item 3)
    async function runInboundTest({ text, upsertError = null }) {
      const outboundReplies = [];
      const loggedErrors = [];
      const prevConsoleError = console.error;
      console.error = (...args) => loggedErrors.push(args);

      try {
        const inboundDb = createFakeDb(
          {},
          upsertError ? { upsertErrors: { mken_dnc_list: upsertError } } : {}
        );
        const inboundTenant = {
          tenant_slug: 'clinic-a',
          phone: '0550000000',
          config_data: {
            brand: { name: 'عيادة النور' },
            whatsappApi: {
              enabled: true,
              provider: 'ultramsg',
              instanceId: 'instance999',
              token: 'plain-test-token',
            },
          },
        };
        const inboundMod = loadTs('mkn-theme/src/lib/mken/whatsapp-inbound.ts', {
          'next/server': {
            NextResponse: {
              json: (body, init) => ({ status: init?.status || 200, body }),
            },
          },
          '@/lib/mken/tenant': {
            TENANT_TABLE: 'mken_saas_clients',
            getServiceRoleDb: () => inboundDb,
            fetchTenantRow: async () => inboundTenant,
          },
          '@/lib/mken/tenant-secrets': {
            decryptTenantSecret: (v) => (typeof v === 'string' ? v : ''),
          },
          '@/lib/mken/whatsapp': {
            isWhatsappOptOutMessage: wa.isWhatsappOptOutMessage,
            isWhatsappOptInMessage: wa.isWhatsappOptInMessage,
            logInboundWhatsapp: async () => {},
            normalizeWaPhone: wa.normalizeWaPhone,
            sendOutboundWhatsapp: async (slug, phone, body) => {
              outboundReplies.push({ slug, phone, body });
              return {};
            },
            whatsappApiIsReady: () => true,
          },
          '@/lib/mken/review-funnel': {
            handleReviewRatingReply: async () => ({ handled: false }),
          },
          '@/lib/mken/appointments': { createPublicAppointment: async () => ({}) },
          '@/lib/mken/slots': { listOpenSlots: async () => [] },
          '@/lib/mken/whatsapp-ai-agent': {
            generateAIReply: async () => '',
            resolveSiteDomain: () => 'clinic-a.mken.live',
          },
          '@/lib/mken/whatsapp-canned-replies': { matchCannedReply: () => null },
        });

        const payload = JSON.stringify({
          data: { from: '966558888888@c.us', body: text },
        });
        const req = {
          url: 'https://mken.live/api/whatsapp-webhook?tenant=clinic-a',
          headers: new Map([['content-type', 'application/json']]),
          text: async () => payload,
        };
        const res = await inboundMod.handleWhatsappInbound(req);
        return { res, inboundDb, outboundReplies, loggedErrors };
      } finally {
        console.error = prevConsoleError;
      }
    }

    // 4a. Opt-out succeeds -> upserts active:true and sends confirmation
    const optOutOk = await runInboundTest({ text: 'توقف' });
    assert.strictEqual(optOutOk.res.status, 200);
    assert.strictEqual(optOutOk.inboundDb.upserts.length, 1);
    assert.strictEqual(optOutOk.inboundDb.upserts[0].table, 'mken_dnc_list');
    assert.strictEqual(optOutOk.inboundDb.upserts[0].payload.active, true);
    assert.strictEqual(optOutOk.inboundDb.upserts[0].payload.tenant_slug, 'clinic-a');
    assert.strictEqual(optOutOk.inboundDb.upserts[0].payload.phone, '966558888888');
    assert.strictEqual(optOutOk.inboundDb.upserts[0].opts.onConflict, 'tenant_slug,phone');
    assert.strictEqual(optOutOk.outboundReplies.length, 1, 'confirmation must be sent when opt-out upsert succeeds');

    // 4b. Opt-out upsert fails -> MUST NOT send confirmation, MUST log error
    const optOutFail = await runInboundTest({
      text: 'STOP',
      upsertError: { message: 'permission denied for table mken_dnc_list' },
    });
    assert.strictEqual(optOutFail.res.status, 500, 'failed opt-out upsert must return error status');
    assert.strictEqual(optOutFail.outboundReplies.length, 0, 'must NOT send opt-out confirmation if upsert failed');
    assert.ok(optOutFail.loggedErrors.length > 0, 'failed opt-out upsert must be logged');
    assert.ok(
      !JSON.stringify(optOutFail.loggedErrors).includes('966558888888'),
      'opt-out failure log must not contain customer phone number'
    );

    // 4c. Opt-in ("تفعيل" and "START") succeeds -> upserts active:false and sends confirmation
    for (const optInText of ['تفعيل', 'START']) {
      const optInOk = await runInboundTest({ text: optInText });
      assert.strictEqual(optInOk.res.status, 200, `opt-in "${optInText}" should succeed`);
      assert.strictEqual(optInOk.inboundDb.upserts.length, 1);
      assert.strictEqual(optInOk.inboundDb.upserts[0].table, 'mken_dnc_list');
      assert.strictEqual(optInOk.inboundDb.upserts[0].payload.active, false, `opt-in "${optInText}" must set active=false`);
      assert.strictEqual(optInOk.inboundDb.upserts[0].opts.onConflict, 'tenant_slug,phone');
      assert.strictEqual(optInOk.outboundReplies.length, 1, `opt-in "${optInText}" must send confirmation reply`);
    }

    // 4d. Opt-in upsert fails -> MUST NOT send confirmation, MUST log error
    const optInFail = await runInboundTest({
      text: 'START',
      upsertError: { message: 'db timeout' },
    });
    assert.strictEqual(optInFail.res.status, 500);
    assert.strictEqual(optInFail.outboundReplies.length, 0, 'must NOT send opt-in confirmation if upsert failed');
    assert.ok(optInFail.loggedErrors.length > 0, 'failed opt-in upsert must be logged');
    assert.ok(
      !JSON.stringify(optInFail.loggedErrors).includes('966558888888'),
      'opt-in failure log must not contain customer phone number'
    );

    // 5. saveWhatsappApi encrypts token in config_data and NEVER exposes token to client
    const newSecret = 'NEW_ULTRA_SECRET_TOKEN_XYZ';
    const newGatewaySecret = 'NEW_GATEWAY_SECRET_ABC';
    const saved = await wa.saveWhatsappApi('clinic-a', {
      enabled: true,
      provider: 'custom',
      url: 'https://n8n.example.com/webhook/wa',
      token: newSecret,
      gateway: {
        provider: 'ultramsg',
        instanceId: 'inst1',
        accountSid: '',
        fromNumber: '',
        tokenSet: false,
      },
      gatewayToken: newGatewaySecret,
    });

    assert.strictEqual(saved.error, undefined);
    assert.strictEqual(saved.config.tokenSet, true);
    assert.strictEqual(saved.config.gateway.tokenSet, true);
    const savedPublicJson = JSON.stringify(saved.config);
    assert.ok(!savedPublicJson.includes(newSecret), 'public config must never expose plaintext token');
    assert.ok(!savedPublicJson.includes(newGatewaySecret), 'public config must never expose gateway token');
    assert.ok(!savedPublicJson.includes('enc:v1:'), 'public config must never expose ciphertext token');
    assert.strictEqual('token' in saved.config, false, 'public config must not have token key');

    const persistedWa = writtenConfigs[writtenConfigs.length - 1].config.whatsappApi;
    assert.ok(persistedWa.token.startsWith('enc:v1:'), 'persisted token in config_data must be encrypted');
    assert.ok(!persistedWa.token.includes(newSecret), 'persisted token must not be plaintext');
    assert.strictEqual(tsSecrets.decryptTenantSecret(persistedWa.token), newSecret);
    assert.ok(persistedWa.gateway.token.startsWith('enc:v1:'), 'persisted gateway token must be encrypted');
    assert.strictEqual(tsSecrets.decryptTenantSecret(persistedWa.gateway.token), newGatewaySecret);

    // fetchWhatsappApi also never exposes token
    const fetched = await wa.fetchWhatsappApi('clinic-a');
    assert.strictEqual(fetched.config.tokenSet, true);
    assert.strictEqual('token' in fetched.config, false);
    assert.ok(!JSON.stringify(fetched.config).includes(newSecret));
    assert.ok(!JSON.stringify(fetched.config).includes('enc:v1:'));

    // 6. Legacy unencrypted token in config_data still works for server dispatch
    tenantRow = {
      ...tenantRow,
      config_data: {
        brand: { name: 'عيادة النور' },
        whatsappApi: {
          enabled: true,
          provider: 'ultramsg',
          instanceId: 'instance999',
          token: 'LEGACY_PLAIN_TOKEN_999',
        },
      },
    };
    sentCalls.length = 0;
    const legacyCampaign = await wa.sendCampaignWhatsapp('clinic-a', 'booking', 'عرض {customerName}');
    assert.strictEqual(legacyCampaign.sent, 1);
    assert.ok(
      sentCalls[0].body.includes('token=LEGACY_PLAIN_TOKEN_999'),
      'legacy unencrypted token must still work during migration'
    );

    // 7. /admin/messages UI contract: never renders saved token, shows status + change button
    const { resolveUiSource } = require('./_i18n-source.cjs');
    const messagesPage = resolveUiSource(
      fs.readFileSync(
        path.join(ROOT, 'mkn-theme/src/app/admin/messages/page.tsx'),
        'utf8'
      )
    );
    assert.ok(
      messagesPage.includes('@/lib/mken/whatsapp-shared'),
      '/admin/messages must import client-safe types/labels from whatsapp-shared'
    );
    assert.ok(messagesPage.includes('مربوط') && messagesPage.includes('غير مربوط'), 'UI must show connected/disconnected status');
    assert.ok(messagesPage.includes('تغيير التوكن'), 'UI must include a button to change the token');
    assert.ok(!/\bwaConfig\.token\b/.test(messagesPage), 'UI must never reference a saved token value');
    assert.ok(!messagesPage.includes('••••••••'), 'UI must not display masked saved token placeholder');

    console.log('✅ whatsapp-optout-token.test.cjs passed');
  } finally {
    global.fetch = prevFetch;
    if (prevTokenKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prevTokenKey;
    if (prevLegacyKey === undefined) delete process.env.TENANT_SECRETS_KEY;
    else process.env.TENANT_SECRETS_KEY = prevLegacyKey;
  }
}

run().catch((err) => {
  console.error('❌ whatsapp-optout-token.test.cjs failed:', err);
  process.exit(1);
});
