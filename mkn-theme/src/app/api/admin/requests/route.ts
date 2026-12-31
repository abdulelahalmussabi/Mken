import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { adminClientView } from "@/data/default-clients";
import { readAdminSession } from "@/lib/auth/session";
import {
  OPERATOR_FORBIDDEN_MESSAGE,
  buildWebPageOnlySubscriptionConfig,
} from "@/lib/auth/operator-scope";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  ONBOARDING_STATUSES,
  REQUEST_SOURCE_TYPES,
  SATISFACTION_STATUSES,
  buildPublishedTenants,
  isOnboardingStatus,
  isRequestSourceType,
  isSatisfactionStatus,
  normalizeRequestsStatusFilter,
  suggestSlugFromName,
  type AccountRequestItem,
  type OnboardingStatus,
  type RequestSourceType,
  type RequestsSummary,
  type SatisfactionStatus,
} from "@/lib/mken/onboarding-requests";
import { isReservedSlug, isValidTenantSlugPattern } from "@/lib/mken/reserved-slugs";
import {
  PLATFORM_SLUG,
  TENANT_TABLE,
  getServiceRoleDb,
  isPlatformSlug,
  mergeIntoConfig,
  toClientRecord,
  type MkenConfig,
  type TenantRow,
} from "@/lib/mken/tenant";
import type { ClientType } from "@/types/database";

export const dynamic = "force-dynamic";

const ONBOARDING_TABLE = "mken_onboarding_requests";
const VALID_CLIENT_TYPES = new Set<ClientType>([
  "hotel",
  "salon",
  "restaurant",
  "cafe",
  "commerce",
  "other",
]);

interface OnboardingRow {
  id: string;
  source_type: RequestSourceType;
  source_id: string;
  onboarding_status: OnboardingStatus;
  satisfaction_status: SatisfactionStatus;
  satisfaction_note: string;
  assigned_to: string;
  client_slug: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

interface OrderRecordRow {
  id: string;
  user_id?: string | null;
  store_name?: string | null;
  maps_url?: string | null;
  notes?: string | null;
  status?: string | null;
  created_at?: string | null;
}

interface ProfileLookupRow {
  id: string;
  full_name?: string | null;
  phone?: string | null;
  email?: string | null;
  business_name?: string | null;
}

interface ContactMessageRow {
  id: string;
  name?: string | null;
  email?: string | null;
  message?: string | null;
  created_at?: string | null;
}

interface TenantPreviewRow extends TenantRow {
  claim_status?: string | null;
  subscription_tier?: string | null;
  google_place_id?: string | null;
}

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function isMissingRelationError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist/i.test(msg) ||
    /could not find the table/i.test(msg)
  );
}

