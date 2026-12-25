import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getCalendarSetup } from "@/lib/calendar/service";
import {
  getTenantHospitalitySettings,
  listTenantNightlyUnits,
} from "@/lib/calendar/hospitality-service";
import {
  isMissingLicensingColumnError,
  isNightlyLicenseGateEnforced,
  isValidIsoDate,
  isValidLodgingType,
  validateAdminNightlyUnitInput,
  validateNightlyMinStayForLodgingType,
  type LodgingType,
} from "@/lib/calendar/hospitality-engine";
import { TENANT_TABLE, getServiceRoleDb, writeTenantConfig } from "@/lib/mken/tenant";

function normalizeUnitPublicSlug(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const [setup, nightlyUnits, hospitalitySettings] = await Promise.all([
    getCalendarSetup(scope.slug),
    listTenantNightlyUnits(scope.slug),
    getTenantHospitalitySettings(scope.slug),
  ]);
  if (setup.error) {
    return NextResponse.json({ success: false, message: setup.error }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    ...setup,
    nightlyUnits,
    licenseGateEnforced: isNightlyLicenseGateEnforced(),
    hospitalitySettings: {
      vatRegistered: hospitalitySettings.vatRegistered,
      pricesIncludeVat: hospitalitySettings.pricesIncludeVat,
      cancellationPolicyAr: hospitalitySettings.policies.cancellationPolicyAr,
      cancellationPolicyEn: hospitalitySettings.policies.cancellationPolicyEn,
      checkinTime: hospitalitySettings.policies.checkinTime,
      checkoutTime: hospitalitySettings.policies.checkoutTime,
    },
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 500 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const entity = String(body.entity || "").trim();
  const tid = scope.slug;

  if (entity === "branch") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الفرع مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      name,
      address: body.address ? String(body.address) : null,
      phone: body.phone ? String(body.phone) : null,
      timezone: String(body.timezone || "Asia/Riyadh"),
      working_hours: body.workingHours || {},
      is_default: Boolean(body.isDefault),
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_branches").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_branches").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, branch: data });
  }

  if (entity === "staff") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الموظف مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      name,
      role: String(body.role || "specialist"),
      phone: body.phone ? String(body.phone) : null,
      color: String(body.color || "#0ea5e9"),
      working_hours: body.workingHours || {},
      commission_rate: Number(body.commissionRate || 0),
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_staff").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_staff").insert(row).select("*").single();
    const { data, error } = await q;
    if (error || !data) return NextResponse.json({ success: false, message: error?.message || "خطأ" }, { status: 500 });

    const staffId = String((data as Record<string, unknown>).id);
    if (Array.isArray(body.serviceIds)) {
      await db.from("cal_staff_services").delete().eq("tenant_id", tid).eq("staff_id", staffId);
      const links = (body.serviceIds as string[]).filter(Boolean).map((serviceId) => ({
        tenant_id: tid,
        staff_id: staffId,
        service_id: String(serviceId),
      }));
      if (links.length > 0) {
        await db.from("cal_staff_services").insert(links);
      }
    }
    return NextResponse.json({ success: true, staff: data });
  }

  if (entity === "service") {
    const name = String(body.name || "").trim();
    const durationMinutes = Number(body.durationMinutes || 30);
    if (!name || durationMinutes <= 0) {
      return NextResponse.json({ success: false, message: "اسم الخدمة ومدتها مطلوبان" }, { status: 400 });
    }
    const row = {
      tenant_id: tid,
      name,
      description: body.description ? String(body.description) : null,
      category: String(body.category || "salon"),
      duration_minutes: durationMinutes,
      buffer_minutes: Math.max(0, Number(body.bufferMinutes || 0)),
      price: Math.max(0, Number(body.price || 0)),
      deposit_amount: Math.max(0, Number(body.depositAmount || 0)),
      cancellation_policy:
        body.cancellationPolicy === "non_refundable" || body.cancellationPolicy === "partial"
          ? body.cancellationPolicy
          : "refundable",
      partial_refund_percent: Math.min(100, Math.max(0, Number(body.partialRefundPercent ?? 50))),
      currency: String(body.currency || "SAR"),
      staff_required: body.staffRequired !== false,
      resource_type_required: body.resourceTypeRequired ? String(body.resourceTypeRequired) : null,
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_services").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_services").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, service: data });
  }

  if (entity === "resource") {
    const name = String(body.name || "").trim();
    if (!name) return NextResponse.json({ success: false, message: "اسم الغرفة/المورد مطلوب" }, { status: 400 });
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      name,
      resource_type: String(body.resourceType || "chair"),
      booking_unit: body.bookingUnit === "nightly" ? "nightly" : "slot",
      capacity: Math.max(1, Number(body.capacity || 1)),
      working_hours: body.workingHours || null,
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? db.from("cal_resources").update(row).eq("id", String(body.id)).eq("tenant_id", tid).select("*").single()
      : db.from("cal_resources").insert(row).select("*").single();
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, resource: data });
  }

  if (entity === "nightly_unit") {
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json({ success: false, message: "اسم الوحدة الليلية مطلوب" }, { status: 400 });
    }

    const validation = validateAdminNightlyUnitInput({
      lodgingType: body.lodgingType ?? body.lodging_type,
      licenseNumber: body.licenseNumber ?? body.license_number,
      licenseExpiresOn: body.licenseExpiresOn ?? body.license_expires_on,
      classification: body.classification,
      minStay: body.minStay ?? body.min_stay,
    });
    if (!validation.ok || !validation.data) {
      return NextResponse.json(
        { success: false, message: validation.error || "بيانات ترخيص الوحدة غير صالحة" },
        { status: 400 }
      );
    }

    const { lodgingType, licenseNumber, licenseExpiresOn, classification } = validation.data;
    const capacity = Math.max(1, Math.min(50, Math.floor(Number(body.capacity || 1) || 1)));
    const nowIso = new Date().toISOString();
    const isPrivate = lodgingType === "private_hospitality";
    const legacyClassification =
      lodgingType === "private_hospitality"
        ? "private_hospitality"
        : lodgingType === "hotel"
          ? "hotel"
          : "furnished_apartment";

    if (body.id) {
      const legacyUpdateRow: Record<string, unknown> = {
        name,
        capacity,
        is_private_hospitality: isPrivate,
        hospitality_classification: legacyClassification,
        licence_number: licenseNumber,
        licence_period_end: licenseExpiresOn,
        updated_at: nowIso,
      };
      if (body.publicSlug || body.public_slug) {
        const cleanSlug = normalizeUnitPublicSlug(String(body.publicSlug || body.public_slug || ""));
        if (!cleanSlug) {
          return NextResponse.json({ success: false, message: "رمز الوحدة العام غير صالح" }, { status: 400 });
        }
        legacyUpdateRow.public_slug = cleanSlug;
      }
      const updateRow: Record<string, unknown> = {
        ...legacyUpdateRow,
        lodging_type: lodgingType,
        license_number: licenseNumber,
        license_expires_on: licenseExpiresOn,
        classification,
      };
      let res = await db
        .from("cal_nightly_units")
        .update(updateRow)
        .eq("id", String(body.id))
        .eq("tenant_id", tid)
        .select("*")
        .single();
      if (res.error && isMissingLicensingColumnError(res.error)) {
        res = await db
          .from("cal_nightly_units")
          .update(legacyUpdateRow)
          .eq("id", String(body.id))
          .eq("tenant_id", tid)
          .select("*")
          .single();
      }
      if (res.error) return NextResponse.json({ success: false, message: res.error.message }, { status: 500 });
      return NextResponse.json({ success: true, nightlyUnit: res.data });
    }

    let resourceId = body.resourceId ? String(body.resourceId).trim() : "";
    if (!resourceId) {
      const { data: resData, error: resErr } = await db
        .from("cal_resources")
        .insert({
          tenant_id: tid,
          branch_id: body.branchId ? String(body.branchId) : null,
          name,
          resource_type: lodgingType === "hotel" ? "room" : "suite",
          booking_unit: "nightly",
          capacity,
          updated_at: nowIso,
        })
        .select("id")
        .single();
      if (resErr || !resData) {
        return NextResponse.json(
          { success: false, message: resErr?.message || "تعذّر إنشاء مورد الوحدة" },
          { status: 500 }
        );
      }
      resourceId = String((resData as Record<string, unknown>).id);
    }

    const rawSlug = String(body.publicSlug || body.public_slug || "").trim();
    const publicSlug =
      normalizeUnitPublicSlug(rawSlug) ||
      normalizeUnitPublicSlug(`unit-${resourceId.slice(0, 8)}`);

    const legacyInsertRow = {
      tenant_id: tid,
      resource_id: resourceId,
      public_slug: publicSlug,
      name,
      capacity,
      is_active: true,
      is_private_hospitality: isPrivate,
      hospitality_classification: legacyClassification,
      licence_number: licenseNumber,
      licence_period_end: licenseExpiresOn,
      updated_at: nowIso,
    };
    const insertRow = {
      ...legacyInsertRow,
      lodging_type: lodgingType,
      license_number: licenseNumber,
      license_expires_on: licenseExpiresOn,
      classification,
    };

    let insRes = await db
      .from("cal_nightly_units")
      .insert(insertRow)
      .select("*")
      .single();
    if (insRes.error && isMissingLicensingColumnError(insRes.error)) {
      insRes = await db
        .from("cal_nightly_units")
        .insert(legacyInsertRow)
        .select("*")
        .single();
    }
    if (insRes.error) return NextResponse.json({ success: false, message: insRes.error.message }, { status: 500 });
    return NextResponse.json({ success: true, nightlyUnit: insRes.data });
  }

  if (entity === "hospitality_settings") {
    const checkinTime = String(body.checkinTime || "15:00").trim();
    const checkoutTime = String(body.checkoutTime || "12:00").trim();
    const timeRe = /^([01]?\d|2[0-3]):[0-5]\d$/;
    if (!timeRe.test(checkinTime) || !timeRe.test(checkoutTime)) {
      return NextResponse.json(
        { success: false, message: "صيغة وقت تسجيل الدخول أو المغادرة غير صالحة (HH:MM)" },
        { status: 400 }
      );
    }

    // Read the stored tenant row directly from DB (never fall back to seed/default config as write base).
    // Fail closed with 503 if the row cannot be read or does not exist.
    const { data: storedTenantRow, error: readErr } = await db
      .from(TENANT_TABLE)
      .select("id, tenant_slug, config_data")
      .eq("tenant_slug", tid)
      .maybeSingle();

    if (readErr || !storedTenantRow) {
      return NextResponse.json(
        { success: false, message: "تعذّر قراءة بيانات المنشأة من قاعدة البيانات" },
        { status: 503 }
      );
    }

    const storedConfigRaw = (storedTenantRow as Record<string, unknown>).config_data;
    const existingCfg =
      storedConfigRaw && typeof storedConfigRaw === "object"
        ? (storedConfigRaw as Record<string, unknown>)
        : {};
    const nextHospitality = {
      vatRegistered: Boolean(body.vatRegistered),
      pricesIncludeVat: body.pricesIncludeVat !== false,
      cancellationPolicyAr: String(body.cancellationPolicyAr || "").trim().slice(0, 600),
      cancellationPolicyEn: String(body.cancellationPolicyEn || "").trim().slice(0, 600),
      checkinTime,
      checkoutTime,
    };
    const writeRes = await writeTenantConfig(tid, {
      ...existingCfg,
      hospitality: nextHospitality,
    });
    if (writeRes.error) {
      return NextResponse.json({ success: false, message: writeRes.error }, { status: 500 });
    }
    return NextResponse.json({ success: true, hospitalitySettings: nextHospitality });
  }

  if (entity === "nightly_inventory") {
    const resourceId = String(body.resourceId || body.resource_id || "").trim();
    const stayDate = String(body.stayDate || body.stay_date || "").trim();
    if (!resourceId || !isValidIsoDate(stayDate)) {
      return NextResponse.json(
        { success: false, message: "معرّف الوحدة وتاريخ الإقامة الصالح مطلوبان" },
        { status: 400 }
      );
    }

    let unitRes = await db
      .from("cal_nightly_units")
      .select("lodging_type, is_private_hospitality")
      .eq("tenant_id", tid)
      .eq("resource_id", resourceId)
      .maybeSingle();
    if (unitRes.error && isMissingLicensingColumnError(unitRes.error)) {
      unitRes = await db
        .from("cal_nightly_units")
        .select("is_private_hospitality")
        .eq("tenant_id", tid)
        .eq("resource_id", resourceId)
        .maybeSingle();
    }
    const unitRow = unitRes.data;

    if (!unitRow) {
      return NextResponse.json({ success: false, message: "الوحدة الليلية غير موجودة" }, { status: 404 });
    }

    const rawType = (unitRow as Record<string, unknown>).lodging_type;
    const lodgingType: LodgingType = isValidLodgingType(rawType)
      ? rawType
      : (unitRow as Record<string, unknown>).is_private_hospitality === true
        ? "private_hospitality"
        : "unset";

    const minStayCheck = validateNightlyMinStayForLodgingType({
      lodgingType,
      minStay: body.minStay ?? body.min_stay ?? 1,
    });
    if (!minStayCheck.ok) {
      return NextResponse.json({ success: false, message: minStayCheck.error }, { status: 400 });
    }

    const nightlyRateRaw = body.nightlyRate ?? body.nightly_rate;
    const nightlyRate =
      nightlyRateRaw !== undefined && nightlyRateRaw !== null && nightlyRateRaw !== ""
        ? Number(nightlyRateRaw)
        : null;
    if (nightlyRate !== null && (!Number.isFinite(nightlyRate) || nightlyRate < 0)) {
      return NextResponse.json({ success: false, message: "السعر الليلي غير صالح" }, { status: 400 });
    }

    const maxStayRaw = body.maxStay ?? body.max_stay;
    const maxStay =
      maxStayRaw !== undefined && maxStayRaw !== null && maxStayRaw !== ""
        ? Number(maxStayRaw)
        : null;

    const invRow = {
      tenant_id: tid,
      resource_id: resourceId,
      stay_date: stayDate,
      available_count: Math.max(0, Math.floor(Number(body.availableCount ?? body.available_count ?? 1))),
      nightly_rate: nightlyRate,
      currency: String(body.currency || "SAR"),
      min_stay: minStayCheck.minStay,
      max_stay: maxStay !== null && Number.isInteger(maxStay) && maxStay >= minStayCheck.minStay ? maxStay : null,
      closed_to_arrival: Boolean(body.closedToArrival ?? body.closed_to_arrival),
      closed_to_departure: Boolean(body.closedToDeparture ?? body.closed_to_departure),
      stop_sell: Boolean(body.stopSell ?? body.stop_sell),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await db
      .from("cal_nightly_inventory")
      .upsert(invRow, { onConflict: "tenant_id,resource_id,stay_date" })
      .select("*")
      .single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, inventory: data });
  }

  if (entity === "special_hours") {
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || dateFrom).trim();
    if (!dateFrom) {
      return NextResponse.json({ success: false, message: "تاريخ البداية مطلوب" }, { status: 400 });
    }
    const row = {
      tenant_id: tid,
      branch_id: body.branchId ? String(body.branchId) : null,
      staff_id: body.staffId ? String(body.staffId) : null,
      resource_id: body.resourceId ? String(body.resourceId) : null,
      date_from: dateFrom,
      date_to: dateTo,
      is_closed: Boolean(body.isClosed),
      shifts: Array.isArray(body.shifts) ? body.shifts : [],
      label: body.label ? String(body.label) : null,
      kind: String(body.kind || "special"),
    };
    const { data, error } = await db.from("cal_special_hours").insert(row).select("*").single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, specialHours: data });
  }

  return NextResponse.json({ success: false, message: "نوع الكيان غير مدعوم" }, { status: 400 });
}
