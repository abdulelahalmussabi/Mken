'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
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

function loadTsModule(relPath, mocks = {}, cache = new Map()) {
  if (cache.has(relPath)) return cache.get(relPath);
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(relPath, mod.exports);

  const localRequire = (id) => {
    if (mocks && Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTsModule(found, mocks, cache);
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
        return loadTsModule(path.relative(ROOT, found), mocks, cache);
      }
      if (found) return require(found);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(relPath, mod.exports);
  return mod.exports;
}

class MockNextResponse {
  constructor(body, init = {}) {
    this.status = init.status || 200;
    this.body = body;
  }
  static json(data, init = {}) {
    return new MockNextResponse(data, init);
  }
}

function makeInMemoryBillingDb() {
  const state = {
    tenants: new Map([
      [
        'demo',
        {
          tenant_slug: 'demo',
          business_name: 'حساب ديمو',
          phone: '966500000001',
          subscription_status: 'active',
          subscription_end: '2026-12-01T00:00:00.000Z',
          config_data: {},
        },
      ],
    ]),
    invoices: [],
    paymentMethods: new Map(),
  };

  function makeDb() {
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
              order() {
                return chain;
              },
              limit(n) {
                if (table === 'mken_saas_invoices') {
                  const list = state.invoices
                    .filter((i) => !filters.tenant_slug || i.tenant_slug === filters.tenant_slug)
                    .slice(0, n);
                  return Promise.resolve({ data: list, error: null });
                }
                return Promise.resolve({ data: [], error: null });
              },
              maybeSingle() {
                if (table === 'mken_saas_clients') {
                  return Promise.resolve({ data: state.tenants.get(filters.tenant_slug) || null, error: null });
                }
                if (table === 'mken_saas_invoices') {
                  const found = state.invoices.find((i) => i.payment_id === filters.payment_id) || null;
                  return Promise.resolve({ data: found, error: null });
                }
                if (table === 'mken_saas_payment_methods') {
                  return Promise.resolve({ data: state.paymentMethods.get(filters.tenant_slug) || null, error: null });
                }
                return Promise.resolve({ data: null, error: null });
              },
            };
            return chain;
          },
          insert(row) {
            if (table === 'mken_saas_invoices') {
              if (row.payment_id && state.invoices.some((i) => i.payment_id === row.payment_id)) {
                return Promise.resolve({ error: { code: '23505', message: 'duplicate payment_id' } });
              }
              state.invoices.unshift({ ...row, created_at: new Date().toISOString() });
            }
            return Promise.resolve({ error: null });
          },
          upsert(row) {
            if (table === 'mken_saas_payment_methods') {
              state.paymentMethods.set(row.tenant_slug, { ...row });
            }
            return Promise.resolve({ error: null });
          },
          update(fields) {
            return {
              eq(col, val) {
                if (table === 'mken_saas_clients' && col === 'tenant_slug') {
                  const cur = state.tenants.get(val);
                  if (cur) state.tenants.set(val, { ...cur, ...fields });
                }
                if (table === 'mken_saas_payment_methods' && col === 'tenant_slug') {
                  const cur = state.paymentMethods.get(val);
                  if (cur) state.paymentMethods.set(val, { ...cur, ...fields });
                }
                return Promise.resolve({ error: null });
              },
            };
          },
          delete() {
            return {
              eq(col, val) {
                if (table === 'mken_saas_payment_methods' && col === 'tenant_slug') {
                  state.paymentMethods.delete(val);
                }
                return Promise.resolve({ error: null });
              },
            };
          },
        };
      },
    };
  }

  return { state, db: makeDb() };
}

function mockLegacyRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function run() {
  // 1. SQL migration defines RLS + revokes anon/authenticated on mken_saas_payment_methods.
  const migrationSql = fs.readFileSync(
    path.join(ROOT, 'db/migrations/2026-11-29-moyasar-recurring-billing.sql'),
    'utf8'
  );
  assert.ok(migrationSql.includes('CREATE TABLE IF NOT EXISTS public.mken_saas_payment_methods'));
  assert.ok(migrationSql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migrationSql.includes('REVOKE ALL ON TABLE public.mken_saas_payment_methods FROM PUBLIC, anon, authenticated'));

  // 2. Client checkout page wires save_card: true and billing page exists.
  const billingPageSrc = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/app/admin/billing/page.tsx'),
    'utf8'
  );
  assert.ok(billingPageSrc.includes('save_card: true'));
  assert.ok(billingPageSrc.includes('renew_with_token'));
  assert.ok(billingPageSrc.includes('moyasarHostRef'));
  assert.ok(!billingPageSrc.includes('setTimeout('), 'billing page must not mount Moyasar via setTimeout race');
  assert.ok(billingPageSrc.includes('رقم العملية'), 'billing receipt must use رقم العملية label');
  assert.ok(!billingPageSrc.includes('رقم دفعة ميسر'), 'billing receipt must not display رقم دفعة ميسر');
  assert.ok(billingPageSrc.includes('https://wa.me/'), 'billing receipt must offer social WhatsApp share');
  assert.ok(billingPageSrc.includes('mailto:'), 'billing receipt must offer email share');
  assert.ok(billingPageSrc.includes('navigator.share'), 'billing receipt must offer Web Share API');

  const { state, db } = makeInMemoryBillingDb();
  const prevSecret = process.env.MOYASAR_SECRET_KEY;
  const prevPub = process.env.MOYASAR_PUBLISHABLE_KEY;
  const prevWh = process.env.MOYASAR_WEBHOOK_SECRET;
  const origFetch = global.fetch;

  try {
    process.env.MOYASAR_SECRET_KEY = 'sk_test_mock_secret';
    process.env.MOYASAR_PUBLISHABLE_KEY = 'pk_test_mock_pub';
    process.env.MOYASAR_WEBHOOK_SECRET = 'whsec_' + crypto.randomBytes(8).toString('hex');

    const whatsappCalls = [];
    const moyasarPayments = new Map();
    const webhookVerifyCalls = [];
    let chargeCallBody = null;
    let nextChargeStatus = 'paid';

    global.fetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr.startsWith('https://api.moyasar.com/v1/webhooks/') && urlStr.endsWith('/verify') && init.method === 'POST') {
        webhookVerifyCalls.push({ url: urlStr, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ verified: true }),
        };
      }
      if (urlStr.startsWith('https://api.moyasar.com/v1/payments/') && (!init.method || init.method === 'GET')) {
        const id = decodeURIComponent(urlStr.split('/').pop());
        const pay = moyasarPayments.get(id);
        return {
          ok: Boolean(pay),
          status: pay ? 200 : 404,
          json: async () => pay || {},
        };
      }
      if (urlStr === 'https://api.moyasar.com/v1/payments' && init.method === 'POST') {
        chargeCallBody = JSON.parse(init.body);
        const created = {
          id: 'pay_token_' + (nextChargeStatus === 'paid' ? 'ok' : 'fail') + '_' + (moyasarPayments.size + 1),
          status: nextChargeStatus,
          amount: chargeCallBody.amount,
          currency: 'SAR',
          source: { type: 'token', company: 'visa', number: '4000 •••• •••• 0002' },
          metadata: chargeCallBody.metadata,
        };
        moyasarPayments.set(created.id, created);
        return {
          ok: true,
          status: 201,
          json: async () => created,
        };
      }
      throw new Error('Unexpected fetch: ' + urlStr);
    };

    const subscriptionStateMod = loadTsModule('mkn-theme/src/lib/mken/subscription-state.ts', {});

    const publicPricesMod = loadTsModule('mkn-theme/src/lib/mken/public-prices.ts', {});

    const billingMod = loadTsModule('mkn-theme/src/lib/mken/moyasar-billing.ts', {
      '@/lib/auth/session': { safeEqual },
      '@/lib/mken/tenant': { TENANT_TABLE: 'mken_saas_clients' },
      '@/lib/mken/subscription-state': subscriptionStateMod,
      '@/lib/mken/public-prices': publicPricesMod,
      '@/lib/mken/whatsapp': {
        sendOutboundWhatsapp: async (...args) => { whatsappCalls.push(args); },
      },
    });

    const tenantSecretsMod = loadTsModule('mkn-theme/src/lib/mken/tenant-secrets.ts', {});
    const moyasarTenantMod = loadTsModule('mkn-theme/src/lib/mken/moyasar-tenant.ts', {
      '@/lib/mken/tenant': {
        canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
        fetchTenantRow: async (slug) => state.tenants.get(slug) || null,
        writeTenantConfig: async () => ({ row: null }),
      },
      '@/lib/mken/tenant-secrets': tenantSecretsMod,
    });

    const webhookHandlerMod = loadTsModule('mkn-theme/src/lib/mken/moyasar-webhook-handler.ts', {
      'next/server': { NextResponse: MockNextResponse },
      '@/lib/mken/tenant': {
        canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
        getServiceRoleDb: () => db,
        getTenantDb: () => db,
        TENANT_TABLE: 'mken_saas_clients',
      },
      '@/lib/mken/licenses': { issuePaidLiteLicense: async () => ({ status: 200, body: {} }) },
      '@/lib/mken/whatsapp': { sendOutboundWhatsapp: async () => {} },
      '@/lib/mken/moyasar-billing': billingMod,
      '@/lib/mken/moyasar-tenant': moyasarTenantMod,
    });

    const webhookRoute = loadTsModule('mkn-theme/src/app/api/moyasar-webhook/route.ts', {
      '@/lib/mken/moyasar-webhook-handler': webhookHandlerMod,
    });

    // 3. Webhook fails closed when MOYASAR_WEBHOOK_SECRET missing or secret_token mismatches.
    const savedWh = process.env.MOYASAR_WEBHOOK_SECRET;
    delete process.env.MOYASAR_WEBHOOK_SECRET;
    const unconfiguredRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({ id: 'evt_1', data: { id: 'pay_3ds_1' } }),
      })
    );
    assert.strictEqual(unconfiguredRes.status, 500);

    process.env.MOYASAR_WEBHOOK_SECRET = savedWh;
    const badSecretRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({ id: 'evt_1', secret_token: 'wrong', data: { id: 'pay_3ds_1' } }),
      })
    );
    assert.strictEqual(badSecretRes.status, 403);

    // 3b. webhook_verification requires secret_token and auto-verifies via POST /v1/webhooks/:id/verify.
    const badVerifyRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({
          id: 'evt_ver_bad',
          type: 'webhook_verification',
          secret_token: 'wrong',
          data: { webhook_id: 'wh_abc_123', verification_code: '482913' },
        }),
      })
    );
    assert.strictEqual(badVerifyRes.status, 403);

    const okVerifyRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({
          id: 'evt_ver_ok',
          type: 'webhook_verification',
          secret_token: savedWh,
          data: { webhook_id: 'wh_abc_123', verification_code: '482913' },
        }),
      })
    );
    assert.strictEqual(okVerifyRes.status, 200);
    assert.strictEqual(okVerifyRes.body.status, 'verified');
    assert.strictEqual(webhookVerifyCalls.length, 1);
    assert.strictEqual(webhookVerifyCalls[0].url, 'https://api.moyasar.com/v1/webhooks/wh_abc_123/verify');
    assert.strictEqual(webhookVerifyCalls[0].body.code, '482913');

    // 4. First 3DS + save_card webhook unwraps data.id, extends subscription, records invoice, saves token.
    moyasarPayments.set('pay_3ds_1', {
      id: 'pay_3ds_1',
      status: 'paid',
      amount: 89800,
      currency: 'SAR',
      source: {
        type: 'creditcard',
        company: 'visa',
        number: '4000-00XX-XXXX-0002',
        token: 'tok_3ds_saved_0002',
      },
      metadata: { type: 'saas_billing', tenant_slug: 'demo', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
    });

    const paidWebhookRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({
          id: 'evt_uuid_999',
          type: 'payment_paid',
          secret_token: savedWh,
          data: { id: 'pay_3ds_1' },
        }),
      })
    );
    assert.strictEqual(paidWebhookRes.status, 200);
    assert.strictEqual(paidWebhookRes.body.cardSaved, true);
    assert.strictEqual(state.invoices.length, 1);
    assert.strictEqual(state.paymentMethods.get('demo').card_token, 'tok_3ds_saved_0002');
    assert.strictEqual(state.paymentMethods.get('demo').card_last4, '0002');
    const afterFirstEnd = state.tenants.get('demo').subscription_end;

    // 5. Duplicate webhook for same payment_id is idempotent (no second extension or invoice).
    const dupRes = await webhookRoute.POST(
      new Request('https://www.mken.live/api/moyasar-webhook', {
        method: 'POST',
        body: JSON.stringify({
          id: 'evt_uuid_dup',
          type: 'payment_paid',
          secret_token: savedWh,
          data: { id: 'pay_3ds_1' },
        }),
      })
    );
    assert.strictEqual(dupRes.status, 200);
    assert.strictEqual(dupRes.body.message, 'Already processed');
    assert.strictEqual(state.invoices.length, 1);
    assert.strictEqual(state.tenants.get('demo').subscription_end, afterFirstEnd);

    // 6. Browser snapshot NEVER leaks raw card_token and reports non-VAT issuer by default.
    const snap = await billingMod.getPublicBillingSnapshot(db, db, 'demo');
    assert.strictEqual(snap.savedCard.hasCard, true);
    assert.strictEqual(snap.savedCard.last4, '0002');
    assert.strictEqual(snap.issuer.vatRegistered, false);
    assert.strictEqual(snap.issuer.vatNumber, null);
    assert.ok(snap.issuer.entityName.includes('مكّن'));
    assert.ok(!JSON.stringify(snap).includes('tok_3ds_saved_0002'), 'card_token must never leak to browser');

    // 7. Token renewal executes server-side charge using stored token and extends subscription again.
    nextChargeStatus = 'paid';
    const renewOk = await billingMod.chargeSavedCardTokenForTenant(db, db, 'demo', 12, 'https://www.mken.live');
    assert.strictEqual(renewOk.ok, true);
    assert.strictEqual(chargeCallBody.source.type, 'token');
    assert.strictEqual(chargeCallBody.source.token, 'tok_3ds_saved_0002');
    assert.strictEqual(state.invoices.length, 2);
    assert.notStrictEqual(state.tenants.get('demo').subscription_end, afterFirstEnd);

    // 8. Failed renewal records error and does NOT extend subscription or add paid invoice.
    const beforeFailEnd = state.tenants.get('demo').subscription_end;
    nextChargeStatus = 'failed';
    const renewFail = await billingMod.chargeSavedCardTokenForTenant(db, db, 'demo', 12, 'https://www.mken.live');
    assert.strictEqual(renewFail.ok, false);
    assert.strictEqual(renewFail.statusCode, 402);
    assert.strictEqual(state.invoices.length, 2);
    assert.strictEqual(state.tenants.get('demo').subscription_end, beforeFailEnd);

    // 9. Legacy JS handler also enforces secret_token.
    const legacyWebhook = require('../mkn-theme/src/server/platform/_lib/handlers/moyasar-webhook.js');
    const legacyBadRes = mockLegacyRes();
    await legacyWebhook(
      { method: 'POST', headers: {}, body: { id: 'evt_1', secret_token: 'invalid', data: { id: 'pay_3ds_1' } } },
      legacyBadRes
    );
    assert.strictEqual(legacyBadRes.statusCode, 403);

    // 10. Recurring custom-domain add-on renewal calculation (550 SAR/year vs 0 SAR on Ultimate annual, no double-charging).
    const proAnnualDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'pro',
      cycle: 'annual',
      tenantHasCustomDomain: true,
    });
    assert.strictEqual(proAnnualDomainQuote.planPriceSar, 1599);
    assert.strictEqual(proAnnualDomainQuote.customDomainPriceSar, 550);
    assert.strictEqual(proAnnualDomainQuote.totalSar, 2149);
    assert.strictEqual(proAnnualDomainQuote.includeCustomDomain, true);
    assert.strictEqual(proAnnualDomainQuote.freeCustomDomainApplied, false);

    const saverAnnualDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'saver',
      cycle: 'annual',
      tenantHasCustomDomain: true,
    });
    assert.strictEqual(saverAnnualDomainQuote.customDomainPriceSar, 550);
    assert.strictEqual(saverAnnualDomainQuote.totalSar, 898 + 550);

    const saverGrandfatheredDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'saver',
      cycle: 'annual',
      tenantHasCustomDomain: true,
      grandfatheredRenewal: { planId: 'saver', priceSar: 598, remainingRenewals: 1 },
    });
    assert.strictEqual(saverGrandfatheredDomainQuote.planPriceSar, 598);
    assert.strictEqual(saverGrandfatheredDomainQuote.grandfatheredPriceApplied, true);
    assert.strictEqual(saverGrandfatheredDomainQuote.totalSar, 598 + 550);

    const ultimateAnnualDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'ultimate',
      cycle: 'annual',
      tenantHasCustomDomain: true,
    });
    assert.strictEqual(ultimateAnnualDomainQuote.planPriceSar, 2399);
    assert.strictEqual(ultimateAnnualDomainQuote.customDomainPriceSar, 0);
    assert.strictEqual(ultimateAnnualDomainQuote.totalSar, 2399);
    assert.strictEqual(ultimateAnnualDomainQuote.includeCustomDomain, true);
    assert.strictEqual(ultimateAnnualDomainQuote.freeCustomDomainApplied, true);

    const proAnnualNoDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'pro',
      cycle: 'annual',
      tenantHasCustomDomain: false,
    });
    assert.strictEqual(proAnnualNoDomainQuote.customDomainPriceSar, 0);
    assert.strictEqual(proAnnualNoDomainQuote.totalSar, 1599);

    const proMonthlyDomainQuote = billingMod.resolveRecurringRenewalQuote({
      planId: 'pro',
      cycle: 'monthly',
      tenantHasCustomDomain: true,
    });
    assert.strictEqual(proMonthlyDomainQuote.customDomainPriceSar, 0);
    assert.strictEqual(proMonthlyDomainQuote.includeCustomDomain, false);
    assert.strictEqual(proMonthlyDomainQuote.totalSar, 169);

    // End-to-end saved-card auto-renewal with active custom domain add-on:
    // 10a. Pro annual + active custom domain -> charges 1599 + 550 = 2149 SAR (214900 halalas).
    state.tenants.set('pro_domain', {
      tenant_slug: 'pro_domain',
      business_name: 'متجر برو دومين',
      phone: '966500000010',
      subscription_status: 'grace',
      subscription_end: '2026-12-01T00:00:00.000Z',
      config_data: {
        subscription: {
          tier: 'pro',
          planId: 'pro',
          billingCycle: 'annual',
          customFeatures: { hasCustomDomain: true },
        },
      },
    });
    state.paymentMethods.set('pro_domain', {
      tenant_slug: 'pro_domain',
      card_token: 'tok_pro_domain_annual',
      card_brand: 'visa',
      card_last4: '1111',
      auto_renew: true,
      plan_months: 12,
    });

    nextChargeStatus = 'paid';
    chargeCallBody = null;
    const proDomainRenew = await billingMod.chargeSavedCardTokenForTenant(
      db,
      db,
      'pro_domain',
      12,
      'https://www.mken.live'
    );
    assert.strictEqual(proDomainRenew.ok, true);
    assert.strictEqual(chargeCallBody.amount, (1599 + 550) * 100);
    assert.strictEqual(chargeCallBody.metadata.plan_id, 'pro');
    assert.strictEqual(chargeCallBody.metadata.billing_cycle, 'annual');
    assert.strictEqual(chargeCallBody.metadata.include_custom_domain, true);
    assert.strictEqual(state.invoices[0].tenant_slug, 'pro_domain');
    assert.strictEqual(state.invoices[0].amount, 2149);
    assert.strictEqual(state.tenants.get('pro_domain').config_data.subscription.customFeatures.hasCustomDomain, true);

    // 10b. Ultimate annual + active custom domain -> charges 2399 SAR (0 SAR domain fee, never double-charged).
    state.tenants.set('ultimate_domain', {
      tenant_slug: 'ultimate_domain',
      business_name: 'متجر ألتيميت',
      phone: '966500000011',
      subscription_status: 'grace',
      subscription_end: '2026-12-01T00:00:00.000Z',
      config_data: {
        subscription: {
          tier: 'ultimate',
          planId: 'ultimate',
          billingCycle: 'annual',
          customFeatures: { hasCustomDomain: true },
        },
      },
    });
    state.paymentMethods.set('ultimate_domain', {
      tenant_slug: 'ultimate_domain',
      card_token: 'tok_ultimate_annual',
      card_brand: 'mada',
      card_last4: '2222',
      auto_renew: true,
      plan_months: 12,
    });

    chargeCallBody = null;
    const ultimateDomainRenew = await billingMod.chargeSavedCardTokenForTenant(
      db,
      db,
      'ultimate_domain',
      12,
      'https://www.mken.live'
    );
    assert.strictEqual(ultimateDomainRenew.ok, true);
    assert.strictEqual(chargeCallBody.amount, 2399 * 100);
    assert.strictEqual(chargeCallBody.metadata.plan_id, 'ultimate');
    assert.strictEqual(chargeCallBody.metadata.billing_cycle, 'annual');
    assert.strictEqual(chargeCallBody.metadata.include_custom_domain, true);
    assert.strictEqual(state.invoices[0].tenant_slug, 'ultimate_domain');
    assert.strictEqual(state.invoices[0].amount, 2399);

    // 10c. Pro monthly + active custom domain -> charges only 169 SAR (never double-charges 550 SAR monthly) and preserves domain flag.
    state.tenants.set('pro_monthly_domain', {
      tenant_slug: 'pro_monthly_domain',
      business_name: 'متجر برو شهري',
      phone: '966500000012',
      subscription_status: 'grace',
      subscription_end: '2026-12-01T00:00:00.000Z',
      config_data: {
        subscription: {
          tier: 'pro',
          planId: 'pro',
          billingCycle: 'monthly',
          customFeatures: { hasCustomDomain: true },
        },
      },
    });
    state.paymentMethods.set('pro_monthly_domain', {
      tenant_slug: 'pro_monthly_domain',
      card_token: 'tok_pro_monthly',
      card_brand: 'visa',
      card_last4: '3333',
      auto_renew: true,
      plan_months: 1,
    });

    chargeCallBody = null;
    const proMonthlyRenew = await billingMod.chargeSavedCardTokenForTenant(
      db,
      db,
      'pro_monthly_domain',
      1,
      'https://www.mken.live'
    );
    assert.strictEqual(proMonthlyRenew.ok, true);
    assert.strictEqual(chargeCallBody.amount, 169 * 100);
    assert.strictEqual(chargeCallBody.metadata.include_custom_domain, false);
    assert.strictEqual(
      state.tenants.get('pro_monthly_domain').config_data.subscription.customFeatures.hasCustomDomain,
      true,
      'monthly renewal must preserve existing custom domain entitlement without double-charging'
    );

    // 10d. Grandfathered 598 Web Page subscriber: first token auto-renewal charges 59800 halalas (598 SAR),
    // consumes the 1-time lock, and second auto-renewal charges 89800 halalas (898 SAR).
    state.tenants.set('saver_gf_598', {
      tenant_slug: 'saver_gf_598',
      business_name: 'صفحة ويب محفوظة 598',
      phone: '966500000013',
      subscription_status: 'grace',
      subscription_end: '2026-12-01T00:00:00.000Z',
      config_data: {
        subscription: {
          tier: 'saver',
          planId: 'saver',
          billingCycle: 'annual',
          grandfatheredRenewalPriceSar: 598,
          grandfatheredRenewalPlanId: 'saver',
          grandfatheredRenewalRemaining: 1,
          grandfatheredRenewalReason: 'saver_598_to_898_2026_12_28',
        },
      },
    });
    state.paymentMethods.set('saver_gf_598', {
      tenant_slug: 'saver_gf_598',
      card_token: 'tok_saver_gf_598',
      card_brand: 'mada',
      card_last4: '5980',
      auto_renew: true,
      plan_months: 12,
    });

    nextChargeStatus = 'paid';
    chargeCallBody = null;
    const gfFirstAutoRenew = await billingMod.chargeSavedCardTokenForTenant(
      db,
      db,
      'saver_gf_598',
      12,
      'https://www.mken.live'
    );
    assert.strictEqual(gfFirstAutoRenew.ok, true);
    assert.strictEqual(chargeCallBody.amount, 59800);
    assert.strictEqual(chargeCallBody.metadata.grandfathered_price_applied, true);
    assert.strictEqual(state.invoices[0].tenant_slug, 'saver_gf_598');
    assert.strictEqual(state.invoices[0].amount, 598);
    assert.strictEqual(
      state.tenants.get('saver_gf_598').config_data.subscription.grandfatheredRenewalRemaining,
      0
    );

    // Second auto-renewal for the same tenant charges the new standard 89800 halalas (898 SAR)
    chargeCallBody = null;
    const gfSecondAutoRenew = await billingMod.chargeSavedCardTokenForTenant(
      db,
      db,
      'saver_gf_598',
      12,
      'https://www.mken.live'
    );
    assert.strictEqual(gfSecondAutoRenew.ok, true);
    assert.strictEqual(chargeCallBody.amount, 89800);
    assert.strictEqual(chargeCallBody.metadata.grandfathered_price_applied, false);
    assert.strictEqual(state.invoices[0].tenant_slug, 'saver_gf_598');
    assert.strictEqual(state.invoices[0].amount, 898);
  } finally {
    global.fetch = origFetch;
    if (prevSecret === undefined) delete process.env.MOYASAR_SECRET_KEY;
    else process.env.MOYASAR_SECRET_KEY = prevSecret;
    if (prevPub === undefined) delete process.env.MOYASAR_PUBLISHABLE_KEY;
    else process.env.MOYASAR_PUBLISHABLE_KEY = prevPub;
    if (prevWh === undefined) delete process.env.MOYASAR_WEBHOOK_SECRET;
    else process.env.MOYASAR_WEBHOOK_SECRET = prevWh;
  }

  console.log('moyasar-recurring.test.cjs passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
