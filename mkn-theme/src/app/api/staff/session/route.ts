import { NextResponse } from "next/server";
import {
  applySessionCookie,
  clearSessionCookie,
  clearStaffCookie,
  createSessionToken,
  readAdminSession,
  readStaffSession,
} from "@/lib/auth/session";
import { staffHasSalesAccess, staffHomePath } from "@/lib/mken/admin-landing";

export async function GET() {
  const session = await readStaffSession();
  const admin = await readAdminSession();
  const response = NextResponse.json({
    success: true,
    session,
    redirect: session ? staffHomePath(session.activities) : null,
  });
  if (session && staffHasSalesAccess(session.activities) && (!admin || admin.access === "sales")) {
    const adminToken = await createSessionToken({
      email: session.phone || `staff:${session.id}`,
      role: "client",
      clientSlug: session.tenantSlug,
      access: "sales",
    });
    if (adminToken) await applySessionCookie(response, adminToken);
  }
  return response;
}

export async function DELETE() {
  const admin = await readAdminSession();
  const response = NextResponse.json({ success: true });
  clearStaffCookie(response);
  if (admin?.access === "sales") await clearSessionCookie(response);
  return response;
}
