import { handleMoyasarWebhookRequest } from "@/lib/mken/moyasar-webhook-handler";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const { tenant } = await params;
  return handleMoyasarWebhookRequest(request, tenant);
}
