import { NextResponse } from "next/server";
import { applySessionCookie } from "@/lib/auth/session";
import { startTrialForCurrentUser } from "@/lib/mken/start-trial";

export async function POST(request: Request) {
  const result = await startTrialForCurrentUser(request);
  if (!result.ok) {
    return NextResponse.json(
      { success: false, message: result.message || "تعذّر إنشاء المتجر" },
      { status: result.status }
    );
  }
  const response = NextResponse.json({
    success: true,
    slug: result.slug,
    created: result.created,
    adminSession: result.adminSession,
    redirect: result.redirect,
    message: result.message,
  });
  if (result.token) await applySessionCookie(response, result.token);
  return response;
}
