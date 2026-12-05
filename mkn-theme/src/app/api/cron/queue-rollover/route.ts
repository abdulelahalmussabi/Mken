import { createRequire } from "node:module";
import { NextResponse } from "next/server";

const require = createRequire(import.meta.url);
const queuePersist = require("../../../../server/platform/_lib/queue-persist");
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 21:05 UTC = 00:05 Asia/Riyadh. Backup for the lazy rollover on queue requests.
export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  try {
    const result = await queuePersist.rolloverAll();
    const extra = result && typeof result === "object" ? result : { result };
    return NextResponse.json({ success: true, ...extra });
  } catch (error) {
    console.error("queue rollover cron:", error);
    return NextResponse.json({ success: false, message: "Queue rollover failed" }, { status: 500 });
  }
}
