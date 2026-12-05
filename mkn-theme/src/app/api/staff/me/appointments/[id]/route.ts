import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { readStaffSession } from "@/lib/auth/session";
import { updateStaffAppointmentStatus } from "@/lib/mken/appointments";

const require = createRequire(import.meta.url);
const { evaluateStaffAppointmentUpdate } = require("../../../../../../server/platform/_lib/staff-portal-auth.js") as {
  evaluateStaffAppointmentUpdate(
    session: unknown,
    input: { appointmentId?: string; status?: string }
  ): {
    status: number;
    body?: { success: boolean; message?: string };
    scope?: { staffId: string; tenantSlug: string; appointmentId: string; status: string };
  };
};

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await readStaffSession();
  const { id } = await params;
  let body: { status?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const gate = evaluateStaffAppointmentUpdate(session, {
    appointmentId: id,
    status: typeof body.status === "string" ? body.status : "",
  });
  if (gate.status !== 200 || !gate.scope) {
    return NextResponse.json(gate.body, { status: gate.status });
  }

  const { appointment, error, notFound } = await updateStaffAppointmentStatus(
    gate.scope.tenantSlug,
    gate.scope.staffId,
    gate.scope.appointmentId,
    gate.scope.status
  );
  if (notFound) {
    return NextResponse.json({ success: false, message: error }, { status: 404 });
  }
  if (error || !appointment) {
    return NextResponse.json(
      { success: false, message: error || "تعذّر تحديث الموعد" },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true, appointment });
}