async function authorize(request: Request) {
  const session = await readAdminSession();
  if (!session) {
    return {
      error: NextResponse.json(
        { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
        { status: 401 }
      ),
    };
  }
  if (session.role !== "super" && session.role !== "operator") {
    return {
      error: NextResponse.json(
        { success: false, message: "غير مصرح بالوصول إلى صندوق الطلبات" },
        { status: 403 }
      ),
    };
  }
  if (await resolveBoundTenant(request)) {
    return {
      error: NextResponse.json(
        { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
        { status: 403 }
      ),
    };
  }
  return { session };
}

function workflowKey(sourceType: RequestSourceType, sourceId: string): string {
  return `${sourceType}:${sourceId}`;
}

function emptySummary(): RequestsSummary {
  return {
    total: 0,
    bySource: { order: 0, contact_message: 0, preview: 0, trial: 0 },
    byOnboardingStatus: {
      new: 0,
      in_progress: 0,
      awaiting_client_review: 0,
      approved: 0,
      needs_changes: 0,
    },
    bySatisfactionStatus: {
      pending: 0,
      satisfied: 0,
      needs_followup: 0,
    },
  };
}

function summarize(items: AccountRequestItem[]): RequestsSummary {
  const summary = emptySummary();
  summary.total = items.length;
  for (const item of items) {
    if (REQUEST_SOURCE_TYPES.includes(item.sourceType)) {
      summary.bySource[item.sourceType] += 1;
    }
    if (ONBOARDING_STATUSES.includes(item.onboardingStatus)) {
      summary.byOnboardingStatus[item.onboardingStatus] += 1;
    }
    if (SATISFACTION_STATUSES.includes(item.satisfactionStatus)) {
      summary.bySatisfactionStatus[item.satisfactionStatus] += 1;
    }
  }
  return summary;
}

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  let migrationPending = false;
  const workflowMap = new Map<string, OnboardingRow>();

  // Run the 4 independent reads in parallel to avoid a sequential query waterfall.
  const [wfResult, ordersRes, contactRes, fullTenants] = await Promise.all([
    db
      .from(ONBOARDING_TABLE)
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(500),
    db
      .from("orders")
      .select("id, user_id, store_name, maps_url, notes, status, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("contact_messages")
      .select("id, name, email, message, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from(TENANT_TABLE)
      .select(
        "tenant_slug, business_name, email, phone, subscription_status, subscription_tier, claim_status, google_place_id, config_data, created_at"
      )
      .neq("tenant_slug", PLATFORM_SLUG)
      .order("created_at", { ascending: false })
      .limit(300),
  ]);

  const { data: wfRows, error: wfError } = wfResult;
  if (wfError) {
    if (isMissingRelationError(wfError)) {
      migrationPending = true;
    }
  } else if (Array.isArray(wfRows)) {
    for (const row of wfRows as OnboardingRow[]) {
      workflowMap.set(workflowKey(row.source_type, row.source_id), row);
    }
  }

  const items: AccountRequestItem[] = [];

  // 1. Account creation orders (`public.orders`)
  if (!ordersRes.error && Array.isArray(ordersRes.data)) {
    const orderRows = ordersRes.data as OrderRecordRow[];
    const userIds = Array.from(
      new Set(orderRows.map((o) => o.user_id).filter((id): id is string => Boolean(id)))
    );
    const profilesById = new Map<string, ProfileLookupRow>();
    if (userIds.length > 0) {
      const profRes = await db
        .from("profiles")
        .select("id, full_name, phone, email, business_name")
        .in("id", userIds);
      if (!profRes.error && Array.isArray(profRes.data)) {
        for (const p of profRes.data as ProfileLookupRow[]) {
          profilesById.set(p.id, p);
        }
      }
    }

    for (const row of orderRows) {
      const profile = row.user_id ? profilesById.get(row.user_id) : undefined;
      const wf = workflowMap.get(workflowKey("order", String(row.id)));
      const businessName = (row.store_name || profile?.business_name || "طلب متجر جديد").trim();
      items.push({
        id: workflowKey("order", String(row.id)),
        sourceType: "order",
        sourceId: String(row.id),
        businessName,
        contactName: (profile?.full_name || "").trim(),
        email: (profile?.email || "").trim(),
        phone: (profile?.phone || "").trim(),
        mapsUrl: (row.maps_url || "").trim(),
        notes: (row.notes || "").trim(),
        sourceStatus: (row.status || "pending").trim(),
        createdAt: row.created_at || new Date(0).toISOString(),
        onboardingStatus: wf?.onboarding_status || "new",
        satisfactionStatus: wf?.satisfaction_status || "pending",
        satisfactionNote: wf?.satisfaction_note || "",
        assignedTo: wf?.assigned_to || "",
        clientSlug: wf?.client_slug || null,
        updatedAt: wf?.updated_at || null,
        updatedBy: wf?.updated_by || null,
        suggestedSlug: wf?.client_slug || suggestSlugFromName(businessName, String(row.id)),
        businessType: "other",
      });
    }
  }

  // 2. Contact messages (`public.contact_messages`)
  if (!contactRes.error && Array.isArray(contactRes.data)) {
    for (const row of contactRes.data as ContactMessageRow[]) {
      const wf = workflowMap.get(workflowKey("contact_message", String(row.id)));
      const sender = (row.name || "زائر").trim();
      items.push({
        id: workflowKey("contact_message", String(row.id)),
        sourceType: "contact_message",
        sourceId: String(row.id),
        businessName: sender,
        contactName: sender,
        email: (row.email || "").trim(),
        phone: "",
        mapsUrl: "",
        notes: (row.message || "").trim(),
        sourceStatus: "received",
        createdAt: row.created_at || new Date(0).toISOString(),
        onboardingStatus: wf?.onboarding_status || "new",
        satisfactionStatus: wf?.satisfaction_status || "pending",
        satisfactionNote: wf?.satisfaction_note || "",
        assignedTo: wf?.assigned_to || "",
        clientSlug: wf?.client_slug || null,
        updatedAt: wf?.updated_at || null,
        updatedBy: wf?.updated_by || null,
        suggestedSlug: wf?.client_slug || suggestSlugFromName(sender, String(row.id)),
        businessType: "other",
      });
    }
  }

  // 3. Unclaimed Google Maps previews, trial signups & published tenants (`public.mken_saas_clients`)
  let tenantRows: TenantPreviewRow[] = [];
  if (!fullTenants.error && Array.isArray(fullTenants.data)) {
    tenantRows = fullTenants.data as TenantPreviewRow[];
  } else {
    const fallbackTenants = await db
      .from(TENANT_TABLE)
      .select("tenant_slug, business_name, email, phone, subscription_status, config_data, created_at")
      .neq("tenant_slug", PLATFORM_SLUG)
      .limit(300);
    if (!fallbackTenants.error && Array.isArray(fallbackTenants.data)) {
      tenantRows = fallbackTenants.data as TenantPreviewRow[];
    }
  }

  const tenantActivityStatus = new Map<
    string,
    { hasApprovedActivities: boolean; hasPendingActivities: boolean }
  >();

  for (const row of tenantRows) {
    if (!row.tenant_slug || isPlatformSlug(row.tenant_slug)) continue;
    const cfg = (row.config_data || {}) as MkenConfig;
    const enabledActivities = Array.isArray(cfg.enabledActivities)
      ? cfg.enabledActivities.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    const pendingActivitiesRaw = (cfg as Record<string, unknown>).pendingActivities;
    const pendingActivities = Array.isArray(pendingActivitiesRaw)
      ? pendingActivitiesRaw.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    tenantActivityStatus.set(row.tenant_slug.toLowerCase(), {
      hasApprovedActivities: enabledActivities.length > 0,
      hasPendingActivities: pendingActivities.length > 0,
    });
    const claimStatus = (row.claim_status || cfg.preview?.claimStatus || "").toLowerCase();
    const subStatus = (row.subscription_status || "").toLowerCase();
    const subTier = (row.subscription_tier || cfg.subscription?.tier || "").toLowerCase();

    const isUnclaimedPreview = claimStatus === "unclaimed" || claimStatus === "pending";
    const isTrial = !isUnclaimedPreview && (subStatus === "trial" || subTier === "trial");

    if (!isUnclaimedPreview && !isTrial) continue;

    const sourceType: RequestSourceType = isUnclaimedPreview ? "preview" : "trial";
    const wf = workflowMap.get(workflowKey(sourceType, row.tenant_slug));
    const displayName = (cfg.brand?.name || row.business_name || row.tenant_slug).trim();
    const mapsUrl =
      (cfg.mapsUrl || cfg.locationConfig?.primaryLocation?.googleMapsUrl || "").trim() ||
      (row.google_place_id || cfg.preview?.placeId
        ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(
            row.google_place_id || cfg.preview?.placeId || ""
          )}`
        : "");

    items.push({
      id: workflowKey(sourceType, row.tenant_slug),
      sourceType,
      sourceId: row.tenant_slug,
      businessName: displayName,
      contactName: displayName,
      email: (row.email || cfg.adminEmail || "").trim(),
      phone: (row.phone || cfg.phone || "").trim(),
      mapsUrl,
      notes: isUnclaimedPreview
        ? `معاينة خرائط Google (${claimStatus})`
        : `حساب تجريبي (${subStatus || subTier})`,
      sourceStatus: isUnclaimedPreview ? claimStatus : subStatus || "trial",
      createdAt: row.created_at || new Date(0).toISOString(),
      onboardingStatus: wf?.onboarding_status || "new",
      satisfactionStatus: wf?.satisfaction_status || "pending",
      satisfactionNote: wf?.satisfaction_note || "",
      assignedTo: wf?.assigned_to || "",
      clientSlug: wf?.client_slug || row.tenant_slug,
      updatedAt: wf?.updated_at || null,
      updatedBy: wf?.updated_by || null,
      suggestedSlug: row.tenant_slug,
      businessType: toClientRecord(row).type,
    });
  }

  for (const item of items) {
    const slugKey = (item.clientSlug || "").trim().toLowerCase();
    const actInfo = slugKey ? tenantActivityStatus.get(slugKey) : undefined;
    item.needsActivityApproval =
      Boolean(actInfo?.hasPendingActivities) ||
      Boolean(actInfo && !actInfo.hasApprovedActivities) ||
      item.onboardingStatus === "awaiting_client_review" ||
      item.onboardingStatus === "needs_changes";
  }

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const url = new URL(request.url);
  const filterSource = url.searchParams.get("source") || "";
  const rawFilterStatus =
    url.searchParams.get("status") ||
    url.searchParams.get("onboardingStatus") ||
    url.searchParams.get("filter") ||
    "";
  const normalizedStatus = normalizeRequestsStatusFilter(rawFilterStatus);
  const filterSatisfaction = url.searchParams.get("satisfactionStatus") || "";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();

  const summary = summarize(items);
  const filtered = items.filter((item) => {
    if (filterSource && filterSource !== "all" && item.sourceType !== filterSource) return false;
    if (normalizedStatus === "pending_activities") {
      if (!item.needsActivityApproval) return false;
    } else if (normalizedStatus !== "all" && item.onboardingStatus !== normalizedStatus) {
      return false;
    }
    if (filterSatisfaction && filterSatisfaction !== "all" && item.satisfactionStatus !== filterSatisfaction) {
      return false;
    }
    if (q) {
      const hay = [
        item.businessName,
        item.contactName,
        item.email,
        item.phone,
        item.notes,
        item.clientSlug || "",
        item.assignedTo,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const publishedTenants = buildPublishedTenants(tenantRows, q);
  const publishedCount = publishedTenants.length;
  summary.publishedCount = publishedCount;

  return NextResponse.json({
    success: true,
    migrationPending,
    summary,
    publishedCount,
    requests: filtered,
    ...(normalizedStatus === "approved" ? { publishedTenants } : {}),
  });
}

export async function PATCH(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const sourceType = body.sourceType;
  const sourceId = clip(body.sourceId, 160);
  if (!isRequestSourceType(sourceType) || !sourceId) {
    return NextResponse.json(
      { success: false, message: "نوع المصدر ومعرّف الطلب مطلوبان" },
      { status: 400 }
    );
  }

  const onboardingStatus =
    body.onboardingStatus !== undefined ? body.onboardingStatus : "new";
  if (!isOnboardingStatus(onboardingStatus)) {
    return NextResponse.json(
      { success: false, message: "حالة التأهيل غير صالحة" },
      { status: 400 }
    );
  }

  const satisfactionStatus =
    body.satisfactionStatus !== undefined ? body.satisfactionStatus : "pending";
  if (!isSatisfactionStatus(satisfactionStatus)) {
    return NextResponse.json(
      { success: false, message: "حالة الرضا غير صالحة" },
      { status: 400 }
    );
  }

  const satisfactionNote = clip(body.satisfactionNote, 1000);
  const assignedTo = clip(body.assignedTo, 160);
  const rawSlug = clip(body.clientSlug, 64).toLowerCase();
  const clientSlug = rawSlug || null;

  const now = new Date().toISOString();
  const { data, error } = await db
    .from(ONBOARDING_TABLE)
    .upsert(
      {
        source_type: sourceType,
        source_id: sourceId,
        onboarding_status: onboardingStatus,
        satisfaction_status: satisfactionStatus,
        satisfaction_note: satisfactionNote,
        assigned_to: assignedTo,
        client_slug: clientSlug,
        updated_by: auth.session.email,
        updated_at: now,
      },
      { onConflict: "source_type,source_id" }
    )
    .select("*")
    .single();

  if (error) {
    if (isMissingRelationError(error)) {
      return NextResponse.json(
        {
          success: false,
          message:
            "جدول mken_onboarding_requests غير مطبّق بعد في قاعدة البيانات. طبّق الترحيل أولاً.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, record: data });
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  if (
    "adminPassword" in body ||
    "adminPasswordHash" in body ||
    "subscription" in body
  ) {
    return NextResponse.json(
      { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
      { status: 403 }
    );
  }

  const sourceType = body.sourceType;
  const sourceId = clip(body.sourceId, 160);
  if (!isRequestSourceType(sourceType) || !sourceId) {
    return NextResponse.json(
      { success: false, message: "نوع المصدر ومعرّف الطلب مطلوبان" },
      { status: 400 }
    );
  }

  const businessName = clip(body.name, 120);
  if (!businessName) {
    return NextResponse.json(
      { success: false, message: "اسم المنشأة مطلوب" },
      { status: 400 }
    );
  }

  const rawType = clip(body.type, 32) as ClientType;
  const businessType: ClientType = VALID_CLIENT_TYPES.has(rawType) ? rawType : "other";
  const phone = clip(body.phone, 40);
  const whatsapp = clip(body.whatsapp, 40) || phone;
  const location = clip(body.location, 180) || "المملكة العربية السعودية";
  const mapsUrl = clip(body.mapsUrl, 500);

  let slug = clip(body.slug, 64)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    slug = suggestSlugFromName(businessName, sourceId);
  }

  // If the request already corresponds to an existing preview/trial tenant, link & activate it.
  if (sourceType === "preview" || sourceType === "trial") {
    const existingRes = await db
      .from(TENANT_TABLE)
      .select("*")
      .eq("tenant_slug", sourceId)
      .maybeSingle();

    if (!existingRes.error && existingRes.data) {
      const existingRow = existingRes.data as TenantRow;
      const now = new Date().toISOString();
      await db.from(ONBOARDING_TABLE).upsert(
        {
          source_type: sourceType,
          source_id: sourceId,
          onboarding_status: "in_progress",
          assigned_to: auth.session.email,
          client_slug: existingRow.tenant_slug,
          updated_by: auth.session.email,
          updated_at: now,
        },
        { onConflict: "source_type,source_id" }
      );

      return NextResponse.json({
        success: true,
        existing: true,
        client: adminClientView(toClientRecord(existingRow)),
        editLinks: {
          profile: `/admin/client/${existingRow.tenant_slug}`,
          settings: `/admin/settings?client=${existingRow.tenant_slug}`,
          pages: `/admin/interface/pages?client=${existingRow.tenant_slug}`,
          preview: `/subscriber/${existingRow.tenant_slug}`,
        },
      });
    }
  }

  if (
    isPlatformSlug(slug) ||
    slug.startsWith("_") ||
    isReservedSlug(slug) ||
    !isValidTenantSlugPattern(slug)
  ) {
    slug = `biz-${randomBytes(3).toString("hex")}`;
  }

  // Ensure slug uniqueness without overwriting an existing business.
  const collision = await db
    .from(TENANT_TABLE)
    .select("tenant_slug")
    .eq("tenant_slug", slug)
    .maybeSingle();

  if (!collision.error && collision.data) {
    slug = `${slug.slice(0, 24)}-${randomBytes(2).toString("hex")}`;
  }

  const email = (clip(body.email, 160) || `${slug}@onboarding.mken.live`).toLowerCase();
  const config = mergeIntoConfig({}, {
    slug,
    name: businessName,
    tagline: clip(body.tagline, 160) || `الصفحة الرسمية لـ ${businessName}`,
    subtitle: clip(body.subtitle, 300),
    type: businessType,
    phone,
    whatsapp,
    email,
    location,
    demoNotice: `✨ موقع ${businessName} على منصة مكّن`,
    adminEmail: email,
    theme: "none",
  });
  if (mapsUrl) {
    config.mapsUrl = mapsUrl;
  }
  delete config.adminPasswordHash;
  config.subscription = buildWebPageOnlySubscriptionConfig();

  const oneYearOut = new Date();
  oneYearOut.setFullYear(oneYearOut.getFullYear() + 1);

  const insertPayload: Record<string, unknown> = {
    tenant_slug: slug,
    business_name: businessName,
    email,
    phone,
    subscription_status: "active",
    subscription_tier: "web_page_only",
    subscription_end: oneYearOut.toISOString(),
    config_data: config,
  };

  let { data: created, error: insertError } = await db
    .from(TENANT_TABLE)
    .insert(insertPayload)
    .select("*");

  if (insertError && /subscription_tier|PGRST204|42703/i.test(insertError.message || "")) {
    delete insertPayload.subscription_tier;
    const retry = await db.from(TENANT_TABLE).insert(insertPayload).select("*");
    created = retry.data;
    insertError = retry.error;
  }

  if (insertError || !created?.length) {
    return NextResponse.json(
      { success: false, message: insertError?.message || "تعذّر إنشاء المنشأة" },
      { status: 500 }
    );
  }

  const now = new Date().toISOString();
  const wfRes = await db.from(ONBOARDING_TABLE).upsert(
    {
      source_type: sourceType,
      source_id: sourceId,
      onboarding_status: "in_progress",
      assigned_to: auth.session.email,
      client_slug: slug,
      updated_by: auth.session.email,
      updated_at: now,
    },
    { onConflict: "source_type,source_id" }
  );

  return NextResponse.json({
    success: true,
    existing: false,
    workflowSaved: !wfRes.error,
    client: adminClientView(toClientRecord(created[0] as TenantRow)),
    editLinks: {
      profile: `/admin/client/${slug}`,
      settings: `/admin/settings?client=${slug}`,
      pages: `/admin/interface/pages?client=${slug}`,
      preview: `/subscriber/${slug}`,
    },
  });
}
