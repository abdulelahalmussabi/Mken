import { NextResponse } from "next/server";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { canonicalTenantSlug, fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import {
  buildRonaqDeliveryQuote,
  readStoredRonaqDelivery,
} from "@/lib/mken/ronaq-delivery-settings";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalNum(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

async function handleQuote(
  request: Request,
  params: {
    tenant?: string;
    orderSubtotalSar?: number;
    parcelWeightKg?: number;
    declaredValueSar?: number;
    district?: string;
  }
) {
  const bound = await resolveBoundTenant(request);
  const requested = str(params.tenant);
  const slug = bound
    ? canonicalTenantSlug(bound)
    : requested
      ? canonicalTenantSlug(requested)
      : "";

  if (!slug || isPlatformSlug(slug)) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }
  if (bound && requested && canonicalTenantSlug(requested) !== slug) {
    return NextResponse.json({ success: false, message: "غير مصرح بالوصول لمنشأة أخرى" }, { status: 403 });
  }

  const row = await fetchTenantRow(slug);
  if (!row) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const stored = readStoredRonaqDelivery(row.config_data);
  const quote = buildRonaqDeliveryQuote(stored, {
    orderSubtotalSar: params.orderSubtotalSar,
    parcelWeightKg: params.parcelWeightKg,
    declaredValueSar: params.declaredValueSar,
    district: params.district,
  });

  return NextResponse.json({ success: true, tenant: slug, quote });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return handleQuote(request, {
    tenant: url.searchParams.get("tenant") || undefined,
    orderSubtotalSar: optionalNum(url.searchParams.get("subtotal")),
    parcelWeightKg: optionalNum(url.searchParams.get("weightKg")),
    declaredValueSar: optionalNum(url.searchParams.get("declaredValue")),
    district: url.searchParams.get("district") || undefined,
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }
  return handleQuote(request, {
    tenant: str(body.tenant || body.tenantSlug),
    orderSubtotalSar: optionalNum(body.orderSubtotalSar ?? body.subtotal),
    parcelWeightKg: optionalNum(body.parcelWeightKg ?? body.weightKg),
    declaredValueSar: optionalNum(body.declaredValueSar ?? body.declaredValue),
    district: str(body.district),
  });
}
