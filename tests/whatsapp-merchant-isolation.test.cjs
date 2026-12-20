'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');
const MKN_SRC = path.join(ROOT, 'mkn-theme', 'src');

function loadTsModule(relPath, mocks = {}) {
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
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith('@/')) {
      const target = path.join(MKN_SRC, id.slice(2));
      for (const ext of ['.ts', '.tsx', '.js', '.cjs']) {
        if (fs.existsSync(target + ext)) {
          return loadTsModule(path.relative(ROOT, target + ext), mocks);
        }
      }
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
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

function signMeta(rawBody, appSecret) {
  return 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
}

function makeInMemoryDb(initial = {}) {
  const state = {
    tenants: initial.tenants || {},
    logs: initial.logs || [],
    dnc: initial.dnc || [],
    dedup: new Set(),
    contacts: initial.contacts || [],
    templates: initial.templates || [],
    outbox: initial.outbox || [],
    usage: initial.usage || [],
    audit: initial.audit || [],
    channels: initial.channels || [],
  };

  function filterRows(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.op === 'eq') return row[f.col] === f.val;
        if (f.op === 'neq') return row[f.col] !== f.val;
        if (f.op === 'lt') return Number(row[f.col] || 0) < Number(f.val);
        if (f.op === 'gte') return String(row[f.col] || '') >= String(f.val);
        if (f.op === 'or') {
          if (f.val.includes('inbound')) {
            return row.event_type === 'inbound' || row.status === 'received';
          }
          return true;
        }
        return true;
      })
    );
  }

  function makeQuery(table, listRef) {
    const filters = [];
    let orderBy = null;
    let limitCount = null;
    let isHeadCount = false;

    const builder = {
      select(_cols, opts) {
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
      lt(col, val) {
        filters.push({ op: 'lt', col, val });
        return builder;
      },
      gte(col, val) {
        filters.push({ op: 'gte', col, val });
        return builder;
      },
      or(val) {
        filters.push({ op: 'or', col: '', val });
        return builder;
      },
      order(col, opts = {}) {
        orderBy = { col, asc: opts.ascending !== false };
        return builder;
      },
      range() {
        return builder;
      },
      limit(n) {
        limitCount = n;
        return builder;
      },
      async maybeSingle() {
        const res = await builder;
        return { data: res.data && res.data[0] ? res.data[0] : null, error: res.error };
      },
      then(resolve) {
        let rows = filterRows(listRef(), filters);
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
        resolve({ data: rows, error: null });
      },
      insert(payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        if (table === 'mken_whatsapp_inbound_dedup') {
          const item = items[0];
          const key = `${item.provider}:${item.message_id}`;
          if (state.dedup.has(key)) {
            return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key value' } });
          }
          state.dedup.add(key);
          return Promise.resolve({ data: [item], error: null });
        }
        const inserted = items.map((it) => ({
          id: it.id || `id-${Math.random().toString(36).slice(2, 10)}`,
          created_at: it.created_at || new Date().toISOString(),
          ...it,
        }));
        listRef().push(...inserted);
        return {
          select() {
            return {
              async maybeSingle() {
                return { data: inserted[0] || null, error: null };
              },
              then(resolve) {
                resolve({ data: inserted, error: null });
              },
            };
          },
          then(resolve) {
            resolve({ data: inserted, error: null });
          },
        };
      },
      upsert(payload, opts = {}) {
        const conflictCols = String(opts.onConflict || '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        const list = listRef();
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
          select() {
            return {
              async maybeSingle() {
                return { data: saved, error: null };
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
        const upd = {
          eq(col, val) {
            updFilters.push({ op: 'eq', col, val });
            return upd;
          },
          then(resolve) {
            const matches = filterRows(listRef(), updFilters);
            for (const row of matches) Object.assign(row, patch);
            resolve({ data: matches, error: null });
          },
        };
        return upd;
      },
      delete() {
        const delFilters = [];
        const del = {
          eq(col, val) {
            delFilters.push({ op: 'eq', col, val });
            return del;
          },
          select() {
            const list = listRef();
            const removed = [];
            for (let i = list.length - 1; i >= 0; i--) {
              if (filterRows([list[i]], delFilters).length > 0) {
                removed.push(list[i]);
                list.splice(i, 1);
              }
            }
            return Promise.resolve({ data: removed, error: null });
          },
        };
        return del;
      },
    };
    return builder;
  }

  const db = {
    state,
    from(table) {
      if (table === 'mken_saas_clients') return makeQuery(table, () => Object.values(state.tenants));
      if (table === 'mken_whatsapp_logs') return makeQuery(table, () => state.logs);
      if (table === 'mken_dnc_list') return makeQuery(table, () => state.dnc);
      if (table === 'mken_whatsapp_inbound_dedup') return makeQuery(table, () => []);
      if (table === 'mken_whatsapp_contacts') return makeQuery(table, () => state.contacts);
      if (table === 'mken_whatsapp_templates') return makeQuery(table, () => state.templates);
      if (table === 'mken_whatsapp_outbox') return makeQuery(table, () => state.outbox);
      if (table === 'mken_whatsapp_usage_events') return makeQuery(table, () => state.usage);
      if (table === 'mken_whatsapp_admin_audit') return makeQuery(table, () => state.audit);
      if (table === 'mken_whatsapp_channels') return makeQuery(table, () => state.channels);
      return makeQuery(table, () => []);
    },
  };

  return db;
}

async function run() {
  const prevEncKey = process.env.TOKEN_ENCRYPTION_KEY;
  const prevAppSecret = process.env.WHATSAPP_APP_SECRET;
  const prevResend = process.env.RESEND_API_KEY;
  const prevFetch = global.fetch;

  process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-merchant-isolation-key-32bytes';
  process.env.WHATSAPP_APP_SECRET = 'meta-app-secret-unit-test';

  try {
    // -------------------------------------------------------------------------
    // 1. Token encryption round-trip, rotation & secret redaction
    // -------------------------------------------------------------------------
    const secrets = loadTsModule('mkn-theme/src/lib/mken/tenant-secrets.ts');
    const rawToken = 'EAAGtestSecretToken1234567890ABCDEF';
    const enc1 = secrets.encryptTenantSecret(rawToken);
    assert(enc1.startsWith('enc:v1:'), 'Token must be encrypted with enc:v1 prefix');
    assert.notStrictEqual(enc1, rawToken);
    assert.strictEqual(secrets.decryptTenantSecret(enc1), rawToken, 'Decrypt round-trip must match');

    const rotatedSame = secrets.rotateTenantSecret(enc1);
    assert(rotatedSame.startsWith('enc:v1:'));
    assert.notStrictEqual(rotatedSame, enc1, 'Rotation must generate fresh IV');
    assert.strictEqual(secrets.decryptTenantSecret(rotatedSame), rawToken);

    const newRaw = 'EAAGrotatedNewToken9876543210ZYXWVU';
    const rotatedNew = secrets.rotateTenantSecret(enc1, newRaw);
    assert.strictEqual(secrets.decryptTenantSecret(rotatedNew), newRaw);

    const scrubbed = secrets.redactSecrets(
      `Failed with Bearer ${rawToken} and ?access_token=${rawToken} and ${enc1}`
    );
    assert(!scrubbed.includes(rawToken), 'Redaction must remove plaintext Meta token');
    assert(!scrubbed.includes(enc1), 'Redaction must remove encrypted blob');
    console.log('✓ 1. Token encryption round-trip, rotation, and secret redaction');

    // -------------------------------------------------------------------------
    // 2. Merchant channel isolation boundary (B2B vs merchant end-customer)
    // -------------------------------------------------------------------------
    const isolation = loadTsModule('mkn-theme/src/lib/mken/whatsapp-isolation.ts', {
      '@/lib/mken/tenant': { canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(), TENANT_TABLE: 'mken_saas_clients' },
      '@/lib/mken/tenant-secrets': secrets,
    });

    assert.strictEqual(
      isolation.assertMerchantChannelIsolation({
        tenantSlug: 'salon-a',
        credentialsSlug: 'default',
        eventType: 'confirmation',
      }).ok,
      false,
      'Merchant customer confirmation must NEVER use platform default credentials'
    );
    assert.strictEqual(
      isolation.assertMerchantChannelIsolation({
        tenantSlug: 'salon-a',
        credentialsSlug: 'salon-b',
        eventType: 'reminder',
      }).ok,
      false,
      'Tenant A must NEVER send using Tenant B credentials'
    );
    assert.strictEqual(
      isolation.assertMerchantChannelIsolation({
        tenantSlug: 'salon-a',
        credentialsSlug: 'default',
        eventType: 'subscription_reminder',
      }).ok,
      true,
      'Makkan B2B subscription reminder may use platform default channel'
    );
    assert.strictEqual(
      isolation.assertMerchantChannelIsolation({
        tenantSlug: 'salon-a',
        credentialsSlug: 'salon-a',
        eventType: 'confirmation',
      }).ok,
      true,
      'Merchant sending via own credentials must succeed'
    );
    console.log('✓ 2. Platform B2B vs merchant end-customer channel isolation');

    // -------------------------------------------------------------------------
    // 3. Queue notify-whatsapp.js NEVER falls back to platform env number
    // -------------------------------------------------------------------------
    const notifyWa = require('../mkn-theme/src/server/platform/queue/notify-whatsapp.js');
    assert.strictEqual(
      notifyWa.pickWhatsAppConfig(null, { phoneNumberId: 'platform-id', token: 'platform-tok' }),
      null,
      'Queue notify-whatsapp must fail closed when merchant has no own config'
    );
    console.log('✓ 3. Queue notify-whatsapp rejects platform env fallback');

    // -------------------------------------------------------------------------
    // 4. Outbound sends: DNC isolation, 24h service window, approved template,
    //    no silent template->text fallback, and disconnected queue + email fallback
    // -------------------------------------------------------------------------
    const encTokA = secrets.encryptTenantSecret('EAAGtenantAToken123456789012345');
    const encTokB = secrets.encryptTenantSecret('EAAGtenantBToken123456789012345');
    const db = makeInMemoryDb({
      tenants: {
        'salon-a': {
          tenant_slug: 'salon-a',
          business_name: 'صالون أ',
          config_data: {
            brand: { name: 'صالون أ' },
            whatsappApi: {
              enabled: true,
              provider: 'whatsapp_business',
              phoneNumberId: '111000111',
              wabaId: '999000111',
              token: encTokA,
              connectionState: 'connected',
              emailFallbackEnabled: true,
              alertEmail: 'owner-a@example.com',
            },
          },
        },
        'salon-b': {
          tenant_slug: 'salon-b',
          business_name: 'صالون ب',
          config_data: {
            brand: { name: 'صالون ب' },
            whatsappApi: {
              enabled: true,
              provider: 'whatsapp_business',
              phoneNumberId: '222000222',
              wabaId: '999000222',
              token: encTokB,
              connectionState: 'connected',
            },
          },
        },
        'salon-disconnected': {
          tenant_slug: 'salon-disconnected',
          business_name: 'صالون مفصول',
          config_data: {
            brand: { name: 'صالون مفصول' },
            whatsappApi: {
              enabled: false,
              provider: 'whatsapp_business',
              phoneNumberId: '333000333',
              token: encTokA,
              connectionState: 'disconnected',
              emailFallbackEnabled: true,
              alertEmail: 'owner-disc@example.com',
            },
          },
        },
      },
      dnc: [{ tenant_slug: 'salon-a', phone: '966551112233', active: true }],
      contacts: [
        {
          tenant_slug: 'salon-a',
          phone: '966559998877',
          last_inbound_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), // 2h ago (in window)
        },
        {
          tenant_slug: 'salon-a',
          phone: '966550001122',
          last_inbound_at: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(), // 48h ago (outside window)
        },
        {
          tenant_slug: 'salon-b',
          phone: '966551112233',
          last_inbound_at: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
        },
      ],
      templates: [
        {
          id: 'tpl-a-1',
          tenant_slug: 'salon-a',
          name: 'booking_reminder',
          language: 'ar',
          category: 'UTILITY',
          status: 'APPROVED',
        },
        {
          id: 'tpl-a-2',
          tenant_slug: 'salon-a',
          name: 'promo_pending',
          language: 'ar',
          category: 'MARKETING',
          status: 'PENDING',
        },
        {
          id: 'tpl-b-1',
          tenant_slug: 'salon-b',
          name: 'salon_b_only',
          language: 'ar',
          category: 'UTILITY',
          status: 'APPROVED',
        },
      ],
    });

    const tenantMock = {
      TENANT_TABLE: 'mken_saas_clients',
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
      getTenantDb: () => db,
      getServiceRoleDb: () => db,
      fetchTenantRow: async (slug) => db.state.tenants[String(slug || '').toLowerCase()] || null,
      writeTenantConfig: async (slug, config_data) => {
        const k = String(slug || '').toLowerCase();
        db.state.tenants[k] = { ...(db.state.tenants[k] || { tenant_slug: k }), config_data };
        return { row: db.state.tenants[k] };
      },
    };

    const whatsappMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp.ts', {
      '@/lib/mken/tenant': tenantMock,
      '@/lib/mken/tenant-secrets': secrets,
      '@/server/platform/_lib/cst-time-guard': require('../mkn-theme/src/server/platform/_lib/cst-time-guard'),
    });

    const fetchCalls = [];
    global.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), body: init && init.body ? String(init.body) : '' });
      if (String(url).includes('api.resend.com')) {
        return { ok: true, status: 200, text: async () => '{"id":"email-1"}' };
      }
      return { ok: true, status: 200, text: async () => '{"messages":[{"id":"wamid.out.1"}]}' };
    };

    // 4a. DNC blocks salon-a for 966551112233, but allows salon-b for same phone
    const dncBlocked = await whatsappMod.sendOutboundWhatsapp('salon-a', '0551112233', 'مرحبا', 'crm_reply');
    assert(dncBlocked.error && dncBlocked.error.includes('DNC'), 'DNC must block opted-out phone on salon-a');
    assert.strictEqual(fetchCalls.length, 0);

    const dncAllowedOtherTenant = await whatsappMod.sendOutboundWhatsapp('salon-b', '0551112233', 'مرحبا', 'crm_reply');
    assert.strictEqual(dncAllowedOtherTenant.error, undefined, 'DNC on salon-a must not block salon-b');
    assert.strictEqual(fetchCalls.length, 1);

    // 4b. 24-hour service window enforcement
    fetchCalls.length = 0;
    const inWindowRes = await whatsappMod.sendOutboundWhatsapp('salon-a', '0559998877', 'أهلاً بك', 'crm_reply');
    assert.strictEqual(inWindowRes.error, undefined, 'Free-form text inside 24h window must succeed');
    assert.strictEqual(fetchCalls.length, 1);

    fetchCalls.length = 0;
    const outsideNoTpl = await whatsappMod.sendOutboundWhatsapp('salon-a', '0550001122', 'تذكير حر', 'crm_reply');
    assert(outsideNoTpl.error && outsideNoTpl.error.includes('24'), 'Free-form text outside 24h must fail closed');
    assert.strictEqual(fetchCalls.length, 0);

    const outsidePendingTpl = await whatsappMod.sendOutboundWhatsapp('salon-a', '0550001122', 'تذكير', 'crm_reply', {
      template: { name: 'promo_pending', languageCode: 'ar' },
    });
    assert(outsidePendingTpl.error && outsidePendingTpl.error.includes('غير معتمد'), 'PENDING template outside 24h must fail closed');
    assert.strictEqual(fetchCalls.length, 0);

    const outsideCrossTenantTpl = await whatsappMod.sendOutboundWhatsapp('salon-a', '0550001122', 'تذكير', 'crm_reply', {
      template: { name: 'salon_b_only', languageCode: 'ar' },
    });
    assert(outsideCrossTenantTpl.error, 'Tenant A cannot use Tenant B template');
    assert.strictEqual(fetchCalls.length, 0);

    const outsideApprovedTpl = await whatsappMod.sendOutboundWhatsapp('salon-a', '0550001122', 'تذكير', 'reminder', {
      template: { name: 'booking_reminder', languageCode: 'ar', bodyParams: ['أحمد'] },
    });
    assert.strictEqual(outsideApprovedTpl.error, undefined, 'APPROVED template outside 24h must succeed');
    assert.strictEqual(fetchCalls.length, 1);
    assert(fetchCalls[0].body.includes('"type":"template"'), 'Must send Meta template payload');

    // 4c. No silent template -> free-form text fallback on template rejection
    fetchCalls.length = 0;
    global.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), body: init && init.body ? String(init.body) : '' });
      return { ok: false, status: 400, text: async () => '{"error":{"code":132001,"message":"Template name does not exist"}}' };
    };
    const tplFail = await whatsappMod.sendOutboundWhatsapp('salon-a', '0550001122', 'تذكير', 'reminder', {
      template: { name: 'booking_reminder', languageCode: 'ar' },
    });
    assert(tplFail.error, 'Template failure must return error');
    assert.strictEqual(fetchCalls.length, 1, 'Must NOT silently retry as free-form text when template fails');

    // 4d. Disconnected merchant queues to outbox + email fallback, never uses platform number
    fetchCalls.length = 0;
    process.env.RESEND_API_KEY = 're_test_key';
    global.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), body: init && init.body ? String(init.body) : '' });
      return { ok: true, status: 200, text: async () => '{"id":"email-ok"}' };
    };
    const discRes = await whatsappMod.sendOutboundWhatsapp(
      'salon-disconnected',
      '0559998877',
      'تم تأكيد حجزك',
      'confirmation',
      { customerEmail: 'cust@example.com' }
    );
    assert.strictEqual(discRes.queued, true, 'Disconnected merchant outbound must queue');
    assert.strictEqual(discRes.emailFallbackSent, true, 'Email fallback should send when configured');
    assert.strictEqual(
      fetchCalls.some((c) => c.url.includes('graph.facebook.com')),
      false,
      'Must NEVER call Meta Graph API / platform number when merchant is disconnected'
    );
    assert.strictEqual(db.state.outbox.length, 1, 'Outbox row must be recorded');
    assert.strictEqual(db.state.outbox[0].tenant_slug, 'salon-disconnected');

    // 4e. Unique phoneNumberId enforcement & fail-closed save without encryption key
    const dupSave = await whatsappMod.saveWhatsappApi('salon-b', {
      phoneNumberId: '111000111', // belongs to salon-a!
    });
    assert(dupSave.error && dupSave.error.includes('منشأة أخرى'), 'Duplicate phoneNumberId across tenants must be rejected');

    delete process.env.TOKEN_ENCRYPTION_KEY;
    delete process.env.TENANT_SECRETS_KEY;
    const noKeySave = await whatsappMod.saveWhatsappApi('salon-b', { token: 'EAAGplainToken12345678901234' });
    assert(noKeySave.error && noKeySave.error.includes('TOKEN_ENCRYPTION_KEY'), 'Writing token without encryption key must fail closed');
    process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-merchant-isolation-key-32bytes';

    // Public config must never expose token
    const pub = await whatsappMod.fetchWhatsappApi('salon-a');
    assert.strictEqual(pub.config.tokenSet, true);
    assert.strictEqual('token' in pub.config, false, 'Public config must never expose token');
    console.log('✓ 4. DNC, 24h service window, template approval, no fallback, disconnected queue + email, unique assets');

    // -------------------------------------------------------------------------
    // 5. Inbound webhook: strict phone_number_id routing, ambiguous collision
    //    rejection, no default/any fallback, dedup, statuses/pricing attribution
    // -------------------------------------------------------------------------
    const inboundMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp-inbound.ts', {
      'next/server': { NextResponse: MockNextResponse },
      '@/lib/mken/tenant': tenantMock,
      '@/lib/mken/tenant-secrets': secrets,
      '@/lib/mken/whatsapp': whatsappMod,
      '@/lib/mken/review-funnel': { handleReviewRatingReply: async () => ({ handled: false }) },
      '@/lib/mken/slots': { listOpenSlots: async () => [] },
      '@/lib/mken/appointments': { createPublicAppointment: async () => ({ error: 'disabled' }) },
      '@/lib/mken/whatsapp-ai-agent': {
        generateAIReply: async () => 'رد تلقائي',
        resolveSiteDomain: () => 'mken.live',
      },
      '@/lib/mken/whatsapp-canned-replies': { matchCannedReply: () => 'أهلاً بك' },
    });

    // 5a. Invalid Meta signature -> 403
    const metaPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '111000111' },
                messages: [{ id: 'wamid.in.1', from: '966559998877', type: 'text', text: { body: 'مرحبا tenant=salon-b' } }],
              },
            },
          ],
        },
      ],
    });
    const badSigRes = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
        body: metaPayload,
      })
    );
    assert.strictEqual(badSigRes.status, 403, 'Invalid Meta signature must return 403');

    // 5b. ?tenant= mismatch -> ignored (0 processed)
    const mismatchRes = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook?tenant=salon-b', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(metaPayload, process.env.WHATSAPP_APP_SECRET),
        },
        body: metaPayload,
      })
    );
    assert.strictEqual(mismatchRes.body.processed, 0, 'Mismatched ?tenant= and phone_number_id must fail closed');

    // 5c. Non-Meta webhook without ?tenant= -> ignored (NEVER falls back to default or any ready tenant)
    const noTenantRes = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: { from: '966559998877@c.us', body: 'hi', id: 'u1' } }),
      })
    );
    assert.strictEqual(noTenantRes.body.status, 'ignored', 'Missing tenant on non-Meta webhook must fail closed');

    // 5d. Valid Meta webhook routes strictly to salon-a even if text mentions salon-b, and deduplicates repeat
    global.fetch = async () => ({ ok: true, status: 200, text: async () => '{"messages":[{"id":"wamid.reply.1"}]}' });
    const logsBefore = db.state.logs.length;
    const validRes1 = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(metaPayload, process.env.WHATSAPP_APP_SECRET),
        },
        body: metaPayload,
      })
    );
    assert.strictEqual(validRes1.body.processed, 1, 'Valid Meta inbound must process once');
    assert.strictEqual(db.state.logs[logsBefore].tenant_slug, 'salon-a', 'Must route strictly to salon-a, ignoring body text');

    const validRes2 = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(metaPayload, process.env.WHATSAPP_APP_SECRET),
        },
        body: metaPayload,
      })
    );
    assert.strictEqual(validRes2.body.processed, 0, 'Duplicate wamid must be deduplicated');

    // 5e. Meta statuses/pricing webhook attributes billing usage strictly to salon-a
    const statusPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '111000111' },
                statuses: [
                  {
                    id: 'wamid.out.1',
                    status: 'delivered',
                    recipient_id: '966559998877',
                    conversation: { id: 'conv-1', origin: { type: 'utility' } },
                    pricing: { billable: true, pricing_model: 'CBP', category: 'utility' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(statusPayload, process.env.WHATSAPP_APP_SECRET),
        },
        body: statusPayload,
      })
    );
    const metaPricingEvent = db.state.usage.find((u) => u.source === 'meta_webhook_pricing');
    assert(metaPricingEvent, 'Meta status/pricing webhook must record usage event');
    assert.strictEqual(metaPricingEvent.tenant_slug, 'salon-a');
    assert.strictEqual(metaPricingEvent.pricing_category, 'utility');
    assert.strictEqual(metaPricingEvent.billable, true);

    // 5f. Ambiguous phone_number_id collision (two tenants with same ID) -> fail closed
    db.state.tenants['salon-dup'] = {
      tenant_slug: 'salon-dup',
      config_data: {
        whatsappApi: { enabled: true, provider: 'whatsapp_business', phoneNumberId: '111000111', token: encTokB },
      },
    };
    const ambigPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '111000111' },
                messages: [{ id: 'wamid.in.ambig', from: '966559998877', type: 'text', text: { body: 'hello' } }],
              },
            },
          ],
        },
      ],
    });
    const ambigRes = await inboundMod.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMeta(ambigPayload, process.env.WHATSAPP_APP_SECRET),
        },
        body: ambigPayload,
      })
    );
    assert.strictEqual(ambigRes.body.processed, 0, 'Ambiguous phone_number_id collision must fail closed');
    delete db.state.tenants['salon-dup'];
    console.log('✓ 5. Webhook signature, mismatch, no-fallback, dedup, pricing attribution, and collision rejection');

    // -------------------------------------------------------------------------
    // 6. CRM isolation (inbox, templates, super-admin audit)
    // -------------------------------------------------------------------------
    const crmMod = loadTsModule('mkn-theme/src/lib/mken/whatsapp-crm.ts', {
      '@/lib/mken/tenant': tenantMock,
      '@/lib/mken/tenant-secrets': secrets,
      '@/lib/mken/whatsapp': whatsappMod,
    });

    const delCross = await crmMod.deleteMerchantTemplate('salon-a', 'tpl-b-1');
    assert.strictEqual(delCross.deleted, false, 'Tenant A cannot delete Tenant B template');
    assert.strictEqual(db.state.templates.some((t) => t.id === 'tpl-b-1'), true);

    const threadsB = await crmMod.fetchMerchantInboxThreads('salon-b');
    assert.strictEqual(
      threadsB.threads.some((t) => t.phone === '966550001122'),
      false,
      'Tenant B inbox must never include Tenant A contacts'
    );

    await isolation.recordWhatsappAdminAudit(
      db,
      { role: 'super', email: 'super@mken.live', userId: 'u-super' },
      'salon-a',
      'read_inbox',
      'whatsapp_inbox'
    );
    assert.strictEqual(db.state.audit.length, 1, 'Super-admin access must be audited');
    assert.strictEqual(db.state.audit[0].tenant_slug, 'salon-a');
    console.log('✓ 6. CRM template/inbox isolation and super-admin audit logging');

    console.log('\nALL WHATSAPP MERCHANT ISOLATION TESTS PASSED');
  } finally {
    if (prevEncKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prevEncKey;
    if (prevAppSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevAppSecret;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    global.fetch = prevFetch;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
