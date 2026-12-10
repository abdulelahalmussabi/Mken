import crypto from "node:crypto";
import { safeEqual, sha256Hex } from "@/lib/auth/session";

export const PASSWORD_SETUP_TTL_HOURS = 72;

export interface PasswordSetupInviteRecord {
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
  createdBy?: string;
}

export async function generatePasswordSetupInvite(
  createdBy?: string,
  ttlHours = PASSWORD_SETUP_TTL_HOURS
): Promise<{ rawToken: string; invite: PasswordSetupInviteRecord }> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);

  return {
    rawToken,
    invite: {
      tokenHash,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      ...(createdBy ? { createdBy } : {}),
    },
  };
}

export async function verifyPasswordSetupInvite(
  invite: PasswordSetupInviteRecord | null | undefined,
  rawToken: string
): Promise<{ ok: boolean; reason?: "missing" | "expired" | "invalid" }> {
  if (!invite || !invite.tokenHash || !invite.expiresAt) {
    return { ok: false, reason: "missing" };
  }
  const cleanToken = (rawToken || "").trim();
  if (cleanToken.length < 16) {
    return { ok: false, reason: "invalid" };
  }
  const expiresMs = Date.parse(invite.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return { ok: false, reason: "expired" };
  }
  const candidateHash = await sha256Hex(cleanToken);
  if (!safeEqual(candidateHash, invite.tokenHash)) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true };
}

export function resolveRequestOrigin(request: Request): string {
  const envBase = (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "").trim().replace(/\/+$/, "");
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (host) {
    const proto = forwardedProto || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
    return `${proto}://${host}`;
  }
  if (envBase) return envBase;
  return "https://www.mken.live";
}

export function buildPasswordSetupUrl(origin: string, slug: string, rawToken: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const params = new URLSearchParams({ slug, token: rawToken });
  return `${cleanOrigin}/setup-password?${params.toString()}`;
}

export function normalizeSaudiWhatsAppPhone(phone?: string | null): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("966") && digits.length >= 12) return digits;
  if (digits.startsWith("05") && digits.length === 10) return `966${digits.slice(1)}`;
  if (digits.startsWith("5") && digits.length === 9) return `966${digits}`;
  return digits;
}

export function buildWhatsAppInviteUrl(
  phone: string | undefined | null,
  businessName: string,
  setupUrl: string
): string {
  const message = [
    `مرحباً بك في منصة مكّن 🌟`,
    `تم تجهيز حساب منشأتك «${businessName}» بنجاح.`,
    `اضغط على الرابط التالي لإنشاء كلمة المرور الخاصة بك وتفعيل لوحة التحكم (صالح لمدة 72 ساعة ويُستخدم لمرة واحدة):`,
    setupUrl,
  ].join("\n\n");

  const normalized = normalizeSaudiWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function validateNewClientPassword(password: string): { ok: boolean; message?: string } {
  const clean = typeof password === "string" ? password.trim() : "";
  if (clean.length < 8) {
    return { ok: false, message: "كلمة المرور يجب أن تتكون من 8 خانات على الأقل" };
  }
  if (clean.length > 128) {
    return { ok: false, message: "كلمة المرور طويلة جداً" };
  }
  const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(clean);
  const hasDigit = /\d/.test(clean);
  if (!hasLetter || !hasDigit) {
    return { ok: false, message: "يرجى استخدام كلمة مرور تحتوي على حروف وأرقام لزيادة الأمان" };
  }
  return { ok: true };
}
