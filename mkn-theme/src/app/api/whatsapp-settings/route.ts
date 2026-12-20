import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import {
  checkMerchantWhatsappHealth,
  disconnectMerchantWhatsapp,
  drainTenantWhatsappOutbox,
  exchangeEmbeddedSignupCode,
  fetchWhatsappApi,
  rotateMerchantWhatsappToken,
  saveWhatsappApi,
  subscribeTenantWhatsappWebhook,
  type WhatsappApiPublic,
} from "@/lib/mken/whatsapp";
import { recordWhatsappAdminAudit } from "@/lib/mken/whatsapp-isolation";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  await recordWhatsappAdminAudit(
    getServiceRoleDb(),
    scope.session,
    scope.slug,
    "read",
    "whatsapp_settings"
  );

  const { config, error } = await fetchWhatsappApi(scope.slug);
  if (error || !config) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }
  return NextResponse.json({ success: true, tenant: scope.slug, config });
}

export async function PUT(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = (await request.json()) as Partial<WhatsappApiPublic> & {
      token?: string;
      gatewayToken?: string;
      webhookSecret?: string;
    };
    await recordWhatsappAdminAudit(
      getServiceRoleDb(),
      scope.session,
      scope.slug,
      "update",
      "whatsapp_settings"
    );
    const { config, error, webhook } = await saveWhatsappApi(scope.slug, body);
    if (error || !config) {
      return NextResponse.json({ success: false, message: error }, { status: 400 });
    }
    return NextResponse.json({ success: true, config, webhook });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "whatsapp");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const action = typeof body.action === "string" ? body.action.trim() : "subscribe_webhook";
  await recordWhatsappAdminAudit(
    getServiceRoleDb(),
    scope.session,
    scope.slug,
    action,
    "whatsapp_settings"
  );

  if (action === "health_check") {
    const res = await checkMerchantWhatsappHealth(scope.slug);
    return NextResponse.json(
      { success: res.ok, message: res.message, config: res.config },
      { status: res.ok ? 200 : 400 }
    );
  }

  if (action === "rotate_token") {
    const res = await rotateMerchantWhatsappToken(
      scope.slug,
      typeof body.token === "string" ? body.token : undefined,
      typeof body.tokenExpiresAt === "string" ? body.tokenExpiresAt : undefined
    );
    if (res.error || !res.config) {
      return NextResponse.json({ success: false, message: res.error || "تعذّر تدوير التوكن" }, { status: 400 });
    }
    return NextResponse.json({ success: true, config: res.config, message: "تم تدوير التوكن وتشفيره بنجاح" });
  }

  if (action === "disconnect") {
    const res = await disconnectMerchantWhatsapp(scope.slug);
    if (res.error || !res.config) {
      return NextResponse.json({ success: false, message: res.error || "تعذّر فصل القناة" }, { status: 400 });
    }
    return NextResponse.json({ success: true, config: res.config, message: "تم فصل قناة واتساب لهذه المنشأة" });
  }

  if (action === "embedded_signup_exchange") {
    const res = await exchangeEmbeddedSignupCode(scope.slug, {
      code: typeof body.code === "string" ? body.code : "",
      wabaId: typeof body.wabaId === "string" ? body.wabaId : undefined,
      phoneNumberId: typeof body.phoneNumberId === "string" ? body.phoneNumberId : undefined,
    });
    if (res.error || !res.config) {
      return NextResponse.json({ success: false, message: res.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, config: res.config, message: "تم ربط حساب واتساب عبر Embedded Signup" });
  }

  if (action === "drain_outbox") {
    const drained = await drainTenantWhatsappOutbox(scope.slug);
    return NextResponse.json({ success: true, drained });
  }

  const webhook = await subscribeTenantWhatsappWebhook(scope.slug);
  return NextResponse.json(
    { success: webhook.ok, message: webhook.message, webhook },
    { status: webhook.ok ? 200 : 400 }
  );
}
