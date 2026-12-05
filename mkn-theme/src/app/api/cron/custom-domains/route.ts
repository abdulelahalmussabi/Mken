import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { suspendExpiredDomains } from "@/lib/mken/custom-domain";
import { purgeExpiredUnclaimedPreviews } from "@/lib/mken/preview";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await suspendExpiredDomains();
  const previews = await purgeExpiredUnclaimedPreviews();
  return NextResponse.json({ success: true, ...result, unclaimedPurged: previews.deleted, previewError: previews.error });
}
