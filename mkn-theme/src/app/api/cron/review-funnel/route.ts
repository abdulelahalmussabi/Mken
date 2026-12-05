import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { dispatchDueReviewRequests } from "@/lib/mken/review-funnel";
import { publishDueGbpPosts } from "@/lib/mken/gbp";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await dispatchDueReviewRequests();
  const gbp = await publishDueGbpPosts();
  if (result.error) {
    return NextResponse.json({ success: false, ...result, gbp }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...result, gbp });
}
