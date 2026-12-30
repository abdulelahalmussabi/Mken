import React, { Suspense } from "react";
import { headers } from "next/headers";
import { hostnameFromHeaders, resolveBoundTenantFromHostname } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { loadPublicStorefrontCached } from "@/lib/mken/catalog-cached";
import {
  buildInitialBookTenantData,
  pickFirstQueryParam,
  resolveBookRequestSlug,
  type BookInitialTenantData,
} from "@/lib/mken/book-page-data";
import BookAppointmentClient, { BookingSkeleton } from "./BookAppointmentClient";

export const dynamic = "force-dynamic";

type BookPageSearchParams = Promise<{
  tenant?: string | string[];
  store?: string | string[];
  client?: string | string[];
  service?: string | string[];
  apt_id?: string | string[];
}>;

export default async function BookAppointmentPage({
  searchParams,
}: {
  searchParams?: BookPageSearchParams;
}) {
  const [hdrs, sp] = await Promise.all([
    headers(),
    searchParams ? searchParams : Promise.resolve({}),
  ]);
  const resolvedSearchParams = (sp || {}) as {
    tenant?: string | string[];
    store?: string | string[];
    client?: string | string[];
    service?: string | string[];
    apt_id?: string | string[];
  };

  const host = hostnameFromHeaders(hdrs);
  let boundSlug: string | null = boundTenantFromHostname(host);
  if (!boundSlug && host) {
    try {
      boundSlug = await resolveBoundTenantFromHostname(host);
    } catch {
      boundSlug = null;
    }
  }

  const initialSlug = resolveBookRequestSlug({
    boundSlug,
    queryTenant: resolvedSearchParams.tenant,
    queryStore: resolvedSearchParams.store,
    queryClient: resolvedSearchParams.client,
  });
  const aptId = pickFirstQueryParam(resolvedSearchParams.apt_id);
  const initialServiceId = pickFirstQueryParam(resolvedSearchParams.service);

  let initialTenant: BookInitialTenantData | null = null;
  if (initialSlug && !aptId) {
    try {
      const storefront = await loadPublicStorefrontCached(initialSlug);
      if (storefront) {
        initialTenant = buildInitialBookTenantData(initialSlug, storefront);
      }
    } catch {
      initialTenant = null;
    }
  }

  return (
    <Suspense fallback={<BookingSkeleton />}>
      <BookAppointmentClient
        initialSlug={initialSlug}
        initialServiceId={initialServiceId}
        initialTenant={initialTenant}
      />
    </Suspense>
  );
}
