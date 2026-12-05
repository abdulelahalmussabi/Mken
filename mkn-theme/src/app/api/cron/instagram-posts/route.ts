import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { publishDueIgPosts } from "@/lib/mken/instagram-publish";

const require = createRequire(import.meta.url);
const { cronAuthFailure } = require("../../../../server/platform/_lib/cron-auth");

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const result = await publishDueIgPosts();
  return NextResponse.json({ success: true, ...result });
}
