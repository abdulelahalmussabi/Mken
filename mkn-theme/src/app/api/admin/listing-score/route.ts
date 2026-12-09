import { NextResponse } from "next/server";
import { resolveTenantScope } from "@/lib/auth/scope";
import { scoreListingFromMapsUrl } from "@/lib/mken/listing-score";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: { mapsUrl?: string } = {};
  try {
    body = (await request.json()) as { mapsUrl?: string };
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const mapsUrl = typeof body.mapsUrl === "string" ? body.mapsUrl.trim() : "";
  if (!mapsUrl) {
    return NextResponse.json(
      { success: false, message: "الصق رابط خرائط جوجل أو place_id أولاً" },
      { status: 400 }
    );
  }

  const scored = await scoreListingFromMapsUrl(mapsUrl);
  if (scored.error || !scored.result) {
    return NextResponse.json(
      { success: false, message: scored.error || "تعذّر حساب درجة اكتمال الملف" },
      { status: 400 }
    );
  }

  return NextResponse.json({
    success: true,
    ...scored.result,
  });
}
