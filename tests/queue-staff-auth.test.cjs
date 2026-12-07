'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const queueGuard = require('../mkn-theme/src/server/platform/_lib/queue-guard');
const queuePin = require('../mkn-theme/src/server/platform/_lib/queue-pin');
const queuePinReset = require('../mkn-theme/src/server/platform/_lib/queue-pin-reset');
const queueAuthLimit = require('../mkn-theme/src/server/platform/_lib/queue-auth-limit');
const ticketDetails = require('../mkn-theme/src/server/platform/pos/get-ticket-details');
const { tenantHeaders } = require('./queue-http.cjs');
const { ensureFromRequest } = require('./queue-fixture.cjs');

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

function queueActions(source) {
  const found = new Set();
  const re = /action === '([^']+)'/g;
  let match = re.exec(source);
  while (match) {
    found.add(match[1]);
    match = re.exec(source);
  }
  return found;
}

function withoutPin(value, pin) {
  const text = JSON.stringify(value, function (key, val) {
    if (key === 'token' || key === 'pin_hash') return undefined;
    return val;
  });
  assert.ok(!String(text).includes(pin), 'plaintext PIN leaked in the response');
  if (value && value.token) {
    const body = String(value.token).split('.')[0];
    const payload = Buffer.from(body, 'base64url').toString('utf8');
    assert.ok(!payload.includes(pin), 'plaintext PIN leaked in the session payload');
  }
}

async function pinPolicy() {
  const weak = ['111111', '123456', '654321', '000000'];
  weak.forEach(function (pin) {
    const verdict = queuePin.assessNewPin(pin);
    assert.strictEqual(verdict.ok, false, pin);
  });
  queuePin.knownDefaultList().forEach(function (pin) {
    assert.strictEqual(queuePin.isKnownDefault(pin), true);
    assert.strictEqual(queuePin.assessNewPin(pin).ok, false);
  });
  const pin = queuePin.generatePin();
  assert.strictEqual(queuePin.assessNewPin(pin).ok, true);
  const stored = queuePin.hashPin(pin);
  assert.ok(stored.indexOf('scrypt$') === 0);
  assert.ok(!stored.includes(pin));
  assert.strictEqual(queuePin.verifyHash(pin, stored), true);
  assert.strictEqual(queuePin.verifyHash(queuePin.generatePin(), stored), false);

  let legacyPin = '';
  do {
    legacyPin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
  } while (queuePin.isKnownDefault(legacyPin));
  const legacyUser = { id: 'legacy', pin_code: legacyPin, is_active: true };
  assert.strictEqual(queuePin.checkStored(legacyUser, legacyPin), 'legacy');
  queuePin.rehashLegacy(legacyUser, legacyPin);
  assert.strictEqual(legacyUser.pin_code, undefined);
  assert.ok(String(legacyUser.pin_hash).indexOf('scrypt$') === 0);
  assert.strictEqual(queuePin.checkStored(legacyUser, legacyPin), 'ok');

  const blocked = queuePin.knownDefaultList()[0];
  const defaultUser = { id: 'old', pin_code: blocked, is_active: true };
  assert.strictEqual(queuePin.checkStored(defaultUser, blocked), 'default');
  assert.strictEqual(defaultUser.pin_code, blocked);
}

