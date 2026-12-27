import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";
import { isPlatformSlug } from "@/lib/mken/tenant";

const require = createRequire(import.meta.url);
const { handleQueue } = require("../../../../../server/platform/invoke.cjs");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    if (request.method !== "OPTIONS") {
      const url = new URL(request.url);
      const rawTenant = (
        url.searchParams.get("tenant") ||
        url.searchParams.get("slug") ||
        request.headers.get("x-tenant-slug") ||
        ""
      )
        .trim()
        .toLowerCase();
      if (rawTenant && !isPlatformSlug(rawTenant)) {
        const gate = await gatedPublicTenantFeature(rawTenant, "queue");
        if (!gate.ok) {
          return NextResponse.json(
            { ok: false, success: false, message: gate.message, upgradeRequired: true },
            { status: gate.status }
          );
        }
      }
    }
    return await handleQueue(request);
  } catch (error) {
    console.error("queue route:", error);
    return NextResponse.json({ ok: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
