'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { tenantHeaders } = require('./queue-http.cjs');
const { ensureFromRequest } = require('./queue-fixture.cjs');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const wallet = require('../mkn-theme/src/server/platform/wallet/google.js');

function createMockReq(options) {
  const req = {
    method: options.method || 'GET',
    url: options.url || '/api/v1/queue',
    query: options.query || {},
    body: options.body || {},
    headers: tenantHeaders(options)
  };
  ensureFromRequest(req);
  return req;
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(key, value) {
      this.headers[key] = value;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    }
  };
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

function testCredentials() {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicKey: pair.publicKey,
    credentials: {
      issuerId: '3388000000000000001',
      clientEmail: 'wallet-test@example.iam.gserviceaccount.com',
      privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' })
    }
  };
}

async function join(tenant) {
  const queueId = 'q-cs-' + tenant;
  const req = createMockReq({
    method: 'POST',
    query: { action: 'join-queue', tenant: tenant },
    body: { queueIds: [queueId] }
  });
  const res = createMockRes();
  await queueHandler(req, res);
  return res;
}

function restoreEnv(snapshot) {
  ['WALLET_PASSES_ENABLED', 'GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_SERVICE_ACCOUNT_JSON'].forEach(function (key) {
    if (snapshot[key] == null) delete process.env[key];
    else process.env[key] = snapshot[key];
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('🧪 بطاقة Google Wallet لتذكرة الطابور');
  console.log('====================================================\n');

  const { publicKey, credentials } = testCredentials();
  const issuedAt = '2026-12-07T07:15:00.000Z';
  const pass = {
    tenantName: 'عيادة النور',
    tenantSlug: 'noor',
    ticketNumber: 'A-12',
    service: 'قسم الاستقبال',
    issuedAt: issuedAt,
    objectId: 'tkt_abc',
    session_token: 'mkn_tok_must_not_leak'
  };

  console.log('1️⃣ حمولة Generic pass تحوي اسم المنشأة ورقم التذكرة والخدمة ووقت الإصدار...');
  const claims = wallet.buildGenericPassClaims(pass, credentials, { now: 1700000000 });
  const generic = claims.payload.genericObjects[0];
  assert.strictEqual(claims.iss, credentials.clientEmail);
  assert.strictEqual(claims.aud, 'google');
  assert.strictEqual(claims.typ, 'savetowallet');
  assert.strictEqual(claims.iat, 1700000000);
  assert.strictEqual(generic.cardTitle.defaultValue.language, 'ar');
  assert.strictEqual(generic.cardTitle.defaultValue.value, 'عيادة النور');
  assert.strictEqual(generic.header.defaultValue.value, 'A-12');
  assert.strictEqual(generic.subheader.defaultValue.value, 'قسم الاستقبال');
  assert.strictEqual(generic.textModulesData.find(function (item) { return item.id === 'issued'; }).body, issuedAt);
  assert.strictEqual(generic.barcode.value, 'A-12');
  assert.strictEqual(generic.classId, credentials.issuerId + '.mken_queue_noor');
  const blob = JSON.stringify(claims);
  assert.ok(!blob.includes('mkn_tok_must_not_leak'));
  assert.ok(!blob.includes('session_token'));
  assert.ok(!blob.includes('PRIVATE KEY'));
  console.log('   ✅ الحمولة بلا رمز الجلسة وبلا مفتاح التوقيع.\n');

  console.log('2️⃣ رابط الحفظ JWT موقّع RS256...');
  const link = wallet.buildSaveUrl(pass, { credentials: credentials, now: 1700000000 });
  assert.ok(link.saveUrl.startsWith(wallet.SAVE_URL_PREFIX));
  const jwt = link.saveUrl.slice(wallet.SAVE_URL_PREFIX.length);
  const parts = jwt.split('.');
  assert.strictEqual(parts.length, 3);
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  assert.strictEqual(header.alg, 'RS256');
  assert.strictEqual(header.typ, 'JWT');
  assert.strictEqual(payload.payload.genericObjects[0].header.defaultValue.value, 'A-12');
  const verified = crypto.createVerify('RSA-SHA256')
    .update(parts[0] + '.' + parts[1])
    .verify(publicKey, Buffer.from(parts[2], 'base64url'));
  assert.strictEqual(verified, true);
  console.log('   ✅ التوقيع يتحقق والمسار pay.google.com/gp/v/save.\n');

  console.log('3️⃣ العلم WALLET_PASSES_ENABLED مطفأ افتراضياً...');
  const envSnapshot = {
    WALLET_PASSES_ENABLED: process.env.WALLET_PASSES_ENABLED,
    GOOGLE_WALLET_ISSUER_ID: process.env.GOOGLE_WALLET_ISSUER_ID,
    GOOGLE_WALLET_SERVICE_ACCOUNT_JSON: process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON
  };
  delete process.env.WALLET_PASSES_ENABLED;
  assert.strictEqual(wallet.passesEnabled(), false);
  process.env.WALLET_PASSES_ENABLED = 'false';
  assert.strictEqual(wallet.passesEnabled(), false);
  process.env.WALLET_PASSES_ENABLED = 'on';
  assert.strictEqual(wallet.passesEnabled(), true);

  let missing = null;
  delete process.env.GOOGLE_WALLET_ISSUER_ID;
  delete process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON;
  try {
    wallet.buildSaveUrl(pass);
  } catch (err) {
    missing = err;
  }
  assert.ok(missing);
  assert.strictEqual(missing.code, 'WALLET_NOT_CONFIGURED');
  assert.ok(!String(missing.message).includes('PRIVATE KEY'));
  console.log('   ✅ بدون أسرار في البيئة يرفض البناء ولا يطبع المفتاح.\n');

  console.log('4️⃣ التذكرة تُقبل فقط برمز جلسة صاحبها...');
  const tenant = ('wlt' + Date.now().toString(36)).slice(0, 20);
  const joined = await join(tenant);
  assert.strictEqual(joined.statusCode, 200, JSON.stringify(joined.body));
  assert.ok(joined.body.sessionToken);
  const ticket = joined.body.tickets[0];
  queueHandler._memory.settings[tenant].business_name = 'عيادة النور';
  process.env.WALLET_PASSES_ENABLED = '1';
  process.env.GOOGLE_WALLET_ISSUER_ID = credentials.issuerId;
  process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: credentials.clientEmail,
    private_key: credentials.privateKey
  });

  const owned = await wallet.handleSaveLink({
    method: 'GET',
    url: '/api/v1/wallet/google',
    query: { session_token: joined.body.sessionToken, ticket_number: ticket.ticket_number },
    headers: { host: tenant + '.mken.live', origin: 'https://' + tenant + '.mken.live' },
    body: {}
  });
  assert.strictEqual(owned.status, 200, JSON.stringify(owned.body));
  const ownedJwt = owned.body.saveUrl.slice(wallet.SAVE_URL_PREFIX.length);
  const ownedClaims = decodePart(ownedJwt.split('.')[1]);
  const ownedPass = ownedClaims.payload.genericObjects[0];
  assert.strictEqual(ownedPass.cardTitle.defaultValue.value, 'عيادة النور');
  assert.strictEqual(ownedPass.header.defaultValue.value, ticket.ticket_number);
  assert.strictEqual(ownedPass.subheader.defaultValue.value, ticket.queue_name);
  assert.strictEqual(
    ownedPass.textModulesData.find(function (item) { return item.id === 'issued'; }).body,
    ticket.booked_at
  );
  assert.ok(!owned.body.saveUrl.includes(joined.body.sessionToken));

  const stranger = await wallet.handleSaveLink({
    method: 'GET',
    url: '/api/v1/wallet/google',
    query: { session_token: joined.body.sessionToken },
    headers: { host: 'other' + tenant + '.mken.live' },
    body: {}
  });
  assert.strictEqual(stranger.status, 404);

  const wrong = await wallet.handleSaveLink({
    method: 'GET',
    url: '/api/v1/wallet/google',
    query: { session_token: 'mkn_tok_not_the_caller' },
    headers: { host: tenant + '.mken.live' },
    body: {}
  });
  assert.strictEqual(wrong.status, 404);

  process.env.WALLET_PASSES_ENABLED = '';
  const disabled = await wallet.handleSaveLink({
    method: 'GET',
    url: '/api/v1/wallet/google',
    query: { session_token: joined.body.sessionToken, ticket_number: ticket.ticket_number },
    headers: { host: tenant + '.mken.live' },
    body: {}
  });
  assert.strictEqual(disabled.status, 404);
  console.log('   ✅ العلم المطفأ 404، والرمز الغريب 404، وصاحب التذكرة يحصل على الرابط.\n');

  console.log('5️⃣ زر الصفحة مخفي حتى يعود رابط الحفظ...');
  const html = fs.readFileSync(path.join(__dirname, '..', 'mkn-theme', 'public', 'queue.html'), 'utf8');
  const tagAt = html.indexOf('id="googleWalletBtn"');
  assert.ok(tagAt > 0);
  const tag = html.slice(tagAt, tagAt + 280);
  assert.ok(tag.includes('hidden'));
  assert.ok(tag.includes('dir="rtl"'));
  assert.ok(tag.includes('lang="ar"'));
  assert.ok(tag.includes('أضف إلى Google Wallet'));
  const client = fs.readFileSync(path.join(__dirname, '..', 'mkn-theme', 'public', 'js', 'queue-client.js'), 'utf8');
  assert.ok(client.includes('/api/v1/wallet/google'));
  assert.strictEqual((client.match(/walletBtn\.hidden = false/g) || []).length, 1);
  const revealAt = client.indexOf('walletBtn.hidden = false');
  assert.ok(client.slice(revealAt - 220, revealAt).includes('saveUrl'));
  console.log('   ✅ الزر عربي RTL ولا يُعرض إلا عند وجود saveUrl.\n');

  restoreEnv(envSnapshot);
  console.log('======================================================================');
  console.log('🏆 بطاقة Google Wallet جاهزة ومقفلة خلف العلم.');
  console.log('======================================================================\n');
}

runTests().catch(function (err) {
  console.error('❌ فشل الفحص:', err);
  process.exit(1);
});
