import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CLIENTS } from "@/data/default-clients";
import { safeEqual, sha256Hex, type AdminSession } from "@/lib/auth/session";
import {
  TENANT_TABLE,
  canonicalTenantSlug,
  isPlatformSlug,
  type MkenConfig,
  type TenantRow,
} from "@/lib/mken/tenant";

/** Canonical origin for all password-setup invite links. Never derived from Host headers. */
export const CANONICAL_SETUP_ORIGIN = "https://www.mken.live";

export const PASSWORD_SETUP_TTL_HOURS = 72;
export const SETUP_RATE_WINDOW_MS = 10 * 60 * 1000;
export const SETUP_IP_RATE_LIMIT = 15;
export const SETUP_TOKEN_RATE_LIMIT = 10;

/** Matches BLOCKED_STATUS in /api/admin/login/route.ts so setup obeys the exact same rule. */
export const BLOCKED_SUBSCRIPTION_STATUSES = new Set([
  "cancelled",
  "canceled",
  "suspended",
  "disabled",
  "inactive",
  "expired",
]);

export const INVALID_INVITE_MESSAGE =
  "رابط تعيين كلمة المرور غير صالح أو تم استخدامه مسبقاً.";
export const EXPIRED_INVITE_MESSAGE =
  "انتهت صلاحية رابط تعيين كلمة المرور. تواصل مع إدارة منصة مكّن لإصدار رابط جديد.";
export const BLOCKED_TENANT_MESSAGE =
  "اشتراك هذه المنشأة غير نشط حالياً. يرجى التواصل مع إدارة منصة مكّن.";
export const RATE_LIMITED_MESSAGE =
  "محاولات كثيرة، يرجى المحاولة بعد قليل.";

export interface PasswordSetupInviteRecord {
  tokenHash: string;
  email: string;
  expiresAt: string;
  createdAt: string;
  createdBy?: string;
}

export interface InviteStatusSummary {
  status: "active" | "expired" | "used" | "none";
  email: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  createdBy: string | null;
  usedAt: string | null;
}

export interface InviteTenantRow extends TenantRow {
  updated_at?: string | null;
}

export function noStoreHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    ...(extra || {}),
  };
}

export function clientIpFromRequest(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function tenantAllowsPasswordSetup(row: Pick<TenantRow, "subscription_status">): boolean {
  const status = (row.subscription_status || "active").trim().toLowerCase();
  return !BLOCKED_SUBSCRIPTION_STATUSES.has(status);
}

/**
 * Super-admin-only authorization for managing tenant password-setup invites.
 * Rejects bound tenant hosts, anonymous callers, staff-only callers, operators,
 * sales-scoped sessions, queue-role sessions, and tenant client admins.
 */
export function authorizeSuperAdminInvite(
  session: AdminSession | null | undefined,
  boundTenant: string | null | undefined
):
  | { ok: true; session: AdminSession }
  | { ok: false; status: 401 | 403; message: string } {
  if (boundTenant) {
    return { ok: false, status: 403, message: "غير مصرح" };
  }
  if (!session) {
    return { ok: false, status: 401, message: "الجلسة منتهية، يرجى تسجيل الدخول" };
  }
  if (
    session.role !== "super" ||
    session.access === "sales" ||
    Boolean(session.queueRole) ||
    Boolean(session.clientSlug)
  ) {
    return { ok: false, status: 403, message: "غير مصرح" };
  }
  return { ok: true, session };
}

const INVITE_EMAIL_RE =
  /^(?:[a-z0-9]|[a-z0-9][a-z0-9._+-]{0,62}[a-z0-9])@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeInviteEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function validateInviteEmail(
  raw: unknown
): { ok: true; email: string } | { ok: false; message: string } {
  const email = normalizeInviteEmail(raw);
  if (!email || email.length < 5 || email.length > 254) {
    return { ok: false, message: "يرجى إدخال بريد إلكتروني صحيح لمدير المنشأة" };
  }
  const [local, domain] = email.split("@");
  if (!local || !domain || local.length > 64 || local.includes("..") || domain.includes("..")) {
    return { ok: false, message: "يرجى إدخال بريد إلكتروني صحيح لمدير المنشأة" };
  }
  const tld = domain.split(".").pop() || "";
  if (tld.length < 2 || !INVITE_EMAIL_RE.test(email)) {
    return { ok: false, message: "يرجى إدخال بريد إلكتروني صحيح لمدير المنشأة" };
  }
  return { ok: true, email };
}

export function reservedPlatformEmails(): Set<string> {
  const set = new Set<string>(["admin@mken.live", "admin@mkem.live"]);
  const envSuper = normalizeInviteEmail(process.env.ADMIN_SUPER_EMAIL);
  if (envSuper) set.add(envSuper);
  const envOperator = normalizeInviteEmail(process.env.ADMIN_OPERATOR_EMAIL);
  if (envOperator) set.add(envOperator);
  return set;
}

function isMissingRelationOrColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message || "";
  return (
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    error.code === "42P01" ||
    /does not exist/i.test(msg) ||
    /schema cache/i.test(msg) ||
    /could not find the table/i.test(msg)
  );
}

