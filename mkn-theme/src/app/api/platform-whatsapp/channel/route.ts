import { NextResponse } from "next/server";
import { OPERATOR_FORBIDDEN_MESSAGE } from "@/lib/auth/operator-scope";
import {
  requirePlatformWhatsappAccess,
  resolvePlatformWhatsappChannel,
} from "@/lib/mken/platform-whatsapp";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { writeStrictWhatsappAudit } from "@/lib/mken/whatsapp-audit";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export async function GET(request: Request) {
  const access = await requirePlatformWhatsappAccess(request, "platform_wa.read");
  if (!access.ok) {
    if (
      access.status === 403 &&
      access.session &&
      (access.session.role === "super" || access.session.role === "operator")
    ) {
      await writeStrictWhatsappAudit(getServiceRoleDb(), {
        session: access.session,
        action: "platform_wa.denied",
        resource: `platform_whatsapp_channel:${access.reason}`,
        outcome: "denied",
      });
    }
    return NextResponse.json(
      { success: false, message: access.message },
      { status: access.status, headers: NO_STORE_HEADERS }
    );
  }

  // PR 1 foundation: management endpoint is strictly super-admin only.
  if (access.session.role !== "super") {
    await writeStrictWhatsappAudit(getServiceRoleDb(), {
      session: access.session,
      action: "platform_wa.denied",
      resource: "platform_whatsapp_channel:super_only",
      outcome: "denied",
    });
    return NextResponse.json(
      { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const audit = await writeStrictWhatsappAudit(db, {
    session: access.session,
    action: "platform_wa.channel_read",
    resource: "platform_whatsapp_channel",
    outcome: "allowed",
  });
  if (!audit.ok) {
    return NextResponse.json(
      { success: false, message: "تعذّر تسجيل سجل التدقيق الإلزامي — تم إيقاف الطلب." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const resolved = await resolvePlatformWhatsappChannel(db);
  if (!resolved.ok) {
    return NextResponse.json(
      { success: false, code: resolved.code, message: resolved.error },
      { status: resolved.status, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { success: true, channel: resolved.channel },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