async function lockoutClock() {
  queueAuthLimit.resetForTests();
  queueAuthLimit.useMemoryForTests(true);
  let now = Date.parse('2026-12-07T00:00:00.000Z');
  queueAuthLimit.setNowForTests(function () { return new Date(now); });
  const tenant = 'lock-mem';
  const userId = 'user-lock';
  const ip = '203.0.113.10';

  for (let i = 1; i <= 4; i++) {
    const started = await queueAuthLimit.beginAttempt({ tenant: tenant, userId: userId, ip: ip });
    assert.strictEqual(started.ok, true, 'user begin ' + i);
    const failed = await queueAuthLimit.recordFailure({ tenant: tenant, userId: userId, ip: ip });
    assert.strictEqual(failed.locked, false, 'user fail ' + i);
  }
  const fifthStart = await queueAuthLimit.beginAttempt({ tenant: tenant, userId: userId, ip: ip });
  assert.strictEqual(fifthStart.ok, true);
  const fifth = await queueAuthLimit.recordFailure({ tenant: tenant, userId: userId, ip: ip });
  assert.strictEqual(fifth.locked, true);
  assert.strictEqual(fifth.body.code, 'LOGIN_LOCKED');
  const locked = await queueAuthLimit.beginAttempt({ tenant: tenant, userId: userId, ip: ip });
  assert.strictEqual(locked.ok, false);
  assert.strictEqual(locked.status, 429);
  now += queueAuthLimit.WINDOW_MS + 1;
  const reopened = await queueAuthLimit.beginAttempt({ tenant: tenant, userId: userId, ip: '203.0.113.11' });
  assert.strictEqual(reopened.ok, true, 'user lock expires after 15 minutes');

  queueAuthLimit.resetForTests();
  queueAuthLimit.useMemoryForTests(true);
  now = Date.parse('2026-12-07T00:00:00.000Z');
  queueAuthLimit.setNowForTests(function () { return new Date(now); });
  const ipLimited = '203.0.113.20';
  for (let i = 0; i < queueAuthLimit.IP_ATTEMPTS; i++) {
    const started = await queueAuthLimit.beginAttempt({ tenant: 'ip-tenant', userId: null, ip: ipLimited });
    assert.strictEqual(started.ok, true, 'ip begin ' + i);
  }
  const ipBlocked = await queueAuthLimit.beginAttempt({ tenant: 'ip-tenant', userId: null, ip: ipLimited });
  assert.strictEqual(ipBlocked.ok, false);
  assert.strictEqual(ipBlocked.status, 429);
  now += queueAuthLimit.WINDOW_MS + 1;
  const ipOpen = await queueAuthLimit.beginAttempt({ tenant: 'ip-tenant', userId: null, ip: ipLimited });
  assert.strictEqual(ipOpen.ok, true, 'ip window expires after 15 minutes');

  queueAuthLimit.resetForTests();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = function () {
    warnings.push(Array.prototype.join.call(arguments, ' '));
  };
  queueAuthLimit.setQueryForTests(async function () {
    const err = new Error('relation "public.queue_login_attempts" does not exist');
    err.code = '42P01';
    throw err;
  });
  try {
    await queueAuthLimit.recordFailure({ tenant: 'missing-table', userId: 'user-missing', ip: '203.0.113.30' });
    await queueAuthLimit.recordFailure({ tenant: 'missing-table', userId: 'user-missing', ip: '203.0.113.30' });
    const third = await queueAuthLimit.recordFailure({ tenant: 'missing-table', userId: 'user-missing', ip: '203.0.113.30' });
    assert.strictEqual(third.locked, false);
  } finally {
    console.warn = originalWarn;
  }
  assert.strictEqual(warnings.length, 1);
  assert.ok(warnings[0].includes('queue_login_attempts'));
  assert.ok(warnings[0].includes('in-memory'));
  queueAuthLimit.resetForTests();
}

