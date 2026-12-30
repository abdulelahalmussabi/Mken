import { cache } from "react";
import { loadPublicStorefront, type PublicStorefront } from "@/lib/mken/catalog";

const cachedLoader =
  typeof cache === "function"
    ? cache((slug: string) => loadPublicStorefront(slug))
    : (slug: string) => loadPublicStorefront(slug);

/**
 * Per-request React.cache wrapper around `loadPublicStorefront` so RootLayout
 * and nested storefront/booking layouts share a single lookup per request.
 */
export function loadPublicStorefrontCached(slug: string): Promise<PublicStorefront | null> {
  const key = (slug || "").trim().toLowerCase();
  return cachedLoader(key);
}
