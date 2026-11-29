import { NextResponse } from "next/server";
import { getServiceRoleDb, getTenantDb } from "@/lib/mken/tenant";
import { issuePaidLiteLicense } from "@/lib/mken/licenses";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import {
  completeMoyasarWebhookVerification,
  extractMoyasarWebhookEnvelope,
  fetchMoyasarPayment,
  processSaaSBillingPayment,
  verifyMoyasarWebhookSecret,
} from "@/lib/mken/moyasar-billing";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const envelope = extractMoyasarWebhookEnvelope(rawBody);
  const authCheck = verifyMoyasarWebhookSecret(
    envelope.secretToken,
    request.headers.get("x-moyasar-secret-token")
  );
  if (!authCheck.ok) {
    return NextResponse.json({ error: authCheck.error }, { status: authCheck.status });
  }

  if (envelope.eventType === "webhook_verification") {
    const verification = await completeMoyasarWebhookVerification(
      envelope.webhookId,
      envelope.verificationCode
    );
    return NextResponse.json(verification.body, { status: verification.status });
  }

  const paymentId = envelope.paymentId;
  if (!paymentId) return NextResponse.json({ error: "Missing payment ID in request body" }, { status: 400 });

  const verified = await fetchMoyasarPayment(paymentId);
  if (verified.error || !verified.payment) {
    return NextResponse.json({ error: `Failed to verify payment with provider API: ${verified.error}` }, { status: 400 });
  }

  const payment = verified.payment;
  const serviceDb = getServiceRoleDb();
  const db = serviceDb || getTenantDb();
  if (!db) return NextResponse.json({ error: "Server configuration error" }, { status: 500 });

  const metadata = payment.metadata || {};
  const type = str(metadata.type) || (metadata.appointment_id ? "booking" : metadata.order_id ? "order" : "unknown");
  const slug = str(metadata.tenant_slug) || "default";

  try {
    if (type === "saas_billing") {
      const result = await processSaaSBillingPayment(db, serviceDb, payment);
      return NextResponse.json(result.body, { status: result.status });
    }

    if (payment.status !== "paid" && payment.status !== "captured") {
      return NextResponse.json({ status: "ignored", reason: `Payment status is ${payment.status || "unknown"}` });
    }

    const paymentMethod = payment.source?.company || payment.source?.type || "online";
    const paymentAmount = (payment.amount || 0) / 100;

    if (type === "mken_lite_license") {
      const result = await issuePaidLiteLicense({
        paymentId,
        amountHalalah: payment.amount || 0,
        metadata,
      });
      return NextResponse.json(result.body, { status: result.status });
    }

    if (type === "booking") {
      const appointmentId = str(metadata.appointment_id);
      if (!appointmentId) return NextResponse.json({ error: "Missing appointment_id in payment metadata" }, { status: 400 });
      const { data: apt, error } = await db
        .from("mken_appointments")
        .select("payment_amount, payment_status, payment_id")
        .eq("id", appointmentId)
        .maybeSingle();
      if (error) throw error;
      if (!apt) return NextResponse.json({ error: "Appointment not found in database" }, { status: 400 });
      if (apt.payment_status === "paid" && apt.payment_id === paymentId) {
        return NextResponse.json({ success: true, message: "Already processed", type: "booking", id: appointmentId });
      }
      if (Math.abs(paymentAmount - Number(apt.payment_amount)) > 0.01) {
        return NextResponse.json({ error: "Payment amount mismatch" }, { status: 400 });
      }
      const { data, error: updErr } = await db
        .from("mken_appointments")
        .update({
          payment_status: "paid",
          payment_id: paymentId,
          payment_method: paymentMethod,
          payment_amount: paymentAmount,
          status: "confirmed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", appointmentId)
        .select();
      if (updErr) throw updErr;
      const row = data?.[0] as { phone?: string } | undefined;
      if (row?.phone) {
        await sendOutboundWhatsapp(slug, row.phone, "تم تأكيد حجزك بعد الدفع بنجاح.", "confirmation", { maxBody: 4000 });
      }
      return NextResponse.json({ success: true, type: "booking", id: appointmentId });
    }

    if (type === "order") {
      const orderId = str(metadata.order_id);
      if (!orderId) return NextResponse.json({ error: "Missing order_id in payment metadata" }, { status: 400 });
      const { data: ord, error } = await db
        .from("mken_orders")
        .select("payment_amount, payment_status, payment_id")
        .eq("id", orderId)
        .maybeSingle();
      if (error) throw error;
      if (!ord) return NextResponse.json({ error: "Order not found in database" }, { status: 400 });
      if (ord.payment_status === "paid" && ord.payment_id === paymentId) {
        return NextResponse.json({ success: true, message: "Already processed", type: "order", id: orderId });
      }
      if (Math.abs(paymentAmount - Number(ord.payment_amount)) > 0.01) {
        return NextResponse.json({ error: "Payment amount mismatch" }, { status: 400 });
      }
      const { data, error: updErr } = await db
        .from("mken_orders")
        .update({
          payment_status: "paid",
          payment_id: paymentId,
          payment_method: paymentMethod,
          payment_amount: paymentAmount,
          status: "confirmed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId)
        .select();
      if (updErr) throw updErr;
      const row = data?.[0] as { phone?: string } | undefined;
      if (row?.phone) {
        await sendOutboundWhatsapp(slug, row.phone, "تم تأكيد طلبك بعد الدفع بنجاح.", "order_confirmation", { maxBody: 4000 });
      }
      return NextResponse.json({ success: true, type: "order", id: orderId });
    }

    return NextResponse.json({ status: "ignored", reason: "Unrecognized metadata type or fields" });
  } catch (err) {
    return NextResponse.json(
      { error: `Internal Server Error: ${err instanceof Error ? err.message : "unknown"}` },
      { status: 500 }
    );
  }
}
