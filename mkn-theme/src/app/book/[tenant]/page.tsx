import React, { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { loadPublicStorefront } from "@/lib/mken/catalog";
import {
  buildInitialBookTenantData,
  type BookInitialTenantData,
} from "@/lib/mken/book-page-data";
import TenantDirectReferralClient from "./TenantDirectReferralClient";

export const dynamic = "force-dynamic";

export default async function TenantDirectReferralBookingPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: rawTenant } = await params;
  const tenant = String(rawTenant || "").trim().toLowerCase();

  let initialTenant: BookInitialTenantData | null = null;
  if (tenant) {
    try {
      const storefront = await loadPublicStorefront(tenant);
      if (storefront) {
        initialTenant = buildInitialBookTenantData(tenant, storefront);
      }
    } catch {
      initialTenant = null;
    }
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <TenantDirectReferralClient tenant={tenant} initialTenant={initialTenant} />
    </Suspense>
  );
}
