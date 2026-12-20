import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { dispatchDueReviewRequests } from "@/lib/mken/review-funnel";
import { publishDueGbpPosts } from "@/lib/mken/gbp";
import { syncDueGbpVisibilityMetrics } from "@/lib/mken/gbp-metrics";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await dispatchDueReviewRequests();
  const gbp = await publishDueGbpPosts();
  const metrics = await syncDueGbpVisibilityMetrics(10);
  if (result.error) {
    return NextResponse.json({ success: false, ...result, gbp, metrics }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...result, gbp, metrics });
}
