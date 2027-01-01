import { NextResponse } from "next/server";
import { OPERATOR_FORBIDDEN_MESSAGE } from "@/lib/auth/operator-scope";
import {
  isGrantablePlatformWaCapability,
  PLATFORM_WA_CAMPAIGN_APPROVE,
  PLATFORM_WA_CAPABILITIES,
} from "@/lib/auth/platform-whatsapp-capabilities";
import { requirePlatformWhatsappAccess } from "@/lib/mken/platform-whatsapp";
import { getServiceRoleDb } from "@/lib/mken/tenant";
import { writeStrictWhatsappAudit } from "@/lib/mken/whatsapp-audit";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

interface SafeOperatorRow {
  id: string;
  email: string;
  display_name?: string | null;
  role?: string | null;
  active?: boolean | null;
}

interface CapabilityRow {
  id: string;
  operator_id: string;
  capability: string;
  granted_by: string;
  granted_at: string;
  revoked_at?: string | null;
  revoked_by?: string | null;
}

function mapGrant(row: CapabilityRow, op: SafeOperatorRow | undefined) {
  return {
    id: row.id,
    operatorId: row.operator_id,
    operatorEmail: op?.email || "",
    operatorDisplayName: op?.display_name || "",
    operatorActive: op?.active === true,
    capability: row.capability,
    active: row.revoked_at == null,
    grantedBy: row.granted_by,
    grantedAt: row.granted_at,
    revokedAt: row.revoked_at ?? null,
    revokedBy: row.revoked_by ?? null,
  };
}

