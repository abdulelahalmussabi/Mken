import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { fetchMerchantWhatsappUsage, listMerchantOutbox } from "@/lib/mken/whatsapp-crm";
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

  await recordWhatsappAdminAudit(getServiceRoleDb(), scope.session, scope.slug, "read", "whatsapp_usage");

  const days = Number(new URL(request.url).searchParams.get("days")) || 30;
  const [usage, outbox] = await Promise.all([
    fetchMerchantWhatsappUsage(scope.slug, days),
    listMerchantOutbox(scope.slug, 50),
  ]);

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    usage,
    outbox: outbox.items,
  });
}
