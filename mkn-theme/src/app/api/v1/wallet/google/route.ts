import { createRequire } from "node:module";
import { NextResponse } from "next/server";

const require = createRequire(import.meta.url);
const wallet = require("../../../../../server/platform/wallet/google.js");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function nodeHeaders(request: Request) {
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return headers;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });

  try {
    const result = await wallet.handleSaveLink({
      method: "GET",
      url: url.pathname + url.search,
      query,
      headers: nodeHeaders(request),
      body: {},
    });
    return NextResponse.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("wallet google:", error);
    return NextResponse.json({ ok: false, error: "تعذر إنشاء بطاقة المحفظة." }, { status: 500 });
  }
}
