'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const queueGuard = require('../mkn-theme/src/server/platform/_lib/queue-guard');
const queuePin = require('../mkn-theme/src/server/platform/_lib/queue-pin');
const queuePersist = require('../mkn-theme/src/server/platform/_lib/queue-persist');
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

function cookieValue(setCookie) {
  const match = String(setCookie || '').match(/mkn_queue_staff=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

function assertNoPinLeak(payload, pin) {
  const text = JSON.stringify(payload || {});
  if (pin) {
    assert.ok(!text.includes(pin), 'PIN leaked in response: ' + text);
  }
  assert.ok(!text.includes('pin_hash'), 'pin_hash leaked in response');
  assert.ok(!text.includes('pin_code'), 'pin_code leaked in response');
  assert.ok(!text.includes('temporaryPin'), 'temporaryPin must not appear in subsequent responses');
}

async function testAdminOnlyRbac() {
  const actions = [
    'list-queue-users',
    'upsert-queue-user',
    'set-queue-user-pin',
    'disable-queue-user'
  ];
  actions.forEach(function (action) {
    assert.strictEqual(queueGuard.ACTION_ROLES[action], 'admin', action + ' must be admin-only');
  });

  const tenant = 'qstaffrbac' + Date.now();
  ensureFromRequest({ headers: { host: tenant + '.mken.live' }, query: { tenant: tenant } });

  // Unauthenticated caller must get 401
  for (const action of actions) {
    const anon = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': '198.51.100.11' }
      }),
      query: { tenant: tenant, action: action },
      body: {}
    });
    assert.strictEqual(anon.statusCode, 401, action + ' should reject unauthenticated');
  }

  // Counter agent must get 403 on all 4 actions
  const counterToken = queueGuard.signStaffToken({
    aud: 'queue',
    id: 'usr-c1-' + tenant,
    role: 'counter_agent',
    name: 'د. أحمد',
    tenant_slug: tenant,
    counter: 'cnt-1-' + tenant,
    sv: 0,
    exp: Date.now() + 60 * 60 * 1000
  });
  for (const action of actions) {
    const res = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: {
          cookie: 'mkn_queue_staff=' + counterToken,
          'x-forwarded-for': '198.51.100.12'
        }
      }),
      query: { tenant: tenant, action: action },
      body: { full_name: 'موظف', role: 'counter_agent', userId: 'usr-c1-' + tenant }
    });
    assert.strictEqual(res.statusCode, 403, action + ' should forbid counter_agent');
    assert.strictEqual(res.body.code, 'FORBIDDEN');
  }

  // Receptionist must get 403 on all 4 actions
  const recToken = queueGuard.signStaffToken({
    aud: 'queue',
    id: 'usr-rec-' + tenant,
    role: 'receptionist',
    name: 'موظف الاستقبال',
    tenant_slug: tenant,
    counter: null,
    sv: 0,
    exp: Date.now() + 60 * 60 * 1000
  });
  for (const action of actions) {
    const res = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: {
          cookie: 'mkn_queue_staff=' + recToken,
          'x-forwarded-for': '198.51.100.13'
        }
      }),
      query: { tenant: tenant, action: action },
      body: { full_name: 'موظف', role: 'counter_agent', userId: 'usr-c1-' + tenant }
    });
    assert.strictEqual(res.statusCode, 403, action + ' should forbid receptionist');
    assert.strictEqual(res.body.code, 'FORBIDDEN');
  }

  // Owner cookie scoped to counter_agent must also be forbidden
  const scopedAdminCookie = 'mkn_admin_session=' + queueGuard.signStaffSession({
    email: 'counter@' + tenant + '.test',
    role: 'client',
    clientSlug: tenant,
    queueRole: 'counter_agent'
  });
  const scopedList = await call({
    staff: false,
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: scopedAdminCookie, 'x-forwarded-for': '198.51.100.14' }
    }),
    query: { tenant: tenant, action: 'list-queue-users' }
  });
  assert.strictEqual(scopedList.statusCode, 403);
  assert.strictEqual(scopedList.body.code, 'FORBIDDEN');

  // Client admin session with access === 'sales' must NOT resolve as an admin actor and must get 403 on all 4 actions
  const salesAdminCookie = 'mkn_admin_session=' + queueGuard.signStaffSession({
    email: 'cashier@' + tenant + '.test',
    role: 'client',
    clientSlug: tenant,
    access: 'sales'
  });
  const salesActor = queueGuard.resolveQueueActor({
    headers: tenantHeaders({
      staff: false,
      query: { tenant: tenant },
      headers: { cookie: salesAdminCookie, 'x-forwarded-for': '198.51.100.15' }
    }),
    query: { tenant: tenant },
    body: {}
  });
  assert.strictEqual(salesActor, null, 'sales-access client session must not resolve to a queue actor');
  for (const action of actions) {
    const res = await call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { cookie: salesAdminCookie, 'x-forwarded-for': '198.51.100.15' }
      }),
      query: { tenant: tenant, action: action },
      body: { full_name: 'موظف', role: 'counter_agent', userId: 'usr-c1-' + tenant }
    });
    assert.strictEqual(res.statusCode, 403, action + ' should forbid sales-access client session');
    assert.strictEqual(res.body.code, 'FORBIDDEN');
  }
}

