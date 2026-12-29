import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  beginGcalConnect,
  disconnectGcal,
  getGcalOverview,
  isGcalOAuthConfigured,
  runGcalAutoSync,
  selectGcalCalendars,
  syncGcalNow,
} from "@/lib/calendar/google-calendar";
import {
  GCAL_OAUTH_NONCE_COOKIE,
  GCAL_OAUTH_NONCE_COOKIE_PATH,
  deriveGcalInitiatorIdentity,
  gcalNonceCookieSecure,
} from "@/lib/calendar/google-calendar-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function resolveIsoWindow(url: URL): { fromIso: string; toIso: string } {
  const now = Date.now();
  const rawFrom = url.searchParams.get("from");
  const rawTo = url.searchParams.get("to");
  const fromMs = rawFrom ? Date.parse(rawFrom) : NaN;
  const toMs = rawTo ? Date.parse(rawTo) : NaN;

  const fromIso = Number.isFinite(fromMs)
    ? new Date(fromMs).toISOString()
    : new Date(now - 7 * 24 * 60 * 60_000).toISOString();
  const toIso =
    Number.isFinite(toMs) && (!Number.isFinite(fromMs) || toMs > fromMs)
      ? new Date(toMs).toISOString()
      : new Date(Date.parse(fromIso) + 35 * 24 * 60 * 60_000).toISOString();
  return { fromIso, toIso };
}

/**
 * GET /api/calendar/google
 * Returns Google Calendar sync status, connections, calendars, cached external
 * events, and overlaps for the scoped tenant. Never exposes OAuth tokens or secrets.
 * Optional query params: from, to, autoSync=1 (throttled background refresh).
 */
export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const url = new URL(request.url);
  const window = resolveIsoWindow(url);
  const oauthConfigured = isGcalOAuthConfigured();

  if (url.searchParams.get("autoSync") === "1" && oauthConfigured) {
    try {
      await runGcalAutoSync(scope.slug);
    } catch {
      // Never block or fail overview response on background auto-sync error
    }
  }

  const overview = await getGcalOverview(scope.slug, window);
  if (overview.error && !overview.migrationPending) {
    return NextResponse.json({ success: false, message: overview.error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    migrationPending: overview.migrationPending,
    oauthConfigured,
    connections: overview.connections,
    calendars: overview.calendars,
    events: overview.events,
    overlaps: overview.overlaps,
  });
}

/**
 * POST /api/calendar/google
 * Actions:
 * - connect: initiates OAuth flow for owner (staffId=null) or a tenant staff member
 * - select_calendars: updates isSelected and blockPublicAvailability per calendar
 * - sync_now: triggers immediate sync for all, one connection, or one calendar
 * - disconnect: stops watch channels and deletes local connection/calendars/events (no global revoke)
 */
export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const action = String(body.action || "").trim();

  if (action === "connect") {
    const initiatorIdentity = deriveGcalInitiatorIdentity(scope.session);
    if (!initiatorIdentity) {
      return NextResponse.json(
        { success: false, message: "الجلسة غير صالحة" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }
    const rawStaffId = body.staffId;
    const staffId =
      typeof rawStaffId === "string" && rawStaffId.trim() && rawStaffId.trim() !== "owner"
        ? rawStaffId.trim()
        : null;
    const requestHost =
      request.headers.get("x-forwarded-host") ||
      request.headers.get("host") ||
      new URL(request.url).host ||
      "";
    const result = await beginGcalConnect({
      tenantSlug: scope.slug,
      staffId,
      requestHost,
      initiatorIdentity,
    });
    if (result.error || !result.url || !result.browserNonce) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّر بدء ربط Google Calendar" },
        { status: result.status || 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    const response = NextResponse.json(
      { success: true, url: result.url },
      { headers: { "Cache-Control": "no-store" } }
    );
    response.cookies.set(GCAL_OAUTH_NONCE_COOKIE, result.browserNonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: gcalNonceCookieSecure(request, result.returnHost),
      path: GCAL_OAUTH_NONCE_COOKIE_PATH,
      maxAge: result.maxAgeSeconds,
    });
    return response;
  }

  if (action === "select_calendars") {
    const connectionId = String(body.connectionId || "").trim();
    if (!connectionId) {
      return NextResponse.json({ success: false, message: "معرّف الربط مطلوب" }, { status: 400 });
    }
    if (!Array.isArray(body.selections)) {
      return NextResponse.json({ success: false, message: "قائمة التقاويم مطلوبة" }, { status: 400 });
    }
    const selections = body.selections
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        calendarId: String(item.calendarId || "").trim(),
        isSelected: Boolean(item.isSelected),
        blockPublicAvailability: item.blockPublicAvailability !== false,
      }))
      .filter((item) => Boolean(item.calendarId));

    const result = await selectGcalCalendars(scope.slug, connectionId, selections);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّر حفظ اختيار التقاويم" },
        { status: result.status || 400 }
      );
    }
    return NextResponse.json({ success: true });
  }

  if (action === "sync_now") {
    const connectionId =
      typeof body.connectionId === "string" && body.connectionId.trim()
        ? body.connectionId.trim()
        : null;
    const calendarId =
      typeof body.calendarId === "string" && body.calendarId.trim()
        ? body.calendarId.trim()
        : null;
    const result = await syncGcalNow(scope.slug, { connectionId, calendarId });
    if (!result.ok && result.status) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّرت المزامنة", results: result.results },
        { status: result.status }
      );
    }
    return NextResponse.json(
      {
        success: result.ok,
        results: result.results,
        message: result.error || undefined,
      },
      { status: result.ok ? 200 : 502 }
    );
  }

  if (action === "disconnect") {
    const connectionId = String(body.connectionId || "").trim();
    if (!connectionId) {
      return NextResponse.json({ success: false, message: "معرّف الربط مطلوب" }, { status: 400 });
    }
    const result = await disconnectGcal(scope.slug, connectionId);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّر فصل Google Calendar" },
        { status: result.status || 400 }
      );
    }
    return NextResponse.json({ success: true, connectionId });
  }

  return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
