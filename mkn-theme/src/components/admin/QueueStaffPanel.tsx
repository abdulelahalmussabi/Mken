"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";

type Channels = { email: boolean; whatsapp: boolean };

type QueueStaff = {
  id: string;
  full_name: string;
  role: string;
  username: string;
  email: string;
  phone: string;
  has_pin: boolean;
  is_active: boolean;
};

type Draft = { username: string; email: string; phone: string };

async function postQueue(action: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/v1/queue?action=${encodeURIComponent(action)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

const ROLE_LABEL: Record<string, string> = {
  admin: "مدير",
  receptionist: "استقبال",
  counter_agent: "كاونتر",
};

export default function QueueStaffPanel() {
  const [staff, setStaff] = useState<QueueStaff[]>([]);
  const [channels, setChannels] = useState<Channels>({ email: false, whatsapp: false });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { ok, data } = await postQueue("queue-staff-directory", {});
      if (!ok || data?.ok === false) {
        setStaff([]);
        setError(data?.error || "تعذّر تحميل موظفي الطابور");
        return;
      }
      const rows = (data.staff || []) as QueueStaff[];
      setStaff(rows);
      setChannels({
        email: Boolean(data?.channels?.email),
        whatsapp: Boolean(data?.channels?.whatsapp),
      });
      const next: Record<string, Draft> = {};
      rows.forEach((row) => {
        next[row.id] = {
          username: row.username || "",
          email: row.email || "",
          phone: row.phone || "",
        };
      });
      setDrafts(next);
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (id: string) => {
    const draft = drafts[id];
    if (!draft) return;
    setBusyId(id);
    setNotice("");
    setError("");
    try {
      const { ok, data } = await postQueue("update-queue-staff", { userId: id, ...draft });
      if (!ok || data?.ok === false) {
        setError(data?.error || "تعذّر حفظ بيانات الموظف");
        return;
      }
      setNotice(data?.message || "تم حفظ بيانات الموظف.");
      await load();
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setBusyId(null);
    }
  };

  const sendReset = async (id: string, channel: "email" | "whatsapp") => {
    setBusyId(id);
    setNotice("");
    setError("");
    try {
      const { ok, data } = await postQueue("staff-pin-reset-owner", { userId: id, channel });
      if (!ok || data?.ok === false) {
        setError(data?.error || "تعذّر إرسال رمز التحقق");
        return;
      }
      setNotice(data?.message || "أُرسل رمز التحقق إلى الموظف.");
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section dir="rtl" lang="ar" className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4 text-right">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="space-y-1">
          <h2 className="text-sm font-black text-white">موظفو الطابور</h2>
          <p className="text-xs text-slate-400 leading-6">
            البريد والجوال اختياريان. الجوال السعودي يُحفظ بصيغة +9665xxxxxxxx. من هنا يمكن إرسال رمز إعادة تعيين الرقم السري إلى الوسيلة المسجّلة للموظف.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/admin/queue/staff"
            className="flex items-center gap-1.5 px-4 py-2 bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs rounded-xl"
          >
            إدارة موظفي الطابور
          </Link>
          <Link
            href="/queue/staff/login"
            className="flex items-center gap-1.5 px-4 py-2 bg-sky-500/15 border border-sky-500/30 text-sky-300 font-bold text-xs rounded-xl"
          >
            <KeyRound className="w-3.5 h-3.5" />
            دخول موظفي الطابور
          </Link>
        </div>
      </div>

      {!channels.email && !channels.whatsapp && !loading && (
        <p className="text-xs text-amber-200 bg-amber-950/40 border border-amber-900/50 rounded-xl px-3 py-2">
          إعادة التعيين غير متاحة حالياً لأن قنوات الإرسال غير مهيأة على الخادم.
        </p>
      )}
      {error && <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-xl px-3 py-2">{error}</p>}
      {notice && <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-900/50 rounded-xl px-3 py-2">{notice}</p>}

      {loading ? (
        <div className="h-24 rounded-3xl bg-slate-950/60 border border-slate-800 animate-pulse" />
      ) : staff.length === 0 ? (
        <p className="text-sm text-slate-400">لا يوجد موظفون في طابور هذه المنشأة بعد.</p>
      ) : (
        <div className="space-y-3">
          {staff.map((member) => {
            const draft = drafts[member.id] || { username: "", email: "", phone: "" };
            return (
              <div key={member.id} className="p-4 rounded-2xl bg-slate-950/50 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-sm font-extrabold text-white">{member.full_name || member.id}</p>
                  <span className="text-[11px] text-slate-400">
                    {ROLE_LABEL[member.role] || member.role}
                    {member.has_pin ? " · لديه رقم سري" : ""}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input
                    value={draft.username}
                    onChange={(e) => setDrafts({ ...drafts, [member.id]: { ...draft, username: e.target.value } })}
                    placeholder="اسم المستخدم"
                    dir="ltr"
                    className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-left focus:outline-none focus:border-sky-500"
                  />
                  <input
                    value={draft.email}
                    onChange={(e) => setDrafts({ ...drafts, [member.id]: { ...draft, email: e.target.value } })}
                    placeholder="البريد (اختياري)"
                    dir="ltr"
                    inputMode="email"
                    className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-left focus:outline-none focus:border-sky-500"
                  />
                  <input
                    value={draft.phone}
                    onChange={(e) => setDrafts({ ...drafts, [member.id]: { ...draft, phone: e.target.value } })}
                    placeholder="+9665xxxxxxxx"
                    dir="ltr"
                    inputMode="tel"
                    className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-left focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="flex items-center gap-2 justify-end flex-wrap">
                  {channels.whatsapp && (
                    <button
                      type="button"
                      disabled={busyId === member.id}
                      onClick={() => sendReset(member.id, "whatsapp")}
                      className="px-3 py-2 rounded-xl border border-slate-700 text-xs font-bold text-slate-200 disabled:opacity-50"
                    >
                      إرسال رمز عبر واتساب
                    </button>
                  )}
                  {channels.email && (
                    <button
                      type="button"
                      disabled={busyId === member.id}
                      onClick={() => sendReset(member.id, "email")}
                      className="px-3 py-2 rounded-xl border border-slate-700 text-xs font-bold text-slate-200 disabled:opacity-50"
                    >
                      إرسال رمز عبر البريد
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === member.id}
                    onClick={() => save(member.id)}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold disabled:opacity-50"
                  >
                    حفظ
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
