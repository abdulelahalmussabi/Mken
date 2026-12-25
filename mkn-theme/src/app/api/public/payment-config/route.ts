import { NextResponse } from "next/server";
import { canonicalTenantSlug, fetchTenantRow } from "@/lib/mken/tenant";
import {
  readStoredTenantMoyasar,
  resolveTenantCheckoutPublishableKey,
} from "@/lib/mken/moyasar-tenant";
import { getPublicNightlyUnitGate } from "@/lib/calendar/hospitality-service";
import { evaluatePaymentConfigForNightlyContext } from "@/lib/calendar/hospitality-engine";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || "default").trim();
  const slug = canonicalTenantSlug(rawSlug || "default");
  const resourceKey = (url.searchParams.get("resource") || "").trim();

  const tenant = await fetchTenantRow(slug);
  const payGate = await gatedPublicTenantFeature(slug, "payments");
  if (!payGate.ok) {
    return NextResponse.json(
      {
        success: true,
        payment: {
          enabled: false,
          publishableKey: "",
          currency: "SAR",
          source: "none",
          hasTenantMoyasar: false,
          disabledReason: "plan_not_included",
          disabledMessage: payGate.message,
        },
      },
      { status: 200 }
    );
  }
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

  // Only apply the nightly licensing gate when resource is given AND resolves to a nightly unit.
  // Store orders (e.g. order.js calling without resource) keep baseEnabled/basePublishableKey.
  const unitGate = resourceKey ? await getPublicNightlyUnitGate(slug, resourceKey) : null;

  const evaluated = evaluatePaymentConfigForNightlyContext({
    baseEnabled,
    basePublishableKey: publishableKey,
    resourceKey,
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
