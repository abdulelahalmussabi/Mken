'use strict';

const assert = require('assert');
const {
  MAX_FAILURES,
  createPinLockout,
  evaluateStaffAppointmentsRead,
  evaluateStaffAppointmentUpdate,
  evaluateStaffPinLogin
} = require('../mkn-theme/src/server/platform/_lib/staff-portal-auth');

function session(overrides) {
  return Object.assign({
    kind: 'staff',
    id: 'stf_1',
    name: 'فني',
    role: 'technician',
    phone: '0550000000',
    tenantSlug: 'rewa',
    activities: ['storefront']
  }, overrides || {});
}

async function run() {
  const read = evaluateStaffAppointmentsRead(null);
  assert.strictEqual(read.status, 401, 'GET appointments without session');
  assert.strictEqual(read.body.success, false);

  const forged = evaluateStaffAppointmentsRead({ id: 'stf_1', tenantSlug: 'rewa' });
  assert.strictEqual(forged.status, 401, 'session must be kind=staff');

  const update = evaluateStaffAppointmentUpdate(null, {
    appointmentId: 'apt_1',
    status: 'started',
    staffId: 'stf_other',
    tenantSlug: 'other'
  });
  assert.strictEqual(update.status, 401, 'PATCH appointment without session');

  const scoped = evaluateStaffAppointmentUpdate(session(), {
    appointmentId: 'apt_9',
    status: 'completed',
    staffId: 'stf_other',
    tenantSlug: 'other'
  });
  assert.strictEqual(scoped.status, 200);
  assert.strictEqual(scoped.scope.staffId, 'stf_1');
  assert.strictEqual(scoped.scope.tenantSlug, 'rewa');
  assert.strictEqual(scoped.scope.appointmentId, 'apt_9');
  assert.strictEqual(scoped.scope.status, 'completed');

  const badStatus = evaluateStaffAppointmentUpdate(session(), {
    appointmentId: 'apt_9',
    status: 'deleted'
  });
  assert.strictEqual(badStatus.status, 400);

  let verifyCalls = 0;
  const lockout = createPinLockout({
    maxFailures: MAX_FAILURES,
    lockMs: 15 * 60 * 1000,
    now: function () { return 1_700_000_000_000; }
  });

  async function wrongPin() {
    return evaluateStaffPinLogin({
      ip: '203.0.113.8',
      tenantSlug: 'Rewa',
      phone: '0551111111',
      pin: '0000',
      lockout: lockout,
      verifyPin: async function () {
        verifyCalls += 1;
        return { ok: false };
      }
    });
  }

  for (let i = 1; i < MAX_FAILURES; i += 1) {
    const attempt = await wrongPin();
    assert.strictEqual(attempt.status, 401, 'wrong PIN attempt ' + i);
    assert.strictEqual(attempt.body.success, false);
  }
  assert.strictEqual(verifyCalls, MAX_FAILURES - 1);

  const locked = await wrongPin();
  assert.strictEqual(locked.status, 429, 'lockout on the threshold failure');
  assert.strictEqual(locked.headers['Retry-After'], '900');
  assert.strictEqual(verifyCalls, MAX_FAILURES);

  const blocked = await wrongPin();
  assert.strictEqual(blocked.status, 429, 'further attempts stay locked');
  assert.strictEqual(verifyCalls, MAX_FAILURES, 'locked attempts do not call the verifier');

  const outage = await evaluateStaffPinLogin({
    ip: '198.51.100.4',
    tenantSlug: 'rewa',
    phone: '0552222222',
    pin: '1234',
    lockout: createPinLockout(),
    verifyPin: async function () {
      return { unavailable: true, status: 503, message: 'قاعدة البيانات غير مهيأة على الخادم' };
    }
  });
  assert.strictEqual(outage.status, 503);

  let accepted = 0;
  const fresh = createPinLockout({ maxFailures: 2, lockMs: 1000, now: function () { return 10; } });
  const miss = await evaluateStaffPinLogin({
    ip: '198.51.100.9',
    tenantSlug: 'rewa',
    phone: '0553333333',
    pin: '9999',
    lockout: fresh,
    verifyPin: async function () {
      return { ok: false };
    }
  });
  assert.strictEqual(miss.status, 401);
  const ok = await evaluateStaffPinLogin({
    ip: '198.51.100.9',
    tenantSlug: 'rewa',
    phone: '0553333333',
    pin: '1234',
    lockout: fresh,
    verifyPin: async function () {
      accepted += 1;
      return { ok: true, member: session() };
    }
  });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.member.tenantSlug, 'rewa');
  assert.strictEqual(accepted, 1);

  console.log('staff-portal-auth: unauthenticated 401, wrong PIN, lockout ok');
}

run().catch(function (error) {
  console.error(error);
  process.exit(1);
});
