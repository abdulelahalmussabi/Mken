import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  beginContactsConnect,
  disconnectContacts,
  fetchContactsSyncStatus,
  queueCustomerTouch,
  requestContactsBackfill,
  setContactsSyncEnabled,
} from "@/lib/mken/google-contacts";

export const maxDuration = 300;

function hostFrom(request: Request): string {
  return request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "crm");
  if (!scope.slug) {
    return NextResponse.json({ success: false, message: scope.message }, { status: scope.status || 401 });
  }
  const status = await fetchContactsSyncStatus(scope.slug);
  return NextResponse.json({ success: true, tenant: scope.slug, ...status });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "crm");
  if (!scope.slug) {
    return NextResponse.json({ success: false, message: scope.message }, { status: scope.status || 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const action = typeof body.action === "string" ? body.action : "";
  const consent = body.consent === true;

  if (action === "connect") {
    const started = await beginContactsConnect(scope.slug, hostFrom(request), consent);
    if (started.error || !started.url) {
      return NextResponse.json({ success: false, message: started.error }, { status: started.status || 400 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, url: started.url });
  }

  if (action === "enable" || action === "disable") {
    const result = await setContactsSyncEnabled(scope.slug, action === "enable", consent, hostFrom(request));
    if (result.error && !result.url) {
      return NextResponse.json({ success: false, message: result.error }, { status: result.status || 400 });
    }
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      needsConnect: result.needsConnect || false,
      url: result.url,
    });
  }

  if (action === "disconnect") {
    const result = await disconnectContacts(scope.slug);
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: result.status || 500 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, disconnected: true });
  }

  if (action === "retry") {
    const result = await requestContactsBackfill(scope.slug);
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: result.status || 400 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, queued: true });
  }

  if (action === "touch") {
    const customerId = typeof body.customerId === "string" ? body.customerId.trim() : "";
    if (!customerId || customerId.length > 80) {
      return NextResponse.json({ success: false, message: "معرّف العميل غير صالح" }, { status: 400 });
    }
    const result = await queueCustomerTouch(scope.slug, customerId);
    if (result.error) {
      return NextResponse.json({ success: false, message: result.error }, { status: result.status || 404 });
    }
    return NextResponse.json({ success: true, tenant: scope.slug, queued: true });
  }

  return NextResponse.json({ success: false, message: "إجراء غير معروف" }, { status: 400 });
}
