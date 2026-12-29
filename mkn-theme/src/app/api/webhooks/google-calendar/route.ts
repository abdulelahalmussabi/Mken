import { NextResponse } from "next/server";
import { handleGcalWebhook } from "@/lib/calendar/google-calendar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/webhooks/google-calendar
 * Receives Google Calendar push notifications (watch channels).
 * Verifies X-Goog-Channel-ID, X-Goog-Channel-Token (timing-safe SHA-256 hash),
 * and X-Goog-Resource-ID against cal_google_calendars.
 * Returns 401 if missing/invalid, 200 on sync handshake, and runs incremental
 * sync on exists.
 */
export async function POST(request: Request) {
  const result = await handleGcalWebhook({
    channelId: request.headers.get("x-goog-channel-id"),
    channelToken: request.headers.get("x-goog-channel-token"),
    resourceId: request.headers.get("x-goog-resource-id"),
    resourceState: request.headers.get("x-goog-resource-state"),
  });
  return NextResponse.json(result.body, { status: result.status });
}
