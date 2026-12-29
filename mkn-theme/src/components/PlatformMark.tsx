"use client";

import Image from "next/image";
import { useAdmin } from "@/context/AdminContext";
import type { ReactNode } from "react";
import { isUsableLogoSrc } from "@/lib/mken/logo-crop";
import { useLanguage } from "@/context/LanguageContext";

export function BrandCutout({
  src,
  alt,
  className = "h-10 sm:h-11",
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <span className={`${className} inline-flex items-center justify-center shrink-0 bg-transparent`}>
      {src.startsWith("/brand/") || src.startsWith("/assets/") ? (
        <Image
          src={src}
          alt={alt}
          width={64}
          height={64}
          className="brand-cutout h-full w-auto max-h-full max-w-full object-contain shrink-0"
        />
      ) : (
        // data URLs and tenant CDNs are not in next/image remotePatterns
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          width={64}
          height={64}
          className="brand-cutout h-full w-auto max-h-full max-w-full object-contain shrink-0"
        />
      )}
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
