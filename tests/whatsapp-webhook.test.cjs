'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const { createRequire } = require('module');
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
    if (id.startsWith('@/')) {
      const target = path.join(ROOT, 'mkn-theme', 'src', id.slice(2));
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

function mockNodeReq(method, url, bodyStr, headers = {}) {
  const req = new EventEmitter();
  const parsed = new URL(url, 'https://www.mken.live');
  req.method = method;
  req.url = parsed.pathname + parsed.search;
  req.query = Object.fromEntries(parsed.searchParams.entries());
  req.headers = headers;
  process.nextTick(() => {
    if (bodyStr) req.emit('data', Buffer.from(bodyStr, 'utf8'));
    req.emit('end');
  });
  return req;
}

function mockNodeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    send(d) { this.body = d; return this; },
  };
}

function signMeta(rawBody, appSecret) {
  return 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
}

function signTwilio(fullUrl, params, authToken) {
  let dataStr = fullUrl;
  for (const key of Object.keys(params).sort()) {
    dataStr += key + String(params[key] ?? '');
  }
  return crypto.createHmac('sha1', authToken).update(dataStr).digest('base64');
}

function loadLegacyHandlerWithMocks(mocks) {
  const fullPath = path.join(ROOT, 'mkn-theme/src/server/platform/_lib/handlers/whatsapp-webhook.js');
  const src = fs.readFileSync(fullPath, 'utf8');
  const baseRequire = createRequire(fullPath);
  const mod = { exports: {} };
  const localRequire = (id) => {
    if (mocks && Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    return baseRequire(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', src);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function createMockSupabase(tenantsBySlug) {
  const dedupKeys = new Set();
  const dedupInserts = [];
  const logInserts = [];

  const supabase = {
    dedupInserts,
    logInserts,
    from(table) {
      if (table === 'mken_saas_clients') {
        const filters = {};
        const builder = {
          select() { return builder; },
          eq(col, val) { filters[col] = val; return builder; },
          async maybeSingle() {
            const row = tenantsBySlug[filters.tenant_slug] || null;
            return { data: row, error: null };
          },
        };
        return builder;
      }

      if (table === 'mken_whatsapp_inbound_dedup') {
        return {
          async insert(row) {
            const key = `${row.provider}:${row.message_id}`;
            if (dedupKeys.has(key)) {
              return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
            }
            dedupKeys.add(key);
            dedupInserts.push(row);
            return { data: row, error: null };
          },
        };
      }

      if (table === 'mken_whatsapp_logs') {
        const builder = {
          select() { return builder; },
          eq() { return builder; },
          not() { return builder; },
          order() { return builder; },
          limit() { return builder; },
          async maybeSingle() { return { data: null, error: null }; },
          then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
          async insert(row) {
            logInserts.push(row);
            return { data: row, error: null };
          },
        };
        return builder;
      }

      const emptyBuilder = {
        select() { return emptyBuilder; },
        eq() { return emptyBuilder; },
        in() { return emptyBuilder; },
        not() { return emptyBuilder; },
        order() { return emptyBuilder; },
        limit() { return emptyBuilder; },
        async maybeSingle() { return { data: null, error: null }; },
        then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
      };
      return emptyBuilder;
    },
  };

  return supabase;
}

function buildMetaTextChange(phoneNumberId, fromPhone, messageId, bodyText) {
  return {
    field: 'messages',
    value: {
      messaging_product: 'whatsapp',
      metadata: {
        display_phone_number: '966500000000',
        phone_number_id: phoneNumberId,
      },
      messages: [
        {
          from: fromPhone,
          id: messageId,
          timestamp: '1700000000',
          type: 'text',
          text: { body: bodyText },
        },
      ],
    },
  };
}

async function run() {
  // 1. Ensure hardcoded default verify token is gone and callback URI avoids 308 apex redirect.
  const inboundSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/lib/mken/whatsapp-inbound.ts'), 'utf8');
  const legacySrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/server/platform/_lib/handlers/whatsapp-webhook.js'), 'utf8');
  const waSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/lib/mken/whatsapp.ts'), 'utf8');

  assert.ok(!inboundSrc.includes('mken_verify_token_2026'), 'inbound TS must not contain default verify token');
  assert.ok(!legacySrc.includes('mken_verify_token_2026'), 'legacy JS webhook must not contain default verify token');
  assert.ok(waSrc.includes('https://www.mken.live/api/whatsapp-webhook'), 'callback URL must use canonical www host');
  assert.ok(!waSrc.includes('https://mken.live/api/whatsapp-webhook'), 'callback URL must not point to 308 apex host');

  const inbound = loadTsModule('mkn-theme/src/lib/mken/whatsapp-inbound.ts', {
    'next/server': { NextResponse: MockNextResponse },
    '@/lib/mken/appointments': { createPublicAppointment: async () => ({}) },
    '@/lib/mken/review-funnel': { handleReviewRatingReply: async () => ({ handled: false }) },
    '@/lib/mken/slots': { listOpenSlots: async () => [] },
    '@/lib/mken/tenant': { fetchTenantRow: async () => null, getServiceRoleDb: () => null, TENANT_TABLE: 'mken_saas_clients' },
    '@/lib/mken/tenant-secrets': { decryptTenantSecret: (v) => (typeof v === 'string' ? v : '') },
    '@/lib/mken/whatsapp-ai-agent': { generateAIReply: async () => '', resolveSiteDomain: async () => 'www.mken.live' },
    '@/lib/mken/whatsapp-canned-replies': { matchCannedReply: () => null },
    '@/lib/mken/whatsapp': {
      logInboundWhatsapp: async () => {},
      normalizeWaPhone: (p) => p,
      sendOutboundWhatsapp: async () => {},
      whatsappApiIsReady: () => false,
    },
  });

  const legacyHandler = require('../mkn-theme/src/server/platform/_lib/handlers/whatsapp-webhook.js');

  const prevVerify = process.env.WHATSAPP_VERIFY_TOKEN;
  const prevSecret = process.env.WHATSAPP_APP_SECRET;
  const metaBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });

  try {
    // 2. GET verification fails closed when WHATSAPP_VERIFY_TOKEN is unset.
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    const unconfiguredTs = inbound.whatsappVerifyResponse(
      new Request('https://www.mken.live/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=mken_verify_token_2026&hub.challenge=123')
    );
    assert.strictEqual(unconfiguredTs.status, 500);

    const legacyUnconfiguredRes = mockNodeRes();
    await legacyHandler(
      mockNodeReq('GET', '/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=mken_verify_token_2026&hub.challenge=123'),
      legacyUnconfiguredRes
    );
    assert.strictEqual(legacyUnconfiguredRes.statusCode, 500);

    // 3. GET verification rejects mismatch and accepts exact token.
    process.env.WHATSAPP_VERIFY_TOKEN = 'random_verify_tok_' + crypto.randomBytes(6).toString('hex');
    const badTs = inbound.whatsappVerifyResponse(
      new Request('https://www.mken.live/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=ch1')
    );
    assert.strictEqual(badTs.status, 403);

    const goodTs = inbound.whatsappVerifyResponse(
      new Request(`https://www.mken.live/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=${process.env.WHATSAPP_VERIFY_TOKEN}&hub.challenge=ch_ok`)
    );
    assert.strictEqual(goodTs.status, 200);
    assert.strictEqual(goodTs.body, 'ch_ok');

    // 4. POST Meta payload fails closed without WHATSAPP_APP_SECRET or without valid HMAC signature.
    delete process.env.WHATSAPP_APP_SECRET;
    const noSecretTs = await inbound.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: metaBody,
      })
    );
    assert.strictEqual(noSecretTs.status, 500);

    const noSecretLegacyRes = mockNodeRes();
    await legacyHandler(
      mockNodeReq('POST', '/api/whatsapp-webhook', metaBody, { 'content-type': 'application/json' }),
      noSecretLegacyRes
    );
    assert.strictEqual(noSecretLegacyRes.statusCode, 500);

    process.env.WHATSAPP_APP_SECRET = 'meta_secret_' + crypto.randomBytes(12).toString('hex');

    // Missing x-hub-signature-256 must be rejected with 403 (never bypassed).
    const missingSigTs = await inbound.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: metaBody,
      })
    );
    assert.strictEqual(missingSigTs.status, 403);

    const missingSigLegacyRes = mockNodeRes();
    await legacyHandler(
      mockNodeReq('POST', '/api/whatsapp-webhook', metaBody, { 'content-type': 'application/json' }),
      missingSigLegacyRes
    );
    assert.strictEqual(missingSigLegacyRes.statusCode, 403);

    // Invalid signature rejected with 403.
    const badSigTs = await inbound.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
        body: metaBody,
      })
    );
    assert.strictEqual(badSigTs.status, 403);

    // Valid signature passes signature gate and reaches downstream DB check (mocked null -> 500 Supabase missing).
    const validSig = signMeta(metaBody, process.env.WHATSAPP_APP_SECRET);
    const validSigTs = await inbound.handleWhatsappInbound(
      new Request('https://www.mken.live/api/whatsapp-webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': validSig },
        body: metaBody,
      })
    );
    assert.strictEqual(validSigTs.status, 500);
    assert.strictEqual(validSigTs.body.error, 'Supabase credentials missing');

    // 5. Tenant isolation, multi-entry/multi-change processing, and Twilio fail-closed checks (no network, no real secrets).
    const mockSupabase = createMockSupabase({
      tenantA: {
        phone: '966500000001',
        config_data: {
          brand: { name: 'Tenant A' },
          whatsappApi: {
            enabled: true,
            provider: 'whatsapp_business',
            phoneNumberId: '100000000000001',
            token: 'mock-meta-access-token-a',
          },
        },
      },
      tenantB: {
        phone: '966500000002',
        config_data: {
          brand: { name: 'Tenant B' },
          whatsappApi: {
            enabled: true,
            provider: 'whatsapp_business',
            phoneNumberId: '200000000000002',
            token: 'mock-meta-access-token-b',
          },
        },
      },
      twilioNoToken: {
        phone: '966500000003',
        config_data: {
          brand: { name: 'Twilio Tenant' },
          whatsappApi: {
            enabled: true,
            provider: 'twilio',
            accountSid: 'AC00000000000000000000000000000000',
            fromNumber: '+15550001111',
            token: '',
          },
        },
      },
      twilioWithToken: {
        phone: '966500000005',
        config_data: {
          brand: { name: 'Twilio Signed Tenant' },
          whatsappApi: {
            enabled: true,
            provider: 'twilio',
            accountSid: 'AC00000000000000000000000000000001',
            fromNumber: '+15550002222',
            token: 'twilio_test_auth_token_123',
          },
        },
      },
    });

    const outboundCalls = [];
    const origFetch = global.fetch;
    global.fetch = async (url, options) => {
      outboundCalls.push({ url, options });
      return {
        ok: true,
        status: 200,
        async json() { return { messages: [{ id: 'wamid.out.mock' }] }; },
        async text() { return 'ok'; },
      };
    };

    try {
      const mockedLegacyHandler = loadLegacyHandlerWithMocks({
        '@supabase/supabase-js': { createClient: () => mockSupabase },
        '../supabase-env': {
          getSupabaseUrl: () => 'http://localhost.invalid',
          getSupabaseServiceKey: () => 'test-mock-service-role',
        },
        '../whatsapp-ai-agent': {
          generateAIReply: async (text) => `Reply to: ${text}`,
          resolveSiteDomain: () => 'example.test',
        },
        '../whatsapp-canned-replies': { matchCannedReply: () => null },
        '../activity-router': {
          detectActivity: () => null,
          detectOutOfScopeActivity: () => null,
          KEYWORDS: {},
        },
        '../handoff-engine': {
          getOrCreateSession: async () => null,
          isHandoffRequested: () => false,
        },
        '../review-funnel': { handleRatingReply: async () => null },
        '../whatsapp-booking-tools': {},
        '../cst-time-guard': {
          isOptOutIntent: () => false,
          isOptInIntent: () => false,
        },
        '../tenant-secrets': {
          decryptTenantSecret: (val) => (typeof val === 'string' ? val : ''),
        },
      });

      // 5a. Signed payload for tenant A's phone_number_id sent to ?tenant=tenantB is ignored (200, no reply, no PII in warn).
      const mismatchMsgBody = 'CONFIDENTIAL_CUSTOMER_MESSAGE_42';
      const mismatchPhone = '966511112222';
      const mismatchPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-a',
            changes: [
              buildMetaTextChange('100000000000001', mismatchPhone, 'wamid.mismatch.1', mismatchMsgBody),
            ],
          },
        ],
      });
      const mismatchSig = signMeta(mismatchPayload, process.env.WHATSAPP_APP_SECRET);

      const capturedWarns = [];
      const origWarn = console.warn;
      console.warn = (...args) => {
        capturedWarns.push(args.map((a) => String(a)).join(' '));
      };
      let mismatchRes;
      try {
        mismatchRes = mockNodeRes();
        await mockedLegacyHandler(
          mockNodeReq('POST', '/api/whatsapp-webhook?tenant=tenantB', mismatchPayload, {
            'content-type': 'application/json',
            'x-hub-signature-256': mismatchSig,
          }),
          mismatchRes
        );
      } finally {
        console.warn = origWarn;
      }

      assert.strictEqual(mismatchRes.statusCode, 200, 'mismatched tenant must still return 200 to Meta');
      assert.strictEqual(mismatchRes.body.status, 'ignored');
      assert.strictEqual(outboundCalls.length, 0, 'mismatched tenant must not send any reply');
      assert.strictEqual(mockSupabase.dedupInserts.length, 0, 'mismatched tenant must not record dedup');
      assert.strictEqual(mockSupabase.logInserts.length, 0, 'mismatched tenant must not log inbound message');
      assert.ok(capturedWarns.length >= 1, 'mismatched tenant must log a warning');
      for (const w of capturedWarns) {
        assert.ok(!w.includes(mismatchMsgBody), 'warning must not leak message content');
        assert.ok(!w.includes(mismatchPhone), 'warning must not leak phone number');
      }

      // 5b. Matching tenant is processed.
      const matchPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-a',
            changes: [
              buildMetaTextChange('100000000000001', '966533334444', 'wamid.match.1', 'Hello Tenant A'),
            ],
          },
        ],
      });
      const matchSig = signMeta(matchPayload, process.env.WHATSAPP_APP_SECRET);
      const matchRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=tenantA', matchPayload, {
          'content-type': 'application/json',
          'x-hub-signature-256': matchSig,
        }),
        matchRes
      );
      assert.strictEqual(matchRes.statusCode, 200);
      assert.strictEqual(matchRes.body.status, 'success');
      assert.strictEqual(outboundCalls.length, 1, 'matching tenant must send 1 outbound reply');
      assert.ok(outboundCalls[0].url.includes('/100000000000001/messages'));
      assert.strictEqual(mockSupabase.dedupInserts.length, 1);
      assert.strictEqual(mockSupabase.dedupInserts[0].message_id, 'wamid.match.1');

      // 5c. Payload with 2 entries / 2 changes processes both (and dedup prevents reprocessing on replay).
      const multiPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-b-1',
            changes: [
              buildMetaTextChange('200000000000002', '966544445555', 'wamid.multi.1', 'First entry message'),
            ],
          },
          {
            id: 'waba-b-2',
            changes: [
              buildMetaTextChange('200000000000002', '966566667777', 'wamid.multi.2', 'Second entry message'),
            ],
          },
        ],
      });
      const multiSig = signMeta(multiPayload, process.env.WHATSAPP_APP_SECRET);
      const multiRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=tenantB', multiPayload, {
          'content-type': 'application/json',
          'x-hub-signature-256': multiSig,
        }),
        multiRes
      );
      assert.strictEqual(multiRes.statusCode, 200);
      assert.strictEqual(multiRes.body.status, 'success');
      assert.strictEqual(multiRes.body.processed, 2);
      assert.strictEqual(multiRes.body.total, 2);
      assert.strictEqual(outboundCalls.length, 3, 'both messages across 2 entries/changes must trigger replies');
      assert.ok(outboundCalls[1].url.includes('/200000000000002/messages'));
      assert.ok(outboundCalls[2].url.includes('/200000000000002/messages'));
      assert.strictEqual(mockSupabase.dedupInserts.length, 3);
      assert.deepStrictEqual(
        mockSupabase.dedupInserts.slice(1).map((r) => r.message_id),
        ['wamid.multi.1', 'wamid.multi.2']
      );

      // Replay of the same 2-entry payload must be deduplicated (0 new replies).
      const replayRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=tenantB', multiPayload, {
          'content-type': 'application/json',
          'x-hub-signature-256': multiSig,
        }),
        replayRes
      );
      assert.strictEqual(replayRes.statusCode, 200);
      assert.strictEqual(replayRes.body.status, 'ignored');
      assert.strictEqual(replayRes.body.processed, 0);
      assert.strictEqual(outboundCalls.length, 3, 'replayed message ids must be deduplicated');

      // 5d. Twilio without configured auth token returns 403 instead of bypassing signature check.
      const twilioBody = 'From=whatsapp%3A%2B966577778888&Body=Hello+Twilio&MessageSid=SM00000000000000000000000000000001';
      const twilioRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=twilioNoToken', twilioBody, {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'www.mken.live',
        }),
        twilioRes
      );
      assert.strictEqual(twilioRes.statusCode, 403, 'Twilio without token must fail closed with 403');
      assert.strictEqual(outboundCalls.length, 3, 'rejected Twilio request must not send any reply');

      // 5e. Twilio with valid token passes with valid signature and rejects invalid signature.
      const twilioValidParams = {
        From: 'whatsapp:+966577779999',
        Body: 'Hello Signed Twilio',
        MessageSid: 'SM00000000000000000000000000000009',
      };
      const twilioValidBody = new URLSearchParams(twilioValidParams).toString();
      const twilioValidUrl = 'https://www.mken.live/api/whatsapp-webhook?tenant=twilioWithToken';
      const twilioBadSigRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=twilioWithToken', twilioValidBody, {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'www.mken.live',
          'x-twilio-signature': 'invalid-sig',
        }),
        twilioBadSigRes
      );
      assert.strictEqual(twilioBadSigRes.statusCode, 403, 'Twilio with invalid signature must return 403');
      assert.strictEqual(outboundCalls.length, 3);

      const twilioGoodSig = signTwilio(twilioValidUrl, twilioValidParams, 'twilio_test_auth_token_123');
      const twilioGoodRes = mockNodeRes();
      await mockedLegacyHandler(
        mockNodeReq('POST', '/api/whatsapp-webhook?tenant=twilioWithToken', twilioValidBody, {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'www.mken.live',
          'x-twilio-signature': twilioGoodSig,
        }),
        twilioGoodRes
      );
      assert.strictEqual(twilioGoodRes.statusCode, 200, 'Twilio with valid token and signature must pass');
      assert.strictEqual(twilioGoodRes.body.status, 'success');
      assert.strictEqual(outboundCalls.length, 4);

      // 6. Live Next.js handleWhatsappInbound (mkn-theme/src/lib/mken/whatsapp-inbound.ts) tests.
      const liveTenants = [
        {
          tenant_slug: 'default',
          phone: '966500000000',
          config_data: {
            brand: { name: 'Default Tenant' },
            whatsappApi: {
              enabled: true,
              provider: 'whatsapp_business',
              phoneNumberId: '900000000000000',
              token: 'mock-default-token',
            },
          },
        },
        {
          tenant_slug: 'tenant-a',
          phone: '966500000001',
          config_data: {
            brand: { name: 'Tenant A' },
            whatsappApi: {
              enabled: true,
              provider: 'whatsapp_business',
              phoneNumberId: '100000000000001',
              token: 'mock-token-a',
            },
          },
        },
        {
          tenant_slug: 'tenant-b',
          phone: '966500000002',
          config_data: {
            brand: { name: 'Tenant B' },
            whatsappApi: {
              enabled: true,
              provider: 'whatsapp_business',
              instanceId: '200000000000002',
              token: 'mock-token-b',
            },
          },
        },
        {
          tenant_slug: 'tenant-disabled',
          phone: '966500000004',
          config_data: {
            brand: { name: 'Disabled Tenant' },
            whatsappApi: {
              enabled: false,
              provider: 'whatsapp_business',
              phoneNumberId: '400000000000004',
              token: 'mock-token-disabled',
            },
          },
        },
        {
          tenant_slug: 'twilio-no-token',
          phone: '966500000003',
          config_data: {
            brand: { name: 'Twilio Tenant' },
            whatsappApi: {
              enabled: true,
              provider: 'twilio',
              accountSid: 'AC00000000000000000000000000000000',
              fromNumber: '+15550001111',
              token: '',
            },
          },
        },
        {
          tenant_slug: 'twilio-with-token',
          phone: '966500000005',
          config_data: {
            brand: { name: 'Twilio Signed Tenant' },
            whatsappApi: {
              enabled: true,
              provider: 'twilio',
              accountSid: 'AC00000000000000000000000000000001',
              fromNumber: '+15550002222',
              token: 'live_twilio_auth_token_456',
            },
          },
        },
      ];

      const liveInboundLogs = [];
      const liveOutboundReplies = [];
      const liveDedupKeys = new Set();
      const liveDedupInserts = [];
      let liveDedupForcedError = null;
      const liveDb = {
        from(table) {
          if (table === 'mken_saas_clients') {
            return {
              select: async () => ({ data: liveTenants, error: null }),
            };
          }
          if (table === 'mken_whatsapp_inbound_dedup') {
            return {
              async insert(row) {
                if (liveDedupForcedError) {
                  return { error: liveDedupForcedError };
                }
                const key = `${row.provider}:${row.message_id}`;
                if (liveDedupKeys.has(key)) {
                  return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
                }
                liveDedupKeys.add(key);
                liveDedupInserts.push(row);
                return { data: row, error: null };
              },
            };
          }
          const emptyBuilder = {
            select() { return emptyBuilder; },
            eq() { return emptyBuilder; },
            in() { return emptyBuilder; },
            order() { return emptyBuilder; },
            limit() { return emptyBuilder; },
            upsert: async () => ({ error: null }),
            then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
          };
          return emptyBuilder;
        },
      };

      const liveInbound = loadTsModule('mkn-theme/src/lib/mken/whatsapp-inbound.ts', {
        'next/server': { NextResponse: MockNextResponse },
        '@/lib/mken/appointments': { createPublicAppointment: async () => ({}) },
        '@/lib/mken/review-funnel': { handleReviewRatingReply: async () => ({ handled: false }) },
        '@/lib/mken/slots': { listOpenSlots: async () => [] },
        '@/lib/mken/tenant': {
          TENANT_TABLE: 'mken_saas_clients',
          getServiceRoleDb: () => liveDb,
          fetchTenantRow: async (slug) => liveTenants.find((t) => t.tenant_slug === slug) || null,
        },
        '@/lib/mken/tenant-secrets': {
          decryptTenantSecret: (v) => (typeof v === 'string' ? v : ''),
        },
        '@/lib/mken/whatsapp-ai-agent': {
          generateAIReply: async (text, _config, tenantSlug) => {
            if (text === 'TRIGGER_FAIL') {
              throw new Error('simulated AI failure');
            }
            return `[${tenantSlug}] Reply to: ${text}`;
          },
          resolveSiteDomain: () => 'www.mken.live',
        },
        '@/lib/mken/whatsapp-canned-replies': { matchCannedReply: () => null },
        '@/lib/mken/whatsapp': {
          isWhatsappOptInMessage: () => false,
          isWhatsappOptOutMessage: () => false,
          logInboundWhatsapp: async (tenantSlug, phone, body, provider) => {
            liveInboundLogs.push({ tenantSlug, phone, body, provider });
          },
          normalizeWaPhone: (p) => String(p || '').replace(/\D/g, ''),
          sendOutboundWhatsapp: async (tenantSlug, phone, text) => {
            liveOutboundReplies.push({ tenantSlug, phone, text });
            return { ok: true };
          },
          whatsappApiIsReady: (raw) => Boolean(raw && raw.enabled === true && raw.provider && raw.provider !== 'none'),
        },
      });

      // 6a. Mismatch phone_number_id (unknown, disabled, OR another active tenant's phone_number_id sent to ?tenant=tenant-a)
      // must be ignored with 200, no logs, no reply, and no PII in warnings.
      const liveMismatchBodyText = 'CONFIDENTIAL_LIVE_MSG_99';
      const liveMismatchPhone = '966511119999';
      for (const unmatchedPhoneId of ['777777777777777', '400000000000004', '200000000000002']) {
        const liveMismatchPayload = JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'waba-unmatched',
              changes: [
                buildMetaTextChange(unmatchedPhoneId, liveMismatchPhone, 'wamid.live.mismatch', liveMismatchBodyText),
              ],
            },
          ],
        });
        const liveMismatchSig = signMeta(liveMismatchPayload, process.env.WHATSAPP_APP_SECRET);

        const liveWarns = [];
        const prevWarn = console.warn;
        console.warn = (...args) => {
          liveWarns.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
        };
        let liveMismatchRes;
        try {
          liveMismatchRes = await liveInbound.handleWhatsappInbound(
            new Request('https://www.mken.live/api/whatsapp-webhook?tenant=tenant-a', {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-hub-signature-256': liveMismatchSig,
              },
              body: liveMismatchPayload,
            })
          );
        } finally {
          console.warn = prevWarn;
        }

        assert.strictEqual(liveMismatchRes.status, 200, 'live mismatch must return 200');
        assert.strictEqual(liveMismatchRes.body.status, 'ignored');
        assert.strictEqual(liveInboundLogs.length, 0, 'live mismatch must not log inbound');
        assert.strictEqual(liveOutboundReplies.length, 0, 'live mismatch must not send reply');
        assert.ok(liveWarns.length >= 1, 'live mismatch must log warning');
        for (const w of liveWarns) {
          assert.ok(!w.includes(liveMismatchPhone), 'live mismatch warning must not leak phone number');
          assert.ok(!w.includes(liveMismatchBodyText), 'live mismatch warning must not leak message text');
          assert.ok(!w.includes(unmatchedPhoneId), 'live mismatch warning must log tenant slug only');
        }
      }

      // 6b. Match phone_number_id (both phoneNumberId and whatsapp_business instanceId fallback) is processed.
      const liveMatchPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-a',
            changes: [
              buildMetaTextChange('100000000000001', '966522223333', 'wamid.live.match.a', 'Hello Live A'),
            ],
          },
        ],
      });
      const liveMatchRes = await liveInbound.handleWhatsappInbound(
        new Request('https://www.mken.live/api/whatsapp-webhook', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signMeta(liveMatchPayload, process.env.WHATSAPP_APP_SECRET),
          },
          body: liveMatchPayload,
        })
      );
      assert.strictEqual(liveMatchRes.status, 200);
      assert.strictEqual(liveMatchRes.body.status, 'success');
      assert.strictEqual(liveMatchRes.body.processed, 1);
      assert.strictEqual(liveOutboundReplies.length, 1);
      assert.strictEqual(liveOutboundReplies[0].tenantSlug, 'tenant-a');
      assert.strictEqual(liveOutboundReplies[0].text, '[tenant-a] Reply to: Hello Live A');

      // 6c. Multi-entry / multi-change / multi-message (including instanceId fallback, interactive button reply,
      // and sequential error isolation where one failing message does not drop the others).
      const liveMultiPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-multi-1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '966500000001', phone_number_id: '100000000000001' },
                  messages: [
                    { from: '966533331111', id: 'wamid.m.1', type: 'text', text: { body: 'TRIGGER_FAIL' } },
                    {
                      from: '966533332222',
                      id: 'wamid.m.2',
                      type: 'interactive',
                      interactive: { button_reply: { id: 'btn_book', title: 'Book Now' } },
                    },
                  ],
                },
              },
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '966500000001', phone_number_id: '100000000000001' },
                  statuses: [{ id: 'wamid.status.1', status: 'delivered' }],
                },
              },
            ],
          },
          {
            id: 'waba-multi-2',
            changes: [
              buildMetaTextChange('200000000000002', '966544441111', 'wamid.m.3', 'Hello Tenant B via instanceId'),
            ],
          },
        ],
      });

      const prevErr = console.error;
      const multiErrors = [];
      console.error = (...args) => {
        multiErrors.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
      };
      let liveMultiRes;
      try {
        liveMultiRes = await liveInbound.handleWhatsappInbound(
          new Request('https://www.mken.live/api/whatsapp-webhook', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-hub-signature-256': signMeta(liveMultiPayload, process.env.WHATSAPP_APP_SECRET),
            },
            body: liveMultiPayload,
          })
        );
      } finally {
        console.error = prevErr;
      }

      assert.strictEqual(liveMultiRes.status, 200);
      assert.strictEqual(liveMultiRes.body.status, 'success');
      assert.strictEqual(liveMultiRes.body.processed, 2, '2 non-failing messages must succeed');
      assert.strictEqual(liveMultiRes.body.total, 3, '3 total messages attempted');
      assert.strictEqual(liveMultiRes.body.failed, 1, '1 failing message recorded without dropping others');
      assert.strictEqual(liveOutboundReplies.length, 3);
      assert.strictEqual(liveOutboundReplies[1].tenantSlug, 'tenant-a');
      assert.strictEqual(liveOutboundReplies[1].text, '[tenant-a] Reply to: Book Now');
      assert.strictEqual(liveOutboundReplies[2].tenantSlug, 'tenant-b');
      assert.strictEqual(liveOutboundReplies[2].text, '[tenant-b] Reply to: Hello Tenant B via instanceId');
      assert.ok(multiErrors.length >= 1, 'failing message error must be logged');
      for (const e of multiErrors) {
        assert.ok(!e.includes('966533331111'), 'error log must not leak phone number');
        assert.ok(!e.includes('TRIGGER_FAIL'), 'error log must not leak message text');
      }

      // 6c-replay. Replaying the same multi-entry payload must be deduplicated (0 new replies, 0 new inbound logs).
      const beforeReplayReplies = liveOutboundReplies.length;
      const beforeReplayLogs = liveInboundLogs.length;
      const liveReplayRes = await liveInbound.handleWhatsappInbound(
        new Request('https://www.mken.live/api/whatsapp-webhook', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signMeta(liveMultiPayload, process.env.WHATSAPP_APP_SECRET),
          },
          body: liveMultiPayload,
        })
      );
      assert.strictEqual(liveReplayRes.status, 200);
      assert.strictEqual(liveReplayRes.body.status, 'ignored');
      assert.strictEqual(liveReplayRes.body.processed, 0);
      assert.strictEqual(liveOutboundReplies.length, beforeReplayReplies, 'replayed live messages must be deduplicated');
      assert.strictEqual(liveInboundLogs.length, beforeReplayLogs, 'replayed live messages must not re-log inbound');

      // 6d. Status-only payload is ignored with 200.
      const statusOnlyPayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-status',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '966500000001', phone_number_id: '100000000000001' },
                  statuses: [{ id: 'wamid.st.only', status: 'read' }],
                },
              },
            ],
          },
        ],
      });
      const prevRepliesLen = liveOutboundReplies.length;
      const prevLogsLen = liveInboundLogs.length;
      const statusOnlyRes = await liveInbound.handleWhatsappInbound(
        new Request('https://www.mken.live/api/whatsapp-webhook', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signMeta(statusOnlyPayload, process.env.WHATSAPP_APP_SECRET),
          },
          body: statusOnlyPayload,
        })
      );
      assert.strictEqual(statusOnlyRes.status, 200);
      assert.strictEqual(statusOnlyRes.body.status, 'ignored');
      assert.strictEqual(liveOutboundReplies.length, prevRepliesLen, 'status-only must not send replies');
      assert.strictEqual(liveInboundLogs.length, prevLogsLen, 'status-only must not log inbound messages');

      // 6e. Twilio provider with no auth token fails closed with 403.
      const liveTwilioRes = await liveInbound.handleWhatsappInbound(
        new Request('https://www.mken.live/api/whatsapp-webhook?tenant=twilio-no-token', {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: 'From=whatsapp%3A%2B966577778888&Body=Hello+Twilio&MessageSid=SM00000000000000000000000000000002',
        })
      );
      assert.strictEqual(liveTwilioRes.status, 403, 'live Twilio without auth token must return 403');
      assert.strictEqual(liveOutboundReplies.length, prevRepliesLen, 'rejected live Twilio must not send replies');

      // 6f. Live Twilio with valid token rejects invalid signature (403), accepts valid signature (200), and deduplicates replay.
      const liveTwilioUrl = 'https://www.mken.live/api/whatsapp-webhook?tenant=twilio-with-token';
      const liveTwilioParams = {
        From: 'whatsapp:+966577771234',
        Body: 'Hello Live Signed Twilio',
        MessageSid: 'SM00000000000000000000000000000010',
      };
      const liveTwilioBody = new URLSearchParams(liveTwilioParams).toString();
      const liveTwilioBadSigRes = await liveInbound.handleWhatsappInbound(
        new Request(liveTwilioUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-twilio-signature': 'bad-signature',
          },
          body: liveTwilioBody,
        })
      );
      assert.strictEqual(liveTwilioBadSigRes.status, 403, 'live Twilio with bad signature must return 403');
      assert.strictEqual(liveOutboundReplies.length, prevRepliesLen);

      const liveTwilioGoodSig = signTwilio(liveTwilioUrl, liveTwilioParams, 'live_twilio_auth_token_456');
      const liveTwilioGoodRes = await liveInbound.handleWhatsappInbound(
        new Request(liveTwilioUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-twilio-signature': liveTwilioGoodSig,
          },
          body: liveTwilioBody,
        })
      );
      assert.strictEqual(liveTwilioGoodRes.status, 200, 'live Twilio with valid token and signature must return 200');
      assert.strictEqual(liveTwilioGoodRes.body.status, 'success');
      assert.strictEqual(liveOutboundReplies.length, prevRepliesLen + 1);

      const liveTwilioReplayRes = await liveInbound.handleWhatsappInbound(
        new Request(liveTwilioUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-twilio-signature': liveTwilioGoodSig,
          },
          body: liveTwilioBody,
        })
      );
      assert.strictEqual(liveTwilioReplayRes.status, 200);
      assert.strictEqual(liveTwilioReplayRes.body.status, 'ignored');
      assert.strictEqual(liveOutboundReplies.length, prevRepliesLen + 1, 'replayed live Twilio MessageSid must be deduplicated');

      // 6g. Missing dedup table (non-duplicate DB error like PGRST205 / 42P01) must NOT silently pass:
      // the failure must be visibly logged via console.error without leaking PII.
      const missingTablePhone = '966588887777';
      const missingTableBody = 'SECRET_MISSING_TABLE_MSG';
      const missingTablePayload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-missing-table',
            changes: [
              buildMetaTextChange('100000000000001', missingTablePhone, 'wamid.missing.table.1', missingTableBody),
            ],
          },
        ],
      });
      const dedupErrLogs = [];
      const prevConsoleErr = console.error;
      console.error = (...args) => {
        dedupErrLogs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
      };
      liveDedupForcedError = {
        code: 'PGRST205',
        message: "Could not find the table 'public.mken_whatsapp_inbound_dedup' in the schema cache",
      };
      try {
        const missingTableRes = await liveInbound.handleWhatsappInbound(
          new Request('https://www.mken.live/api/whatsapp-webhook', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-hub-signature-256': signMeta(missingTablePayload, process.env.WHATSAPP_APP_SECRET),
            },
            body: missingTablePayload,
          })
        );
        assert.strictEqual(missingTableRes.status, 200);
      } finally {
        liveDedupForcedError = null;
        console.error = prevConsoleErr;
      }
      assert.ok(
        dedupErrLogs.some((line) => line.includes('dedup insert failed') && line.includes('PGRST205')),
        `expected visible console.error for missing dedup table, got: ${JSON.stringify(dedupErrLogs)}`
      );
      for (const line of dedupErrLogs) {
        assert.ok(!line.includes(missingTablePhone), 'dedup error log must not leak phone number');
        assert.ok(!line.includes(missingTableBody), 'dedup error log must not leak message body');
      }
    } finally {
      global.fetch = origFetch;
    }
  } finally {
    if (prevVerify === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
    else process.env.WHATSAPP_VERIFY_TOKEN = prevVerify;
    if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevSecret;
  }

  console.log('whatsapp-webhook.test.cjs passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
