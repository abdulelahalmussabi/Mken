import type { Metadata } from "next";
import { headers } from "next/headers";
import { StorefrontFrame } from "@/components/storefront/StorefrontFrame";
import { loadPublicStorefrontCached } from "@/lib/mken/catalog-cached";
import { buildStorefrontSsrSummary } from "@/lib/mken/storefront-ssr";
import { hostnameFromHeaders } from "@/lib/mken/tenant-host";
import { PersistHead } from "@/components/seo/PersistHead";
import { publicStoreName } from "@/lib/mken/public-name";
import { getServerI18n } from "@/lib/i18n/server";
import {
  SITE_DEFAULT_DESCRIPTION,
  SITE_DEFAULT_TITLE,
  SITE_NAME,
  loadStorefrontSeo,
  localBusinessJsonLd,
  noIndexRobots,
  tenantCanonicalOrigin,
  tenantPageMetadata,
} from "@/lib/mken/seo";

type Props = {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { locale, t } = await getServerI18n();
  const client = await loadStorefrontSeo(slug);
  if (!client) {
    return { title: t("error.tenantNotFound"), robots: noIndexRobots };
  }
  const reqHost = hostnameFromHeaders(await headers());
  const origin = await tenantCanonicalOrigin(client.slug, reqHost);
  const name = publicStoreName(client.slug, client.name);
  if (client.claimStatus === "unclaimed" || client.claimStatus === "pending") {
    return {
      ...tenantPageMetadata(client, origin, "storefront", locale),
      robots: noIndexRobots,
      title: { absolute: `${t("public.preview.banner", { name })} | ${t("brand.name")}` },
    };
  }
  return tenantPageMetadata(client, origin, "storefront", locale);
}

export default async function SubscriberLayout({ children, params }: Props) {
  const { slug } = await params;
  const reqHost = hostnameFromHeaders(await headers());
  const storefront = await loadPublicStorefrontCached(slug);
  const client = storefront?.client ?? (await loadStorefrontSeo(slug));
  const jsonLd =
    client && client.claimStatus !== "unclaimed" && client.claimStatus !== "pending"
      ? await localBusinessJsonLd(client, { requestHost: reqHost })
      : null;

  const ssrSummary = storefront ? buildStorefrontSsrSummary(storefront) : null;
  const name = client ? publicStoreName(client.slug, client.name) : "";
  const origin = client ? await tenantCanonicalOrigin(client.slug, reqHost) : "";
  const description = client?.subtitle || client?.tagline || (name ? name : "");
  const unclaimed = client?.claimStatus === "unclaimed" || client?.claimStatus === "pending";

  return (
    <>
      {client && name && description ? (
        <PersistHead
          title={unclaimed ? `معاينة غير مفهرسة — ${name} | ${SITE_NAME}` : `${name} | ${SITE_NAME}`}
          description={description}
          canonical={origin}
          replaceTitles={[SITE_DEFAULT_TITLE, client.slug, `${client.slug} | ${SITE_NAME}`, "demo", `demo | ${SITE_NAME}`]}
          replaceDescriptions={[SITE_DEFAULT_DESCRIPTION]}
          replaceCanonicals={[
            "https://mken.live",
            "https://www.mken.live",
            `https://mken.live/subscriber/${client.slug}`,
            `https://www.mken.live/subscriber/${client.slug}`,
          ]}
        />
      ) : null}
      {jsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
          }}
        />
      ) : null}
      <StorefrontFrame slug={slug} ssrSummary={ssrSummary}>{children}</StorefrontFrame>
    </>
  );
}
