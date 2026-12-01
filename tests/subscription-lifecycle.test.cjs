'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function loadTsModule(relPath, mocks) {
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
  const localRequire = (id) => {
    if (mocks && Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function makeLifecycleDb(seedTenants = [], seedMethods = []) {
  const state = {
    tenants: new Map(seedTenants.map((t) => [t.tenant_slug, { ...t }])),
    paymentMethods: new Map(seedMethods.map((m) => [m.tenant_slug, { ...m }])),
    invoices: [],
  };

  function resolveRows(table) {
    if (table === 'mken_saas_clients') return [...state.tenants.values()];
    if (table === 'mken_saas_payment_methods') return [...state.paymentMethods.values()];
    if (table === 'mken_saas_invoices') return state.invoices;
    return [];
  }

  const db = {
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
              const rows = resolveRows(table).slice(0, n);
              return Promise.resolve({ data: rows, error: null });
            },
            maybeSingle() {
              const rows = resolveRows(table);
              const found =
                rows.find((r) =>
                  Object.entries(filters).every(([k, v]) => r[k] === v)
                ) || null;
              return Promise.resolve({ data: found, error: null });
            },
            then(resolve, reject) {
              return Promise.resolve({ data: resolveRows(table), error: null }).then(resolve, reject);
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
              if (table === 'mken_saas_clients') {
                for (const [slug, row] of state.tenants.entries()) {
                  if (row[col] === val) {
                    state.tenants.set(slug, { ...row, ...fields });
                  }
                }
              }
              if (table === 'mken_saas_payment_methods') {
                for (const [slug, row] of state.paymentMethods.entries()) {
                  if (row[col] === val) {
                    state.paymentMethods.set(slug, { ...row, ...fields });
                  }
                }
              }
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };

  return { state, db };
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function run() {
  const subState = loadTsModule('mkn-theme/src/lib/mken/subscription-state.ts', {});

  // 1. Pure state evaluation: pre_expiry (7/3/1d), 7-day grace window, and Day 8 expiration.
  const end = new Date('2026-12-10T10:00:00Z');
  assert.strictEqual(subState.evaluateSubscriptionState('active', end.toISOString(), new Date('2026-12-01T10:00:00Z')).phase, 'active');
  assert.strictEqual(subState.evaluateSubscriptionState('active', end.toISOString(), new Date('2026-12-03T10:00:00Z')).phase, 'pre_expiry');
  assert.strictEqual(subState.evaluateSubscriptionState('active', end.toISOString(), new Date('2026-12-03T10:00:00Z')).daysLeft, 7);

  const day1Grace = subState.evaluateSubscriptionState('active', end.toISOString(), new Date('2026-12-10T12:00:00Z'));
  assert.strictEqual(day1Grace.phase, 'grace');
  assert.strictEqual(day1Grace.graceDaysLeft, 7);
  assert.strictEqual(subState.isSubscriptionWithinGrace('grace', end.toISOString(), new Date('2026-12-17T09:59:59Z')), true);

  const day8Expired = subState.evaluateSubscriptionState('grace', end.toISOString(), new Date('2026-12-17T10:00:00Z'));
  assert.strictEqual(day8Expired.phase, 'expired');
  assert.strictEqual(day8Expired.graceDaysLeft, 0);
  assert.strictEqual(subState.isSubscriptionWithinGrace('grace', end.toISOString(), new Date('2026-12-17T10:00:00Z')), false);

  assert.deepStrictEqual(
    subState.stripLifecycleReminderTags(['custom_note', 'pre_7', 'pre_3', 'pre_1', 'fail_1', 'fail_3', 'fail_5', '14', '30', 'expired']),
    ['custom_note']
  );

  // 2. Integration lifecycle tests with mocked Resend, WhatsApp, and Moyasar API.
  const prevResend = process.env.RESEND_API_KEY;
  const prevMoyasar = process.env.MOYASAR_SECRET_KEY;
  const origFetch = global.fetch;

  try {
    process.env.RESEND_API_KEY = 're_test_mock_key';
    process.env.MOYASAR_SECRET_KEY = 'sk_test_mock_key';

    const emailCalls = [];
    const whatsappCalls = [];
    let moyasarNextStatus = 'failed';
    let moyasarChargeCount = 0;

    global.fetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.resend.com/emails') {
        emailCalls.push(JSON.parse(init.body));
        return { ok: true, status: 200, text: async () => '{"id":"email_1"}' };
      }
      if (urlStr === 'https://api.moyasar.com/v1/payments' && init.method === 'POST') {
        moyasarChargeCount += 1;
        const body = JSON.parse(init.body);
        const created = {
          id: `pay_cycle_${moyasarChargeCount}`,
          status: moyasarNextStatus,
          amount: body.amount,
          currency: 'SAR',
          source: {
            type: 'token',
            company: 'mada',
            number: '4201 •••• •••• 1010',
            message: moyasarNextStatus === 'failed' ? 'Insufficient funds' : 'APPROVED',
          },
          metadata: body.metadata,
        };
        return { ok: true, status: 201, json: async () => created };
      }
      throw new Error('Unexpected fetch: ' + urlStr);
    };

    const billingMod = loadTsModule('mkn-theme/src/lib/mken/moyasar-billing.ts', {
      '@/lib/auth/session': { safeEqual },
      '@/lib/mken/tenant': { TENANT_TABLE: 'mken_saas_clients' },
      '@/lib/mken/subscription-state': subState,
      '@/lib/mken/whatsapp': {
        sendOutboundWhatsapp: async (...args) => {
          whatsappCalls.push({ tenantSlug: args[0], phone: args[1], body: args[2], eventType: args[3], opts: args[4] });
          return {};
        },
      },
    });

    const lifecycleMod = loadTsModule('mkn-theme/src/lib/mken/subscription-lifecycle.ts', {
      '@/lib/mken/tenant': { TENANT_TABLE: 'mken_saas_clients' },
      '@/lib/mken/subscription-state': subState,
      '@/lib/mken/moyasar-billing': billingMod,
      '@/lib/mken/whatsapp': {
        sendOutboundWhatsapp: async (...args) => {
          whatsappCalls.push({ tenantSlug: args[0], phone: args[1], body: args[2], eventType: args[3], opts: args[4] });
          return {};
        },
      },
    });

    const { state, db } = makeLifecycleDb(
      [
        {
          id: 't1',
          tenant_slug: 'almahrusa',
          business_name: 'مؤسسة المحروسة',
          email: 'owner@almahrusa.test',
          phone: '966500000011',
          subscription_status: 'active',
          subscription_start: '2026-11-01T10:00:00Z',
          subscription_end: '2026-12-10T10:00:00Z',
          reminders_sent: [],
          config_data: { brand: { name: 'مؤسسة المحروسة' } },
          saved_config_data: null,
        },
      ],
      [
        {
          tenant_slug: 'almahrusa',
          card_token: 'tok_saved_1010',
          card_brand: 'mada',
          card_last4: '1010',
          auto_renew: true,
          plan_months: 1,
          last_renewal_at: '2026-11-10T10:00:00Z',
        },
      ]
    );

    const logs = [];
    const log = (m) => logs.push(m);

    // Pre-expiry 7d, 3d, 1d
    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-03T10:00:00Z'), log });
    assert.ok(state.tenants.get('almahrusa').reminders_sent.includes('pre_7'));
    assert.strictEqual(emailCalls.length, 1);
    assert.strictEqual(whatsappCalls[0].opts.template.name, 'subscription_renewal_notice');

    // Duplicate check on day 6 -> no new reminder
    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-04T10:00:00Z'), log });
    assert.strictEqual(emailCalls.length, 1);

    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-07T10:00:00Z'), log });
    assert.ok(state.tenants.get('almahrusa').reminders_sent.includes('pre_3'));
    assert.strictEqual(emailCalls.length, 2);

    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-09T10:00:00Z'), log });
    assert.ok(state.tenants.get('almahrusa').reminders_sent.includes('pre_1'));
    assert.strictEqual(emailCalls.length, 3);

    // Day 1 after expiry: token renewal fails -> enters `grace`, keeps config_data, sends fail_1
    moyasarNextStatus = 'failed';
    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-10T12:00:00Z'), log });
    const afterDay1 = state.tenants.get('almahrusa');
    assert.strictEqual(afterDay1.subscription_status, 'grace');
    assert.strictEqual(afterDay1.config_data.brand.name, 'مؤسسة المحروسة');
    assert.strictEqual(afterDay1.saved_config_data, null);
    assert.ok(afterDay1.reminders_sent.includes('fail_1'));
    assert.strictEqual(emailCalls.length, 4);

    // Day 3 & Day 5 failure reminders inside grace
    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-12T13:00:00Z'), log });
    assert.ok(state.tenants.get('almahrusa').reminders_sent.includes('fail_3'));
    assert.strictEqual(emailCalls.length, 5);

    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-14T14:00:00Z'), log });
    assert.ok(state.tenants.get('almahrusa').reminders_sent.includes('fail_5'));
    assert.strictEqual(emailCalls.length, 6);

    // Day 8 (>= 7 full days elapsed): transitions to `expired`, snapshots config_data, sends expiry email
    await lifecycleMod.processSubscriptionLifecycles({ db, serviceDb: db, now: new Date('2026-12-17T10:00:00Z'), log });
    const afterDay8 = state.tenants.get('almahrusa');
    assert.strictEqual(afterDay8.subscription_status, 'expired');
    assert.ok(afterDay8.saved_config_data && afterDay8.saved_config_data.brand.name === 'مؤسسة المحروسة');
    assert.ok(afterDay8.reminders_sent.includes('expired'));
    assert.strictEqual(emailCalls.length, 7);

    // Subsequent successful renewal restores active + saved_config_data + resets reminder tags
    moyasarNextStatus = 'paid';
    const recovered = await billingMod.chargeSavedCardTokenForTenant(db, db, 'almahrusa', 1, 'https://www.mken.live');
    assert.strictEqual(recovered.ok, true);
    const afterRecover = state.tenants.get('almahrusa');
    assert.strictEqual(afterRecover.subscription_status, 'active');
    assert.strictEqual(afterRecover.saved_config_data, null);
    assert.strictEqual(afterRecover.config_data.brand.name, 'مؤسسة المحروسة');
    assert.deepStrictEqual(afterRecover.reminders_sent, []);
  } finally {
    global.fetch = origFetch;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    if (prevMoyasar === undefined) delete process.env.MOYASAR_SECRET_KEY;
    else process.env.MOYASAR_SECRET_KEY = prevMoyasar;
  }

  console.log('subscription-lifecycle.test.cjs passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