const LEGACY_SEED_EMAIL_OWNERS: Record<string, string> = {
  "rewa@mken.live": "rewa",
  "almahrosa@mken.live": "almahrusa",
};

export interface EmailCollisionCheckResult {
  ok: boolean;
  reason?: "reserved_platform" | "platform_operator" | "other_tenant" | "db_error";
  message?: string;
}

/**
 * Ensures the invited client admin email cannot resolve to the super-admin,
 * any platform operator, or a different tenant during /api/admin/login.
 */
export async function checkInviteEmailCollision(
  db: SupabaseClient,
  normalizedEmail: string,
  targetSlug: string
): Promise<EmailCollisionCheckResult> {
  const cleanTarget = canonicalTenantSlug(targetSlug);
  const email = normalizeInviteEmail(normalizedEmail);

  if (reservedPlatformEmails().has(email)) {
    return {
      ok: false,
      reason: "reserved_platform",
      message: "لا يمكن استخدام بريد مشرف المنصة أو المشغّل لحساب منشأة",
    };
  }

  // Check platform_operators table (ignore only when table does not exist yet).
  try {
    const opRes = await db
      .from("platform_operators")
      .select("email")
      .ilike("email", email)
      .limit(20);
    if (opRes.error) {
      if (!isMissingRelationOrColumnError(opRes.error)) {
        return {
          ok: false,
          reason: "db_error",
          message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
        };
      }
    } else if (Array.isArray(opRes.data)) {
      const matchedOp = opRes.data.some(
        (row) => normalizeInviteEmail((row as { email?: unknown }).email) === email
      );
      if (matchedOp) {
        return {
          ok: false,
          reason: "platform_operator",
          message: "لا يمكن استخدام بريد مشغّل التأهيل لحساب منشأة",
        };
      }
    }
  } catch {
    return {
      ok: false,
      reason: "db_error",
      message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
    };
  }

  // Check DEFAULT_CLIENTS seed aliases that /api/admin/login can fall back to.
  const legacyOwner = LEGACY_SEED_EMAIL_OWNERS[email];
  if (legacyOwner && canonicalTenantSlug(legacyOwner) !== cleanTarget) {
    return {
      ok: false,
      reason: "other_tenant",
      message: "هذا البريد الإلكتروني مستخدم بالفعل لمنشأة أخرى",
    };
  }
  const collidingSeed = DEFAULT_CLIENTS.find(
    (client) =>
      canonicalTenantSlug(client.slug) !== cleanTarget &&
      normalizeInviteEmail(client.adminEmail) === email
  );
  if (collidingSeed) {
    return {
      ok: false,
      reason: "other_tenant",
      message: "هذا البريد الإلكتروني مستخدم بالفعل لمنشأة أخرى",
    };
  }

  // Check all tenants in public.mken_saas_clients across:
  // 1) email column, 2) config_data->>adminEmail, 3) config_data->passwordSetupInvite->>email
  const candidateRows: TenantRow[] = [];

  try {
    const byEmailCol = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, email, config_data")
      .ilike("email", email)
      .limit(25);
    if (byEmailCol.error) {
      if (!isMissingRelationOrColumnError(byEmailCol.error)) {
        return {
          ok: false,
          reason: "db_error",
          message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
        };
      }
    } else if (Array.isArray(byEmailCol.data)) {
      candidateRows.push(...(byEmailCol.data as TenantRow[]));
    }

    const byConfigAdminEmail = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, config_data")
      .ilike("config_data->>adminEmail", email)
      .limit(25);
    if (byConfigAdminEmail.error) {
      return {
        ok: false,
        reason: "db_error",
        message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
      };
    }
    if (Array.isArray(byConfigAdminEmail.data)) {
      candidateRows.push(...(byConfigAdminEmail.data as TenantRow[]));
    }

    const byInviteEmail = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, config_data")
      .ilike("config_data->passwordSetupInvite->>email", email)
      .limit(25);
    if (byInviteEmail.error) {
      if (!isMissingRelationOrColumnError(byInviteEmail.error)) {
        return {
          ok: false,
          reason: "db_error",
          message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
        };
      }
    } else if (Array.isArray(byInviteEmail.data)) {
      candidateRows.push(...(byInviteEmail.data as TenantRow[]));
    }
  } catch {
    return {
      ok: false,
      reason: "db_error",
      message: "تعذّر التحقق من توفر البريد الإلكتروني، حاول مرة أخرى",
    };
  }

  for (const row of candidateRows) {
    if (!row?.tenant_slug || isPlatformSlug(row.tenant_slug)) continue;
    const rowSlug = canonicalTenantSlug(row.tenant_slug);
    if (rowSlug === cleanTarget) continue;

    const colMatch = normalizeInviteEmail(row.email) === email;
    const configEmailMatch = normalizeInviteEmail(row.config_data?.adminEmail) === email;
    const inviteEmailMatch =
      normalizeInviteEmail(row.config_data?.passwordSetupInvite?.email) === email;

    if (colMatch || configEmailMatch || inviteEmailMatch) {
      return {
        ok: false,
        reason: "other_tenant",
        message: "هذا البريد الإلكتروني مستخدم بالفعل لمنشأة أخرى",
      };
    }
  }

  return { ok: true };
}

