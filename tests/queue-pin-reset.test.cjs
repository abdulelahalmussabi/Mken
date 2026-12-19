'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const queueGuard = require('../mkn-theme/src/server/platform/_lib/queue-guard');
const queuePin = require('../mkn-theme/src/server/platform/_lib/queue-pin');
const queuePinReset = require('../mkn-theme/src/server/platform/_lib/queue-pin-reset');
const queueAuthLimit = require('../mkn-theme/src/server/platform/_lib/queue-auth-limit');
const { tenantHeaders } = require('./queue-http.cjs');
const { ensureFromRequest } = require('./queue-fixture.cjs');

const STORED_PHONE = '+966511111111';
const OTHER_PHONE = '+966522222222';
const STORED_EMAIL = 'counter@example.com';

function mock(options) {
  const req = {
    method: options.method || 'POST',
    url: options.url || '/api/v1/queue',
    query: Object.assign({}, options.query || {}),
    body: Object.assign({}, options.body || {}),
    headers: options.headers || tenantHeaders(options),
    on: function () {}
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; }
  };
  ensureFromRequest(req);
  return { req: req, res: res };
}

async function call(options) {
  const pair = mock(options);
  await queueHandler(pair.req, pair.res);
  return pair.res;
}

function boot() {
  queuePinReset.resetForTests();
  queuePinReset.useMemoryForTests(true);
  queueAuthLimit.resetForTests();
  queueAuthLimit.useMemoryForTests(true);
  const sent = [];
  queuePinReset.setSendersForTests({
    email: async function (to, code) {
      sent.push({ channel: 'email', to: to, code: code });
      return { ok: true };
    },
    whatsapp: async function (to, code) {
      sent.push({ channel: 'whatsapp', to: to, code: code });
      return { ok: true };
    }
  });
  return sent;
}

function withEnv(extra, fn) {
  const keys = Object.keys(extra);
  const previous = {};
  keys.forEach(function (key) {
    previous[key] = process.env[key];
    if (extra[key] == null) delete process.env[key];
    else process.env[key] = extra[key];
  });
  return Promise.resolve()
    .then(fn)
    .finally(function () {
      keys.forEach(function (key) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      });
    });
}

function staffUser(tenant) {
  ensureFromRequest({ headers: { host: tenant + '.mken.live' }, query: { tenant: tenant } });
  const user = queueHandler._memory.users[tenant].find(function (item) {
    return item.id === 'usr-c1-' + tenant;
  });
  user.username = 'counter.1';
  user.email = STORED_EMAIL;
  user.phone = STORED_PHONE;
  delete user.session_epoch;
  return user;
}

function noLeak(value, secret) {
  assert.ok(secret);
  assert.ok(!JSON.stringify(value).includes(secret), 'secret appeared in the response');
}

async function codeShape() {
  for (let i = 0; i < 20; i++) {
    const code = queuePinReset.generateCode();
    assert.match(code, /^\d{6}$/);
    const hashed = queuePinReset.hashCode(code);
    assert.ok(hashed.startsWith('sha256$'));
    assert.ok(!hashed.includes(code));
    assert.strictEqual(queuePinReset.verifyCodeHash(code, hashed), true);
    let other = queuePinReset.generateCode();
    if (other === code) other = '000000' === code ? '000001' : '000000';
    assert.strictEqual(queuePinReset.verifyCodeHash(other, hashed), false);
  }
  assert.strictEqual(queuePinReset.normalizeSaudiMobile('0511111111'), STORED_PHONE);
  assert.strictEqual(queuePinReset.normalizeSaudiMobile(STORED_PHONE), STORED_PHONE);
  assert.strictEqual(queuePinReset.normalizeSaudiMobile('0112345678'), null);
  assert.strictEqual(queuePinReset.normalizeSaudiMobile('12345'), null);
  const taken = queuePinReset.assignContacts([
    { id: 'a', username: 'counter.1', email: STORED_EMAIL, phone: STORED_PHONE },
    { id: 'b' }
  ], 'b', { phone: '0511111111' });
  assert.strictEqual(taken.ok, false);
  const bad = queuePinReset.assignContacts([{ id: 'b' }], 'b', { phone: '12345' });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.error, queuePinReset.PHONE_MESSAGE);
}

