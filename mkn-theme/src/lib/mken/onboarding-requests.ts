import type { ClientType } from "@/types/database";
import { countApprovedActivities, isExcludedPlatformSlug } from "@/lib/mken/activity-status";
import { PLANS_BY_ID } from "@/lib/mken/plans";
import { saasFeaturesFromConfig, type SaasConfigSlice } from "@/lib/mken/saas";

export const REQUEST_SOURCE_TYPES = ["order", "contact_message", "preview", "trial"] as const;
export type RequestSourceType = (typeof REQUEST_SOURCE_TYPES)[number];

export const ONBOARDING_STATUSES = [
  "new",
  "in_progress",
  "awaiting_client_review",
  "approved",
  "needs_changes",
] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

export type RequestsStatusFilter = "all" | OnboardingStatus | "pending_activities";

export const SATISFACTION_STATUSES = [
  "pending",
  "satisfied",
  "needs_followup",
] as const;
export type SatisfactionStatus = (typeof SATISFACTION_STATUSES)[number];

export interface AccountRequestItem {
  id: string;
  sourceType: RequestSourceType;
  sourceId: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  mapsUrl: string;
  notes: string;
  sourceStatus: string;
  createdAt: string;
  onboardingStatus: OnboardingStatus;
  satisfactionStatus: SatisfactionStatus;
  satisfactionNote: string;
  assignedTo: string;
  clientSlug: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  suggestedSlug: string;
  businessType: ClientType;
  needsActivityApproval?: boolean;
}

export interface RequestsSummary {
  total: number;
  publishedCount?: number;
  bySource: Record<RequestSourceType, number>;
  byOnboardingStatus: Record<OnboardingStatus, number>;
  bySatisfactionStatus: Record<SatisfactionStatus, number>;
}

export const SOURCE_LABELS: Record<RequestSourceType, { ar: string; en: string }> = {
  order: { ar: "طلب حساب", en: "Account Order" },
  contact_message: { ar: "رسالة تواصل", en: "Contact Message" },
  preview: { ar: "معاينة خرائط Google", en: "Maps Preview" },
  trial: { ar: "تجربة مجانية", en: "Free Trial" },
};

export const ONBOARDING_STATUS_LABELS: Record<OnboardingStatus, { ar: string; en: string }> = {
  new: { ar: "جديد", en: "New" },
  in_progress: { ar: "قيد التجهيز", en: "In Progress" },
  awaiting_client_review: { ar: "بانتظار مراجعة العميل", en: "Awaiting Client Review" },
  approved: { ar: "معتمد", en: "Approved" },
  needs_changes: { ar: "يتطلب تعديلات", en: "Needs Changes" },
};

export const SATISFACTION_STATUS_LABELS: Record<SatisfactionStatus, { ar: string; en: string }> = {
  pending: { ar: "قيد الانتظار", en: "Pending" },
  satisfied: { ar: "راضٍ", en: "Satisfied" },
  needs_followup: { ar: "يتطلب متابعة", en: "Needs Follow-up" },
};

export function isRequestSourceType(value: unknown): value is RequestSourceType {
  return typeof value === "string" && (REQUEST_SOURCE_TYPES as readonly string[]).includes(value);
}

export function isOnboardingStatus(value: unknown): value is OnboardingStatus {
  return typeof value === "string" && (ONBOARDING_STATUSES as readonly string[]).includes(value);
}

export function normalizeRequestsStatusFilter(
  raw: string | null | undefined
): RequestsStatusFilter {
  const clean = (raw || "").trim().toLowerCase();
  if (!clean || clean === "all") return "all";
  if (clean === "published" || clean === "approved") return "approved";
  if (clean === "pending_activities") return "pending_activities";
  if (isOnboardingStatus(clean)) return clean;
  return "all";
}

export function readRequestsStatusFromSearchParams(
  params: URLSearchParams | { get(name: string): string | null } | string | null | undefined
): RequestsStatusFilter {
  if (!params) return "all";
  const resolved =
    typeof params === "string"
      ? new URLSearchParams(params.startsWith("?") ? params.slice(1) : params)
      : params;
  const raw =
    resolved.get("status") ||
    resolved.get("onboardingStatus") ||
    resolved.get("filter") ||
    "";
  return normalizeRequestsStatusFilter(raw);
}

export function isSatisfactionStatus(value: unknown): value is SatisfactionStatus {
  return typeof value === "string" && (SATISFACTION_STATUSES as readonly string[]).includes(value);
}

/**
 * Produces a URL-safe tenant slug suggestion from a business name or fallback id.
 */
