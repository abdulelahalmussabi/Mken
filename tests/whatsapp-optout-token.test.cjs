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

function createFakeDb(tables) {
  const inserts = [];

  function makeQuery(tableName) {
    const filters = [];
    let orExpr = null;

    const api = {
      select() {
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
      order() {
        return api;
      },
      limit(n) {
        const rows = (tables[tableName] || []).filter((row) => {
          if (!filters.every((fn) => fn(row))) return false;
          if (!orExpr) return true;
          const clauses = orExpr.split(',').map((s) => s.trim());
          return clauses.some((clause) => {
            const [col, op, val] = clause.split('.');
            if (op === 'eq') return String(row[col]) === val;
            return false;
          });
        });
        return Promise.resolve({ data: rows.slice(0, n), error: null });
      },
      insert(payload) {
        inserts.push({ table: tableName, payload });
        return Promise.resolve({ data: [payload], error: null });
      },
    };
    return api;
  }

  return {
    inserts,
    from(tableName) {
      return makeQuery(tableName);
    },
  };
}

async function run() {
  const prevKey = process.env.TENANT_SECRETS_KEY;
  const prevFetch = global.fetch;

  try {
    // 1. AES-GCM encryption / decryption + legacy fallback + TS/CJS interop
    process.env.TENANT_SECRETS_KEY = 'unit-test-only-ephemeral-key-not-a-prod-secret';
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

    // Tampering must fail GCM authentication
    const tamperedParts = enc1.split(':');
    tamperedParts[4] = tamperedParts[4].slice(0, -2) + (tamperedParts[4].endsWith('00') ? 'ff' : '00');
    assert.throws(
      () => tsSecrets.decryptTenantSecret(tamperedParts.join(':')),
      'tampered GCM ciphertext must fail auth tag verification'
    );

    // Legacy unencrypted plaintext fallback must still work (even without key)
    delete process.env.TENANT_SECRETS_KEY;
    assert.strictEqual(
      tsSecrets.decryptTenantSecret('legacy_plain_token_abc'),
      'legacy_plain_token_abc',
      'legacy unencrypted token must be readable without TENANT_SECRETS_KEY'
    );
    assert.throws(
      () => tsSecrets.encryptTenantSecret(sampleToken),
      /TENANT_SECRETS_KEY/,
      'encrypting without TENANT_SECRETS_KEY must throw'
    );
    assert.throws(
      () => tsSecrets.decryptTenantSecret(enc1),
      /TENANT_SECRETS_KEY/,
      'decrypting encrypted token without TENANT_SECRETS_KEY must throw'
    );

    // 2. Opt-out detection + sendCampaignWhatsapp skipping STOP / إيقاف + encrypted token usage
    process.env.TENANT_SECRETS_KEY = 'unit-test-only-ephemeral-key-not-a-prod-secret';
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
        { tenant_slug: 'clinic-a', phone: '+966551111111', body: 'STOP', event_type: 'inbound', status: 'received' },
        { tenant_slug: 'clinic-a', phone: '0552222222', body: 'إيقاف', event_type: 'inbound', status: 'received' },
        { tenant_slug: 'clinic-a', phone: '966554444444', body: 'مرحباً أريد حجز موعد', event_type: 'inbound', status: 'received' },
      ],
      mken_dnc_list: [
        { tenant_slug: 'clinic-a', phone: '0553333333', is_active: true },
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

    // Opt-out keyword matching
    assert.strictEqual(wa.isWhatsappOptOutMessage('STOP'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('  stop! '), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إيقاف'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('ايقاف.'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('إيقاف الرسائل'), true);
    assert.strictEqual(wa.isWhatsappOptOutMessage('مرحباً أريد حجز موعد'), false);
    assert.strictEqual(wa.isWhatsappOptOutMessage('nonstop'), false);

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
    assert.strictEqual(campaignRes.sent, 1, 'only 1 non-opted-out customer should be sent');
    assert.strictEqual(campaignRes.failed, 0);
    assert.strictEqual(campaignRes.total, 1);
    assert.strictEqual(campaignRes.skippedOptOut, 3, 'STOP, إيقاف, and DNC phones must be skipped');
    assert.strictEqual(sentCalls.length, 1, 'fetch must be called once');
    assert.ok(sentCalls[0].body.includes('to=966554444444'), 'only non-opted-out phone receives message');
    assert.ok(!sentCalls[0].body.includes('966551111111'), 'STOP phone must never be sent');
    assert.ok(!sentCalls[0].body.includes('966552222222'), 'إيقاف phone must never be sent');
    assert.ok(!sentCalls[0].body.includes('966553333333'), 'DNC phone must never be sent');
    assert.ok(
      sentCalls[0].body.includes(`token=${encodeURIComponent(sampleToken)}`),
      'server must decrypt AES-GCM token before calling provider'
    );

    // 3. saveWhatsappApi encrypts token in config_data and NEVER exposes token to client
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

    // 4. Legacy unencrypted token in config_data still works for server dispatch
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

    // 5. /admin/messages UI contract: never renders saved token, shows status + change button
    const messagesPage = fs.readFileSync(
      path.join(ROOT, 'mkn-theme/src/app/admin/messages/page.tsx'),
      'utf8'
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
    if (prevKey === undefined) delete process.env.TENANT_SECRETS_KEY;
    else process.env.TENANT_SECRETS_KEY = prevKey;
  }
}

run().catch((err) => {
  console.error('❌ whatsapp-optout-token.test.cjs failed:', err);
  process.exit(1);
});
