import { resolveCatalog } from "@/lib/mken/catalog";
import { fetchGbpStatus, getValidGbpAccessToken, isGbpQuotaError } from "@/lib/mken/gbp";
import { fetchLivePlaceDetails } from "@/lib/mken/preview";
import { canonicalTenantSlug, fetchTenantRow, getServiceRoleDb, TENANT_TABLE, type MkenConfig } from "@/lib/mken/tenant";

export type VisibilityPeriodKey = "7d" | "30d" | "90d";

export interface MetricPeriod {
  key: VisibilityPeriodKey;
  start: string;
  end: string;
  label: string;
}

export type VisibilityMetricSource =
  | "gbp_performance_api"
  | "google_places"
  | "mken_local_seo"
  | "mken_review_requests"
  | "mken_local_rank_scans";

export interface MetricEnvelope<T> {
  available: boolean;
  value: T | null;
  source: VisibilityMetricSource;
  sourceLabel: string;
  period: MetricPeriod;
  lastSync: string | null;
  reasonIfUnavailable?: string;
}

export interface GbpPerformanceValue {
  searchImpressions: number;
  mapsImpressions: number;
  websiteClicks: number;
  callClicks: number;
  directionRequests: number;
}

export interface ReputationValue {
  rating: number;
  reviewsCount: number;
  placeId: string;
}

export interface CompletenessItem {
  key: string;
  label: string;
  done: boolean;
}

export interface ListingCompletenessValue {
  score: number;
  completed: number;
  total: number;
  items: CompletenessItem[];
}

export interface ReviewFunnelValue {
  sent: number;
  failed: number;
  skipped: number;
  total: number;
}

export interface GeoVisibilityValue {
  averageRank: number | null;
  top3Percentage: number | null;
  keyword: string;
  gridSize: string;
  scanSource: string;
}

export interface MerchantLocalVisibilityMetrics {
  tenantSlug: string;
  period: MetricPeriod;
  gbpConnected: boolean;
  mapsBound: boolean;
  tableReady: boolean;
  performance: MetricEnvelope<GbpPerformanceValue>;
  reputation: MetricEnvelope<ReputationValue>;
  completeness: MetricEnvelope<ListingCompletenessValue>;
  reviewFunnel: MetricEnvelope<ReviewFunnelValue>;
  geoGrid: MetricEnvelope<GeoVisibilityValue>;
}

const SOURCE_LABELS: Record<VisibilityMetricSource, string> = {
  gbp_performance_api: "Google Business Profile Performance API",
  google_places: "Google Places API",
  mken_local_seo: "بيانات ملف المنشأة في مكّن",
  mken_review_requests: "سجل طلبات التقييم في مكّن",
  mken_local_rank_scans: "فحوصات الترتيب الجغرافي (Geo-Grid)",
};

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache|Could not find the table/i.test(msg)
  );
}

export function normalizePeriodKey(raw?: string | null): VisibilityPeriodKey {
  if (raw === "7d" || raw === "90d") return raw;
  return "30d";
}

function formatYmd(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
}

export function buildVisibilityPeriod(periodKey: VisibilityPeriodKey, now = new Date()): MetricPeriod {
  const days = periodKey === "7d" ? 7 : periodKey === "90d" ? 90 : 30;
  const endDate = new Date(now.getTime());
  const startDate = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const label =
    periodKey === "7d" ? "آخر 7 أيام" : periodKey === "90d" ? "آخر 90 يوماً" : "آخر 30 يوماً";
  return {
    key: periodKey,
    start: formatYmd(startDate),
    end: formatYmd(endDate),
    label,
  };
}

