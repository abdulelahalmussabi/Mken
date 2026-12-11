"use client";

import { useEffect, useRef, useState } from "react";
import { SizedHeroImage } from "@/components/storefront/SizedHeroImage";

export function youtubeId(url: string): string | null {
  const match = url.match(/(?:youtu\.be\/|v=)([A-Za-z0-9_-]{6,})/);
  return match?.[1] || null;
}

export function isSafeMediaSrc(url: string): boolean {
  const trimmed = (url || "").trim();
  if (!trimmed) return false;
  return /^https:\/\//i.test(trimmed) || (trimmed.startsWith("/") && !trimmed.startsWith("//"));
}

export function videoMimeType(url: string): "video/mp4" | "video/webm" | null {
  const clean = (url || "").trim().split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith(".mp4")) return "video/mp4";
  if (clean.endsWith(".webm")) return "video/webm";
  return null;
}

export function isDirectVideoUrl(url: string): boolean {
  return isSafeMediaSrc(url) && videoMimeType(url) !== null;
}

export interface HeroVideoEnv {
  matchMedia?: (query: string) => { matches: boolean } | null;
  connection?: { saveData?: boolean } | null;
}

export function shouldSkipHeroVideo(env?: HeroVideoEnv): boolean {
  const mm =
    env?.matchMedia ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : undefined);
  if (mm) {
    try {
      if (mm("(prefers-reduced-motion: reduce)")?.matches) {
        return true;
      }
    } catch {
      // ignore matchMedia errors in non-standard environments
    }
  }

  const conn =
    env && "connection" in env
      ? env.connection
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
        : undefined;
  if (conn?.saveData === true) {
    return true;
  }

  return false;
}

function normalizePosterSrc(src?: string): string {
  const trimmed = (src || "").trim();
  if (!trimmed) return "";
  return trimmed.startsWith("assets/") ? `/${trimmed}` : trimmed;
}

export interface HeroMediaProps {
  heroVideoUrl?: string;
  heroPosterUrl?: string;
  heroVideoMobileUrl?: string;
  heroImage?: string;
  alt: string;
  /** `card` is the side media tile. `backdrop` fills a full-bleed hero. */
  layout?: "card" | "backdrop";
}

export function HeroMedia({
  heroVideoUrl,
  heroPosterUrl,
  heroVideoMobileUrl,
  heroImage,
  alt,
  layout = "card",
}: HeroMediaProps) {
  const [skipVideo, setSkipVideo] = useState<boolean>(false);
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const trimmedVideoUrl = (heroVideoUrl || "").trim();
  const yt = trimmedVideoUrl ? youtubeId(trimmedVideoUrl) : null;
  const directVideo = !yt && isDirectVideoUrl(trimmedVideoUrl) ? trimmedVideoUrl : "";
  const rawMobileUrl = (heroVideoMobileUrl || "").trim();
  const mobileVideo = rawMobileUrl && isDirectVideoUrl(rawMobileUrl) ? rawMobileUrl : "";
  const videoKey = `${directVideo}|${mobileVideo}`;
  const videoFailed = failedVideoKey === videoKey;
  const posterCandidate = normalizePosterSrc(heroPosterUrl);
  const heroImageNormalized = normalizePosterSrc(heroImage);
  const poster =
    (posterCandidate && isSafeMediaSrc(posterCandidate) ? posterCandidate : "") ||
    heroImageNormalized;

  useEffect(() => {
    setSkipVideo(shouldSkipHeroVideo());
    if (!directVideo) return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setSkipVideo(shouldSkipHeroVideo());
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    if (typeof mql.addListener === "function") {
      mql.addListener(onChange);
      return () => mql.removeListener(onChange);
    }
  }, [directVideo]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = true;
    el.muted = true;
  }, [directVideo, skipVideo, videoFailed]);

  const backdrop = layout === "backdrop";

  if (yt) {
    if (backdrop) {
      return (
        <div className="absolute inset-0 h-full w-full overflow-hidden">
          <iframe
            title={alt}
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube.com/embed/${yt}`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      );
    }
    return (
      <div className="relative w-full aspect-[16/10] h-64 overflow-hidden rounded-2xl">
        <iframe
          title={alt}
          className="w-full h-64 rounded-2xl"
          src={`https://www.youtube.com/embed/${yt}`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }

  if (directVideo && !skipVideo && !videoFailed) {
    if (backdrop) {
      return (
        <div className="absolute inset-0 h-full w-full overflow-hidden bg-slate-950">
          <video
            ref={videoRef}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            poster={poster || undefined}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setFailedVideoKey(videoKey)}
          >
            {mobileVideo ? (
              <source
                src={mobileVideo}
                media="(max-width: 767px)"
                type={videoMimeType(mobileVideo) || "video/mp4"}
              />
            ) : null}
            <source
              src={directVideo}
              type={videoMimeType(directVideo) || "video/mp4"}
              onError={() => setFailedVideoKey(videoKey)}
            />
          </video>
        </div>
      );
    }
    return (
      <div className="relative w-full aspect-[16/10] h-64 overflow-hidden rounded-2xl bg-slate-100 dark:bg-zinc-900">
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster={poster || undefined}
          aria-hidden="true"
          className="w-full h-64 object-cover rounded-2xl"
          onError={() => setFailedVideoKey(videoKey)}
        >
          {mobileVideo ? (
            <source
              src={mobileVideo}
              media="(max-width: 767px)"
              type={videoMimeType(mobileVideo) || "video/mp4"}
            />
          ) : null}
          <source
            src={directVideo}
            type={videoMimeType(directVideo) || "video/mp4"}
            onError={() => setFailedVideoKey(videoKey)}
          />
        </video>
      </div>
    );
  }

  const fallbackImage = directVideo ? poster : heroImageNormalized;
  if (!fallbackImage) return null;

  if (backdrop) {
    return (
      <div className="absolute inset-0 h-full w-full overflow-hidden">
        <SizedHeroImage src={fallbackImage} alt={alt} priority fill />
      </div>
    );
  }

  return (
    <div className="relative w-full aspect-[16/10] h-64 overflow-hidden rounded-2xl">
      <SizedHeroImage src={fallbackImage} alt={alt} priority />
    </div>
  );
}
