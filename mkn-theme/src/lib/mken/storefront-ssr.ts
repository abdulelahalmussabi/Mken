import type { PublicStorefront } from "@/lib/mken/catalog";
import type { DayKey, TenantWorkingHoursConfig } from "@/lib/mken/booking-slots";
import { publicStoreName } from "@/lib/mken/public-name";
import type { ResolvedTenantTheme, TenantThemeConfig } from "@/lib/mken/theme";

export interface StorefrontSsrServiceItem {
  id: string;
  name: string;
  category?: string;
  price?: string;
  description?: string;
}

export interface StorefrontSsrSummary {
  name: string;
  tagline: string;
  description: string;
  address: string;
  phone: string;
  openingHours: string;
  services: StorefrontSsrServiceItem[];
  theme?: TenantThemeConfig;
  resolvedTheme?: ResolvedTenantTheme;
  darkModeEnabled?: boolean;
}

const DAY_LABELS: ReadonlyArray<{ key: DayKey; label: string }> = [
  { key: "saturday", label: "السبت" },
  { key: "sunday", label: "الأحد" },
  { key: "monday", label: "الاثنين" },
  { key: "tuesday", label: "الثلاثاء" },
  { key: "wednesday", label: "الأربعاء" },
  { key: "thursday", label: "الخميس" },
  { key: "friday", label: "الجمعة" },
];

function formatWorkingHoursSummary(
  wh?: TenantWorkingHoursConfig,
  hoursStart?: string,
  hoursEnd?: string
): string {
  if (wh?.days && typeof wh.days === "object" && Object.keys(wh.days).length > 0) {
    const parts: string[] = [];
    for (const { key, label } of DAY_LABELS) {
      const entry = wh.days[key];
      if (!entry) continue;
      if (Array.isArray(entry)) {
        const ranges = entry
          .filter((s) => s?.start && s?.end)
          .map((s) => `${s.start} - ${s.end}`);
        parts.push(ranges.length ? `${label}: ${ranges.join(" و ")}` : `${label}: مغلق`);
      } else if (typeof entry === "object") {
        if (entry.closed) {
          parts.push(`${label}: مغلق`);
        } else {
          const shifts = Array.isArray(entry.shifts)
            ? entry.shifts
            : entry.start && entry.end
              ? [{ start: entry.start, end: entry.end }]
              : [];
          const ranges = shifts
            .filter((s) => s?.start && s?.end)
            .map((s) => `${s.start} - ${s.end}`);
          if (ranges.length) parts.push(`${label}: ${ranges.join(" و ")}`);
        }
      }
    }
    if (parts.length) return parts.join(" | ");
  }

  if (Array.isArray(wh?.shifts) && wh.shifts.length > 0) {
    const ranges = wh.shifts
      .filter((s) => s?.start && s?.end)
      .map((s) => `${s.start} - ${s.end}`);
    if (ranges.length) return ranges.join(" و ");
  }

  const start = wh?.start || hoursStart || "";
  const end = wh?.end || hoursEnd || "";
  if (start && end) return `${start} - ${end}`;
  return "";
}

function resolveAddress(storefront: PublicStorefront): string {
  const primary = storefront.client.locationConfig?.primaryLocation;
  if (primary) {
    const parts = [primary.address, primary.district, primary.city]
      .map((part) => (part || "").trim())
      .filter(Boolean);
    const deduped: string[] = [];
    for (const p of parts) {
      if (!deduped.some((existing) => existing.includes(p))) {
        deduped.push(p);
      }
    }
    if (deduped.length) return deduped.join("، ");
  }
  return (storefront.client.location || "").trim();
}

/**
 * Builds a plain, serializable SSR summary for public client pages so crawlers
 * receive an <h1>, tagline/description, address, opening hours, and services/menu
 * in the initial SSR HTML response before client JS hydration.
 */
export function buildStorefrontSsrSummary(storefront: PublicStorefront): StorefrontSsrSummary {
  const { client, catalog, pages, contactExtras } = storefront;
  const name = publicStoreName(client.slug, client.name);
  const tagline = (client.tagline || "").trim();
  const description = (client.subtitle || pages.about.story || "").trim();
  const address = contactExtras.showLocation === false ? "" : resolveAddress(storefront);
  const phone = (client.phone || "").trim();

  const openingHours =
    (client.locationConfig?.primaryLocation?.workingHours || "").trim() ||
    (pages.contact.hoursNote || "").trim() ||
    formatWorkingHoursSummary(contactExtras.workingHours, contactExtras.hoursStart, contactExtras.hoursEnd);

  const services: StorefrontSsrServiceItem[] = (catalog.services || []).slice(0, 30).map((svc) => ({
    id: svc.id,
    name: svc.name,
    category: svc.category?.trim() || undefined,
    price: svc.price?.trim() || undefined,
    description: svc.description?.trim() || undefined,
  }));

  return {
    name,
    tagline,
    description,
    address,
    phone,
    openingHours,
    services,
    ...(storefront.theme ? { theme: storefront.theme } : {}),
    ...(storefront.resolvedTheme ? { resolvedTheme: storefront.resolvedTheme } : {}),
    darkModeEnabled: storefront.appearance?.darkModeEnabled !== false,
  };
}
