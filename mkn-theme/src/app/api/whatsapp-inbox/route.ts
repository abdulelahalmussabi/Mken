import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import {
  fetchMerchantInboxThreads,
  fetchMerchantThreadMessages,
  setMerchantContactDnc,
  updateMerchantContactMetadata,
} from "@/lib/mken/whatsapp-crm";
import { recordWhatsappAdminAudit } from "@/lib/mken/whatsapp-isolation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const url = new URL(request.url);
  const phone = (url.searchParams.get("phone") || "").trim();
  await recordWhatsappAdminAudit(
    getServiceRoleDb(),
    scope.session,
    scope.slug,
    phone ? "read_thread" : "read_inbox",
    "whatsapp_inbox"
  );

  if (phone) {
    const res = await fetchMerchantThreadMessages(scope.slug, phone);
    if (res.error) {
      return NextResponse.json({ success: false, message: res.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      phone,
      messages: res.messages,
      withinServiceWindow: res.withinServiceWindow,
      windowExpiresAt: res.windowExpiresAt,
    });
  }

  const res = await fetchMerchantInboxThreads(scope.slug);
  if (res.error) {
    return NextResponse.json({ success: false, message: res.error }, { status: 500 });
  }
  return NextResponse.json({ success: true, tenant: scope.slug, threads: res.threads });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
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
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action.trim() : "reply";
  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, action, "whatsapp_inbox");

  if (action === "update_contact") {
    const res = await updateMerchantContactMetadata(scope.slug, {
      phone: String(body.phone || ""),
      displayName: typeof body.displayName === "string" ? body.displayName : undefined,
      email: typeof body.email === "string" ? body.email : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      markRead: body.markRead === true,
    });
    if (!res.ok) {
      return NextResponse.json({ success: false, message: res.error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  }

  if (action === "set_dnc") {
    const res = await setMerchantContactDnc(scope.slug, String(body.phone || ""), body.optedOut === true);
    if (!res.ok) {
      return NextResponse.json({ success: false, message: res.error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  }

  // Default: reply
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
