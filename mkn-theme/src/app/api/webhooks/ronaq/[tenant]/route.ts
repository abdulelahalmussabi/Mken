import { NextResponse } from "next/server";
import { processRonaqWebhook } from "@/lib/mken/ronaq-delivery-service";

export const dynamic = "force-dynamic";

/**
 * Signed inbound webhook receiver for Ronaq Al-Khayal delivery status updates.
 * Reads raw request body text before JSON parsing so HMAC-SHA256 verification
 * operates on exact wire bytes.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const { tenant } = await params;
  const rawBody = await request.text();

  const result = await processRonaqWebhook({
    urlTenantSlug: tenant,
    rawBody,
    signatureHeader: request.headers.get("x-ronaq-signature"),
    timestampHeader: request.headers.get("x-ronaq-timestamp"),
    eventIdHeader: request.headers.get("x-ronaq-event-id"),
  });

  return NextResponse.json(result.body, { status: result.status });
}
