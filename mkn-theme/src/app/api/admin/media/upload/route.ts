import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { canEditClient, readAdminSession } from "@/lib/auth/session";
import { OPERATOR_FORBIDDEN_MESSAGE } from "@/lib/auth/operator-scope";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  CLIENT_MEDIA_BUCKET,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  extensionForMediaMime,
  isAllowedImageMime,
  isAllowedVideoMime,
} from "@/lib/mken/media-upload";
import { getServiceRoleDb, isPlatformSlug } from "@/lib/mken/tenant";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VALID_SLOTS = new Set([
  "hero",
  "hero-poster",
  "hero-video",
  "hero-video-mobile",
  "gallery",
  "service",
  "team",
  "partner",
  "media",
]);

function matchesMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  switch (mime) {
    case "image/jpeg":
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case "image/png":
      return (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case "image/webp":
      return (
        buf.subarray(0, 4).toString("ascii") === "RIFF" &&
        buf.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "video/mp4":
      return buf.subarray(4, 8).toString("ascii") === "ftyp";
    case "video/webm":
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    default:
      return false;
  }
}

export async function POST(request: Request) {
  const session = await readAdminSession();
  if (!session) {
    return NextResponse.json(
      { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
      { status: 401 }
    );
  }
  if (session.access === "sales") {
    return NextResponse.json(
      { success: false, message: "غير مصرح برفع الوسائط لهذه الصلاحية" },
      { status: 403 }
    );
  }

  const bound = await resolveBoundTenant(request);
  if (bound && session.role === "operator") {
    return NextResponse.json(
      { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
      { status: 403 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, message: "صيغة الطلب غير صالحة (multipart/form-data مطلوبة)" },
      { status: 400 }
    );
  }

  const urlClient = new URL(request.url).searchParams.get("client") || "";
  const formClient = typeof formData.get("client") === "string" ? String(formData.get("client")) : "";
  const requestedSlug = canonicalTenantSlug(bound || formClient || urlClient);

  const targetSlug =
    session.role === "client"
      ? canonicalTenantSlug(session.clientSlug || "")
      : requestedSlug;

  if (
    !targetSlug ||
    isPlatformSlug(targetSlug) ||
    targetSlug.startsWith("_") ||
    !/^[a-z0-9][a-z0-9-]{0,62}$/.test(targetSlug)
  ) {
    return NextResponse.json(
      { success: false, message: "اختر المنشأة أولاً بمعرّف صالح" },
      { status: 400 }
    );
  }

  if (bound && canonicalTenantSlug(bound) !== targetSlug) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  if (!canEditClient(session, targetSlug)) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    return NextResponse.json({ success: false, message: "الملف مطلوب" }, { status: 400 });
  }

  const mime = (fileEntry.type || "").trim().toLowerCase();
  const isImage = isAllowedImageMime(mime);
  const isVideo = isAllowedVideoMime(mime);
  const ext = extensionForMediaMime(mime);

  if ((!isImage && !isVideo) || !ext) {
    return NextResponse.json(
      {
        success: false,
        message: "نوع الملف غير مدعوم. المسموح للصور: JPEG/PNG/WebP وللفيديو: MP4/WebM",
      },
      { status: 400 }
    );
  }

  const requestedKind =
    typeof formData.get("kind") === "string"
      ? String(formData.get("kind")).trim().toLowerCase()
      : "auto";

  if (requestedKind === "image" && !isImage) {
    return NextResponse.json(
      { success: false, message: "يرجى اختيار صورة (JPEG أو PNG أو WebP)" },
      { status: 400 }
    );
  }
  if (requestedKind === "video" && !isVideo) {
    return NextResponse.json(
      { success: false, message: "يرجى اختيار فيديو (MP4 أو WebM)" },
      { status: 400 }
    );
  }

  const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  if (fileEntry.size <= 0) {
    return NextResponse.json({ success: false, message: "الملف فارغ" }, { status: 400 });
  }
  if (fileEntry.size > maxBytes) {
    return NextResponse.json(
      {
        success: false,
        message: isImage
          ? "حجم الصورة يتجاوز الحد الأقصى المسموح (10 ميجابايت)"
          : "حجم الفيديو يتجاوز الحد الأقصى المسموح (50 ميجابايت)",
      },
      { status: 413 }
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());
  if (buffer.length > maxBytes) {
    return NextResponse.json(
      { success: false, message: "حجم الملف يتجاوز الحد المسموح" },
      { status: 413 }
    );
  }
  if (!matchesMagicBytes(buffer, mime)) {
    return NextResponse.json(
      { success: false, message: "محتوى الملف لا يطابق نوعه المصرّح به" },
      { status: 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "تخزين الوسائط غير مهيأ على الخادم" },
      { status: 503 }
    );
  }

  const rawSlot =
    typeof formData.get("slot") === "string"
      ? String(formData.get("slot")).trim().toLowerCase()
      : "media";
  const slot = VALID_SLOTS.has(rawSlot) ? rawSlot : "media";
  const filename = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
  const objectPath = `${targetSlug}/${slot}/${filename}`;

  const { error: uploadError } = await db.storage
    .from(CLIENT_MEDIA_BUCKET)
    .upload(objectPath, buffer, {
      contentType: mime,
      upsert: false,
      cacheControl: "31536000",
    });

  if (uploadError) {
    const missingBucket = /bucket.*not found/i.test(uploadError.message || "");
    return NextResponse.json(
      {
        success: false,
        message: missingBucket
          ? `حاوية التخزين (${CLIENT_MEDIA_BUCKET}) غير موجودة بعد؛ طبّق الترحيل أولاً.`
          : `تعذّر رفع الملف: ${uploadError.message}`,
      },
      { status: missingBucket ? 503 : 500 }
    );
  }

  const { data: publicData } = db.storage
    .from(CLIENT_MEDIA_BUCKET)
    .getPublicUrl(objectPath);

  const publicUrl = (publicData?.publicUrl || "").trim();
  if (!publicUrl.startsWith("https://")) {
    return NextResponse.json(
      { success: false, message: "تعذّر توليد رابط عام آمن للملف المرفوع" },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    url: publicUrl,
    path: objectPath,
    mimeType: mime,
    size: buffer.length,
    kind: isImage ? "image" : "video",
  });
}
