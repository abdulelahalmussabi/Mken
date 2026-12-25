import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";

/**
 * Phase 2 merchant operations: shifts, staff commissions, day-end cash reconciliation, waitlist.
 * Strictly tenant-scoped via resolveTenantScope + service_role.
 */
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
  const [shiftsRes, commRes, cashRes, waitRes] = await Promise.all([
    db.from("cal_shifts").select("*").eq("tenant_id", tid).order("shift_date", { ascending: false }).limit(100),
    db.from("cal_commissions").select("*").eq("tenant_id", tid).order("created_at", { ascending: false }).limit(100),
    db.from("cal_cash_reconciliations").select("*").eq("tenant_id", tid).order("reconciliation_date", { ascending: false }).limit(30),
    db.from("cal_waitlist").select("*").eq("tenant_id", tid).in("status", ["waiting", "notified"]).order("desired_date", { ascending: true }).limit(100),
  ]);

  return NextResponse.json({
    success: true,
    tenant: tid,
    shifts: shiftsRes.data || [],
    commissions: commRes.data || [],
    reconciliations: cashRes.data || [],
    waitlist: waitRes.data || [],
  });
}

export async function POST(request: Request) {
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

  const tid = scope.slug;
  const kind = String(body.kind || "");

  if (kind === "shift") {
    const { data, error } = await db
      .from("cal_shifts")
      .insert({
        tenant_id: tid,
        branch_id: body.branchId ? String(body.branchId) : null,
        staff_id: String(body.staffId || ""),
        shift_date: String(body.shiftDate || ""),
        start_time: String(body.startTime || "09:00"),
        end_time: String(body.endTime || "17:00"),
        status: String(body.status || "scheduled"),
        notes: body.notes ? String(body.notes) : null,
      })
      .select("*")
      .single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    return NextResponse.json({ success: true, shift: data }, { status: 201 });
  }

  if (kind === "cash_reconciliation") {
    const { data, error } = await db
      .from("cal_cash_reconciliations")
      .upsert(
        {
          tenant_id: tid,
          branch_id: body.branchId ? String(body.branchId) : null,
          reconciliation_date: String(body.reconciliationDate || new Date().toISOString().slice(0, 10)),
          expected_cash: Number(body.expectedCash || 0),
          counted_cash: Number(body.countedCash || 0),
          expected_card: Number(body.expectedCard || 0),
          expected_transfer: Number(body.expectedTransfer || 0),
          notes: body.notes ? String(body.notes) : null,
          closed_by: scope.session?.email || "merchant",
        },
        { onConflict: "tenant_id,branch_id,reconciliation_date" }
      )
      .select("*")
      .single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    return NextResponse.json({ success: true, reconciliation: data }, { status: 201 });
  }

  if (kind === "waitlist") {
    const { data, error } = await db
      .from("cal_waitlist")
      .insert({
        tenant_id: tid,
        branch_id: body.branchId ? String(body.branchId) : null,
        service_id: body.serviceId ? String(body.serviceId) : null,
        preferred_staff_id: body.preferredStaffId ? String(body.preferredStaffId) : null,
        customer_id: body.customerId ? String(body.customerId) : null,
        desired_date: String(body.desiredDate || ""),
        preferred_window: body.preferredWindow ? String(body.preferredWindow) : null,
        status: "waiting",
      })
      .select("*")
      .single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    return NextResponse.json({ success: true, waitlistEntry: data }, { status: 201 });
  }

  return NextResponse.json({ success: false, message: "نوع العملية غير مدعوم" }, { status: 400 });
}