async function testLifecycleEpochPinAndCounterBinding() {
  const tenant = 'qstafflife' + Date.now();
  ensureFromRequest({ headers: { host: tenant + '.mken.live' }, query: { tenant: tenant } });

  const counter1Id = 'cnt-1-' + tenant;
  const counter2Id = 'cnt-2-' + tenant;

  // 1. Create a new counter_agent bound to counter1 with optional Saudi phone
  const created = await call({
    query: { tenant: tenant, action: 'upsert-queue-user' },
    body: {
      full_name: 'نورة القحطاني',
      phone: '0551234567',
      role: 'counter_agent',
      counter_id: counter1Id
    }
  });
  assert.strictEqual(created.statusCode, 201, JSON.stringify(created.body));
  assert.strictEqual(created.body.ok, true);
  assert.ok(/^\d{6}$/.test(created.body.temporaryPin), 'expected 6-digit temporaryPin');
  const firstPin = created.body.temporaryPin;
  const userId = created.body.user.id;
  assert.strictEqual(created.body.user.full_name, 'نورة القحطاني');
  assert.strictEqual(created.body.user.phone, '+966551234567');
  assert.strictEqual(created.body.user.role, 'counter_agent');
  assert.strictEqual(created.body.user.counter_id, counter1Id);
  assert.strictEqual(created.body.user.is_active, true);
  assert.strictEqual(created.body.user.has_pin, true);
  assert.strictEqual(created.body.user.session_epoch, 1);

  // Stored user record must be serialized as kind:'user' in queue_runtime_records without plaintext PIN
  const storedUser = queueHandler._memory.users[tenant].find(function (u) { return u.id === userId; });
  assert.ok(storedUser, 'user must exist in MEMORY_DB.users');
  assert.ok(String(storedUser.pin_hash || '').startsWith('scrypt$'), 'PIN must be stored as scrypt hash');
  assert.strictEqual(storedUser.pin_code, undefined);
  assert.strictEqual(storedUser.pin, undefined);
  assert.strictEqual(queuePin.verifyHash(firstPin, storedUser.pin_hash), true);

  const serialized = JSON.parse(queuePersist.fingerprint(tenant, queueHandler._memory));
  const serializedUserRow = serialized.find(function (row) {
    return row.kind === 'user' && row.id === tenant + ':user:' + userId;
  });
  assert.ok(serializedUserRow, 'user must serialize as kind=user for queue_runtime_records');

  // Counter must be linked by user ID (current_user_id), not just text operator_name
  const counter1 = queueHandler._memory.counters[tenant].find(function (c) { return c.id === counter1Id; });
  assert.strictEqual(counter1.current_user_id, userId);
  assert.strictEqual(counter1.operator_name, 'نورة القحطاني');

  // 2. list-queue-users must NEVER return the PIN after initial creation
  const listed = await call({
    query: { tenant: tenant, action: 'list-queue-users' }
  });
  assert.strictEqual(listed.statusCode, 200, JSON.stringify(listed.body));
  assertNoPinLeak(listed.body, firstPin);
  const listedUser = listed.body.users.find(function (u) { return u.id === userId; });
  assert.ok(listedUser);
  assert.strictEqual(listedUser.counter_id, counter1Id);
  const listedCounter1 = listed.body.counters.find(function (c) { return c.id === counter1Id; });
  assert.strictEqual(listedCounter1.current_user_id, userId);

  // 3. Log in as the created user with temporaryPin
  async function loginWith(pin, ip) {
    return call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: { 'x-forwarded-for': ip }
      }),
      query: { tenant: tenant, action: 'staff-login' },
      body: { userId: userId, pin: pin }
    });
  }

  async function callAs(token, action, body, ip) {
    return call({
      staff: false,
      headers: tenantHeaders({
        staff: false,
        query: { tenant: tenant },
        headers: {
          cookie: 'mkn_queue_staff=' + token,
          'x-forwarded-for': ip
        }
      }),
      query: { tenant: tenant, action: action },
      body: body || {}
    });
  }

  const login1 = await loginWith(firstPin, '198.51.100.21');
  assert.strictEqual(login1.statusCode, 200, JSON.stringify(login1.body));
  let token = cookieValue(login1.headers['Set-Cookie']);
  assert.ok(token);
  const okBoard = await callAs(token, 'staff-config', {}, '198.51.100.22');
  assert.strictEqual(okBoard.statusCode, 200);

  // 4. Changing counter bumps session_epoch and invalidates the old session immediately
  const movedCounter = await call({
    query: { tenant: tenant, action: 'upsert-queue-user' },
    body: { id: userId, counter_id: counter2Id }
  });
  assert.strictEqual(movedCounter.statusCode, 200, JSON.stringify(movedCounter.body));
  assertNoPinLeak(movedCounter.body, firstPin);
  assert.strictEqual(movedCounter.body.user.session_epoch, 2);
  assert.strictEqual(movedCounter.body.user.counter_id, counter2Id);
  assert.strictEqual(counter1.current_user_id, null, 'previous counter should be detached');
  const counter2 = queueHandler._memory.counters[tenant].find(function (c) { return c.id === counter2Id; });
  assert.strictEqual(counter2.current_user_id, userId, 'new counter should bind to userId');

  const afterMove = await callAs(token, 'staff-config', {}, '198.51.100.23');
  assert.strictEqual(afterMove.statusCode, 401);
  assert.strictEqual(afterMove.body.code, 'SESSION_STALE');

  // Re-login after counter move
  const login2 = await loginWith(firstPin, '198.51.100.24');
  assert.strictEqual(login2.statusCode, 200);
  token = cookieValue(login2.headers['Set-Cookie']);

  // 5. Changing role bumps session_epoch and invalidates the old session immediately
  const roleChanged = await call({
    query: { tenant: tenant, action: 'upsert-queue-user' },
    body: { id: userId, role: 'receptionist' }
  });
  assert.strictEqual(roleChanged.statusCode, 200, JSON.stringify(roleChanged.body));
  assertNoPinLeak(roleChanged.body, firstPin);
  assert.strictEqual(roleChanged.body.user.role, 'receptionist');
  assert.strictEqual(roleChanged.body.user.session_epoch, 3);

  const afterRole = await callAs(token, 'staff-config', {}, '198.51.100.25');
  assert.strictEqual(afterRole.statusCode, 401);
  assert.strictEqual(afterRole.body.code, 'SESSION_STALE');

  // Re-login after role change
  const login3 = await loginWith(firstPin, '198.51.100.26');
  assert.strictEqual(login3.statusCode, 200);
  token = cookieValue(login3.headers['Set-Cookie']);

  // 6. set-queue-user-pin generates a new 6-digit temporaryPin ONCE, bumps session_epoch, drops old session & old PIN
  const resetPinRes = await call({
    query: { tenant: tenant, action: 'set-queue-user-pin' },
    body: { userId: userId }
  });
  assert.strictEqual(resetPinRes.statusCode, 200, JSON.stringify(resetPinRes.body));
  assert.ok(/^\d{6}$/.test(resetPinRes.body.temporaryPin), 'expected 6-digit reset PIN');
  const secondPin = resetPinRes.body.temporaryPin;
  assert.strictEqual(resetPinRes.body.user.session_epoch, 4);

  const afterPinReset = await callAs(token, 'staff-config', {}, '198.51.100.27');
  assert.strictEqual(afterPinReset.statusCode, 401);
  assert.strictEqual(afterPinReset.body.code, 'SESSION_STALE');

  const listedAfterReset = await call({
    query: { tenant: tenant, action: 'list-queue-users' }
  });
  assertNoPinLeak(listedAfterReset.body, secondPin);

  if (secondPin !== firstPin) {
    const oldPinLogin = await loginWith(firstPin, '198.51.100.28');
    assert.strictEqual(oldPinLogin.statusCode, 401, 'old PIN must stop working after reset');
  }

  const login4 = await loginWith(secondPin, '198.51.100.29');
  assert.strictEqual(login4.statusCode, 200, JSON.stringify(login4.body));
  token = cookieValue(login4.headers['Set-Cookie']);
  const liveAgain = await callAs(token, 'staff-config', {}, '198.51.100.30');
  assert.strictEqual(liveAgain.statusCode, 200);

  // 7. disable-queue-user immediately cuts off active session, bumps session_epoch, detaches counter, and blocks re-login
  const disabled = await call({
    query: { tenant: tenant, action: 'disable-queue-user' },
    body: { userId: userId }
  });
  assert.strictEqual(disabled.statusCode, 200, JSON.stringify(disabled.body));
  assertNoPinLeak(disabled.body, secondPin);
  assert.strictEqual(disabled.body.user.is_active, false);
  assert.strictEqual(disabled.body.user.session_epoch, 5);
  assert.strictEqual(counter2.current_user_id, null, 'disabling user must detach counter');

  const afterDisable = await callAs(token, 'staff-config', {}, '198.51.100.31');
  assert.strictEqual(afterDisable.statusCode, 401);
  assert.strictEqual(afterDisable.body.code, 'SESSION_STALE');
  assert.ok(String(afterDisable.headers['Set-Cookie'] || '').includes('Max-Age=0'));

  const blockedRelogin = await loginWith(secondPin, '198.51.100.32');
  assert.strictEqual(blockedRelogin.statusCode, 401, 'disabled user must not be able to log back in');

  // 8. Re-enabling via upsert-queue-user also bumps session_epoch
  const reactivated = await call({
    query: { tenant: tenant, action: 'upsert-queue-user' },
    body: { id: userId, is_active: true }
  });
  assert.strictEqual(reactivated.statusCode, 200);
  assert.strictEqual(reactivated.body.user.is_active, true);
  assert.strictEqual(reactivated.body.user.session_epoch, 6);
}

