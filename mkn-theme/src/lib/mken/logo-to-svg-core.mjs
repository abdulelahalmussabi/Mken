import DOMPurify from "isomorphic-dompurify";
import { optimize } from "svgo";
import vtracer from "@visioncortex/vtracer";

export const MAX_LOGO_SVG_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_LOGO_SVG_OUTPUT_BYTES = 2 * 1024 * 1024;
export const MAX_LOGO_SVG_DIMENSION = 1024;
export const LOGO_STORAGE_BUCKET = "mken-brand-logos";
export const CLIENT_SLUG_REGEX = /^[a-z0-9-]{1,63}$/;

export const ALLOWED_RASTER_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);

/**
 * Platform-admin-only RBAC guard (modeled after `canAccessQueueStaffAdmin`).
 * Rejects unauthenticated callers, queue staff (counter_agent / receptionist),
 * sales-only staff, and tenant (`client`) users.
 */
export function canAccessPlatformLogoAdmin(session) {
  if (!session || typeof session !== "object") return false;
  if (session.access === "sales") return false;
  if (session.queueRole === "counter_agent" || session.queueRole === "receptionist") {
    return false;
  }
  return session.role === "super";
}

export function isValidClientSlug(slug) {
  return typeof slug === "string" && CLIENT_SLUG_REGEX.test(slug);
}

/**
 * Inspect magic bytes to verify PNG, JPEG, or WebP regardless of client MIME header.
 */
export function detectRasterMime(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Returns true if a CSS/paint attribute value contains `@import` or any `url(...)`
 * referencing anything other than an internal `#fragment`.
 */
export function hasUnsafeCssReference(value) {
  if (typeof value !== "string" || !value) return false;
  if (/@import\b/i.test(value)) return true;

  const urlRe = /url\s*\(\s*([^)]*)\)/gi;
  let match;
  while ((match = urlRe.exec(value)) !== null) {
    const inner = match[1].trim().replace(/^['"]|['"]$/g, "").trim();
    if (!inner.startsWith("#")) {
      return true;
    }
  }
  return false;
}

let purifyHookRegistered = false;

function ensurePurifyHook() {
  if (purifyHookRegistered) return;
  purifyHookRegistered = true;

  DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
    const attrName = String(data.attrName || "").trim().toLowerCase();
    if (attrName.startsWith("on")) {
      data.keepAttr = false;
      return;
    }
    if (attrName === "href" || attrName === "xlink:href") {
      const value = String(data.attrValue || "").trim();
      // Only allow internal fragment references (e.g. #grad1); block external URLs and protocols.
      if (!value.startsWith("#")) {
        data.keepAttr = false;
      }
      return;
    }
    if (attrName === "style" || attrName === "fill" || attrName === "stroke") {
      if (hasUnsafeCssReference(String(data.attrValue || ""))) {
        data.keepAttr = false;
      }
    }
  });
}

function stripForbiddenSvgConstructs(svg) {
  return svg
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<style\b[^>]*\/?>/gi, "")
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<foreignObject\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*(?!#)[^"]*"|'\s*(?!#)[^']*')/gi, "")
    .replace(
      /\s+(?:style|fill|stroke)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (full, dbl, sgl) => (hasUnsafeCssReference(dbl ?? sgl ?? "") ? "" : full)
    );
}

export function hasUnsafeSvgContent(svg) {
  if (typeof svg !== "string") return true;
  if (/<script\b/i.test(svg)) return true;
  if (/<style\b/i.test(svg)) return true;
  if (/<foreignObject\b/i.test(svg)) return true;
  if (/\son[a-z0-9_-]+\s*=/i.test(svg)) return true;
  if (/\s(?:xlink:)?href\s*=\s*(?:"\s*(?!#)[^"]*"|'\s*(?!#)[^']*')/i.test(svg)) return true;

  const paintAttrRe = /\s(?:style|fill|stroke)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match;
  while ((match = paintAttrRe.exec(svg)) !== null) {
    if (hasUnsafeCssReference(match[1] ?? match[2] ?? "")) {
      return true;
    }
  }
  return false;
}

/**
 * Sanitize an SVG string with DOMPurify (svg + svgFilters profiles) and enforce
 * strict removal of <script>, <style>, <foreignObject>, on* attributes,
 * external hrefs, and external url(...) / @import in style/fill/stroke.
 */
export function sanitizeLogoSvg(rawSvg) {
  if (typeof rawSvg !== "string" || !rawSvg.trim()) {
    return "";
  }
  ensurePurifyHook();

  const purified = DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: [
      "script",
      "style",
      "foreignObject",
      "foreignobject",
      "iframe",
      "object",
      "embed",
      "audio",
      "video",
      "link",
      "meta",
    ],
  });

  const hardened = stripForbiddenSvgConstructs(String(purified || "")).trim();
  if (!hardened || !/<svg\b/i.test(hardened) || hasUnsafeSvgContent(hardened)) {
    return "";
  }
  return hardened;
}