export function computeListingCompleteness(input: {
  businessName?: string | null;
  phone?: string | null;
  config?: MkenConfig | null;
  gbpConnected: boolean;
  mapsBound: boolean;
  placeId?: string;
}): ListingCompletenessValue {
  const config = input.config || {};
  const booking =
    config.booking && typeof config.booking === "object"
      ? (config.booking as { workingHours?: { start?: string; end?: string } })
      : {};
  const hasHours = Boolean(booking.workingHours?.start && booking.workingHours?.end);
  const city =
    (config.serviceArea && typeof config.serviceArea.city === "string" ? config.serviceArea.city.trim() : "") ||
    (typeof config.location === "string" ? config.location.trim() : "");
  const brandName = (config.brand?.name || input.businessName || "").trim();
  const phone = (config.phone || input.phone || "").trim();

  let enabledServices = 0;
  try {
    enabledServices = resolveCatalog(config).services.filter((s) => s.enabled && s.available).length;
  } catch {
    enabledServices = 0;
  }

  const items: CompletenessItem[] = [
    { key: "brand_name", label: "اسم المنشأة معتمد", done: Boolean(brandName) },
    { key: "phone", label: "رقم الهاتف مسجّل", done: Boolean(phone) },
    { key: "city", label: "المدينة ونطاق الخدمة محددان", done: Boolean(city) },
    { key: "working_hours", label: "ساعات العمل محددة", done: hasHours },
    { key: "maps_bound", label: "صفحة خرائط Google مربوطة", done: Boolean(input.mapsBound || input.placeId) },
    { key: "gbp_connected", label: "حساب Google Business Profile مربوط", done: input.gbpConnected },
    { key: "services_configured", label: "خدمات مفعّلة في الكتالوج", done: enabledServices > 0 },
    { key: "review_link_ready", label: "رابط التقييم المباشر جاهز", done: Boolean(input.mapsBound || input.placeId) },
  ];

  const completed = items.filter((item) => item.done).length;
  const total = items.length;
  const score = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { score, completed, total, items };
}

function locationNumericId(locationId: string): string {
  return locationId.replace(/^.*locations\//, "").trim();
}

function splitYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map((v) => Number(v));
  return { year: y, month: m, day: d };
}

