import { handleMoyasarWebhookRequest } from "@/lib/mken/moyasar-webhook-handler";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleMoyasarWebhookRequest(request);
}