async function tryResizeWithSharp(buffer) {
  try {
    const mod = await import("sharp");
    const sharpFn = mod.default || mod;
    if (typeof sharpFn !== "function") return buffer;
    return await sharpFn(buffer)
      .resize({
        width: MAX_LOGO_SVG_DIMENSION,
        height: MAX_LOGO_SVG_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch {
    return buffer;
  }
}

/**
 * Resize raster logo (max 1024px via sharp if available), vectorize in color mode
 * via @visioncortex/vtracer Wasm, sanitize with DOMPurify, and shrink with SVGO.
 */
export async function convertRasterLogoToSvg(inputBuffer) {
  const buffer = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);
  if (buffer.length === 0) {
    throw new Error("ملف الصورة فارغ");
  }
  if (buffer.length > MAX_LOGO_SVG_INPUT_BYTES) {
    throw new Error("حجم الملف يتجاوز الحد المسموح (2 ميغابايت)");
  }

  const detectedMime = detectRasterMime(buffer);
  if (!detectedMime || !ALLOWED_RASTER_MIMES.has(detectedMime)) {
    throw new Error("صيغة الملف غير مدعومة. استخدم PNG أو JPG أو WebP فقط.");
  }

  const prepared = await tryResizeWithSharp(buffer);

  const rawSvg = vtracer.convertBuffer(prepared, {
    clustering: "color-cluster",
    filterSpeckle: 4,
    colorPrecision: 6,
    mode: "spline",
  });

  const sanitized = sanitizeLogoSvg(rawSvg);
  if (!sanitized) {
    throw new Error("تعذّر إنتاج ملف SVG آمن من هذه الصورة");
  }

  let finalSvg = sanitized;
  try {
    const optimized = optimize(sanitized, { multipass: true });
    if (optimized && typeof optimized.data === "string" && optimized.data.trim()) {
      const rechecked = sanitizeLogoSvg(optimized.data);
      if (rechecked) {
        finalSvg = rechecked;
      }
    }
  } catch {
    // Keep the already-sanitized SVG if SVGO fails on an edge case.
  }

  return finalSvg;
}

/**
 * Pure request handler for POST /api/admin/logo-to-svg (injectable for unit tests).
 */
export async function handleLogoToSvgPost(request, deps = {}) {
  const readSession = deps.readSession;
  const convertFn = deps.convertFn || convertRasterLogoToSvg;

  const session = typeof readSession === "function" ? await readSession() : null;
  if (!session) {
    return {
      status: 401,
      body: { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
    };
  }
  if (!canAccessPlatformLogoAdmin(session)) {
    return {
      status: 403,
      body: { success: false, message: "غير مصرح — هذه الميزة لمدير المنصة فقط" },
    };
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return {
      status: 400,
      body: { success: false, message: "يرجى إرسال الصورة عبر multipart/form-data" },
    };
  }

  const file = formData.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
    return {
      status: 400,
      body: { success: false, message: "ملف الشعار مطلوب" },
    };
  }

  const declaredType = String(file.type || "").toLowerCase().trim();
  const normalizedType = declaredType === "image/jpg" ? "image/jpeg" : declaredType;
  if (normalizedType && !ALLOWED_RASTER_MIMES.has(normalizedType)) {
    return {
      status: 400,
      body: { success: false, message: "صيغة الملف غير مدعومة. استخدم PNG أو JPG أو WebP فقط." },
    };
  }

  if (typeof file.size === "number" && file.size > MAX_LOGO_SVG_INPUT_BYTES) {
    return {
      status: 413,
      body: { success: false, message: "حجم الملف يتجاوز 2 ميغابايت" },
    };
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length === 0) {
    return {
      status: 400,
      body: { success: false, message: "ملف الصورة فارغ" },
    };
  }

  if (buffer.length > MAX_LOGO_SVG_INPUT_BYTES) {
    return {
      status: 413,
      body: { success: false, message: "حجم الملف يتجاوز 2 ميغابايت" },
    };
  }

  const detectedMime = detectRasterMime(buffer);
  if (!detectedMime || !ALLOWED_RASTER_MIMES.has(detectedMime)) {
    return {
      status: 400,
      body: { success: false, message: "صيغة الملف غير مدعومة. استخدم PNG أو JPG أو WebP فقط." },
    };
  }

  try {
    const svg = await convertFn(buffer);
    return {
      status: 200,
      body: { success: true, svg },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "تعذّر تحويل الشعار إلى SVG";
    return {
      status: 422,
      body: { success: false, message },
    };
  }
}

/**
 * Pure request handler for PUT /api/admin/logo-to-svg (injectable for unit tests).
 * Always uses LOGO_STORAGE_BUCKET with upsert: false, validates clientSlug with
 * /^[a-z0-9-]{1,63}$/, and returns 404 when fetchTenantRow(clientSlug) is null.
 */
export async function handleLogoToSvgPut(request, deps = {}) {
  const {
    readSession,
    isPlatformSlug,
    fetchTenantRow,
    getStorageDb,
    updateTenantLogo,
    upsertPlatformLogo,
  } = deps;

  const session = typeof readSession === "function" ? await readSession() : null;
  if (!session) {
    return {
      status: 401,
      body: { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
    };
  }
  if (!canAccessPlatformLogoAdmin(session)) {
    return {
      status: 403,
      body: { success: false, message: "غير مصرح — هذه الميزة لمدير المنصة فقط" },
    };
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return {
      status: 400,
      body: { success: false, message: "طلب غير صالح" },
    };
  }

  const rawSvg = typeof body?.svg === "string" ? body.svg : "";
  const sanitizedSvg = sanitizeLogoSvg(rawSvg);
  if (!sanitizedSvg) {
    return {
      status: 400,
      body: { success: false, message: "محتوى SVG غير صالح أو غير آمن" },
    };
  }

  const svgBytes = Buffer.from(sanitizedSvg, "utf8");
  if (svgBytes.length > MAX_LOGO_SVG_OUTPUT_BYTES) {
    return {
      status: 413,
      body: { success: false, message: "حجم ملف SVG يتجاوز 2 ميغابايت" },
    };
  }

  const target = body?.target === "client" ? "client" : "platform";
  const clientSlug =
    target === "client" && typeof body?.clientSlug === "string"
      ? body.clientSlug.trim().toLowerCase()
      : "";

  if (target === "client") {
    if (
      !isValidClientSlug(clientSlug) ||
      (typeof isPlatformSlug === "function" && isPlatformSlug(clientSlug))
    ) {
      return {
        status: 400,
        body: { success: false, message: "معرّف المنشأة غير صالح" },
      };
    }

    const row = typeof fetchTenantRow === "function" ? await fetchTenantRow(clientSlug) : null;
    if (!row) {
      return {
        status: 404,
        body: { success: false, message: "المنشأة غير موجودة" },
      };
    }
  }

  const db = typeof getStorageDb === "function" ? getStorageDb() : null;
  if (!db) {
    return {
      status: 500,
      body: { success: false, message: "مخزن Supabase غير مهيأ على الخادم" },
    };
  }

  const { data: bucketData } = await db.storage.getBucket(LOGO_STORAGE_BUCKET);
  if (!bucketData?.id) {
    const created = await db.storage.createBucket(LOGO_STORAGE_BUCKET, {
      public: true,
      fileSizeLimit: MAX_LOGO_SVG_OUTPUT_BYTES,
      allowedMimeTypes: ["image/svg+xml", "image/png", "image/jpeg", "image/webp"],
    });
    if (created?.error && !/already exists|duplicate/i.test(created.error.message)) {
      return {
        status: 500,
        body: { success: false, message: `تعذّر تجهيز مخزن الشعارات: ${created.error.message}` },
      };
    }
  }

  const folder = target === "client" ? clientSlug : "platform";
  const filePath = `${folder}/logo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.svg`;
  const uploaded = await db.storage.from(LOGO_STORAGE_BUCKET).upload(filePath, svgBytes, {
    contentType: "image/svg+xml",
    upsert: false,
    cacheControl: "3600",
  });
  if (uploaded?.error) {
    return {
      status: 500,
      body: { success: false, message: `تعذّر رفع شعار SVG: ${uploaded.error.message}` },
    };
  }

  const { data } = db.storage.from(LOGO_STORAGE_BUCKET).getPublicUrl(filePath);
  const publicUrl = data?.publicUrl;
  if (!publicUrl) {
    return {
      status: 500,
      body: { success: false, message: "تعذّر الحصول على رابط الشعار بعد الرفع" },
    };
  }

  if (target === "client") {
    const updated = await updateTenantLogo(clientSlug, publicUrl);
    if (updated?.error || !updated?.client) {
      return {
        status: 500,
        body: { success: false, message: updated?.error || "تعذّر حفظ رابط شعار المنشأة" },
      };
    }
    return {
      status: 200,
      body: { success: true, logo: publicUrl, url: publicUrl },
    };
  }

  const updated = await upsertPlatformLogo(publicUrl);
  if (updated?.error) {
    return {
      status: 400,
      body: { success: false, message: updated.error },
    };
  }
  return {
    status: 200,
    body: { success: true, logo: updated?.logo ?? publicUrl, url: publicUrl },
  };
}
