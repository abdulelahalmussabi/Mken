"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useAdmin } from "@/context/AdminContext";
import {
  classifyLogoTone,
  hexColorToRgbChannels,
  isUsableLogoSrc,
  resolveLogoGlow,
  type LogoGlowMode,
  type LogoTone,
} from "@/lib/mken/logo-crop";
import { useLanguage } from "@/context/LanguageContext";

const LOGO_SAMPLE_MAX_EDGE = 48;

export function sampleLogoToneFromImage(
  img: Pick<HTMLImageElement, "naturalWidth" | "naturalHeight"> & CanvasImageSource
): LogoTone {
  if (typeof document === "undefined") return "dual";
  const naturalW = img.naturalWidth;
  const naturalH = img.naturalHeight;
  if (naturalW <= 0 || naturalH <= 0) return "dual";

  const scale = Math.min(1, LOGO_SAMPLE_MAX_EDGE / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return "dual";
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    return classifyLogoTone({ data, width, height });
  } catch {
    // Cross-origin images without CORS headers taint the canvas; keep the restrained dual fallback.
    return "dual";
  }
}

export function BrandCutout({
  src,
  alt,
  className = "h-10 sm:h-11",
  surface = "transparent",
  glowMode = "auto",
  glowColor = "",
}: {
  src: string;
  alt: string;
  className?: string;
  surface?: "transparent" | "overlay";
  glowMode?: LogoGlowMode;
  glowColor?: string;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [analyzedTone, setAnalyzedTone] = useState<{ src: string; tone: LogoTone } | null>(null);

  const isOverlay = surface === "overlay";
  const resolvedGlow = resolveLogoGlow(glowMode, glowColor);
  const needsAutoTone = isOverlay && resolvedGlow.mode === "auto";
  const overlayTone: LogoTone =
    needsAutoTone && analyzedTone?.src === src ? analyzedTone.tone : "dual";

  const handleAnalyzeImage = useCallback(
    (img: HTMLImageElement | null) => {
      if (!needsAutoTone || !img || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        return;
      }
      const nextTone = sampleLogoToneFromImage(img);
      setAnalyzedTone((prev) =>
        prev && prev.src === src && prev.tone === nextTone ? prev : { src, tone: nextTone }
      );
    },
    [needsAutoTone, src]
  );

  useEffect(() => {
    if (!needsAutoTone) return;
    const img = imgRef.current;
    if (!img || !img.complete || img.naturalWidth <= 0) return;
    const frameId = window.requestAnimationFrame(() => handleAnalyzeImage(img));
    return () => window.cancelAnimationFrame(frameId);
  }, [needsAutoTone, src, handleAnalyzeImage]);

  const customGlowStyle: CSSProperties | undefined =
    isOverlay && resolvedGlow.mode === "custom"
      ? ({
          "--brand-logo-glow-color": resolvedGlow.color,
          "--brand-logo-glow-rgb": hexColorToRgbChannels(resolvedGlow.color),
        } as CSSProperties)
      : undefined;

  const image =
    src.startsWith("/brand/") || src.startsWith("/assets/") ? (
      <Image
        ref={imgRef}
        src={src}
        alt={alt}
        width={64}
        height={64}
        onLoad={(e) => handleAnalyzeImage(e.currentTarget)}
        className="brand-cutout h-full w-auto max-h-full max-w-full object-contain shrink-0"
      />
    ) : (
      // data URLs and tenant CDNs are not in next/image remotePatterns
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        width={64}
        height={64}
        onLoad={(e) => handleAnalyzeImage(e.currentTarget)}
        className="brand-cutout h-full w-auto max-h-full max-w-full object-contain shrink-0"
      />
    );

  return (
    <span
      data-brand-logo-surface={isOverlay ? "overlay" : undefined}
      data-brand-logo-glow={isOverlay ? resolvedGlow.mode : undefined}
      data-brand-logo-tone={needsAutoTone ? overlayTone : undefined}
      style={customGlowStyle}
      className={`${className} inline-flex items-center justify-center shrink-0 bg-transparent`}
    >
      {image}
    </span>
  );
}

export function PlatformMark({
  className = "w-10 h-10",
  fallback,
}: {
  className?: string;
  fallback: ReactNode;
}) {
  const { t: _t } = useLanguage();
  const { platformLogo } = useAdmin();
  if (!isUsableLogoSrc(platformLogo)) return <>{fallback}</>;
  return <BrandCutout src={platformLogo} alt={_t("ui.s1922")} className={className} />;
}
