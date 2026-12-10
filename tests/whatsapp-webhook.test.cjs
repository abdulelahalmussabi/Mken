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
