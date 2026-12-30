import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { DEFAULT_CLIENTS } from "@/data/default-clients";
import {
  TENANT_TABLE,
  findTenantByAdminEmail,
  findTenantByOwnerId,
  getServiceRoleDb,
  toClientRecord,
  type TenantRow,
} from "@/lib/mken/tenant";
import { featuresForSession, subscriptionNoticeForSession } from "@/lib/mken/saas-guard";
import {
  applySessionCookie,
  createSessionToken,
  safeEqual,
  sha256Hex,
  type AdminSession,
} from "@/lib/auth/session";
import { verifyOperatorPasswordHash } from "@/lib/auth/password-hash";
import { CROSS_TENANT_HOST, pinAdminSessionToBoundHost, resolveBoundTenant } from "@/lib/mken/bound-host";

const INVALID = "البريد الإلكتروني أو كلمة المرور غير صحيحة";
const LOGIN_WINDOW_MS = 60_000;
const LOGIN_MAX_ATTEMPTS = 5;
const AUTH_TIMEOUT_MS = 8_000;
const BLOCKED_STATUS = new Set([
  "cancelled",
  "canceled",
  "suspended",
  "disabled",
  "inactive",
  "expired",
]);

const loginBuckets = new Map<string, { windowStart: number; count: number }>();

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") || "unknown";
}

function loginRateLimit(ip: string, increment: boolean): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const key = `admin_login:${ip}`;
  let bucket = loginBuckets.get(key);

  if (!bucket || now - bucket.windowStart >= LOGIN_WINDOW_MS) {
    if (!increment) return { limited: false, retryAfterSec: 0 };
    bucket = { windowStart: now, count: 0 };
  }

  if (bucket.count >= LOGIN_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - bucket.windowStart)) / 1000));
    return { limited: true, retryAfterSec };
  }

  if (increment) {
    bucket.count += 1;
    loginBuckets.set(key, bucket);
  }
  return { limited: false, retryAfterSec: 0 };
}

function superAdminEmail(): string {
  return (process.env.ADMIN_SUPER_EMAIL || "admin@mken.live").toLowerCase();
}

function envOperatorCredentials(): { email: string; passwordHash: string } | null {
  const email = (process.env.ADMIN_OPERATOR_EMAIL || "").trim().toLowerCase();
  const passwordHash = (process.env.ADMIN_OPERATOR_PASSWORD_HASH || "").trim();
  if (!email || !passwordHash) return null;
  return { email, passwordHash };
}

interface PlatformOperatorRow {
  id: string;
  email: string;
  password_hash: string;
  display_name?: string | null;
  role?: string | null;
  active?: boolean | null;
}

async function authenticateOperator(
  normalizedEmail: string,
  cleanPassword: string
): Promise<{ email: string; displayName?: string } | null> {
  const envOp = envOperatorCredentials();
  if (envOp && safeEqual(normalizedEmail, envOp.email)) {
    if (verifyOperatorPasswordHash(cleanPassword, envOp.passwordHash)) {
      return { email: normalizedEmail };
    }
  }

  const db = getServiceRoleDb();
  if (!db) return null;

  try {
    const res = await withTimeout(
      db
        .from("platform_operators")
        .select("id, email, password_hash, display_name, role, active")
        .eq("email", normalizedEmail)
        .eq("active", true)
        .limit(1)
        .maybeSingle(),
      4_000
    );

    if (!res || res.error || !res.data) return null;
    const row = res.data as PlatformOperatorRow;
    if (row.role && row.role !== "operator") return null;
    if (!verifyOperatorPasswordHash(cleanPassword, row.password_hash)) return null;

    void withTimeout(
      db
        .from("platform_operators")
        .update({ last_login_at: new Date().toISOString() })
        .eq("id", row.id),
      2_000
    );

    return {
      email: (row.email || normalizedEmail).trim().toLowerCase(),
      displayName: row.display_name || undefined,
    };
  } catch {
    return null;
  }
}

function tenantAllowsLogin(row: TenantRow): boolean {
  const status = (row.subscription_status || "active").toLowerCase();
  return !BLOCKED_STATUS.has(status);
}

function seedPasswords(): Record<string, string> {
  try {
    return JSON.parse(process.env.ADMIN_SEED_PASSWORDS || "{}");
  } catch {
    return {};
  }
}

async function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function matchesStored(
  password: string,
  stored: { hash?: string | null; plain?: string | null }
): Promise<boolean> {
  if (stored.hash) return safeEqual(await sha256Hex(password), stored.hash);
  if (stored.plain) return safeEqual(password, stored.plain);
  return false;
}

function rejectInvalid(ip: string) {
  loginRateLimit(ip, true);
  return NextResponse.json({ success: false, message: INVALID }, { status: 401 });
}

async function respond(session: AdminSession, message: string) {
  const token = await createSessionToken(session);
  if (!token) {
    return NextResponse.json(
      { success: false, message: "الجلسات غير مهيأة على الخادم (ADMIN_SESSION_SECRET)" },
      { status: 503 }
    );
  }

  const features = await featuresForSession(session);
  const subscriptionNotice = await subscriptionNoticeForSession(session);
  const response = NextResponse.json({ success: true, ...session, features, subscriptionNotice, message });
  await applySessionCookie(response, token);
  return response;
}

async function issue(request: Request, session: AdminSession, message: string) {
  const bound = await resolveBoundTenant(request);
  const pinned = pinAdminSessionToBoundHost(session, bound);
  if (!pinned) {
    return NextResponse.json({ success: false, message: CROSS_TENANT_HOST }, { status: 403 });
  }
  const welcome =
    bound && session.role === "super"
      ? "مرحباً بك في لوحة تحكم المنشأة على هذا النطاق"
      : message;
  return respond(pinned, welcome);
}

