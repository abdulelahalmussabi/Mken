import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { originFromRequestHeaders, siteOrigin } from "@/lib/mken/seo";

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  let origin = siteOrigin();
  try {
    origin = originFromRequestHeaders(await headers());
  } catch {
    origin = siteOrigin();
  }

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin/", "/dashboard/", "/staff/", "/api/"],
    },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
