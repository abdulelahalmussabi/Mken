import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { syncExternalIcalFeed } from "@/lib/calendar/hospitality-service";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export const dynamic = "force-dynamic";

/**
 * Scheduled iCal importer cron: syncs active external .ics feeds per tenant/unit,
 * creating idempotent external_ical blocks and flagging conflicts without touching
 * direct Mken bookings. Never logs raw tokenized feed URLs.
 */
export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }
  const { data: feeds, error } = await db
    .from("cal_ical_import_feeds")
    .select("id, tenant_id")
    .eq("is_active", true)
    .order("last_sync_at", { ascending: true, nullsFirst: true })
    .limit(50);

  if (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }

  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  for (const row of (feeds || []) as Array<{ id: string; tenant_id: string }>) {
    const res = await syncExternalIcalFeed(row.tenant_id, row.id);
    if (res.ok) {
      synced++;
      conflicts += res.conflictsCount;
    } else {
      failed++;
    }
  }

  return NextResponse.json({
    success: true,
    processed: (feeds || []).length,
    synced,
    conflicts,
    failed,
  });
}
