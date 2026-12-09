import { NextResponse } from "next/server";
import { readAdminSession } from "@/lib/auth/session";
import {
  handleLogoToSvgPost,
  handleLogoToSvgPut,
} from "@/lib/mken/logo-to-svg-core.mjs";
import {
  fetchTenantRow,
  getServiceRoleDb,
  getTenantDb,
  isPlatformSlug,
  updateTenant,
  upsertPlatformLogo,
} from "@/lib/mken/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const result = await handleLogoToSvgPost(request, {
    readSession: readAdminSession,
  });
  return NextResponse.json(result.body, { status: result.status });
}

export async function PUT(request: Request) {
  const result = await handleLogoToSvgPut(request, {
    readSession: readAdminSession,
    isPlatformSlug,
    fetchTenantRow,
    getStorageDb: () => getServiceRoleDb() || getTenantDb(),
    updateTenantLogo: (slug: string, logo: string) => updateTenant(slug, { logo }),
    upsertPlatformLogo,
  });
  return NextResponse.json(result.body, { status: result.status });
}
