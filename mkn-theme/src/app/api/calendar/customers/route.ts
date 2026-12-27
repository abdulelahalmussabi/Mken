import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { normalizeWaPhone } from "@/lib/mken/whatsapp";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }

  const tid = scope.slug;
  const url = new URL(request.url);
  const customerId = url.searchParams.get("customerId");

  if (customerId) {
    const [custRes, histRes] = await Promise.all([
      db.from("cal_customers").select("*").eq("tenant_id", tid).eq("id", customerId).maybeSingle(),
      db
        .from("cal_appointments")
        .select("id, start_at, end_at, status, source, notes, price_snapshot, service_id, staff_id")
        .eq("tenant_id", tid)
        .eq("customer_id", customerId)
        .order("start_at", { ascending: false })
        .limit(50),
    ]);
    if (custRes.error || !custRes.data) {
      return NextResponse.json({ success: false, message: "العميل غير موجود" }, { status: 404 });
    }
    return NextResponse.json({
      success: true,
      customer: custRes.data,
      history: histRes.data || [],
    });
  }

  const { data, error } = await db
    .from("cal_customers")
    .select("*")
    .eq("tenant_id", tid)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true, tenant: tid, customers: data || [] });
}

export async function PATCH(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json({ success: false, message: "قاعدة البيانات غير مهيأة" }, { status: 500 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const id = String(body.id || "");
  if (!id) return NextResponse.json({ success: false, message: "معرّف العميل مطلوب" }, { status: 400 });

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.notes === "string") patch.notes = body.notes;
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.whatsappOptIn === "boolean") {
    patch.whatsapp_opt_in = body.whatsappOptIn;
    if (!body.whatsappOptIn) patch.opted_out_at = new Date().toISOString();
    else patch.opted_out_at = null;
  }
  if (typeof body.marketingOptIn === "boolean") patch.marketing_opt_in = body.marketingOptIn;

  const { data, error } = await db
    .from("cal_customers")
    .update(patch)
    .eq("id", id)
    .eq("tenant_id", scope.slug)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json({ success: false, message: error?.message || "العميل غير موجود" }, { status: 404 });
  }

  // Sync WhatsApp opt-out/in to tenant-scoped mken_dnc_list when phone exists (fail-safe)
  const customerPhone = (data as { phone?: string | null }).phone;
  if (typeof body.whatsappOptIn === "boolean" && customerPhone) {
    const normalized = normalizeWaPhone(customerPhone);
    if (normalized) {
      const nowIso = new Date().toISOString();
      await db
        .from("mken_dnc_list")
        .upsert(
          {
            tenant_slug: scope.slug,
            phone: normalized,
            reason: body.whatsappOptIn ? "merchant_re_opt_in" : "merchant_opt_out",
            source: "calendar_crm",
            active: !body.whatsappOptIn,
            updated_at: nowIso,
          },
          { onConflict: "tenant_slug,phone" }
        );
    }
  }

  return NextResponse.json({ success: true, customer: data });
}
