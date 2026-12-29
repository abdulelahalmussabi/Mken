import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { runGcalCron } from "@/lib/calendar/google-calendar";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/google-calendar-sync
 * Daily reconciliation cron (Vercel Hobby limit: 1/day):
 * - Renews Google Calendar push watch channels expiring within 36 hours
 * - Runs incremental sync across active selected calendars
 * - Returns 200 with migrationPending: true when tables are not yet migrated
 */
export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await runGcalCron();
  return NextResponse.json(result, { status: result.success ? 200 : 500 });
}