async function expiryAndAttempts() {
  const sent = boot();
  const tenant = 'reset-unit';
  const user = {
    id: 'user-reset',
    is_active: true,
    username: 'counter.1',
    email: STORED_EMAIL,
    phone: STORED_PHONE
  };
  let now = Date.parse('2026-12-07T08:00:00.000Z');
  queuePinReset.setNowForTests(function () { return new Date(now); });
  await withEnv({ RESEND_API_KEY: 'test-key', WHATSAPP_PHONE_NUMBER_ID: null, WHATSAPP_ACCESS_TOKEN: null, WHATSAPP_TOKEN: null }, async function () {
    const requested = await queuePinReset.requestReset({
      tenant: tenant,
      users: [user],
      identifier: 'Counter.1',
      channel: 'email',
      ip: '203.0.113.10',
      destination: OTHER_PHONE
    });
    assert.strictEqual(requested.status, 200);
    assert.strictEqual(requested.body.message, queuePinReset.ACCEPTED_MESSAGE);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, STORED_EMAIL);
    const code = sent[0].code;
    const stored = queuePinReset.inspectForTests(tenant, user.id);
    assert.ok(stored);
    assert.ok(!stored.code_hash.includes(code));
    assert.strictEqual(stored.expires_at, now + queuePinReset.CODE_TTL_MS);
    assert.strictEqual(stored.consumed, false);

    const weakPin = '111111';
    const weak = await queuePinReset.confirmReset({
      tenant: tenant,
      users: [user],
      identifier: user.username,
      code: code,
      pin: weakPin,
      ip: '203.0.113.11'
    });
    assert.strictEqual(weak.status, 400);
    assert.strictEqual(weak.body.code, 'WEAK_PIN');
    assert.strictEqual(weak.body.error, queuePin.WEAK_PIN_MESSAGE);
    assert.strictEqual(user.pin_hash, undefined);
    noLeak(weak.body, code);
    noLeak(weak.body, weakPin);

    const strong = queuePin.generatePin();
    now += queuePinReset.CODE_TTL_MS + 1;
    const expired = await queuePinReset.confirmReset({
      tenant: tenant,
      users: [user],
      identifier: user.email,
      code: code,
      pin: strong,
      ip: '203.0.113.12'
    });
    assert.strictEqual(expired.status, 400);
    assert.strictEqual(expired.body.code, 'RESET_CODE_INVALID');
    assert.strictEqual(user.pin_hash, undefined);
    noLeak(expired.body, strong);
    noLeak(expired.body, code);
  });
}

