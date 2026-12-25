import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  buildGoogleAuthUrl,
  disconnectGbp,
  fetchGbpStatus,
  generateGbpPost,
  generateGbpReply,
  isGbpQuotaError,
  listCompetitorAudits,
  listGbpCompetitors,
  listGbpLocations,
  listScheduledGbpPosts,
  previewNapSync,
  publishGbpPost,
  scheduleGbpPost,
  runNapAudit,
  selectGbpLocation,
  syncGbpServices,
  syncNapFromMken,
  syncNapToMken,
} from "@/lib/mken/gbp";
import { bindMapsListing } from "@/lib/mken/maps-listing";
import {
  getMerchantLocalVisibilityMetrics,
  syncMerchantLocalVisibilityMetrics,
} from "@/lib/mken/gbp-metrics";
import { markPreviewIndexedAfterGbp } from "@/lib/mken/preview";
import { listReviewRequests, sendCompliantReviewRequest } from "@/lib/mken/review-funnel";
import { fetchTenantRow, writeTenantConfig } from "@/lib/mken/tenant";

export const maxDuration = 30;

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "googleMaps");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const action = new URL(request.url).searchParams.get("action") || "status";

  if (action === "auth-url") {
    const requestHost = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
    const built = buildGoogleAuthUrl(scope.slug, requestHost);
    if (built.error || !built.url) {
      return NextResponse.json({ success: false, message: built.error }, { status: 503 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, url: built.url });
  }

  if (action === "locations") {
    const refresh = new URL(request.url).searchParams.get("refresh") === "1";
    const listed = await listGbpLocations(scope.slug, { refresh });
    if (listed.error && listed.locations.length === 0 && !listed.connected) {
      return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
    }
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      connected: listed.connected,
      selectedLocationId: listed.selectedLocationId,
      locations: listed.locations,
      message: listed.error || undefined,
      quotaBlocked: Boolean(listed.error && isGbpQuotaError(listed.error)),
    });
  }

  if (action === "scheduled-posts") {
    const listed = await listScheduledGbpPosts(scope.slug);
    if (listed.error) {
      return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, posts: listed.posts });
  }

  if (action === "competitor-audits") {
    const listed = await listCompetitorAudits(scope.slug);
    if (listed.error) {
      return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, audits: listed.audits || [] });
  }

  if (action === "visibility-metrics") {
    const period = new URL(request.url).searchParams.get("period") || "30d";
    const metrics = await getMerchantLocalVisibilityMetrics(scope.slug, period);
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      metrics,
    });
  }

  if (action === "review-requests") {
    const listed = await listReviewRequests(scope.slug);
    if (listed.error) {
      return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
    }
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      requests: listed.requests || [],
      gbpReviewsApi: false,
    });
  }

  if (action === "attributes-and-categories") {
    const row = await fetchTenantRow(scope.slug);
    const config = row?.config_data || {};
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      attributes: config.gbpAttributes || {},
      secondaryCategories: Array.isArray(config.gbpSecondaryCategories) ? config.gbpSecondaryCategories : [],
      primaryCategory: config.featuredActivity || row?.business_name || "",
    });
  }

  const { status, error } = await fetchGbpStatus(scope.slug);
  if (error || !status) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }
  if (status.connected) {
    await markPreviewIndexedAfterGbp(scope.slug);
  }
  return NextResponse.json({ success: true, tenant: scope.slug, ...status });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "googleMaps");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: {
    action?: string;
    locationId?: string;
    syncWebsite?: boolean;
    includeName?: boolean;
    mapsUrl?: string;
    mapsPlaceId?: string;
    selectedFields?: string[];
    serviceIds?: string[];
    prompt?: string;
    serviceName?: string;
    reviewText?: string;
    rating?: string;
    text?: string;
    topic?: string;
    publishAt?: string;
    attributes?: unknown;
    secondaryCategories?: unknown;
    period?: string;
    phone?: string;
    customerName?: string;
    appointmentId?: string;
  } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  if (body.action === "bind-maps-url") {
    const result = await bindMapsListing(scope.slug, body.mapsUrl || "");
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      mapsUrl: result.mapsUrl,
      mapsPlaceId: result.mapsPlaceId,
      city: result.city,
      listingTitle: result.listingTitle,
      message: "تم حفظ رابط الخرائط. يمكنك فحص NAP وجلب المنافسين الآن.",
    });
  }

  if (body.action === "select-location") {
    const { error } = await selectGbpLocation(scope.slug, body.locationId || "", body.syncWebsite !== false);
    if (error) {
      return NextResponse.json({ success: false, message: error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  }

  if (body.action === "nap-audit") {
    const result = await runNapAudit(scope.slug, body.locationId || "", {
      mapsUrl: body.mapsUrl,
      mapsPlaceId: body.mapsPlaceId,
    });
    if (result.error || !result.report) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, report: result.report });
  }

  if (body.action === "preview-sync-nap") {
    const result = await previewNapSync(scope.slug, body.locationId || "", {
      includeName: body.includeName === true,
      mapsUrl: body.mapsUrl,
      mapsPlaceId: body.mapsPlaceId,
    });
    if (result.error || !result.report) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      report: result.report,
      updated: result.updated || [],
      skipped: result.skipped || [],
      canWrite: Boolean(result.canWrite),
      updateMask: result.updateMask || "",
    });
  }

  if (body.action === "sync-nap") {
    const result = await syncNapFromMken(scope.slug, body.locationId || "", {
      includeName: body.includeName === true,
    });
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      report: result.report,
      updated: result.updated || [],
      skipped: result.skipped || [],
      message: result.message,
    });
  }

  if (body.action === "sync-nap-reverse") {
    const selectedFields = (body.selectedFields || []).filter(
      (field): field is "phone" | "city" | "name" => field === "phone" || field === "city" || field === "name"
    );
    const result = await syncNapToMken(scope.slug, body.locationId || "", selectedFields);
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      report: result.report,
      updated: result.updated || [],
      skipped: result.skipped || [],
      message: result.message,
    });
  }

  if (body.action === "generate-post") {
    const result = await generateGbpPost(scope.slug, body.prompt || "", body.serviceName || "");
    if (result.error || !result.text) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      text: result.text,
      ctaUrl: result.ctaUrl,
      ctaLabel: result.ctaLabel || "احجز",
      city: result.city || "",
    });
  }

  if (body.action === "generate-reply") {
    const result = await generateGbpReply(scope.slug, body.reviewText || "", body.rating || "");
    if (result.error || !result.text) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, text: result.text });
  }

  if (body.action === "competitors") {
    const result = await listGbpCompetitors(scope.slug);
    if (result.error || !result.competitors) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      competitors: result.competitors,
      own: result.own || null,
      source: result.source,
      query: result.query,
    });
  }

  if (body.action === "sync-services") {
    const result = await syncGbpServices(scope.slug, body.locationId || "", body.serviceIds);
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, count: result.count });
  }

  if (body.action === "schedule-post") {
    const result = await scheduleGbpPost({
      slug: scope.slug,
      topic: body.topic || "",
      content: body.text || "",
      publishAt: body.publishAt || new Date().toISOString(),
    });
    if (result.error && !result.post) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      post: result.post,
      publishedNow: result.publishedNow,
      message: result.error,
    });
  }

  if (body.action === "publish-post") {
    const result = await publishGbpPost(scope.slug, body.locationId || "", body.text || "", {
      campaign: body.serviceName || body.topic || "",
    });
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  }

  if (body.action === "sync-visibility-metrics") {
    const metrics = await syncMerchantLocalVisibilityMetrics(scope.slug, body.period || "30d");
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      metrics,
    });
  }

  if (body.action === "send-review-request") {
    const sent = await sendCompliantReviewRequest({
      slug: scope.slug,
      phoneRaw: body.phone || "",
      customerName: body.customerName || "",
      appointmentId: body.appointmentId || undefined,
    });
    if (!sent.ok) {
      const status =
        sent.status === "BLOCKED_OPT_OUT" || sent.status === "BLOCKED_COOLDOWN" ? 409 : 400;
      return NextResponse.json(
        { success: false, status: sent.status, message: sent.error || "تعذّر إرسال طلب التقييم" },
        { status }
      );
    }
    return NextResponse.json({
      success: true,
      status: sent.status,
      requestId: sent.requestId,
      reviewUrl: sent.reviewUrl,
      message: "تم إرسال طلب التقييم المباشر عبر واتساب وفق سياسة Google.",
    });
  }

  if (body.action === "save-attributes-and-categories") {
    const row = await fetchTenantRow(scope.slug);
    const prevConfig = row?.config_data || {};
    const nextConfig = {
      ...prevConfig,
      gbpAttributes: (body.attributes && typeof body.attributes === "object") ? body.attributes : {},
      gbpSecondaryCategories: Array.isArray(body.secondaryCategories) ? body.secondaryCategories : [],
    };
    const saved = await writeTenantConfig(scope.slug, nextConfig);
    if (saved.error) {
      return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
    }
    return NextResponse.json({
      success: true,
      message: "تم حفظ الخصائص والتصنيفات في إعدادات المنشأة بنجاح",
    });
  }

  if (body.action === "sync-attributes") {
    const row = await fetchTenantRow(scope.slug);
    const prevConfig = row?.config_data || {};
    const nextConfig = {
      ...prevConfig,
      gbpAttributes: (body.attributes && typeof body.attributes === "object") ? body.attributes : {},
      gbpSecondaryCategories: Array.isArray(body.secondaryCategories) ? body.secondaryCategories : [],
    };
    const saved = await writeTenantConfig(scope.slug, nextConfig);
    if (saved.error) {
      return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
    }
    return NextResponse.json({
      success: true,
      syncedToGoogle: false,
      message: "تم حفظ الخصائص والتصنيفات في إعدادات مكّن (المزامنة المباشرة إلى Google تنتظر صلاحية API).",
    });
  }

  if (body.action !== "disconnect") {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const { error } = await disconnectGbp(scope.slug);
  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
