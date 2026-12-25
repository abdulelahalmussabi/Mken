import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  bookAppointment,
  createRecurringSeries,
  listCalendarAppointments,
} from "@/lib/calendar/service";
import type { RecurringFrequency } from "@/lib/calendar/types";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const url = new URL(request.url);
  const now = new Date();
  const defaultFrom = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const defaultTo = new Date(now.getTime() + 31 * 24 * 60 * 60_000).toISOString();

  const fromIso = url.searchParams.get("from") || defaultFrom;
  const toIso = url.searchParams.get("to") || defaultTo;
  const staffId = url.searchParams.get("staffId") || undefined;
  const resourceId = url.searchParams.get("resourceId") || undefined;

  const { appointments, error } = await listCalendarAppointments(scope.slug, {
    fromIso,
    toIso,
    staffId,
    resourceId,
  });

  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }
  return NextResponse.json({ success: true, tenant: scope.slug, appointments });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const idempotencyKey =
    request.headers.get("idempotency-key") ||
    request.headers.get("x-idempotency-key") ||
    (typeof body.idempotencyKey === "string" ? body.idempotencyKey : null);

  const baseInput = {
    date: String(body.date || ""),
    serviceId: String(body.serviceId || ""),
    startAt: String(body.startAt || ""),
    branchId: body.branchId ? String(body.branchId) : null,
    staffId: body.staffId ? String(body.staffId) : null,
    resourceId: body.resourceId ? String(body.resourceId) : null,
    customerName: String(body.customerName || ""),
    customerEmail: String(body.customerEmail || body.email || ""),
    customerPhone: body.customerPhone ? String(body.customerPhone) : null,
    notes: body.notes ? String(body.notes) : null,
    source: "merchant" as const,
    idempotencyKey,
    whatsappOptIn: body.whatsappOptIn !== false,
    marketingOptIn: Boolean(body.marketingOptIn),
  };

  // Phase 2: Recurring series support
  if (body.recurring && typeof body.recurring === "object") {
    const rec = body.recurring as Record<string, unknown>;
    const frequency = String(rec.frequency || "weekly") as RecurringFrequency;
    const occurrences = Number(rec.occurrences || 4);
    const intervalCount = Number(rec.intervalCount || 1);
    const series = await createRecurringSeries(scope.slug, {
      ...baseInput,
      frequency,
      occurrences,
      intervalCount,
    });
    if (series.error) {
      return NextResponse.json({ success: false, message: series.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, ...series }, { status: 201 });
  }

  const res = await bookAppointment(scope.slug, baseInput);
  if (res.error || !res.appointment) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر إنشاء الموعد" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      appointment: res.appointment,
      payment: res.payment,
      manageUrl: res.manageUrl,
      idempotentReplay: Boolean(res.idempotentReplay),
    },
    { status: res.idempotentReplay ? 200 : 201 }
  );
}
