"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SizedHeroImage } from "@/components/storefront/SizedHeroImage";

export const DEFAULT_HERO_VIDEO_URL =
  "https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-horizontal.mp4";
export const DEFAULT_HERO_VIDEO_MOBILE_URL =
  "https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-vertical.mp4";
export const DEFAULT_HERO_POSTER_URL =
  "https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-horizontal-poster.jpg";
export const DEFAULT_HERO_POSTER_MOBILE_URL =
  "https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-vertical-poster.jpg";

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

function subscribeMediaQuery(query: string, onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  let mql: MediaQueryList | null = null;
  try {
    mql = window.matchMedia(query);
  } catch {
    return () => {};
  }
  if (!mql) return () => {};
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", onChange);
    return () => {
      mql?.removeEventListener("change", onChange);
    };
  }
  if (typeof mql.addListener === "function") {
    mql.addListener(onChange);
    return () => {
      mql?.removeListener(onChange);
    };
  }
  return () => {};
}

function subscribeHeroVideoPreference(onChange: () => void): () => void {
  return subscribeMediaQuery("(prefers-reduced-motion: reduce)", onChange);
}

function subscribeMobileViewport(onChange: () => void): () => void {
  return subscribeMediaQuery("(max-width: 767px)", onChange);
}

function heroVideoSkippedSnapshot(): boolean {
  return shouldSkipHeroVideo();
}

function mobileViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return Boolean(window.matchMedia("(max-width: 767px)")?.matches);
  } catch {
    return false;
  }
}

function heroVideoSkippedServerSnapshot(): boolean {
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
  variant?: "card" | "fullbleed";
}

export function HeroMedia({
  heroVideoUrl,
  heroPosterUrl,
  heroVideoMobileUrl,
  heroImage,
  alt,
  variant = "card",
}: HeroMediaProps) {
  const skipVideo = useSyncExternalStore(
    subscribeHeroVideoPreference,
    heroVideoSkippedSnapshot,
    heroVideoSkippedServerSnapshot
  );
  const isMobileViewport = useSyncExternalStore(
    subscribeMobileViewport,
    mobileViewportSnapshot,
    heroVideoSkippedServerSnapshot
  );
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fullBleed = variant === "fullbleed";

  const trimmedVideoUrl = (heroVideoUrl || "").trim();
  const yt = trimmedVideoUrl ? youtubeId(trimmedVideoUrl) : null;
  const merchantDirectVideo = !yt && isDirectVideoUrl(trimmedVideoUrl) ? trimmedVideoUrl : "";
  const rawMobileUrl = (heroVideoMobileUrl || "").trim();
  const merchantMobileVideo = rawMobileUrl && isDirectVideoUrl(rawMobileUrl) ? rawMobileUrl : "";
  const hasMerchantVideo = Boolean(merchantDirectVideo || merchantMobileVideo);
  const posterCandidate = normalizePosterSrc(heroPosterUrl);
  const staticPoster = posterCandidate && isSafeMediaSrc(posterCandidate) ? posterCandidate : "";
  const heroImageNormalized = normalizePosterSrc(heroImage);

  const usingDefaultVideo = !yt && !hasMerchantVideo && !heroImageNormalized && !staticPoster;
  const directVideo =
    merchantDirectVideo || merchantMobileVideo || (usingDefaultVideo ? DEFAULT_HERO_VIDEO_URL : "");
  const mobileVideo =
    merchantDirectVideo && merchantMobileVideo
      ? merchantMobileVideo
      : usingDefaultVideo
        ? DEFAULT_HERO_VIDEO_MOBILE_URL
        : "";
  const videoKey = `${directVideo}|${mobileVideo}`;
  const videoFailed = failedVideoKey === videoKey;
  const defaultPoster = isMobileViewport
    ? DEFAULT_HERO_POSTER_MOBILE_URL
    : DEFAULT_HERO_POSTER_URL;
  const poster = staticPoster || heroImageNormalized || (usingDefaultVideo ? defaultPoster : "");

  const frameClass = fullBleed
    ? "absolute inset-0 w-full h-full object-cover"
    : "relative w-full aspect-[16/10] h-64 overflow-hidden rounded-2xl";
  const videoFrameClass = fullBleed ? frameClass : `${frameClass} bg-slate-100 dark:bg-zinc-900`;
  const videoClass = fullBleed
    ? "absolute inset-0 w-full h-full object-cover"
    : "w-full h-64 object-cover rounded-2xl";
  const iframeClass = fullBleed
    ? "absolute inset-0 w-full h-full object-cover"
    : "w-full h-64 rounded-2xl";

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = true;
    el.muted = true;
  }, [directVideo, skipVideo, videoFailed]);

  if (yt) {
    return (
      <div className={frameClass}>
        <iframe
          title={alt}
          className={iframeClass}
          src={`https://www.youtube.com/embed/${yt}`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }

  if (directVideo && !skipVideo && !videoFailed) {
    return (
      <div className={videoFrameClass}>
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster={poster || undefined}
          aria-hidden="true"
          className={videoClass}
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

  const fallbackImage = directVideo ? poster : heroImageNormalized || staticPoster;
  if (!fallbackImage) return null;

  return (
    <div className={frameClass}>
      <SizedHeroImage src={fallbackImage} alt={alt} priority variant={fullBleed ? "fullbleed" : "card"} />
    </div>
  );
}
