import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  updateOrder,
  type OrderPaymentStatus,
  type OrderStatus,
} from "@/lib/mken/orders";
import { ensureDeliveryTaskForOrder } from "@/lib/mken/ronaq-delivery-service";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await gatedTenantScope(request, "orders");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const { id } = await params;

  try {
    const body = await request.json();
    const updates: {
      status?: OrderStatus;
      paymentStatus?: OrderPaymentStatus;
      notes?: string;
    } = {};

    if (body.status !== undefined) {
      if (!(ORDER_STATUSES as readonly string[]).includes(body.status)) {
        return NextResponse.json({ success: false, message: "حالة غير صحيحة" }, { status: 400 });
      }
      updates.status = body.status;
    }

    if (body.paymentStatus !== undefined) {
      if (!(ORDER_PAYMENT_STATUSES as readonly string[]).includes(body.paymentStatus)) {
        return NextResponse.json(
          { success: false, message: "حالة دفع غير صحيحة" },
          { status: 400 }
        );
      }
      updates.paymentStatus = body.paymentStatus;
    }

    if (typeof body.notes === "string") updates.notes = body.notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { success: false, message: "لا توجد حقول للتحديث" },
        { status: 400 }
      );
    }

    const { order, error, notFound } = await updateOrder(scope.slug, id, updates);
    if (error || !order) {
      return NextResponse.json(
        { success: false, message: error || "تعذّر تحديث الطلب" },
        { status: notFound ? 404 : 500 }
      );
    }

    if (
      order.fulfillmentMode === "ronaq_delivery" &&
      (updates.status === "confirmed" || updates.paymentStatus === "paid")
    ) {
      const codAmountSar = order.paymentStatus === "paid" ? 0 : Number(order.paymentAmount || 0);
      try {
        await ensureDeliveryTaskForOrder({
          tenantSlug: scope.slug,
          orderId: order.id,
          customerName: order.customerName || "عميل",
          customerPhone: order.phone || "",
          dropoffDistrict: order.district || "",
          dropoffAddress: order.locationAddress || order.district || "",
          dropoffNotes: order.notes || "",
          parcelDescription: order.items.length
            ? `طلب #${order.id} (${order.items.length} أصناف)`
            : `طلب #${order.id}`,
          codAmountSar,
          declaredValueSar: Number(order.paymentAmount || 0),
          webhookOrigin: new URL(request.url).origin,
        });
      } catch {
        // Non-fatal: order status update still succeeds; failed dispatch is queued with alert.
      }
    }

    return NextResponse.json({ success: true, order });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
