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
      // next
    }
  }
  throw new Error('Could not resolve typescript compiler for tests');
}

const ts = resolveTypescript();

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(
    src.replace(/\bimport\.meta\.url\b/g, 'require("node:url").pathToFileURL(__filename).href'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: fullPath,
    }
  ).outputText;
  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
    }
    if (id.startsWith('.')) {
      const resolved = path.resolve(path.dirname(fullPath), id);
      const candidates = [resolved + '.ts', resolved + '.tsx', resolved + '.js', resolved + '.json', resolved];
      const found = candidates.find((c) => fs.existsSync(c));
      if (!found) return require(id);
      if (found.endsWith('.json') || found.endsWith('.js') || found.endsWith('.cjs')) return require(found);
      return loadTs(path.relative(ROOT, found), stubs, cache);
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

/**
 * Minimal in-memory Supabase query builder mock for delivery tables.
 */
function createMemoryDb(options = {}) {
  const tables = {
    mken_delivery_tasks: [],
    mken_delivery_status_events: [],
    mken_delivery_ledger: [],
    mken_delivery_admin_audit_logs: [],
    mken_orders: [],
  };
  let seq = 1;

  function makeBuilder(tableName) {
    const filters = [];
    let op = 'select';
    let payload = null;
    let limitN = null;
    let singleMode = null;

    const execute = async () => {
      if (options.missingTables && tableName.startsWith('mken_delivery_')) {
        return { data: null, error: { code: '42P01', message: `relation "public.${tableName}" does not exist` } };
      }
      const rows = tables[tableName] || [];
      const matches = (row) =>
        filters.every((f) => {
          const val = row[f.col];
          if (f.kind === 'eq') return val === f.val;
          if (f.kind === 'lte') return val !== null && val !== undefined && String(val) <= String(f.val);
          if (f.kind === 'gte') return val !== null && val !== undefined && String(val) >= String(f.val);
          return true;
        });

      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = [];
        for (const item of items) {
          if (tableName === 'mken_delivery_tasks') {
            if (rows.some((r) => r.tenant_slug === item.tenant_slug && r.order_id === item.order_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
            }
          }
          if (tableName === 'mken_delivery_status_events' && item.event_id) {
            if (rows.some((r) => r.provider === item.provider && r.event_id === item.event_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate event_id' } };
            }
          }
          const now = new Date().toISOString();
          const row = Object.assign(
            {
              id: `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
              created_at: now,
              updated_at: now,
            },
            item
          );
          rows.push(row);
          inserted.push(row);
        }
        if (singleMode === 'single' || singleMode === 'maybeSingle') {
          return { data: inserted[0] || null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const out = [];
        for (const item of items) {
          const existing = rows.find(
            (r) => r.tenant_slug === item.tenant_slug && r.order_id === item.order_id
          );
          if (existing) {
            Object.assign(existing, item, { updated_at: new Date().toISOString() });
            out.push(existing);
          } else {
            const now = new Date().toISOString();
            const row = Object.assign(
              {
                id: `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
                created_at: now,
                updated_at: now,
              },
              item
            );
            rows.push(row);
            out.push(row);
          }
        }
        return { data: singleMode ? out[0] || null : out, error: null };
      }

      if (op === 'update') {
        const matched = rows.filter(matches);
        for (const r of matched) {
          Object.assign(r, payload);
        }
        if (singleMode === 'single' || singleMode === 'maybeSingle') {
          return { data: matched[0] || null, error: null };
        }
        return { data: matched, error: null };
      }

      // select
      let matched = rows.filter(matches);
      if (limitN !== null) matched = matched.slice(0, limitN);
      if (singleMode === 'single' || singleMode === 'maybeSingle') {
        return { data: matched[0] || null, error: null };
      }
      return { data: matched, error: null };
    };

    const builder = {
      select() { return builder; },
      insert(data) { op = 'insert'; payload = data; return builder; },
      upsert(data) { op = 'upsert'; payload = data; return builder; },
      update(data) { op = 'update'; payload = data; return builder; },
      eq(col, val) { filters.push({ kind: 'eq', col, val }); return builder; },
      lte(col, val) { filters.push({ kind: 'lte', col, val }); return builder; },
      gte(col, val) { filters.push({ kind: 'gte', col, val }); return builder; },
      order() { return builder; },
      limit(n) { limitN = n; return builder; },
      single() { singleMode = 'single'; return execute(); },
      maybeSingle() { singleMode = 'maybeSingle'; return execute(); },
      then(resolve, reject) { return execute().then(resolve, reject); },
    };
    return builder;
  }

  return {
    tables,
    from(name) {
      return makeBuilder(name);
    },
  };
}

async function runTests() {
  const prevEnv = {
    TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
    CAPABILITY_TOKEN_SECRET: process.env.CAPABILITY_TOKEN_SECRET,
  };
  process.env.TOKEN_ENCRYPTION_KEY = 'unit_test_encryption_key_32_bytes_min';
  process.env.CAPABILITY_TOKEN_SECRET = 'unit_test_capability_secret_32_bytes';

  try {
    const types = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-types.ts');
    const secrets = loadTs('mkn-theme/src/lib/mken/tenant-secrets.ts');
    const settings = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-settings.ts');
    const client = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-client.ts');
    const tokens = loadTs('mkn-theme/src/lib/mken/ronaq-tracking-token.ts');
    const service = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-service.ts');

    // -----------------------------------------------------------------------
    // 1. Opt-in default off & quote validation
    // -----------------------------------------------------------------------
    const defaultStored = settings.readStoredRonaqDelivery({});
    assert.strictEqual(defaultStored.enabled, false, 'Ronaq delivery must default to disabled');
    assert.strictEqual(defaultStored.makkanCommissionRateBps, 0, 'Commission must default to 0');
    assert.strictEqual(defaultStored.ronaqShareValue, 0, 'Ronaq share must default to 0');

    const disabledQuote = settings.buildRonaqDeliveryQuote(defaultStored, { orderSubtotalSar: 100 });
    assert.strictEqual(disabledQuote.enabled, false);
    assert.strictEqual(disabledQuote.available, false);

    const enabledStored = settings.readStoredRonaqDelivery({
      delivery: {
        ronaq: {
          enabled: true,
          deliveryFeeSar: 18,
          feePayer: 'customer',
          estimatedMinutes: 35,
          minOrderSar: 50,
          maxParcelValueSar: 500,
          maxParcelWeightKg: 10,
          coverageAreas: ['العزيزية', 'شوران'],
          workingHours: { start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6] },
          insuranceEnabled: true,
          insuranceFeeSar: 5,
          liabilityCapSar: 500,
        },
      },
    });

    const okQuote = settings.buildRonaqDeliveryQuote(enabledStored, {
      orderSubtotalSar: 120,
      parcelWeightKg: 2,
      district: 'شوران',
    });
    assert.strictEqual(okQuote.enabled, true);
    assert.strictEqual(okQuote.available, true);
    assert.strictEqual(okQuote.customerFeeSar, 18);
    assert.strictEqual(okQuote.estimatedMinutes, 35);

    const belowMinQuote = settings.buildRonaqDeliveryQuote(enabledStored, { orderSubtotalSar: 30 });
    assert.strictEqual(belowMinQuote.available, false);

    const outOfAreaQuote = settings.buildRonaqDeliveryQuote(enabledStored, {
      orderSubtotalSar: 120,
      district: 'حي خارج التغطية',
    });
    assert.strictEqual(outOfAreaQuote.available, false);

    // -----------------------------------------------------------------------
    // 2. Encrypted secrets & browser-safe projection + tenant isolation
    // -----------------------------------------------------------------------
    const apiKeyPlain = 'rnq_test_key_merchant_alpha_999';
    const whSecretPlain = 'rnq_whsec_merchant_alpha_secret_123';
    const alphaConfig = {
      brand: { name: 'متجر ألفا' },
      phone: '0551112222',
      delivery: {
        ronaq: {
          enabled: true,
          apiBaseUrl: 'https://sandbox.ronaq.test/v1',
          merchantExternalId: 'alpha-ext',
          apiKeyEnc: secrets.encryptTenantSecret(apiKeyPlain),
          webhookSecretEnc: secrets.encryptTenantSecret(whSecretPlain),
          deliveryFeeSar: 20,
          feePayer: 'customer',
          estimatedMinutes: 40,
          codEnabled: true,
          insuranceEnabled: true,
          insuranceFeeSar: 4,
          liabilityCapSar: 400,
          makkanCommissionRateBps: 1000, // 10%
          ronaqShareMode: 'fixed',
          ronaqShareValue: 15,
        },
      },
    };
    const betaConfig = {
      brand: { name: 'متجر بيتا' },
      phone: '0553334444',
      delivery: { ronaq: { enabled: false } },
    };

    const pubView = settings.toPublicRonaqDeliverySettings(
      settings.readStoredRonaqDelivery(alphaConfig),
      'alpha',
      'https://www.mken.live'
    );
    assert.strictEqual(pubView.hasApiKey, true);
    assert.strictEqual(pubView.hasWebhookSecret, true);
    assert.strictEqual(pubView.apiKeyMasked, '••••••••');
    assert.strictEqual(JSON.stringify(pubView).includes(apiKeyPlain), false, 'Plaintext API key must never leak');
    assert.strictEqual(JSON.stringify(pubView).includes(whSecretPlain), false, 'Plaintext webhook secret must never leak');
    assert.strictEqual(pubView.webhookUrl, 'https://www.mken.live/api/webhooks/ronaq/alpha');

    const loadTenantRow = async (slug) => {
      if (slug === 'alpha') return { tenant_slug: 'alpha', business_name: 'متجر ألفا', config_data: alphaConfig };
      if (slug === 'beta') return { tenant_slug: 'beta', business_name: 'متجر بيتا', config_data: betaConfig };
      return null;
    };

    // Beta has no credentials — must never fall back to Alpha
    const betaCreds = await settings.resolveRonaqCredentialsForTenant('beta', { loadTenantRow });
    assert.strictEqual(betaCreds.credentials, undefined);
    assert.strictEqual(betaCreds.status, 503);

    // -----------------------------------------------------------------------
    // 3. Opt-in disabled skips task creation cleanly
    // -----------------------------------------------------------------------
    const db = createMemoryDb();
    let apiCalls = 0;
    const skippedRes = await service.ensureDeliveryTaskForOrder(
      {
        tenantSlug: 'beta',
        orderId: 'ord_beta_1',
        customerName: 'سعد',
        customerPhone: '0559998888',
        dropoffAddress: 'المدينة المنورة',
      },
      {
        db,
        loadTenantRow,
        fetchImpl: async () => {
          apiCalls += 1;
          throw new Error('Should not call Ronaq API for disabled merchant');
        },
      }
    );
    assert.strictEqual(skippedRes.ok, true);
    assert.strictEqual(skippedRes.skipped, true);
    assert.strictEqual(apiCalls, 0);
    assert.strictEqual(db.tables.mken_delivery_tasks.length, 0);

    // -----------------------------------------------------------------------
    // 4. Idempotent task creation, API failure -> retry queue + merchant alert, then recovery
    // -----------------------------------------------------------------------
    const sentMessages = [];
    const seenIdempotencyKeys = [];
    let shouldFail = true;

    const mockFetch = async (url, init) => {
      apiCalls += 1;
      seenIdempotencyKeys.push(init.headers['Idempotency-Key']);
      const sentBody = JSON.parse(init.body);
      // Verify minimal single-order payload (no customer list / no cross-tenant data)
      assert.strictEqual(sentBody.external_order_ref, 'alpha:ord_1001');
      assert.strictEqual(sentBody.parcel.insured, true);
      assert.strictEqual(sentBody.parcel.liability_cap_sar, 400);
      assert.strictEqual(sentBody.payment.cod_amount_sar, 75);

      if (shouldFail) {
        return {
          ok: false,
          status: 503,
          text: async () => JSON.stringify({ error: 'Ronaq temporarily unavailable' }),
        };
      }
      return {
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            task_id: 'rnq_task_1001',
            status: 'awaiting_rider',
            estimated_minutes: 35,
            tracking_code: 'RNQ-1001',
          }),
      };
    };

    const firstAttempt = await service.ensureDeliveryTaskForOrder(
      {
        tenantSlug: 'alpha',
        orderId: 'ord_1001',
        customerName: 'فهد العتيبي',
        customerPhone: '0551234567',
        dropoffDistrict: 'شوران',
        dropoffAddress: 'شارع الأمير سلطان',
        parcelDescription: 'طلب #ord_1001',
        codAmountSar: 75,
        declaredValueSar: 150,
        insuranceOptedIn: true,
      },
      {
        db,
        loadTenantRow,
        fetchImpl: mockFetch,
        resolveMerchantOrigin: async (s) => `https://${s}.mken.live`,
        sendWhatsapp: async (slug, phone, body, eventType) => {
          sentMessages.push({ slug, phone, body, eventType });
          return { ok: true };
        },
      }
    );

    assert.strictEqual(firstAttempt.ok, false, 'Failed API call must report ok=false');
    assert.strictEqual(firstAttempt.task.dispatchState, 'retry_scheduled');
    assert.strictEqual(firstAttempt.task.merchantAlertRequired, true);
    assert.strictEqual(db.tables.mken_delivery_tasks.length, 1);
    assert.strictEqual(db.tables.mken_delivery_ledger.length, 1);
    assert.strictEqual(db.tables.mken_delivery_ledger[0].makkan_commission_sar, 2);
    assert.strictEqual(db.tables.mken_delivery_ledger[0].ronaq_share_sar, 15);
    assert.strictEqual(db.tables.mken_delivery_ledger[0].cod_amount_sar, 75);
    assert.strictEqual(db.tables.mken_delivery_ledger[0].cod_reconciliation_status, 'pending');

    // Now Ronaq recovers and cron retry processes the due task
    shouldFail = false;
    db.tables.mken_delivery_tasks[0].next_retry_at = new Date(Date.now() - 1000).toISOString();

    const retrySummary = await service.processDueDeliveryRetries({
      db,
      loadTenantRow,
      fetchImpl: mockFetch,
      resolveMerchantOrigin: async (s) => `https://${s}.mken.live`,
      sendWhatsapp: async (slug, phone, body, eventType) => {
        sentMessages.push({ slug, phone, body, eventType });
        return { ok: true };
      },
    });
    assert.strictEqual(retrySummary.processed, 1);
    assert.strictEqual(retrySummary.succeeded, 1);
    assert.strictEqual(db.tables.mken_delivery_tasks[0].dispatch_state, 'dispatched');
    assert.strictEqual(db.tables.mken_delivery_tasks[0].external_task_id, 'rnq_task_1001');
    assert.strictEqual(db.tables.mken_delivery_tasks[0].merchant_alert_required, false);
    assert.strictEqual(seenIdempotencyKeys[0], seenIdempotencyKeys[1], 'Retries must reuse identical Idempotency-Key');
    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].slug, 'alpha');
    assert.ok(sentMessages[0].body.includes('https://alpha.mken.live/track/'), 'WhatsApp must link merchant-branded tracking URL');

    // Calling ensureDeliveryTaskForOrder again must be a strict idempotent no-op
    const callsBeforeDup = apiCalls;
    const dupRes = await service.ensureDeliveryTaskForOrder(
      {
        tenantSlug: 'alpha',
        orderId: 'ord_1001',
        customerName: 'فهد العتيبي',
        customerPhone: '0551234567',
        dropoffAddress: 'شارع الأمير سلطان',
      },
      { db, loadTenantRow, fetchImpl: mockFetch }
    );
    assert.strictEqual(dupRes.ok, true);
    assert.strictEqual(apiCalls, callsBeforeDup, 'Already-dispatched task must never re-call Ronaq');

    // -----------------------------------------------------------------------
    // 5. Webhook signature verification, replay protection, deduplication, tenant mismatch, transitions
    // -----------------------------------------------------------------------
    const nowSec = Math.floor(Date.now() / 1000);
    const makeSignedWebhook = (tenantSlug, bodyObj, overrides = {}) => {
      const rawBody = JSON.stringify(bodyObj);
      const tsHeader = overrides.timestampHeader ?? String(nowSec);
      const sig =
        overrides.signatureHeader ??
        client.computeRonaqHmacSignature(overrides.secret || whSecretPlain, tsHeader, rawBody);
      return {
        urlTenantSlug: tenantSlug,
        rawBody,
        signatureHeader: sig,
        timestampHeader: tsHeader,
        eventIdHeader: bodyObj.event_id,
      };
    };

    // 5a. Bad signature -> 401
    const badSigRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', { event_id: 'evt_bad', task_id: 'rnq_task_1001', status: 'rider_assigned' }, { secret: 'wrong_secret_value_123' }),
      { db, loadTenantRow }
    );
    assert.strictEqual(badSigRes.status, 401);

    // 5b. Expired timestamp (> 5 min) -> 401
    const staleRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', { event_id: 'evt_stale', task_id: 'rnq_task_1001', status: 'rider_assigned' }, { timestampHeader: String(nowSec - 600) }),
      { db, loadTenantRow }
    );
    assert.strictEqual(staleRes.status, 401);

    // 5c. Tenant mismatch in payload -> 403 fail-closed
    const mismatchRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', {
        event_id: 'evt_mismatch',
        tenant_ref: 'beta',
        task_id: 'rnq_task_1001',
        status: 'rider_assigned',
      }),
      { db, loadTenantRow }
    );
    assert.strictEqual(mismatchRes.status, 403);

    // 5d. Valid lifecycle transition: rider_assigned -> picked_up -> delivered (with POD)
    const riderRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', {
        event_id: 'evt_001',
        tenant_ref: 'alpha',
        task_id: 'rnq_task_1001',
        external_order_ref: 'alpha:ord_1001',
        status: 'rider_assigned',
        rider: { id: 'rdr_77', display_name: 'محمد الحربي' },
      }),
      {
        db,
        loadTenantRow,
        resolveMerchantOrigin: async (s) => `https://${s}.mken.live`,
        sendWhatsapp: async (slug, phone, body, eventType) => {
          sentMessages.push({ slug, phone, body, eventType });
          return { ok: true };
        },
      }
    );
    assert.strictEqual(riderRes.status, 200);
    assert.strictEqual(db.tables.mken_delivery_tasks[0].status, 'rider_assigned');
    assert.strictEqual(db.tables.mken_delivery_tasks[0].rider_display_name, 'محمد');

    // 5e. Duplicate event_id -> 200 deduplicated, no duplicate WhatsApp
    const msgCountBeforeDup = sentMessages.length;
    const dupEventRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', {
        event_id: 'evt_001',
        tenant_ref: 'alpha',
        task_id: 'rnq_task_1001',
        external_order_ref: 'alpha:ord_1001',
        status: 'rider_assigned',
      }),
      { db, loadTenantRow }
    );
    assert.strictEqual(dupEventRes.status, 200);
    assert.strictEqual(dupEventRes.body.deduplicated, true);
    assert.strictEqual(sentMessages.length, msgCountBeforeDup);

    // 5f. Delivered with POD updates ledger COD & invoice status
    const deliveredRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', {
        event_id: 'evt_002',
        tenant_ref: 'alpha',
        task_id: 'rnq_task_1001',
        external_order_ref: 'alpha:ord_1001',
        status: 'delivered',
        proof_of_delivery: { type: 'otp', reference: 'pod_otp_9912', captured_at: new Date().toISOString() },
      }),
      {
        db,
        loadTenantRow,
        resolveMerchantOrigin: async (s) => `https://${s}.mken.live`,
        sendWhatsapp: async (slug, phone, body, eventType) => {
          sentMessages.push({ slug, phone, body, eventType });
          return { ok: true };
        },
      }
    );
    assert.strictEqual(deliveredRes.status, 200);
    assert.strictEqual(db.tables.mken_delivery_tasks[0].status, 'delivered');
    assert.strictEqual(db.tables.mken_delivery_tasks[0].pod_type, 'otp');
    assert.strictEqual(db.tables.mken_delivery_tasks[0].pod_reference, 'pod_otp_9912');
    assert.strictEqual(db.tables.mken_delivery_ledger[0].cod_reconciliation_status, 'collected_by_rider');
    assert.strictEqual(db.tables.mken_delivery_ledger[0].invoice_status, 'ready_for_invoice');

    // 5g. Out-of-order regression after terminal state is recorded as applied=false
    const regressRes = await service.processRonaqWebhook(
      makeSignedWebhook('alpha', {
        event_id: 'evt_003',
        tenant_ref: 'alpha',
        task_id: 'rnq_task_1001',
        status: 'en_route_dropoff',
      }),
      { db, loadTenantRow }
    );
    assert.strictEqual(regressRes.status, 200);
    assert.strictEqual(regressRes.body.applied, false);
    assert.strictEqual(db.tables.mken_delivery_tasks[0].status, 'delivered');

    // -----------------------------------------------------------------------
    // 6. Customer tracking access control & zero Ronaq internal ops leakage
    // -----------------------------------------------------------------------
    const taskRow = db.tables.mken_delivery_tasks[0];
    const validTokenObj = tokens.createDeliveryTrackingToken({
      tenantSlug: 'alpha',
      orderId: taskRow.order_id,
      taskId: taskRow.id,
      issuedAtMs: Date.parse(taskRow.created_at),
    });
    assert.ok(validTokenObj && validTokenObj.token);

    const trackOk = await service.fetchPublicCustomerTracking(validTokenObj.token, 'alpha', {
      db,
      loadTenantRow,
    });
    assert.strictEqual(trackOk.status, 200);
    assert.strictEqual(trackOk.view.merchant.name, 'متجر ألفا');
    assert.strictEqual(trackOk.view.status, 'delivered');
    assert.strictEqual(trackOk.view.podConfirmed, true);
    assert.strictEqual(trackOk.view.riderDisplayName, 'محمد');
    // Must not leak internal Ronaq task ID or rider ID
    assert.strictEqual(JSON.stringify(trackOk.view).includes('rnq_task_1001'), false);
    assert.strictEqual(JSON.stringify(trackOk.view).includes('rdr_77'), false);

    // Cross-tenant host -> 403
    const trackCrossTenant = await service.fetchPublicCustomerTracking(validTokenObj.token, 'beta', {
      db,
      loadTenantRow,
    });
    assert.strictEqual(trackCrossTenant.status, 403);

    // Tampered token -> 403
    const trackTampered = await service.fetchPublicCustomerTracking(validTokenObj.token + 'x', 'alpha', {
      db,
      loadTenantRow,
    });
    assert.strictEqual(trackTampered.status, 403);

    // -----------------------------------------------------------------------
    // 7. Ledger math, Metrics, Stuck-task detection, and Super-Admin Audit Log
    // -----------------------------------------------------------------------
    const zeroLedger = types.calculateDeliveryLedger({
      feePayer: 'customer',
      deliveryFeeSar: 25,
      makkanCommissionRateBps: 0,
      ronaqShareMode: 'fixed',
      ronaqShareValue: 0,
      insuranceFeeSar: 0,
      codAmountSar: 0,
    });
    assert.strictEqual(zeroLedger.makkanCommissionSar, 0);
    assert.strictEqual(zeroLedger.ronaqShareSar, 0);
    assert.strictEqual(zeroLedger.codReconciliationStatus, 'not_applicable');

    const pctLedger = types.calculateDeliveryLedger({
      feePayer: 'merchant',
      deliveryFeeSar: 30,
      makkanCommissionRateBps: 1500, // 15% = 4.50
      ronaqShareMode: 'percentage',
      ronaqShareValue: 8500, // 85% = 25.50
      insuranceFeeSar: 5,
      codAmountSar: 100,
    });
    assert.strictEqual(pctLedger.makkanCommissionSar, 4.5);
    assert.strictEqual(pctLedger.ronaqShareSar, 25.5);
    assert.strictEqual(pctLedger.codReconciliationStatus, 'pending');

    const nowMs = Date.now();
    const stuckList = service.detectStuckDeliveryTasks(
      [
        {
          ...service.mapTaskRow(taskRow),
          id: 'stuck-1',
          status: 'awaiting_rider',
          dispatchState: 'dispatched',
          createdAt: new Date(nowMs - 25 * 60000).toISOString(),
          updatedAt: new Date(nowMs - 25 * 60000).toISOString(),
        },
      ],
      nowMs
    );
    assert.strictEqual(stuckList.length, 1);
    assert.strictEqual(stuckList[0].alertType, 'no_rider_assigned');

    const metrics = service.computeDeliveryMetrics(
      [service.mapTaskRow(taskRow)],
      new Date(nowMs - 86400000).toISOString(),
      new Date(nowMs).toISOString(),
      new Date(nowMs).toISOString()
    );
    assert.strictEqual(metrics.source, 'mken_delivery_tasks');
    assert.strictEqual(metrics.completedCount, 1);
    assert.strictEqual(metrics.returnedCount, 0);

    // Super-admin manual cancel requires reason and logs to audit table
    const opsTaskRes = await db
      .from('mken_delivery_tasks')
      .insert({
        tenant_slug: 'alpha',
        order_id: 'ord_ops_1',
        provider: 'ronaq',
        idempotency_key: 'mken:alpha:ord_ops_1',
        dispatch_state: 'retry_scheduled',
        status: 'created',
      })
      .select('*')
      .single();

    const noReasonRes = await service.executeSuperAdminDeliveryAction(
      { email: 'ops@mken.live', role: 'super' },
      { tenantSlug: 'alpha', taskId: opsTaskRes.data.id, action: 'cancel', reason: '' },
      { db, loadTenantRow }
    );
    assert.strictEqual(noReasonRes.ok, false);
    assert.strictEqual(noReasonRes.status, 400);

    const cancelRes = await service.executeSuperAdminDeliveryAction(
      { email: 'ops@mken.live', role: 'super' },
      { tenantSlug: 'alpha', taskId: opsTaskRes.data.id, action: 'cancel', reason: 'Merchant requested cancellation' },
      { db, loadTenantRow }
    );
    assert.strictEqual(cancelRes.ok, true);
    assert.strictEqual(db.tables.mken_delivery_admin_audit_logs.length, 1);
    assert.strictEqual(db.tables.mken_delivery_admin_audit_logs[0].action, 'ops_manual_cancel');

    // -----------------------------------------------------------------------
    // 8. Fail-safe behavior when delivery tables are not yet migrated + Migration SQL checks
    // -----------------------------------------------------------------------
    const missingDb = createMemoryDb({ missingTables: true });
    const safeOverview = await service.fetchMerchantDeliveryOverview('alpha', { db: missingDb });
    assert.strictEqual(safeOverview.tableMissing, true);
    assert.strictEqual(safeOverview.tasks.length, 0);

    const safeEnsure = await service.ensureDeliveryTaskForOrder(
      {
        tenantSlug: 'alpha',
        orderId: 'ord_unmigrated',
        customerName: 'عميل',
        customerPhone: '0550001111',
        dropoffAddress: 'المدينة',
      },
      { db: missingDb, loadTenantRow }
    );
    assert.strictEqual(safeEnsure.ok, true);
    assert.strictEqual(safeEnsure.skipped, true);
    assert.strictEqual(safeEnsure.reason, 'delivery_tables_not_migrated');

    const migrationSql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/20261220000000_ronaq_delivery_integration.sql'),
      'utf8'
    );
    assert.ok(migrationSql.includes('ENABLE ROW LEVEL SECURITY'), 'Migration must enable RLS');
    assert.ok(migrationSql.includes('FORCE ROW LEVEL SECURITY'), 'Migration must force RLS');
    assert.ok(migrationSql.includes('REVOKE ALL ON TABLE'), 'Migration must revoke PUBLIC/anon/authenticated');
    assert.ok(migrationSql.includes('service_role'), 'Migration must grant service_role only');

    console.log('✅ All Ronaq delivery integration tests passed.');
  } finally {
    if (prevEnv.TOKEN_ENCRYPTION_KEY === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prevEnv.TOKEN_ENCRYPTION_KEY;
    if (prevEnv.CAPABILITY_TOKEN_SECRET === undefined) delete process.env.CAPABILITY_TOKEN_SECRET;
    else process.env.CAPABILITY_TOKEN_SECRET = prevEnv.CAPABILITY_TOKEN_SECRET;
  }
}

runTests().catch((err) => {
  console.error('❌ Ronaq delivery test failed:', err);
  process.exit(1);
});