async function attemptLimitAndLockout() {
  const sent = boot();
  const tenant = 'reset-attempts';
  const user = {
    id: 'user-attempts',
    is_active: true,
    username: 'counter.2',
    email: STORED_EMAIL,
    phone: STORED_PHONE
  };
  await withEnv({
    RESEND_API_KEY: null,
    WHATSAPP_PHONE_NUMBER_ID: 'test-phone',
    WHATSAPP_ACCESS_TOKEN: 'test-token',
    WHATSAPP_TOKEN: null
  }, async function () {
    const requested = await queuePinReset.requestReset({
      tenant: tenant,
      users: [user],
      identifier: STORED_PHONE,
      channel: 'whatsapp',
      ip: '203.0.113.20',
      phone: OTHER_PHONE
    });
    assert.strictEqual(requested.status, 200);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, STORED_PHONE);
    assert.notStrictEqual(sent[0].to, OTHER_PHONE);
    const code = sent[0].code;
    const strong = queuePin.generatePin();
    let wrong = '000000';
    if (wrong === code) wrong = '000001';
    for (let i = 0; i < queuePinReset.MAX_ATTEMPTS; i++) {
      const failed = await queuePinReset.confirmReset({
        tenant: tenant,
        users: [user],
        identifier: user.username,
        code: wrong,
        pin: strong,
        ip: '203.0.113.2' + i
      });
      assert.strictEqual(failed.status, 400, 'attempt ' + i);
      assert.strictEqual(failed.body.code, 'RESET_CODE_INVALID');
      noLeak(failed.body, code);
      noLeak(failed.body, strong);
    }
    const blocked = await queuePinReset.confirmReset({
      tenant: tenant,
      users: [user],
      identifier: user.username,
      code: code,
      pin: strong,
      ip: '203.0.113.29'
    });
    assert.strictEqual(blocked.status, 400);
    assert.strictEqual(user.pin_hash, undefined);
    assert.strictEqual(queuePinReset.inspectForTests(tenant, user.id).attempt_count, 5);
    assert.strictEqual(queuePinReset.inspectForTests(tenant, user.id).consumed, false);
  });

  const sentAgain = boot();
  const user2 = {
    id: 'user-success',
    is_active: true,
    username: 'counter.3',
    email: STORED_EMAIL,
    phone: STORED_PHONE
  };
  await withEnv({ RESEND_API_KEY: 'test-key', WHATSAPP_PHONE_NUMBER_ID: null, WHATSAPP_ACCESS_TOKEN: null, WHATSAPP_TOKEN: null }, async function () {
    await queuePinReset.requestReset({
      tenant: 'reset-success',
      users: [user2],
      identifier: user2.username,
      channel: 'email',
      ip: '203.0.113.30'
    });
    const code = sentAgain[0].code;
    let wrong = '999999';
    if (wrong === code) wrong = '999998';
    for (let i = 0; i < 4; i++) {
      await queuePinReset.confirmReset({
        tenant: 'reset-success',
        users: [user2],
        identifier: user2.username,
        code: wrong,
        pin: queuePin.generatePin(),
        ip: '203.0.113.31'
      });
    }
    for (let i = 0; i < 5; i++) {
      await queueAuthLimit.recordFailure({ tenant: 'reset-success', userId: user2.id, ip: '203.0.113.32' });
    }
    const locked = await queueAuthLimit.beginAttempt({ tenant: 'reset-success', userId: user2.id, ip: '203.0.113.33' });
    assert.strictEqual(locked.ok, false);
    const strong = queuePin.generatePin();
    const done = await queuePinReset.confirmReset({
      tenant: 'reset-success',
      users: [user2],
      identifier: user2.email,
      code: code,
      pin: strong,
      ip: '203.0.113.34'
    });
    assert.strictEqual(done.status, 200, JSON.stringify(done.body));
    assert.ok(String(user2.pin_hash).startsWith('scrypt$'));
    assert.ok(!user2.pin_hash.includes(strong));
    assert.strictEqual(user2.session_epoch, 1);
    assert.strictEqual(queuePinReset.inspectForTests('reset-success', user2.id).consumed, true);
    noLeak(done.body, strong);
    noLeak(done.body, code);
    const again = await queuePinReset.confirmReset({
      tenant: 'reset-success',
      users: [user2],
      identifier: user2.username,
      code: code,
      pin: queuePin.generatePin(),
      ip: '203.0.113.35'
    });
    assert.strictEqual(again.status, 400);
    assert.strictEqual(user2.session_epoch, 1);
    const opened = await queueAuthLimit.beginAttempt({ tenant: 'reset-success', userId: user2.id, ip: '203.0.113.36' });
    assert.strictEqual(opened.ok, true);
  });
}

