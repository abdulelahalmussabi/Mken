import { createHmac, createHash, createVerify, randomBytes } from "crypto";
import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { loadStaffForLogin, loginStaffByPin, type StaffMember } from "@/lib/mken/staff";
import {
  applySessionCookie,
  applyStaffCookie,
  createSessionToken,
  createStaffSessionToken,
  safeEqual,
} from "@/lib/auth/session";
import { staffHasSalesAccess, staffHomePath } from "@/lib/mken/admin-landing";
import { resolveBoundTenant } from "@/lib/mken/bound-host";

const require = createRequire(import.meta.url);
const {
  defaultPinLockout,
  evaluateStaffPinLogin,
  lockKey,
} = require("../../../../server/platform/_lib/staff-portal-auth.js") as {
  defaultPinLockout: {
    check(key: string): { locked: boolean; retryAfterSec: number };
    recordFailure(key: string): { locked: boolean; retryAfterSec: number };
    clear(key: string): void;
  };
  evaluateStaffPinLogin(args: {
    ip: string;
    tenantSlug: string;
    phone: string;
    pin: string;
    verifyPin(input: { tenantSlug: string; phone: string; pin: string }): Promise<{
      ok?: boolean;
      unavailable?: boolean;
      status?: number;
      message?: string;
      member?: StaffMember;
    }>;
  }): Promise<{
    status: number;
    headers?: Record<string, string>;
    body?: { success: boolean; message?: string };
    member?: StaffMember;
  }>;
  lockKey(ip: string, tenantSlug: string, phone: string): string;
};

const INVALID = "بيانات الدخول غير صحيحة أو الحساب غير نشط";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") || "unknown";
}

function challengeSecret(): string | null {
  const secret = process.env.ADMIN_SESSION_SECRET;
  return secret && secret.length >= 16 ? secret : null;
}

function signChallenge(challenge: string, expiresAt: number, staffId: string): string | null {
  const secret = challengeSecret();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`${challenge}:${expiresAt}:${staffId}`).digest("hex");
}

async function staffResponse(member: StaffMember) {
  const token = await createStaffSessionToken({
    id: member.id,
    name: member.name,
    role: member.role,
    phone: member.phone,
    tenantSlug: member.tenantSlug,
    activities: member.activities,
  });
  if (!token) {
    return NextResponse.json(
      { success: false, message: "الجلسات غير مهيأة على الخادم (ADMIN_SESSION_SECRET)" },
      { status: 503 }
    );
  }
  const response = NextResponse.json({
    success: true,
    redirect: staffHomePath(member.activities),
    staff: {
      id: member.id,
      name: member.name,
      role: member.role,
      phone: member.phone,
      tenantSlug: member.tenantSlug,
      activities: member.activities,
    },
  });
  applyStaffCookie(response, token);
  if (staffHasSalesAccess(member.activities)) {
    const adminToken = await createSessionToken({
      email: member.phone || `staff:${member.id}`,
      role: "client",
      clientSlug: member.tenantSlug,
      access: "sales",
    });
    if (adminToken) await applySessionCookie(response, adminToken);
  }
  return response;
}

function lockoutResponse(retryAfterSec: number) {
  return NextResponse.json(
    { success: false, message: "محاولات كثيرة، حاول بعد قليل" },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
  );
}