export function suggestSlugFromName(name: string, fallbackId: string): string {
  const ascii = (name || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  if (ascii.length >= 3) {
    return ascii;
  }

  const suffix = (fallbackId || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8);
  return `biz-${suffix || Math.random().toString(36).slice(2, 8)}`;
}

export interface PublishedTenantSourceRow {
  tenant_slug?: string | null;
  business_name?: string | null;
  email?: string | null;
  phone?: string | null;
  subscription_status?: string | null;
  subscription_tier?: string | null;
  claim_status?: string | null;
  config_data?: Record<string, unknown> | null;
  created_at?: string | null;
}

export interface PublishedTenantItem {
  slug: string;
  name: string;
  planId: string;
  planNameAr: string;
  planNameEn: string;
  subscriptionStatus: string;
  approvedActivitiesCount: number;
  hasApprovedActivities: boolean;
  hasPendingActivities: boolean;
  phone: string;
  email: string;
  createdAt: string;
}

export function isPublishedTenantRow(row: PublishedTenantSourceRow | null | undefined): boolean {
  if (!row || typeof row !== "object") return false;
  const slug = String(row.tenant_slug || "").trim().toLowerCase();
  if (!slug || slug.startsWith("_") || isExcludedPlatformSlug(slug)) return false;

  const cfg =
    row.config_data && typeof row.config_data === "object" && !Array.isArray(row.config_data)
      ? row.config_data
      : {};
  const preview =
    cfg.preview && typeof cfg.preview === "object" && !Array.isArray(cfg.preview)
      ? (cfg.preview as { claimStatus?: unknown })
      : undefined;
  const claimStatus = String(row.claim_status || preview?.claimStatus || "")
    .trim()
    .toLowerCase();

  if (claimStatus === "unclaimed" || claimStatus === "pending") {
    return false;
  }
  return true;
}

function resolvePublishedTenantPlan(
  cfg: Record<string, unknown>,
  row: PublishedTenantSourceRow,
  slug: string
): { planId: string; planNameAr: string; planNameEn: string } {
  const rawSub =
    cfg.subscription && typeof cfg.subscription === "object" && !Array.isArray(cfg.subscription)
      ? (cfg.subscription as Record<string, unknown>)
      : undefined;
  const rowTier = typeof row.subscription_tier === "string" ? row.subscription_tier.trim() : "";
  const packageType =
    typeof rawSub?.packageType === "string" ? rawSub.packageType.trim().toLowerCase() : "";
  const hasExplicitPlan = Boolean(
    rawSub?.planId || rawSub?.plan || rawSub?.tier || packageType || rowTier
  );
  if (!hasExplicitPlan) {
    return { planId: "", planNameAr: "", planNameEn: "" };
  }

  if (packageType === "web_page_only" || rowTier.toLowerCase() === "web_page_only") {
    return {
      planId: "saver",
      planNameAr: PLANS_BY_ID.saver.nameAr,
      planNameEn: PLANS_BY_ID.saver.englishLabel,
    };
  }

  const features = saasFeaturesFromConfig(cfg as SaasConfigSlice, {
    slug,
    subscriptionStatus: row.subscription_status,
    subscriptionTier: rowTier || null,
  });

  if (features.tier === "custom") {
    return {
      planId: "custom",
      planNameAr: "باقة مخصصة",
      planNameEn: "Custom",
    };
  }

  const def = PLANS_BY_ID[features.planId];
  return {
    planId: features.planId,
    planNameAr: def?.nameAr || features.name,
    planNameEn: def?.englishLabel || features.planId,
  };
}

/**
 * Extracts claimed, published tenants from `mken_saas_clients` rows,
 * excluding platform slugs (`admin`, `mken`, `default`, `_mken_platform`)
 * and unclaimed/pending previews.
 */
export function buildPublishedTenants(
  rows: readonly PublishedTenantSourceRow[] | null | undefined,
  searchQuery = ""
): PublishedTenantItem[] {
  if (!Array.isArray(rows)) return [];
  const q = searchQuery.trim().toLowerCase();
  const seen = new Set<string>();
  const out: PublishedTenantItem[] = [];

  for (const row of rows) {
    if (!isPublishedTenantRow(row)) continue;
    const rawSlug = String(row.tenant_slug || "").trim();
    const key = rawSlug.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const cfg =
      row.config_data && typeof row.config_data === "object" && !Array.isArray(row.config_data)
        ? row.config_data
        : {};
    const brand =
      cfg.brand && typeof cfg.brand === "object" && !Array.isArray(cfg.brand)
        ? (cfg.brand as { name?: unknown })
        : undefined;
    const brandName = typeof brand?.name === "string" ? brand.name.trim() : "";
    const rowName = typeof row.business_name === "string" ? row.business_name.trim() : "";
    const name = brandName || rowName || rawSlug;

    const enabledActivities = Array.isArray(cfg.enabledActivities)
      ? cfg.enabledActivities.filter(
          (id: unknown): id is string => typeof id === "string" && id.trim().length > 0
        )
      : [];
    const pendingActivities = Array.isArray(cfg.pendingActivities)
      ? cfg.pendingActivities.filter(
          (id: unknown): id is string => typeof id === "string" && id.trim().length > 0
        )
      : [];
    const approvedActivitiesCount = countApprovedActivities(enabledActivities);

    const plan = resolvePublishedTenantPlan(cfg, row, key);
    const phone =
      (typeof row.phone === "string" && row.phone.trim()) ||
      (typeof cfg.phone === "string" && cfg.phone.trim()) ||
      "";
    const email =
      (typeof row.email === "string" && row.email.trim()) ||
      (typeof cfg.adminEmail === "string" && cfg.adminEmail.trim()) ||
      "";
    const subscriptionStatus =
      typeof row.subscription_status === "string" ? row.subscription_status.trim() : "";
    const createdAt = typeof row.created_at === "string" ? row.created_at : "";

    const item: PublishedTenantItem = {
      slug: rawSlug,
      name,
      planId: plan.planId,
      planNameAr: plan.planNameAr,
      planNameEn: plan.planNameEn,
      subscriptionStatus,
      approvedActivitiesCount,
      hasApprovedActivities: approvedActivitiesCount > 0,
      hasPendingActivities: pendingActivities.length > 0,
      phone,
      email,
      createdAt,
    };

    if (q) {
      const hay = [item.name, item.slug, item.planNameAr, item.planNameEn, item.phone, item.email]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }

    out.push(item);
  }

  out.sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return a.slug.localeCompare(b.slug);
  });

  return out;
}
