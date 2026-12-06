import type { Metadata } from "next";
import { headers } from "next/headers";
import { PersistHead } from "@/components/seo/PersistHead";
import { hostnameFromHeaders } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import {
  SITE_DEFAULT_DESCRIPTION,
  SITE_DEFAULT_TITLE,
  SITE_NAME,
  loadStorefrontSeo,
  marketingPageMeta,
  noIndexRobots,
  tenantCanonicalOrigin,
  tenantPageMetadata,
} from "@/lib/mken/seo";
import { publicStoreName } from "@/lib/mken/public-name";

export async function generateMetadata(): Promise<Metadata> {
  const host = hostnameFromHeaders(await headers());
  const slug = boundTenantFromHostname(host);
  if (!slug) {
    return {
      ...marketingPageMeta("/book", "حجز موعد", "احجز موعداً لدى منشأة على منصة مكّن من صفحة المنشأة."),
      robots: noIndexRobots,
    };
  }
  const client = await loadStorefrontSeo(slug);
  if (!client) return { title: "المنشأة غير موجودة", robots: noIndexRobots };
  const origin = await tenantCanonicalOrigin(slug);
  return tenantPageMetadata(client, `${origin}/book`, "book");
}

export default async function BookLayout({ children }: { children: React.ReactNode }) {
  const host = hostnameFromHeaders(await headers());
  const slug = boundTenantFromHostname(host);
  const client = slug ? await loadStorefrontSeo(slug) : null;
  const name = client ? publicStoreName(client.slug, client.name) : "";
  const origin = slug ? await tenantCanonicalOrigin(slug) : "";
  const description = client?.subtitle || client?.tagline || (name ? `حجز موعد — ${name}` : "");

  return (
    <>
      {client && name && description ? (
        <PersistHead
          title={`حجز موعد — ${name} | ${SITE_NAME}`}
          description={description}
          canonical={`${origin}/book`}
          replaceTitles={[SITE_DEFAULT_TITLE, "demo", `demo | ${SITE_NAME}`, `${SITE_NAME}`]}
          replaceDescriptions={[SITE_DEFAULT_DESCRIPTION]}
          replaceCanonicals={["https://mken.live/book", "https://www.mken.live/book"]}
        />
      ) : null}
      {children}
    </>
  );
}
