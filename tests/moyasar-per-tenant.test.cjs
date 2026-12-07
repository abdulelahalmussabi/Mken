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
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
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
  const origFetch = global.fetch;
  global.fetch = async (url, init) => {
    lastFetchedPaymentAuth = (init && init.headers && init.headers.Authorization) || '';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'pay_e2e_1',
        status: 'initiated',
        amount: 10000,
        metadata: { tenant_slug: url.includes('pay_wrong_tenant') ? 'other_tenant' : 'alpha' },
      }),
    };
  };

  try {
    const webhookHandler = loadTs(
      'mkn-theme/src/lib/mken/moyasar-webhook-handler.ts',
      {
        'next/server': nextServerStub,
        '@/lib/mken/tenant': {
          canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
          getServiceRoleDb: () => ({}),
          getTenantDb: () => ({}),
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

        // 5a. Tenant alpha with valid tenant HMAC -> 200 & uses alpha's secretKey for Moyasar API
        const alphaBody = { id: 'evt_1', type: 'payment_paid', data: { id: 'pay_e2e_1' } };
        const alphaHmac = moyasarBilling.computeMoyasarWebhookSignature(
          JSON.stringify(alphaBody),
          'whsec_alpha_only_secret'
        );
        const resAlphaOk = await webhookHandler.handleMoyasarWebhookRequest(
          makeReq('https://www.mken.live/api/moyasar-webhook/alpha', alphaBody, {
            'x-moyasar-signature': alphaHmac,
          }),
          'alpha'
        );
        assert.strictEqual(resAlphaOk.status, 200);
        assert.strictEqual(
          lastFetchedPaymentAuth,
          'Basic ' + Buffer.from('sk_test_alpha_secret_123456:').toString('base64')
        );

        // 5b. Tenant alpha with platform secret -> MUST be rejected (403)
        const platformHmac = moyasarBilling.computeMoyasarWebhookSignature(
          JSON.stringify(alphaBody),
          'whsec_platform_fallback_secret'
        );
        const resAlphaDowngrade = await webhookHandler.handleMoyasarWebhookRequest(
          makeReq('https://www.mken.live/api/moyasar-webhook/alpha', alphaBody, {
            'x-moyasar-signature': platformHmac,
          }),
          'alpha'
        );
        assert.strictEqual(resAlphaDowngrade.status, 403);

        // 5c. Tenant beta (no own keys) with platform secret -> 200 & uses platform secretKey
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
        // Payment metadata says tenant_slug: alpha while URL says beta -> cross-tenant guard returns 403!
        assert.strictEqual(resBetaFallback.status, 403);
        assert.strictEqual(
          lastFetchedPaymentAuth,
          'Basic ' + Buffer.from('sk_test_platform_fallback_key_1234:').toString('base64')
        );
      }
    );
  } finally {
    global.fetch = origFetch;
  }
  console.log('   ✅ نجح توجيه مسار الـ Webhook وعزل المفاتيح والحماية ضد تداخل المنشآت\n');

  // ── 6. Verify legacy auth.js strips config_data.moyasar ──
  console.log('6️⃣ التأكد من تجريد config_data.moyasar في auth.js...');
  const authJs = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/server/platform/_lib/handlers/auth.js'),
    'utf8'
  );
  assert.ok(authJs.includes('delete clean.moyasar;'), 'auth.js must strip clean.moyasar');
  console.log('   ✅ auth.js يحجب مفاتيح ميسر عن المتصفح\n');

  console.log('====================================================');
  console.log('🎉 جميع اختبارات مفاتيح ميسر لكل منشأة والتوقيع نجحت بنجاح!');
  console.log('====================================================');
}

runTests().catch((err) => {
  console.error('❌ فشل الاختبار:', err);
  process.exit(1);
});
