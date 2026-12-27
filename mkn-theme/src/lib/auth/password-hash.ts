import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const DEFAULT_SCRYPT_N = 16384;
const DEFAULT_SCRYPT_R = 8;
const DEFAULT_SCRYPT_P = 1;
const DEFAULT_KEYLEN = 64;

function constantTimeHexEqual(aHex: string, bHex: string): boolean {
  if (!/^[0-9a-f]+$/i.test(aHex) || !/^[0-9a-f]+$/i.test(bHex)) return false;
  if (aHex.length !== bHex.length || aHex.length % 2 !== 0) return false;
  const aBuf = Buffer.from(aHex, "hex");
  const bBuf = Buffer.from(bHex, "hex");
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/**
 * Generates a salted scrypt hash in the format `scrypt$<saltHex>$<derivedHex>`.
 */
export function hashOperatorPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, DEFAULT_KEYLEN, {
    N: DEFAULT_SCRYPT_N,
    r: DEFAULT_SCRYPT_R,
    p: DEFAULT_SCRYPT_P,
  }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash.
 * Accepted formats:
 *   - `scrypt$<salt>$<derivedHex>` (default N=16384, r=8, p=1)
 *   - `scrypt:<salt>:<derivedHex>`
 *   - `scrypt$<N>$<r>$<p>$<salt>$<derivedHex>`
 *
 * Fails closed for empty, malformed, or unsupported hash formats.
 */
export function verifyOperatorPasswordHash(password: string, storedHash: string | null | undefined): boolean {
  if (typeof password !== "string" || !password) return false;
  if (typeof storedHash !== "string") return false;
  const trimmed = storedHash.trim();
  if (!trimmed) return false;

  const normalized = trimmed.startsWith("$scrypt$") ? trimmed.slice(1) : trimmed;
  const parts = normalized.includes("$") ? normalized.split("$") : normalized.split(":");

  if (parts[0]?.toLowerCase() !== "scrypt") return false;

  try {
    if (parts.length === 3) {
      const [, salt, expectedHex] = parts;
      if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false;
      const keylen = expectedHex.length / 2;
      if (keylen < 16 || keylen > 128) return false;
      const derived = scryptSync(password, salt, keylen, {
        N: DEFAULT_SCRYPT_N,
        r: DEFAULT_SCRYPT_R,
        p: DEFAULT_SCRYPT_P,
      }).toString("hex");
      return constantTimeHexEqual(derived, expectedHex);
    }

    if (parts.length === 6) {
      const [, nRaw, rRaw, pRaw, salt, expectedHex] = parts;
      const N = Number(nRaw);
      const r = Number(rRaw);
      const p = Number(pRaw);
      if (
        !Number.isInteger(N) ||
        !Number.isInteger(r) ||
        !Number.isInteger(p) ||
        N < 1024 ||
        N > 131072 ||
        r < 1 ||
        r > 32 ||
        p < 1 ||
        p > 8 ||
        !salt ||
        !expectedHex ||
        expectedHex.length % 2 !== 0
      ) {
        return false;
      }
      const keylen = expectedHex.length / 2;
      if (keylen < 16 || keylen > 128) return false;
      const derived = scryptSync(password, salt, keylen, {
        N,
        r,
        p,
        maxmem: 128 * 1024 * 1024,
      }).toString("hex");
      return constantTimeHexEqual(derived, expectedHex);
    }
  } catch {
    return false;
  }

  return false;
}
