import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import {
  deactivateExternalIcalFeed,
  registerExternalIcalFeed,
  rotateUnitIcalFeedToken,
  syncExternalIcalFeed,
} from "@/lib/calendar/hospitality-service";

/**
 * Merchant-isolated iCal export token & external iCal import management.
 * GET  /api/calendar/ical — list merchant's import feeds (never returns decrypted URLs) & sync logs
 * POST /api/calendar/ical — rotate_feed_token | register_import_feed | sync_feed
 */
export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }
  const [feedsRes, logsRes] = await Promise.all([
    db
      .from("cal_ical_import_feeds")
      .select(
        "id, resource_id, external_channel, label, is_active, last_sync_at, last_sync_status, last_events_seen, last_events_added, last_events_removed, last_conflicts_count, created_at"
      )
      .eq("tenant_id", scope.slug)
      .order("created_at", { ascending: false }),
    db
      .from("cal_ical_sync_logs")
      .select(
        "id, resource_id, feed_id, status, events_seen, events_added, events_removed, conflicts_count, conflict_details, error_code, synced_at"
      )
      .eq("tenant_id", scope.slug)
      .order("synced_at", { ascending: false })
      .limit(50),
  ]);

  return NextResponse.json({
    success: true,
    feeds: feedsRes.data || [],
    syncLogs: logsRes.data || [],
  });
}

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

  const action = String(body.action || "");

  if (action === "rotate_feed_token") {
    const resourceId = String(body.resourceId || "").trim();
    if (!resourceId) {
      return NextResponse.json({ success: false, message: "معرّف الوحدة مطلوب" }, { status: 400 });
    }
    const res = await rotateUnitIcalFeedToken(scope.slug, resourceId);
    if (res.error) {
      return NextResponse.json({ success: false, message: res.error }, { status: res.status || 400 });
    }
    return NextResponse.json({
      success: true,
      feedPath: res.feedPath,
      token: res.token,
    });
  }

  if (action === "register_import_feed") {
    const resourceId = String(body.resourceId || "").trim();
    const feedUrl = String(body.feedUrl || "").trim();
    if (!resourceId || !feedUrl) {
      return NextResponse.json(
        { success: false, message: "معرّف الوحدة ورابط iCal مطلوبان" },
        { status: 400 }
      );
    }
    const res = await registerExternalIcalFeed(scope.slug, {
      resourceId,
      feedUrl,
      externalChannel: body.externalChannel ? String(body.externalChannel) : "external_ical",
      label: body.label ? String(body.label) : undefined,
    });
    if (res.error) {
      return NextResponse.json({ success: false, message: res.error }, { status: res.status || 400 });
    }
    return NextResponse.json({
      success: true,
      feedId: res.feedId,
      redactedUrl: res.redactedUrl,
    });
  }

  if (action === "sync_feed") {
    const feedId = String(body.feedId || "").trim();
    if (!feedId) {
      return NextResponse.json({ success: false, message: "معرّف التغذية مطلوب" }, { status: 400 });
    }
    const res = await syncExternalIcalFeed(scope.slug, feedId);
    return NextResponse.json({ success: res.ok, ...res }, { status: res.ok ? 200 : 502 });
  }

  if (action === "deactivate_feed") {
    const feedId = String(body.feedId || "").trim();
    if (!feedId) {
      return NextResponse.json({ success: false, message: "معرّف التغذية مطلوب" }, { status: 400 });
    }
    const res = await deactivateExternalIcalFeed(scope.slug, feedId);
    if (!res.ok) {
      return NextResponse.json({ success: false, message: res.error || "تعذّر إيقاف التغذية" }, { status: res.status || 400 });
    }
    return NextResponse.json({ success: true, feedId, deactivated: true });
  }

  return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