function rolesCoverEveryAction() {
  const source = fs.readFileSync(
    path.join(__dirname, '../mkn-theme/src/server/platform/queue.js'),
    'utf8'
  );
  const actions = queueActions(source);
  assert.ok(actions.size > 40, 'expected queue actions to be enumerated');
  actions.forEach(function (action) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(queueGuard.ACTION_ROLES, action),
      action + ' is missing from the role table'
    );
    assert.ok(queueGuard.roleForAction(action), action);
  });
  assert.strictEqual(queueGuard.roleForAction('drop-database'), null);
  assert.strictEqual(queueGuard.roleForAction('loyalty-adjust'), 'counter_agent');
  assert.strictEqual(queueGuard.ACTION_ROLES['save-config'], 'admin');
  assert.strictEqual(queueGuard.ACTION_ROLES['delete-queue'], 'admin');
  assert.strictEqual(queueGuard.ACTION_ROLES['manual-override'], 'admin');
  assert.strictEqual(queueGuard.ACTION_ROLES['manual-ticket'], 'receptionist');
  assert.strictEqual(queueGuard.ACTION_ROLES['transfer-ticket'], 'receptionist');
  assert.strictEqual(queueGuard.ACTION_ROLES['notify-whatsapp'], 'receptionist');
  assert.strictEqual(queueGuard.ACTION_ROLES['call-next'], 'counter_agent');
}

async function roleHttp() {
  const tenant = 'roles' + Date.now();
  const denied = await call({
    query: { tenant: tenant, action: 'drop-database' }
  });
  assert.strictEqual(denied.statusCode, 403);
  assert.strictEqual(denied.body.code, 'ACTION_DENIED');

  const token = queueGuard.signStaffToken({
    aud: 'queue',
    id: 'usr-c1-' + tenant,
    role: 'counter_agent',
    name: 'د. أحمد',
    tenant_slug: tenant,
    counter: 'cnt-1-' + tenant,
    exp: Date.now() + 60 * 60 * 1000
  });
  const cookie = 'mkn_queue_staff=' + token;
  async function asCounter(action, body) {
    return call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { cookie: cookie, 'x-forwarded-for': '198.51.100.40' }
      }),
      query: { tenant: tenant, action: action },
      body: body || {}
    });
  }

  const save = await asCounter('save-config', { settings: { operating_mode: 'always_open' } });
  assert.strictEqual(save.statusCode, 403, JSON.stringify(save.body));
  assert.strictEqual(save.body.code, 'FORBIDDEN');
  const remove = await asCounter('delete-queue', { queueId: 'q-cs-' + tenant });
  assert.strictEqual(remove.statusCode, 403);
  const override = await asCounter('manual-override', { action_type: 'FORCE_LOCK', reason: 'test' });
  assert.strictEqual(override.statusCode, 403);
  const other = await asCounter('call-next', { counterId: 'cnt-2-' + tenant });
  assert.strictEqual(other.statusCode, 403);
  assert.strictEqual(other.body.code, 'COUNTER_SCOPE');
  const own = await asCounter('call-next', { counterId: 'cnt-1-' + tenant });
  assert.notStrictEqual(own.statusCode, 403);

  const owner = await call({
    query: { tenant: tenant, action: 'save-config' },
    body: { settings: { service_mode: 'queue', operating_mode: 'always_open' }, queues: [] }
  });
  assert.strictEqual(owner.statusCode, 200, JSON.stringify(owner.body));
  assert.strictEqual(owner.body.settings.service_mode, 'queue');
  assert.strictEqual(owner.body.settings.operating_mode, 'always_open');
  const kept = (queueHandler._memory.queues[tenant] || []).map(function (queue) { return queue.id; });
  assert.ok(kept.indexOf('q-cs-' + tenant) !== -1, 'validate-and-merge must not wipe queues');
}

