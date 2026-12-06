import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { findOrCreateCustomer } from "@/lib/mken/customer-directory";
import { getServiceRoleDb } from "@/lib/mken/tenant";

function safeTerm(value: string): string {
  return value.replace(/[%_,()*\\]/g, "").trim().slice(0, 40);
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices", { read: true });
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة على الخادم" }, { status: 503 });
  }

  const term = safeTerm(new URL(request.url).searchParams.get("q") || "");
  let query = db
    .from("mken_customers")
    .select("id, name, phone, email")
    .eq("tenant_slug", scope.slug)
    .order("created_at", { ascending: false })
    .limit(20);
  if (term) {
    query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%`);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ success: false, message: "تعذّر البحث في العملاء" }, { status: 500 });
  }

  const customers = (data || []).map((row) => {
    const item = row as { id: string; name?: string | null; phone?: string | null; email?: string | null };
    return {
      id: item.id,
      name: item.name || "",
      phone: item.phone || "",
      email: item.email || "",
    };
  });

  return NextResponse.json({ success: true, customers });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة على الخادم" }, { status: 503 });
  }

  let body: { name?: unknown; phone?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  if (!name) {
    return NextResponse.json({ success: false, message: "أدخل اسم العميل" }, { status: 400 });
  }
  if (name.length > 120 || phone.length > 20) {
    return NextResponse.json({ success: false, message: "بيانات العميل أطول من المسموح" }, { status: 400 });
  }

  const saved = await findOrCreateCustomer(db, { tenantSlug: scope.slug, name, phone });
  if (!saved) {
    return NextResponse.json({ success: false, message: "تعذّر حفظ العميل" }, { status: 500 });
  }

  return NextResponse.json({ success: true, customer: saved }, { status: 201 });
}
