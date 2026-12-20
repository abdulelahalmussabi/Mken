import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import {
  fetchWhatsappLogs,
  sendCampaignWhatsapp,
  sendOutboundWhatsapp,
  sendTestWhatsapp,
  summarize,
} from "@/lib/mken/whatsapp";
import { recordWhatsappAdminAudit } from "@/lib/mken/whatsapp-isolation";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, "read", "whatsapp_logs");

  const limit = Number(new URL(request.url).searchParams.get("limit")) || 300;
  const { logs, error } = await fetchWhatsappLogs(scope.slug, limit);
  if (error || !logs) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    stats: summarize(logs),
    logs,
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = await request.json();
    const action = typeof body.action === "string" ? body.action : "test";
    await recordWhatsappAdminAudit(
      getServiceRoleDb(),
      scope.session,
      scope.slug,
      action,
      "whatsapp_logs"
    );

    if (action === "campaign") {
      const result = await sendCampaignWhatsapp(
        scope.slug,
        String(body.target || "all"),
        String(body.body || "")
      );
      if (result.error) {
        return NextResponse.json({ success: false, message: result.error }, { status: 400 });
      }
      return NextResponse.json({ success: true, ...result });
    }

    if (action === "crm-reply") {
      const templateName = typeof body.templateName === "string" ? body.templateName.trim() : "";
      const result = await sendOutboundWhatsapp(
        scope.slug,
        String(body.phone || ""),
        String(body.body || ""),
        "crm_reply",
        {
          customerEmail: typeof body.customerEmail === "string" ? body.customerEmail : undefined,
          template: templateName
            ? {
                name: templateName,
                languageCode: typeof body.languageCode === "string" ? body.languageCode : undefined,
              }
            : undefined,
        }
      );
      if (result.error) {
        return NextResponse.json(
          {
            success: false,
            queued: Boolean(result.queued),
            emailFallbackSent: Boolean(result.emailFallbackSent),
            message: result.error,
          },
          { status: result.queued ? 202 : 400 }
        );
      }
      return NextResponse.json({ success: true, metaMessageId: result.metaMessageId });
    }

    const { error } = await sendTestWhatsapp(scope.slug, body.phone || "", body.body || "");
    if (error) {
      return NextResponse.json({ success: false, message: error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, message: "تعذّر الإرسال" }, { status: 500 });
  }
}
