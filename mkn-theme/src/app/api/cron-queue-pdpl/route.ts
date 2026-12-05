import { createRequire } from "node:module";
import { NextResponse } from "next/server";

const require = createRequire(import.meta.url);
const handler = require("../../../server/platform/cron-queue-pdpl");
const { cronAuthFailure } = require("../../../server/platform/_lib/cron-auth");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 02:00 UTC. Path stays /api/cron-queue-pdpl so the Vercel cron in vercel.json hits this route.
type NodeResponse = {
  status: (code: number) => NodeResponse;
  setHeader: (key: string, value: string) => NodeResponse;
  json: (data: unknown) => NodeResponse;
};

async function runCron(request: Request) {
  const failure = cronAuthFailure({ authorization: request.headers.get("authorization") || "" });
  if (failure) return NextResponse.json(failure.body, { status: failure.status });

  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  let body: Record<string, unknown> = {};
  if (request.method !== "GET" && request.method !== "HEAD") {
    const text = await request.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      } catch (_err) {
        body = {};
      }
    }
  }

  let statusCode = 200;
  let payload: unknown = null;
  const res: NodeResponse = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    setHeader() {
      return this;
    },
    json(data: unknown) {
      payload = data;
      return this;
    },
  };

  try {
    await handler(
      {
        method: request.method,
        url: url.pathname + url.search,
        // Empty query must stay null so the handler can read tenant/days from the body.
        query: Object.keys(params).length ? params : null,
        body,
        headers: { authorization: request.headers.get("authorization") || "" },
      },
      res
    );
  } catch (error) {
    console.error("pdpl anonymization cron:", error);
    return NextResponse.json({ success: false, message: "PDPL anonymization failed" }, { status: 500 });
  }

  if (payload == null) {
    return NextResponse.json({ success: false, message: "PDPL anonymization failed" }, { status: statusCode || 500 });
  }
  return NextResponse.json(payload, { status: statusCode });
}

export const GET = runCron;
export const POST = runCron;