async function loginHttp() {
  const tenant = 'pin' + Date.now();
  ensureFromRequest({ headers: { host: tenant + '.mken.live' }, query: { tenant: tenant } });
  const userId = 'usr-c2-' + tenant;
  let legacyPin = '';
  do {
    legacyPin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
  } while (queuePin.isKnownDefault(legacyPin));
  const user = queueHandler._memory.users[tenant].find(function (item) { return item.id === userId; });
  user.pin_code = legacyPin;

  const logs = [];
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error
  };
  function capture() { logs.push(Array.prototype.join.call(arguments, ' ')); }
  console.log = capture;
  console.warn = capture;
  console.error = capture;
  try {
    const login = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '198.51.100.70' }
      }),
      query: { tenant: tenant, action: 'staff-login' },
      body: { pin: legacyPin, userId: userId }
    });
    assert.strictEqual(login.statusCode, 200, JSON.stringify(login.body));
    const cookie = String(login.headers['Set-Cookie'] || '');
    assert.ok(cookie.includes('mkn_queue_staff='));
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('Secure'));
    assert.ok(cookie.includes('SameSite=Lax'));
    withoutPin(login.body, legacyPin);
    assert.strictEqual(login.body.token, undefined);
    assert.strictEqual(user.pin_code, undefined);
    assert.ok(String(user.pin_hash).indexOf('scrypt$') === 0);
    assert.ok(!logs.join('\n').includes(legacyPin));

    const blockedPin = queuePin.knownDefaultList()[0];
    const blockedUser = queueHandler._memory.users[tenant].find(function (item) {
      return item.id === 'usr-rec-' + tenant;
    });
    blockedUser.pin_code = blockedPin;
    delete blockedUser.pin_hash;
    const refused = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '198.51.100.71' }
      }),
      query: { tenant: tenant, action: 'staff-login' },
      body: { pin: blockedPin, userId: blockedUser.id }
    });
    assert.strictEqual(refused.statusCode, 401, JSON.stringify(refused.body));
    assert.strictEqual(refused.body.error, queuePin.defaultPinMessage());
    assert.strictEqual(blockedUser.pin_code, blockedPin);
    withoutPin(refused.body, blockedPin);
    assert.ok(!logs.join('\n').includes(blockedPin));

    const wrong = queuePin.generatePin();
    let last = null;
    for (let i = 0; i < 5; i++) {
      last = await call({
        staff: false,
        headers: tenantHeaders({
          staff: false,
          query: { tenant: tenant },
          headers: {
            'x-forwarded-for': '198.51.100.72',
            cookie: ''
          }
        }),
        query: { tenant: tenant, action: 'staff-login' },
        body: { pin: wrong, userId: userId }
      });
    }
    assert.strictEqual(last.statusCode, 429, JSON.stringify(last.body));
    assert.strictEqual(last.body.code, 'LOGIN_LOCKED');
    withoutPin(last.body, wrong);
    assert.ok(!logs.join('\n').includes(wrong));
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }
}

