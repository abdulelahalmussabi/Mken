import { NextResponse } from "next/server";
import { clearSessionCookie, readAdminSession } from "@/lib/auth/session";
import { featuresForSession, subscriptionNoticeForSession } from "@/lib/mken/saas-guard";

export async function GET() {
  const session = await readAdminSession();
  const features = session ? await featuresForSession(session) : null;
  const subscriptionNotice = await subscriptionNoticeForSession(session);
  return NextResponse.json({ success: true, session, features, subscriptionNotice });
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  await clearSessionCookie(response);
  return response;
}
