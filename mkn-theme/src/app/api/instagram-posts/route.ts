import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  cancelIgPost,
  fetchIgConnection,
  finalizeInstagramVideoUpload,
  type IgMediaType,
  instagramGallery,
  listScheduledIgPosts,
  prepareInstagramVideoUpload,
  scheduleIgPost,
  uploadInstagramImage,
} from "@/lib/mken/instagram-publish";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "googleMaps");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const [connection, listed, gallery] = await Promise.all([
    fetchIgConnection(scope.slug),
    listScheduledIgPosts(scope.slug),
    instagramGallery(scope.slug),
  ]);
  if (listed.error) {
    return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    connection,
    posts: listed.posts || [],
    gallery,
  });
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
    id?: string;
    mediaType?: IgMediaType;
    caption?: string;
    imageUrls?: string[];
    imageDataUrl?: string;
    videoUrl?: string;
    coverUrl?: string;
    shareToFeed?: boolean;
    fileSize?: number;
    mimeType?: string;
    durationSeconds?: number;
    path?: string;
    publishAt?: string;
    alsoFacebook?: boolean;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "الطلب غير صالح" }, { status: 400 });
  }

  if (body.action === "upload") {
    const uploaded = await uploadInstagramImage(scope.slug, body.imageDataUrl || "");
    if (uploaded.error || !uploaded.url) {
      return NextResponse.json({ success: false, message: uploaded.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, url: uploaded.url });
  }

  if (body.action === "prepare-video-upload") {
    const prepared = await prepareInstagramVideoUpload(scope.slug, {
      fileSize: body.fileSize,
      mimeType: body.mimeType,
      durationSeconds: body.durationSeconds,
    });
    if (prepared.error || !prepared.signedUrl || !prepared.path) {
      return NextResponse.json({ success: false, message: prepared.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      signedUrl: prepared.signedUrl,
      path: prepared.path,
    });
  }

  if (body.action === "finalize-video-upload") {
    const finalized = await finalizeInstagramVideoUpload(scope.slug, body.path || "");
    if (finalized.error || !finalized.url) {
      return NextResponse.json({ success: false, message: finalized.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      url: finalized.url,
      path: finalized.path,
      durationSeconds: finalized.durationSeconds,
      sizeBytes: finalized.sizeBytes,
    });
  }

  if (body.action === "cancel") {
    const result = await cancelIgPost(scope.slug, body.id || "");
    if (result.error || !result.post) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, post: result.post });
  }

  if (body.action === "refresh") {
    const connection = await fetchIgConnection(scope.slug);
    return NextResponse.json({ success: true, connection });
  }

  if (body.action === "schedule") {
    const result = await scheduleIgPost({
      slug: scope.slug,
      mediaType: body.mediaType,
      caption: body.caption || "",
      imageUrls: Array.isArray(body.imageUrls) ? body.imageUrls : [],
      videoUrl: body.videoUrl,
      coverUrl: body.coverUrl,
      shareToFeed: body.shareToFeed !== false,
      publishAt: body.publishAt || new Date().toISOString(),
      alsoFacebook: body.alsoFacebook !== false,
    });
    if (result.error && !result.post) {
      return NextResponse.json({ success: false, message: result.error }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      post: result.post,
      publishedNow: result.publishedNow,
      processing: result.processing,
      message: result.error,
    });
  }

  return NextResponse.json({ success: false, message: "إجراء غير معروف" }, { status: 400 });
}
