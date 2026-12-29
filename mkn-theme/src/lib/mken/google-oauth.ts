import { createHmac, timingSafeEqual } from "crypto";
import {
  hostnameFromHostHeader,
  isPlatformHostname,
  slugFromCustomHostname,
  tenantSlugFromSubdomain,
} from "@/lib/mken/tenant-host";

/** Strip paste artifacts that make Google reject an otherwise valid client id/secret. */
export function normalizeGoogleOAuthValue(raw: string | undefined, envName = ""): string {
  let value = (raw || "").replace(/^\uFEFF/, "").trim();
  value = value.replace(/^["'`]+|["'`]+$/g, "").trim();
  value = value.replace(/[\u200B-\u200D\uFEFF]/g, "");
  if (envName && value.toUpperCase().startsWith(`${envName.toUpperCase()}=`)) {
    value = value.slice(envName.length + 1).trim();
  }
  return value.replace(/^(client[_\s-]*(id|secret)\s*[:=]\s*)/i, "").trim();
}

export function googleTokenError(tokenData: { error?: string; error_description?: string }): string {
  const desc = `${tokenData.error_description || ""} ${tokenData.error || ""}`.toLowerCase();
  if (desc.includes("client secret") || tokenData.error === "invalid_client") {
    return "سر عميل جوجل (GOOGLE_CLIENT_SECRET) لا يطابق معرّف العميل. حدّث السر من Google Cloud → Credentials لنفس تطبيق الويب، ثم الصقه في Vercel وأعد النشر.";
  }
  if (tokenData.error === "invalid_grant" || desc.includes("invalid_grant") || desc.includes("expired or revoked")) {
    return "صلاحية ربط جوجل انتهت أو نُقضت. ألغِ الربط ثم اربطه من جديد. إن كان تطبيق OAuth ما زال في وضع الاختبار، التوكن يعيش 7 أيام فقط حتى تُنشر التطبيق.";
  }
  return tokenData.error_description || tokenData.error || "فشل تبادل رمز جوجل";
}

export function isGoogleReconnectError(message: string): boolean {
  return /صلاحية ربط جوجل انتهت|invalid_grant|expired or revoked|أعد الربط|ألغِ الربط ثم اربط/i.test(message);
}

export async function revokeGoogleOAuthToken(token: string | null | undefined): Promise<void> {
  const value = (token || "").trim();
  if (!value) return;
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: value }),
    });
  } catch {
    /* already invalid or network — local disconnect still proceeds */
  }
}

function oauthStateSecret(): string {
  const secret = (process.env.ADMIN_SESSION_SECRET || process.env.GOOGLE_CLIENT_SECRET || "").trim();
  if (!secret) {
    throw new Error("ADMIN_SESSION_SECRET or GOOGLE_CLIENT_SECRET is required for GBP OAuth state");
  }
  return secret;
}

const SAFE_RETURN_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function gbpReturnHost(hostname: string, slug: string): string {
  const first = String(hostname || "").split(",")[0]?.trim() || "";
  if (!first || /[\s/\\@#?'"<>]/.test(first)) return "www.mken.live";
  const host = first.replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
  if (!host || host.length > 253 || !SAFE_RETURN_HOST_RE.test(host)) {
    return "www.mken.live";
  }
  const key = String(slug || "").trim().toLowerCase();
  if (isPlatformHostname(host)) return host;
  if (!key) return "www.mken.live";
  const sub = tenantSlugFromSubdomain(host);
  if (sub && sub === key && (host === `${key}.mken.live` || host === `www.${key}.mken.live`)) {
    return host;
  }
  const custom = slugFromCustomHostname(host);
  if (custom && custom === key) return host;
  return "www.mken.live";
}

export function encodeGbpOAuthState(slug: string, returnHost: string): string {
  const exp = String(Date.now() + 20 * 60 * 1000);
  const payload = `${slug.trim().toLowerCase()}|${gbpReturnHost(returnHost, slug)}|${exp}`;
  const sig = createHmac("sha256", oauthStateSecret()).update(payload).digest("hex").slice(0, 32);
  return Buffer.from(`${payload}|${sig}`).toString("base64url");
}

export function encodeScopedOAuthState(purpose: string, slug: string, returnHost: string): string {
  const exp = String(Date.now() + 20 * 60 * 1000);
  const host = gbpReturnHost(returnHost, slug);
  const payload = `${purpose}|${slug.trim().toLowerCase()}|${host}|${exp}`;
  const sig = createHmac("sha256", oauthStateSecret()).update(payload).digest("hex").slice(0, 32);
  return Buffer.from(`${payload}|${sig}`).toString("base64url");
}

function safeSignatureEqual(expected: string, provided: string): boolean {
  if (!expected || !provided || expected.length !== provided.length) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseScopedOAuthState(
  state: string,
  purpose: string
): { slug?: string; returnHost?: string; error?: string } {
  const raw = (state || "").trim();
  if (!raw) return { error: "حالة الربط ناقصة" };
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const [gotPurpose, slug, returnHost, exp, sig] = decoded.split("|");
    if (!gotPurpose || !slug || !returnHost || !exp || !sig) return { error: "حالة الربط غير صالحة" };
    if (gotPurpose !== purpose) return { error: "حالة الربط غير صالحة" };
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now()) return { error: "انتهت صلاحية طلب الربط. أعد المحاولة." };
    const expected = createHmac("sha256", oauthStateSecret())
      .update(`${gotPurpose}|${slug}|${returnHost}|${exp}`)
      .digest("hex")
      .slice(0, 32);
    if (!safeSignatureEqual(expected, sig)) return { error: "حالة الربط غير صالحة" };
    return { slug: slug.toLowerCase(), returnHost: gbpReturnHost(returnHost, slug) };
  } catch {
    return { error: "حالة الربط غير صالحة" };
  }
}

export function parseGbpOAuthState(state: string): { slug?: string; returnHost?: string; error?: string } {
  const raw = (state || "").trim();
  if (!raw) return { error: "حالة الربط ناقصة" };
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const [slug, returnHost, exp, sig] = decoded.split("|");
    if (!slug || !returnHost || !exp || !sig) return { error: "حالة الربط غير صالحة" };
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now()) return { error: "انتهت صلاحية طلب الربط. أعد المحاولة." };
    const expected = createHmac("sha256", oauthStateSecret())
      .update(`${slug}|${returnHost}|${exp}`)
      .digest("hex")
      .slice(0, 32);
    if (!safeSignatureEqual(expected, sig)) return { error: "حالة الربط غير صالحة" };
    return { slug: slug.toLowerCase(), returnHost: gbpReturnHost(returnHost, slug) };
  } catch {
    return { error: "حالة الربط غير صالحة" };
  }
}