export async function generatePasswordSetupInvite(
  email: string,
  createdBy?: string,
  ttlHours = PASSWORD_SETUP_TTL_HOURS,
  nowMs = Date.now()
): Promise<{ rawToken: string; invite: PasswordSetupInviteRecord }> {
  const normalizedEmail = normalizeInviteEmail(email);
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = await sha256Hex(rawToken);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlHours * 60 * 60 * 1000).toISOString();

  return {
    rawToken,
    invite: {
      tokenHash,
      email: normalizedEmail,
      createdAt,
      expiresAt,
      ...(createdBy ? { createdBy: normalizeInviteEmail(createdBy) } : {}),
    },
  };
}

/**
 * Verifies a submitted token against the stored invite record using constant-time
 * comparison FIRST so invalid tokens never distinguish expired vs missing invites.
 */
export async function verifyPasswordSetupInvite(
  invite: PasswordSetupInviteRecord | null | undefined,
  rawToken: string,
  nowMs = Date.now()
): Promise<{ ok: true; email: string } | { ok: false; reason: "missing" | "expired" | "invalid" }> {
  if (!invite || !invite.tokenHash || !invite.expiresAt) {
    return { ok: false, reason: "missing" };
  }
  const cleanToken = typeof rawToken === "string" ? rawToken.trim() : "";
  if (cleanToken.length < 16 || cleanToken.length > 256) {
    return { ok: false, reason: "invalid" };
  }

  const candidateHash = await sha256Hex(cleanToken);
  if (!safeEqual(candidateHash, invite.tokenHash)) {
    return { ok: false, reason: "invalid" };
  }

  const expiresMs = Date.parse(invite.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { ok: false, reason: "expired" };
  }

  const emailCheck = validateInviteEmail(invite.email);
  if (!emailCheck.ok) {
    return { ok: false, reason: "invalid" };
  }

  return { ok: true, email: emailCheck.email };
}

