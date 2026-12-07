"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { CalendarClock, Film, Image as ImageIcon, Images, Loader2, Send, Upload, X } from "lucide-react";
import { ADMIN_INPUT, useAdminTenant } from "@/components/AdminPageTabs";
import { useApp } from "@/context/AppContext";

type MediaType = "image" | "carousel" | "reel";

type IgPost = {
  id: string;
  mediaType?: MediaType;
  caption: string;
  imageUrls: string[];
  videoUrl?: string;
  coverUrl?: string;
  shareToFeed?: boolean;
  containerId?: string;
  alsoFacebook: boolean;
  status: string;
  publishAt: string;
  igMediaId: string;
  fbPostId: string;
  errorLog: string;
};

type Connection = {
  tokenReady: boolean;
  pageId: string;
  pageName: string;
  igUserId: string;
  igUsername: string;
  connected: boolean;
  blockers: string[];
};

const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MIN_VIDEO_SECONDS = 3;
const MAX_VIDEO_SECONDS = 90;

const STATUS: Record<string, string> = {
  PENDING: "مجدول",
  PUBLISHING: "جارٍ النشر",
  PROCESSING: "قيد المعالجة",
  PUBLISHED: "منشور",
  FAILED: "فشل",
  CANCELLED: "ملغى",
};

const MEDIA_TYPE_LABEL: Record<MediaType, string> = {
  image: "صورة",
  carousel: "كاروسيل",
  reel: "ريل (فيديو)",
};

function defaultSlot(): string {
  const d = new Date();
  d.setHours(20, 15, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blobUrl = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1440;
      let width = img.width;
      let height = img.height;
      if (width > max || height > max) {
        const scale = max / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(blobUrl);
        reject(new Error("canvas"));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(blobUrl);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      reject(new Error("image"));
    };
    img.src = blobUrl;
  });
}

function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const blobUrl = URL.createObjectURL(file);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(blobUrl);
      if (!Number.isFinite(duration) || duration <= 0) {
        reject(new Error("تعذّر قراءة مدة الفيديو"));
        return;
      }
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      reject(new Error("ملف الفيديو غير صالح أو غير مدعوم"));
    };
    video.src = blobUrl;
  });
}

