import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { toGoogleContactsCsv, toVCard } from "@/lib/mken/contact-format";
import {
  backfillCustomersFromAppointments,
  exportableContacts,
  listTenantCustomerRows,
  markLastExportAt,
  readLastExportAt,
} from "@/lib/mken/customer-directory";

export const maxDuration = 60;

function fileResponse(body: string, filename: string, mime: string, count: number, skipped: number) {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": `${mime}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Contacts-Count": String(count),
      "X-Contacts-Skipped": String(skipped),
    },
  });
}

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "crm");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 401 }
    );
  }

  const url = new URL(request.url);
  const format = url.searchParams.get("format") || "vcf";
  const mode = url.searchParams.get("scope") === "since" ? "since" : "all";
  const mark = url.searchParams.get("mark") === "1";

  let since: string | null = null;
  if (mode === "since") {
    const stamp = await readLastExportAt(scope.slug);
    if (stamp.missing) {
      return NextResponse.json(
        {
          success: false,
          message:
            "تصفية «الجدد منذ آخر تصدير» تحتاج ترحيل قاعدة البيانات. صدّر «الكل» الآن، أو طبّق الترحيل ثم أعد المحاولة.",
        },
        { status: 409 }
      );
    }
    since = stamp.at;
  }

  const seeded = await backfillCustomersFromAppointments(scope.slug);
  if (seeded.error) {
    return NextResponse.json({ success: false, message: seeded.error }, { status: 500 });
  }

  const listed = await listTenantCustomerRows(scope.slug, {
    since: mode === "since" ? since : null,
  });
  if (listed.error) {
    return NextResponse.json({ success: false, message: listed.error }, { status: 500 });
  }

  const shaped = exportableContacts(listed.rows, scope.slug, mode, since);
  const lastExport = mode === "since" ? { at: since, missing: false } : await readLastExportAt(scope.slug);

  if (format === "json") {
    return NextResponse.json({
      success: true,
      tenant: scope.slug,
      customers: listed.rows.map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email || "",
        createdAt: row.createdAt,
      })),
      exportable: shaped.contacts.length,
      skipped: shaped.skipped,
      lastExportAt: lastExport.at,
    });
  }

  if (!shaped.contacts.length) {
    return NextResponse.json(
      { success: false, message: "لا يوجد عملاء بأرقام جوال سعودية صالحة لهذا التصدير" },
      { status: 404 }
    );
  }

  if (mark) await markLastExportAt(scope.slug);

  if (format === "csv") {
    return fileResponse(toGoogleContactsCsv(shaped.contacts), "mken-customers.csv", "text/csv", shaped.contacts.length, shaped.skipped);
  }
  return fileResponse(toVCard(shaped.contacts), "mken-customers.vcf", "text/vcard", shaped.contacts.length, shaped.skipped);
}
