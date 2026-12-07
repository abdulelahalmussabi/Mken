'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const jwt = require('../mkn-theme/node_modules/jsonwebtoken');
const forge = require('../mkn-theme/node_modules/node-forge');

const queueHandler = require('../mkn-theme/src/server/platform/queue');
const queueDay = require('../mkn-theme/src/server/platform/_lib/queue-day');
const walletHandler = require('../mkn-theme/src/server/platform/wallet/handler');
const walletStore = require('../mkn-theme/src/server/platform/wallet/store');
const walletGoogle = require('../mkn-theme/src/server/platform/wallet/google');
const walletApple = require('../mkn-theme/src/server/platform/wallet/apple');
const walletAppleWs = require('../mkn-theme/src/server/platform/wallet/apple-web-service');
const walletNotify = require('../mkn-theme/src/server/platform/wallet/notify');
const { tenantHeaders } = require('./queue-http.cjs');

function mockReqRes(options = {}) {
  const req = {
    method: options.method || 'GET',
    url: options.url || '/api/v1/queue',
    query: options.query || {},
    body: options.body || {},
    headers: options.headers || tenantHeaders(options),
    on: function () {}
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; },
    json(data) { this.body = data; return this; },
    end(data) {
      if (data !== undefined) this.body = data;
      return this;
    }
  };
  return { req, res };
}

function generateEphemeralRsaKeys() {
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  return pair;
}

function generateTestAppleCerts(passTypeId, teamId) {
  const wwdrKeys = forge.pki.rsa.generateKeyPair(2048);
  const wwdrCert = forge.pki.createCertificate();
  wwdrCert.publicKey = wwdrKeys.publicKey;
  wwdrCert.serialNumber = '01';
  wwdrCert.validity.notBefore = new Date(Date.now() - 86400000);
  wwdrCert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  const wwdrAttrs = [{ name: 'commonName', value: 'Apple Worldwide Developer Relations Test CA' }];
  wwdrCert.setSubject(wwdrAttrs);
  wwdrCert.setIssuer(wwdrAttrs);
  wwdrCert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  wwdrCert.sign(wwdrKeys.privateKey, forge.md.sha256.create());

  const passKeys = forge.pki.rsa.generateKeyPair(2048);
  const passCert = forge.pki.createCertificate();
  passCert.publicKey = passKeys.publicKey;
  passCert.serialNumber = '02';
  passCert.validity.notBefore = new Date(Date.now() - 86400000);
  passCert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  passCert.setSubject([
    { name: 'commonName', value: 'Pass Type ID: ' + passTypeId },
    { name: 'organizationalUnitName', value: teamId },
    { name: 'organizationName', value: 'Mken Test' }
  ]);
  passCert.setIssuer(wwdrAttrs);
  passCert.sign(wwdrKeys.privateKey, forge.md.sha256.create());

  return {
    wwdr: forge.pki.certificateToPem(wwdrCert),
    signerCert: forge.pki.certificateToPem(passCert),
    signerKey: forge.pki.privateKeyToPem(passKeys.privateKey)
  };
}

function listZipFileNames(zipBuf) {
  // Parse ZIP local file headers (0x04034b50) without external libraries
  const names = [];
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break;
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameStart = offset + 30;
    names.push(zipBuf.toString('utf8', nameStart, nameStart + nameLen));
    offset = nameStart + nameLen + extraLen + compSize;
  }
  return names;
}

