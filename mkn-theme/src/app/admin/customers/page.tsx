"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { Contact, Download } from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { writeStoredAdminClient } from "@/lib/mken/admin-client";
import { CONTACTS_IMPORT_HELP } from "@/lib/mken/contact-format";

type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  email: string;
  createdAt: string | null;
};

export default function AdminCustomersPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlClient = (searchParams.get("client") || "").trim().toLowerCase();
  const [selectedTenant, setSelectedTenant] = useState(urlClient);
  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [exportable, setExportable] = useState(0);
  const [lastExportAt, setLastExportAt] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "since">("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);
  const showAdd = searchParams.get("add") === "1";

  useEffect(() => {
    if (isSuperAdmin && !selectedTenant && clients.length) setSelectedTenant(clients[0].slug);
  }, [clients, isSuperAdmin, selectedTenant]);

  useEffect(() => {
    if (isSuperAdmin && tenant) writeStoredAdminClient(tenant);
  }, [isSuperAdmin, tenant]);

  const load = useCallback(async () => {
    if (!tenant) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/contacts/export${query}${query ? "&" : "?"}format=json`, {
        credentials: "same-origin",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setRows([]);
        setError(data.message || "تعذّر تحميل العملاء");
      } else {
        setRows(data.customers || []);
        setExportable(Number(data.exportable) || 0);
        setLastExportAt(data.lastExportAt || null);
      }
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  }, [query, tenant]);

  useEffect(() => {
    void load();
  }, [load]);

  async function download(format: "vcf" | "csv", mark: boolean) {
    const params = new URLSearchParams(query.replace(/^\?/, ""));
    params.set("format", format);
    params.set("scope", scope);
    if (mark) params.set("mark", "1");
    const res = await fetch(`/api/contacts/export?${params.toString()}`, { credentials: "same-origin" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { message?: string }).message || "تعذّر التصدير");
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = format === "csv" ? "عملاء-مكّن.csv" : "عملاء-مكّن.vcf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }

  async function createCustomer(event: React.FormEvent) {
    event.preventDefault();
    if (!tenant) return;
    const name = newName.trim();
    if (!name) {
      showToast("أدخل اسم العميل", "error");
      return;
    }
    setSavingCustomer(true);
    try {
      const res = await fetch(`/api/customers${query}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone: newPhone.trim() }),
      });
      const body = (await res.json()) as { success?: boolean; message?: string };
      if (!res.ok || !body.success) {
        showToast(body.message || "تعذّر حفظ العميل", "error");
        return;
      }
      setNewName("");
      setNewPhone("");
      showToast("تم إضافة العميل");
      const params = new URLSearchParams(searchParams.toString());
      params.delete("add");
      const qs = params.toString();
      router.replace((qs ? `/admin/customers?${qs}` : "/admin/customers") as Route);
      await load();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSavingCustomer(false);
    }
  }

  async function onExport() {
    if (!tenant) return;
    setBusy(true);
    try {
      await download("vcf", false);
      await download("csv", true);
      showToast("تم تنزيل ملف vCard وملف CSV");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "تعذّر التصدير", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 text-right">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <button
            type="button"
            onClick={() => void onExport()}
            disabled={busy || loading || !tenant}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {busy ? "جارٍ التصدير…" : "تصدير جهات الاتصال"}
          </button>
          <h1 className="text-2xl font-extrabold text-white inline-flex items-center gap-2">
            سجل العملاء
            <Contact className="w-5 h-5 text-amber-400" />
          </h1>
        </div>
        {isSuperAdmin && (
          <select
            value={tenant}
            onChange={(event) => {
              const slug = event.target.value;
              setSelectedTenant(slug);
              writeStoredAdminClient(slug);
              const params = new URLSearchParams(searchParams.toString());
              if (slug) params.set("client", slug);
              else params.delete("client");
              const qs = params.toString();
              router.replace((qs ? `/admin/customers?${qs}` : "/admin/customers") as Route);
            }}
            className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100"
          >
            <option value="">اختر المنشأة</option>
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name} ({client.slug})
              </option>
            ))}
          </select>
        )}
        <label className="block text-xs text-slate-300">
          نطاق التصدير
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value === "since" ? "since" : "all")}
            className="mt-1 w-full max-w-xs px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm"
          >
            <option value="all">كل العملاء</option>
            <option value="since">الجدد منذ آخر تصدير</option>
          </select>
        </label>
        <p className="text-xs leading-6 text-slate-400">{CONTACTS_IMPORT_HELP}</p>
        <p className="text-[11px] text-slate-500">
          {exportable} رقم قابل للتصدير بصيغة +966
          {lastExportAt ? ` · آخر تصدير ${new Date(lastExportAt).toLocaleString("ar-SA")}` : " · لم يُصدَّر من قبل"}
        </p>
        {showAdd && (
          <form onSubmit={(event) => void createCustomer(event)} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]" aria-label="إضافة عميل">
            <label className="text-xs font-bold text-slate-300" htmlFor="add-customer-name">
              اسم العميل
              <input
                id="add-customer-name"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-white"
                autoFocus
              />
            </label>
            <label className="text-xs font-bold text-slate-300" htmlFor="add-customer-phone">
              الجوال
              <input
                id="add-customer-phone"
                value={newPhone}
                onChange={(event) => setNewPhone(event.target.value)}
                inputMode="tel"
                className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-white"
              />
            </label>
            <button
              type="submit"
              disabled={savingCustomer}
              className="min-h-12 self-end rounded-xl bg-amber-500 px-4 text-sm font-black text-slate-950 disabled:opacity-50"
            >
              {savingCustomer ? "جارٍ الحفظ…" : "حفظ العميل"}
            </button>
          </form>
        )}
      </div>

      {error && <p className="text-sm text-rose-300">{error}</p>}
      <div className="overflow-x-auto rounded-3xl border border-slate-800">
        <table className="w-full text-sm text-right">
          <thead className="bg-slate-900 text-slate-400">
            <tr>
              <th className="p-3">الاسم</th>
              <th className="p-3">الجوال</th>
              <th className="p-3">البريد</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={3} className="p-6 text-center text-slate-500">
                  جارٍ التحميل…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="p-6 text-center text-slate-500">
                  لا يوجد عملاء مسجلون لهذه المنشأة.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-800 text-slate-200">
                  <td className="p-3">{row.name || "—"}</td>
                  <td className="p-3" dir="ltr">
                    {row.phone || "—"}
                  </td>
                  <td className="p-3">{row.email || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
