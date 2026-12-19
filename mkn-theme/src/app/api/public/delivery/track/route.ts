import { NextResponse } from "next/server";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { fetchPublicCustomerTracking } from "@/lib/mken/ronaq-delivery-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = (url.searchParams.get("token") || "").trim();
  if (!token) {
    return NextResponse.json({ success: false, message: "رمز التتبع مطلوب" }, { status: 400 });
  }

  const bound = await resolveBoundTenant(request);
  const result = await fetchPublicCustomerTracking(token, bound);
  if (!result.view) {
    return NextResponse.json(
      { success: false, message: result.error || "تعذّر العثور على بيانات التتبع" },
      { status: result.status }
    );
  }

  return NextResponse.json(
    { success: true, tracking: result.view },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