async function runTests() {
  console.log('====================================================');
  console.log('🎟️ اختبارات بطاقات المحفظة الرقمية (Google + Apple Wallet)');
  console.log('====================================================\n');

  const prevEnv = {
    WALLET_PASSES_ENABLED: process.env.WALLET_PASSES_ENABLED,
    WALLET_AUTH_SECRET: process.env.WALLET_AUTH_SECRET,
    WALLET_BASE_URL: process.env.WALLET_BASE_URL,
    GOOGLE_WALLET_ISSUER_ID: process.env.GOOGLE_WALLET_ISSUER_ID,
    GOOGLE_WALLET_SA_EMAIL: process.env.GOOGLE_WALLET_SA_EMAIL,
    GOOGLE_WALLET_SA_PRIVATE_KEY: process.env.GOOGLE_WALLET_SA_PRIVATE_KEY,
    APPLE_PASS_TYPE_ID: process.env.APPLE_PASS_TYPE_ID,
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    APPLE_PASS_CERT_PEM_B64: process.env.APPLE_PASS_CERT_PEM_B64,
    APPLE_PASS_KEY_PEM_B64: process.env.APPLE_PASS_KEY_PEM_B64,
    APPLE_WWDR_PEM_B64: process.env.APPLE_WWDR_PEM_B64
  };

  try {
    walletStore._resetMemoryForTests();
    walletGoogle._clearClassCacheForTests();
    queueDay.setNowForTests(null);
    walletNotify.setTransportOverridesForTests({
      authClient: {
        getAccessToken: async function () {
          const key = process.env.GOOGLE_WALLET_SA_PRIVATE_KEY || '';
          if (!key.includes('BEGIN PRIVATE KEY')) {
            throw new Error('Offline test auth error: invalid private key');
          }
          return 'offline-test-access-token';
        }
      },
      fetchImpl: async function () {
        return { ok: true, status: 200, json: async function () { return {}; } };
      },
      http2Impl: {
        connect: function () {
          const client = new EventEmitter();
          client.close = function () {};
          client.request = function () {
            const s = new EventEmitter();
            s.setEncoding = function () {};
            s.end = function () {
              process.nextTick(function () {
                s.emit('response', { ':status': 200 });
                s.emit('end');
              });
            };
            return s;
          };
          return client;
        }
      }
    });

    const rsaKeys = generateEphemeralRsaKeys();
    const passTypeId = 'pass.live.mken.test';
    const teamId = 'MKEN123456';
    const appleCerts = generateTestAppleCerts(passTypeId, teamId);

    const tenantA = 'walleta' + Date.now();
    const tenantB = 'walletb' + Date.now();
    const piiName = 'سارة القحطاني';
    const piiPhone = '0559876543';

    // ------------------------------------------------------------------
    // 1. تعطيل الميزة عند WALLET_PASSES_ENABLED != 'true'
    // ------------------------------------------------------------------
    console.log('1️⃣ التحقق من تعطيل الميزة بالكامل عند flag=false...');
    delete process.env.WALLET_PASSES_ENABLED;

    let call = mockReqRes({
      method: 'POST',
      staff: false,
      query: { action: 'join-queue', tenant: tenantA },
      body: { queueId: 'q-cs-' + tenantA, customerName: piiName, customerPhone: piiPhone }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.strictEqual(call.res.body.wallet_passes_enabled, false);
    const ticketA = call.res.body.tickets[0];
    const tokenA = call.res.body.sessionToken;

    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/google/save?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 404, 'google/save must return 404 when flag=false');

    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/pass?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 404, 'apple/pass must return 404 when flag=false');

    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/dev1/registrations/${passTypeId}/${ticketA.id}`,
      body: { pushToken: 'pt_1' }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 404, 'Apple web service must return 404 when flag=false');

    // UI default hidden check
    const queueHtml = fs.readFileSync(path.join(__dirname, '../mkn-theme/public/queue.html'), 'utf8');
    assert.ok(queueHtml.includes('id="walletPassActionsCard"') && queueHtml.includes('display: none'));
    assert.ok(queueHtml.includes('إضافة إلى Google Wallet') && queueHtml.includes('إضافة إلى Apple Wallet'));
    console.log('   ✅ عند flag=false: جميع المسارات ترجع 404 والأزرار مخفية.\n');

    // ------------------------------------------------------------------
    // 2. بوابة الاشتراك المدفوع للمنشأة (Paid Add-on Entitlement Gate)
    // ------------------------------------------------------------------
    console.log('2️⃣ اختبار بوابة الاشتراك المدفوع للمنشأة (tenant_entitlements)...');
    process.env.WALLET_PASSES_ENABLED = 'true';
    process.env.WALLET_AUTH_SECRET = 'test-wallet-auth-secret-32bytes-minimum';
    process.env.WALLET_BASE_URL = 'https://mken.live';
    process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000022999999';
    process.env.GOOGLE_WALLET_SA_EMAIL = 'wallet-sa@mken-test.iam.gserviceaccount.com';
    process.env.GOOGLE_WALLET_SA_PRIVATE_KEY = rsaKeys.privateKey;
    process.env.APPLE_PASS_TYPE_ID = passTypeId;
    process.env.APPLE_TEAM_ID = teamId;
    process.env.APPLE_PASS_CERT_PEM_B64 = Buffer.from(appleCerts.signerCert, 'utf8').toString('base64');
    process.env.APPLE_PASS_KEY_PEM_B64 = Buffer.from(appleCerts.signerKey, 'utf8').toString('base64');
    process.env.APPLE_WWDR_PEM_B64 = Buffer.from(appleCerts.wwdr, 'utf8').toString('base64');

    // Before tenant add-on is enabled -> status returns false, endpoints return 403
    call = mockReqRes({
      method: 'GET',
      staff: false,
      query: { action: 'get-ticket-status', tenant: tenantA, session_token: tokenA }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.strictEqual(call.res.body.wallet_passes_enabled, false);

    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/google/save?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 403);
    assert.strictEqual(call.res.body.code, 'ADDON_REQUIRED');

    // Unauthenticated staff action must be rejected 401
    call = mockReqRes({
      method: 'POST',
      staff: false,
      query: { action: 'enable-wallet-passes-addon', tenant: tenantA },
      body: { months: 12 }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 401);

    // Activate add-on as tenant staff
    call = mockReqRes({
      method: 'POST',
      staff: 'admin',
      query: { action: 'enable-wallet-passes-addon', tenant: tenantA },
      body: { months: 12 }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.strictEqual(call.res.body.wallet_passes_addon_enabled, true);
    assert.strictEqual(call.res.body.invoice.addon_type, 'wallet_passes_package');

    // Now tenantA has wallet_passes_enabled = true, while tenantB still has false
    call = mockReqRes({
      method: 'GET',
      staff: false,
      query: { action: 'get-config', tenant: tenantA }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.body.wallet_passes_enabled, true);

    call = mockReqRes({
      method: 'GET',
      staff: false,
      query: { action: 'get-config', tenant: tenantB }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.body.wallet_passes_enabled, false);
    console.log('   ✅ عزل الصلاحية المدفوعة لكل منشأة يعمل بدقة.\n');

    // ------------------------------------------------------------------
    // 3. توقيع Google Wallet JWT (RS256) ومنع تسرب PII
    // ------------------------------------------------------------------
    console.log('3️⃣ فحص توقيع Google Wallet JWT (RS256) ومنع تسرب البيانات الشخصية...');
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/google/save?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200, JSON.stringify(call.res.body));
    assert.ok(call.res.body.saveUrl.startsWith('https://pay.google.com/gp/v/save/'));

    const jwtToken = call.res.body.saveUrl.slice('https://pay.google.com/gp/v/save/'.length);
    const decodedJwt = jwt.verify(jwtToken, rsaKeys.publicKey, { algorithms: ['RS256'] });
    assert.strictEqual(decodedJwt.iss, process.env.GOOGLE_WALLET_SA_EMAIL);
    assert.strictEqual(decodedJwt.aud, 'google');
    assert.strictEqual(decodedJwt.typ, 'savetowallet');
    assert.ok(Array.isArray(decodedJwt.payload.genericObjects) && decodedJwt.payload.genericObjects.length === 1);
    assert.ok(Array.isArray(decodedJwt.payload.genericClasses) && decodedJwt.payload.genericClasses.length === 1);
    const obj = decodedJwt.payload.genericObjects[0];
    assert.strictEqual(obj.state, 'ACTIVE');
    assert.strictEqual(obj.header.defaultValue.value, ticketA.ticket_number);
    const jwtStr = JSON.stringify(decodedJwt);
    assert.ok(!jwtStr.includes(piiName), 'PII leaked into Google JWT: customer_name');
    assert.ok(!jwtStr.includes(piiPhone), 'PII leaked into Google JWT: customer_phone');
    assert.ok(!jwtStr.includes(tokenA), 'Secret leaked into Google JWT: session_token');
    console.log('   ✅ توقيع JWT RS256 صحيح الهيكل وخالٍ 100% من PII.\n');

    // ------------------------------------------------------------------
    // 4. توليد Apple .pkpass وبنية pass.json ومنع تسرب PII
    // ------------------------------------------------------------------
    console.log('4️⃣ فحص توليد Apple .pkpass وبنية pass.json وخلوها من PII...');
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/pass?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.strictEqual(call.res.headers['Content-Type'], 'application/vnd.apple.pkpass');
    assert.ok(Buffer.isBuffer(call.res.body) && call.res.body.length > 200);
    assert.strictEqual(call.res.body.readUInt32LE(0), 0x04034b50, '.pkpass must be a valid ZIP archive');

    const zipFiles = listZipFileNames(call.res.body);
    assert.ok(zipFiles.includes('pass.json'), 'pass.json missing in .pkpass');
    assert.ok(zipFiles.includes('manifest.json'), 'manifest.json missing in .pkpass');
    assert.ok(zipFiles.includes('signature'), 'signature missing in .pkpass');
    assert.ok(zipFiles.includes('icon.png'), 'icon.png missing in .pkpass');

    const passRecord = await walletStore.getWalletPassByTicket(tenantA, ticketA.id, 'apple');
    assert.ok(passRecord && passRecord.auth_token_hash);
    const expectedAuthToken = walletStore.computeAuthToken(ticketA.id, tenantA);

    const inspectedPass = walletApple.buildPassJson(
      walletStore.sanitizeTicketForWallet(ticketA, { queueName: ticketA.queue_name, position: 1, etwMinutes: 5 }, tenantA)
    );
    assert.strictEqual(inspectedPass.serialNumber, ticketA.id);
    assert.strictEqual(inspectedPass.authenticationToken, expectedAuthToken);
    assert.strictEqual(inspectedPass.webServiceURL, 'https://mken.live/api/v1/wallet/apple');
    assert.ok(inspectedPass.generic && Array.isArray(inspectedPass.generic.primaryFields));
    assert.strictEqual(inspectedPass.generic.primaryFields[0].value, ticketA.ticket_number);
    const passStr = JSON.stringify(inspectedPass);
    assert.ok(!passStr.includes(piiName), 'PII leaked into pass.json: customer_name');
    assert.ok(!passStr.includes(piiPhone), 'PII leaked into pass.json: customer_phone');
    assert.ok(!passStr.includes(tokenA), 'Secret leaked into pass.json: session_token');
    console.log('   ✅ ملف .pkpass موقّع وبنية pass.json مطابقة وخالية من PII.\n');

    // ------------------------------------------------------------------
    // 5. عزل tenants ورفض session_token الخاطئ
    // ------------------------------------------------------------------
    console.log('5️⃣ فحص عزل المستأجرين ورفض session_token غير الصحيح...');
    // Enable add-on on tenantB so we test ticket isolation rather than addon gate
    call = mockReqRes({
      method: 'POST',
      staff: 'admin',
      query: { action: 'enable-wallet-passes-addon', tenant: tenantB },
      body: {}
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);

    // Cross-tenant attempt: ticketA requested under tenantB host -> 404
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/google/save?ticket_id=${ticketA.id}&session_token=${tokenA}`,
      query: { ticket_id: ticketA.id, session_token: tokenA, tenant: tenantB }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 404, 'Cross-tenant ticket access must be blocked');

    // Wrong session_token on tenantA -> 401
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/pass?ticket_id=${ticketA.id}&session_token=wrong_tok`,
      query: { ticket_id: ticketA.id, session_token: 'wrong_tok', tenant: tenantA }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 401, 'Wrong session_token must return 401');
    console.log('   ✅ عزل المستأجرين والتحقق من session_token يعملان بدقة.\n');

    // ------------------------------------------------------------------
    // 6. بروتوكول Apple Web Service الكامل + APNs 410 cleanup
    // ------------------------------------------------------------------
    console.log('6️⃣ اختبار بروتوكول Apple Web Service (تسجيل، قائمة، جلب، 401، حذف، APNs 410)...');
    const deviceId = 'dev-iphone-1';
    const pushTok = 'apns-device-token-abc';

    // Wrong ApplePass auth -> 401
    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass wrong-secret' },
      body: { pushToken: pushTok }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 401);

    // Register -> 201
    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass ' + expectedAuthToken },
      body: { pushToken: pushTok }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 201);

    // Re-register same device -> 200
    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass ' + expectedAuthToken },
      body: { pushToken: pushTok }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);

    // List updated serials -> 200
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10' }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.deepStrictEqual(call.res.body.serialNumbers, [ticketA.id]);
    const tag1 = call.res.body.lastUpdated;
    assert.ok(tag1);

    // List with passesUpdatedSince=tag1 -> 204
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}?passesUpdatedSince=${encodeURIComponent(tag1)}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10' },
      query: { passesUpdatedSince: tag1 }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 204);

    // Fetch pass with wrong token -> 401
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/v1/passes/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass invalid' }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 401);

    // Fetch pass with valid token -> 200 .pkpass
    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/v1/passes/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass ' + expectedAuthToken }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);
    assert.strictEqual(call.res.headers['Content-Type'], 'application/vnd.apple.pkpass');
    assert.ok(Buffer.isBuffer(call.res.body) && call.res.body.readUInt32LE(0) === 0x04034b50);

    // Log endpoint -> 200
    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: '/api/v1/wallet/apple/v1/log',
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10' },
      body: { logs: ['Pass updated cleanly'] }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);

    // Unregister -> 200, then list -> 204
    call = mockReqRes({
      method: 'DELETE',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass ' + expectedAuthToken }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200);

    call = mockReqRes({
      method: 'GET',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10' }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 204);

    // Re-register for APNs 410 cleanup + update tests
    call = mockReqRes({
      method: 'POST',
      staff: false,
      url: `/api/v1/wallet/apple/v1/devices/${deviceId}/registrations/${passTypeId}/${ticketA.id}`,
      headers: { host: 'mken.live', 'x-forwarded-for': '203.0.113.10', authorization: 'ApplePass ' + expectedAuthToken },
      body: { pushToken: pushTok }
    });
    await walletHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 201);

    // Mock http2 returning 410 -> deletes registration
    let sentApnsPayload = '';
    const mockHttp2_410 = {
      connect: function () {
        const client = new EventEmitter();
        client.close = function () {};
        client.request = function () {
          const stream = new EventEmitter();
          stream.setEncoding = function () {};
          stream.end = function (data) {
            sentApnsPayload = data;
            process.nextTick(function () {
              stream.emit('response', { ':status': 410 });
              stream.emit('end');
            });
          };
          return stream;
        };
        return client;
      }
    };
    const apnsRes = await walletAppleWs.notifyAppleDevicesForTicket(tenantA, ticketA.id, passTypeId, {
      http2Impl: mockHttp2_410
    });
    assert.strictEqual(sentApnsPayload, '{}');
    assert.strictEqual(apnsRes.removed, 1);
    const remainingRegs = await walletStore.listRegistrationsForSerial(ticketA.id, passTypeId);
    assert.strictEqual(remainingRegs.length, 0, '410 response must delete registration');
    console.log('   ✅ بروتوكول Apple Web Service و APNs 410 يعملان بنجاح.\n');

    // ------------------------------------------------------------------
    // 7. عدم تأثر call-next عند فشل تحديث المحفظة + إغلاق اليوم + PDPL 7 أيام
    // ------------------------------------------------------------------
    console.log('7️⃣ اختبار عدم تأثر call-next عند فشل المحفظة، وإغلاق اليوم، وحذف 7 أيام PDPL...');
    // Re-register device so notify tries both Google & Apple
    await walletStore.upsertRegistration({
      tenantSlug: tenantA,
      deviceLibraryId: deviceId,
      pushToken: pushTok,
      passSerial: ticketA.id,
      passTypeId: passTypeId
    });

    // Inject failing fetch & failing http2 to prove updateWalletPassesForTicket never throws
    const failNotify = await walletNotify.updateWalletPassesForTicket(ticketA, {
      fetchImpl: async function () { throw new Error('Simulated Google outage'); },
      authClient: { getAccessToken: async function () { return 'fake-token'; } },
      http2Impl: {
        connect: function () { throw new Error('Simulated APNs network error'); }
      }
    });
    assert.strictEqual(failNotify.ok, true);
    assert.strictEqual(failNotify.google.ok, false);

    // call-next with invalid Google credentials in env must STILL succeed 200
    const savedKey = process.env.GOOGLE_WALLET_SA_PRIVATE_KEY;
    process.env.GOOGLE_WALLET_SA_PRIVATE_KEY = 'BROKEN_KEY';
    call = mockReqRes({
      method: 'POST',
      staff: 'counter',
      query: { action: 'call-next', tenant: tenantA },
      body: { counterId: 'cnt-1-' + tenantA }
    });
    await queueHandler(call.req, call.res);
    assert.strictEqual(call.res.statusCode, 200, 'call-next must not fail when wallet update fails');
    assert.strictEqual(call.res.body.ticket.id, ticketA.id);
    assert.strictEqual(call.res.body.ticket.status, 'called');
    process.env.GOOGLE_WALLET_SA_PRIVATE_KEY = savedKey;

    // Wait a tick for non-blocking background update to bump last_updated_tag
    await new Promise(function (resolve) { setTimeout(resolve, 40); });
    const updatedPassAfterCall = await walletStore.getWalletPassByTicket(tenantA, ticketA.id, 'apple');
    assert.ok(updatedPassAfterCall.last_updated_tag > tag1, 'last_updated_tag must advance after call-next');

    // End-of-day rollover -> ticket becomes expired -> wallet pass becomes voided/EXPIRED ("منتهية")
    const db = queueHandler._memory;
    db.tickets[tenantA][0].status = 'waiting';
    db.tickets[tenantA][0].service_date = '2026-11-18';
    queueDay.setNowForTests('2026-11-20T08:00:00.000Z');
    const rollover = queueDay.applyRollover(db, tenantA);
    assert.ok(rollover.expiredIds.includes(ticketA.id));

    await walletNotify.syncExpiredWalletPasses({
      tenantSlug: tenantA,
      expiredIds: rollover.expiredIds,
      memoryDb: db,
      fetchImpl: async function () {
        return { ok: true, status: 200, json: async function () { return {}; } };
      },
      authClient: { getAccessToken: async function () { return 'fake-token'; } },
      http2Impl: {
        connect: function () {
          const client = new EventEmitter();
          client.close = function () {};
          client.request = function () {
            const s = new EventEmitter();
            s.setEncoding = function () {};
            s.end = function () { process.nextTick(function () { s.emit('response', { ':status': 200 }); s.emit('end'); }); };
            return s;
          };
          return client;
        }
      }
    });

    const expiredGoogleObj = walletGoogle.buildGenericObjectPayload(
      process.env.GOOGLE_WALLET_ISSUER_ID,
      walletStore.sanitizeTicketForWallet(db.tickets[tenantA][0], {}, tenantA)
    );
    assert.strictEqual(expiredGoogleObj.state, 'EXPIRED');
    const expiredApplePass = walletApple.buildPassJson(
      walletStore.sanitizeTicketForWallet(db.tickets[tenantA][0], {}, tenantA)
    );
    assert.strictEqual(expiredApplePass.voided, true);
    assert.ok(JSON.stringify(expiredApplePass).includes('منتهية'));

    const closedPass = await walletStore.getWalletPassByTicket(tenantA, ticketA.id, 'apple');
    assert.ok(closedPass.ticket_closed_at, 'ticket_closed_at must be set on expiry');

    // PDPL 7-day purge deletes registrations older than 7 days post-close
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    closedPass.ticket_closed_at = eightDaysAgo;
    const gPass = await walletStore.getWalletPassByTicket(tenantA, ticketA.id, 'google');
    gPass.ticket_closed_at = eightDaysAgo;
    const purgeRes = await walletStore.purgeExpiredRegistrations(7);
    assert.ok(purgeRes.deleted_registrations >= 1, 'PDPL purge must delete registrations 7 days after ticket closes');
    console.log('   ✅ call-next غير متأثر، وإغلاق اليوم يحدّث البطاقة إلى منتهية، وحذف PDPL بعد 7 أيام يعمل.\n');

    console.log('====================================================');
    console.log('🏆 اجتازت جميع اختبارات بطاقات المحفظة بنجاح 100%!');
    console.log('====================================================');
  } finally {
    await new Promise(function (resolve) { setTimeout(resolve, 60); });
    walletNotify.setTransportOverridesForTests(null);
    queueDay.setNowForTests(null);
    walletStore._resetMemoryForTests();
    walletGoogle._clearClassCacheForTests();
    Object.keys(prevEnv).forEach(function (k) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    });
  }
}

runTests().catch(function (err) {
  console.error('❌ فشل اختبار بطاقات المحفظة:', err);
  process.exit(1);
});
