"use client";

import { useState } from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";

export function SizedHeroImage({
  src,
  alt,
  priority = false,
  variant = "card",
}: {
  src: string;
  alt: string;
  priority?: boolean;
  variant?: "card" | "fullbleed";
}) {
  const [failed, setFailed] = useState(false);
  const normalized = (src || "").trim().startsWith("assets/")
    ? `/${src.trim()}`
    : (src || "").trim();
  const fullBleed = variant === "fullbleed";
  const className = fullBleed
    ? "absolute inset-0 w-full h-full object-cover"
    : "w-full h-64 object-cover rounded-2xl";
  const placeholderClass = fullBleed
    ? "absolute inset-0 w-full h-full object-cover bg-slate-100 dark:bg-zinc-900 border border-slate-200/80 dark:border-white/10 flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-zinc-500"
    : "w-full h-64 rounded-2xl bg-slate-100 dark:bg-zinc-900 border border-slate-200/80 dark:border-white/10 flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-zinc-500";

  if (!normalized || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={placeholderClass}
      >
        <ImageOff className="w-8 h-8 opacity-50" />
        <span className="text-xs font-medium">{alt}</span>
      </div>
    );
  }

  const optimizable =
    normalized.startsWith("/") || normalized.startsWith("https://images.unsplash.com/");

  if (optimizable && !normalized.startsWith("/api/")) {
    return (
      <Image
        src={normalized}
        alt={alt}
        width={800}
        height={512}
        priority={priority}
        loading={priority ? undefined : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        sizes={fullBleed ? "100vw" : "(max-width: 1024px) 100vw, 480px"}
        className={className}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={normalized}
      alt={alt}
      width={800}
      height={512}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : "low"}
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
