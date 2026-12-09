import { resolveMapsShareUrlToPlaceId } from "@/lib/mken/maps-listing";
import { fetchLivePlaceDetails, type LivePlaceDetails } from "@/lib/mken/preview";

export type ListingItemStatus = "ok" | "missing" | "warn" | "unknown";

export type ListingScoreKey =
  | "website"
  | "phone"
  | "hours"
  | "address"
  | "photos"
  | "rating"
  | "reviews"
  | "types"
  | "description";

export const LISTING_SCORE_WEIGHTS: Record<ListingScoreKey, number> = {
  website: 12,
  phone: 12,
  hours: 12,
  address: 12,
  photos: 14,
  rating: 12,
  reviews: 12,
  types: 8,
  description: 6,
};

export interface ListingScoreItem {
  key: ListingScoreKey;
  status: ListingItemStatus;
  labelAr: string;
  fixAr: string;
  weight: number;
}

export interface ListingScoreResult {
  score: number;
  items: ListingScoreItem[];
  weights: Record<ListingScoreKey, number>;
  placeId?: string;
  placeName?: string;
  mapsUrl?: string;
}

export type ListingPlaceInput = Partial<
  Pick<
    LivePlaceDetails,
    | "placeId"
    | "name"
    | "address"
    | "mapsUrl"
    | "phone"
    | "website"
    | "rating"
    | "ratingsTotal"
    | "weekdayText"
    | "openingPeriods"
    | "types"
    | "description"
    | "photoCount"
    | "photos"
  >
>;

const PLUS_CODE_RE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/i;

const GENERIC_PLACE_TYPES = new Set([
  "point_of_interest",
  "establishment",
  "premise",
  "subpremise",
  "geocode",
  "political",
  "locality",
  "street_address",
  "route",
]);

const VERIFY_24_7_TYPES = new Set([
  "cafe",
  "coffee_shop",
  "restaurant",
  "bakery",
  "bar",
  "meal_delivery",
  "meal_takeaway",
  "fast_food_restaurant",
  "beauty_salon",
  "hair_care",
  "hair_salon",
  "barber_shop",
  "spa",
  "dentist",
  "doctor",
  "clinic",
  "clothing_store",
  "shoe_store",
  "jewelry_store",
  "furniture_store",
  "electronics_store",
  "book_store",
  "florist",
  "tailor",
]);

/**
 * Flags addresses whose street/location portion is only a Google Plus Code (e.g. "9MX7+7MG" or "9MX7+7MG، الرياض، السعودية").
 */
