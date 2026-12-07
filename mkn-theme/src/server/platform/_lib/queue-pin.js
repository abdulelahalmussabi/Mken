'use strict';

const crypto = require('crypto');

/**
 * Queue staff PINs.
 * New or changed PINs are 6 digits, salted, and hashed with Node scrypt.
 * The old demo defaults are a denylist, not credentials: they are refused.
 * A stored PIN that is not one of those defaults may be checked once and is
 * then replaced with a scrypt hash. Plaintext is never logged here.
 */

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const KNOWN_DEFAULTS = new Set([
  '1111',
  '1234',
  '2345',
  '3456',
  '8888',
  '9999'
]);

const DEFAULT_PIN_MESSAGE = 'رمز الدخول الافتراضي لم يعد مقبولاً. اطلب من المدير تعيين رمز جديد.';
const WEAK_PIN_MESSAGE = 'رمز الدخول يجب أن يكون 6 أرقام، وليس أرقاماً مكررة أو متتالية.';

function digitsOnly(value) {
  return String(value == null ? '' : value).trim();
}

function isKnownDefault(pin) {
  return KNOWN_DEFAULTS.has(digitsOnly(pin));
}

function isRepeated(pin) {
  return /^(\d)\1+$/.test(digitsOnly(pin));
}

function isSequence(pin) {
  const value = digitsOnly(pin);
  if (!/^\d{2,}$/.test(value)) return false;
  let ascending = true;
  let descending = true;
  for (let i = 1; i < value.length; i++) {
    const prev = value.charCodeAt(i - 1);
    const curr = value.charCodeAt(i);
    if (curr !== prev + 1) ascending = false;
    if (curr !== prev - 1) descending = false;
  }
  return ascending || descending;
}

function assessNewPin(pin) {
  const value = digitsOnly(pin);
  if (!/^\d{6}$/.test(value) || isRepeated(value) || isSequence(value) || isKnownDefault(value)) {
    return { ok: false, code: 'WEAK_PIN', error: WEAK_PIN_MESSAGE };
  }
  return { ok: true, pin: value };
}

function scryptHash(pin, salt) {
  return crypto.scryptSync(pin, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM
  });
}

function hashPin(pin, purpose) {
  const value = digitsOnly(pin);
  if (purpose === 'legacy') {
    if (!value || isKnownDefault(value)) {
      const err = new Error('weak_pin');
      err.code = 'WEAK_PIN';
      throw err;
    }
  } else {
    const verdict = assessNewPin(value);
    if (!verdict.ok) {
      const err = new Error('weak_pin');
      err.code = 'WEAK_PIN';
      err.publicMessage = verdict.error;
      throw err;
    }
  }
  const salt = crypto.randomBytes(16);
  const hash = scryptHash(value, salt);
  return 'scrypt$' + [SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), hash.toString('base64')].join('$');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function verifyHash(pin, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!N || !r || !p) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], 'base64');
    expected = Buffer.from(parts[5], 'base64');
  } catch (err) {
    return false;
  }
  if (!salt.length || !expected.length) return false;
  const actual = crypto.scryptSync(digitsOnly(pin), salt, expected.length, {
    N: N,
    r: r,
    p: p,
    maxmem: SCRYPT_MAXMEM
  });
  return safeEqual(actual, expected);
}

function checkStored(user, pin) {
  if (!user) return 'bad';
  const value = digitsOnly(pin);
  if (!value) return 'bad';
  if (user.pin_hash && String(user.pin_hash).indexOf('scrypt$') === 0) {
    return verifyHash(value, user.pin_hash) ? 'ok' : 'bad';
  }
  const stored = user.pin_code == null ? '' : digitsOnly(user.pin_code);
  if (!stored || !safeEqual(stored, value)) return 'bad';
  if (isKnownDefault(stored)) return 'default';
  return 'legacy';
}

function matchActive(users, pin, filter) {
  const list = (users || []).filter(function (user) {
    return user && user.is_active !== false && (!filter || filter(user));
  });
  let found = null;
  for (let i = 0; i < list.length; i++) {
    const status = checkStored(list[i], pin);
    if (!found && (status === 'ok' || status === 'legacy' || status === 'default')) {
      found = { status: status, user: list[i] };
    }
  }
  return found || { status: 'bad', user: null };
}

function rehashLegacy(user, pin) {
  user.pin_hash = hashPin(pin, 'legacy');
  delete user.pin_code;
  return user.pin_hash;
}

function generatePin() {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (assessNewPin(pin).ok) return pin;
  }
  throw new Error('could not generate a queue pin');
}

function knownDefaultList() {
  return Array.from(KNOWN_DEFAULTS);
}

module.exports = {
  DEFAULT_PIN_MESSAGE: DEFAULT_PIN_MESSAGE,
  WEAK_PIN_MESSAGE: WEAK_PIN_MESSAGE,
  assessNewPin: assessNewPin,
  isKnownDefault: isKnownDefault,
  isRepeated: isRepeated,
  isSequence: isSequence,
  hashPin: hashPin,
  verifyHash: verifyHash,
  checkStored: checkStored,
  matchActive: matchActive,
  rehashLegacy: rehashLegacy,
  generatePin: generatePin,
  knownDefaultList: knownDefaultList,
  defaultPinMessage: function () { return DEFAULT_PIN_MESSAGE; }
};
