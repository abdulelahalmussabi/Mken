import { createRequire } from "node:module";
import { NextResponse } from "next/server";

const require = createRequire(import.meta.url);
const { runFromWebRequest } = require("../../../server/platform/cron-queue-pdpl");
const { cronAuthFailure } = require("../../../server/platform/_lib/cron-auth");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 02:00 UTC. Path stays /api/cron-queue-pdpl so the Vercel cron in vercel.json hits this route.
async function runCron(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  try {
    const result = await runFromWebRequest(request);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("pdpl anonymization cron:", error);
    return NextResponse.json({ success: false, message: "PDPL anonymization failed" }, { status: 500 });
  }
}

export const GET = runCron;
export const POST = runCron;
