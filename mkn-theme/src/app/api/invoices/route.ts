import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { createPosSale } from "@/lib/mken/create-sale";
import { deductBomForSale } from "@/lib/mken/finance";
import { fetchInvoices, summarize } from "@/lib/mken/invoices";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices", { read: true });
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const limit = Number(new URL(request.url).searchParams.get("limit")) || 300;
  const { invoices, error, tableMissing } = await fetchInvoices(scope.slug, limit);
  if (error || !invoices) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    tableMissing: tableMissing || false,
    totals: summarize(invoices),
    invoices,
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = await request.json();
    const result = await createPosSale(scope.slug, body);
    if (result.error || !result.invoice) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّر إصدار الفاتورة", warnings: result.warnings || [] },
        { status: result.status || 500 }
      );
    }
    const bomLines = Array.isArray(body?.items)
      ? (body.items as Array<{ serviceId?: string; qty?: number; quantity?: number }>)
      : [];
    const bomResult = await deductBomForSale(scope.slug, bomLines).catch(() => ({
      deducted: [],
      warnings: [],
    }));
    const warnings = [
      ...(result.warnings || []),
      ...bomResult.warnings.map((msg) => ({ itemId: "", name: msg, remaining: 0, message: msg })),
    ];
    return NextResponse.json(
      { success: true, invoice: result.invoice, warnings, bomDeducted: bomResult.deducted },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
