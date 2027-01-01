import { NextResponse } from "next/server";
import { readAdminSession, readStaffSession } from "@/lib/auth/session";
import { normalizeLocale, t } from "@/lib/i18n";
import { applyLocaleCookie } from "@/lib/i18n/cookie-response";
import { getRequestLocale } from "@/lib/i18n/server";
import { saveUserLocalePreference } from "@/lib/i18n/user-locale-store";

export const dynamic = "force-dynamic";

/**
 * Unified language preference endpoint shared across public pages, storefronts,
 * and authenticated admin/staff panels.
 *
 * Always persists the `mkn_lang` cookie consistently (clearing any shadowing
 * host-only cookie on `*.mken.live`). If the caller already has a valid admin
 * or staff session cookie, also updates that account's stored preference so
 * public pages and the admin panel stay in sync.
 */
export async function POST(request: Request) {
  const reqLocale = getRequestLocale(request);
  try {
    const body = (await request.json().catch(() => null)) as { locale?: unknown } | null;
    const locale = normalizeLocale(body?.locale);
    if (!locale) {
      return NextResponse.json(
        { success: false, message: t(reqLocale, "system.validation.invalidLocale") },
        { status: 400 }
      );
    }

    const [adminSession, staffSession] = await Promise.all([
      readAdminSession().catch(() => null),
      readStaffSession().catch(() => null),
    ]);

    const saves: Promise<unknown>[] = [];
    if (adminSession?.email) {
      saves.push(
        saveUserLocalePreference("admin", adminSession.email, locale, adminSession.clientSlug).catch(
          () => null
        )
      );
    }
    if (staffSession && (staffSession.id || staffSession.phone)) {
      saves.push(
        saveUserLocalePreference(
          "staff",
          staffSession.id || staffSession.phone || "",
          locale,
          staffSession.tenantSlug
        ).catch(() => null)
      );
    }
    if (saves.length > 0) {
      await Promise.all(saves);
    }

    const response = NextResponse.json({
      success: true,
      locale,
      syncedAdmin: Boolean(adminSession?.email),
      syncedStaff: Boolean(staffSession),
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