export async function POST(request: Request) {
  try {
    const ip = clientIp(request);
    const body = await request.json();
    const bound = await resolveBoundTenant(request);
    const tenantSlug = (bound || (typeof body.tenantSlug === "string" ? body.tenantSlug : ""))
      .trim()
      .toLowerCase();
    const phone = typeof body.phone === "string" ? body.phone : "";
    const step = typeof body.step === "string" ? body.step : "pin";
    const attemptKey = lockKey(ip, tenantSlug, phone);

    if (step !== "pin") {
      const locked = defaultPinLockout.check(attemptKey);
      if (locked.locked) return lockoutResponse(locked.retryAfterSec);
    }

    if (step === "pin") {
      const outcome = await evaluateStaffPinLogin({
        ip,
        tenantSlug,
        phone,
        pin: typeof body.pin === "string" ? body.pin : "",
        verifyPin: async (input: { tenantSlug: string; phone: string; pin: string }) => {
          const result = await Promise.race([
            loginStaffByPin(input.tenantSlug, input.phone, input.pin),
            new Promise<{ error: string; unavailable: true }>((resolve) =>
              setTimeout(
                () => resolve({ error: "انتهت مهلة الاتصال بقاعدة البيانات", unavailable: true }),
                8000
              )
            ),
          ]);
          if (result.unavailable) {
            return { unavailable: true, status: 503, message: result.error };
          }
          if (!("member" in result) || !result.member) return { ok: false };
          return { ok: true, member: result.member };
        },
      });
      if (outcome.status !== 200 || !outcome.member) {
        return NextResponse.json(outcome.body ?? { success: false, message: INVALID }, {
          status: outcome.status,
          headers: outcome.headers,
        });
      }
      if (bound && outcome.member.tenantSlug.toLowerCase() !== bound) {
        return NextResponse.json({ success: false, message: "هذا النطاق مخصص لمنشأة أخرى" }, { status: 403 });
      }
      return staffResponse(outcome.member);
    }

    if (step === "passkey-challenge") {
      const loaded = await loadStaffForLogin(tenantSlug, body.phone || "");
      if (loaded.error || !loaded.member) {
        const after = defaultPinLockout.recordFailure(attemptKey);
        if (after.locked) return lockoutResponse(after.retryAfterSec);
        return NextResponse.json({ success: false, message: loaded.error || INVALID }, { status: 401 });
      }
      if (bound && loaded.member.tenantSlug.toLowerCase() !== bound) {
        return NextResponse.json({ success: false, message: "هذا النطاق مخصص لمنشأة أخرى" }, { status: 403 });
      }

      const db = getServiceRoleDb();
      if (!db) {
        return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 503 });
      }

      const { data: devices, error } = await db
        .from("mken_staff_devices")
        .select("credential_id")
        .eq("staff_id", loaded.member.id);

      if (error || !devices?.length) {
        return NextResponse.json(
          { success: false, message: "لا توجد بصمة مسجّلة لهذا الموظف" },
          { status: 400 }
        );
      }

      const challenge = randomBytes(32).toString("base64url");
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const challengeSignature = signChallenge(challenge, expiresAt, loaded.member.id);
      if (!challengeSignature) {
        return NextResponse.json({ success: false, message: "الجلسات غير مهيأة" }, { status: 503 });
      }

      return NextResponse.json({
        success: true,
        challenge,
        expiresAt,
        challengeSignature,
        allowCredentials: (devices as { credential_id: string }[]).map((device) => ({
          type: "public-key",
          id: device.credential_id,
        })),
      });
    }

    if (step === "passkey-verify") {
      const loaded = await loadStaffForLogin(tenantSlug, body.phone || "");
      if (loaded.error || !loaded.member) {
        const after = defaultPinLockout.recordFailure(attemptKey);
        if (after.locked) return lockoutResponse(after.retryAfterSec);
        return NextResponse.json({ success: false, message: loaded.error || INVALID }, { status: 401 });
      }
      if (bound && loaded.member.tenantSlug.toLowerCase() !== bound) {
        return NextResponse.json({ success: false, message: "هذا النطاق مخصص لمنشأة أخرى" }, { status: 403 });
      }

      const {
        credentialId,
        clientDataJSON,
        authenticatorData,
        signature,
        challenge,
        expiresAt,
        challengeSignature,
      } = body as Record<string, string>;

      if (
        !credentialId ||
        !clientDataJSON ||
        !authenticatorData ||
        !signature ||
        !challenge ||
        !expiresAt ||
        !challengeSignature
      ) {
        return NextResponse.json({ success: false, message: "بيانات التحقق ناقصة" }, { status: 400 });
      }

      const expected = signChallenge(challenge, Number(expiresAt), loaded.member.id);
      if (!expected || !safeEqual(expected, challengeSignature)) {
        const after = defaultPinLockout.recordFailure(attemptKey);
        if (after.locked) return lockoutResponse(after.retryAfterSec);
        return NextResponse.json({ success: false, message: "تحدي غير صالح" }, { status: 400 });
      }
      if (Date.now() > Number(expiresAt)) {
        return NextResponse.json({ success: false, message: "انتهت صلاحية التحدي" }, { status: 400 });
      }

      const db = getServiceRoleDb();
      if (!db) {
        return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 503 });
      }

      const { data: device } = await db
        .from("mken_staff_devices")
        .select("public_key")
        .eq("staff_id", loaded.member.id)
        .eq("credential_id", credentialId)
        .maybeSingle();

      if (!device?.public_key) {
        const after = defaultPinLockout.recordFailure(attemptKey);
        if (after.locked) return lockoutResponse(after.retryAfterSec);
        return NextResponse.json({ success: false, message: "الجهاز غير مسجّل" }, { status: 400 });
      }

      const clientDataHash = createHash("sha256").update(Buffer.from(clientDataJSON, "base64")).digest();
      const verifyData = Buffer.concat([Buffer.from(authenticatorData, "base64"), clientDataHash]);
      const pem = `-----BEGIN PUBLIC KEY-----\n${device.public_key}\n-----END PUBLIC KEY-----`;
      const verify = createVerify("SHA256");
      verify.update(verifyData);
      const valid = verify.verify(pem, Buffer.from(signature, "base64"));
      if (!valid) {
        const after = defaultPinLockout.recordFailure(attemptKey);
        if (after.locked) return lockoutResponse(after.retryAfterSec);
        return NextResponse.json({ success: false, message: "فشل التحقق البيومتري" }, { status: 401 });
      }
      defaultPinLockout.clear(attemptKey);

      return staffResponse(loaded.member);
    }

    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  } catch {
    return NextResponse.json({ success: false, message: "تعذّر معالجة الدخول" }, { status: 500 });
  }
}
