import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { updateMerchantDeliveryTaskAction } from "@/lib/mken/ronaq-delivery-service";
import type { ClaimStatus, CodReconciliationStatus } from "@/lib/mken/ronaq-delivery-types";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function handleAction(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await gatedTenantScope(request, "orders");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }

  const { id } = await params;
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const action = str(body.action);
  if (action === "ack_alert") {
    const res = await updateMerchantDeliveryTaskAction(scope.slug, id, { type: "ack_alert" });
    return NextResponse.json(
      { success: res.ok, task: res.task, message: res.error },
      { status: res.ok ? 200 : res.status || 400 }
    );
  }
  if (action === "retry_dispatch") {
    const res = await updateMerchantDeliveryTaskAction(scope.slug, id, { type: "retry_dispatch" });
    return NextResponse.json(
      { success: res.ok, task: res.task, message: res.error || "تمت إعادة إرسال مهمة التوصيل" },
      { status: res.ok ? 200 : res.status || 502 }
    );
  }
  if (action === "cancel") {
    const res = await updateMerchantDeliveryTaskAction(scope.slug, id, {
      type: "cancel",
      reason: str(body.reason) || "merchant_cancelled",
    });
    return NextResponse.json(
      { success: res.ok, task: res.task, message: res.error || "تم إلغاء مهمة التوصيل" },
      { status: res.ok ? 200 : res.status || 400 }
    );
  }
  if (action === "update_cod") {
    const res = await updateMerchantDeliveryTaskAction(scope.slug, id, {
      type: "update_cod",
      status: str(body.codStatus) as CodReconciliationStatus,
      notes: typeof body.notes === "string" ? body.notes : undefined,
    });
    return NextResponse.json(
      { success: res.ok, task: res.task, message: res.error || "تم تحديث حالة COD" },
      { status: res.ok ? 200 : res.status || 400 }
    );
  }
  if (action === "update_claim") {
    const res = await updateMerchantDeliveryTaskAction(scope.slug, id, {
      type: "update_claim",
      status: str(body.claimStatus) as ClaimStatus,
      notes: typeof body.notes === "string" ? body.notes : undefined,
    });
    return NextResponse.json(
      { success: res.ok, task: res.task, message: res.error || "تم تحديث حالة المطالبة" },
      { status: res.ok ? 200 : res.status || 400 }
    );
  }

  return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleAction(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleAction(request, context);
}
