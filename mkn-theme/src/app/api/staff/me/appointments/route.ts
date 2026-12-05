import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { readStaffSession } from "@/lib/auth/session";
import { fetchAppointmentsForStaff } from "@/lib/mken/appointments";

const require = createRequire(import.meta.url);
const { evaluateStaffAppointmentsRead } = require("../../../../../server/platform/_lib/staff-portal-auth.js") as {
  evaluateStaffAppointmentsRead(session: unknown): {
    status: number;
    body?: { success: boolean; message?: string };
    scope?: { staffId: string; tenantSlug: string; activities: string[] };
  };
};

export async function GET() {
  const session = await readStaffSession();
  const gate = evaluateStaffAppointmentsRead(session);
  if (gate.status !== 200 || !gate.scope || !session) {
    return NextResponse.json(gate.body, { status: gate.status });
  }

  const result = await Promise.race([
    fetchAppointmentsForStaff(gate.scope.tenantSlug, gate.scope.staffId, session.activities),
    new Promise<{ appointments?: undefined; error: string }>((resolve) =>
      setTimeout(() => resolve({ error: "انتهت مهلة تحميل المواعيد" }), 8000)
    ),
  ]);
  const { appointments, error } = result;
  if (error) {
    return NextResponse.json({
      success: true,
      staff: session,
      appointments: [],
      message: error,
    });
  }

  return NextResponse.json({
    success: true,
    staff: session,
    appointments: appointments || [],
  });
}
