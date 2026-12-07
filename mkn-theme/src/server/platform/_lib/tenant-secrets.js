'use strict';

const crypto = require('node:crypto');

/**
 * Server-only AES-256-GCM encryption for tenant secrets stored in `config_data`.
 * Matches `mkn-theme/src/lib/mken/tenant-secrets.ts` (`enc:v1:<iv>:<tag>:<ct>`).
 * Reads key from `process.env.TOKEN_ENCRYPTION_KEY`, falling back to `process.env.TENANT_SECRETS_KEY`.
 */

const CIPHER_ALGO = 'aes-256-gcm';
const PREFIX = 'enc:v1:';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function normalizeEnvSecret(raw) {
  if (!raw || raw === 'undefined') return '';
  return String(raw).trim().replace(/^['"]|['"]$/g, '');
}

function readSecretEnv() {
  return (
    normalizeEnvSecret(process.env.TOKEN_ENCRYPTION_KEY) ||
    normalizeEnvSecret(process.env.TENANT_SECRETS_KEY)
  );
}

function deriveKey() {
  const secret = readSecretEnv();
  if (!secret) {
    throw new Error('TOKEN_ENCRYPTION_KEY (أو TENANT_SECRETS_KEY) غير مهيّأ على الخادم');
  }
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function hasTenantSecretsKey() {
  return Boolean(readSecretEnv());
}

function isEncryptedTenantSecret(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function encryptTenantSecret(plaintext) {
  if (!plaintext || typeof plaintext !== 'string') return '';
  if (isEncryptedTenantSecret(plaintext)) return plaintext;

  const key = deriveKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptTenantSecret(value) {
  if (!value || typeof value !== 'string') return '';

  // Temporary legacy fallback: allow reading existing unencrypted tokens.
  if (!isEncryptedTenantSecret(value)) {
    return value;
  }

  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('صيغة التوكن المشفر غير صالحة');
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('صيغة التوكن المشفر غير صالحة');
  }

  const key = deriveKey();
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

module.exports = {
  hasTenantSecretsKey,
  isEncryptedTenantSecret,
  encryptTenantSecret,
  decryptTenantSecret,
};
