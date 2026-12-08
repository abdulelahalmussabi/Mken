import { NextResponse } from "next/server";
import { canonicalTenantSlug, fetchTenantRow } from "@/lib/mken/tenant";
import {
  readStoredTenantMoyasar,
  resolveTenantCheckoutPublishableKey,
} from "@/lib/mken/moyasar-tenant";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || "default").trim();
  const slug = canonicalTenantSlug(rawSlug || "default");

  const tenant = await fetchTenantRow(slug);
  const payment =
    (tenant?.config_data as { payment?: Record<string, unknown> } | null)?.payment || {};
  const stored = readStoredTenantMoyasar(tenant?.config_data);
  const hasTenantMoyasar = Boolean(
    stored.publishableKeyEnc || stored.secretKeyEnc || stored.webhookSecretEnc
  );
  const { publishableKey, source } = resolveTenantCheckoutPublishableKey(tenant?.config_data);
  const currency =
    typeof payment.currency === "string" && payment.currency ? payment.currency : "SAR";
  const enabled = payment.enabled !== false && Boolean(publishableKey);

  return NextResponse.json({
    success: true,
    payment: { enabled, publishableKey, currency, source, hasTenantMoyasar },
  });
}
