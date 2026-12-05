'use strict';

/**
 * Staff portal auth decisions shared by the Next routes and the unit tests.
 * PIN checks and appointment reads/writes happen with the service role in the
 * route; this module only decides status codes and which staff/tenant a
 * signed session may touch. It never sees the PIN hash or a database client.
 */

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

const STAFF_TASK_STATUSES = new Set([
  'pending',
  'started',
  'completed',
  'confirmed',
  'cancelled'
]);

const UNAUTH = {
  status: 401,
  body: { success: false, message: 'الجلسة منتهية، يرجى تسجيل الدخول' }
};

const INVALID = {
  status: 401,
  body: { success: false, message: 'بيانات الدخول غير صحيحة أو الحساب غير نشط' }
};

function createPinLockout(options) {
  const maxFailures = (options && options.maxFailures) || MAX_FAILURES;
  const lockMs = (options && options.lockMs) || LOCK_MS;
  const nowFn = (options && options.now) || function () { return Date.now(); };
  const buckets = new Map();

  function live(key, now) {
    const bucket = buckets.get(key);
    if (!bucket) return null;
    if (bucket.lockedUntil && bucket.lockedUntil <= now) {
      buckets.delete(key);
      return null;
    }
    return bucket;
  }

  return {
    check(key) {
      const now = nowFn();
      const bucket = live(key, now);
      if (bucket && bucket.lockedUntil > now) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000))
        };
      }
      return { locked: false, retryAfterSec: 0 };
    },
    recordFailure(key) {
      const now = nowFn();
      const bucket = live(key, now);
      const failures = (bucket ? bucket.failures : 0) + 1;
      if (failures >= maxFailures) {
        buckets.set(key, { failures: failures, lockedUntil: now + lockMs });
        return {
          locked: true,
          failures: failures,
          retryAfterSec: Math.max(1, Math.ceil(lockMs / 1000))
        };
      }
      buckets.set(key, { failures: failures, lockedUntil: 0 });
      return { locked: false, failures: failures, retryAfterSec: 0 };
    },
    clear(key) {
      buckets.delete(key);
    }
  };
}

const defaultPinLockout = createPinLockout();

function lockKey(ip, tenantSlug, phone) {
  return [
    String(ip || 'unknown').trim() || 'unknown',
    String(tenantSlug || '').trim().toLowerCase(),
    String(phone || '').trim()
  ].join('|');
}

function staffSessionScope(session) {
  if (!session || session.kind !== 'staff') return null;
  if (!session.id || !session.tenantSlug) return null;
  return {
    staffId: String(session.id),
    tenantSlug: String(session.tenantSlug),
    activities: Array.isArray(session.activities) ? session.activities : []
  };
}

function evaluateStaffAppointmentsRead(session) {
  const scope = staffSessionScope(session);
  if (!scope) return UNAUTH;
  return { status: 200, scope: scope };
}

function evaluateStaffAppointmentUpdate(session, input) {
  const gate = evaluateStaffAppointmentsRead(session);
  if (gate.status !== 200) return gate;
  const appointmentId = input && typeof input.appointmentId === 'string'
    ? input.appointmentId.trim()
    : '';
  const status = input && input.status;
  if (!appointmentId) {
    return { status: 400, body: { success: false, message: 'معرّف الموعد مطلوب' } };
  }
  if (!STAFF_TASK_STATUSES.has(status)) {
    return { status: 400, body: { success: false, message: 'حالة غير صحيحة' } };
  }
  return {
    status: 200,
    scope: {
      staffId: gate.scope.staffId,
      tenantSlug: gate.scope.tenantSlug,
      appointmentId: appointmentId,
      status: status
    }
  };
}

function lockedResponse(retryAfterSec) {
  return {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSec) },
    body: { success: false, message: 'محاولات كثيرة، حاول بعد قليل' }
  };
}

async function evaluateStaffPinLogin(args) {
  const lockout = (args && args.lockout) || defaultPinLockout;
  const key = lockKey(args && args.ip, args && args.tenantSlug, args && args.phone);
  const gate = lockout.check(key);
  if (gate.locked) return lockedResponse(gate.retryAfterSec);

  const tenantSlug = String((args && args.tenantSlug) || '').trim().toLowerCase();
  const phone = String((args && args.phone) || '').trim();
  const pin = String((args && args.pin) || '').trim();
  if (!tenantSlug || !phone || !pin) return INVALID;

  const verified = await args.verifyPin({ tenantSlug: tenantSlug, phone: phone, pin: pin });
  if (verified && verified.unavailable) {
    return {
      status: verified.status || 503,
      body: { success: false, message: verified.message || 'قاعدة البيانات غير مهيأة على الخادم' }
    };
  }
  if (!verified || !verified.ok || !verified.member) {
    const after = lockout.recordFailure(key);
    if (after.locked) return lockedResponse(after.retryAfterSec);
    return INVALID;
  }

  lockout.clear(key);
  return { status: 200, member: verified.member };
}

module.exports = {
  MAX_FAILURES,
  LOCK_MS,
  STAFF_TASK_STATUSES,
  createPinLockout,
  defaultPinLockout,
  lockKey,
  evaluateStaffAppointmentsRead,
  evaluateStaffAppointmentUpdate,
  evaluateStaffPinLogin
};
