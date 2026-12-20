import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { deleteWhatsappLog } from "@/lib/mken/whatsapp";
import { recordWhatsappAdminAudit } from "@/lib/mken/whatsapp-isolation";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const { id } = await params;
  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, "delete", `whatsapp_log:${id}`);
  const { deleted, error, notFound } = await deleteWhatsappLog(scope.slug, id);

  if (!deleted) {
    return NextResponse.json(
      { success: false, message: error || "تعذّر حذف السجل" },
      { status: notFound ? 404 : 500 }
    );
  }

  return NextResponse.json({ success: true, id });
}
