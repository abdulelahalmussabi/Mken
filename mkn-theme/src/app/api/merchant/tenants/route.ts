import { NextResponse } from "next/server";
import { mapOwnedTenant, type OwnedTenantLink } from "@/lib/merchant/portal-data";
import { getServiceRoleDb, isPlatformSlug, TENANT_TABLE } from "@/lib/mken/tenant";
import { createClientServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function bearerToken(request: Request): string {
  const auth = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : "";
}

async function resolveUserId(
  request: Request,
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>
): Promise<string | null> {
  const token = bearerToken(request);
  if (token) {
    const { data, error } = await db.auth.getUser(token);
    if (!error && data.user?.id) return data.user.id;
    return null;
  }

  try {
    const supabase = await createClientServer();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user?.id) return data.user.id;
  } catch {
    // Public Supabase env or cookies may be unavailable in isolated contexts.
  }
  return null;
}

export async function GET(request: Request) {
  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503, headers: NO_STORE }
    );
  }

  const userId = await resolveUserId(request, db);
  if (!userId) {
    return NextResponse.json(
      { success: false, message: "يرجى تسجيل الدخول" },
      { status: 401, headers: NO_STORE }
    );
  }

  const { data, error } = await db
    .from(TENANT_TABLE)
    .select("tenant_slug, business_name")
    .eq("owner_id", userId);

  if (error) {
    return NextResponse.json(
      { success: false, message: "تعذّر تحميل المنشآت المرتبطة بالحساب" },
      { status: 500, headers: NO_STORE }
    );
  }

  const seen = new Set<string>();
  const tenants = (data || [])
    .map((row) => mapOwnedTenant(row as Record<string, unknown>))
    .filter((row): row is OwnedTenantLink => {
      if (!row || isPlatformSlug(row.slug) || seen.has(row.slug)) return false;
      seen.add(row.slug);
      return true;
    });

  return NextResponse.json({ success: true, tenants }, { headers: NO_STORE });
}
