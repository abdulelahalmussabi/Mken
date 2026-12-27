import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { siteOrigin } from "@/lib/mken/seo";
import { fetchSitemapTenantRows, fetchTenantRow } from "@/lib/mken/tenant";
import { listVerifiedCustomDomainMap } from "@/lib/mken/custom-domain";
import { hostnameFromHeaders, sanitizeRequestHostname } from "@/lib/mken/tenant-host";
import { resolveBoundTenantFromHostname } from "@/lib/mken/bound-host";
import { loadPublicStorefront } from "@/lib/mken/catalog";
import { pagesFromConfig } from "@/lib/mken/pages";
import { isIndexableSitemapTenant } from "@/lib/mken/sitemap-filter";

export const dynamic = "force-dynamic";
export const revalidate = 3600;

function normalizeUrlKey(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

function pushUnique(
  list: MetadataRoute.Sitemap,
  seen: Set<string>,
  entry: MetadataRoute.Sitemap[number]
): void {
  const key = normalizeUrlKey(entry.url);
  if (seen.has(key)) return;
  seen.add(key);
  list.push(entry);
}

/**
 * Multi-level dynamic sitemap generator:
 * 1. Per-Tenant Domain Isolation: If requested on a custom domain (e.g., www.rewa.care, www.ronaq.store)
 *    or dedicated subdomain (e.g., saj.mken.live), returns a scoped sitemap for that tenant.
 * 2. Canonical SEO Hierarchy: Prefers each tenant's verified custom domain over <slug>.mken.live
 *    and omits redundant /subscriber/<slug> URLs so every canonical page appears cleanly once.
 * 3. Active-Only Filtering: Excludes inactive/deleted/test/unverified clients and dead subdomains.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let boundTenant: string | null = null;
  let requestHost = "";

  try {
    const h = await headers();
    const rawHost = hostnameFromHeaders(h);
    requestHost = sanitizeRequestHostname(rawHost) || "";
    if (requestHost) {
      boundTenant = await resolveBoundTenantFromHostname(requestHost);
    }
  } catch {
    // Static build fallback
  }

  const now = new Date();
  const seen = new Set<string>();

  // 1. Per-tenant sitemap when requested on a tenant host (custom domain or <slug>.mken.live)
  if (boundTenant && requestHost) {
    const baseUrl = `https://${requestHost}`.replace(/\/$/, "");
    const tenantRow = await fetchTenantRow(boundTenant);
    const lastMod = tenantRow?.created_at ? new Date(tenantRow.created_at) : now;
    const pagesCfg = pagesFromConfig(tenantRow?.config_data || {});

    const tenantRoutes: Array<{
      path: string;
      enabled: boolean;
      changeFrequency: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
      priority: number;
    }> = [
      { path: "", enabled: true, changeFrequency: "daily", priority: 1.0 },
      { path: "/services", enabled: pagesCfg.enabled.services, changeFrequency: "weekly", priority: 0.9 },
      { path: "/book", enabled: true, changeFrequency: "daily", priority: 0.9 },
      { path: "/about", enabled: pagesCfg.enabled.about, changeFrequency: "monthly", priority: 0.7 },
      { path: "/contact", enabled: pagesCfg.enabled.contact, changeFrequency: "monthly", priority: 0.7 },
      { path: "/work", enabled: pagesCfg.enabled.work, changeFrequency: "weekly", priority: 0.6 },
      { path: "/privacy", enabled: true, changeFrequency: "yearly", priority: 0.3 },
      { path: "/terms", enabled: true, changeFrequency: "yearly", priority: 0.3 },
      { path: "/refund", enabled: true, changeFrequency: "yearly", priority: 0.3 },
    ];

    const tenantPages: MetadataRoute.Sitemap = [];
    for (const route of tenantRoutes) {
      if (!route.enabled) continue;
      const pageUrl = `${baseUrl}${route.path}`;
      pushUnique(tenantPages, seen, {
        url: pageUrl,
        lastModified: lastMod,
        changeFrequency: route.changeFrequency,
        priority: route.priority,
        alternates: {
          languages: {
            ar: pageUrl,
            en: route.path ? `${pageUrl}?lang=en` : `${baseUrl}?lang=en`,
          },
        },
      });
    }

    // Quality-gated smart service landing pages (Doorway Pages protection)
    try {
      const storefront = await loadPublicStorefront(boundTenant);
      for (const service of storefront?.catalog?.services || []) {
        const hasValidPrice = Boolean(service.price && /\d/.test(service.price));
        const hasValidImage = Boolean(service.image && service.image.trim().length > 5 && !service.image.startsWith("data:"));
        if (hasValidPrice && hasValidImage) {
          pushUnique(tenantPages, seen, {
            url: `${baseUrl}/services/${service.id}`,
            lastModified: lastMod,
            changeFrequency: "weekly",
            priority: 0.8,
            alternates: {
              languages: {
                ar: `${baseUrl}/services/${service.id}`,
                en: `${baseUrl}/services/${service.id}?lang=en`,
              },
            },
          });
        }
      }
    } catch {
      // non-fatal
    }

    return tenantPages;
  }

  // 2. Platform sitemap (www.mken.live)
  const origin = siteOrigin();
  const [tenantRows, verifiedCustomDomains] = await Promise.all([
    fetchSitemapTenantRows(),
    listVerifiedCustomDomainMap(),
  ]);

  const pages: MetadataRoute.Sitemap = [];
  const marketingRoutes: Array<{
    path: string;
    changeFrequency: "weekly" | "monthly" | "yearly";
    priority: number;
  }> = [
    { path: "", changeFrequency: "weekly", priority: 1.0 },
    { path: "/pricing", changeFrequency: "weekly", priority: 0.8 },
    { path: "/help", changeFrequency: "monthly", priority: 0.6 },
    { path: "/privacy", changeFrequency: "yearly", priority: 0.4 },
    { path: "/terms", changeFrequency: "yearly", priority: 0.4 },
    { path: "/refund", changeFrequency: "yearly", priority: 0.4 },
  ];

  for (const route of marketingRoutes) {
    const pageUrl = `${origin}${route.path}`;
    pushUnique(pages, seen, {
      url: pageUrl,
      lastModified: now,
      changeFrequency: route.changeFrequency,
      priority: route.priority,
      alternates: {
        languages: {
          ar: pageUrl,
          en: `${pageUrl}?lang=en`,
        },
      },
    });
  }

  for (const row of tenantRows) {
    const slug = (row.tenant_slug || "").trim().toLowerCase();
    const customHost = verifiedCustomDomains.get(slug) || null;
    if (!isIndexableSitemapTenant(row, customHost)) continue;

    // Prefer verified custom domain (e.g. https://www.ronaq.store, https://www.rewa.care)
    // over <slug>.mken.live, and never emit redundant /subscriber/<slug> duplicates.
    const canonicalBase = customHost ? `https://${customHost}` : `https://${slug}.mken.live`;
    const lastMod = row.updated_at
      ? new Date(row.updated_at)
      : row.created_at
        ? new Date(row.created_at)
        : now;
    const pagesCfg = pagesFromConfig(row.config_data || {});

    pushUnique(pages, seen, {
      url: canonicalBase,
      lastModified: lastMod,
      changeFrequency: "daily",
      priority: 0.9,
      alternates: {
        languages: {
          ar: canonicalBase,
          en: `${canonicalBase}?lang=en`,
        },
      },
    });

    const subpages: Array<{ path: string; enabled: boolean }> = [
      { path: "services", enabled: pagesCfg.enabled.services },
      { path: "about", enabled: pagesCfg.enabled.about },
      { path: "contact", enabled: pagesCfg.enabled.contact },
      { path: "book", enabled: true },
    ];
    for (const sub of subpages) {
      if (!sub.enabled) continue;
      pushUnique(pages, seen, {
        url: `${canonicalBase}/${sub.path}`,
        lastModified: lastMod,
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }

    try {
      const storefront = await loadPublicStorefront(slug);
      for (const service of storefront?.catalog?.services || []) {
        const hasValidPrice = Boolean(service.price && /\d/.test(service.price));
        const hasValidImage = Boolean(service.image && service.image.trim().length > 5 && !service.image.startsWith("data:"));
        if (hasValidPrice && hasValidImage) {
          pushUnique(pages, seen, {
            url: `${canonicalBase}/services/${service.id}`,
            lastModified: lastMod,
            changeFrequency: "weekly",
            priority: 0.8,
          });
        }
      }
    } catch {
      // non-fatal
    }
  }

  return pages;
}