function testPageAndHelperStructure() {
  const pagePath = path.join(__dirname, '../mkn-theme/src/app/admin/queue/staff/page.tsx');
  const helperPath = path.join(__dirname, '../mkn-theme/src/lib/mken/queue-staff.ts');
  const pageSrc = fs.readFileSync(pagePath, 'utf8');
  const helperSrc = fs.readFileSync(helperPath, 'utf8');

  assert.ok(pageSrc.includes('dir="rtl"') || pageSrc.includes('dir={dir}'), 'admin queue staff page must set dynamic or RTL dir');
  assert.ok(pageSrc.includes('lang="ar"') || pageSrc.includes('lang={locale}'), 'admin queue staff page must declare dynamic or Arabic lang');
  assert.ok(pageSrc.includes('canAccessQueueStaffAdmin'), 'page must enforce admin-only access guard');
  assert.ok(pageSrc.includes('temporaryPin'), 'page must handle one-time temporary PIN');
  assert.ok(pageSrc.includes('تعطيل'), 'page must include disable button');
  assert.ok(pageSrc.includes('إعادة تعيين'), 'page must include reset PIN button');
  assert.ok(pageSrc.includes('window.confirm('), 'page must confirm before destructive actions');

  assert.ok(helperSrc.includes('list-queue-users'), 'helper must call list-queue-users');
  assert.ok(helperSrc.includes('upsert-queue-user'), 'helper must call upsert-queue-user');
  assert.ok(helperSrc.includes('set-queue-user-pin'), 'helper must call set-queue-user-pin');
  assert.ok(helperSrc.includes('disable-queue-user'), 'helper must call disable-queue-user');
  assert.ok(helperSrc.includes('counter_agent'), 'helper must support counter_agent role');
  assert.ok(helperSrc.includes('receptionist'), 'helper must support receptionist role');
  assert.ok(helperSrc.includes('current_user_id'), 'helper must resolve counter by user ID');
  assert.ok(!/\.operator_name\b|operator_name\s*:/.test(helperSrc), 'helper must not bind counters by operator_name');
}

async function main() {
  await testAdminOnlyRbac();
  await testLifecycleEpochPinAndCounterBinding();
  testPageAndHelperStructure();
  console.log('queue staff admin: actions, RBAC, session_epoch, and counter binding passed');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