export async function GET(request: Request) {
  const access = await requirePlatformWhatsappAccess(request, "platform_wa.read");
  if (!access.ok) {
    if (
      access.status === 403 &&
      access.session &&
      (access.session.role === "super" || access.session.role === "operator")
    ) {
      await writeStrictWhatsappAudit(getServiceRoleDb(), {
        session: access.session,
        action: "platform_wa.denied",
        resource: `platform_whatsapp_capabilities:${access.reason}`,
        outcome: "denied",
      });
    }
    return NextResponse.json(
      { success: false, message: access.message },
      { status: access.status, headers: NO_STORE_HEADERS }
    );
  }

  if (access.session.role !== "super") {
    await writeStrictWhatsappAudit(getServiceRoleDb(), {
      session: access.session,
      action: "platform_wa.denied",
      resource: "platform_whatsapp_capabilities:super_only",
      outcome: "denied",
    });
    return NextResponse.json(
      { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const audit = await writeStrictWhatsappAudit(db, {
    session: access.session,
    action: "platform_wa.capabilities_list",
    resource: "platform_whatsapp_capabilities",
    outcome: "allowed",
  });
  if (!audit.ok) {
    return NextResponse.json(
      { success: false, message: "تعذّر تسجيل سجل التدقيق الإلزامي — تم إيقاف الطلب." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const [opsRes, capsRes] = await Promise.all([
    db
      .from("platform_operators")
      .select("id, email, display_name, role, active")
      .order("email", { ascending: true }),
    db
      .from("mken_platform_operator_capabilities")
      .select("id, operator_id, capability, granted_by, granted_at, revoked_at, revoked_by")
      .order("granted_at", { ascending: false }),
  ]);

  if (opsRes.error || capsRes.error) {
    return NextResponse.json(
      { success: false, message: "تعذّر تحميل صلاحيات مشغّلي واتساب المنصة." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const operatorRows = (Array.isArray(opsRes.data) ? opsRes.data : []) as SafeOperatorRow[];
  const capabilityRows = (Array.isArray(capsRes.data) ? capsRes.data : []) as CapabilityRow[];

  const opById = new Map<string, SafeOperatorRow>();
  const operators = operatorRows.map((op) => {
    opById.set(op.id, op);
    return {
      id: op.id,
      email: op.email,
      displayName: op.display_name || "",
      role: op.role || "operator",
      active: op.active === true,
    };
  });

  const grants = capabilityRows.map((row) => mapGrant(row, opById.get(row.operator_id)));

  return NextResponse.json(
    {
      success: true,
      capabilities: PLATFORM_WA_CAPABILITIES,
      operators,
      grants,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  let parsedBody: unknown;
  let parseFailed = false;
  try {
    parsedBody = await request.json();
  } catch {
    parseFailed = true;
  }

  const access = await requirePlatformWhatsappAccess(
    request,
    PLATFORM_WA_CAMPAIGN_APPROVE,
    parseFailed ? undefined : parsedBody
  );
  if (!access.ok) {
    if (
      access.status === 403 &&
      access.session &&
      (access.session.role === "super" || access.session.role === "operator")
    ) {
      await writeStrictWhatsappAudit(getServiceRoleDb(), {
        session: access.session,
        action: "platform_wa.denied",
        resource: `platform_whatsapp_capabilities_write:${access.reason}`,
        outcome: "denied",
      });
    }
    return NextResponse.json(
      { success: false, message: access.message },
      { status: access.status, headers: NO_STORE_HEADERS }
    );
  }

  if (access.session.role !== "super") {
    await writeStrictWhatsappAudit(getServiceRoleDb(), {
      session: access.session,
      action: "platform_wa.denied",
      resource: "platform_whatsapp_capabilities_write:super_only",
      outcome: "denied",
    });
    return NextResponse.json(
      { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (parseFailed || !parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return NextResponse.json(
      { success: false, message: "بيانات الطلب غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = parsedBody as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const capability = typeof body.capability === "string" ? body.capability.trim() : "";
  const operatorId = typeof body.operatorId === "string" ? body.operatorId.trim() : "";
  const operatorEmailRaw =
    typeof body.operatorEmail === "string"
      ? body.operatorEmail
      : typeof body.email === "string"
        ? body.email
        : "";
  const operatorEmail = operatorEmailRaw.trim().toLowerCase();

  if (action !== "grant" && action !== "revoke") {
    return NextResponse.json(
      { success: false, message: "الإجراء المطلوب يجب أن يكون grant أو revoke." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (capability === PLATFORM_WA_CAMPAIGN_APPROVE) {
    return NextResponse.json(
      {
        success: false,
        message: "صلاحية اعتماد الحملات (platform_wa.campaign_approve) محصورة بالمشرف العام فقط ولا يمكن منحها لمشغّل.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!isGrantablePlatformWaCapability(capability)) {
    return NextResponse.json(
      { success: false, message: "الصلاحية المحددة غير معروفة أو غير مسموح بها." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!operatorId && !operatorEmail) {
    return NextResponse.json(
      { success: false, message: "يجب تحديد معرّف المشغّل (operatorId) أو بريده الإلكتروني." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const opQuery = db
    .from("platform_operators")
    .select("id, email, display_name, role, active");
  const { data: opData, error: opErr } = await (operatorId
    ? opQuery.eq("id", operatorId)
    : opQuery.eq("email", operatorEmail)
  )
    .limit(1)
    .maybeSingle();

  if (opErr) {
    return NextResponse.json(
      { success: false, message: "تعذّر التحقق من حساب المشغّل." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const operator = opData as SafeOperatorRow | null;
  if (!operator) {
    return NextResponse.json(
      { success: false, message: "حساب المشغّل غير موجود." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (operator.role !== "operator") {
    return NextResponse.json(
      { success: false, message: "الحساب المحدد لا يملك دور مشغّل صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (action === "grant" && operator.active !== true) {
    return NextResponse.json(
      { success: false, message: "لا يمكن منح صلاحية لحساب مشغّل غير نشط." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Strict audit BEFORE performing any capability mutation.
  const auditAction =
    action === "grant" ? "platform_wa.capability_grant" : "platform_wa.capability_revoke";
  const audit = await writeStrictWhatsappAudit(db, {
    session: access.session,
    action: auditAction,
    resource: `operator:${operator.id}:capability:${capability}`,
    outcome: "attempt",
  });
  if (!audit.ok) {
    return NextResponse.json(
      { success: false, message: "تعذّر تسجيل سجل التدقيق الإلزامي — لم يتم تعديل أي صلاحية." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const actor = access.session.email || "super_admin";
  const nowIso = new Date().toISOString();

  if (action === "grant") {
    const { data: saved, error: saveErr } = await db
      .from("mken_platform_operator_capabilities")
      .upsert(
        {
          operator_id: operator.id,
          capability,
          granted_by: actor,
          granted_at: nowIso,
          revoked_at: null,
          revoked_by: null,
        },
        { onConflict: "operator_id,capability" }
      )
      .select("id, operator_id, capability, granted_by, granted_at, revoked_at, revoked_by")
      .maybeSingle();

    if (saveErr || !saved) {
      return NextResponse.json(
        { success: false, message: "تعذّر حفظ الصلاحية في قاعدة البيانات." },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        action: "grant",
        grant: mapGrant(saved as CapabilityRow, operator),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  // Soft revocation only (never hard-delete).
  const { data: updatedRows, error: updErr } = await db
    .from("mken_platform_operator_capabilities")
    .update({
      revoked_at: nowIso,
      revoked_by: actor,
    })
    .eq("operator_id", operator.id)
    .eq("capability", capability)
    .is("revoked_at", null)
    .select("id, operator_id, capability, granted_by, granted_at, revoked_at, revoked_by");

  if (updErr) {
    return NextResponse.json(
      { success: false, message: "تعذّر إلغاء الصلاحية في قاعدة البيانات." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const updatedList = (Array.isArray(updatedRows) ? updatedRows : []) as CapabilityRow[];
  if (updatedList.length > 0) {
    return NextResponse.json(
      {
        success: true,
        action: "revoke",
        grant: mapGrant(updatedList[0], operator),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const { data: existing, error: existingErr } = await db
    .from("mken_platform_operator_capabilities")
    .select("id, operator_id, capability, granted_by, granted_at, revoked_at, revoked_by")
    .eq("operator_id", operator.id)
    .eq("capability", capability)
    .limit(1)
    .maybeSingle();

  if (existingErr) {
    return NextResponse.json(
      { success: false, message: "تعذّر قراءة حالة الصلاحية." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (!existing) {
    return NextResponse.json(
      { success: false, message: "هذه الصلاحية غير ممنوحة لهذا المشغّل." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      success: true,
      action: "revoke",
      alreadyRevoked: true,
      grant: mapGrant(existing as CapabilityRow, operator),
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
