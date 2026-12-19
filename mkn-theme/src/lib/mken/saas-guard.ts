import { resolveTenantScope } from "@/lib/auth/scope";
import type { AdminSession } from "@/lib/auth/session";
import { evaluateSubscriptionState, type SubscriptionNotice } from "@/lib/mken/subscription-state";
import { fetchTenantRow, getServiceRoleDb, TENANT_TABLE } from "@/lib/mken/tenant";
import {
  saasFeaturesFromConfig,
  SAAS_FEATURE_MESSAGES,
  SAAS_FEATURES_LOCKED,
  SAAS_FEATURES_UNLIMITED,
  type SaasFeatures,
} from "@/lib/mken/saas";

async function featuresForSlug(slug: string): Promise<SaasFeatures> {
  const row = await fetchTenantRow(slug);
  let status = row?.subscription_status ?? null;
  let end = row?.subscription_end ?? null;
  let tier: string | null = null;
  const db = getServiceRoleDb();
  if (db) {
    const extra = await db
      .from(TENANT_TABLE)
      .select("subscription_status, subscription_end, subscription_tier")
      .eq("tenant_slug", slug)
      .maybeSingle();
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
  }
  return saasFeaturesFromConfig(row?.config_data, {
    slug,
    subscriptionTier: tier,
    subscriptionStatus: status,
    subscriptionEnd: end,
  });
}

export type SaasGateFeature = "whatsapp" | "commerce" | "invoices";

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

  // Past invoices stay readable after expiry. Issuing and edits do not.
  if (feature === "invoices" && opts.read) return scope;

  const features = await tenantSaasFeatures(scope.slug, scope.session);
  const allowed =
    feature === "whatsapp"
      ? features.hasWhatsApp
      : feature === "commerce"
        ? features.hasCommerce
        : features.hasInvoices;

  if (allowed) return scope;
  return { status: 403, message: SAAS_FEATURE_MESSAGES[feature] };
}
