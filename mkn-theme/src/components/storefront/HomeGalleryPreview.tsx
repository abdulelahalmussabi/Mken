"use client";

import Link from "next/link";
import type { Route } from "next";
import { ArrowRight, Images } from "lucide-react";
import { Reveal } from "@/components/storefront/Reveal";
import { REVEAL_STAGGER } from "@/lib/mken/storefront-reveal";
import type { ContentGalleryItem, StorefrontPagesPublic } from "@/lib/mken/pages";
import { useLanguage } from "@/context/LanguageContext";
import { resolveGalleryCaption } from "@/lib/i18n/tenant-content";
import type { TenantTranslations } from "@/lib/i18n/config";

export const HOME_GALLERY_PREVIEW_MAX = 6;

/**
 * Select gallery items for the homepage preview.
 * Returns an empty list unless the work page is enabled and the gallery has usable images.
 */
export function selectHomeGalleryPreview(
  pages: Pick<StorefrontPagesPublic, "enabled" | "work"> | null | undefined,
  maxItems = HOME_GALLERY_PREVIEW_MAX
): ContentGalleryItem[] {
  if (!pages?.enabled?.work) return [];
  const items = (pages.work?.gallery || []).filter(
    (item) => typeof item?.image === "string" && item.image.trim().length > 0
  );
  return items.slice(0, maxItems);
}

export interface HomeGalleryPreviewProps {
  pages: Pick<StorefrontPagesPublic, "enabled" | "work">;
  workHref: string;
  storeName: string;
  accentColor?: string;
  translations?: TenantTranslations;
}

export function HomeGalleryPreview({
  pages,
  workHref,
  storeName,
  accentColor,
  translations,
}: HomeGalleryPreviewProps) {
  const { locale, t: _t } = useLanguage();
  const items = selectHomeGalleryPreview(pages);
  if (items.length === 0) return null;
  const rawGallery = pages.work?.gallery || [];

  return (
    <section
      id="gallery-preview"
      data-testid="home-gallery-preview"
      className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full space-y-8"
    >
      <Reveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 text-start">
        <div className="space-y-2">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Images
              className="w-6 h-6 shrink-0"
              style={accentColor ? { color: accentColor } : undefined}
              aria-hidden="true"
            />
            <span>{_t("storefront.gallery.previewTitle")}</span>
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            {_t("storefront.gallery.previewSubtitle")}
          </p>
        </div>
        <Link
          href={workHref as Route}
          className="inline-flex items-center gap-2 self-start sm:self-auto px-4 py-2.5 rounded-xl border border-line bg-surface hover:bg-surface-2 text-xs font-bold text-foreground transition-colors shrink-0"
        >
          <span>{_t("storefront.gallery.viewAll")}</span>
          <ArrowRight className="w-4 h-4 rtl:rotate-180 shrink-0" aria-hidden="true" />
        </Link>
      </Reveal>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {items.map((item, index) => {
          const origIdx = rawGallery.indexOf(item);
          const caption = resolveGalleryCaption(
            item.caption,
            origIdx >= 0 ? origIdx : index,
            locale,
            translations
          );
          return (
            <Reveal key={`${item.image}-${index}`} delay={index * REVEAL_STAGGER}>
              <Link
                href={workHref as Route}
                className="group block rounded-2xl overflow-hidden border border-line bg-surface shadow-xs hover:shadow-lg transition-all"
              >
                <figure>
                  <div className="aspect-[4/3] overflow-hidden bg-slate-100 dark:bg-zinc-900">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.image}
                      alt={caption || storeName}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  {caption ? (
                    <figcaption className="p-2.5 text-xs text-muted truncate text-start">
                      {caption}
                    </figcaption>
                  ) : null}
                </figure>
              </Link>
            </Reveal>
          );
        })}
      </div>
    </section>
  );
}