function runWorker(tenant, userId, times, databaseUrl) {
  return new Promise(function (resolve, reject) {
    const child = spawn(process.execPath, [
      path.join(__dirname, 'queue-login-limit-worker.cjs'),
      tenant,
      userId,
      String(times)
    ], {
      env: Object.assign({}, process.env, { QUEUE_DATABASE_URL: databaseUrl }),
      cwd: path.join(__dirname, '..')
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', function (chunk) { stdout += chunk; });
    child.stderr.on('data', function (chunk) { stderr += chunk; });
    child.on('close', function (code) {
      if (code !== 0) {
        reject(new Error('login worker exited ' + code + '\n' + stderr + '\n' + stdout));
        return;
      }
      const line = stdout.split('\n').filter(function (item) { return item.indexOf('RESULT ') === 0; }).pop();
      if (!line) {
        reject(new Error('login worker produced no result\n' + stderr + '\n' + stdout));
        return;
      }
      resolve(JSON.parse(line.slice('RESULT '.length)));
    });
  });
}

async function twoInstances() {
  let Client;
  try {
    Client = require('pg').Client;
  } catch (err) {
    console.log('[SKIP] queue login concurrency skipped: pg module not installed locally');
    return;
  }
  const databaseUrl = process.env.QUEUE_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/queue_test';
  const admin = new Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, '/postgres') });
  try {
    await admin.connect();
  } catch (err) {
    if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
      console.log('[SKIP] queue login concurrency skipped: local postgres not reachable (' + err.message + ')');
      return;
    }
    throw err;
  }
  const dbName = 'queue_test';
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await admin.query('CREATE DATABASE ' + dbName);
  await admin.end();

  const migrationPath = path.join(__dirname, '../db/migrations/2026-12-07-queue-login-attempts.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('queue_login_attempts'));
  assert.ok(!/CREATE POLICY/i.test(sql), 'login attempts must not add anon or authenticated policies');
  assert.ok(sql.includes('service_role'));

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(sql);
    const tenant = 'lockps' + Date.now();
    const userId = 'user-shared';
    await Promise.all([
      runWorker(tenant, userId, 3, databaseUrl),
      runWorker(tenant, userId, 3, databaseUrl)
    ]);
    const stored = await client.query(
      'SELECT failure_count, locked_until FROM public.queue_login_attempts WHERE tenant_slug = $1 AND subject_kind = $2 AND subject_key = $3',
      [tenant, 'user', userId]
    );
    assert.strictEqual(stored.rowCount, 1);
    const failureCount = Number(stored.rows[0].failure_count);
    assert.ok(failureCount >= 5 && failureCount <= 6, 'shared failure count was ' + failureCount);
    assert.ok(stored.rows[0].locked_until, 'five failures across two instances must lock the user');

    const previousUrl = process.env.QUEUE_DATABASE_URL;
    process.env.QUEUE_DATABASE_URL = databaseUrl;
    queueAuthLimit.resetForTests();
    try {
      const locked = await queueAuthLimit.beginAttempt({
        tenant: tenant,
        userId: userId,
        ip: '203.0.113.90'
      });
      assert.strictEqual(locked.ok, false);
      assert.strictEqual(locked.status, 429);
    } finally {
      if (previousUrl === undefined) delete process.env.QUEUE_DATABASE_URL;
      else process.env.QUEUE_DATABASE_URL = previousUrl;
      queueAuthLimit.resetForTests();
    }
  } finally {
    await client.query('DELETE FROM public.queue_login_attempts WHERE subject_key = $1', ['user-shared']);
    await client.end();
  }
  console.log('queue login concurrency: two instances shared one user lock');
}

