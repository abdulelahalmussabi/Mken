import { NextResponse } from "next/server";
import {
  applySessionCookie,
  clearSessionCookie,
  clearStaffCookie,
  createSessionToken,
  readAdminSession,
  readStaffSession,
} from "@/lib/auth/session";
import { staffHasSalesAccess, staffHomePath } from "@/lib/mken/admin-landing";
import { LOCALE_COOKIE, cookieDomainForHost, normalizeLocale, t } from "@/lib/i18n";
import { getRequestLocale } from "@/lib/i18n/server";
import { readUserLocalePreference, saveUserLocalePreference } from "@/lib/i18n/user-locale-store";

export async function GET() {
  const session = await readStaffSession();
  const admin = await readAdminSession();
  const preferredLocale = session
    ? await readUserLocalePreference("staff", session.id || session.phone || "", session.tenantSlug)
    : null;
  const response = NextResponse.json({
    success: true,
    session,
    preferredLocale,
    redirect: session ? staffHomePath(session.activities) : null,
  });
  if (session && staffHasSalesAccess(session.activities) && (!admin || admin.access === "sales")) {
    const adminToken = await createSessionToken({
      email: session.phone || `staff:${session.id}`,
      role: "client",
      clientSlug: session.tenantSlug,
      access: "sales",
    });
    if (adminToken) await applySessionCookie(response, adminToken);
  }
  return response;
}

export async function PATCH(request: Request) {
  const reqLocale = getRequestLocale(request);
  const session = await readStaffSession();
  if (!session) {
    return NextResponse.json(
      { success: false, message: t(reqLocale, "error.sessionExpired") },
      { status: 401 }
    );
  }
  try {
    const body = await request.json();
    const locale = normalizeLocale(body?.locale);
    if (!locale) {
      return NextResponse.json(
        { success: false, message: t(reqLocale, "system.validation.invalidLocale") },
        { status: 400 }
      );
    }
    const result = await saveUserLocalePreference(
      "staff",
      session.id || session.phone || "",
      locale,
      session.tenantSlug
    );
    const response = NextResponse.json({
      success: true,
      locale,
      persisted: result.persisted,
      fallbackCookieOnly: result.fallbackCookieOnly,
    });
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      domain: cookieDomainForHost(request.headers.get("host")),
    });
    return response;
  } catch {
    return NextResponse.json(
      { success: false, message: t(reqLocale, "error.invalidRequest") },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const admin = await readAdminSession();
  const response = NextResponse.json({ success: true });
  clearStaffCookie(response);
  if (admin?.access === "sales") await clearSessionCookie(response);
  return response;
}