async function enumerationAndChannels() {
  const sent = boot();
  const user = {
    id: 'user-enum',
    is_active: true,
    username: 'counter.4',
    email: STORED_EMAIL,
    phone: STORED_PHONE
  };
  await withEnv({ RESEND_API_KEY: 'test-key', WHATSAPP_PHONE_NUMBER_ID: null, WHATSAPP_ACCESS_TOKEN: null, WHATSAPP_TOKEN: null }, async function () {
    const known = await queuePinReset.requestReset({
      tenant: 'reset-enum',
      users: [user],
      identifier: user.username,
      channel: 'email',
      ip: '203.0.113.40'
    });
    const unknown = await queuePinReset.requestReset({
      tenant: 'reset-enum',
      users: [user],
      identifier: 'missing.person',
      channel: 'email',
      ip: '203.0.113.41'
    });
    assert.deepStrictEqual(known, unknown);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, STORED_EMAIL);

    let last = null;
    for (let i = 0; i < 4; i++) {
      last = await queuePinReset.requestReset({
        tenant: 'reset-rate',
        users: [user],
        identifier: 'missing.person',
        channel: 'email',
        ip: '203.0.113.42'
      });
      assert.strictEqual(last.status, 200, 'request ' + i);
    }
    const limited = await queuePinReset.requestReset({
      tenant: 'reset-rate',
      users: [user],
      identifier: 'missing.person',
      channel: 'email',
      ip: '203.0.113.42'
    });
    assert.strictEqual(limited.status, 429);
    assert.strictEqual(limited.body.code, 'LOGIN_LOCKED');
    const knownLimited = await queuePinReset.requestReset({
      tenant: 'reset-rate',
      users: [user],
      identifier: 'missing.person',
      channel: 'email',
      ip: '203.0.113.43'
    });
    assert.strictEqual(knownLimited.status, 429);
    assert.strictEqual(knownLimited.body.code, limited.body.code);
  });

  await withEnv({
    RESEND_API_KEY: null,
    WHATSAPP_PHONE_NUMBER_ID: null,
    WHATSAPP_ACCESS_TOKEN: null,
    WHATSAPP_TOKEN: null
  }, async function () {
    const flags = queuePinReset.channelFlags();
    assert.strictEqual(flags.email, false);
    assert.strictEqual(flags.whatsapp, false);
    const blocked = await queuePinReset.requestReset({
      tenant: 'reset-channel',
      users: [user],
      identifier: user.username,
      channel: 'whatsapp',
      ip: '203.0.113.44'
    });
    assert.strictEqual(blocked.status, 400);
    assert.strictEqual(blocked.body.error, queuePinReset.WHATSAPP_UNCONFIGURED_MESSAGE);
    const emailBlocked = await queuePinReset.requestReset({
      tenant: 'reset-channel',
      users: [user],
      identifier: 'nobody',
      channel: 'email',
      ip: '203.0.113.45'
    });
    assert.strictEqual(emailBlocked.body.error, queuePinReset.EMAIL_UNCONFIGURED_MESSAGE);
    assert.strictEqual(emailBlocked.body.error, blocked.body.error === emailBlocked.body.error ? blocked.body.error : emailBlocked.body.error);
  });
}

async function missingTableWarning() {
  boot();
  queuePinReset.useMemoryForTests(false);
  const warnings = [];
  const original = console.warn;
  console.warn = function () { warnings.push(Array.prototype.join.call(arguments, ' ')); };
  queuePinReset.setQueryForTests(async function () {
    const err = new Error('relation "public.queue_pin_resets" does not exist');
    err.code = '42P01';
    throw err;
  });
  const user = { id: 'user-missing-table', is_active: true, username: 'counter.5', email: STORED_EMAIL };
  try {
    await withEnv({ RESEND_API_KEY: 'test-key', WHATSAPP_PHONE_NUMBER_ID: null, WHATSAPP_ACCESS_TOKEN: null, WHATSAPP_TOKEN: null }, async function () {
      await queuePinReset.requestReset({
        tenant: 'reset-missing',
        users: [user],
        identifier: user.username,
        channel: 'email',
        ip: '203.0.113.50'
      });
      await queuePinReset.requestReset({
        tenant: 'reset-missing',
        users: [user],
        identifier: 'counter.5',
        channel: 'email',
        ip: '203.0.113.51'
      });
    });
  } finally {
    console.warn = original;
  }
  const relevant = warnings.filter(function (line) { return line.includes('queue_pin_resets'); });
  assert.strictEqual(relevant.length, 1);
  assert.ok(relevant[0].includes('in-memory'));
}

