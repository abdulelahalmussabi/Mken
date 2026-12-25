import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { canAccessQueueStaffAdmin } from "@/lib/mken/queue-staff";
import {
  clearRonaqDeliverySecrets,
  fetchPublicRonaqDeliverySettings,
  saveRonaqDeliverySettings,
  type SaveRonaqDeliverySettingsInput,
} from "@/lib/mken/ronaq-delivery-settings";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "orders");
  if (!scope.slug || !scope.session) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }
  if (!canAccessQueueStaffAdmin(scope.session)) {
    return NextResponse.json(
      { success: false, message: "إعدادات التوصيل متاحة لمدير المنشأة فقط" },
      { status: 403 }
    );
  }

  const origin = new URL(request.url).origin;
  const result = await fetchPublicRonaqDeliverySettings(scope.slug, origin);
  if (result.error || !result.settings) {
    return NextResponse.json(
      { success: false, message: result.error || "تعذّر قراءة إعدادات التوصيل" },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, settings: result.settings });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "orders");
  if (!scope.slug || !scope.session) {
    return NextResponse.json(
      { success: false, message: scope.message || "يلزم تسجيل الدخول" },
      { status: scope.status || 401 }
    );
  }
  if (!canAccessQueueStaffAdmin(scope.session)) {
    return NextResponse.json(
      { success: false, message: "إعدادات التوصيل متاحة لمدير المنشأة فقط" },
      { status: 403 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "طلب JSON غير صالح" }, { status: 400 });
  }

  const origin = new URL(request.url).origin;
  const action = str(body.action) || "save";

  if (action === "clear_secrets") {
    const cleared = await clearRonaqDeliverySecrets(scope.slug, origin);
    if (cleared.error || !cleared.settings) {
      return NextResponse.json(
        { success: false, message: cleared.error || "تعذّر مسح مفاتيح رونق" },
        { status: cleared.status || 500 }
      );
    }
    return NextResponse.json({
      success: true,
      message: "تم مسح مفاتيح رونق وإيقاف التوصيل لهذه المنشأة",
      settings: cleared.settings,
    });
  }

  if (action === "save") {
    const input: SaveRonaqDeliverySettingsInput = {};
    if (body.enabled !== undefined) input.enabled = Boolean(body.enabled);
    if (body.apiBaseUrl !== undefined) input.apiBaseUrl = str(body.apiBaseUrl);
    if (body.merchantExternalId !== undefined) input.merchantExternalId = str(body.merchantExternalId);
    if (body.apiKey !== undefined && str(body.apiKey)) input.apiKey = str(body.apiKey);
    if (body.webhookSecret !== undefined && str(body.webhookSecret)) {
      input.webhookSecret = str(body.webhookSecret);
    }
    if (Array.isArray(body.coverageAreas)) {
      input.coverageAreas = body.coverageAreas.map((a) => String(a));
    }
    if (body.workingHours && typeof body.workingHours === "object") {
      const wh = body.workingHours as Record<string, unknown>;
      input.workingHours = {
        start: typeof wh.start === "string" ? wh.start : undefined,
        end: typeof wh.end === "string" ? wh.end : undefined,
        days: Array.isArray(wh.days) ? wh.days.map(Number) : undefined,
      };
    }
    if (body.feePayer === "customer" || body.feePayer === "merchant") {
      input.feePayer = body.feePayer;
    }
    if (body.deliveryFeeSar !== undefined) input.deliveryFeeSar = Number(body.deliveryFeeSar);
    if (body.estimatedMinutes !== undefined) input.estimatedMinutes = Number(body.estimatedMinutes);
    if (body.minOrderSar !== undefined) input.minOrderSar = Number(body.minOrderSar);
    if (body.maxParcelValueSar !== undefined) input.maxParcelValueSar = Number(body.maxParcelValueSar);
    if (body.maxParcelWeightKg !== undefined) input.maxParcelWeightKg = Number(body.maxParcelWeightKg);
    if (body.codEnabled !== undefined) input.codEnabled = Boolean(body.codEnabled);
    if (body.insuranceEnabled !== undefined) input.insuranceEnabled = Boolean(body.insuranceEnabled);
    if (body.insuranceFeeSar !== undefined) input.insuranceFeeSar = Number(body.insuranceFeeSar);
    if (body.liabilityCapSar !== undefined) input.liabilityCapSar = Number(body.liabilityCapSar);
    if (body.makkanCommissionRateBps !== undefined) {
      input.makkanCommissionRateBps = Number(body.makkanCommissionRateBps);
    }
    if (body.ronaqShareMode === "fixed" || body.ronaqShareMode === "percentage") {
      input.ronaqShareMode = body.ronaqShareMode;
    }
    if (body.ronaqShareValue !== undefined) input.ronaqShareValue = Number(body.ronaqShareValue);

    const saved = await saveRonaqDeliverySettings(scope.slug, input, origin);
    if (saved.error || !saved.settings) {
      return NextResponse.json(
        { success: false, message: saved.error || "تعذّر حفظ إعدادات التوصيل" },
        { status: saved.status || 400 }
      );
    }
    return NextResponse.json({
      success: true,
      message: "تم حفظ إعدادات التوصيل عبر رونق الخيال بنجاح",
      settings: saved.settings,
    });
  }

  return NextResponse.json({ success: false, message: "الإجراء المطلوب غير مدعوم" }, { status: 400 });
}