function uploadVideoToSignedUrl(
  signedUrl: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl, true);
    xhr.setRequestHeader("Content-Type", "video/mp4");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error("تعذّر رفع الفيديو إلى التخزين السحابي"));
      }
    };
    xhr.onerror = () => reject(new Error("فشل الاتصال أثناء رفع الفيديو"));
    xhr.send(file);
  });
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجا`;
}

export default function InstagramPostsPage() {
  const { tenant, query, authLoading } = useAdminTenant();
  const { showToast } = useApp();
  const [posts, setPosts] = useState<IgPost[]>([]);
  const [gallery, setGallery] = useState<{ url: string; label: string }[]>([]);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [error, setError] = useState("");
  const [mediaType, setMediaType] = useState<MediaType>("image");
  const [caption, setCaption] = useState("");
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [videoSizeBytes, setVideoSizeBytes] = useState<number | null>(null);
  const [coverUrl, setCoverUrl] = useState("");
  const [shareToFeed, setShareToFeed] = useState(true);
  const [publishAt, setPublishAt] = useState(defaultSlot);
  const [alsoFacebook, setAlsoFacebook] = useState(true);

  const load = useCallback(async () => {
    if (authLoading) return;
    if (!tenant) {
      setLoading(false);
      setError("اختر المنشأة أولاً");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/instagram-posts${query}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر تحميل الناشر");
        setPosts([]);
      } else {
        setError("");
        setPosts(data.posts || []);
        setGallery(Array.isArray(data.gallery) ? data.gallery : []);
        setConnection(data.connection || null);
      }
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  }, [tenant, query, authLoading]);

  useEffect(() => {
    load();
  }, [load]);

  const switchMediaType = (nextType: MediaType) => {
    setMediaType(nextType);
    if (nextType === "image" && imageUrls.length > 1) {
      setImageUrls([imageUrls[0]]);
    }
  };

  const addUrl = (url: string) => {
    if (mediaType === "reel") {
      setCoverUrl(url);
      return;
    }
    if (mediaType === "image") {
      setImageUrls([url]);
      return;
    }
    if (imageUrls.includes(url) || imageUrls.length >= 10) return;
    setImageUrls([...imageUrls, url]);
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const limit = mediaType === "image" ? 1 : 10;
      const next = mediaType === "image" ? [] : [...imageUrls];
      for (const file of Array.from(files).slice(0, limit - next.length)) {
        const imageDataUrl = await compressImage(file);
        const res = await fetch(`/api/instagram-posts${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "upload", imageDataUrl }),
        });
        const data = await res.json();
        if (!res.ok || !data.success || typeof data.url !== "string") {
          showToast(data.message || "تعذّر رفع الصورة", "error");
          break;
        }
        next.push(data.url);
      }
      setImageUrls(next);
    } catch {
      showToast("تعذّر ضغط أو رفع الصورة", "error");
    } finally {
      setUploading(false);
    }
  };

  const uploadCoverFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploadingCover(true);
    try {
      const imageDataUrl = await compressImage(file);
      const res = await fetch(`/api/instagram-posts${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upload", imageDataUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || typeof data.url !== "string") {
        showToast(data.message || "تعذّر رفع صورة الغلاف", "error");
        return;
      }
      setCoverUrl(data.url);
      showToast("تم رفع صورة الغلاف", "success");
    } catch {
      showToast("تعذّر ضغط أو رفع صورة الغلاف", "error");
    } finally {
      setUploadingCover(false);
    }
  };

  const uploadReelVideo = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;

    const isMp4 =
      file.type.toLowerCase() === "video/mp4" ||
      (!file.type && file.name.toLowerCase().endsWith(".mp4"));
    if (!isMp4) {
      showToast("يجب أن يكون الفيديو بصيغة MP4 فقط.", "error");
      return;
    }
    if (file.size <= 0 || file.size > MAX_VIDEO_BYTES) {
      showToast("حجم الفيديو يجب أن لا يتجاوز 100 ميجا.", "error");
      return;
    }

    setUploadingVideo(true);
    setUploadProgress(0);
    try {
      const durationSeconds = await readVideoDuration(file);
      if (durationSeconds < MIN_VIDEO_SECONDS || durationSeconds > MAX_VIDEO_SECONDS) {
        showToast("مدة الريل يجب أن تكون بين 3 ثوانٍ و90 ثانية.", "error");
        return;
      }

      const prepRes = await fetch(`/api/instagram-posts${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare-video-upload",
          fileSize: file.size,
          mimeType: "video/mp4",
          durationSeconds,
        }),
      });
      const prepData = await prepRes.json();
      if (!prepRes.ok || !prepData.success || !prepData.signedUrl || !prepData.path) {
        showToast(prepData.message || "تعذّر تجهيز رفع الفيديو", "error");
        return;
      }

      await uploadVideoToSignedUrl(prepData.signedUrl, file, setUploadProgress);

      const finRes = await fetch(`/api/instagram-posts${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finalize-video-upload",
          path: prepData.path,
        }),
      });
      const finData = await finRes.json();
      if (!finRes.ok || !finData.success || typeof finData.url !== "string") {
        showToast(finData.message || "فشل التحقق من الفيديو على الخادم", "error");
        return;
      }

      setVideoUrl(finData.url);
      setVideoDuration(typeof finData.durationSeconds === "number" ? finData.durationSeconds : Math.round(durationSeconds * 10) / 10);
      setVideoSizeBytes(typeof finData.sizeBytes === "number" ? finData.sizeBytes : file.size);
      showToast("تم رفع الفيديو والتحقق منه بنجاح", "success");
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : "تعذّر رفع الفيديو";
      showToast(msg, "error");
    } finally {
      setUploadingVideo(false);
    }
  };

  const save = async (immediate: boolean) => {
    setSaving(true);
    try {
      const when = immediate ? new Date().toISOString() : new Date(publishAt).toISOString();
      const res = await fetch(`/api/instagram-posts${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "schedule",
          mediaType,
          caption,
          imageUrls: mediaType === "reel" ? [] : imageUrls,
          videoUrl: mediaType === "reel" ? videoUrl : undefined,
          coverUrl: mediaType === "reel" && coverUrl ? coverUrl : undefined,
          shareToFeed: mediaType === "reel" ? shareToFeed : true,
          publishAt: when,
          alsoFacebook,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الجدولة", "error");
        return;
      }
      if (data.processing) {
        showToast("الريل قيد المعالجة لدى إنستقرام — سيكتمل النشر في دورة الكرون القادمة", "success");
      } else if (data.publishedNow) {
        showToast("نُشر على إنستقرام", "success");
      } else {
        showToast("تمت الجدولة — الكرون كل 15 دقيقة", "success");
      }
      if (data.message) showToast(data.message, "error");
      setCaption("");
      setImageUrls([]);
      setVideoUrl("");
      setVideoDuration(null);
      setVideoSizeBytes(null);
      setCoverUrl("");
      await load();
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (id: string) => {
    const res = await fetch(`/api/instagram-posts${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel", id }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر الإلغاء", "error");
      return;
    }
    showToast("أُلغي المنشور المجدول", "success");
    await load();
  };

  const connected = Boolean(connection?.connected);
  const busy = saving || uploading || uploadingVideo || uploadingCover;
  const hasMedia =
    mediaType === "reel"
      ? Boolean(videoUrl)
      : mediaType === "carousel"
        ? imageUrls.length >= 2
        : imageUrls.length >= 1;
  const canSubmit = Boolean(caption.trim() && hasMedia && connected);

  return (
    <div className="space-y-6" dir="rtl">
      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-start gap-3">
          <Images className="w-5 h-5 text-amber-400 mt-0.5" />
          <div>
            <h1 className="text-lg font-extrabold text-white">ناشر إنستقرام</h1>
            <p className="text-xs text-slate-400 mt-1 leading-6">
              جدولة منشورات الصور والكاروسيل والريلز للحساب المهني المرتبط بصفحة المنشأة. الكرون يمر كل 15 دقيقة. القصص تُنشر يدوياً من التطبيق.
            </p>
          </div>
        </div>

        {connection ? (
          <div className="text-xs leading-6 rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 space-y-1">
            {connected ? (
              <p className="text-emerald-300">
                مربوط: @{connection.igUsername || connection.igUserId}
                {connection.pageName ? ` · ${connection.pageName}` : ""}
              </p>
            ) : (
              (connection.blockers.length ? connection.blockers : ["أكمل ربط إنستقرام المهني بصفحة المنشأة."]).map(
                (item) => (
                  <p key={item} className="text-amber-200">
                    {item}
                  </p>
                )
              )
            )}
            <p className="text-slate-500">
              معرّف الصفحة من{" "}
              <Link href={`/admin/ads/campaigns${query}` as Route} className="underline">
                لوحة الحملات
              </Link>
              . لا تستخدم صفحة mken.live.
            </p>
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-xs font-bold text-slate-300">نوع المنشور</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => switchMediaType("image")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold border transition ${
                mediaType === "image"
                  ? "bg-amber-500 text-slate-950 border-amber-400"
                  : "bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700"
              }`}
            >
              <ImageIcon className="w-4 h-4" />
              صورة
            </button>
            <button
              type="button"
              onClick={() => switchMediaType("carousel")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold border transition ${
                mediaType === "carousel"
                  ? "bg-amber-500 text-slate-950 border-amber-400"
                  : "bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700"
              }`}
            >
              <Images className="w-4 h-4" />
              كاروسيل
            </button>
            <button
              type="button"
              onClick={() => switchMediaType("reel")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold border transition ${
                mediaType === "reel"
                  ? "bg-amber-500 text-slate-950 border-amber-400"
                  : "bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700"
              }`}
            >
              <Film className="w-4 h-4" />
              ريل (فيديو)
            </button>
          </div>
        </div>

        <textarea
          className={ADMIN_INPUT}
          rows={6}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="نص المنشور مع الهاشتاقات ورابط الحجز"
        />

        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={alsoFacebook}
              onChange={(e) => setAlsoFacebook(e.target.checked)}
              className="rounded border-slate-700"
            />
            {mediaType === "reel"
              ? "انشر الفيديو أيضاً على صفحة فيسبوك"
              : "انشر الصورة الأولى أيضاً على صفحة فيسبوك"}
          </label>

          {mediaType === "reel" ? (
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={shareToFeed}
                onChange={(e) => setShareToFeed(e.target.checked)}
                className="rounded border-slate-700"
              />
              مشاركة الريل في الخلاصة (الفيد) أيضاً
            </label>
          ) : null}
        </div>

        {mediaType === "reel" ? (
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="space-y-2">
              <p className="text-xs font-bold text-white">فيديو الريل (MP4)</p>
              <p className="text-[11px] text-slate-400">
                الحد الأقصى 100 ميجا · المدة بين 3 ثوانٍ و90 ثانية.
              </p>

              {videoUrl ? (
                <div className="space-y-2">
                  <div className="relative inline-block max-w-xs">
                    <video
                      src={videoUrl}
                      poster={coverUrl || undefined}
                      controls
                      className="w-64 max-h-80 rounded-xl border border-slate-800 bg-black"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setVideoUrl("");
                        setVideoDuration(null);
                        setVideoSizeBytes(null);
                      }}
                      className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-slate-800 text-white grid place-items-center"
                      aria-label="إزالة الفيديو"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <p className="text-[11px] text-emerald-300">
                    الفيديو جاهز
                    {videoDuration ? ` · ${videoDuration} ثانية` : ""}
                    {videoSizeBytes ? ` · ${formatMegabytes(videoSizeBytes)}` : ""}
                  </p>
                </div>
              ) : null}

              <label className="inline-flex items-center gap-2 px-4 py-3 bg-slate-800 text-white font-extrabold text-sm rounded-xl cursor-pointer">
                {uploadingVideo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {uploadingVideo
                  ? `جاري رفع الفيديو (${uploadProgress}%)...`
                  : videoUrl
                    ? "تغيير فيديو الريل (MP4)"
                    : "رفع فيديو MP4"}
                <input
                  type="file"
                  accept="video/mp4,.mp4"
                  className="hidden"
                  disabled={uploadingVideo}
                  onChange={(e) => {
                    void uploadReelVideo(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>

              {uploadingVideo ? (
                <div className="w-full max-w-xs h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              ) : null}
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-800">
              <p className="text-xs font-bold text-white">صورة الغلاف (اختياري)</p>
              {coverUrl ? (
                <div className="relative inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={coverUrl}
                    alt="صورة غلاف الريل"
                    className="w-20 h-28 rounded-xl object-cover border border-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => setCoverUrl("")}
                    className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-slate-800 text-white grid place-items-center"
                    aria-label="إزالة صورة الغلاف"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : null}

              <div>
                <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 text-white font-extrabold text-xs rounded-xl cursor-pointer">
                  {uploadingCover ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {uploadingCover ? "جاري رفع الغلاف..." : coverUrl ? "تغيير صورة الغلاف" : "اختيار صورة غلاف"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={uploadingCover}
                    onChange={(e) => {
                      void uploadCoverFile(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {imageUrls.map((url) => (
                <div key={url} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="w-20 h-20 rounded-xl object-cover border border-slate-800" />
                  <button
                    type="button"
                    onClick={() => setImageUrls(imageUrls.filter((item) => item !== url))}
                    className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-slate-800 text-white grid place-items-center"
                    aria-label="إزالة الصورة"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 px-4 py-3 bg-slate-800 text-white font-extrabold text-sm rounded-xl cursor-pointer">
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {uploading
                ? "جاري الرفع..."
                : mediaType === "image"
                  ? "رفع صورة"
                  : "رفع صور الكاروسيل (2 إلى 10)"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple={mediaType === "carousel"}
                className="hidden"
                disabled={uploading || (mediaType === "carousel" && imageUrls.length >= 10)}
                onChange={(e) => {
                  void uploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
            {mediaType === "carousel" && imageUrls.length === 1 ? (
              <p className="text-[11px] text-amber-300">أضف صورة ثانية على الأقل لنشر الكاروسيل.</p>
            ) : null}
          </>
        )}

        {gallery.length > 0 ? (
          <div className="space-y-2">
            <p className="text-[11px] text-slate-500">
              {mediaType === "reel"
                ? "صور الموقع الجاهزة (يمكن اختيارها كصورة غلاف للريل)"
                : "صور الموقع الجاهزة (روابط عامة ينسخها إنستقرام)"}
            </p>
            <div className="flex flex-wrap gap-2">
              {gallery.map((item) => {
                const selected =
                  mediaType === "reel" ? coverUrl === item.url : imageUrls.includes(item.url);
                return (
                  <button
                    key={item.url}
                    type="button"
                    onClick={() => addUrl(item.url)}
                    className={`w-16 h-16 rounded-xl overflow-hidden border ${
                      selected ? "border-amber-400" : "border-slate-800"
                    }`}
                    title={item.label}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.url} alt={item.label} className="w-full h-full object-cover" />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <input
          className={ADMIN_INPUT}
          type="datetime-local"
          value={publishAt}
          onChange={(e) => setPublishAt(e.target.value)}
        />
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy || !canSubmit || !publishAt}
            onClick={() => save(false)}
            className="inline-flex items-center gap-2 px-4 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50"
          >
            <CalendarClock className="w-4 h-4" />
            جدولة
          </button>
          <button
            type="button"
            disabled={busy || !canSubmit}
            onClick={() => save(true)}
            className="inline-flex items-center gap-2 px-4 py-3 bg-slate-800 text-white font-extrabold text-sm rounded-xl disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            نشر الآن
          </button>
        </div>
      </section>

      {loading ? (
        <div className="h-20 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse" />
      ) : error ? (
        <p className="text-sm text-rose-300 font-bold">{error}</p>
      ) : posts.length === 0 ? (
        <p className="text-sm text-slate-400">لا منشورات مجدولة بعد.</p>
      ) : (
        posts.map((post) => {
          const postType: MediaType =
            post.mediaType === "reel"
              ? "reel"
              : post.mediaType === "carousel" || post.imageUrls.length > 1
                ? "carousel"
                : "image";
          return (
            <article key={post.id} className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-extrabold text-white">
                  {STATUS[post.status] || post.status}
                  {" · "}
                  {MEDIA_TYPE_LABEL[postType]}
                  {post.alsoFacebook ? " · فيسبوك" : ""}
                </p>
                {post.status === "PENDING" ? (
                  <button type="button" onClick={() => cancel(post.id)} className="text-[11px] text-rose-300">
                    إلغاء
                  </button>
                ) : null}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {post.publishAt ? new Date(post.publishAt).toLocaleString("ar-SA") : ""}
              </p>
              <p className="text-xs text-slate-300 mt-2 leading-6 whitespace-pre-wrap">{post.caption}</p>
              {postType === "reel" && post.videoUrl ? (
                <div className="flex items-center gap-3 mt-3">
                  {post.coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={post.coverUrl}
                      alt="غلاف الريل"
                      className="w-14 h-20 rounded-lg object-cover border border-slate-800"
                    />
                  ) : (
                    <div className="w-14 h-20 rounded-lg border border-slate-800 bg-slate-950 grid place-items-center text-amber-400">
                      <Film className="w-5 h-5" />
                    </div>
                  )}
                  <div className="text-[11px] text-slate-400 space-y-1">
                    <p>{post.shareToFeed === false ? "ريل فقط (بدون الخلاصة)" : "ريل + مشاركة في الخلاصة"}</p>
                    {post.status === "PROCESSING" ? (
                      <p className="text-amber-300">
                        جارٍ معالجة الفيديو لدى إنستقرام — سيكتمل النشر تلقائياً في دورة الكرون القادمة.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : post.imageUrls.length ? (
                <div className="flex gap-2 mt-3">
                  {post.imageUrls.slice(0, 4).map((url) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={url} src={url} alt="" className="w-14 h-14 rounded-lg object-cover border border-slate-800" />
                  ))}
                </div>
              ) : null}
              {post.errorLog ? <p className="text-[11px] text-rose-300 mt-2">{post.errorLog}</p> : null}
            </article>
          );
        })
      )}
    </div>
  );
}
