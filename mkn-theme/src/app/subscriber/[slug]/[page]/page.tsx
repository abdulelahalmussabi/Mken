import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { hostnameFromHeaders } from "@/lib/mken/tenant-host";
import { StorefrontSitePage } from "@/components/storefront/StorefrontSitePage";
import { fetchPages, isToggleablePageId, resolvePageLabel } from "@/lib/mken/pages";
import { loadStorefrontSeo, noIndexRobots, tenantCanonicalOrigin, tenantPageMetadata } from "@/lib/mken/seo";
import { publicStoreName } from "@/lib/mken/public-name";

type Props = {
  params: Promise<{ slug: string; page: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, page } = await params;
  if (!isToggleablePageId(page)) return { title: "الصفحة غير موجودة", robots: noIndexRobots };
  const client = await loadStorefrontSeo(slug);
  if (!client) return { title: "المنشأة غير موجودة", robots: noIndexRobots };
  const { pages } = await fetchPages(slug);
  const enabled = pages?.enabled[page] !== false;
  const label = resolvePageLabel(pages, page);
  if (!enabled) return { title: label, robots: noIndexRobots };
  const robots =
    client.claimStatus === "unclaimed" || client.claimStatus === "pending" ? noIndexRobots : undefined;
  const reqHost = hostnameFromHeaders(await headers());
  const origin = await tenantCanonicalOrigin(client.slug, reqHost);
  const name = publicStoreName(client.slug, client.name);
  const meta = tenantPageMetadata(client, `${origin}/${page}`, page);
  const pageTitle = `${label} — ${name}`;
  return {
    ...meta,
    title: { absolute: `${pageTitle} | مكّن` },
    openGraph: meta.openGraph ? { ...meta.openGraph, title: pageTitle, url: `${origin}/${page}` } : undefined,
    twitter: meta.twitter ? { ...meta.twitter, title: pageTitle } : undefined,
    ...(robots ? { robots } : {}),
  };
}

export default async function TenantSiteSubpage({ params }: Props) {
  const { slug, page } = await params;
  if (!isToggleablePageId(page)) notFound();
  const { pages } = await fetchPages(slug);
  if (!pages || pages.enabled[page] === false) notFound();
  return <StorefrontSitePage page={page} />;
}
