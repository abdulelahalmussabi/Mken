import { brandIconPath, isUsableLogoSrc } from "@/lib/mken/logo-crop";

export type TenantHealthSeverity = "error" | "warn";

export interface TenantHealthFinding {
  code:
    | "disallowed_image_host"
    | "placeholder_images"
    | "unlicensed_medical_service";
  severity: TenantHealthSeverity;
  field: string;
  value: string;
  messageAr: string;
}

const DISALLOWED_IMAGE_HOST_PATTERNS = [
  /(?:^|\.)googleusercontent\.com$/i,
  /(?:^|\.)unsplash\.com$/i,
  /(?:^|\.)imgix\.net$/i,
  /imgix/i,
];

/**
 * Returns true if the URL points to a disallowed or unreliable external image host
 * (googleusercontent.com, images.unsplash.com, imgix sandbox, etc.).
 */
export function isDisallowedExternalImageHost(url: string | undefined | null): boolean {
  const trimmed = String(url || "").trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return DISALLOWED_IMAGE_HOST_PATTERNS.some((re) => re.test(host));
  } catch {
    return /googleusercontent\.com|images\.unsplash\.com|imgix/i.test(trimmed);
  }
}

/**
 * Resolves a safe og:image URL. Never uses googleusercontent.com, images.unsplash.com,
 * imgix, inline data: URLs, or SVG files (unsupported by social crawlers) as og:image;
 * falls back to the tenant brand logo route or platform icon.
 */