export function summarizeInviteStatus(
  invite: PasswordSetupInviteRecord | null | undefined,
  passwordSetAt?: string | null,
  hasPassword?: boolean,
  nowMs = Date.now()
): InviteStatusSummary {
  if (invite && invite.tokenHash && invite.expiresAt) {
    const expiresMs = Date.parse(invite.expiresAt);
    const active = Number.isFinite(expiresMs) && expiresMs > nowMs;
    return {
      status: active ? "active" : "expired",
      email: invite.email ? normalizeInviteEmail(invite.email) : null,
      createdAt: invite.createdAt || null,
      expiresAt: invite.expiresAt || null,
      createdBy: invite.createdBy || null,
      usedAt: typeof passwordSetAt === "string" && passwordSetAt ? passwordSetAt : null,
    };
  }

  if (typeof passwordSetAt === "string" && passwordSetAt && hasPassword) {
    return {
      status: "used",
      email: null,
      createdAt: null,
      expiresAt: null,
      createdBy: null,
      usedAt: passwordSetAt,
    };
  }

  return {
    status: "none",
    email: null,
    createdAt: null,
    expiresAt: null,
    createdBy: null,
    usedAt: null,
  };
}

/**
 * Always produces the canonical https://www.mken.live/setup-password?slug=...&token=...
 * link. Never derives origin from Host or X-Forwarded-Host headers.
 */
export function buildPasswordSetupUrl(slug: string, rawToken: string): string {
  const cleanSlug = canonicalTenantSlug(slug);
  const params = new URLSearchParams({ slug: cleanSlug, token: rawToken });
  return `${CANONICAL_SETUP_ORIGIN}/setup-password?${params.toString()}`;
}

export function normalizeSaudiWhatsAppPhone(phone?: string | null): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00966") && digits.length >= 14) return digits.slice(2);
  if (digits.startsWith("966") && digits.length >= 12) return digits;
  if (digits.startsWith("05") && digits.length === 10) return `966${digits.slice(1)}`;
  if (digits.startsWith("5") && digits.length === 9) return `966${digits}`;
  return digits;
}