async function fetchGbpPerformanceFromGoogle(
  slug: string,
  locationId: string,
  period: MetricPeriod
): Promise<{ ok: true; value: GbpPerformanceValue } | { ok: false; reason: string }> {
  const numericId = locationNumericId(locationId);
  if (!numericId) {
    return { ok: false, reason: "لم يتم اختيار فرع Google Business Profile بعد." };
  }

  let token: string;
  try {
    token = await getValidGbpAccessToken(slug);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    return {
      ok: false,
      reason: msg.includes("not connected")
        ? "حساب Google Business Profile غير مربوط بعد."
        : msg || "تعذّر استخدام رمز الوصول لحساب Google Business Profile.",
    };
  }

  const start = splitYmd(period.start);
  const end = splitYmd(period.end);
  const qs = new URLSearchParams();
  for (const metric of [
    "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
    "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
    "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
    "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
    "WEBSITE_CLICKS",
    "CALL_CLICKS",
    "BUSINESS_DIRECTION_REQUESTS",
  ]) {
    qs.append("dailyMetrics", metric);
  }
  qs.set("dailyRange.start_date.year", String(start.year));
  qs.set("dailyRange.start_date.month", String(start.month));
  qs.set("dailyRange.start_date.day", String(start.day));
  qs.set("dailyRange.end_date.year", String(end.year));
  qs.set("dailyRange.end_date.month", String(end.month));
  qs.set("dailyRange.end_date.day", String(end.day));

  try {
    const res = await fetch(
      `https://businessprofileperformance.googleapis.com/v1/locations/${encodeURIComponent(numericId)}:fetchMultiDailyMetricsTimeSeries?${qs.toString()}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      if (isGbpQuotaError(bodyText) || res.status === 429 || res.status === 403) {
        return {
          ok: false,
          reason:
            "واجهة Google Business Profile Performance API غير متاحة حالياً (صلاحية أو حصة API قيد التفعيل). لا تُعرض أرقام تقديرية.",
        };
      }
      return {
        ok: false,
        reason: `تعذّر جلب مقاييس الأداء من Google (HTTP ${res.status}).`,
      };
    }

    const payload = (await res.json()) as {
      multiDailyMetricTimeSeries?: Array<{
        dailyMetricTimeSeries?: Array<{
          dailyMetric?: string;
          timeSeries?: { datedValues?: Array<{ value?: string | number }> };
        }>;
      }>;
    };

    const totals: Record<string, number> = {};
    for (const group of payload.multiDailyMetricTimeSeries || []) {
      for (const series of group.dailyMetricTimeSeries || []) {
        const key = series.dailyMetric || "";
        let sum = 0;
        for (const pt of series.timeSeries?.datedValues || []) {
          const n = Number(pt.value || 0);
          if (Number.isFinite(n)) sum += n;
        }
        totals[key] = (totals[key] || 0) + sum;
      }
    }

    return {
      ok: true,
      value: {
        searchImpressions:
          (totals.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH || 0) +
          (totals.BUSINESS_IMPRESSIONS_MOBILE_SEARCH || 0),
        mapsImpressions:
          (totals.BUSINESS_IMPRESSIONS_DESKTOP_MAPS || 0) +
          (totals.BUSINESS_IMPRESSIONS_MOBILE_MAPS || 0),
        websiteClicks: totals.WEBSITE_CLICKS || 0,
        callClicks: totals.CALL_CLICKS || 0,
        directionRequests: totals.BUSINESS_DIRECTION_REQUESTS || 0,
      },
    };
  } catch {
    return {
      ok: false,
      reason: "تعذّر الاتصال بواجهة Google Business Profile Performance API.",
    };
  }
}

interface StoredMetricRow {
  source?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  search_impressions?: number | null;
  maps_impressions?: number | null;
  website_clicks?: number | null;
  call_clicks?: number | null;
  direction_requests?: number | null;
  rating?: number | string | null;
  reviews_count?: number | null;
  completeness_score?: number | null;
  raw_meta?: Record<string, unknown> | null;
  synced_at?: string | null;
}

async function upsertMetricRow(
  slug: string,
  row: {
    source: "gbp_performance_api" | "google_places" | "mken_local_seo";
    period_start: string;
    period_end: string;
    search_impressions?: number | null;
    maps_impressions?: number | null;
    website_clicks?: number | null;
    call_clicks?: number | null;
    direction_requests?: number | null;
    rating?: number | null;
    reviews_count?: number | null;
    completeness_score?: number | null;
    raw_meta?: Record<string, unknown>;
    synced_at: string;
  }
): Promise<{ tableReady: boolean }> {
  const db = getServiceRoleDb();
  if (!db) return { tableReady: false };

  const { error } = await db
    .from("mken_gbp_visibility_metrics")
    .upsert(
      {
        tenant_slug: slug,
        ...row,
        updated_at: row.synced_at,
      },
      { onConflict: "tenant_slug,source,period_start,period_end" }
    );

  if (error) {
    if (isMissingTableError(error)) return { tableReady: false };
    console.warn("upsertMetricRow failed:", error.message);
  }
  return { tableReady: true };
}

export async function getMerchantLocalVisibilityMetrics(
  slugRaw: string,
  periodInput?: string | null,
  options?: {
    livePerformance?: { ok: true; value: GbpPerformanceValue; syncedAt: string } | { ok: false; reason: string };
    liveReputation?: { ok: true; value: ReputationValue; syncedAt: string } | { ok: false; reason: string };
    now?: Date;
  }
): Promise<MerchantLocalVisibilityMetrics> {
  const slug = canonicalTenantSlug(slugRaw);
  const now = options?.now || new Date();
  const period = buildVisibilityPeriod(normalizePeriodKey(periodInput), now);
  const db = getServiceRoleDb();

  const [tenantRow, gbpStatusRes] = await Promise.all([
    fetchTenantRow(slug),
    fetchGbpStatus(slug),
  ]);

  const gbpStatus = gbpStatusRes.status;
  const gbpConnected = Boolean(gbpStatus?.connected);
  const mapsPlaceId = gbpStatus?.mapsPlaceId || "";
  const mapsBound = Boolean(gbpStatus?.mapsUrl || mapsPlaceId);

  const completenessValue = computeListingCompleteness({
    businessName: tenantRow?.business_name,
    phone: tenantRow?.phone,
    config: tenantRow?.config_data,
    gbpConnected,
    mapsBound,
    placeId: mapsPlaceId,
  });

  let tableReady = true;
  let storedPerf: StoredMetricRow | null = null;
  let storedPlaces: StoredMetricRow | null = null;

  if (db) {
    const { data, error } = await db
      .from("mken_gbp_visibility_metrics")
      .select("*")
      .eq("tenant_slug", slug)
      .order("synced_at", { ascending: false })
      .limit(20);

    if (error) {
      if (isMissingTableError(error)) {
        tableReady = false;
      }
    } else {
      const rows = (data || []) as StoredMetricRow[];
      storedPerf =
        rows.find(
          (r) =>
            r.source === "gbp_performance_api" &&
            r.period_start === period.start &&
            r.period_end === period.end
        ) ||
        rows.find((r) => r.source === "gbp_performance_api") ||
        null;
      storedPlaces = rows.find((r) => r.source === "google_places") || null;
    }
  } else {
    tableReady = false;
  }

  // 1. GBP Performance API metric
  let performance: MetricEnvelope<GbpPerformanceValue>;
  if (options?.livePerformance?.ok) {
    performance = {
      available: true,
      value: options.livePerformance.value,
      source: "gbp_performance_api",
      sourceLabel: SOURCE_LABELS.gbp_performance_api,
      period,
      lastSync: options.livePerformance.syncedAt,
    };
  } else if (storedPerf && storedPerf.search_impressions != null) {
    performance = {
      available: true,
      value: {
        searchImpressions: Number(storedPerf.search_impressions || 0),
        mapsImpressions: Number(storedPerf.maps_impressions || 0),
        websiteClicks: Number(storedPerf.website_clicks || 0),
        callClicks: Number(storedPerf.call_clicks || 0),
        directionRequests: Number(storedPerf.direction_requests || 0),
      },
      source: "gbp_performance_api",
      sourceLabel: SOURCE_LABELS.gbp_performance_api,
      period: {
        ...period,
        start: storedPerf.period_start || period.start,
        end: storedPerf.period_end || period.end,
      },
      lastSync: storedPerf.synced_at || null,
    };
  } else {
    const reason =
      (options?.livePerformance && !options.livePerformance.ok ? options.livePerformance.reason : "") ||
      (!gbpConnected
        ? "اربط حساب Google Business Profile واختر الفرع لبدء مزامنة مقاييس الأداء."
        : !gbpStatus?.selectedLocationId
          ? "اختر فرعاً من حساب Google Business Profile لمزامنة مقاييس الظهور."
          : !tableReady
            ? "جدول مقاييس الظهور بانتظار تطبيق الهجرة في قاعدة البيانات. اضغط تحديث المقاييس للمزامنة المباشرة."
            : "لم تُزامن مقاييس Google Business Profile Performance بعد لهذه الفترة.");
    performance = {
      available: false,
      value: null,
      source: "gbp_performance_api",
      sourceLabel: SOURCE_LABELS.gbp_performance_api,
      period,
      lastSync: null,
      reasonIfUnavailable: reason,
    };
  }

  // 2. Google Places Reputation metric (never read hardcoded defaults)
  let reputation: MetricEnvelope<ReputationValue>;
  if (options?.liveReputation?.ok) {
    reputation = {
      available: true,
      value: options.liveReputation.value,
      source: "google_places",
      sourceLabel: SOURCE_LABELS.google_places,
      period,
      lastSync: options.liveReputation.syncedAt,
    };
  } else if (storedPlaces && storedPlaces.rating != null && Number(storedPlaces.rating) > 0) {
    const metaPlaceId =
      storedPlaces.raw_meta && typeof storedPlaces.raw_meta.placeId === "string"
        ? storedPlaces.raw_meta.placeId
        : mapsPlaceId;
    reputation = {
      available: true,
      value: {
        rating: Number(storedPlaces.rating),
        reviewsCount: Number(storedPlaces.reviews_count || 0),
        placeId: metaPlaceId,
      },
      source: "google_places",
      sourceLabel: SOURCE_LABELS.google_places,
      period,
      lastSync: storedPlaces.synced_at || null,
    };
  } else {
    const reason =
      (options?.liveReputation && !options.liveReputation.ok ? options.liveReputation.reason : "") ||
      (!mapsPlaceId
        ? "اربط صفحة خرائط Google (Place ID) لمزامنة التقييم الفعلي وعدد المراجعات."
        : !tableReady
          ? "جدول مقاييس الظهور بانتظار تطبيق الهجرة. اضغط تحديث المقاييس لجلب التقييم المباشر من Google Places."
          : "لم يُزامن تقييم خرائط Google بعد. اضغط تحديث المقاييس.");
    reputation = {
      available: false,
      value: null,
      source: "google_places",
      sourceLabel: SOURCE_LABELS.google_places,
      period,
      lastSync: null,
      reasonIfUnavailable: reason,
    };
  }

  // 3. Listing Completeness (always system-calculated from live tenant row)
  const completeness: MetricEnvelope<ListingCompletenessValue> = {
    available: Boolean(tenantRow),
    value: tenantRow ? completenessValue : null,
    source: "mken_local_seo",
    sourceLabel: SOURCE_LABELS.mken_local_seo,
    period,
    lastSync: now.toISOString(),
    reasonIfUnavailable: tenantRow ? undefined : "تعذّر قراءة بيانات المنشأة.",
  };

  // 4. Compliant Review Requests Funnel (exact count from mken_review_requests)
  let reviewFunnel: MetricEnvelope<ReviewFunnelValue> = {
    available: false,
    value: null,
    source: "mken_review_requests",
    sourceLabel: SOURCE_LABELS.mken_review_requests,
    period,
    lastSync: null,
    reasonIfUnavailable: "قاعدة البيانات غير مهيأة.",
  };
  if (db) {
    const periodStartIso = `${period.start}T00:00:00+03:00`;
    const { data: rrRows, error: rrError } = await db
      .from("mken_review_requests")
      .select("status, sent_at, created_at")
      .eq("tenant_slug", slug)
      .gte("created_at", periodStartIso)
      .order("created_at", { ascending: false })
      .limit(500);

    if (rrError) {
      reviewFunnel = {
        available: false,
        value: null,
        source: "mken_review_requests",
        sourceLabel: SOURCE_LABELS.mken_review_requests,
        period,
        lastSync: null,
        reasonIfUnavailable: isMissingTableError(rrError)
          ? "جدول طلبات التقييم غير مهيأ بعد في قاعدة البيانات."
          : "تعذّر قراءة سجل طلبات التقييم.",
      };
    } else {
      const list = (rrRows || []) as Array<{ status?: string | null; sent_at?: string | null; created_at?: string | null }>;
      let sent = 0;
      let failed = 0;
      let skipped = 0;
      for (const item of list) {
        const st = item.status || "";
        if (st === "SENT" || st === "RATED_GOOGLE" || st === "RATED_INTERNAL") sent += 1;
        else if (st === "FAILED") failed += 1;
        else if (st === "SKIPPED") skipped += 1;
      }
      const latestAt = list[0]?.sent_at || list[0]?.created_at || now.toISOString();
      reviewFunnel = {
        available: true,
        value: { sent, failed, skipped, total: list.length },
        source: "mken_review_requests",
        sourceLabel: SOURCE_LABELS.mken_review_requests,
        period,
        lastSync: latestAt,
      };
    }
  }

  // 5. Local Geo-Grid Visibility (latest real scan)
  let geoGrid: MetricEnvelope<GeoVisibilityValue> = {
    available: false,
    value: null,
    source: "mken_local_rank_scans",
    sourceLabel: SOURCE_LABELS.mken_local_rank_scans,
    period,
    lastSync: null,
    reasonIfUnavailable: "لم يُجرَ أي فحص ترتيب جغرافي (Geo-Grid) لهذه المنشأة بعد.",
  };
  if (db) {
    const { data: scanRow, error: scanErr } = await db
      .from("mken_local_rank_scans")
      .select("keyword, grid_size, average_rank, top3_percentage, scanned_at, raw_results")
      .eq("tenant_slug", slug)
      .order("scanned_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!scanErr && scanRow) {
      const row = scanRow as {
        keyword?: string | null;
        grid_size?: string | null;
        average_rank?: number | string | null;
        top3_percentage?: number | string | null;
        scanned_at?: string | null;
      };
      geoGrid = {
        available: true,
        value: {
          averageRank: row.average_rank != null ? Number(row.average_rank) : null,
          top3Percentage: row.top3_percentage != null ? Number(row.top3_percentage) : null,
          keyword: row.keyword || "",
          gridSize: row.grid_size || "3x3",
          scanSource: "mken_local_rank_scans",
        },
        source: "mken_local_rank_scans",
        sourceLabel: SOURCE_LABELS.mken_local_rank_scans,
        period,
        lastSync: row.scanned_at || null,
      };
    } else if (scanErr && isMissingTableError(scanErr)) {
      geoGrid.reasonIfUnavailable = "جدول فحوصات الترتيب الجغرافي غير مهيأ بعد.";
    }
  }

  return {
    tenantSlug: slug,
    period,
    gbpConnected,
    mapsBound,
    tableReady,
    performance,
    reputation,
    completeness,
    reviewFunnel,
    geoGrid,
  };
}

export async function syncMerchantLocalVisibilityMetrics(
  slugRaw: string,
  periodInput?: string | null
): Promise<MerchantLocalVisibilityMetrics> {
  const slug = canonicalTenantSlug(slugRaw);
  const now = new Date();
  const syncedAt = now.toISOString();
  const period = buildVisibilityPeriod(normalizePeriodKey(periodInput), now);

  const gbpStatusRes = await fetchGbpStatus(slug);
  const gbpStatus = gbpStatusRes.status;
  const locationId = gbpStatus?.selectedLocationId || "";
  const placeId = gbpStatus?.mapsPlaceId || "";

  let livePerformance:
    | { ok: true; value: GbpPerformanceValue; syncedAt: string }
    | { ok: false; reason: string };

  if (gbpStatus?.connected && locationId) {
    const perfRes = await fetchGbpPerformanceFromGoogle(slug, locationId, period);
    if (perfRes.ok) {
      await upsertMetricRow(slug, {
        source: "gbp_performance_api",
        period_start: period.start,
        period_end: period.end,
        search_impressions: perfRes.value.searchImpressions,
        maps_impressions: perfRes.value.mapsImpressions,
        website_clicks: perfRes.value.websiteClicks,
        call_clicks: perfRes.value.callClicks,
        direction_requests: perfRes.value.directionRequests,
        raw_meta: { locationId },
        synced_at: syncedAt,
      });
      livePerformance = { ok: true, value: perfRes.value, syncedAt };
    } else {
      livePerformance = perfRes;
    }
  } else {
    livePerformance = {
      ok: false,
      reason: !gbpStatus?.connected
        ? "حساب Google Business Profile غير مربوط بعد."
        : "اختر فرعاً من حساب Google Business Profile لمزامنة مقاييس الأداء.",
    };
  }

  let liveReputation:
    | { ok: true; value: ReputationValue; syncedAt: string }
    | { ok: false; reason: string };

  if (placeId) {
    const details = await fetchLivePlaceDetails(placeId).catch(() => null);
    if (details && details.rating && details.rating > 0) {
      const repVal: ReputationValue = {
        rating: details.rating,
        reviewsCount: details.ratingsTotal || 0,
        placeId,
      };
      await upsertMetricRow(slug, {
        source: "google_places",
        period_start: period.start,
        period_end: period.end,
        rating: repVal.rating,
        reviews_count: repVal.reviewsCount,
        raw_meta: { placeId, listingName: details.name || "" },
        synced_at: syncedAt,
      });
      liveReputation = { ok: true, value: repVal, syncedAt };
    } else {
      liveReputation = {
        ok: false,
        reason: "تعذّر جلب التقييم المباشر من Google Places (تأكد من تفعيل Places API ومفتاح GOOGLE_MAPS_API_KEY).",
      };
    }
  } else {
    liveReputation = {
      ok: false,
      reason: "اربط صفحة خرائط Google (Place ID) لمزامنة التقييم الفعلي.",
    };
  }

  return getMerchantLocalVisibilityMetrics(slug, period.key, {
    livePerformance,
    liveReputation,
    now,
  });
}

export async function syncDueGbpVisibilityMetrics(maxTenants = 10): Promise<{
  synced: number;
  skipped: number;
  error?: string;
}> {
  const db = getServiceRoleDb();
  if (!db) return { synced: 0, skipped: 0, error: "قاعدة البيانات غير مهيأة" };

  const { data, error } = await db
    .from(TENANT_TABLE)
    .select("tenant_slug, google_business_location_id, google_refresh_token, config_data")
    .limit(100);

  if (error) {
    return { synced: 0, skipped: 0, error: error.message };
  }

  let synced = 0;
  let skipped = 0;
  for (const row of (data || []) as Array<{
    tenant_slug?: string | null;
    google_business_location_id?: string | null;
    google_refresh_token?: string | null;
    config_data?: { preview?: { placeId?: string } } | null;
  }>) {
    if (synced >= maxTenants) break;
    const slug = (row.tenant_slug || "").trim();
    const hasLink = Boolean(
      (row.google_refresh_token && row.google_business_location_id) ||
        row.config_data?.preview?.placeId
    );
    if (!slug || !hasLink) {
      skipped += 1;
      continue;
    }
    try {
      await syncMerchantLocalVisibilityMetrics(slug, "30d");
      synced += 1;
    } catch {
      skipped += 1;
    }
  }

  return { synced, skipped };
}
