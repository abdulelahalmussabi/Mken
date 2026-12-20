import { NextResponse } from "next/server";
import { redactSecrets } from "@/lib/mken/tenant-secrets";
import { handleWhatsappInbound, whatsappVerifyResponse } from "@/lib/mken/whatsapp-inbound";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return whatsappVerifyResponse(request);
}

export async function POST(request: Request) {
  try {
    return await handleWhatsappInbound(request);
  } catch (error) {
    console.error("whatsapp-webhook:", redactSecrets(error));
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