function cookieValue(setCookie) {
  const match = String(setCookie || '').match(/mkn_queue_staff=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

async function sessionBinding() {
  const tenant = 'bind' + Date.now();
  ensureFromRequest({ headers: { host: tenant + '.mken.live' }, query: { tenant: tenant } });
  function staffRow() {
    return queueHandler._memory.users[tenant].find(function (item) { return item.id === 'usr-c1-' + tenant; });
  }
  const user = staffRow();
  user.session_epoch = 2;
  const pin = queuePin.generatePin();
  delete user.pin_code;
  user.pin_hash = queuePin.hashPin(pin);

  assert.strictEqual(queuePinReset.sessionIsStale([], {
    source: 'queue',
    userId: 'missing-user',
    role: 'counter_agent',
    counterId: null,
    sessionEpoch: 0
  }), true);
  assert.strictEqual(queuePinReset.sessionIsStale([{ id: 'owner-only', is_active: false }], {
    source: 'owner',
    userId: 'owner-only',
    role: 'admin',
    sessionEpoch: 0
  }), false);

  const login = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { 'x-forwarded-for': '198.51.100.80' }
    }),
    query: { tenant: tenant, action: 'staff-login' },
    body: { pin: pin, userId: user.id }
  });
  assert.strictEqual(login.statusCode, 200, JSON.stringify(login.body));
  assert.strictEqual(login.body.token, undefined);
  const token = cookieValue(login.headers['Set-Cookie']);
  assert.ok(token);
  const claims = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  assert.strictEqual(claims.sv, 2);
  assert.strictEqual(claims.role, 'counter_agent');

  function withToken(action, body, extraHeaders) {
    return call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: Object.assign({
          cookie: 'mkn_queue_staff=' + token,
          'x-forwarded-for': '198.51.100.81'
        }, extraHeaders || {})
      }),
      query: { tenant: tenant, action: action },
      body: body || {}
    });
  }

  const board = await withToken('staff-config');
  assert.strictEqual(board.statusCode, 200, JSON.stringify(board.body));

  const keptHash = user.pin_hash;
  const renamed = await call({
    query: { tenant: tenant, action: 'save-config' },
    body: {
      users: [{
        id: user.id,
        full_name: 'د. أحمد',
        session_epoch: 0,
        pin_hash: 'scrypt$client',
        pin: '',
        role: 'counter_agent'
      }]
    }
  });
  assert.strictEqual(renamed.statusCode, 200, JSON.stringify(renamed.body));
  assert.strictEqual(staffRow().session_epoch, 2);
  assert.strictEqual(staffRow().pin_hash, keptHash);
  assert.strictEqual(staffRow().role, 'counter_agent');

  const demoted = await call({
    query: { tenant: tenant, action: 'update-queue-staff' },
    body: { userId: user.id, role: 'receptionist', session_epoch: 0, pin_hash: 'scrypt$client' }
  });
  assert.strictEqual(demoted.statusCode, 200, JSON.stringify(demoted.body));
  assert.strictEqual(staffRow().role, 'receptionist');
  assert.strictEqual(staffRow().session_epoch, 3);
  assert.strictEqual(staffRow().pin_hash, keptHash);
  const staleRole = await withToken('staff-config');
  assert.strictEqual(staleRole.statusCode, 401, JSON.stringify(staleRole.body));
  assert.strictEqual(staleRole.body.code, 'SESSION_STALE');
  assert.ok(String(staleRole.headers['Set-Cookie'] || '').includes('Max-Age=0'));

  staffRow().role = 'counter_agent';
  staffRow().session_epoch = 3;
  const moved = await call({
    query: { tenant: tenant, action: 'save-config' },
    body: { users: [{ id: user.id, counter_id: 'cnt-2-' + tenant }] }
  });
  assert.strictEqual(moved.statusCode, 200, JSON.stringify(moved.body));
  assert.strictEqual(staffRow().counter_id, 'cnt-2-' + tenant);
  assert.strictEqual(staffRow().session_epoch, 4);

  const freshPin = queuePin.generatePin();
  const relogin = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { 'x-forwarded-for': '198.51.100.82' }
    }),
    query: { tenant: tenant, action: 'staff-login' },
    body: { pin: pin, userId: user.id }
  });
  assert.strictEqual(relogin.statusCode, 200, JSON.stringify(relogin.body));
  const live = cookieValue(relogin.headers['Set-Cookie']);
  async function asLive(action, body) {
    return call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { cookie: 'mkn_queue_staff=' + live, 'x-forwarded-for': '198.51.100.83' }
      }),
      query: { tenant: tenant, action: action },
      body: body || {}
    });
  }
  const current = await asLive('staff-config');
  assert.strictEqual(current.statusCode, 200, JSON.stringify(current.body));

  const disabled = await call({
    query: { tenant: tenant, action: 'update-queue-staff' },
    body: { userId: user.id, is_active: false }
  });
  assert.strictEqual(disabled.statusCode, 200, JSON.stringify(disabled.body));
  assert.strictEqual(staffRow().is_active, false);
  assert.strictEqual(staffRow().session_epoch, 5);
  const staleDisabled = await asLive('staff-config');
  assert.strictEqual(staleDisabled.statusCode, 401);
  assert.strictEqual(staleDisabled.body.code, 'SESSION_STALE');

  staffRow().is_active = true;
  const pinned = await call({
    query: { tenant: tenant, action: 'save-config' },
    body: { users: [{ id: user.id, pin: freshPin }] }
  });
  assert.strictEqual(pinned.statusCode, 200, JSON.stringify(pinned.body));
  assert.ok(String(staffRow().pin_hash).indexOf('scrypt$') === 0);
  assert.strictEqual(queuePin.verifyHash(freshPin, staffRow().pin_hash), true);
  assert.strictEqual(staffRow().session_epoch, 6);
  const stalePin = await asLive('staff-config');
  assert.strictEqual(stalePin.body.code, 'SESSION_STALE');

  const again = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { 'x-forwarded-for': '198.51.100.84' }
    }),
    query: { tenant: tenant, action: 'staff-login' },
    body: { pin: freshPin, userId: user.id }
  });
  assert.strictEqual(again.statusCode, 200, JSON.stringify(again.body));
  const sessionCookie = 'mkn_queue_staff=' + cookieValue(again.headers['Set-Cookie']);
  const staffDetails = mock({
    method: 'GET',
    url: '/api/v1/pos/get-ticket-details',
    staff: false,
    query: { tenant: tenant, ticket_id: 'missing-ticket' },
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: sessionCookie, 'x-forwarded-for': '198.51.100.88' }
    })
  });
  await ticketDetails(staffDetails.req, staffDetails.res);
  assert.notStrictEqual(staffDetails.res.statusCode, 401, JSON.stringify(staffDetails.res.body));
  assert.notStrictEqual(staffDetails.res.body && staffDetails.res.body.code, 'AUTH_REQUIRED');
  assert.notStrictEqual(staffDetails.res.body && staffDetails.res.body.code, 'SESSION_STALE');
  const epochBeforeLogout = staffRow().session_epoch;
  const loggedOut = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: sessionCookie, 'x-forwarded-for': '198.51.100.85' }
    }),
    query: { tenant: tenant, action: 'staff-logout' }
  });
  assert.strictEqual(loggedOut.statusCode, 200, JSON.stringify(loggedOut.body));
  assert.ok(String(loggedOut.headers['Set-Cookie'] || '').includes('Max-Age=0'));
  assert.strictEqual(staffRow().session_epoch, epochBeforeLogout + 1);
  const afterLogout = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: sessionCookie, 'x-forwarded-for': '198.51.100.86' }
    }),
    query: { tenant: tenant, action: 'staff-config' }
  });
  assert.strictEqual(afterLogout.statusCode, 401);
  assert.strictEqual(afterLogout.body.code, 'SESSION_STALE');

  const removed = queueHandler._memory.users[tenant].filter(function (item) { return item.id !== user.id; });
  queueHandler._memory.users[tenant] = removed;
  const ghost = queueGuard.signStaffToken({
    aud: 'queue',
    id: user.id,
    role: 'counter_agent',
    name: user.full_name,
    tenant_slug: tenant,
    counter: user.counter_id,
    sv: staffRow() ? staffRow().session_epoch : epochBeforeLogout + 1,
    exp: Date.now() + 60 * 60 * 1000
  });
  const missing = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: 'mkn_queue_staff=' + ghost, 'x-forwarded-for': '198.51.100.87' }
    }),
    query: { tenant: tenant, action: 'staff-config' }
  });
  assert.strictEqual(missing.statusCode, 401, JSON.stringify(missing.body));
  assert.strictEqual(missing.body.code, 'SESSION_STALE');

  const ownerDetails = mock({
    method: 'GET',
    url: '/api/v1/pos/get-ticket-details',
    query: { tenant: tenant, ticket_id: 'missing-ticket' },
    headers: tenantHeaders({ query: { tenant: tenant } })
  });
  await ticketDetails(ownerDetails.req, ownerDetails.res);
  assert.notStrictEqual(ownerDetails.res.statusCode, 401, JSON.stringify(ownerDetails.res.body));
  assert.notStrictEqual(ownerDetails.res.body && ownerDetails.res.body.code, 'AUTH_REQUIRED');
}

async function main() {
  await pinPolicy();
  await lockoutClock();
  rolesCoverEveryAction();
  await roleHttp();
  await loginHttp();
  await sessionBinding();
  await twoInstances();
  console.log('queue staff auth: pins, lockout, and roles passed');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
