import { NextResponse } from "next/server";
import { canonicalTenantSlug, getServiceRoleDb, getTenantDb } from "@/lib/mken/tenant";
import { issuePaidLiteLicense } from "@/lib/mken/licenses";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import { ensureDeliveryTaskForOrder } from "@/lib/mken/ronaq-delivery-service";
import {
  completeMoyasarWebhookVerification,
  extractMoyasarWebhookEnvelope,
  fetchMoyasarPayment,
  processSaaSBillingPayment,
  verifyMoyasarWebhookAuth,
} from "@/lib/mken/moyasar-billing";
import { resolveMoyasarCredentialsForTenant } from "@/lib/mken/moyasar-tenant";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function extractTenantSlugFromWebhookUrl(requestUrl: string, tenantFromPath?: string): string {
  const fromPath = str(tenantFromPath);
  if (fromPath) return canonicalTenantSlug(fromPath);
  try {
    const parsed = new URL(requestUrl);
    const fromQuery = str(parsed.searchParams.get("tenant"));
    return fromQuery ? canonicalTenantSlug(fromQuery) : "";
  } catch {
    return "";
  }
}

export async function handleMoyasarWebhookRequest(
  request: Request,
  tenantFromPath?: string
): Promise<NextResponse> {
  const rawText = await request.text();
  let rawBody: unknown;
  try {
    rawBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }
  if (!rawBody || typeof rawBody !== "object") {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const urlTenantSlug = extractTenantSlugFromWebhookUrl(request.url, tenantFromPath);
  const resolved = await resolveMoyasarCredentialsForTenant(urlTenantSlug || null);
  if (resolved.error || !resolved.credentials) {
    return NextResponse.json(
      { error: resolved.error || "Failed to resolve Moyasar credentials" },
      { status: resolved.status || 500 }
    );
  }
  const credentials = resolved.credentials;

  const envelope = extractMoyasarWebhookEnvelope(rawBody);
  const authCheck = verifyMoyasarWebhookAuth({
    rawBody: rawText,
    payloadSecretToken: envelope.secretToken,
    headerToken: request.headers.get("x-moyasar-secret-token"),
    signatureHeader: request.headers.get("x-moyasar-signature"),
    expectedSecret: credentials.webhookSecret,
  });
  if (!authCheck.ok) {
    return NextResponse.json({ error: authCheck.error }, { status: authCheck.status });
  }

  if (envelope.eventType === "webhook_verification") {
    const verification = await completeMoyasarWebhookVerification(
      envelope.webhookId,
      envelope.verificationCode,
      credentials.secretKey
    );
    return NextResponse.json(verification.body, { status: verification.status });
  }

  const paymentId = envelope.paymentId;
  if (!paymentId) {
    return NextResponse.json({ error: "Missing payment ID in request body" }, { status: 400 });
  }

  const verified = await fetchMoyasarPayment(paymentId, credentials.secretKey);
  if (verified.error || !verified.payment) {
    return NextResponse.json(
      { error: `Failed to verify payment with provider API: ${verified.error}` },
      { status: 400 }
    );
  }

  const payment = verified.payment;
  const serviceDb = getServiceRoleDb();
  const db = serviceDb || getTenantDb();
  if (!db) return NextResponse.json({ error: "Server configuration error" }, { status: 500 });

  const metadata = payment.metadata || {};
  const metadataSlug = str(metadata.tenant_slug) ? canonicalTenantSlug(str(metadata.tenant_slug)) : "";
  const type =
    str(metadata.type) ||
    (metadata.appointment_id ? "booking" : metadata.order_id ? "order" : "unknown");

  if (credentials.source === "tenant") {
    if (!urlTenantSlug || !metadataSlug || metadataSlug !== urlTenantSlug) {
      return NextResponse.json(
        { error: "Forbidden: Tenant webhook requires matching metadata.tenant_slug" },
        { status: 403 }
      );
    }
    if (type !== "booking" && type !== "cal_booking" && type !== "order") {
      return NextResponse.json(
        { error: `Forbidden: Tenant webhook cannot process payment type "${type}"` },
        { status: 403 }
      );
    }
  } else if (urlTenantSlug && metadataSlug && metadataSlug !== urlTenantSlug) {
    return NextResponse.json({ error: "Forbidden: Payment tenant mismatch" }, { status: 403 });
  }

  const slug = urlTenantSlug || metadataSlug || "default";

  try {
    if (type === "saas_billing") {
      const result = await processSaaSBillingPayment(db, serviceDb, payment);
      return NextResponse.json(result.body, { status: result.status });
    }

    if (payment.status !== "paid" && payment.status !== "captured") {
      return NextResponse.json({
        status: "ignored",
        reason: `Payment status is ${payment.status || "unknown"}`,
      });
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

    if (type === "cal_booking") {
      const appointmentId = str(metadata.appointment_id);
      if (!appointmentId) {
        return NextResponse.json({ error: "Missing appointment_id in payment metadata" }, { status: 400 });
      }
      const { data: calPay, error: calPayErr } = await db
        .from("cal_payments")
        .select("id, amount, status, gateway_payment_id")
        .eq("tenant_id", slug)
        .eq("appointment_id", appointmentId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (calPayErr) throw calPayErr;
      if (!calPay) {
        return NextResponse.json({ error: "Calendar payment record not found" }, { status: 404 });
      }
      if (calPay.status === "paid" && calPay.gateway_payment_id === paymentId) {
        return NextResponse.json({
          success: true,
          message: "Already processed",
          type: "cal_booking",
          id: appointmentId,
        });
      }
      if (Math.abs(paymentAmount - Number(calPay.amount)) > 0.01) {
        return NextResponse.json({ error: "Payment amount mismatch" }, { status: 400 });
      }
      const nowIso = new Date().toISOString();
      // Atomic idempotent update: only transition if not already paid
      const { data: paidRows, error: payUpdErr } = await db
        .from("cal_payments")
        .update({
          status: "paid",
          gateway_provider: "moyasar",
          gateway_payment_id: paymentId,
          method: paymentMethod === "mada" || paymentMethod === "apple_pay" || paymentMethod === "card" ? paymentMethod : "moyasar",
          paid_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", calPay.id)
        .eq("tenant_id", slug)
        .neq("status", "paid")
        .select("id");
      if (payUpdErr) throw payUpdErr;
      if (!paidRows || paidRows.length === 0) {
        return NextResponse.json({
          success: true,
          message: "Already processed",
          type: "cal_booking",
          id: appointmentId,
        });
      }

      await db
        .from("cal_appointments")
        .update({ status: "confirmed", updated_at: nowIso })
        .eq("id", appointmentId)
        .eq("tenant_id", slug)
        .eq("status", "booked");

      await db.from("cal_appointment_audit_logs").insert({
        tenant_id: slug,
        appointment_id: appointmentId,
        actor_type: "system",
        actor_id: "moyasar_webhook",
        action: "status_changed",
        reason: "تأكيد تلقائي بعد سداد العربون عبر ميسر",
        old_values: { payment_status: calPay.status },
        new_values: { payment_status: "paid", status: "confirmed", gateway_payment_id: paymentId },
      });

      return NextResponse.json({ success: true, type: "cal_booking", id: appointmentId });
    }

    if (type === "booking") {
      const appointmentId = str(metadata.appointment_id);
      if (!appointmentId) {
        return NextResponse.json({ error: "Missing appointment_id in payment metadata" }, { status: 400 });
      }
      const { data: apt, error } = await db
        .from("mken_appointments")
        .select("payment_amount, payment_status, payment_id")
        .eq("id", appointmentId)
        .eq("tenant_slug", slug)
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
        .eq("tenant_slug", slug)
        .select();
      if (updErr) throw updErr;
      const row = data?.[0] as { phone?: string } | undefined;
      if (row?.phone) {
        await sendOutboundWhatsapp(slug, row.phone, "تم تأكيد حجزك بعد الدفع بنجاح.", "confirmation", {
          maxBody: 4000,
        });
      }
      return NextResponse.json({ success: true, type: "booking", id: appointmentId });
    }

    if (type === "order") {
      const orderId = str(metadata.order_id);
      if (!orderId) {
        return NextResponse.json({ error: "Missing order_id in payment metadata" }, { status: 400 });
      }
      const { data: ord, error } = await db
        .from("mken_orders")
        .select("payment_amount, payment_status, payment_id")
        .eq("id", orderId)
        .eq("tenant_slug", slug)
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
        .eq("tenant_slug", slug)
        .select();
      if (updErr) throw updErr;
      const row = data?.[0] as
        | {
            phone?: string;
            customer_name?: string;
            district?: string;
            location_address?: string;
            notes?: string;
            fulfillment_mode?: string;
            delivery_insurance_opted_in?: boolean;
            delivery_declared_value_sar?: number | string | null;
            payment_amount?: number | string | null;
            items?: Array<{ serviceTitle?: string; quantity?: number }> | null;
          }
        | undefined;
      if (row?.phone) {
        await sendOutboundWhatsapp(slug, row.phone, "تم تأكيد طلبك بعد الدفع بنجاح.", "order_confirmation", {
          maxBody: 4000,
        });
      }
      if (row?.fulfillment_mode === "ronaq_delivery") {
        const itemsList = Array.isArray(row.items) ? row.items : [];
        const parcelDescription = itemsList.length
          ? `طلب #${orderId} (${itemsList.length} أصناف)`
          : `طلب #${orderId}`;
        try {
          await ensureDeliveryTaskForOrder({
            tenantSlug: slug,
            orderId,
            customerName: row.customer_name || "عميل",
            customerPhone: row.phone || "",
            dropoffDistrict: row.district || "",
            dropoffAddress: row.location_address || row.district || "",
            dropoffNotes: row.notes || "",
            parcelDescription,
            codAmountSar: 0,
            declaredValueSar: Number(row.delivery_declared_value_sar || row.payment_amount || 0),
            insuranceOptedIn: row.delivery_insurance_opted_in === true,
            webhookOrigin: new URL(request.url).origin,
          });
        } catch {
          // Never fail payment confirmation if delivery dispatch encounters an error.
        }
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
