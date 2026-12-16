import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { processDueCalendarReminders } from "@/lib/calendar/service";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export const dynamic = "force-dynamic";

/**
 * Phase 2 Cron: Processes due 24h & 2h WhatsApp booking reminders
 * with PDPL consent + DNC opt-out enforcement per tenant.
 */
export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await processDueCalendarReminders();
  if (result.error) {
    return NextResponse.json({ success: false, ...result }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...result });
}
