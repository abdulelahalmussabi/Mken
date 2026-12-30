import { NextResponse } from "next/server";
import { resolveTenantScope } from "@/lib/auth/scope";
import {
  fetchTenantSettings,
  updateTenantSettings,
  validateSettings,
  type SettingsUpdate,
} from "@/lib/mken/settings";
import { t } from "@/lib/i18n";
import { getRequestLocale } from "@/lib/i18n/server";

export async function GET(request: Request) {
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const { settings, error } = await fetchTenantSettings(scope.slug);
  if (error || !settings) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  return NextResponse.json({ success: true, tenant: scope.slug, settings });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function handleUpdate(request: Request) {
  const reqLocale = getRequestLocale(request);
  const scope = await resolveTenantScope(request);
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = await request.json();
    const update: SettingsUpdate = {};

    if (isObject(body.brand)) update.brand = body.brand as SettingsUpdate["brand"];
    if (typeof body.phone === "string") update.phone = body.phone;
    if (typeof body.heroImage === "string") update.heroImage = body.heroImage;
    if (typeof body.commercialRegistryName === "string") {
      update.commercialRegistryName = body.commercialRegistryName;
    }
    if (typeof body.commercialRegistryNumber === "string") {
      update.commercialRegistryNumber = body.commercialRegistryNumber;
    }
    if (isObject(body.social)) update.social = body.social as SettingsUpdate["social"];
    if (isObject(body.emails)) update.emails = body.emails as SettingsUpdate["emails"];
    if (isObject(body.serviceArea)) {
      update.serviceArea = body.serviceArea as SettingsUpdate["serviceArea"];
    }
    if (isObject(body.locationConfig)) {
      update.locationConfig = body.locationConfig as SettingsUpdate["locationConfig"];
    }
    if (body.bookingWorkingHours === null || isObject(body.bookingWorkingHours)) {
      update.bookingWorkingHours = body.bookingWorkingHours as SettingsUpdate["bookingWorkingHours"];
    }
    if (
      Object.prototype.hasOwnProperty.call(body, "bookingShowOpenStatus") &&
      body.bookingShowOpenStatus !== undefined
    ) {
      update.bookingShowOpenStatus = body.bookingShowOpenStatus as SettingsUpdate["bookingShowOpenStatus"];
    }
    if (
      Object.prototype.hasOwnProperty.call(body, "showLocation") &&
      body.showLocation !== undefined
    ) {
      update.showLocation = body.showLocation as SettingsUpdate["showLocation"];
    }
    if (
      Object.prototype.hasOwnProperty.call(body, "bookingEnabled") &&
      body.bookingEnabled !== undefined
    ) {
      update.bookingEnabled = body.bookingEnabled as SettingsUpdate["bookingEnabled"];
    }
    if (body.theme === null || isObject(body.theme)) {
      update.theme = body.theme as SettingsUpdate["theme"];
    }
    if (isObject(body.i18n)) {
      update.i18n = body.i18n as SettingsUpdate["i18n"];
    }
    if (body.translations === null || isObject(body.translations)) {
      update.translations = body.translations as SettingsUpdate["translations"];
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json(
        { success: false, message: t(reqLocale, "error.noFieldsToUpdate") },
        { status: 400 }
      );
    }

    const invalid = validateSettings(update);
    if (invalid) {
      return NextResponse.json({ success: false, message: invalid }, { status: 400 });
    }

    const { settings, error } = await updateTenantSettings(scope.slug, update);
    if (error || !settings) {
      return NextResponse.json(
        { success: false, message: error || t(reqLocale, "error.saveFailed") },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, tenant: scope.slug, settings });
  } catch {
    return NextResponse.json({ success: false, message: t(reqLocale, "error.invalidRequest") }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  return handleUpdate(request);
}

export async function PATCH(request: Request) {
  return handleUpdate(request);
}
