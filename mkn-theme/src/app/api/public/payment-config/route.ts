import { NextResponse } from "next/server";
import { canonicalTenantSlug, fetchTenantRow } from "@/lib/mken/tenant";
import {
  readStoredTenantMoyasar,
  resolveTenantCheckoutPublishableKey,
} from "@/lib/mken/moyasar-tenant";
import { getPublicNightlyUnitGate } from "@/lib/calendar/hospitality-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || "default").trim();
  const slug = canonicalTenantSlug(rawSlug || "default");
  const resourceKey = (url.searchParams.get("resource") || "").trim();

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
  let enabled = payment.enabled !== false && Boolean(publishableKey);
  let effectivePublishableKey: string | null = publishableKey;
  let disabledReason: string | null = null;
  let disabledMessage: string | null = null;

  // Enforce Saudi Ministry of Tourism licensing gate server-side for nightly units
  // (private_hospitality, unset, missing license, or expired license disables online payment).
  if (resourceKey) {
    const unitGate = await getPublicNightlyUnitGate(slug, resourceKey);
    if (unitGate.found && !unitGate.onlinePaymentAllowed) {
      enabled = false;
      effectivePublishableKey = null;
      disabledReason = unitGate.reason || "online_payment_disabled";
      disabledMessage = unitGate.message || null;
    }
  }

  return NextResponse.json({
    success: true,
    payment: {
      enabled,
      publishableKey: effectivePublishableKey,
      currency,
      source,
      hasTenantMoyasar,
      ...(disabledReason ? { disabledReason, disabledMessage } : {}),
    },
  });
}