export function buildWhatsAppInviteUrl(
  phone: string | undefined | null,
  businessName: string,
  setupUrl: string,
  adminEmail?: string | null
): string {
  const lines = [
    "مرحباً بك في منصة مكّن",
    `تم تجهيز دخول مدير منشأتك «${businessName}».`,
    ...(adminEmail ? [`البريد الإلكتروني للدخول: ${normalizeInviteEmail(adminEmail)}`] : []),
    "اضغط على الرابط التالي لتعيين كلمة المرور الخاصة بك وتفعيل لوحة التحكم (صالح لمدة 72 ساعة ويُستخدم لمرة واحدة):",
    setupUrl,
  ];
  const message = lines.join("\n\n");
  const normalized = normalizeSaudiWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function validateNewClientPasswordWithConfirm(
  password: unknown,
  confirmPassword: unknown
): { ok: true; cleanPassword: string } | { ok: false; message: string } {
  if (typeof password !== "string") {
    return { ok: false, message: "يرجى إدخال كلمة المرور" };
  }
  const clean = password.trim();
  if (clean.length < 8) {
    return { ok: false, message: "كلمة المرور يجب أن تتكون من 8 خانات على الأقل" };
  }
  if (clean.length > 128) {
    return { ok: false, message: "كلمة المرور يجب ألا تتجاوز 128 خانة" };
  }
  const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(clean);
  const hasDigit = /\d/.test(clean);
  if (!hasLetter || !hasDigit) {
    return { ok: false, message: "يجب أن تحتوي كلمة المرور على حروف وأرقام" };
  }
  if (typeof confirmPassword !== "string" || confirmPassword.trim().length === 0) {
    return { ok: false, message: "يرجى تأكيد كلمة المرور" };
  }
  if (!safeEqual(password, confirmPassword) || !safeEqual(clean, confirmPassword.trim())) {
    return { ok: false, message: "كلمة المرور وتأكيدها غير متطابقين" };
  }
  return { ok: true, cleanPassword: clean };
}

interface RateBucket {
  windowStart: number;
  count: number;
}

export interface SetupRateLimitResult {
  limited: boolean;
  retryAfterSec: number;
  scope?: "ip" | "token";
}

export function createSetupRateLimiter(opts?: {
  windowMs?: number;
  ipMax?: number;
  tokenMax?: number;
  maxEntries?: number;
}) {
  const windowMs = opts?.windowMs ?? SETUP_RATE_WINDOW_MS;
  const ipMax = opts?.ipMax ?? SETUP_IP_RATE_LIMIT;
  const tokenMax = opts?.tokenMax ?? SETUP_TOKEN_RATE_LIMIT;
  const maxEntries = opts?.maxEntries ?? 2000;
  const buckets = new Map<string, RateBucket>();

  function prune(now: number) {
    for (const [key, entry] of buckets) {
      if (now - entry.windowStart >= windowMs) {
        buckets.delete(key);
      }
    }
    while (buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  function consumeKey(key: string, max: number, now: number): { limited: boolean; retryAfterSec: number } {
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.windowStart >= windowMs) {
      if (buckets.size >= maxEntries) prune(now);
      bucket = { windowStart: now, count: 1 };
      buckets.set(key, bucket);
      return { limited: false, retryAfterSec: 0 };
    }
    if (bucket.count >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - bucket.windowStart)) / 1000));
      return { limited: true, retryAfterSec };
    }
    bucket.count += 1;
    return { limited: false, retryAfterSec: 0 };
  }

  return {
    async check(ip: string, rawToken?: string | null, now = Date.now()): Promise<SetupRateLimitResult> {
      const ipKey = `ip:${(ip || "unknown").trim() || "unknown"}`;
      const ipHit = consumeKey(ipKey, ipMax, now);
      if (ipHit.limited) {
        return { limited: true, retryAfterSec: ipHit.retryAfterSec, scope: "ip" };
      }

      const cleanToken = typeof rawToken === "string" ? rawToken.trim() : "";
      if (cleanToken) {
        const tokenHash = await sha256Hex(cleanToken);
        const tokenHit = consumeKey(`token:${tokenHash}`, tokenMax, now);
        if (tokenHit.limited) {
          return { limited: true, retryAfterSec: tokenHit.retryAfterSec, scope: "token" };
        }
      }

      return { limited: false, retryAfterSec: 0 };
    },
    reset() {
      buckets.clear();
    },
  };
}

export const setupPasswordRateLimiter = createSetupRateLimiter();

const ROW_SELECT_PLANS: Array<{ columns: string; hasUpdatedAtCol: boolean }> = [
  {
    columns:
      "tenant_slug, business_name, email, phone, subscription_status, subscription_end, config_data, updated_at",
    hasUpdatedAtCol: true,
  },
  {
    columns:
      "tenant_slug, business_name, email, phone, subscription_status, config_data",
    hasUpdatedAtCol: false,
  },
  {
    columns: "tenant_slug, email, phone, config_data",
    hasUpdatedAtCol: false,
  },
  {
    columns: "tenant_slug, config_data",
    hasUpdatedAtCol: false,
  },
];

