'use strict';

const crypto = require('crypto');

const PIN_LENGTH = 6;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;

// Legacy 4-digit defaults and common weak 6-digit codes are unconditionally rejected.
const REJECTED_PINS = new Set([
  '0000',
  '1111',
  '1234',
  '2345',
  '3456',
  '4567',
  '5678',
  '6789',
  '8888',
  '9999',
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999',
  '012345',
  '123456',
  '234567',
  '345678',
  '456789',
  '543210',
  '654321',
  '765432',
  '876543',
  '987654',
  '121212',
  '123123',
  '112233',
  '001122'
]);

function isSequentialDigits(pin) {
  const digits = pin.split('').map(Number);
  let asc = true;
  let desc = true;
  for (let i = 1; i < digits.length; i++) {
    if ((digits[i - 1] + 1) % 10 !== digits[i]) asc = false;
    if ((digits[i - 1] + 9) % 10 !== digits[i]) desc = false;
  }
  return asc || desc;
}

function isRepeatingPattern(pin) {
  if (/^(\d)\1{5}$/.test(pin)) return true;
  if (/^(\d{2})\1{2}$/.test(pin)) return true;
  if (/^(\d{3})\1$/.test(pin)) return true;
  return false;
}

function validatePin(rawPin) {
  const pin = String(rawPin == null ? '' : rawPin).trim();
  if (REJECTED_PINS.has(pin)) {
    return {
      ok: false,
      code: 'WEAK_PIN',
      error: 'رمز الدخول (PIN) مرفوض: لا يُسمح بالرموز الافتراضية أو الضعيفة.'
    };
  }
  if (!/^\d{6}$/.test(pin)) {
    return {
      ok: false,
      code: 'INVALID_PIN_FORMAT',
      error: 'رمز الدخول (PIN) يجب أن يتكون من 6 أرقام.'
    };
  }
  if (isRepeatingPattern(pin) || isSequentialDigits(pin)) {
    return {
      ok: false,
      code: 'WEAK_PIN',
      error: 'رمز الدخول (PIN) ضعيف جداً: تجنّب الأرقام المتكررة أو المتسلسلة.'
    };
  }
  return { ok: true, pin: pin };
}

function formatScryptRecord(saltBuf, derivedBuf, params) {
  const p = params || SCRYPT_PARAMS;
  return [
    'scrypt',
    String(p.N),
    String(p.r),
    String(p.p),
    saltBuf.toString('hex'),
    derivedBuf.toString('hex')
  ].join('$');
}

function parseScryptRecord(stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return null;
  const parts = stored.split('$');
  if (parts.length !== 6) return null;
  const N = parseInt(parts[1], 10);
  const r = parseInt(parts[2], 10);
  const p = parseInt(parts[3], 10);
  const saltHex = parts[4];
  const hashHex = parts[5];
  if (!Number.isFinite(N) || N < 16384 || !Number.isFinite(r) || r < 1 || !Number.isFinite(p) || p < 1) {
    return null;
  }
  if (!/^[0-9a-f]{16,}$/i.test(saltHex) || !/^[0-9a-f]{64,}$/i.test(hashHex)) {
    return null;
  }
  return {
    N: N,
    r: r,
    p: p,
    salt: Buffer.from(saltHex, 'hex'),
    hash: Buffer.from(hashHex, 'hex')
  };
}

function deriveScryptAsync(pin, salt, keylen, params) {
  return new Promise(function (resolve, reject) {
    crypto.scrypt(
      pin,
      salt,
      keylen,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: params.maxmem || SCRYPT_PARAMS.maxmem
      },
      function (err, derived) {
        if (err) reject(err);
        else resolve(derived);
      }
    );
  });
}

async function hashPin(rawPin) {
  const check = validatePin(rawPin);
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = check.code;
    throw err;
  }
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveScryptAsync(check.pin, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return formatScryptRecord(salt, derived, SCRYPT_PARAMS);
}

function hashPinSync(rawPin) {
  const check = validatePin(rawPin);
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = check.code;
    throw err;
  }
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = crypto.scryptSync(check.pin, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return formatScryptRecord(salt, derived, SCRYPT_PARAMS);
}

async function verifyPin(rawPin, storedHash) {
  const check = validatePin(rawPin);
  if (!check.ok) return false;
  const parsed = parseScryptRecord(storedHash);
  if (!parsed) return false;
  try {
    const derived = await deriveScryptAsync(check.pin, parsed.salt, parsed.hash.length, parsed);
    if (derived.length !== parsed.hash.length) return false;
    return crypto.timingSafeEqual(derived, parsed.hash);
  } catch (err) {
    return false;
  }
}

async function verifyUserPin(user, rawPin) {
  if (!user || user.is_active === false) return false;
  if (typeof user.pin_hash !== 'string' || !user.pin_hash) return false;
  return verifyPin(rawPin, user.pin_hash);
}

async function findMatchingUser(users, rawPin, options) {
  const check = validatePin(rawPin);
  if (!check.ok) return null;
  const list = Array.isArray(users) ? users : [];
  const allowedRoles = options && options.roles ? new Set(options.roles) : null;
  const targetUserId = options && options.userId ? String(options.userId).trim() : null;

  let matched = null;
  for (let i = 0; i < list.length; i++) {
    const user = list[i];
    if (!user || user.is_active === false) continue;
    if (targetUserId && user.id !== targetUserId) continue;
    if (allowedRoles && !allowedRoles.has(user.role)) continue;
    if (typeof user.pin_hash !== 'string' || !user.pin_hash) continue;
    const ok = await verifyUserPin(user, check.pin);
    if (ok && !matched) {
      matched = user;
    }
  }
  return matched;
}

function sanitizeUser(user) {
  if (!user || typeof user !== 'object') return user;
  const copy = Object.assign({}, user);
  const hasPin = Boolean(copy.pin_hash);
  delete copy.pin_code;
  delete copy.pin_hash;
  copy.has_pin = hasPin;
  return copy;
}

module.exports = {
  PIN_LENGTH: PIN_LENGTH,
  REJECTED_PINS: REJECTED_PINS,
  validatePin: validatePin,
  hashPin: hashPin,
  hashPinSync: hashPinSync,
  verifyPin: verifyPin,
  verifyUserPin: verifyUserPin,
  findMatchingUser: findMatchingUser,
  sanitizeUser: sanitizeUser
};
