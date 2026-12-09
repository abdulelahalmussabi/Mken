import { NextResponse } from "next/server";
import { readAdminSession } from "@/lib/auth/session";
import {
  canAccessPlatformLogoAdmin,
  extractSupabaseBucketFromUrl,
  handleLogoToSvgPost,
  LOGO_STORAGE_BUCKET,
  MAX_LOGO_SVG_OUTPUT_BYTES,
  sanitizeLogoSvg,
} from "@/lib/mken/logo-to-svg-core.mjs";
import {
  canonicalTenantSlug,
  fetchPlatformBrand,
  fetchTenantRow,
  getServiceRoleDb,
  getTenantDb,
  isPlatformSlug,
  updateTenant,
  upsertPlatformLogo,
} from "@/lib/mken/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function ensureLogoBucket(
  db: NonNullable<ReturnType<typeof getServiceRoleDb>>,
  bucket: string
): Promise<string | undefined> {
  const { data } = await db.storage.getBucket(bucket);
  if (data?.id) {
    if (!data.public) {
      await db.storage.updateBucket(bucket, { public: true });
    }
    return undefined;
  }
  const created = await db.storage.createBucket(bucket, {
    public: true,
    fileSizeLimit: MAX_LOGO_SVG_OUTPUT_BYTES,
    allowedMimeTypes: ["image/svg+xml", "image/png", "image/jpeg", "image/webp"],
  });
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    return `تعذّر تجهيز مخزن الشعارات: ${created.error.message}`;
  }
  return undefined;
}

export async function POST(request: Request) {
  const result = await handleLogoToSvgPost(request, {
    readSession: readAdminSession,
  });
  return NextResponse.json(result.body, { status: result.status });
}

export async function PUT(request: Request) {
  const session = await readAdminSession();
  if (!session) {
    return NextResponse.json(
      { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
      { status: 401 }
    );
  }
  if (!canAccessPlatformLogoAdmin(session)) {
    return NextResponse.json(
      { success: false, message: "غير مصرح — هذه الميزة لمدير المنصة فقط" },
      { status: 403 }
    );
  }

  let body: { svg?: unknown; target?: unknown; clientSlug?: unknown };
  try {
    body = (await request.json()) as { svg?: unknown; target?: unknown; clientSlug?: unknown };
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }

  const rawSvg = typeof body.svg === "string" ? body.svg : "";
  const sanitizedSvg = sanitizeLogoSvg(rawSvg);
  if (!sanitizedSvg) {
    return NextResponse.json(
      { success: false, message: "محتوى SVG غير صالح أو غير آمن" },
      { status: 400 }
    );
  }

  const svgBytes = Buffer.from(sanitizedSvg, "utf8");
  if (svgBytes.length > MAX_LOGO_SVG_OUTPUT_BYTES) {
    return NextResponse.json(
      { success: false, message: "حجم ملف SVG يتجاوز 2 ميغابايت" },
      { status: 413 }
    );
  }

  const target = body.target === "client" ? "client" : "platform";
  const clientSlug =
    target === "client" && typeof body.clientSlug === "string"
      ? canonicalTenantSlug(body.clientSlug)
      : "";
  if (target === "client" && (!clientSlug || isPlatformSlug(clientSlug))) {
    return NextResponse.json({ success: false, message: "معرّف المنشأة غير صالح" }, { status: 400 });
  }

  const db = getServiceRoleDb() || getTenantDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "مخزن Supabase غير مهيأ على الخادم" },
      { status: 500 }
    );
  }

  // Reuse the same Supabase Storage bucket if the current logo already lives in Storage.
  let currentLogoUrl = "";
  if (target === "client") {
    const row = await fetchTenantRow(clientSlug);
    currentLogoUrl = typeof row?.config_data?.brand?.logo === "string" ? row.config_data.brand.logo : "";
  } else {
    const brand = await fetchPlatformBrand();
    currentLogoUrl = brand.logo || "";
  }

  const bucket = extractSupabaseBucketFromUrl(currentLogoUrl) || LOGO_STORAGE_BUCKET;
  const bucketError = await ensureLogoBucket(db, bucket);
  if (bucketError) {
    return NextResponse.json({ success: false, message: bucketError }, { status: 500 });
  }

  const folder = target === "client" ? clientSlug : "platform";
  const filePath = `${folder}/logo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.svg`;
  const uploaded = await db.storage.from(bucket).upload(filePath, svgBytes, {
    contentType: "image/svg+xml",
    upsert: true,
    cacheControl: "3600",
  });
  if (uploaded.error) {
    return NextResponse.json(
      { success: false, message: `تعذّر رفع شعار SVG: ${uploaded.error.message}` },
      { status: 500 }
    );
  }

  const { data } = db.storage.from(bucket).getPublicUrl(filePath);
  const publicUrl = data?.publicUrl;
  if (!publicUrl) {
    return NextResponse.json(
      { success: false, message: "تعذّر الحصول على رابط الشعار بعد الرفع" },
      { status: 500 }
    );
  }

  if (target === "client") {
    const updated = await updateTenant(clientSlug, { logo: publicUrl });
    if (updated.error || !updated.client) {
      return NextResponse.json(
        { success: false, message: updated.error || "تعذّر حفظ رابط شعار المنشأة" },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: true, logo: publicUrl, url: publicUrl });
  }

  const updated = await upsertPlatformLogo(publicUrl);
  if (updated.error) {
    return NextResponse.json({ success: false, message: updated.error }, { status: 400 });
  }
  return NextResponse.json({ success: true, logo: updated.logo ?? publicUrl, url: publicUrl });
}
