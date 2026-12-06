"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Contact, Unplug } from "lucide-react";
import { CONTACTS_CONSENT_TEXT } from "@/lib/mken/contact-format";
import { useApp } from "@/context/AppContext";

type SyncError = { at: string; customerId: string | null; message: string };

type SyncStatus = {
  migrationApplied: boolean;
  enabled: boolean;
  connected: boolean;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  consentAcceptedAt: string | null;
  recentErrors: SyncError[];
  customerCount?: number;
  syncedCount?: number;
  stale?: boolean;
  message?: string;
};

const STATUS_LABEL: Record<string, string> = {
  idle: "متوقفة",
  running: "تجري المزامنة",
  ok: "آخر مزامنة نجحت",
  done: "آخر مزامنة اكتملت",
  error: "آخر مزامنة فيها أخطاء",
  partial: "مزامنة جزئية",
  disconnected: "مفصول",
  unavailable: "بانتظار ترحيل قاعدة البيانات",
};

export default function GoogleContactsSettings({ tenant, query }: { tenant: string; query: string }) {
  const { showToast } = useApp();
  const searchParams = useSearchParams();
  const toasted = useRef("");
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);

  const load = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/google-contacts${query}`, { credentials: "same-origin" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setStatus(null);
        return;
      }
      setStatus(data);
      if (data.consentAcceptedAt) setConsent(true);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [query, tenant]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const flag = searchParams.get("contacts") || "";
    if (!flag || toasted.current === flag) return;
    toasted.current = flag;
    if (flag === "success") showToast("تم ربط جهات اتصال جوجل وبدأت مزامنة العملاء");
    if (flag === "error") showToast(searchParams.get("error_desc") || "تعذّر ربط جهات الاتصال", "error");
    const next = new URL(window.location.href);
    next.searchParams.delete("contacts");
    next.searchParams.delete("error_desc");
    window.history.replaceState(null, "", `${next.pathname}${next.search}`);
  }, [searchParams, showToast]);

  useEffect(() => {
    if (status?.stale) return;
    if (status?.status !== "running" && status?.status !== "partial") return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [load, status?.status, status?.stale]);

  async function post(action: string, extra?: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch(`/api/google-contacts${query}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, consent, ...extra }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تنفيذ الطلب", "error");
        return;
      }
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      if (action === "disconnect") showToast("تم فصل الربط. جهات الاتصال في جوجل لم تُحذف");
      if (action === "disable") showToast("توقفت المزامنة. الربط ما زال محفوظاً");
      if (action === "enable" || action === "retry") showToast("بدأت المزامنة في الخلفية");
      await load();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setBusy(false);
    }
  }

  const blocked = !status?.migrationApplied;
  const syncing = Boolean(status?.status === "running" && !status?.stale);

  return (
    <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-4">
      <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2 justify-end">
        مزامنة العملاء مع جهات اتصال جوجل
        <Contact className="w-4 h-4 text-amber-400" />
      </h2>
      <p className="text-xs leading-6 text-slate-400">{CONTACTS_CONSENT_TEXT}</p>
      <p className="text-[11px] text-slate-500">
        هذا الربط منفصل عن Google Business. صلاحية business.manage تبقى كما هي، ونطاق contacts يُطلب وحده.
      </p>
      {!tenant ? (
        <p className="text-xs text-amber-300">اختر المنشأة أولاً.</p>
      ) : loading && !status ? (
        <p className="text-xs text-slate-500">جارٍ تحميل حالة المزامنة…</p>
      ) : (
        <>
          {status?.message && <p className="text-xs text-amber-300">{status.message}</p>}
          <label className="flex items-start gap-2 text-xs text-slate-300 justify-end">
            <span>أوافق على إرسال أسماء عملائي وأرقامهم إلى حسابي في جهات اتصال جوجل</span>
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              disabled={blocked || busy}
              className="mt-0.5"
            />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(status?.enabled)}
              disabled={blocked || busy || !tenant}
              onClick={() => void post(status?.enabled ? "disable" : "enable")}
              className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${
                status?.enabled ? "bg-emerald-500/80" : "bg-slate-700"
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  status?.enabled ? "right-0.5" : "right-5"
                }`}
              />
            </button>
            <span className="text-xs font-bold text-slate-200">مزامنة العملاء مع جهات اتصال جوجل</span>
          </div>
          <p className="text-xs text-slate-300">
            العملاء: {status?.customerCount ?? 0} · المتزامنون مع جوجل: {status?.syncedCount ?? 0}
          </p>
          <p className="text-xs text-slate-400">
            الحالة: {status?.stale ? "المزامنة السابقة توقفت" : STATUS_LABEL[status?.status || "idle"] || status?.status}
            {status?.connected ? " · الحساب مربوط" : " · غير مربوط"}
            {status?.lastSyncAt ? ` · آخر مزامنة ${new Date(status.lastSyncAt).toLocaleString("ar-SA")}` : ""}
          </p>
          {status?.lastError && <p className="text-xs text-rose-300">{status.lastError}</p>}
          {!!status?.recentErrors?.length && (
            <ul className="space-y-1 text-[11px] text-rose-200/90">
              {status.recentErrors.map((error, index) => (
                <li key={`${error.at}-${index}`}>
                  {error.customerId ? `العميل ${error.customerId}: ` : ""}
                  {error.message}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {!status?.connected && (
              <button
                type="button"
                disabled={blocked || busy || !consent}
                onClick={() => void post("connect")}
                className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold disabled:opacity-50"
              >
                ربط جهات اتصال جوجل
              </button>
            )}
            {status?.connected && status.enabled && (
              <button
                type="button"
                disabled={busy || syncing}
                onClick={() => void post("retry")}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold disabled:opacity-50"
              >
                {syncing ? "تجري المزامنة" : "إعادة المزامنة"}
              </button>
            )}
            {status?.connected && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("سيُلغى تصريح جوجل وتتوقف المزامنة. جهات الاتصال الموجودة لن تُحذف.")) {
                    void post("disconnect");
                  }
                }}
                className="px-4 py-2 rounded-xl border border-rose-800 text-rose-300 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Unplug className="w-3.5 h-3.5" />
                فصل الربط
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
