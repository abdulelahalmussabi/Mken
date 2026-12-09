"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Sparkles, Trash2, Upload, X } from "lucide-react";
import {
  cropWorthApplying,
  findContentBounds,
  isUsableLogoSrc,
  knockoutBackground,
  MAX_LOGO_EDGE,
  MAX_SOURCE_BYTES,
  padCropRect,
} from "@/lib/mken/logo-crop";

type PersistResult = { success: boolean; message?: string } | boolean | void;

const MAX_SVG_CONVERT_BYTES = 2 * 1024 * 1024;
const ALLOWED_SVG_SOURCE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg,#1e293b 25%,transparent 25%),linear-gradient(-45deg,#1e293b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#1e293b 75%),linear-gradient(-45deg,transparent 75%,#1e293b 75%)",
  backgroundSize: "14px 14px",
  backgroundPosition: "0 0, 0 7px, 7px -7px, -7px 0",
  backgroundColor: "#0f172a",
};

function isSvgSource(src: string): boolean {
  const trimmed = src.trim().toLowerCase();
  return trimmed.startsWith("data:image/svg+xml") || /\.svg(\?|#|$)/i.test(trimmed);
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} ك.ب`;
}

export async function processLogoFile(file: File): Promise<{ dataUrl: string; trimmed: boolean }> {
  if (!file.type.startsWith("image/")) {
    throw new Error("الملف ليس صورة. ارفع PNG أو WebP أو JPEG.");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("حجم الملف أكبر من 12 ميغابايت.");
  }

  const bitmap = await createImageBitmap(file);
  const source = document.createElement("canvas");
  source.width = bitmap.width;
  source.height = bitmap.height;
  const sourceCtx = source.getContext("2d", { willReadFrequently: true });
  if (!sourceCtx) {
    bitmap.close();
    throw new Error("تعذّر قراءة الصورة في هذا المتصفح.");
  }
  sourceCtx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const pixels = sourceCtx.getImageData(0, 0, source.width, source.height);
  knockoutBackground(pixels);
  sourceCtx.putImageData(pixels, 0, 0);
  const bounds = findContentBounds(pixels);
  let sx = 0;
  let sy = 0;
  let sw = source.width;
  let sh = source.height;
  let trimmed = false;

  if (bounds) {
    const padded = padCropRect(bounds, pixels);
    if (cropWorthApplying(pixels, padded)) {
      sx = padded.left;
      sy = padded.top;
      sw = padded.width;
      sh = padded.height;
      trimmed = true;
    }
  }

  const scale = Math.min(1, MAX_LOGO_EDGE / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const out = document.createElement("canvas");
  out.width = dw;
  out.height = dh;
  const outCtx = out.getContext("2d");
  if (!outCtx) throw new Error("تعذّر تجهيز الشعار.");
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.clearRect(0, 0, dw, dh);
  outCtx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);

  const dataUrl = out.toDataURL("image/png");
  if (!dataUrl.startsWith("data:image/png")) {
    throw new Error("تعذّر حفظ الشعار بعد القص.");
  }
  return { dataUrl, trimmed };
}

type SvgPreviewState = {
  originalUrl: string;
  originalObjectUrl: boolean;
  svg: string;
  svgUrl: string;
  svgBytes: number;
};

export function BrandLogoUploader({
  value,
  onPersist,
  onSvgSaved,
  disabled,
  enableSvgConvert = false,
  svgTarget = "platform",
  svgClientSlug,
}: {
  value: string;
  onPersist: (logo: string) => Promise<PersistResult> | PersistResult;
  onSvgSaved?: (logoUrl: string) => void;
  disabled?: boolean;
  enableSvgConvert?: boolean;
  svgTarget?: "platform" | "client";
  svgClientSlug?: string;
}) {
  const inputId = useId();
  const svgInputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const svgInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState(false);
  const [savingSvg, setSavingSvg] = useState(false);
  const [hint, setHint] = useState("");
  const [svgError, setSvgError] = useState("");
  const [savedSvgUrl, setSavedSvgUrl] = useState<string | null>(null);
  const [svgPreview, setSvgPreview] = useState<SvgPreviewState | null>(null);
  const activeValue = savedSvgUrl ?? value;
  const preview = isUsableLogoSrc(activeValue) ? activeValue : "";

  const clearSvgPreview = () => {
    setSvgPreview((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev.svgUrl);
        if (prev.originalObjectUrl) URL.revokeObjectURL(prev.originalUrl);
      }
      return null;
    });
  };

  useEffect(() => {
    return () => {
      setSvgPreview((prev) => {
        if (prev) {
          URL.revokeObjectURL(prev.svgUrl);
          if (prev.originalObjectUrl) URL.revokeObjectURL(prev.originalUrl);
        }
        return null;
      });
    };
  }, []);

  const persist = async (logo: string, okMessage: string) => {
    const result = await onPersist(logo);
    if (result && typeof result === "object" && "success" in result && !result.success) {
      throw new Error(result.message || "تعذّر حفظ الشعار");
    }
    if (result === false) throw new Error("تعذّر حفظ الشعار");
    setHint(okMessage);
  };

  const onFile = async (file: File | undefined) => {
    if (!file || busy || converting || savingSvg || disabled) return;
    setBusy(true);
    setHint("جاري قص الهوامش وحفظ الشعار…");
    try {
      const processed = await processLogoFile(file);
      setSavedSvgUrl(null);
      await persist(
        processed.dataUrl,
        processed.trimmed ? "تم قص الهوامش الفارغة وحفظ الشعار فوراً" : "تم حفظ الشعار فوراً"
      );
    } catch (err) {
      setHint(err instanceof Error ? err.message : "تعذّر معالجة الشعار");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const onRemove = async () => {
    if (busy || converting || savingSvg || disabled) return;
    setBusy(true);
    try {
      clearSvgPreview();
      setSavedSvgUrl(null);
      await persist("", "تم إزالة الشعار");
    } catch (err) {
      setHint(err instanceof Error ? err.message : "تعذّر إزالة الشعار");
    } finally {
      setBusy(false);
    }
  };

  const convertBlobToSvg = async (
    blob: Blob,
    filename: string,
    originalUrl: string,
    originalObjectUrl: boolean
  ) => {
    const mime = blob.type === "image/jpg" ? "image/jpeg" : blob.type;
    if (mime && !ALLOWED_SVG_SOURCE_MIMES.has(mime)) {
      if (originalObjectUrl) URL.revokeObjectURL(originalUrl);
      setSvgError("صيغة الملف غير مدعومة. استخدم PNG أو JPG أو WebP فقط.");
      return;
    }
    if (blob.size > MAX_SVG_CONVERT_BYTES) {
      if (originalObjectUrl) URL.revokeObjectURL(originalUrl);
      setSvgError("حجم الملف يتجاوز 2 ميغابايت.");
      return;
    }

    setConverting(true);
    setSvgError("");
    setHint("جاري تحويل الشعار إلى SVG…");
    try {
      const formData = new FormData();
      formData.append("file", blob, filename);

      const response = await fetch("/api/admin/logo-to-svg", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        svg?: string;
        message?: string;
      };
      if (!response.ok || !data.svg) {
        if (originalObjectUrl) URL.revokeObjectURL(originalUrl);
        throw new Error(data.message || "تعذّر تحويل الشعار إلى SVG");
      }

      const svgBlob = new Blob([data.svg], { type: "image/svg+xml;charset=utf-8" });
      const svgUrl = URL.createObjectURL(svgBlob);

      clearSvgPreview();
      setSvgPreview({
        originalUrl,
        originalObjectUrl,
        svg: data.svg,
        svgUrl,
        svgBytes: svgBlob.size,
      });
      setHint("تم التحويل بنجاح — راجع المعاينة ثم اضغط حفظ كـ SVG");
    } catch (err) {
      setSvgError(err instanceof Error ? err.message : "تعذّر تحويل الشعار إلى SVG");
      setHint("");
    } finally {
      setConverting(false);
    }
  };

  const onSvgFilePicked = async (file: File | undefined) => {
    if (!file || busy || converting || savingSvg || disabled) return;
    if (svgInputRef.current) svgInputRef.current.value = "";
    const objectUrl = URL.createObjectURL(file);
    await convertBlobToSvg(file, file.name || "logo.png", objectUrl, true);
  };

  const onConvertCurrentOrPick = async () => {
    if (busy || converting || savingSvg || disabled) return;
    setSvgError("");

    if (!preview || isSvgSource(preview)) {
      svgInputRef.current?.click();
      return;
    }

    setConverting(true);
    setHint("جاري تجهيز الشعار الحالي للتحويل…");
    try {
      const res = await fetch(preview);
      if (!res.ok) {
        setConverting(false);
        setHint("");
        svgInputRef.current?.click();
        return;
      }
      const blob = await res.blob();
      if (!blob.size || blob.size > MAX_SVG_CONVERT_BYTES) {
        setConverting(false);
        setHint("");
        if (blob.size > MAX_SVG_CONVERT_BYTES) {
          setSvgError("حجم الشعار الحالي يتجاوز 2 ميغابايت. اختر ملفاً أصغر.");
        } else {
          svgInputRef.current?.click();
        }
        return;
      }
      const ext =
        blob.type === "image/webp" ? "webp" : blob.type === "image/jpeg" ? "jpg" : "png";
      setConverting(false);
      await convertBlobToSvg(blob, `logo.${ext}`, preview, false);
    } catch {
      setConverting(false);
      setHint("");
      svgInputRef.current?.click();
    }
  };

  const onSaveSvg = async () => {
    if (!svgPreview || savingSvg || disabled) return;
    setSavingSvg(true);
    setSvgError("");
    setHint("جاري رفع وحفظ شعار SVG…");
    try {
      const response = await fetch("/api/admin/logo-to-svg", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          svg: svgPreview.svg,
          target: svgTarget,
          ...(svgTarget === "client" && svgClientSlug ? { clientSlug: svgClientSlug } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        logo?: string;
        url?: string;
        message?: string;
      };
      const savedUrl = data.logo || data.url;
      if (!response.ok || !savedUrl) {
        throw new Error(data.message || "تعذّر حفظ شعار SVG");
      }

      setSavedSvgUrl(savedUrl);
      onSvgSaved?.(savedUrl);
      setHint("تم حفظ الشعار بصيغة SVG بنجاح");
      clearSvgPreview();
    } catch (err) {
      setSvgError(err instanceof Error ? err.message : "تعذّر حفظ شعار SVG");
      setHint("");
    } finally {
      setSavingSvg(false);
    }
  };

  const isBusy = busy || converting || savingSvg || Boolean(disabled);

  return (
    <div className="space-y-3" dir="rtl">
      <label className="block text-xs font-bold text-slate-300">شعار المنشأة</label>
      <div className="flex flex-wrap items-center gap-4">
        <div
          className="w-20 h-20 rounded-2xl border border-slate-700 overflow-hidden flex items-center justify-center shrink-0"
          style={CHECKERBOARD_STYLE}
        >
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="معاينة الشعار" className="w-full h-full object-contain" />
          ) : (
            <ImagePlus className="w-7 h-7 text-slate-500" />
          )}
        </div>
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={inputId}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                isBusy
                  ? "bg-slate-800 text-slate-500 pointer-events-none"
                  : "bg-amber-500 text-slate-950 hover:bg-amber-400"
              }`}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
              رفع شعار
            </label>
            {enableSvgConvert ? (
              <button
                type="button"
                onClick={() => void onConvertCurrentOrPick()}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600/90 text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors"
              >
                {converting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {converting ? "جاري التحويل…" : "تحويل الشعار إلى SVG"}
              </button>
            ) : null}
            {preview ? (
              <button
                type="button"
                onClick={onRemove}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-800 text-rose-300 hover:bg-slate-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                إزالة
              </button>
            ) : null}
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            PNG مفرّغ (خلفية شفافة) أفضل. نفرّغ اللوح الأبيض أو الأسود تلقائياً حتى يتكيّف الشعار مع أي ثيم.
          </p>
          {hint ? <p className="text-[11px] font-bold text-amber-300">{hint}</p> : null}
          {svgError ? <p className="text-[11px] font-bold text-rose-400">{svgError}</p> : null}
        </div>
      </div>

      {svgPreview ? (
        <div className="p-4 rounded-2xl bg-slate-950/90 border border-indigo-500/30 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400" />
              <span className="text-xs font-extrabold text-white">معاينة تحويل الشعار إلى SVG</span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                {formatKb(svgPreview.svgBytes)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => svgInputRef.current?.click()}
              disabled={converting || savingSvg}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-300 hover:text-white disabled:opacity-50"
            >
              <Upload className="w-3 h-3" />
              اختيار صورة أخرى
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-slate-400">الشعار الأصلي</p>
              <div
                className="h-36 rounded-xl border border-slate-800 overflow-hidden flex items-center justify-center p-3"
                style={CHECKERBOARD_STYLE}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={svgPreview.originalUrl}
                  alt="الشعار الأصلي"
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-indigo-300">النسخة المتجهة (SVG)</p>
              <div
                className="h-36 rounded-xl border border-indigo-500/40 overflow-hidden flex items-center justify-center p-3"
                style={CHECKERBOARD_STYLE}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={svgPreview.svgUrl}
                  alt="معاينة شعار SVG"
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void onSaveSvg()}
              disabled={savingSvg || converting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors"
            >
              {savingSvg ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              {savingSvg ? "جاري الحفظ…" : "حفظ كـ SVG"}
            </button>
            <button
              type="button"
              onClick={() => {
                clearSvgPreview();
                setHint("");
                setSvgError("");
              }}
              disabled={savingSvg}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-50 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              إلغاء
            </button>
          </div>
        </div>
      ) : null}

      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        hidden
        disabled={isBusy}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {enableSvgConvert ? (
        <input
          id={svgInputId}
          ref={svgInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          disabled={isBusy}
          onChange={(e) => void onSvgFilePicked(e.target.files?.[0])}
        />
      ) : null}
    </div>
  );
}
