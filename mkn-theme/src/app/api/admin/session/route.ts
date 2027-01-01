import { NextResponse } from "next/server";
import { clearSessionCookie, readAdminSession } from "@/lib/auth/session";
import { featuresForSession, subscriptionNoticeForSession } from "@/lib/mken/saas-guard";
import {
  normalizeLocale,
  t,
} from "@/lib/i18n";
import { applyLocaleCookie } from "@/lib/i18n/cookie-response";
import { getRequestLocale } from "@/lib/i18n/server";
import { readUserLocalePreference, saveUserLocalePreference } from "@/lib/i18n/user-locale-store";

export async function GET() {
  const session = await readAdminSession();
  if (!session) {
    return NextResponse.json({
      success: true,
      session: null,
      features: null,
      subscriptionNotice: null,
      preferredLocale: null,
    });
  }
  const [features, subscriptionNotice, preferredLocale] = await Promise.all([
    featuresForSession(session),
    subscriptionNoticeForSession(session),
    readUserLocalePreference("admin", session.email, session.clientSlug),
  ]);
  return NextResponse.json({ success: true, session, features, subscriptionNotice, preferredLocale });
}

export async function PATCH(request: Request) {
  const reqLocale = getRequestLocale(request);
  const session = await readAdminSession();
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
    const result = await saveUserLocalePreference("admin", session.email, locale, session.clientSlug);
    const response = NextResponse.json({
      success: true,
      locale,
      persisted: result.persisted,
      fallbackCookieOnly: result.fallbackCookieOnly,
    });
    applyLocaleCookie(response, locale, request);
    return response;
  } catch {
    return NextResponse.json(
      { success: false, message: t(reqLocale, "error.invalidRequest") },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  await clearSessionCookie(response);
  return response;
}
