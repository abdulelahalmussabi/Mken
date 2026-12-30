'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function resolveTypescript() {
  const candidates = [
    path.join(ROOT, 'mkn-theme/node_modules/typescript'),
    path.join(ROOT, '../../mkn-theme/node_modules/typescript'),
    'typescript',
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error('Could not resolve typescript compiler for tests');
}

const ts = resolveTypescript();

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src.replace(/\bimport\.meta\.url\b/g, 'require("node:url").pathToFileURL(__filename).href'), {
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
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
    }
    if (id.startsWith('./') || id.startsWith('../') || id === '.') {
      const resolved = path.resolve(path.dirname(fullPath), id);
      const candidates = [
        resolved + '.ts',
        resolved + '.tsx',
        resolved + '.js',
        resolved + '.cjs',
        resolved + '.json',
        resolved,
      ];
      const found = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (found && (found.endsWith('.ts') || found.endsWith('.tsx'))) {
        return loadTs(path.relative(ROOT, found), stubs, cache);
      }
      if (found) return require(found);
      return require(id);
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

async function runTests() {
  console.log('====================================================');
  console.log('🧪 اختبارات مفاتيح ميسر لكل منشأة والتحقق من التوقيع');
  console.log('====================================================\n');

  // Lightweight stubs for Next.js/Supabase-only imports so unit tests run offline.
  const stubCache = new Map();
  const safeEqualStub = {
    safeEqual(a, b) {
      if (typeof a !== 'string' || typeof b !== 'string') return false;
      const crypto = require('crypto');
      const ab = Buffer.from(a);
      const bb = Buffer.from(b);
      if (ab.length !== bb.length) return false;
      return crypto.timingSafeEqual(ab, bb);
    },
  };

  const tenantSecrets = loadTs('mkn-theme/src/lib/mken/tenant-secrets.ts', {}, stubCache);

  const billingStubs = {
    '@/lib/auth/session': safeEqualStub,
    '@/lib/mken/tenant': { TENANT_TABLE: 'mken_saas_clients' },
    '@/lib/mken/whatsapp': { sendOutboundWhatsapp: async () => {} },
    '@/lib/mken/subscription-state': { stripLifecycleReminderTags: (x) => x },
    '@/lib/mken/public-prices': { SAAS_BILLING_PLANS: [{ months: 1, priceSar: 99 }] },
  };
  const moyasarBilling = loadTs('mkn-theme/src/lib/mken/moyasar-billing.ts', billingStubs, new Map());

  const tenantRows = new Map();
  const tenantStubs = {
    '@/lib/mken/tenant': {
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
      fetchTenantRow: async (slug) => tenantRows.get(slug) || null,
      writeTenantConfig: async (slug, config) => {
        const row = { tenant_slug: slug, config_data: config };
        tenantRows.set(slug, row);
        return { row };
      },
    },
  };
  const moyasarTenant = loadTs('mkn-theme/src/lib/mken/moyasar-tenant.ts', tenantStubs, new Map());

  // ── 1. TOKEN_ENCRYPTION_KEY (primary) & TENANT_SECRETS_KEY (fallback) encryption tests ──
  console.log('1️⃣ تشفير وفك تشفير مفاتيح المنشآت باستخدام TOKEN_ENCRYPTION_KEY / TENANT_SECRETS_KEY...');
  withEnv({ TOKEN_ENCRYPTION_KEY: 'test-token-encryption-master-key-32bytes!', TENANT_SECRETS_KEY: undefined }, () => {
    assert.strictEqual(tenantSecrets.hasTenantSecretsKey(), true);
    const plain = 'sk_live_tenant_secret_value_987654321';
    const enc1 = tenantSecrets.encryptTenantSecret(plain);
    const enc2 = tenantSecrets.encryptTenantSecret(plain);

    assert.ok(enc1.startsWith('enc:v1:'), 'ciphertext must start with enc:v1:');
    assert.ok(!enc1.includes(plain), 'ciphertext must not leak plaintext');
    assert.notStrictEqual(enc1, enc2, 'random IV must produce distinct ciphertexts');
    assert.strictEqual(tenantSecrets.decryptTenantSecret(enc1), plain);
    assert.strictEqual(tenantSecrets.decryptTenantSecret(enc2), plain);
    assert.strictEqual(tenantSecrets.encryptTenantSecret(enc1), enc1, 'encrypt must be idempotent');

    // Tampered ciphertext must throw
    const parts = enc1.split(':');
    const badTag = parts[3].slice(0, -2) + (parts[3].endsWith('00') ? 'ff' : '00');
    const tampered = [parts[0], parts[1], parts[2], badTag, parts[4]].join(':');
    assert.throws(() => tenantSecrets.decryptTenantSecret(tampered), 'tampered authTag must fail');
  });

  // Fallback to TENANT_SECRETS_KEY when TOKEN_ENCRYPTION_KEY is unset
  withEnv({ TOKEN_ENCRYPTION_KEY: undefined, TENANT_SECRETS_KEY: 'test-tenant-secrets-fallback-key!' }, () => {
    assert.strictEqual(tenantSecrets.hasTenantSecretsKey(), true);
    const plain = 'sk_test_fallback_secret_987654';
    const enc = tenantSecrets.encryptTenantSecret(plain);
    assert.ok(enc.startsWith('enc:v1:'));
    assert.strictEqual(tenantSecrets.decryptTenantSecret(enc), plain);
  });

  // Wrong key must fail decryption
  let encryptedWithKeyA = '';
  withEnv({ TOKEN_ENCRYPTION_KEY: 'key-alpha-1111111111111111111111', TENANT_SECRETS_KEY: undefined }, () => {
    encryptedWithKeyA = tenantSecrets.encryptTenantSecret('whsec_secret_alpha');
  });
  withEnv({ TOKEN_ENCRYPTION_KEY: 'key-beta-22222222222222222222222', TENANT_SECRETS_KEY: undefined }, () => {
    assert.throws(() => tenantSecrets.decryptTenantSecret(encryptedWithKeyA), 'wrong key must fail');
  });

  // Missing both TOKEN_ENCRYPTION_KEY and TENANT_SECRETS_KEY must fail closed
  withEnv({ TOKEN_ENCRYPTION_KEY: undefined, TENANT_SECRETS_KEY: undefined }, () => {
    assert.strictEqual(tenantSecrets.hasTenantSecretsKey(), false);
    assert.throws(() => tenantSecrets.encryptTenantSecret('sk_test_1234567890'), /TOKEN_ENCRYPTION_KEY/);
  });
  console.log('   ✅ نجح التشفير وفك التشفير والفشل المغلق عند غياب المفتاح أو العبث بالنص\n');

  // ── 2. Webhook signature & secret_token verification ──
  console.log('2️⃣ التحقق من توقيع HMAC-SHA256 و secret_token في Webhook ميسر...');
  const rawPayload = JSON.stringify({
    id: 'evt_1',
    type: 'payment_paid',
    secret_token: 'whsec_tenant_a_token',
    data: { id: 'pay_123' },
  });
  const validHmac = moyasarBilling.computeMoyasarWebhookSignature(rawPayload, 'whsec_tenant_a_token');

  // Valid HMAC (raw hex & sha256= prefix)
  assert.deepStrictEqual(
    moyasarBilling.verifyMoyasarWebhookAuth({
      rawBody: rawPayload,
      signatureHeader: validHmac,
      expectedSecret: 'whsec_tenant_a_token',
    }),
    { ok: true, method: 'hmac' }
  );
  assert.deepStrictEqual(
    moyasarBilling.verifyMoyasarWebhookAuth({
      rawBody: rawPayload,
      signatureHeader: 'sha256=' + validHmac,
      expectedSecret: 'whsec_tenant_a_token',
    }),
    { ok: true, method: 'hmac' }
  );

  // Tampered payload with old HMAC must fail with 403
  const tamperedPayload = rawPayload.replace('pay_123', 'pay_999');
  const tamperedRes = moyasarBilling.verifyMoyasarWebhookAuth({
    rawBody: tamperedPayload,
    payloadSecretToken: 'whsec_tenant_a_token', // even if token matches, bad signature header MUST fail!
    signatureHeader: validHmac,
    expectedSecret: 'whsec_tenant_a_token',
  });
  assert.strictEqual(tamperedRes.ok, false);
  assert.strictEqual(tamperedRes.status, 403);

  // Malformed signature must fail with 403
  const malformedRes = moyasarBilling.verifyMoyasarWebhookAuth({
    rawBody: rawPayload,
    signatureHeader: 'not-a-valid-hex-sig',
    expectedSecret: 'whsec_tenant_a_token',
  });
  assert.strictEqual(malformedRes.ok, false);
  assert.strictEqual(malformedRes.status, 403);

  // Valid secret_token in body & header
  assert.deepStrictEqual(
    moyasarBilling.verifyMoyasarWebhookAuth({
      rawBody: rawPayload,
      payloadSecretToken: 'whsec_tenant_a_token',
      expectedSecret: 'whsec_tenant_a_token',
    }),
    { ok: true, method: 'secret_token' }
  );
  assert.deepStrictEqual(
    moyasarBilling.verifyMoyasarWebhookAuth({
      rawBody: rawPayload,
      headerToken: 'whsec_tenant_a_token',
      expectedSecret: 'whsec_tenant_a_token',
    }),
    { ok: true, method: 'secret_token' }
  );

  // Wrong secret_token fails closed with 403
  const wrongTokenRes = moyasarBilling.verifyMoyasarWebhookAuth({
    rawBody: rawPayload,
    payloadSecretToken: 'whsec_wrong_token',
    expectedSecret: 'whsec_tenant_a_token',
  });
  assert.strictEqual(wrongTokenRes.ok, false);
  assert.strictEqual(wrongTokenRes.status, 403);

  // Missing expected secret fails closed with 500
  const unconfiguredRes = moyasarBilling.verifyMoyasarWebhookAuth({
    rawBody: rawPayload,
    payloadSecretToken: 'whsec_anything',
    expectedSecret: '',
  });
  assert.strictEqual(unconfiguredRes.ok, false);
  assert.strictEqual(unconfiguredRes.status, 500);
  console.log('   ✅ نجحت جميع حالات التحقق من التوقيع و secret_token\n');

  // ── 3. Per-tenant isolation & platform fallback ──
  console.log('3️⃣ عزل مفاتيح المنشآت والرجوع لمفتاح المنصة عند عدم وجود مفاتيح للمنشأة...');
  await withEnv(
    {
      TENANT_SECRETS_KEY: 'unit-test-master-secret-key-2026',
      MOYASAR_SECRET_KEY: 'sk_test_platform_fallback_key_1234',
      MOYASAR_WEBHOOK_SECRET: 'whsec_platform_fallback_secret',
    },
    async () => {
      tenantRows.set('alpha', { tenant_slug: 'alpha', config_data: {} });
      tenantRows.set('beta', { tenant_slug: 'beta', config_data: {} });

      // Save tenant alpha's encrypted keys
      const saved = await moyasarTenant.saveTenantMoyasarKeys(
        'alpha',
        {
          publishableKey: 'pk_test_alpha_public_123456',
          secretKey: 'sk_test_alpha_secret_123456',
          webhookSecret: 'whsec_alpha_only_secret',
        },
        'https://www.mken.live'
      );
      assert.ok(saved.config, 'save should return public config');
      assert.strictEqual(saved.config.configured, true);
      assert.strictEqual(saved.config.mode, 'test');
      assert.strictEqual(saved.config.secretKeyMasked, '••••••••');
      assert.strictEqual(saved.config.webhookSecretMasked, '••••••••');
      assert.strictEqual(saved.config.webhookUrl, 'https://www.mken.live/api/moyasar-webhook/alpha');

      // Ensure NO key (plaintext or ciphertext) is returned in public config
      const serialized = JSON.stringify(saved.config);
      assert.ok(!serialized.includes('pk_test_alpha'), 'publishable key must never return to browser');
      assert.ok(!serialized.includes('sk_test_alpha'), 'secret key must never return to browser');
      assert.ok(!serialized.includes('whsec_alpha'), 'webhook secret must never return to browser');
      assert.ok(!serialized.includes('enc:v1:'), 'encrypted blobs must never return to browser');

      // Verify stored values in DB are encrypted
      const storedRow = tenantRows.get('alpha').config_data.moyasar;
      assert.ok(storedRow.publishableKeyEnc.startsWith('enc:v1:'));
      assert.ok(storedRow.secretKeyEnc.startsWith('enc:v1:'));
      assert.ok(storedRow.webhookSecretEnc.startsWith('enc:v1:'));

      // Resolve credentials for alpha -> tenant keys
      const alphaCreds = await moyasarTenant.resolveMoyasarCredentialsForTenant('alpha');
      assert.strictEqual(alphaCreds.credentials.source, 'tenant');
      assert.strictEqual(alphaCreds.credentials.secretKey, 'sk_test_alpha_secret_123456');
      assert.strictEqual(alphaCreds.credentials.webhookSecret, 'whsec_alpha_only_secret');

      // Webhook for alpha MUST accept alpha's secret and REJECT platform secret (no downgrade!)
      const alphaPayload = JSON.stringify({ id: 'evt_a', type: 'payment_paid', data: { id: 'pay_a' } });
      const alphaSig = moyasarBilling.computeMoyasarWebhookSignature(
        alphaPayload,
        alphaCreds.credentials.webhookSecret
      );
      const platformSig = moyasarBilling.computeMoyasarWebhookSignature(
        alphaPayload,
        'whsec_platform_fallback_secret'
      );
      assert.strictEqual(
        moyasarBilling.verifyMoyasarWebhookAuth({
          rawBody: alphaPayload,
          signatureHeader: alphaSig,
          expectedSecret: alphaCreds.credentials.webhookSecret,
        }).ok,
        true
      );
      assert.strictEqual(
        moyasarBilling.verifyMoyasarWebhookAuth({
          rawBody: alphaPayload,
          signatureHeader: platformSig,
          expectedSecret: alphaCreds.credentials.webhookSecret,
        }).ok,
        false,
        'tenant with own keys must NOT accept platform webhook secret'
      );

      // Resolve credentials for beta (no own keys) -> falls back to platform!
      const betaCreds = await moyasarTenant.resolveMoyasarCredentialsForTenant('beta');
      assert.strictEqual(betaCreds.credentials.source, 'platform');
      assert.strictEqual(betaCreds.credentials.secretKey, 'sk_test_platform_fallback_key_1234');
      assert.strictEqual(betaCreds.credentials.webhookSecret, 'whsec_platform_fallback_secret');

      assert.strictEqual(
        moyasarBilling.verifyMoyasarWebhookAuth({
          rawBody: alphaPayload,
          signatureHeader: platformSig,
          expectedSecret: betaCreds.credentials.webhookSecret,
        }).ok,
        true,
        'tenant without own keys must verify with platform fallback secret'
      );
    }
  );
  console.log('   ✅ نجح عزل المنشآت ومنع تسرب المفاتيح والرجوع لمفتاح المنصة\n');

  // ── 4. Validation & Test Connection ──
  console.log('4️⃣ التحقق من صيغة المفاتيح واختبار الاتصال مع Moyasar API...');
  assert.ok(
    moyasarTenant.validateMoyasarKeyInputs({ publishableKey: 'bad_key' }),
    'invalid publishable key prefix must fail validation'
  );
  assert.ok(
    moyasarTenant.validateMoyasarKeyInputs({
      publishableKey: 'pk_test_1234567890',
      secretKey: 'sk_live_1234567890',
    }),
    'mismatched test/live mode must fail validation'
  );

  let seenAuthHeader = '';
  const okConn = await moyasarTenant.testMoyasarSecretKey('sk_test_valid_key_123456', async (url, init) => {
    assert.strictEqual(url, 'https://api.moyasar.com/v1/payments?page=1&per=1');
    seenAuthHeader = init.headers.Authorization;
    return { ok: true, status: 200 };
  });
  assert.strictEqual(okConn.ok, true);
  assert.strictEqual(okConn.mode, 'test');
  assert.strictEqual(
    seenAuthHeader,
    'Basic ' + Buffer.from('sk_test_valid_key_123456:').toString('base64')
  );

  const badConn = await moyasarTenant.testMoyasarSecretKey('sk_live_invalid_123456', async () => ({
    ok: false,
    status: 401,
  }));
  assert.strictEqual(badConn.ok, false);
  assert.strictEqual(badConn.status, 401);
  console.log('   ✅ نجح التحقق من الصيغة واختبار الاتصال\n');

  // ── 5. End-to-end webhook handler routing & cross-tenant protection ──
  console.log('5️⃣ اختبار مسار الـ Webhook الفعلي (استخراج المنشأة من الرابط، التحقق بسرها، والرجوع للمنصة)...');
  const nextServerStub = {
    NextResponse: {
      json(body, init) {
        return { status: (init && init.status) || 200, body };
      },
    },
  };
  let lastFetchedPaymentAuth = '';
  const paymentMocks = new Map();
  const origFetch = global.fetch;
  global.fetch = async (url, init) => {
    lastFetchedPaymentAuth = (init && init.headers && init.headers.Authorization) || '';
    const paymentId = decodeURIComponent(String(url).split('/').pop() || '');
    const custom = paymentMocks.get(paymentId);
    return {
      ok: true,
      status: 200,
      json: async () =>
        custom || {
          id: paymentId || 'pay_e2e_1',
          status: 'initiated',
          amount: 10000,
          metadata: {
            type: 'booking',
            appointment_id: 'apt_1_abc',
            tenant_slug: url.includes('pay_wrong_tenant') ? 'other_tenant' : 'alpha',
          },
        },
    };
  };

  // In-memory Supabase-like mock that records `.eq()` filters on every query/update
  const dbRows = {
    mken_appointments: [
      { id: 'apt_alpha_1', tenant_slug: 'alpha', payment_amount: 150, payment_status: 'pending', payment_id: null, phone: '' },
      { id: 'apt_beta_1', tenant_slug: 'beta', payment_amount: 150, payment_status: 'pending', payment_id: null, phone: '' },
    ],
    mken_orders: [
      { id: 'ord_alpha_1', tenant_slug: 'alpha', payment_amount: 200, payment_status: 'pending', payment_id: null, phone: '' },
      { id: 'ord_beta_1', tenant_slug: 'beta', payment_amount: 200, payment_status: 'pending', payment_id: null, phone: '' },
    ],
  };
  const dbAuditLog = [];
  function makeMockDb() {
    return {
      from(table) {
        return {
          select() {
            const filters = {};
            const chain = {
              eq(col, val) {
                filters[col] = val;
                return chain;
              },
              async maybeSingle() {
                dbAuditLog.push({ op: 'select', table, filters: { ...filters } });
                const list = dbRows[table] || [];
                const found = list.find((row) =>
                  Object.entries(filters).every(([k, v]) => row[k] === v)
                );
                return { data: found ? { ...found } : null, error: null };
              },
            };
            return chain;
          },
          update(patch) {
            const filters = {};
            const chain = {
              eq(col, val) {
                filters[col] = val;
                return chain;
              },
              async select() {
                dbAuditLog.push({ op: 'update', table, filters: { ...filters }, patch });
                const list = dbRows[table] || [];
                const updated = [];
                for (const row of list) {
                  if (Object.entries(filters).every(([k, v]) => row[k] === v)) {
                    Object.assign(row, patch);
                    updated.push({ ...row });
                  }
                }
                return { data: updated, error: null };
              },
            };
            return chain;
          },
        };
      },
    };
  }
  const mockDb = makeMockDb();

  try {
    const webhookHandler = loadTs(
      'mkn-theme/src/lib/mken/moyasar-webhook-handler.ts',
      {
        'next/server': nextServerStub,
        '@/lib/mken/tenant': {
          canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
          getServiceRoleDb: () => mockDb,
          getTenantDb: () => mockDb,
        },
        '@/lib/mken/licenses': { issuePaidLiteLicense: async () => ({ status: 200, body: {} }) },
        '@/lib/mken/whatsapp': { sendOutboundWhatsapp: async () => {} },
        '@/lib/mken/moyasar-billing': moyasarBilling,
        '@/lib/mken/moyasar-tenant': moyasarTenant,
      },
      new Map()
    );

    assert.strictEqual(
      webhookHandler.extractTenantSlugFromWebhookUrl('https://www.mken.live/api/moyasar-webhook/Alpha', 'Alpha'),
      'alpha'
    );
    assert.strictEqual(
      webhookHandler.extractTenantSlugFromWebhookUrl('https://www.mken.live/api/moyasar-webhook?tenant=Beta'),
      'beta'
    );
    assert.strictEqual(
      webhookHandler.extractTenantSlugFromWebhookUrl('https://www.mken.live/api/moyasar-webhook'),
      ''
    );

    await withEnv(
      {
        TENANT_SECRETS_KEY: 'unit-test-master-secret-key-2026',
        MOYASAR_SECRET_KEY: 'sk_test_platform_fallback_key_1234',
        MOYASAR_WEBHOOK_SECRET: 'whsec_platform_fallback_secret',
      },
      async () => {
        const makeReq = (url, bodyObj, headersObj = {}) => {
          const text = JSON.stringify(bodyObj);
          const headers = new Map(
            Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), v])
          );
          return {
            url,
            text: async () => text,
            headers: { get: (k) => headers.get(String(k).toLowerCase()) ?? null },
          };
        };

        const sendSignedTenantWebhook = async (slug, paymentId, secret = 'whsec_alpha_only_secret') => {
          const body = { id: 'evt_' + paymentId, type: 'payment_paid', data: { id: paymentId } };
          const hmac = moyasarBilling.computeMoyasarWebhookSignature(JSON.stringify(body), secret);
          return webhookHandler.handleMoyasarWebhookRequest(
            makeReq(`https://www.mken.live/api/moyasar-webhook/${slug}`, body, {
              'x-moyasar-signature': hmac,
            }),
            slug
          );
        };

        // 5a. Tenant alpha with valid tenant HMAC & booking metadata -> 200 & uses alpha's secretKey
        const resAlphaOk = await sendSignedTenantWebhook('alpha', 'pay_e2e_1');
        assert.strictEqual(resAlphaOk.status, 200);
        assert.strictEqual(
          lastFetchedPaymentAuth,
          'Basic ' + Buffer.from('sk_test_alpha_secret_123456:').toString('base64')
        );

        // 5b. Tenant alpha with platform secret -> MUST be rejected (403)
        const resAlphaDowngrade = await sendSignedTenantWebhook(
          'alpha',
          'pay_e2e_1',
          'whsec_platform_fallback_secret'
        );
        assert.strictEqual(resAlphaDowngrade.status, 403);

        // 5c. Tenant beta (no own keys) with platform secret -> uses platform secretKey; cross-tenant metadata returns 403
        const betaBody = {
          id: 'evt_2',
          type: 'payment_paid',
          secret_token: 'whsec_platform_fallback_secret',
          data: { id: 'pay_e2e_1' },
        };
        const resBetaFallback = await webhookHandler.handleMoyasarWebhookRequest(
          makeReq('https://www.mken.live/api/moyasar-webhook/beta', betaBody),
          'beta'
        );
        assert.strictEqual(resBetaFallback.status, 403);
        assert.strictEqual(
          lastFetchedPaymentAuth,
          'Basic ' + Buffer.from('sk_test_platform_fallback_key_1234:').toString('base64')
        );

        // 5d. Tenant-sourced credentials MUST reject saas_billing, mken_lite_license, and unknown types with 403
        for (const forbiddenType of ['saas_billing', 'mken_lite_license', 'unknown']) {
          const pid = 'pay_forbidden_' + forbiddenType;
          paymentMocks.set(pid, {
            id: pid,
            status: 'paid',
            amount: 9900,
            metadata: { type: forbiddenType, tenant_slug: 'alpha' },
          });
          const resForbidden = await sendSignedTenantWebhook('alpha', pid);
          assert.strictEqual(
            resForbidden.status,
            403,
            `tenant webhook must reject metadata.type=${forbiddenType}`
          );
        }

        // 5e. Tenant-sourced credentials MUST reject missing or mismatched metadata.tenant_slug with 403
        paymentMocks.set('pay_missing_slug', {
          id: 'pay_missing_slug',
          status: 'paid',
          amount: 15000,
          metadata: { type: 'booking', appointment_id: 'apt_alpha_1' },
        });
        assert.strictEqual((await sendSignedTenantWebhook('alpha', 'pay_missing_slug')).status, 403);

        paymentMocks.set('pay_wrong_slug', {
          id: 'pay_wrong_slug',
          status: 'paid',
          amount: 15000,
          metadata: { type: 'booking', appointment_id: 'apt_alpha_1', tenant_slug: 'beta' },
        });
        assert.strictEqual((await sendSignedTenantWebhook('alpha', 'pay_wrong_slug')).status, 403);

        // 5f. Booking & order DB queries/updates MUST scope by .eq("tenant_slug", slug)
        dbAuditLog.length = 0;
        paymentMocks.set('pay_booking_alpha', {
          id: 'pay_booking_alpha',
          status: 'paid',
          amount: 15000,
          source: { company: 'mada' },
          metadata: { type: 'booking', appointment_id: 'apt_alpha_1', tenant_slug: 'alpha' },
        });
        const resBookingOk = await sendSignedTenantWebhook('alpha', 'pay_booking_alpha');
        assert.strictEqual(resBookingOk.status, 200);
        assert.strictEqual(resBookingOk.body.type, 'booking');
        assert.ok(
          dbAuditLog.some((e) => e.op === 'select' && e.table === 'mken_appointments' && e.filters.tenant_slug === 'alpha'),
          'booking select must filter by tenant_slug'
        );
        assert.ok(
          dbAuditLog.some((e) => e.op === 'update' && e.table === 'mken_appointments' && e.filters.tenant_slug === 'alpha'),
          'booking update must filter by tenant_slug'
        );

        // Cross-tenant appointment ID under alpha's webhook must NOT match beta's appointment
        paymentMocks.set('pay_booking_cross', {
          id: 'pay_booking_cross',
          status: 'paid',
          amount: 15000,
          metadata: { type: 'booking', appointment_id: 'apt_beta_1', tenant_slug: 'alpha' },
        });
        const resBookingCross = await sendSignedTenantWebhook('alpha', 'pay_booking_cross');
        assert.strictEqual(resBookingCross.status, 400);
        assert.strictEqual(
          dbRows.mken_appointments.find((r) => r.id === 'apt_beta_1').payment_status,
          'pending',
          'beta appointment must remain untouched'
        );

        dbAuditLog.length = 0;
        paymentMocks.set('pay_order_alpha', {
          id: 'pay_order_alpha',
          status: 'paid',
          amount: 20000,
          source: { company: 'visa' },
          metadata: { type: 'order', order_id: 'ord_alpha_1', tenant_slug: 'alpha' },
        });
        const resOrderOk = await sendSignedTenantWebhook('alpha', 'pay_order_alpha');
        assert.strictEqual(resOrderOk.status, 200);
        assert.strictEqual(resOrderOk.body.type, 'order');
        assert.ok(
          dbAuditLog.some((e) => e.op === 'select' && e.table === 'mken_orders' && e.filters.tenant_slug === 'alpha'),
          'order select must filter by tenant_slug'
        );
        assert.ok(
          dbAuditLog.some((e) => e.op === 'update' && e.table === 'mken_orders' && e.filters.tenant_slug === 'alpha'),
          'order update must filter by tenant_slug'
        );

        // Cross-tenant order ID under alpha's webhook must NOT match beta's order
        paymentMocks.set('pay_order_cross', {
          id: 'pay_order_cross',
          status: 'paid',
          amount: 20000,
          metadata: { type: 'order', order_id: 'ord_beta_1', tenant_slug: 'alpha' },
        });
        const resOrderCross = await sendSignedTenantWebhook('alpha', 'pay_order_cross');
        assert.strictEqual(resOrderCross.status, 400);
        assert.strictEqual(
          dbRows.mken_orders.find((r) => r.id === 'ord_beta_1').payment_status,
          'pending',
          'beta order must remain untouched'
        );
      }
    );
  } finally {
    global.fetch = origFetch;
  }
  console.log('   ✅ نجح توجيه مسار الـ Webhook وعزل المفاتيح والحماية ضد تداخل المنشآت وتقييد نوع الدفعة\n');

  // ── 6. /api/admin/payments RBAC (canAccessQueueStaffAdmin) ──
  console.log('6️⃣ التحقق من صلاحيات /api/admin/payments (رفض counter_agent و receptionist و sales)...');
  const queueStaffMod = loadTs('mkn-theme/src/lib/mken/queue-staff.ts', {}, new Map());
  let currentScope = null;
  const adminPaymentsRoute = loadTs(
    'mkn-theme/src/app/api/admin/payments/route.ts',
    {
      'next/server': nextServerStub,
      '@/lib/auth/scope': { resolveTenantScope: async () => currentScope },
      '@/lib/mken/saas-guard': { gatedTenantScope: async () => currentScope },
      '@/lib/mken/queue-staff': queueStaffMod,
      '@/lib/mken/moyasar-tenant': moyasarTenant,
    },
    new Map()
  );

  await withEnv({ TOKEN_ENCRYPTION_KEY: 'unit-test-master-secret-key-2026', TENANT_SECRETS_KEY: undefined }, async () => {
    const blockedSessions = [
      { role: 'client', clientSlug: 'alpha', queueRole: 'counter_agent' },
      { role: 'client', clientSlug: 'alpha', queueRole: 'receptionist' },
      { role: 'client', clientSlug: 'alpha', access: 'sales' },
    ];
    for (const session of blockedSessions) {
      currentScope = { slug: 'alpha', session };
      const getRes = await adminPaymentsRoute.GET(new Request('https://www.mken.live/api/admin/payments'));
      assert.strictEqual(getRes.status, 403, `GET must reject ${JSON.stringify(session)}`);
      const postRes = await adminPaymentsRoute.POST(
        new Request('https://www.mken.live/api/admin/payments', {
          method: 'POST',
          body: JSON.stringify({ action: 'save', secretKey: 'sk_test_1234567890' }),
        })
      );
      assert.strictEqual(postRes.status, 403, `POST must reject ${JSON.stringify(session)}`);
    }

    // Full tenant admin & super admin are allowed
    for (const session of [{ role: 'client', clientSlug: 'alpha' }, { role: 'super' }]) {
      currentScope = { slug: 'alpha', session };
      const getRes = await adminPaymentsRoute.GET(new Request('https://www.mken.live/api/admin/payments'));
      assert.strictEqual(getRes.status, 200, `GET must allow ${JSON.stringify(session)}`);
    }
  });
  console.log('   ✅ /api/admin/payments يرفض counter_agent و receptionist و sales بـ 403\n');

  // ── 7. Checkout publishable key resolution (tenant decrypted key vs platform fallback, never secret key) ──
  console.log('7️⃣ التحقق من استخدام المفتاح المنشور المفكوك تشفيره في صفحة الحجز وعدم تسريب المفتاح السري...');
  await withEnv(
    {
      TENANT_SECRETS_KEY: 'unit-test-master-secret-key-2026',
      MOYASAR_PUBLISHABLE_KEY: 'pk_test_platform_fallback_9999',
      MOYASAR_SECRET_KEY: 'sk_test_platform_fallback_key_1234',
    },
    async () => {
      const publicAptRoute = loadTs(
        'mkn-theme/src/app/api/public/appointments/[id]/route.ts',
        {
          'next/server': nextServerStub,
          '@/lib/mken/tenant': {
            fetchTenantRow: async (slug) => tenantRows.get(slug) || null,
            getServiceRoleDb: () => mockDb,
          },
          '@/lib/mken/moyasar-tenant': moyasarTenant,
          '@/lib/mken/saas-guard': { gatedPublicTenantFeature: async () => ({ ok: true }) },
        },
        new Map()
      );

      // Tenant alpha has encrypted publishableKeyEnc -> returns decrypted tenant pk, never secret
      const alphaAptRes = await publicAptRoute.GET(
        new Request('https://www.mken.live/api/public/appointments/apt_alpha_1'),
        { params: Promise.resolve({ id: 'apt_alpha_1' }) }
      );
      assert.strictEqual(alphaAptRes.status, 200);
      assert.strictEqual(alphaAptRes.body.payment.enabled, true);
      assert.strictEqual(alphaAptRes.body.payment.publishableKey, 'pk_test_alpha_public_123456');
      const alphaSerialized = JSON.stringify(alphaAptRes.body);
      assert.ok(!alphaSerialized.includes('sk_test_alpha'), 'checkout must never return tenant secret key');
      assert.ok(!alphaSerialized.includes('whsec_alpha'), 'checkout must never return tenant webhook secret');
      assert.ok(!alphaSerialized.includes('enc:v1:'), 'checkout must never return encrypted blobs');

      // Tenant beta has no Moyasar keys -> falls back to platform publishable key, never secret
      const betaAptRes = await publicAptRoute.GET(
        new Request('https://www.mken.live/api/public/appointments/apt_beta_1'),
        { params: Promise.resolve({ id: 'apt_beta_1' }) }
      );
      assert.strictEqual(betaAptRes.status, 200);
      assert.strictEqual(betaAptRes.body.payment.enabled, true);
      assert.strictEqual(betaAptRes.body.payment.publishableKey, 'pk_test_platform_fallback_9999');
      const betaSerialized = JSON.stringify(betaAptRes.body);
      assert.ok(!betaSerialized.includes('sk_test_platform'), 'checkout must never return platform secret key');
    }
  );

  const bookPageSrc = [
    path.join(ROOT, 'mkn-theme/src/app/book/page.tsx'),
    path.join(ROOT, 'mkn-theme/src/app/book/BookAppointmentClient.tsx'),
  ]
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.readFileSync(p, 'utf8'))
    .join('\n');
  assert.ok(bookPageSrc.includes('/api/public/appointments/'), 'book page must load checkout config from public appointments API');
  assert.ok(bookPageSrc.includes('publishable_api_key: data.payment.publishableKey'), 'book page must pass resolved publishableKey to Moyasar.init');
  console.log('   ✅ الدفع يستخدم مفتاح المنشأة المنشور المفكوك تشفيره ويرجع للمنصة فقط عند عدم وجوده\n');

  // ── 8. Verify legacy auth.js strips config_data.moyasar & payments UI requires both secrets ──
  console.log('8️⃣ التأكد من تجريد config_data.moyasar في auth.js وتنبيه الواجهة على إلزامية المفتاحين...');
  const authJs = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/server/platform/_lib/handlers/auth.js'),
    'utf8'
  );
  assert.ok(authJs.includes('delete clean.moyasar;'), 'auth.js must strip clean.moyasar');

  const { resolveUiSource } = require('./_i18n-source.cjs');
  const paymentsUiSrc = resolveUiSource(
    fs.readFileSync(
      path.join(ROOT, 'mkn-theme/src/app/admin/payments/page.tsx'),
      'utf8'
    )
  );
  assert.ok(
    paymentsUiSrc.includes('المفتاح السري (Secret Key)') &&
      paymentsUiSrc.includes('سر الـ Webhook (Webhook Secret)') &&
      paymentsUiSrc.includes('معاً'),
    'payments UI must tell the owner both secret key and webhook secret are required'
  );
  console.log('   ✅ auth.js يحجب مفاتيح ميسر وواجهة /admin/payments تنبّه على إلزامية المفتاحين\n');

  // ── 9. Next.js rewrite order: /api/moyasar-webhook/<slug> must reach Next dynamic route ──
  console.log('9️⃣ التحقق من ترتيب Rewrites في next.config لضمان وصول /api/moyasar-webhook/<slug> لمسار Next...');
  const publicRoutes = require(path.join(ROOT, 'mkn-theme/src/server/platform/public-routes.cjs'));
  assert.strictEqual(
    publicRoutes.matchesExistingApi('/api/moyasar-webhook'),
    true,
    '/api/moyasar-webhook must match existing Next route'
  );
  assert.strictEqual(
    publicRoutes.matchesExistingApi('/api/moyasar-webhook/alpha'),
    true,
    '/api/moyasar-webhook/<slug> must match existing Next [tenant] dynamic route'
  );
  assert.ok(
    fs.existsSync(path.join(ROOT, 'mkn-theme/src/app/api/moyasar-webhook/[tenant]/route.ts')),
    'dynamic [tenant] webhook route file must exist'
  );

  const phases = publicRoutes.buildApiRewritePhases();
  assert.ok(
    !phases.afterFiles.some((r) => r.source === '/api/moyasar-webhook' || r.source === '/api/moyasar-webhook/:path*'),
    'afterFiles must NOT contain /api/moyasar-webhook or /api/moyasar-webhook/:path* rewrite'
  );
  assert.ok(
    !phases.afterFiles.some((r) => r.source.endsWith('/:path*')),
    'prefix catch-all rewrites must not be in afterFiles (they would shadow Next dynamic routes)'
  );
  assert.ok(
    phases.fallback.some((r) => r.source === '/api/moyasar-webhook/:path*' || r.source === '/api/v1/zatca/:path*'),
    'legacy prefix rewrites must live in fallback phase (evaluated after Next dynamic routes)'
  );

  const nextConfigSrc = fs
    .readFileSync(path.join(ROOT, 'mkn-theme/next.config.ts'), 'utf8')
    .replace(/\bimport\.meta\.url\b/g, 'require("node:url").pathToFileURL(__filename).href')
    .replace(/\bconst require\s*=/g, 'const _configRequire =')
    .replace(/\brequire\("\.\/src\/server\/platform\/public-routes\.cjs"\)/g, '_configRequire("./src/server/platform/public-routes.cjs")');
  const nextConfigTranspiled = ts.transpileModule(nextConfigSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: path.join(ROOT, 'mkn-theme/next.config.ts'),
  }).outputText;
  const nextConfigModObj = { exports: {} };
  const nextConfigFullPath = path.join(ROOT, 'mkn-theme/next.config.ts');
  new Function('require', 'module', 'exports', '__filename', '__dirname', nextConfigTranspiled)(
    require,
    nextConfigModObj,
    nextConfigModObj.exports,
    nextConfigFullPath,
    path.dirname(nextConfigFullPath)
  );
  const nextConfigObj = nextConfigModObj.exports.default || nextConfigModObj.exports;
  const resolvedRewrites = await nextConfigObj.rewrites();
  assert.ok(
    resolvedRewrites && !Array.isArray(resolvedRewrites) && Array.isArray(resolvedRewrites.afterFiles) && Array.isArray(resolvedRewrites.fallback),
    'next.config.ts rewrites() must return phased object { beforeFiles, afterFiles, fallback }'
  );
  const preDynamicRewrites = (resolvedRewrites.beforeFiles || []).concat(resolvedRewrites.afterFiles || []);
  const shadowsTenantWebhook = preDynamicRewrites.some(
    (rule) =>
      rule.source === '/api/moyasar-webhook' ||
      rule.source === '/api/moyasar-webhook/:path*' ||
      rule.source.startsWith('/api/moyasar-webhook/')
  );
  assert.strictEqual(
    shadowsTenantWebhook,
    false,
    'beforeFiles/afterFiles must NOT shadow /api/moyasar-webhook/<slug>'
  );
  assert.ok(
    resolvedRewrites.afterFiles.some((r) => r.source === '/api/v1/trust/challenge'),
    'exact legacy API rewrites must still be served in afterFiles'
  );
  console.log('   ✅ /api/moyasar-webhook/<slug> يصل لمسار Next الديناميكي دون حجب من rewrites\n');

  // ── 10. Requirement 2: no fallback to legacy payment.publishableKey or platform when tenant has moyasar secrets ──
  console.log('🔟 منع الرجوع للمفتاح المنشور القديم أو مفتاح المنصة عند وجود مفاتيح ميسر للمنشأة بدون publishableKeyEnc...');
  await withEnv(
    {
      TOKEN_ENCRYPTION_KEY: 'unit-test-master-secret-key-2026',
      TENANT_SECRETS_KEY: undefined,
      MOYASAR_PUBLISHABLE_KEY: 'pk_test_platform_fallback_9999',
      MOYASAR_SECRET_KEY: 'sk_test_platform_fallback_key_1234',
      MOYASAR_WEBHOOK_SECRET: 'whsec_platform_fallback_secret',
    },
    async () => {
      const secretOnlyConfig = {
        payment: { enabled: true, publishableKey: 'pk_test_legacy_old_account_1234', currency: 'SAR' },
        moyasar: {
          secretKeyEnc: tenantSecrets.encryptTenantSecret('sk_test_gamma_secret_123456'),
          webhookSecretEnc: tenantSecrets.encryptTenantSecret('whsec_gamma_only_secret'),
          mode: 'test',
        },
      };
      const resolvedPk = moyasarTenant.resolveTenantCheckoutPublishableKey(secretOnlyConfig);
      assert.strictEqual(resolvedPk.source, 'tenant');
      assert.strictEqual(
        resolvedPk.publishableKey,
        '',
        'must return empty publishableKey instead of legacy payment.publishableKey or platform key'
      );

      // Same when only webhookSecretEnc is present
      const whOnlyConfig = {
        payment: { enabled: true, publishableKey: 'pk_test_legacy_old_account_1234' },
        moyasar: {
          webhookSecretEnc: tenantSecrets.encryptTenantSecret('whsec_gamma_only_secret'),
        },
      };
      const resolvedWhOnlyPk = moyasarTenant.resolveTenantCheckoutPublishableKey(whOnlyConfig);
      assert.strictEqual(resolvedWhOnlyPk.source, 'tenant');
      assert.strictEqual(resolvedWhOnlyPk.publishableKey, '');

      // Verify /api/public/payment-config disables checkout for gamma, uses alpha's key, and falls back for beta
      tenantRows.set('gamma', { tenant_slug: 'gamma', config_data: secretOnlyConfig });
      const paymentConfigRoute = loadTs(
        'mkn-theme/src/app/api/public/payment-config/route.ts',
        {
          'next/server': nextServerStub,
          '@/lib/mken/tenant': {
            canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
            fetchTenantRow: async (slug) => tenantRows.get(slug) || null,
          },
          '@/lib/mken/moyasar-tenant': moyasarTenant,
          '@/lib/mken/saas-guard': { gatedPublicTenantFeature: async () => ({ ok: true }) },
        },
        new Map()
      );

      const gammaPayRes = await paymentConfigRoute.GET(
        new Request('https://www.mken.live/api/public/payment-config?tenant=gamma')
      );
      assert.strictEqual(gammaPayRes.status, 200);
      assert.strictEqual(gammaPayRes.body.payment.enabled, false, 'checkout must be disabled when publishableKeyEnc is missing');
      assert.strictEqual(gammaPayRes.body.payment.publishableKey, '');
      assert.strictEqual(gammaPayRes.body.payment.hasTenantMoyasar, true);
      assert.strictEqual(gammaPayRes.body.payment.source, 'tenant');

      const alphaPayRes = await paymentConfigRoute.GET(
        new Request('https://www.mken.live/api/public/payment-config?tenant=alpha')
      );
      assert.strictEqual(alphaPayRes.status, 200);
      assert.strictEqual(alphaPayRes.body.payment.enabled, true);
      assert.strictEqual(alphaPayRes.body.payment.publishableKey, 'pk_test_alpha_public_123456');
      assert.strictEqual(alphaPayRes.body.payment.hasTenantMoyasar, true);

      const betaPayRes = await paymentConfigRoute.GET(
        new Request('https://www.mken.live/api/public/payment-config?tenant=beta')
      );
      assert.strictEqual(betaPayRes.status, 200);
      assert.strictEqual(betaPayRes.body.payment.enabled, true);
      assert.strictEqual(betaPayRes.body.payment.publishableKey, 'pk_test_platform_fallback_9999');
      assert.strictEqual(betaPayRes.body.payment.hasTenantMoyasar, false);
      assert.strictEqual(betaPayRes.body.payment.source, 'platform');

      // Verify order.js fetches /api/public/payment-config and handles fallback safely
      const orderJsSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/public/js/order.js'), 'utf8');
      assert.ok(
        orderJsSrc.includes('/api/public/payment-config?tenant='),
        'order.js must load tenant publishable key from /api/public/payment-config'
      );
      assert.ok(
        orderJsSrc.includes('publishable_api_key: publishableKey'),
        'order.js must pass resolved tenant publishableKey to Moyasar.init'
      );
      const helperMatch = orderJsSrc.match(/function selectOrderCheckoutPublishableKey\([\s\S]*?\n  \}/);
      assert.ok(helperMatch, 'order.js must define selectOrderCheckoutPublishableKey helper');
      const selectOrderKey = new Function(helperMatch[0] + '\nreturn selectOrderCheckoutPublishableKey;')();
      // 1) Fetch failed (null) & no own Moyasar keys -> falls back to legacy payConfig.publishableKey
      assert.strictEqual(
        selectOrderKey(null, { enabled: true, publishableKey: 'pk_test_legacy_fallback_1' }, {}),
        'pk_test_legacy_fallback_1'
      );
      // 2) Endpoint returned no key & tenant has NO own Moyasar keys -> falls back to legacy payConfig.publishableKey
      assert.strictEqual(
        selectOrderKey(
          { enabled: false, publishableKey: '', source: 'platform', hasTenantMoyasar: false },
          { enabled: true, publishableKey: 'pk_test_legacy_fallback_2' },
          {}
        ),
        'pk_test_legacy_fallback_2'
      );
      // 3) Endpoint returned no key & tenant HAS own Moyasar keys -> MUST return empty (disabled, no account mixing)
      assert.strictEqual(
        selectOrderKey(
          { enabled: false, publishableKey: '', source: 'tenant', hasTenantMoyasar: true },
          { enabled: true, publishableKey: 'pk_test_legacy_wrong_account' },
          {}
        ),
        ''
      );
      // 4) Endpoint returned resolved tenant key -> uses resolved key over legacy
      assert.strictEqual(
        selectOrderKey(
          { enabled: true, publishableKey: 'pk_test_alpha_public_123456', source: 'tenant', hasTenantMoyasar: true },
          { enabled: true, publishableKey: 'pk_test_legacy_old' },
          {}
        ),
        'pk_test_alpha_public_123456'
      );
      // 5) Fetch failed & no legacy key -> returns empty (shows disabled message)
      assert.strictEqual(selectOrderKey(null, { enabled: true }, {}), '');
    }
  );
  console.log('   ✅ لا يتم خلط الحسابات عند غياب publishableKeyEnc وصفحة الطلبات تستخدم مفتاح المنشأة\n');

  // ── 11. Requirement 3: fail closed on incomplete tenant credentials & reject saving only one key ──
  console.log('1️⃣1️⃣ الفشل المغلق عند نقص أحد مفتاحي المنشأة ورفض حفظ مفتاح واحد فقط...');
  await withEnv(
    {
      TOKEN_ENCRYPTION_KEY: 'unit-test-master-secret-key-2026',
      TENANT_SECRETS_KEY: undefined,
      MOYASAR_SECRET_KEY: 'sk_test_platform_fallback_key_1234',
      MOYASAR_WEBHOOK_SECRET: 'whsec_platform_fallback_secret',
    },
    async () => {
      tenantRows.set('delta', { tenant_slug: 'delta', config_data: {} });

      // Reject saving only secretKey
      const saveOnlySecret = await moyasarTenant.saveTenantMoyasarKeys('delta', {
        secretKey: 'sk_test_delta_only_secret_123',
      });
      assert.ok(saveOnlySecret.error, 'saving only secretKey must be rejected');
      assert.strictEqual(saveOnlySecret.status, 400);
      assert.strictEqual(tenantRows.get('delta').config_data.moyasar, undefined, 'must not persist partial keys');

      // Reject saving only webhookSecret
      const saveOnlyWebhook = await moyasarTenant.saveTenantMoyasarKeys('delta', {
        webhookSecret: 'whsec_delta_only_webhook',
      });
      assert.ok(saveOnlyWebhook.error, 'saving only webhookSecret must be rejected');
      assert.strictEqual(saveOnlyWebhook.status, 400);
      assert.strictEqual(tenantRows.get('delta').config_data.moyasar, undefined, 'must not persist partial keys');

      // Reject saving only publishableKey when secretKeyEnc/webhookSecretEnc are missing
      const saveOnlyPublishable = await moyasarTenant.saveTenantMoyasarKeys('delta', {
        publishableKey: 'pk_test_delta_only_public_123',
      });
      assert.ok(saveOnlyPublishable.error, 'saving only publishableKey without secret/webhook must be rejected');
      assert.strictEqual(saveOnlyPublishable.status, 400);
      assert.strictEqual(tenantRows.get('delta').config_data.moyasar, undefined, 'must not persist publishable-only key');

      // Updating only publishableKey on an already-configured tenant (alpha has both secrets) must succeed
      const updateAlphaPk = await moyasarTenant.saveTenantMoyasarKeys('alpha', {
        publishableKey: 'pk_test_alpha_rotated_pub_99',
      });
      assert.ok(updateAlphaPk.config && !updateAlphaPk.error, 'updating publishableKey when both secrets exist must succeed');

      // Rotating only webhookSecret on an already-configured tenant (alpha has both) must succeed
      const rotateAlphaWh = await moyasarTenant.saveTenantMoyasarKeys('alpha', {
        webhookSecret: 'whsec_alpha_rotated_secret',
      });
      assert.ok(rotateAlphaWh.config && !rotateAlphaWh.error, 'rotating webhookSecret when both exist must succeed');

      // Fail closed if DB row has webhookSecretEnc without secretKeyEnc
      tenantRows.set('partial_wh', {
        tenant_slug: 'partial_wh',
        config_data: {
          moyasar: {
            webhookSecretEnc: tenantSecrets.encryptTenantSecret('whsec_partial_only'),
          },
        },
      });
      const partialWhCreds = await moyasarTenant.resolveMoyasarCredentialsForTenant('partial_wh');
      assert.ok(partialWhCreds.error, 'missing secretKeyEnc must fail closed');
      assert.strictEqual(partialWhCreds.credentials, undefined);
      assert.strictEqual(partialWhCreds.status, 500);

      // Fail closed if DB row has secretKeyEnc without webhookSecretEnc
      tenantRows.set('partial_sk', {
        tenant_slug: 'partial_sk',
        config_data: {
          moyasar: {
            secretKeyEnc: tenantSecrets.encryptTenantSecret('sk_test_partial_only_12345'),
          },
        },
      });
      const partialSkCreds = await moyasarTenant.resolveMoyasarCredentialsForTenant('partial_sk');
      assert.ok(partialSkCreds.error, 'missing webhookSecretEnc must fail closed');
      assert.strictEqual(partialSkCreds.credentials, undefined);
      assert.strictEqual(partialSkCreds.status, 500);

      // Ensure fetchMoyasarPayment & completeMoyasarWebhookVerification never fall back to platform key on empty override
      let calledFetchWithPlatformKey = false;
      const savedFetch = global.fetch;
      global.fetch = async () => {
        calledFetchWithPlatformKey = true;
        return { ok: true, status: 200, json: async () => ({}) };
      };
      try {
        const emptyOverridePay = await moyasarBilling.fetchMoyasarPayment('pay_1', '');
        assert.ok(emptyOverridePay.error, 'empty secretKeyOverride must fail instead of falling back to platform key');
        const emptyOverrideVerify = await moyasarBilling.completeMoyasarWebhookVerification('wh_1234', 'code_1', '');
        assert.strictEqual(emptyOverrideVerify.body.status, 'pending_manual_verification');
        assert.strictEqual(calledFetchWithPlatformKey, false, 'must NOT call Moyasar API with platform MOYASAR_SECRET_KEY');
      } finally {
        global.fetch = savedFetch;
      }
    }
  );
  console.log('   ✅ تم تفعيل الفشل المغلق عند نقص أحد المفتاحين ورفض حفظ مفتاح واحد فقط\n');

  console.log('====================================================');
  console.log('🎉 جميع اختبارات مفاتيح ميسر لكل منشأة والتوقيع نجحت بنجاح!');
  console.log('====================================================');
}

runTests().catch((err) => {
  console.error('❌ فشل الاختبار:', err);
  process.exit(1);
});
