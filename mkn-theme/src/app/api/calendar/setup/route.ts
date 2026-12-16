import { NextResponse } from "next/server";
import { resolveTenantScope } from "@/lib/auth/scope";
import { getCalendarSetup } from "@/lib/calendar/service";
import { getServiceRoleDb } from "@/lib/mken/tenant";

export async function GET(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const setup = await getCalendarSetup(scope.slug);
  if (setup.error) {
    return NextResponse.json({ success: false, message: setup.error }, { status: 500 });
  }
  return NextResponse.json({ success: true, tenant: scope.slug, ...setup });
}

export async function POST(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 500 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const entity = String(body.entity || "").trim();
  const tid = scope.slug;

  if (entity === "branch") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الفرع مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      name,
      address: body.address ? String(body.address) : null,
      phone: body.phone ? String(body.phone) : null,
      timezone: String(body.timezone || "Asia/Riyadh"),
      working_hours: body.workingHours || {},
      is_default: Boolean(body.isDefault),
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_branches").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_branches").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, branch: data });
  }

  if (entity === "staff") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الموظف مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      name,
      role: String(body.role || "specialist"),
      phone: body.phone ? String(body.phone) : null,
      color: String(body.color || "#0ea5e9"),
      working_hours: body.workingHours || {},
      commission_rate: Number(body.commissionRate || 0),
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_staff").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_staff").insert(row).select("*").single();
    const { data, error } = await q;
    if (error || !data) return NextResponse.json({ success: false, message: error?.message || "خطأ" }, { status: 500 });

    const staffId = String((data as Record<string, unknown>).id);
    if (Array.isArray(body.serviceIds)) {
      await db.from("cal_staff_services").delete().eq("tenant_id", tid).eq("staff_id", staffId);
      const links = (body.serviceIds as string[]).filter(Boolean).map((serviceId) => ({
        tenant_id: tid,
        staff_id: staffId,
        service_id: String(serviceId),
      }));
      if (links.length > 0) {
        await db.from("cal_staff_services").insert(links);
      }
    }
    return NextResponse.json({ success: true, staff: data });
  }

  if (entity === "service") {
    const name = String(body.name || "").trim();
    const durationMinutes = Number(body.durationMinutes || 30);
    if (!name || durationMinutes <= 0) {
      return NextResponse.json({ success: false, message: "اسم الخدمة ومدتها مطلوبان" }, { status: 400 });
    }
    const row = {
      tenant_id: tid,
      name,
      description: body.description ? String(body.description) : null,
      category: String(body.category || "salon"),
      duration_minutes: durationMinutes,
      buffer_minutes: Math.max(0, Number(body.bufferMinutes || 0)),
      price: Math.max(0, Number(body.price || 0)),
      deposit_amount: Math.max(0, Number(body.depositAmount || 0)),
      cancellation_policy:
        body.cancellationPolicy === "non_refundable" || body.cancellationPolicy === "partial"
          ? body.cancellationPolicy
          : "refundable",
      partial_refund_percent: Math.min(100, Math.max(0, Number(body.partialRefundPercent ?? 50))),
      currency: String(body.currency || "SAR"),
      staff_required: body.staffRequired !== false,
      resource_type_required: body.resourceTypeRequired ? String(body.resourceTypeRequired) : null,
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_services").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_services").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, service: data });
  }

  if (entity === "resource") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الغرفة/المورد مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      name,
      resource_type: String(body.resourceType || "chair"),
      booking_unit: body.bookingUnit === "nightly" ? "nightly" : "slot",
      capacity: Math.max(1, Number(body.capacity || 1)),
      working_hours: body.workingHours || null,
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_resources").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_resources").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, resource: data });
  }

  if (entity === "special_hours") {
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || dateFrom).trim();
    if (!dateFrom) {
      return NextResponse.json({ success: false, message: "تاريخ البداية مطلوب" }, { status: 400 });
    }
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      staff_id: body.staffId ? String(body.staffId) : null,
      resource_id: body.resourceId ? String(body.resourceId) : null,
      date_from: dateFrom,
      date_to: dateTo,
      is_closed: Boolean(body.isClosed),
      shifts: Array.isArray(body.shifts) ? body.shifts : [],
      label: body.label ? String(body.label) : null,
      kind: String(body.kind || "special"),
    };
    const { data, error } = await db.from("cal_special_hours").insert(row).select("*").single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, specialHours: data });
  }

  return NextResponse.json({ success: false, message: "نوع الكيان غير مدعوم" }, { status: 400 });
}