export function isPlusCodeOnlyAddress(address: string): boolean {
  const trimmed = String(address || "").trim();
  if (!trimmed || !PLUS_CODE_RE.test(trimmed)) return false;

  const segments = trimmed
    .split(/[,،\-\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return false;

  const firstWithoutCode = segments[0].replace(PLUS_CODE_RE, "").trim();
  if (!firstWithoutCode) {
    // First segment is purely a Plus Code; check if remaining segments only look like city/postal/country.
    const rest = segments.slice(1).join(" ").trim();
    if (!rest) return true;
    const strippedRest = rest
      .replace(/\b\d{4,6}\b/g, "")
      .replace(/(?:السعودية|المملكة العربية السعودية|saudi arabia|ksa)/gi, "")
      .replace(
        /(?:الرياض|جدة|مكة|مكة المكرمة|المدينة|المدينة المنورة|الدمام|الخبر|الظهران|الطائف|أبها|تبوك|بريدة|حائل|نجران|جازان|ينبع|الجبيل|riyadh|jeddah|makkah|mecca|madinah|medina|dammam|khobar|dhahran|taif|abha|tabuk)/gi,
        ""
      )
      .replace(/[\s,،.\-]/g, "");
    return strippedRest.length === 0;
  }

  return false;
}

function is24HoursListing(place: ListingPlaceInput): boolean {
  const periods = place.openingPeriods;
  if (Array.isArray(periods) && periods.length > 0) {
    if (
      periods.length === 1 &&
      periods[0].openDay === 0 &&
      periods[0].openTime?.hours === 0 &&
      (periods[0].openTime?.minutes || 0) === 0 &&
      !periods[0].closeTime
    ) {
      return true;
    }
    if (periods.length >= 7) {
      const allFullDay = periods.every((p) => {
        const openH = p.openTime?.hours;
        const openM = p.openTime?.minutes || 0;
        if (openH !== 0 || openM !== 0) return false;
        if (!p.closeTime) return true;
        const closeH = p.closeTime.hours;
        const closeM = p.closeTime.minutes || 0;
        return (closeH === 23 && closeM >= 55) || (closeH === 0 && closeM === 0) || closeH === 24;
      });
      if (allFullDay) return true;
    }
  }

  const weekdayText = place.weekdayText;
  if (Array.isArray(weekdayText) && weekdayText.length >= 7) {
    const all24 = weekdayText.every((line) => /24\s*(?:hours|ساعة|ساعه)/i.test(line));
    if (all24) return true;
  }

  return false;
}

function shouldVerify24Hours(types?: string[]): boolean {
  if (!Array.isArray(types) || types.length === 0) return false;
  return types.some((t) => VERIFY_24_7_TYPES.has(String(t || "").trim().toLowerCase()));
}

const STATUS_RANK: Record<ListingItemStatus, number> = {
  missing: 0,
  warn: 1,
  unknown: 2,
  ok: 3,
};

export function scoreListingDetails(place: ListingPlaceInput): ListingScoreResult {
  const items: ListingScoreItem[] = [];

  // 1. Website
  if (place.website === undefined) {
    items.push({
      key: "website",
      status: "unknown",
      labelAr: "الموقع الإلكتروني",
      fixAr: "لم تُرجِع واجهة جوجل حقل الموقع الإلكتروني — تحقّق يدوياً من وجود رابط موقعك في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.website,
    });
  } else if (!String(place.website || "").trim()) {
    items.push({
      key: "website",
      status: "missing",
      labelAr: "الموقع الإلكتروني",
      fixAr: "أضف رابط موقعك الإلكتروني أو صفحة الحجز في ملف جوجل بيزنس لزيادة الزيارات والثقة.",
      weight: LISTING_SCORE_WEIGHTS.website,
    });
  } else {
    items.push({
      key: "website",
      status: "ok",
      labelAr: "الموقع الإلكتروني",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.website,
    });
  }

  // 2. Phone
  if (place.phone === undefined) {
    items.push({
      key: "phone",
      status: "unknown",
      labelAr: "رقم الهاتف",
      fixAr: "لم تُرجِع واجهة جوجل رقم الهاتف — تحقّق يدوياً من ظهوره في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.phone,
    });
  } else if (!String(place.phone || "").trim()) {
    items.push({
      key: "phone",
      status: "missing",
      labelAr: "رقم الهاتف",
      fixAr: "أضف رقم جوال أو هاتف موثّق بصيغة دولية (+966) لتسهيل اتصال العملاء.",
      weight: LISTING_SCORE_WEIGHTS.phone,
    });
  } else {
    items.push({
      key: "phone",
      status: "ok",
      labelAr: "رقم الهاتف",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.phone,
    });
  }

  // 3. Opening Hours
  const hasHoursField = place.openingPeriods !== undefined || place.weekdayText !== undefined;
  const hasHoursData =
    (Array.isArray(place.openingPeriods) && place.openingPeriods.length > 0) ||
    (Array.isArray(place.weekdayText) && place.weekdayText.length > 0);

  if (!hasHoursField) {
    items.push({
      key: "hours",
      status: "unknown",
      labelAr: "ساعات العمل",
      fixAr: "لم تُرجِع واجهة جوجل ساعات العمل — تأكد من ضبط أوقات الدوام في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.hours,
    });
  } else if (!hasHoursData) {
    items.push({
      key: "hours",
      status: "missing",
      labelAr: "ساعات العمل",
      fixAr: "أضف ساعات العمل اليومية كاملة في ملف جوجل بيزنس لتفادي خسارة الزيارات.",
      weight: LISTING_SCORE_WEIGHTS.hours,
    });
  } else if (is24HoursListing(place) && shouldVerify24Hours(place.types)) {
    items.push({
      key: "hours",
      status: "warn",
      labelAr: "ساعات العمل (تحقّق)",
      fixAr: "ساعات العمل مسجّلة 24/7 لنشاط يُتوقّع له ساعات محددة — تحقّق من دقتها وحدّثها بالساعات الفعلية.",
      weight: LISTING_SCORE_WEIGHTS.hours,
    });
  } else {
    items.push({
      key: "hours",
      status: "ok",
      labelAr: "ساعات العمل",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.hours,
    });
  }

  // 4. Address Quality
  if (place.address === undefined) {
    items.push({
      key: "address",
      status: "unknown",
      labelAr: "جودة العنوان",
      fixAr: "لم تُرجِع واجهة جوجل العنوان — تحقّق يدوياً من اكتمال اسم الشارع والحي.",
      weight: LISTING_SCORE_WEIGHTS.address,
    });
  } else if (!String(place.address || "").trim()) {
    items.push({
      key: "address",
      status: "missing",
      labelAr: "جودة العنوان",
      fixAr: "أضف العنوان التفصيلي (اسم الشارع والحي والمدينة) في ملف جوجل بيزنس.",
      weight: LISTING_SCORE_WEIGHTS.address,
    });
  } else if (isPlusCodeOnlyAddress(place.address)) {
    items.push({
      key: "address",
      status: "warn",
      labelAr: "جودة العنوان",
      fixAr: "العنوان يعتمد على رمز Plus Code فقط — أضف اسم الشارع والحي بوضوح لتحسين الظهور المحلي.",
      weight: LISTING_SCORE_WEIGHTS.address,
    });
  } else if (place.address.trim().length < 10) {
    items.push({
      key: "address",
      status: "warn",
      labelAr: "جودة العنوان",
      fixAr: "العنوان مختصر جداً — أضف اسم الشارع والحي لتسهيل وصول العملاء.",
      weight: LISTING_SCORE_WEIGHTS.address,
    });
  } else {
    items.push({
      key: "address",
      status: "ok",
      labelAr: "جودة العنوان",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.address,
    });
  }

  // 5. Photo Count
  const photoCount =
    typeof place.photoCount === "number"
      ? place.photoCount
      : Array.isArray(place.photos)
        ? place.photos.length
        : undefined;

  if (photoCount === undefined) {
    items.push({
      key: "photos",
      status: "unknown",
      labelAr: "الصور",
      fixAr: "لم تُرجِع واجهة جوجل عدد الصور — تأكد من رفع 5 صور حقيقية على الأقل في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.photos,
    });
  } else if (photoCount === 0) {
    items.push({
      key: "photos",
      status: "missing",
      labelAr: "الصور",
      fixAr: "أضف 5 صور حقيقية على الأقل (الواجهة، الداخل، المنتجات أو الخدمات) لرفع معدل النقر.",
      weight: LISTING_SCORE_WEIGHTS.photos,
    });
  } else if (photoCount < 5) {
    items.push({
      key: "photos",
      status: "warn",
      labelAr: "الصور",
      fixAr: `يوجد ${photoCount} صور فقط — أضف صوراً إضافية للوصول إلى 5 صور عالية الجودة على الأقل.`,
      weight: LISTING_SCORE_WEIGHTS.photos,
    });
  } else {
    items.push({
      key: "photos",
      status: "ok",
      labelAr: "الصور",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.photos,
    });
  }

  // 6. Rating
  if (place.rating === undefined) {
    items.push({
      key: "rating",
      status: "unknown",
      labelAr: "التقييم العام",
      fixAr: "لم تُرجِع واجهة جوجل التقييم العام — تحقّق من التقييمات الظاهرة على خرائط جوجل.",
      weight: LISTING_SCORE_WEIGHTS.rating,
    });
  } else if (place.rating === null || !Number.isFinite(place.rating) || place.rating <= 0) {
    items.push({
      key: "rating",
      status: "missing",
      labelAr: "التقييم العام",
      fixAr: "لا يوجد تقييم بعد — شارك رابط التقييم مع عملائك الراضين لجمع أول التقييمات.",
      weight: LISTING_SCORE_WEIGHTS.rating,
    });
  } else if (place.rating < 4.0) {
    items.push({
      key: "rating",
      status: "warn",
      labelAr: "التقييم العام",
      fixAr: `التقييم الحالي (${place.rating.toFixed(1)}) أقل من 4.0 — عالج شكاوى العملاء وحفّز العملاء الراضين على التقييم.`,
      weight: LISTING_SCORE_WEIGHTS.rating,
    });
  } else {
    items.push({
      key: "rating",
      status: "ok",
      labelAr: "التقييم العام",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.rating,
    });
  }

  // 7. Review Count
  if (place.ratingsTotal === undefined) {
    items.push({
      key: "reviews",
      status: "unknown",
      labelAr: "عدد التقييمات",
      fixAr: "لم تُرجِع واجهة جوجل عدد التقييمات — راجع صفحة التقييمات على خرائط جوجل.",
      weight: LISTING_SCORE_WEIGHTS.reviews,
    });
  } else if (place.ratingsTotal === null || !Number.isFinite(place.ratingsTotal) || place.ratingsTotal <= 0) {
    items.push({
      key: "reviews",
      status: "missing",
      labelAr: "عدد التقييمات",
      fixAr: "لا توجد تقييمات مسجّلة — ابدأ بدعوة عملائك بعد كل زيارة لجمع تقييمات حقيقية.",
      weight: LISTING_SCORE_WEIGHTS.reviews,
    });
  } else if (place.ratingsTotal < 15) {
    items.push({
      key: "reviews",
      status: "warn",
      labelAr: "عدد التقييمات",
      fixAr: `عدد التقييمات (${place.ratingsTotal}) قليل — استهدف 15 تقييماً حقيقياً على الأقل لتعزيز الثقة والظهور.`,
      weight: LISTING_SCORE_WEIGHTS.reviews,
    });
  } else {
    items.push({
      key: "reviews",
      status: "ok",
      labelAr: "عدد التقييمات",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.reviews,
    });
  }

  // 8. Types / Categories
  if (place.types === undefined) {
    items.push({
      key: "types",
      status: "unknown",
      labelAr: "التصنيفات",
      fixAr: "لم تُرجِع واجهة جوجل تصنيفات النشاط — تحقّق من التصنيف الأساسي والثانوي في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.types,
    });
  } else if (!Array.isArray(place.types) || place.types.length === 0) {
    items.push({
      key: "types",
      status: "missing",
      labelAr: "التصنيفات",
      fixAr: "حدّد تصنيفاً أساسياً دقيقاً وأضف تصنيفات ثانوية مناسبة لنشاطك في جوجل بيزنس.",
      weight: LISTING_SCORE_WEIGHTS.types,
    });
  } else {
    const specificTypes = place.types.filter((t) => !GENERIC_PLACE_TYPES.has(String(t || "").toLowerCase()));
    if (specificTypes.length === 0) {
      items.push({
        key: "types",
        status: "warn",
        labelAr: "التصنيفات",
        fixAr: "التصنيف المسجّل عام جداً — حدّد تصنيفاً أساسياً وثانوياً أدق يعكس نشاطك الفعلي.",
        weight: LISTING_SCORE_WEIGHTS.types,
      });
    } else {
      items.push({
        key: "types",
        status: "ok",
        labelAr: "التصنيفات",
        fixAr: "",
        weight: LISTING_SCORE_WEIGHTS.types,
      });
    }
  }

  // 9. Description
  if (place.description === undefined) {
    items.push({
      key: "description",
      status: "unknown",
      labelAr: "وصف المنشأة",
      fixAr: "لم تُرجِع واجهة جوجل وصف المنشأة — تحقّق يدوياً من وجود وصف واضح (150–750 حرفاً) في ملفك التجاري.",
      weight: LISTING_SCORE_WEIGHTS.description,
    });
  } else if (!String(place.description || "").trim()) {
    items.push({
      key: "description",
      status: "missing",
      labelAr: "وصف المنشأة",
      fixAr: "أضف وصفاً تعريفياً واضحاً يشرح خدماتك الأساسية والحي في ملف جوجل بيزنس.",
      weight: LISTING_SCORE_WEIGHTS.description,
    });
  } else if (place.description.trim().length < 40) {
    items.push({
      key: "description",
      status: "warn",
      labelAr: "وصف المنشأة",
      fixAr: "وصف المنشأة قصير جداً — وسّعه ليشمل خدماتك الرئيسية والمدينة بشكل طبيعي.",
      weight: LISTING_SCORE_WEIGHTS.description,
    });
  } else {
    items.push({
      key: "description",
      status: "ok",
      labelAr: "وصف المنشأة",
      fixAr: "",
      weight: LISTING_SCORE_WEIGHTS.description,
    });
  }

  // Score calculation: unknown fields are excluded from denominator (never 0, never guessed).
  let earnedWeight = 0;
  let knownWeight = 0;
  for (const item of items) {
    if (item.status === "unknown") continue;
    knownWeight += item.weight;
    if (item.status === "ok") earnedWeight += item.weight;
    else if (item.status === "warn") earnedWeight += item.weight * 0.5;
  }

  const score = knownWeight > 0 ? Math.round((earnedWeight / knownWeight) * 100) : 0;

  // Rank fixes: missing (highest weight first), then warn (highest weight first), then unknown, then ok.
  const rankedItems = [...items].sort((a, b) => {
    const rankDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (rankDiff !== 0) return rankDiff;
    return b.weight - a.weight;
  });

  return {
    score,
    items: rankedItems,
    weights: LISTING_SCORE_WEIGHTS,
    placeId: place.placeId,
    placeName: place.name,
    mapsUrl: place.mapsUrl,
  };
}

export async function scoreListingFromMapsUrl(
  mapsUrl: string
): Promise<{ result?: ListingScoreResult; error?: string }> {
  const resolved = await resolveMapsShareUrlToPlaceId(mapsUrl);
  if (resolved.error || !resolved.placeId) {
    return { error: resolved.error || "تعذّر قراءة بيانات الخرائط لهذا الرابط." };
  }

  const details = await fetchLivePlaceDetails(resolved.placeId);
  if (!details) {
    return {
      error: "تعذّر جلب تفاصيل المنشأة من خرائط جوجل حالياً. تأكد من تفعيل Places API ومفتاح الخادم.",
    };
  }

  return { result: scoreListingDetails(details) };
}