function migrationFile() {
  const sql = fs.readFileSync(path.join(__dirname, '../db/migrations/2026-12-07-queue-pin-resets.sql'), 'utf8');
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('queue_pin_resets'));
  assert.ok(sql.includes('queue_pin_reset_bump'));
  assert.ok(sql.includes('service_role'));
  assert.ok(!/CREATE POLICY/i.test(sql));
  assert.ok(sql.includes('REVOKE ALL ON TABLE public.queue_pin_resets FROM PUBLIC'));
  const { resolveUiSource } = require('./_i18n-source.cjs');
  const login = resolveUiSource(fs.readFileSync(path.join(__dirname, '../mkn-theme/src/app/staff/login/page.tsx'), 'utf8'));
  const queueLogin = resolveUiSource(fs.readFileSync(path.join(__dirname, '../mkn-theme/src/app/queue/staff/login/page.tsx'), 'utf8'));
  assert.ok(!login.includes('نسيت الرقم السري؟'));
  assert.ok(!login.includes('/queue/staff/login'));
  assert.ok(queueLogin.includes('نسيت الرقم السري؟'));
  assert.ok(queueLogin.includes('staff-logout'));
  assert.ok(queueLogin.includes('dir="rtl"') || queueLogin.includes('dir={dir}'));
}