export async function fetchInviteTenantRow(
  db: SupabaseClient,
  slug: string
): Promise<{ row: InviteTenantRow | null; hasUpdatedAtCol: boolean; error?: string }> {
  const cleanSlug = canonicalTenantSlug(slug);
  let lastError: string | undefined;

  for (const plan of ROW_SELECT_PLANS) {
    let res: { data?: unknown; error?: { code?: string; message?: string } | null } | null;
    try {
      res = await db
        .from(TENANT_TABLE)
        .select(plan.columns)
        .eq("tenant_slug", cleanSlug)
        .maybeSingle();
    } catch {
      return { row: null, hasUpdatedAtCol: false, error: "db_error" };
    }

    if (!res || res.error) {
      lastError = res?.error?.message || "db_error";
      if (!res?.error || !isMissingRelationOrColumnError(res.error)) {
        return { row: null, hasUpdatedAtCol: false, error: lastError };
      }
      continue;
    }

    return {
      row: (res.data as InviteTenantRow | null) ?? null,
      hasUpdatedAtCol: plan.hasUpdatedAtCol,
    };
  }

  return { row: null, hasUpdatedAtCol: false, error: lastError || "db_error" };
}

export type CasMutatorOutcome<TResult, TAbort> =
  | {
      kind: "update";
      nextConfig: MkenConfig;
      guardTokenHash?: string;
      result: TResult;
    }
  | {
      kind: "abort";
      abort: TAbort;
    };

export type CasUpdateResult<TResult, TAbort> =
  | { ok: true; row: InviteTenantRow; result: TResult }
  | {
      ok: false;
      kind: "not_found" | "conflict" | "db_error";
      phase?: "read" | "write";
      message?: string;
    }
  | { ok: false; kind: "abort"; abort: TAbort };

/**
 * Atomic compare-and-swap config_data update against public.mken_saas_clients.
 * Guards writes on updated_at (when present) and optionally on the exact stored
 * config_data->passwordSetupInvite->>tokenHash so two concurrent consumptions
 * can never both succeed and concurrent edits to unrelated config_data keys
 * are re-read and preserved rather than clobbered.
 */
export async function casUpdateTenantConfig<TResult, TAbort>(
  db: SupabaseClient,
  slug: string,
  mutator: (row: InviteTenantRow) => Promise<CasMutatorOutcome<TResult, TAbort>>,
  maxAttempts = 3
): Promise<CasUpdateResult<TResult, TAbort>> {
  const cleanSlug = canonicalTenantSlug(slug);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const fetched = await fetchInviteTenantRow(db, cleanSlug);
    if (fetched.error) {
      return { ok: false, kind: "db_error", phase: "read", message: fetched.error };
    }
    if (!fetched.row) {
      return { ok: false, kind: "not_found" };
    }

    const row = fetched.row;
    const outcome = await mutator(row);
    if (outcome.kind === "abort") {
      return { ok: false, kind: "abort", abort: outcome.abort };
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = fetched.hasUpdatedAtCol
      ? { config_data: outcome.nextConfig, updated_at: nowIso }
      : { config_data: outcome.nextConfig };

    let data: unknown;
    let error: { message?: string } | null = null;
    try {
      let query = db.from(TENANT_TABLE).update(patch).eq("tenant_slug", cleanSlug);

      if (outcome.guardTokenHash) {
        query = query.filter(
          "config_data->passwordSetupInvite->>tokenHash",
          "eq",
          outcome.guardTokenHash
        );
      }

      if (fetched.hasUpdatedAtCol) {
        if (row.updated_at == null) {
          query = query.is("updated_at", null);
        } else {
          query = query.eq("updated_at", row.updated_at);
        }
      }

      const res = await query.select("tenant_slug");
      data = res?.data;
      error = res?.error ?? null;
    } catch {
      return { ok: false, kind: "db_error", phase: "write", message: "db_error" };
    }

    if (error) {
      return { ok: false, kind: "db_error", phase: "write", message: error.message || "db_error" };
    }

    if (Array.isArray(data) && data.length > 0) {
      return {
        ok: true,
        row: { ...row, config_data: outcome.nextConfig, updated_at: nowIso },
        result: outcome.result,
      };
    }

    // 0 rows matched: concurrent modification or already-consumed invite; loop re-reads fresh state.
  }

  return { ok: false, kind: "conflict" };
}
