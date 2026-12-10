import { NextResponse } from "next/server";
import {
  applySessionCookie,
  createSessionToken,
  sha256Hex,
  type AdminSession,
} from "@/lib/auth/session";
import { pinAdminSessionToBoundHost, resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  TENANT_TABLE,
  canonicalTenantSlug,
  fetchTenantRow,
  getTenantDb,
  isPlatformSlug,
  writeTenantConfig,
} from "@/lib/mken/tenant";
import {
  validateNewClientPassword,
  verifyPasswordSetupInvite,
  type PasswordSetupInviteRecord,
} from "@/lib/auth/password-setup-invite";

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 15;
const buckets = new Map<string, { start: number; count: number }>();

function getIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") || "unknown";
}

function isLimited(ip: string): boolean {
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || now - bucket.start > RATE_WINDOW_MS) {
    buckets.set(ip, { start: now, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_MAX;
}

function inviteErrorMessage(reason?: "missing" | "expired" | "invalid"): string {
  if (reason === "expired") {
    return "انتهت صلاحية رابط تعيين كلمة المرور. تواصل مع إدارة منصة مكّن لإصدار رابط جديد.";
  }
  return "رابط تعيين كلمة المرور غير صالح أو تم استخدامه مسبقاً.";
}

export async function GET(request: Request) {
  if (isLimited(getIp(request))) {
    return NextResponse.json(
      { valid: false, message: "محاولات كثيرة، يرجى المحاولة بعد قليل." },
      { status: 429 }
    );
  }

  const url = new URL(request.url);
  const slug = canonicalTenantSlug(url.searchParams.get("slug") || "");
  const token = (url.searchParams.get("token") || "").trim();

  if (!slug || !token || isPlatformSlug(slug)) {
    return NextResponse.json(
      { valid: false, message: "رابط تعيين كلمة المرور غير مكتمل." },
      { status: 400 }
    );
  }

  const row = await fetchTenantRow(slug);
  if (!row) {
    return NextResponse.json(
      { valid: false, message: inviteErrorMessage("invalid") },
      { status: 404 }
    );
  }

  const invite = (row.config_data as Record<string, unknown> | undefined)
    ?.passwordSetupInvite as PasswordSetupInviteRecord | undefined;
  const check = await verifyPasswordSetupInvite(invite, token);
  if (!check.ok) {
    return NextResponse.json(
      { valid: false, message: inviteErrorMessage(check.reason) },
      { status: check.reason === "expired" ? 410 : 400 }
    );
  }

  return NextResponse.json({
    valid: true,
    slug,
    businessName: row.business_name || row.config_data?.brand?.name || slug,
    adminEmail: row.email || "",
    expiresAt: invite?.expiresAt,
  });
}

export async function POST(request: Request) {
  if (isLimited(getIp(request))) {
    return NextResponse.json(
      { success: false, message: "محاولات كثيرة، يرجى المحاولة بعد قليل." },
      { status: 429 }
    );
  }

  const db = getTenantDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  let body: { slug?: string; token?: string; password?: string; confirmPassword?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const slug = canonicalTenantSlug(body.slug || "");
  const token = (body.token || "").trim();
  const password = typeof body.password === "string" ? body.password.trim() : "";
  const confirmPassword =
    typeof body.confirmPassword === "string" ? body.confirmPassword.trim() : "";

  if (!slug || !token || isPlatformSlug(slug)) {
    return NextResponse.json(
      { success: false, message: "رابط تعيين كلمة المرور غير مكتمل." },
      { status: 400 }
    );
  }

  const pwCheck = validateNewClientPassword(password);
  if (!pwCheck.ok) {
    return NextResponse.json({ success: false, message: pwCheck.message }, { status: 400 });
  }
  if (confirmPassword && password !== confirmPassword) {
    return NextResponse.json(
      { success: false, message: "كلمة المرور وتأكيدها غير متطابقين" },
      { status: 400 }
    );
  }

  const row = await fetchTenantRow(slug);
  if (!row) {
    return NextResponse.json(
      { success: false, message: inviteErrorMessage("invalid") },
      { status: 404 }
    );
  }

  const currentConfig = (row.config_data || {}) as Record<string, unknown>;
  const invite = currentConfig.passwordSetupInvite as PasswordSetupInviteRecord | undefined;
  const check = await verifyPasswordSetupInvite(invite, token);
  if (!check.ok) {
    return NextResponse.json(
      { success: false, message: inviteErrorMessage(check.reason) },
      { status: check.reason === "expired" ? 410 : 400 }
    );
  }

  const adminPasswordHash = await sha256Hex(password);
  const { passwordSetupInvite: _consumed, ...restConfig } = currentConfig;
  const nextConfig = {
    ...restConfig,
    adminPasswordHash,
    passwordSetAt: new Date().toISOString(),
  };

  const saved = await writeTenantConfig(slug, nextConfig);
  if (saved.error || !saved.row) {
    const { error } = await db
      .from(TENANT_TABLE)
      .update({ config_data: nextConfig })
      .eq("tenant_slug", slug);
    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  }

  const adminEmail = (row.email || `${slug}@mken.live`).trim().toLowerCase();
  const session: AdminSession = {
    email: adminEmail,
    role: "client",
    clientSlug: slug,
  };
  const bound = await resolveBoundTenant(request);
  const pinned = pinAdminSessionToBoundHost(session, bound);
  const sessionToken = pinned ? await createSessionToken(pinned) : null;

  const response = NextResponse.json({
    success: true,
    slug,
    businessName: row.business_name || row.config_data?.brand?.name || slug,
    adminEmail,
    loggedIn: Boolean(sessionToken),
    redirect: sessionToken ? "/admin/client" : "/admin/login",
    message: "تم تعيين كلمة المرور وتفعيل حسابك بنجاح!",
  });

  if (sessionToken) {
    await applySessionCookie(response, sessionToken);
  }
  return response;
}
