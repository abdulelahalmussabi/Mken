import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";

/**
 * HMAC-SHA256 signed capability tokens for customer delivery tracking.
 *
 * Scopes a tracking link to a single `(tenantSlug, orderId, taskId)` tuple so
 * customers can view live delivery status under the merchant's identity without
 * login, while preventing IDOR or cross-tenant snooping.
 */

export interface DeliveryTrackingTokenPayload {
  v: 1;
  tid: string;
  oid: string;
  tsk: string;
  exp: number;
}

export interface VerifiedDeliveryTrackingToken {
  valid: boolean;
  tenantSlug?: string;
  orderId?: string;
  taskId?: string;
  expiresAt?: string;
  error?: string;
  code?: "MISSING_SECRET" | "INVALID_FORMAT" | "BAD_SIGNATURE" | "EXPIRED" | "TENANT_MISMATCH";
}

function readTrackingSecret(): string {
  const candidates = [
    process.env.CAPABILITY_TOKEN_SECRET,
    process.env.ADMIN_SESSION_SECRET,
    process.env.TOKEN_ENCRYPTION_KEY,
  ];
  for (const raw of candidates) {
    const cleaned = typeof raw === "string" ? raw.trim().replace(/^['"]|['"]$/g, "") : "";
    if (cleaned && cleaned !== "undefined" && cleaned.length >= 16) {
      return cleaned;
    }
  }
  return "";
}

function deriveKey(): Buffer | null {
  const secret = readTrackingSecret();
  if (!secret) return null;
  return createHash("sha256").update(`MKEN_DELIVERY_TRACK_V1:${secret}`, "utf8").digest();
}

export function hashDeliveryTrackingToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function createDeliveryTrackingToken(input: {
  tenantSlug: string;
  orderId: string;
  taskId: string;
  ttlDays?: number;
  issuedAtMs?: number;
}): { token: string; tokenHash: string; expiresAt: string } | null {
  const key = deriveKey();
  if (!key) return null;

  const tid = canonicalTenantSlug(input.tenantSlug);
  const oid = String(input.orderId || "").trim();
  const tsk = String(input.taskId || "").trim();
  if (!tid || !oid || !tsk) return null;

  const baseMs =
    typeof input.issuedAtMs === "number" && Number.isFinite(input.issuedAtMs)
      ? input.issuedAtMs
      : Date.now();
  const ttlSeconds = Math.max(1, Math.round((input.ttlDays ?? 14) * 86400));
  const exp = Math.floor(baseMs / 1000) + ttlSeconds;
  const payload: DeliveryTrackingTokenPayload = { v: 1, tid, oid, tsk, exp };

  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(body, "utf8").digest("base64url");
  const token = `${body}.${sig}`;

  return {
    token,
    tokenHash: hashDeliveryTrackingToken(token),
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyDeliveryTrackingToken(
  token: string,
  expectedTenantSlug?: string | null
): VerifiedDeliveryTrackingToken {
  const key = deriveKey();
  if (!key) {
    return { valid: false, code: "MISSING_SECRET", error: "Tracking secret is not configured" };
  }

  const raw = typeof token === "string" ? token.trim() : "";
  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, code: "INVALID_FORMAT", error: "رابط التتبع غير صالح" };
  }

  const [body, sig] = parts;
  const expectedSig = createHmac("sha256", key).update(body, "utf8").digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, code: "BAD_SIGNATURE", error: "رابط التتبع غير موثوق" };
  }

  let parsed: DeliveryTrackingTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as DeliveryTrackingTokenPayload;
  } catch {
    return { valid: false, code: "INVALID_FORMAT", error: "رابط التتبع غير صالح" };
  }

  if (parsed.v !== 1 || !parsed.tid || !parsed.oid || !parsed.tsk || typeof parsed.exp !== "number") {
    return { valid: false, code: "INVALID_FORMAT", error: "بيانات رابط التتبع ناقصة" };
  }

  if (Math.floor(Date.now() / 1000) > parsed.exp) {
    return { valid: false, code: "EXPIRED", error: "انتهت صلاحية رابط التتبع" };
  }

  const tokenTenant = canonicalTenantSlug(parsed.tid);
  if (expectedTenantSlug) {
    const expected = canonicalTenantSlug(expectedTenantSlug);
    if (expected && tokenTenant !== expected) {
      return {
        valid: false,
        code: "TENANT_MISMATCH",
        error: "رابط التتبع لا يخص هذا المتجر",
      };
    }
  }

  return {
    valid: true,
    tenantSlug: tokenTenant,
    orderId: parsed.oid,
    taskId: parsed.tsk,
    expiresAt: new Date(parsed.exp * 1000).toISOString(),
  };
}
