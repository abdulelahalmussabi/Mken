"use client";

import React, { useId, useRef, useState } from "react";
import { Film, ImagePlus, Loader2, Upload } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useLanguage } from "@/context/LanguageContext";
import {
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  acceptAttributeForKind,
  isAllowedImageMime,
  isAllowedVideoMime,
  type MediaAcceptKind,
} from "@/lib/mken/media-upload";

export interface MediaUploadButtonProps {
  tenantSlug: string;
  accept: MediaAcceptKind;
  slot?:
    | "hero"
    | "hero-poster"
    | "hero-video"
    | "hero-video-mobile"
    | "gallery"
    | "service"
    | "team"
    | "partner"
    | "media";
  onUploaded: (url: string) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}

export function MediaUploadButton({
  tenantSlug,
  accept,
  slot = "media",
  onUploaded,
  disabled,
  label,
  className,
}: MediaUploadButtonProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const { showToast } = useApp();
  const { locale } = useLanguage();
  const isEn = locale === "en";

  const defaultLabel =
    accept === "video"
      ? isEn
        ? "Upload Video"
        : "رفع فيديو"
      : accept === "image"
        ? isEn
          ? "Upload Image"
          : "رفع صورة"
        : isEn
          ? "Upload File"
          : "رفع ملف";

  const handleFileChange = async (file: File | undefined) => {
    if (!file || uploading || disabled) return;
    if (!tenantSlug) {
      showToast(isEn ? "Select a business first" : "اختر المنشأة أولاً", "error");
      return;
    }

    const mime = (file.type || "").toLowerCase();
    const isImage = isAllowedImageMime(mime);
    const isVideo = isAllowedVideoMime(mime);

    if (accept === "image" && !isImage) {
      showToast(
        isEn ? "Only JPEG, PNG, or WebP images are allowed" : "المسموح للصور: JPEG أو PNG أو WebP فقط",
        "error"
      );
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (accept === "video" && !isVideo) {
      showToast(
        isEn ? "Only MP4 or WebM videos are allowed" : "المسموح للفيديو: MP4 أو WebM فقط",
        "error"
      );
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (!isImage && !isVideo) {
      showToast(
        isEn ? "Unsupported file type" : "نوع الملف غير مدعوم",
        "error"
      );
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    if (file.size > maxBytes) {
      showToast(
        isImage
          ? isEn
            ? "Image exceeds 10MB limit"
            : "حجم الصورة يتجاوز الحد الأقصى (10 ميجابايت)"
          : isEn
            ? "Video exceeds 50MB limit"
            : "حجم الفيديو يتجاوز الحد الأقصى (50 ميجابايت)",
        "error"
      );
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("client", tenantSlug);
      formData.append("kind", accept);
      formData.append("slot", slot);

      const res = await fetch(`/api/admin/media/upload?client=${encodeURIComponent(tenantSlug)}`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success || typeof data.url !== "string") {
        showToast(
          data.message || (isEn ? "Upload failed" : "تعذّر رفع الملف"),
          "error"
        );
        return;
      }

      onUploaded(data.url);
      showToast(
        isVideo
          ? isEn
            ? "Video uploaded — click Save to persist"
            : "تم رفع الفيديو بنجاح — اضغط حفظ لتثبيت الرابط"
          : isEn
            ? "Image uploaded — click Save to persist"
            : "تم رفع الصورة بنجاح — اضغط حفظ لتثبيت الرابط",
        "success"
      );
    } catch {
      showToast(isEn ? "Could not reach server" : "تعذّر الاتصال بالخادم", "error");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const Icon = accept === "video" ? Film : accept === "image" ? ImagePlus : Upload;
  const isDisabled = Boolean(disabled || uploading || !tenantSlug);

  return (
    <div className={`inline-flex items-center shrink-0 ${className || ""}`}>
      <label
        htmlFor={inputId}
        className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
          isDisabled
            ? "bg-slate-800 text-slate-500 cursor-not-allowed pointer-events-none"
            : "bg-emerald-600/90 hover:bg-emerald-500 text-white cursor-pointer shadow-sm"
        }`}
      >
        {uploading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Icon className="w-3.5 h-3.5" />
        )}
        <span>{uploading ? (isEn ? "Uploading..." : "جاري الرفع...") : label || defaultLabel}</span>
      </label>
      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept={acceptAttributeForKind(accept)}
        hidden
        disabled={isDisabled}
        onChange={(e) => void handleFileChange(e.target.files?.[0])}
      />
    </div>
  );
}
