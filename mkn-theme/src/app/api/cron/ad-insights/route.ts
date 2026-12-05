import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { syncAdCampaignInsights } from "@/lib/mken/ads";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await syncAdCampaignInsights();
  if (result.error) {
    return NextResponse.json({ success: false, ...result }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...result });
}
