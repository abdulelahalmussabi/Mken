const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670]/g;

const STOP_WORDS = new Set([
  "في",
  "من",
  "على",
  "الى",
  "عن",
  "مع",
  "هذا",
  "هذه",
  "التي",
  "الذي",
  "كل",
  "او",
  "ثم",
  "ان",
  "لا",
  "ما",
  "هو",
  "هي",
  "هم",
  "لكم",
  "لنا",
  "بكم",
  "معنا",
  "الان",
  "اليوم",
  "فقط",
  "جدا",
  "the",
  "and",
  "for",
  "with",
  "your",
  "our",
  "from",
  "this",
  "that",
]);

const OFFER_RE =
  /خصم|عرض|عروض|مجاني|مجاناً|باقة|باقات|تخفيض|سعر|أسعار|اسعار|ريال|%|وفّر|وفر|جديد|حصري|افتتاح|توصيل|حجز|استشارة|جلسة/;

const CTA_RE = /احجز|تواصل|اطلب|زرنا|اتصل|سجّل|سجل|راسلنا/;

function normalizeAr(value: string): string {
  return String(value || "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches the full city name on word boundaries without stripping "ال".
 * Allows common Arabic proclitics (و، ف، ب، ك، ل) attached to the city name
 * (e.g. "بالرياض", "والرياض", "للرياض" for "الرياض") while rejecting unrelated
 * substrings like "رياضي" for "الرياض" or "خبراء" for "الخبر".
 */
export function matchesCityInPost(text: string, city: string): boolean {
  const normCity = normalizeAr(city);
  if (!normCity) return false;
  const normText = normalizeAr(text);
  if (!normText) return false;

  const variants = [normCity];
  if (normCity.startsWith("ال") && normCity.length > 3) {
    // Arabic preposition "لـ" + "ال..." merges into "لل..." (e.g. "للرياض", "للخبر")
    variants.push(`لل${normCity.slice(2)}`);
  }

  const pattern = variants
    .map((v) => {
      const escaped = escapeRegex(v);
      return v.startsWith("لل")
        ? `(?:^|[\\s،,.!?:؛()\\[\\]"'«»\\-–—])${escaped}(?=$|[\\s،,.!?:؛()\\[\\]"'«»\\-–—])`
        : `(?:^|[\\s،,.!?:؛()\\[\\]"'«»\\-–—])(?:[وبفك])?${escaped}(?=$|[\\s،,.!?:؛()\\[\\]"'«»\\-–—])`;
    })
    .join("|");

  return new RegExp(pattern, "i").test(normText);
}

function extractTokens(text: string): string[] {
  const norm = normalizeAr(text);
  if (!norm) return [];
  return norm
    .replace(/[^\u0600-\u06FFa-z0-9]+/gi, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

function matchesService(normBody: string, serviceName: string): boolean {
  const normService = normalizeAr(serviceName);
  if (!normService) return false;
  if (normBody.includes(normService)) return true;
  const words = extractTokens(normService);
  if (!words.length) return false;
  return words.every((w) => normBody.includes(w));
}

export function postSeoScore(
  text: string,
  city: string,
  serviceName: string
): { score: number; notes: string[] } {
  const body = text.trim();
  if (!body) return { score: 0, notes: [] };

  const notes: string[] = [];
  const normBody = normalizeAr(body);
  let score = 5;

  // 1. Length: prefer 100–300 chars
  if (body.length >= 100 && body.length <= 300) {
    score += 25;
    notes.push("طول مثالي لمنشور خرائط جوجل (100–300 حرف)");
  } else if (body.length >= 80 && body.length < 100) {
    score += 12;
    notes.push("النص قصير قليلاً — استهدف 100 إلى 300 حرف");
  } else if (body.length > 300 && body.length <= 500) {
    score += 12;
    notes.push("اختصر النص قليلاً ليكون بين 100 و 300 حرف");
  } else if (body.length > 500) {
    score += 5;
    notes.push("اختصر النص ليظهر كاملاً على الخرائط");
  } else {
    notes.push("النص قصير جداً — أضف تفاصيل العرض والموقع (100–300 حرف)");
  }

  // 2. Offer or primary service in first 100 chars
  const first100 = body.slice(0, 100);
  const normFirst100 = normalizeAr(first100);
  const hasOfferEarly =
    OFFER_RE.test(first100) || (Boolean(serviceName.trim()) && matchesService(normFirst100, serviceName));
  if (hasOfferEarly) {
    score += 15;
    notes.push("العرض أو الخدمة واضحة في أول 100 حرف");
  } else {
    notes.push("ضع العرض أو الخدمة الرئيسية في أول 100 حرف لأن جوجل يقتطع ما بعدها");
  }

  // 3. City mention (exact word-boundary match, never strips "ال")
  if (city.trim()) {
    if (matchesCityInPost(body, city)) {
      score += 20;
      notes.push("المدينة مذكورة بشكل طبيعي");
    } else {
      notes.push(`أضف «${city}» بشكل طبيعي`);
    }
  } else {
    score += 10;
  }

  // 4. Service mention
  if (serviceName.trim()) {
    if (matchesService(normBody, serviceName)) {
      score += 15;
      notes.push("الخدمة مذكورة");
    } else {
      notes.push(`اذكر الخدمة «${serviceName}» بشكل طبيعي`);
    }
  } else {
    score += 10;
  }

  // 5. Call to action
  if (CTA_RE.test(body)) {
    score += 20;
    notes.push("حث على الإجراء موجود في النص");
  } else {
    notes.push("أضف فعل حجز أو تواصل");
  }

  // 6. Keyword stuffing penalty: penalize terms repeated more than twice
  const tokens = extractTokens(body);
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }

  const stuffedTerms: string[] = [];
  let penalty = 0;
  for (const [term, count] of counts.entries()) {
    if (count > 2) {
      stuffedTerms.push(term);
      penalty += (count - 2) * 12;
    }
  }

  if (stuffedTerms.length > 0) {
    score -= penalty;
    notes.push(
      `تجنّب تكرار الكلمات (${stuffedTerms.slice(0, 3).join("، ")}) أكثر من مرتين — حشو الكلمات يضر بالسيو المحلي`
    );
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), notes };
}
