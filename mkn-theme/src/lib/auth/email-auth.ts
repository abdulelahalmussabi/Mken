import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import { publicSupabaseEnv } from "@/lib/supabase/public-env";

export const EMAIL_EXISTS_MESSAGE =
  "هذا البريد الإلكتروني مسجّل مسبقاً. سجّل الدخول أو استخدم استعادة كلمة المرور.";
export const WEAK_PASSWORD_MESSAGE =
  "كلمة المرور ضعيفة. استخدم 8 خانات على الأقل وتجنب كلمات المرور الشائعة.";
export const AUTH_NETWORK_MESSAGE =
  "تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.";
export const INVALID_CREDENTIALS_MESSAGE =
  "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
export const EMAIL_UNCONFIRMED_MESSAGE =
  "يرجى تأكيد بريدك الإلكتروني أولاً عبر الرابط الذي أرسلناه، ثم سجّل الدخول.";
export const CONFIRM_EMAIL_MESSAGE =
  "تم إنشاء الحساب. أرسلنا رابط تأكيد إلى بريدك الإلكتروني. افتح الرسالة ثم سجّل الدخول للوصول إلى لوحة التحكم.";
export const AUTH_UNAVAILABLE_MESSAGE = "خدمة المصادقة غير مُعدّة على هذا الخادم.";

type AuthPhase = "signup" | "login";

export function classifyAuthError(
  error: { message?: string; code?: string } | null | undefined,
  phase: AuthPhase
): string {
  const msg = (error?.message || "").toLowerCase();
  const code = (error?.code || "").toLowerCase();

  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("fetch failed") ||
    code.includes("network")
  ) {
    return AUTH_NETWORK_MESSAGE;
  }
  if (
    msg.includes("rate limit") ||
    msg.includes("too many") ||
    msg.includes("for security purposes") ||
    code.includes("rate_limit")
  ) {
    return "تم إرسال عدة طلبات. انتظر دقيقة ثم حاول مرة أخرى.";
  }
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    msg.includes("already registered") ||
    msg.includes("already been registered") ||
    msg.includes("user already") ||
    msg.includes("already exists")
  ) {
    return EMAIL_EXISTS_MESSAGE;
  }
  if (
    code === "weak_password" ||
    msg.includes("weak") ||
    msg.includes("password should") ||
    msg.includes("at least") ||
    msg.includes("pwned")
  ) {
    return WEAK_PASSWORD_MESSAGE;
  }
  if (
    code === "email_not_confirmed" ||
    msg.includes("email not confirmed") ||
    msg.includes("not confirmed")
  ) {
    return EMAIL_UNCONFIRMED_MESSAGE;
  }
  if (phase === "login") return INVALID_CREDENTIALS_MESSAGE;
  return "تعذّر إنشاء الحساب. حاول مرة أخرى بعد قليل.";
}

function authConfigured(): boolean {
  const env = publicSupabaseEnv();
  return Boolean(env && !env.url.includes("mock-project-id"));
}

export type SignUpInput = {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  businessName?: string;
  activityId?: string;
  planId?: string;
  origin: string;
};

export type SignUpResult =
  | { ok: true; needsConfirmation: false; user: User }
  | { ok: true; needsConfirmation: true; message: string }
  | { ok: false; message: string };

/** Real email/password signup. Confirmation-required accounts do not get a session. */
export async function signUpMerchant(input: SignUpInput): Promise<SignUpResult> {
  if (!authConfigured()) return { ok: false, message: AUTH_UNAVAILABLE_MESSAGE };

  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  const phone = input.phone.trim();
  const businessName = (input.businessName || "").trim();
  const activityId = (input.activityId || "").trim();
  const planId = (input.planId || "").trim().toLowerCase();
  const origin = (input.origin || "").replace(/\/+$/, "");
  const redirectTo = origin
    ? `${origin}/auth/callback?next=${encodeURIComponent("/dashboard")}`
    : undefined;

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: {
        data: {
          full_name: fullName,
          name: fullName,
          phone,
          ...(businessName ? { business_name: businessName } : {}),
          ...(activityId ? { activity_id: activityId } : {}),
          ...(planId ? { plan_id: planId } : {}),
        },
        emailRedirectTo: redirectTo,
      },
    });
    if (error) return { ok: false, message: classifyAuthError(error, "signup") };

    const identities = data.user?.identities;
    if (data.user && Array.isArray(identities) && identities.length === 0) {
      return { ok: false, message: EMAIL_EXISTS_MESSAGE };
    }
    if (!data.session) {
      return { ok: true, needsConfirmation: true, message: CONFIRM_EMAIL_MESSAGE };
    }
    if (!data.user) return { ok: false, message: classifyAuthError(null, "signup") };
    return { ok: true, needsConfirmation: false, user: data.user };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    return { ok: false, message: classifyAuthError({ message }, "signup") };
  }
}

export type SignInResult = { ok: true; user: User } | { ok: false; message: string };

export async function signInMerchant(email: string, password: string): Promise<SignInResult> {
  if (!authConfigured()) return { ok: false, message: AUTH_UNAVAILABLE_MESSAGE };
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) return { ok: false, message: classifyAuthError(error, "login") };
    if (!data.user || !data.session) {
      return { ok: false, message: INVALID_CREDENTIALS_MESSAGE };
    }
    return { ok: true, user: data.user };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    return { ok: false, message: classifyAuthError({ message }, "login") };
  }
}

export async function updateMerchantProfile(input: {
  fullName: string;
  phone: string;
  businessName?: string;
}): Promise<{ ok: true; user: User } | { ok: false; message: string }> {
  if (!authConfigured()) return { ok: false, message: AUTH_UNAVAILABLE_MESSAGE };
  const fullName = input.fullName.trim();
  const phone = input.phone.trim();
  const businessName = (input.businessName || "").trim();
  try {
    const { data, error } = await supabase.auth.updateUser({
      data: {
        full_name: fullName,
        name: fullName,
        phone,
        business_name: businessName,
      },
    });
    if (error || !data.user) {
      return { ok: false, message: classifyAuthError(error, "signup") };
    }
    return { ok: true, user: data.user };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    return { ok: false, message: classifyAuthError({ message }, "signup") };
  }
}

export async function changeMerchantPassword(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!authConfigured()) return { ok: false, message: AUTH_UNAVAILABLE_MESSAGE };
  if (!email.trim()) {
    return {
      ok: false,
      message: "هذا الحساب لا يستخدم كلمة مرور. غيّرها من جوجل أو آبل.",
    };
  }
  try {
    const { error: signError } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password: currentPassword,
    });
    if (signError) {
      const mapped = classifyAuthError(signError, "login");
      return {
        ok: false,
        message: mapped === INVALID_CREDENTIALS_MESSAGE ? "كلمة المرور الحالية غير صحيحة." : mapped,
      };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { ok: false, message: classifyAuthError(error, "signup") };
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    return { ok: false, message: classifyAuthError({ message }, "login") };
  }
}
