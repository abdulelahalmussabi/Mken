import { resolveTenantScope } from "@/lib/auth/scope";
import type { AdminSession } from "@/lib/auth/session";
import { evaluateSubscriptionState, type SubscriptionNotice } from "@/lib/mken/subscription-state";
import { fetchTenantRow, getServiceRoleDb, TENANT_TABLE } from "@/lib/mken/tenant";
import {
  INVOICE_RENEW_MESSAGE,
  saasFeaturesFromConfig,
  SAAS_FEATURE_MESSAGES,
  SAAS_FEATURES_LOCKED,
  SAAS_FEATURES_UNLIMITED,
  type SaasFeatures,
} from "@/lib/mken/saas";

async function featuresForSlug(slug: string): Promise<SaasFeatures> {
  const db = getServiceRoleDb();
  const [row, extra] = await Promise.all([
    fetchTenantRow(slug),
    db
      ? db
          .from(TENANT_TABLE)
          .select("subscription_status, subscription_end, subscription_tier")
          .eq("tenant_slug", slug)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  let status = row?.subscription_status ?? null;
  let end = row?.subscription_end ?? null;
  let tier: string | null = null;
  if (!extra.error && extra.data) {
    const data = extra.data as {
      subscription_status?: string | null;
      subscription_end?: string | null;
      subscription_tier?: string | null;
    };
    status = data.subscription_status ?? status;
    end = data.subscription_end ?? end;
    tier = data.subscription_tier ?? null;
  }
  return saasFeaturesFromConfig(row?.config_data, {
    slug,
    subscriptionTier: tier,
    subscriptionStatus: status,
    subscriptionEnd: end,
  });
}

export type SaasGateFeature =
  | "whatsapp"
  | "commerce"
  | "orders"
  | "invoices"
  | "booking"
  | "queue"
  | "salesPos"
  | "inventory"
  | "payments"
  | "crm"
  | "surveys"
  | "offers"
  | "staff"
  | "kds"
  | "reports"
  | "integrations"
  | "googleMaps"
  | "aiAssistant";

export function isFeatureAllowed(features: SaasFeatures, feature: SaasGateFeature): boolean {
  switch (feature) {
    case "whatsapp":
      return features.hasWhatsApp;
    case "commerce":
      return features.hasCommerce;
    case "orders":
      return features.hasOrders;
    case "invoices":
      return features.hasInvoices;
    case "booking":
      return features.hasBooking;
    case "queue":
      return features.hasQueue;
    case "salesPos":
      return features.hasSalesPos;
    case "inventory":
      return features.hasInventory;
    case "payments":
      return features.hasPayments;
    case "crm":
      return features.hasCrm;
    case "surveys":
      return features.hasSurveys;
    case "offers":
      return features.hasOffers;
    case "staff":
      return features.hasStaffPortal;
    case "kds":
      return features.hasKds;
    case "reports":
      return features.hasReports;
    case "integrations":
      return features.hasIntegrations;
    case "googleMaps":
      return features.hasGoogleMapsTools;
    case "aiAssistant":
      return features.hasAiAssistant;
    default:
      return false;
  }
}

export async function featuresForSession(session: AdminSession): Promise<SaasFeatures> {
  if (session.role === "super") return SAAS_FEATURES_UNLIMITED;
  if (!session.clientSlug) return SAAS_FEATURES_LOCKED;
  return featuresForSlug(session.clientSlug);
}

export async function subscriptionNoticeForSession(
  session: AdminSession | null
): Promise<SubscriptionNotice | null> {
  if (!session || session.role !== "client" || !session.clientSlug) return null;
  const row = await fetchTenantRow(session.clientSlug);
  if (!row) return null;
  return evaluateSubscriptionState(row.subscription_status, row.subscription_end);
}

export async function tenantSaasFeatures(
  slug: string,
  session?: AdminSession | null
): Promise<SaasFeatures> {
  if (session?.role === "super") return SAAS_FEATURES_UNLIMITED;
  return featuresForSlug(slug);
}

export async function gatedTenantScope(
  request: Request,
  feature: SaasGateFeature,
  opts: { read?: boolean } = {}
) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) return scope;

  const features = await tenantSaasFeatures(scope.slug, scope.session);

  // Past invoices stay readable after expiry ONLY for plans that include invoicing
  // (Pro/Ultra/Ultimate or grandfathered Saver). Page-only Saver is always denied.
  if (feature === "invoices" && opts.read && !features.pageOnly) return scope;

  if (isFeatureAllowed(features, feature)) return scope;

  const message =
    feature === "invoices" && !features.pageOnly
      ? INVOICE_RENEW_MESSAGE
      : SAAS_FEATURE_MESSAGES[feature];
  return {
    slug: undefined,
    session: undefined,
    status: 403,
    message,
    upgradeRequired: true as const,
  };
}

/**
 * Gate a public endpoint (e.g. public booking/calendar/availability/queue/payment-config)
 * by the page owner's plan, NOT globally. Pro/Ultra/Ultimate tenants continue working
 * while page-only Saver tenants fail closed with 403 and a clear upgrade/unavailable message.
 */
export async function gatedPublicTenantFeature(
  slug: string,
  feature: SaasGateFeature
): Promise<
  | { ok: true; features: SaasFeatures }
  | { ok: false; status: 403; message: string; upgradeRequired: true }
> {
  const cleanSlug = (slug || "").trim().toLowerCase();
  if (!cleanSlug) {
    return {
      ok: false,
      status: 403,
      message: SAAS_FEATURE_MESSAGES[feature],
      upgradeRequired: true,
    };
  }
  const features = await featuresForSlug(cleanSlug);
  if (isFeatureAllowed(features, feature)) {
    return { ok: true, features };
  }
  return {
    ok: false,
    status: 403,
    message: SAAS_FEATURE_MESSAGES[feature],
    upgradeRequired: true,
  };
}
