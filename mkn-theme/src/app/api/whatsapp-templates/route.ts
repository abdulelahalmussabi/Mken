import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import {
  deleteMerchantTemplate,
  listMerchantTemplates,
  syncMerchantTemplatesFromMeta,
  upsertMerchantTemplate,
} from "@/lib/mken/whatsapp-crm";
import { recordWhatsappAdminAudit } from "@/lib/mken/whatsapp-isolation";
import type { WhatsappTemplateRecord } from "@/lib/mken/whatsapp-shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, "read", "whatsapp_templates");
  const res = await listMerchantTemplates(scope.slug);
  if (res.error) {
    return NextResponse.json({ success: false, message: res.error }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    templates: res.templates,
    tableMissing: Boolean(res.tableMissing),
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

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const action = typeof body.action === "string" ? body.action.trim() : "save";
  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, action, "whatsapp_templates");

  if (action === "sync") {
    const res = await syncMerchantTemplatesFromMeta(scope.slug);
    if (res.error) {
      return NextResponse.json({ success: false, message: res.error }, { status: 400 });
    }
    const listed = await listMerchantTemplates(scope.slug);
    return NextResponse.json({
      success: true,
      synced: res.synced,
      templates: listed.templates,
      message: `تمت مزامنة ${res.synced} قالب من حساب ميتا الخاص بالمنشأة.`,
    });
  }

  const saved = await upsertMerchantTemplate(scope.slug, {
    name: String(body.name || ""),
    language: typeof body.language === "string" ? body.language : "ar",
    category: (typeof body.category === "string"
      ? body.category
      : "UTILITY") as WhatsappTemplateRecord["category"],
    status: (typeof body.status === "string" ? body.status : "PENDING") as WhatsappTemplateRecord["status"],
    bodyText: typeof body.bodyText === "string" ? body.bodyText : "",
  });
  if (saved.error || !saved.template) {
    return NextResponse.json({ success: false, message: saved.error }, { status: 400 });
  }
  return NextResponse.json({ success: true, template: saved.template });
}

export async function DELETE(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const id = (new URL(request.url).searchParams.get("id") || "").trim();
  if (!id) {
    return NextResponse.json({ success: false, message: "معرّف القالب مطلوب" }, { status: 400 });
  }

  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, "delete", `whatsapp_template:${id}`);
  const res = await deleteMerchantTemplate(scope.slug, id);
  if (!res.deleted) {
    return NextResponse.json({ success: false, message: res.error }, { status: 404 });
  }
  return NextResponse.json({ success: true, id });
}