function publicAnonEnv(): { url: string; anon: string } | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
  const anon = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();
  if (!url || !anon) return null;
  return { url, anon };
}

async function supabasePasswordLogin(
  email: string,
  password: string
): Promise<{ id: string; email: string; tenant: TenantRow | null } | null> {
  const env = publicAnonEnv();
  if (!env) return null;

  try {
    const sb = createClient(env.url, env.anon, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const signedIn = await withTimeout(
      sb.auth.signInWithPassword({ email, password }),
      AUTH_TIMEOUT_MS
    );
    if (!signedIn || signedIn.error || !signedIn.data?.user) return null;

    const user = signedIn.data.user;
    const userEmail = (user.email || email).trim().toLowerCase();
    let tenant: TenantRow | null = null;

    const serviceDb = getServiceRoleDb();
    if (serviceDb) {
      const owned = await withTimeout(
        serviceDb
          .from(TENANT_TABLE)
          .select(
            "tenant_slug, business_name, email, phone, subscription_status, subscription_start, subscription_end, config_data, created_at"
          )
          .eq("owner_id", user.id)
          .limit(1)
          .maybeSingle(),
        4_000
      );

      if (owned && !owned.error && owned.data) tenant = owned.data as TenantRow;
    }

    try {
      await withTimeout(sb.auth.signOut(), 2_000);
    } catch {
      // Best-effort sign-out on ephemeral server auth client.
    }
    return { id: user.id, email: userEmail, tenant };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const ip = clientIp(request);
    const blocked = loginRateLimit(ip, false);
    if (blocked.limited) {
      return NextResponse.json(
        { success: false, message: "محاولات كثيرة، حاول بعد قليل" },
        { status: 429, headers: { "Retry-After": String(blocked.retryAfterSec) } }
      );
    }

    const { email, password } = await request.json();
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanPassword = typeof password === "string" ? password.trim() : "";

    if (!normalizedEmail || !cleanPassword) {
      return NextResponse.json(
        { success: false, message: "يرجى إدخال البريد الإلكتروني وكلمة المرور" },
        { status: 400 }
      );
    }

    const isSuper = normalizedEmail === superAdminEmail() || normalizedEmail === "admin@mkem.live";

    if (isSuper) {
      const matched = await matchesStored(cleanPassword, {
        hash: process.env.ADMIN_SUPER_PASSWORD_HASH,
        plain: process.env.ADMIN_SUPER_PASSWORD,
      });
      if (matched) {
        return issue(
          request,
          { email: normalizedEmail, role: "super" },
          "مرحباً بك في لوحة التحكم المركزية!"
        );
      }
    }

    if (!isSuper) {
      const operator = await authenticateOperator(normalizedEmail, cleanPassword);
      if (operator) {
        return issue(
          request,
          { email: operator.email, role: "operator" },
          "مرحباً بك في بوابة التأهيل والطلبات!"
        );
      }
    }

    const tenantRow = isSuper
      ? null
      : await withTimeout(findTenantByAdminEmail(normalizedEmail), 4_000);
    if (tenantRow && tenantAllowsLogin(tenantRow)) {
      const matched = await matchesStored(cleanPassword, {
        hash: tenantRow.config_data?.adminPasswordHash,
      });
      if (matched) {
        const tenant = toClientRecord(tenantRow);
        return issue(
          request,
          { email: normalizedEmail, role: "client", clientSlug: tenant.slug },
          `مرحباً بك في لوحة تحكم ${tenant.name}!`
        );
      }
    }

    const authUser = await supabasePasswordLogin(normalizedEmail, cleanPassword);
    if (authUser) {
      if (authUser.email === superAdminEmail() || isSuper) {
        return issue(
          request,
          { email: authUser.email, role: "super" },
          "مرحباً بك في لوحة التحكم المركزية!"
        );
      }

      const owned =
        authUser.tenant && tenantAllowsLogin(authUser.tenant)
          ? authUser.tenant
          : await withTimeout(findTenantByOwnerId(authUser.id), 4_000);
      const byEmail =
        tenantRow && tenantAllowsLogin(tenantRow)
          ? tenantRow
          : await withTimeout(findTenantByAdminEmail(authUser.email), 4_000);
      const row =
        (owned && tenantAllowsLogin(owned) ? owned : null) ||
        (byEmail && tenantAllowsLogin(byEmail) ? byEmail : null);

      if (row) {
        const tenant = toClientRecord(row);
        return issue(
          request,
          { email: authUser.email, role: "client", clientSlug: tenant.slug },
          `مرحباً بك في لوحة تحكم ${tenant.name}!`
        );
      }
    }

    const seedClient = DEFAULT_CLIENTS.find(
      (c) =>
        (c.adminEmail.toLowerCase() === normalizedEmail ||
          (normalizedEmail === "rewa@mken.live" && c.slug === "rewa") ||
          (normalizedEmail === "almahrosa@mken.live" && c.slug === "almahrusa")) &&
        c.active
    );
    const seedPassword = seedClient ? seedPasswords()[seedClient.slug] : undefined;

    if (seedClient && seedPassword && safeEqual(cleanPassword, seedPassword)) {
      return issue(
        request,
        { email: normalizedEmail, role: "client", clientSlug: seedClient.slug },
        `مرحباً بك في لوحة تحكم ${seedClient.name}!`
      );
    }

    return rejectInvalid(ip);
  } catch {
    return NextResponse.json(
      { success: false, message: "خطأ في معالجة طلب الدخول" },
      { status: 500 }
    );
  }
}
