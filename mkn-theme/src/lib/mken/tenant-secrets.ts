import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Server-only AES-256-GCM encryption for sensitive tenant secrets stored inside
 * `mken_saas_clients.config_data` (such as WhatsApp API tokens).
 *
 * Format: `enc:v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>`
 * Key env var: `TOKEN_ENCRYPTION_KEY` (primary), falling back to `TENANT_SECRETS_KEY`
 * (never hardcoded, never exposed to browser).
 *
 * Legacy unencrypted values (without the `enc:v1:` prefix) are returned as-is
 * by `decryptTenantSecret` as a temporary migration fallback.
 */

const CIPHER_ALGO = "aes-256-gcm";
const PREFIX = "enc:v1:";
const IV_LENGTH = 12; // 96-bit IV recommended for GCM
const AUTH_TAG_LENGTH = 16;

function normalizeEnvSecret(raw: string | undefined): string {
  if (!raw || raw === "undefined") return "";
  return raw.trim().replace(/^['"]|['"]$/g, "");
}

function readSecretEnv(): string {
  return (
    normalizeEnvSecret(process.env.TOKEN_ENCRYPTION_KEY) ||
    normalizeEnvSecret(process.env.TENANT_SECRETS_KEY)
  );
}

function deriveKey(): Buffer {
  const secret = readSecretEnv();
  if (!secret) {
    throw new Error("TOKEN_ENCRYPTION_KEY (أو TENANT_SECRETS_KEY) غير مهيّأ على الخادم");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function hasTenantSecretsKey(): boolean {
  return Boolean(readSecretEnv());
}

export function isEncryptedTenantSecret(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptTenantSecret(plaintext: string): string {
  if (!plaintext || typeof plaintext !== "string") return "";
  if (isEncryptedTenantSecret(plaintext)) return plaintext;

  const key = deriveKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(CIPHER_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptTenantSecret(value: string): string {
  if (!value || typeof value !== "string") return "";

  // Temporary legacy fallback: allow reading existing unencrypted tokens.
  if (!isEncryptedTenantSecret(value)) {
    return value;
  }

  const parts = value.slice(PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("صيغة التوكن المشفر غير صالحة");
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const encrypted = Buffer.from(encryptedHex, "hex");

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error("صيغة التوكن المشفر غير صالحة");
  }

  const key = deriveKey();
  const decipher = createDecipheriv(CIPHER_ALGO, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}
