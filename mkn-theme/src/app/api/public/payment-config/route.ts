import { NextResponse } from "next/server";
import { canonicalTenantSlug, fetchTenantRow } from "@/lib/mken/tenant";
import {
  readStoredTenantMoyasar,
  resolveTenantCheckoutPublishableKey,
} from "@/lib/mken/moyasar-tenant";
import {
  getPublicNightlyUnitGate,
  tenantHasNightlyUnits,
} from "@/lib/calendar/hospitality-service";
import { evaluatePaymentConfigForNightlyContext } from "@/lib/calendar/hospitality-engine";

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
  const baseEnabled = payment.enabled !== false && Boolean(publishableKey);

  // Enforce Saudi Ministry of Tourism licensing gate server-side for nightly units:
  // - If resource is provided, evaluate that unit's gate.
  // - If tenant has nightly units and resource is missing, do NOT enable online payment for nightly context.
  const [hasNightlyUnits, unitGate] = await Promise.all([
    tenantHasNightlyUnits(slug),
    resourceKey ? getPublicNightlyUnitGate(slug, resourceKey) : Promise.resolve(null),
  ]);

  const evaluated = evaluatePaymentConfigForNightlyContext({
    baseEnabled,
    basePublishableKey: publishableKey,
    resourceKey,
    hasNightlyUnits,
    unitGate,
  });

  return NextResponse.json({
    success: true,
    payment: {
      enabled: evaluated.enabled,
      publishableKey: evaluated.publishableKey,
      currency,
      source,
      hasTenantMoyasar,
      ...(evaluated.disabledReason
        ? {
            disabledReason: evaluated.disabledReason,
            disabledMessage: evaluated.disabledMessage || null,
          }
        : {}),
    },
  });
}
