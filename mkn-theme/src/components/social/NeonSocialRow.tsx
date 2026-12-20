"use client";

import React from "react";
import NeonSocialButton, { type SocialPlatform } from "./NeonSocialIcons";
import type { SocialLinks } from "@/types/database";
import { Sparkles } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { TranslationKey } from "@/lib/i18n";

interface NeonSocialRowProps {
  socialLinks?: SocialLinks;
  title?: string;
  subtitle?: string;
  size?: "sm" | "md" | "lg" | "xl";
  align?: "center" | "right" | "left" | "between";
  showContainer?: boolean;
  excludeWhatsapp?: boolean;
  className?: string;
}

const PLATFORM_TITLES: { key: keyof SocialLinks; platform: SocialPlatform; titleKey: TranslationKey }[] = [
  { key: "instagram", platform: "instagram", titleKey: "system.social.title.instagram" },
  { key: "tiktok", platform: "tiktok", titleKey: "system.social.title.tiktok" },
  { key: "snapchat", platform: "snapchat", titleKey: "system.social.title.snapchat" },
  { key: "twitter", platform: "twitter", titleKey: "system.social.title.twitter" },
  { key: "x", platform: "twitter", titleKey: "system.social.title.twitter" },
  { key: "whatsapp", platform: "whatsapp", titleKey: "system.social.title.whatsapp" },
  { key: "youtube", platform: "youtube", titleKey: "system.social.title.youtube" },
  { key: "facebook", platform: "facebook", titleKey: "system.social.title.facebook" },
  { key: "linkedin", platform: "linkedin", titleKey: "system.social.title.linkedin" },
  { key: "telegram", platform: "telegram", titleKey: "system.social.title.telegram" },
  { key: "pinterest", platform: "pinterest", titleKey: "system.social.title.pinterest" },
  { key: "website", platform: "website", titleKey: "system.social.title.website" },
  { key: "phone", platform: "phone", titleKey: "system.social.title.phone" },
  { key: "map", platform: "maps", titleKey: "system.social.title.maps" },
];

export default function NeonSocialRow({
  socialLinks,
  title,
  subtitle,
  size = "md",
  align = "center",
  showContainer = false,
  excludeWhatsapp = true,
  className = "",
}: NeonSocialRowProps) {
  const { t } = useLanguage();
  if (!socialLinks) return null;

  const seen = new Set<SocialPlatform>();
  const activeItems: { platform: SocialPlatform; url: string; title: string }[] = [];

  for (const item of PLATFORM_TITLES) {
    if (excludeWhatsapp && item.platform === "whatsapp") continue;
    const url = socialLinks[item.key];
    if (!url || seen.has(item.platform)) continue;
    seen.add(item.platform);
    activeItems.push({ platform: item.platform, url, title: t(item.titleKey) });
  }

  if (activeItems.length === 0) return null;

  const alignmentClasses = {
    center: "justify-center text-center",
    right: "justify-start text-start",
    left: "justify-end text-end",
    between: "justify-between text-start",
  }[align];

  const content = (
    <div className={`space-y-3 ${className}`}>
      {(title || subtitle) && (
        <div className="space-y-1">
          {title && (
            <h4 className="text-xs sm:text-sm font-extrabold text-slate-100 flex items-center gap-2 justify-center sm:justify-start">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              <span>{title}</span>
            </h4>
          )}
          {subtitle && <p className="text-[11px] text-slate-400">{subtitle}</p>}
        </div>
      )}

      <div className={`flex flex-wrap items-center gap-3 sm:gap-4 ${alignmentClasses}`}>
        {activeItems.map((item) => (
          <NeonSocialButton
            key={item.platform}
            platform={item.platform}
            url={item.url}
            size={size}
            title={item.title}
          />
        ))}
      </div>
    </div>
  );

  if (showContainer) {
    return (
      <div className="p-5 sm:p-6 rounded-3xl bg-[#09090B]/90 border border-white/8 shadow-2xl backdrop-blur-xl relative overflow-hidden">
        <div className="absolute top-0 inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-emerald-500/60 to-transparent" />
        {content}
      </div>
    );
  }

  return content;
}
