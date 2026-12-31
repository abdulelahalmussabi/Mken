import type { ClientType } from "@/types/database";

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