async function httpFlow() {
  const sent = boot();
  const tenant = 'rst' + Date.now();
  const user = staffUser(tenant);
  const previousPin = queuePin.generatePin();
  user.pin_hash = queuePin.hashPin(previousPin);
  await withEnv({
    RESEND_API_KEY: 'test-key',
    WHATSAPP_PHONE_NUMBER_ID: 'test-phone',
    WHATSAPP_ACCESS_TOKEN: 'test-token',
    WHATSAPP_TOKEN: null
  }, async function () {
    const intruder = 'intruder@example.com';
    const requested = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.60' }
      }),
      query: { tenant: tenant, action: 'staff-pin-reset-request' },
      body: { identifier: user.username, channel: 'email', email: intruder, phone: OTHER_PHONE }
    });
    assert.strictEqual(requested.statusCode, 200, JSON.stringify(requested.body));
    assert.strictEqual(requested.body.message, queuePinReset.ACCEPTED_MESSAGE);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, STORED_EMAIL);
    noLeak(requested.body, sent[0].code);
    noLeak(requested.body, intruder);

    const missing = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.61' }
      }),
      query: { tenant: tenant, action: 'staff-pin-reset-request' },
      body: { identifier: 'not-a-user', channel: 'email', email: intruder }
    });
    assert.strictEqual(missing.statusCode, requested.statusCode);
    assert.deepStrictEqual(missing.body, requested.body);
    assert.strictEqual(sent.length, 1);

    const login = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.62' }
      }),
      query: { tenant: tenant, action: 'staff-login' },
      body: { identifier: user.username, pin: previousPin }
    });
    assert.strictEqual(login.statusCode, 200, JSON.stringify(login.body));
    const cookie = String(login.headers['Set-Cookie'] || '');
    assert.ok(cookie.includes('mkn_queue_staff='));
    noLeak(login.body, previousPin);

    const board = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { cookie: cookie, 'x-forwarded-for': '203.0.113.63' }
      }),
      query: { tenant: tenant, action: 'staff-config' }
    });
    assert.strictEqual(board.statusCode, 200, JSON.stringify(board.body));
    const visible = (board.body.users || []).find(function (item) { return item.id === user.id; });
    assert.ok(visible);
    assert.strictEqual(visible.email, undefined);
    assert.strictEqual(visible.phone, undefined);

    const strong = queuePin.generatePin();
    const confirmed = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.64' }
      }),
      query: { tenant: tenant, action: 'staff-pin-reset-confirm' },
      body: { identifier: user.username, code: sent[0].code, pin: strong, email: intruder }
    });
    assert.strictEqual(confirmed.statusCode, 200, JSON.stringify(confirmed.body));
    assert.ok(String(user.pin_hash).startsWith('scrypt$'));
    assert.strictEqual(user.session_epoch, 1);
    assert.strictEqual(queuePin.verifyHash(strong, user.pin_hash), true);
    assert.strictEqual(queuePin.verifyHash(previousPin, user.pin_hash), false);
    noLeak(confirmed.body, strong);
    noLeak(confirmed.body, sent[0].code);

    const stale = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { cookie: cookie, 'x-forwarded-for': '203.0.113.65' }
      }),
      query: { tenant: tenant, action: 'staff-config' }
    });
    assert.strictEqual(stale.statusCode, 401, JSON.stringify(stale.body));
    assert.strictEqual(stale.body.code, 'SESSION_STALE');
    assert.ok(String(stale.headers['Set-Cookie'] || '').includes('Max-Age=0'));

    const fresh = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.66' }
      }),
      query: { tenant: tenant, action: 'staff-login' },
      body: { identifier: user.username, pin: strong }
    });
    assert.strictEqual(fresh.statusCode, 200, JSON.stringify(fresh.body));
    assert.strictEqual(fresh.body.token, undefined);
    const freshCookie = String(fresh.headers['Set-Cookie'] || '');
    const freshToken = decodeURIComponent((freshCookie.match(/mkn_queue_staff=([^;]+)/) || [])[1] || '');
    const payload = JSON.parse(Buffer.from(freshToken.split('.')[0], 'base64url').toString('utf8'));
    assert.strictEqual(payload.sv, 1);
    noLeak(fresh.body, strong);

    const directory = await call({
      query: { tenant: tenant, action: 'queue-staff-directory' }
    });
    assert.strictEqual(directory.statusCode, 200, JSON.stringify(directory.body));
    const row = directory.body.staff.find(function (item) { return item.id === user.id; });
    assert.strictEqual(row.email, STORED_EMAIL);
    assert.strictEqual(row.phone, STORED_PHONE);
    assert.strictEqual(row.pin_hash, undefined);

    const saved = await call({
      query: { tenant: tenant, action: 'update-queue-staff' },
      body: { userId: user.id, phone: '0511111111', email: STORED_EMAIL, username: 'counter.1' }
    });
    assert.strictEqual(saved.statusCode, 200, JSON.stringify(saved.body));
    assert.strictEqual(saved.body.user.phone, STORED_PHONE);

    const invalid = await call({
      query: { tenant: tenant, action: 'update-queue-staff' },
      body: { userId: user.id, phone: '12345' }
    });
    assert.strictEqual(invalid.statusCode, 400);
    assert.strictEqual(invalid.body.error, queuePinReset.PHONE_MESSAGE);

    const owner = await call({
      headers: tenantHeaders({
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '203.0.113.67' }
      }),
      query: { tenant: tenant, action: 'staff-pin-reset-owner' },
      body: { userId: user.id, channel: 'whatsapp', phone: OTHER_PHONE, email: intruder }
    });
    assert.strictEqual(owner.statusCode, 200, JSON.stringify(owner.body));
    const whatsapp = sent.filter(function (item) { return item.channel === 'whatsapp'; }).pop();
    assert.ok(whatsapp);
    assert.strictEqual(whatsapp.to, STORED_PHONE);
    assert.notStrictEqual(whatsapp.to, OTHER_PHONE);
    noLeak(owner.body, whatsapp.code);
  });
}

async function main() {
  await codeShape();
  await expiryAndAttempts();
  await attemptLimitAndLockout();
  await enumerationAndChannels();
  await missingTableWarning();
  migrationFile();
  await httpFlow();
  queuePinReset.resetForTests();
  queueAuthLimit.resetForTests();
  console.log('queue pin reset: code, expiry, attempts, and channels passed');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