export function resolveSafeOgImage(
  heroImage: string | undefined | null,
  logo: string | undefined | null,
  slug: string,
  platformIcon: string
): string {
  const hero = String(heroImage || "").trim();
  if (
    hero &&
    !hero.startsWith("data:") &&
    !/\.svg(?:$|[?#])/i.test(hero) &&
    !isDisallowedExternalImageHost(hero) &&
    (hero.startsWith("/") || /^https?:\/\//i.test(hero))
  ) {
    return hero;
  }
  if (isUsableLogoSrc(logo)) {
    return brandIconPath(slug);
  }
  return platformIcon;
}

/**
 * Validates that a tenant has both a real numeric rating (1.0–5.0) and a real
 * positive review count (never placeholder text like "تقييمات جوجل" with no number).
 */
export function hasVerifiedRating(
  rating?: string | number | null,
  reviewsCount?: string | number | null
): { valid: boolean; ratingNum: number | null; countNum: number | null } {
  let ratingNum: number | null = null;
  if (typeof rating === "number" && Number.isFinite(rating) && rating >= 1 && rating <= 5) {
    ratingNum = Math.round(rating * 10) / 10;
  } else if (typeof rating === "string" && rating.trim()) {
    const match = rating.trim().match(/^\d+(?:\.\d+)?/);
    const parsed = match ? Number(match[0]) : NaN;
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
      ratingNum = Math.round(parsed * 10) / 10;
    }
  }

  let countNum: number | null = null;
  if (typeof reviewsCount === "number" && Number.isFinite(reviewsCount) && reviewsCount > 0) {
    countNum = Math.round(reviewsCount);
  } else if (typeof reviewsCount === "string" && reviewsCount.trim()) {
    const digits = reviewsCount.replace(/[^\d]/g, "");
    const parsed = digits ? parseInt(digits, 10) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      countNum = parsed;
    }
  }

  return {
    valid: ratingNum !== null && countNum !== null && countNum > 0,
    ratingNum,
    countNum,
  };
}

/**
 * Per-tenant allowlist of licensed medical services.
 * For `rewa`, only physical therapy (العلاج الطبيعي) and clinical nutrition (التغذية) are licensed.
 */
export const TENANT_ALLOWED_MEDICAL_SERVICES: Record<
  string,
  { ids: readonly string[]; keywords: readonly string[] }
> = {
  rewa: {
    ids: ["rewa-physio", "rewa-nutritionist"],
    keywords: ["العلاج الطبيعي", "علاج طبيعي", "التغذية", "تغذية"],
  },
};

const MEDICAL_SERVICE_DETECTOR_RE =
  /أسنان|اسنان|عيادة\s*(?:ال)?أطفال|طب\s*(?:ال)?أطفال|نساء\s*وولادة|ولادة|طوارئ|حجامة|سرطان|إدمان|ادمان|جلطات|أزمات نفسية|نفسي|طب عام|طب بديل|طب تكميلي|عيادة|طبيب|مجمع طبي|dental|pediatric|obgyn|emergency|clinic|doctor|hijama|therapy|rehab|medical|psych/i;

export interface HealthAuditServiceInput {
  id: string;
  title?: string;
  name?: string;
  category?: string;
  description?: string;
  enabled?: boolean;
  hidden?: boolean;
  image?: string;
  heroImage?: string;
}

export interface TenantHealthInput {
  slug: string;
  heroImage?: string;
  ogImage?: string;
  imagesArePlaceholders?: boolean;
  services?: HealthAuditServiceInput[];
  galleryImages?: string[];
  adImages?: string[];
  allowedMedicalServiceIds?: readonly string[];
}

export function auditLicensedMedicalServices(
  slug: string,
  services: HealthAuditServiceInput[],
  overrideAllowedIds?: readonly string[]
): TenantHealthFinding[] {
  const key = slug.trim().toLowerCase();
  const policy = TENANT_ALLOWED_MEDICAL_SERVICES[key];
  const allowedIds = new Set(
    (overrideAllowedIds ?? policy?.ids ?? []).map((id) => id.trim().toLowerCase())
  );
  const allowedKeywords = policy?.keywords ?? [];
  if (allowedIds.size === 0 && allowedKeywords.length === 0) return [];

  const findings: TenantHealthFinding[] = [];
  for (const svc of services) {
    if (svc.enabled === false || svc.hidden === true) continue;
    const id = String(svc.id || "").trim().toLowerCase();
    const title = String(svc.title || svc.name || "").trim();
    const category = String(svc.category || "").trim();
    const blob = `${id} ${title} ${category}`;

    if (!MEDICAL_SERVICE_DETECTOR_RE.test(blob)) continue;

    const isAllowedById = id && allowedIds.has(id);
    const isAllowedByKeyword =
      allowedKeywords.length > 0 &&
      allowedKeywords.some((kw) => title.includes(kw)) &&
      !/أسنان|اسنان|أطفال|اطفال|نساء\s*وولادة|طوارئ|حجامة|سرطان|إدمان|جلطات|نفسي/i.test(title);

    if (!isAllowedById && !isAllowedByKeyword) {
      findings.push({
        code: "unlicensed_medical_service",
        severity: "error",
        field: `services.${svc.id}`,
        value: title || svc.id,
        messageAr: `الخدمة الطبية «${title || svc.id}» خارج قائمة الخدمات المرخّصة للمنشأة (${key}).`,
      });
    }
  }

  return findings;
}

export function auditTenantHealth(input: TenantHealthInput): TenantHealthFinding[] {
  const findings: TenantHealthFinding[] = [];

  const checkUrl = (field: string, url?: string) => {
    if (!url) return;
    if (isDisallowedExternalImageHost(url)) {
      findings.push({
        code: "disallowed_image_host",
        severity: "warn",
        field,
        value: url,
        messageAr: `الصورة في ${field} تستخدم مضيفاً خارجياً غير معتمد (googleusercontent/unsplash/imgix) — استبدلها بصورة مستضافة للمنشأة.`,
      });
    }
  };

  checkUrl("heroImage", input.heroImage);
  checkUrl("ogImage", input.ogImage);

  for (const svc of input.services || []) {
    if (svc.enabled === false || svc.hidden === true) continue;
    checkUrl(`services.${svc.id}`, svc.image || svc.heroImage);
  }
  for (let i = 0; i < (input.galleryImages || []).length; i++) {
    checkUrl(`gallery[${i}]`, input.galleryImages![i]);
  }
  for (let i = 0; i < (input.adImages || []).length; i++) {
    checkUrl(`ads[${i}]`, input.adImages![i]);
  }

  if (input.imagesArePlaceholders === true) {
    findings.push({
      code: "placeholder_images",
      severity: "warn",
      field: "imagesArePlaceholders",
      value: "true",
      messageAr: "المنشأة تستخدم صوراً مؤقتة (placeholder) — يجب استبدالها بصور حقيقية للمنشأة لاحقاً.",
    });
  }

  findings.push(
    ...auditLicensedMedicalServices(
      input.slug,
      input.services || [],
      input.allowedMedicalServiceIds
    )
  );

  return findings;
}
