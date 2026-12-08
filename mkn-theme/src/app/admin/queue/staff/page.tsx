"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAdmin } from "@/context/AdminContext";
import {
  QUEUE_ROLE_LABELS,
  QUEUE_STAFF_ROLES,
  canAccessQueueStaffAdmin,
  counterLabelForUser,
  disableQueueUser,
  listQueueUsers,
  setQueueUserPin,
  upsertQueueUser,
  validateQueueStaffDraft,
  type QueueCounterSummary,
  type QueueStaffUser,
  type QueueUserRole,
} from "@/lib/mken/queue-staff";
import {
  Check,
  Copy,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  UserX,
  UsersRound,
  X,
} from "lucide-react";

type StaffFormState = {
  id: string;
  full_name: string;
  phone: string;
  role: QueueUserRole;
  counter_id: string;
};

const EMPTY_FORM: StaffFormState = {
  id: "",
  full_name: "",
  phone: "",
  role: "counter_agent",
  counter_id: "",
};

type OneTimePinBanner = {
  userName: string;
  pin: string;
  reason: "created" | "reset";
};

export default function AdminQueueStaffPage() {
  const { session, authLoading } = useAdmin();
  const allowed = canAccessQueueStaffAdmin(session);

  const [users, setUsers] = useState<QueueStaffUser[]>([]);
  const [counters, setCounters] = useState<QueueCounterSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [deniedByServer, setDeniedByServer] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState<StaffFormState>(EMPTY_FORM);
  const [oneTimePin, setOneTimePin] = useState<OneTimePinBanner | null>(null);
  const [copiedPin, setCopiedPin] = useState(false);

  const load = useCallback(async () => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await listQueueUsers();
      if (result.status === 403 || result.code === "FORBIDDEN") {
        setDeniedByServer(true);
        setUsers([]);
        setCounters([]);
        return;
      }
      if (!result.ok) {
        setError(result.error || "تعذّر تحميل موظفي الطابور.");
        return;
      }
      setDeniedByServer(false);
      setUsers(result.users);
      setCounters(result.counters);
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    if (authLoading) return;
    load();
  }, [authLoading, load]);

  if (!authLoading && (!allowed || deniedByServer)) {
    return (
      <div dir="rtl" lang="ar" className="max-w-2xl mx-auto p-6 text-right">
        <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-900/60 space-y-3">
          <div className="inline-flex items-center gap-2 text-rose-300 font-bold text-sm">
            <ShieldAlert className="w-5 h-5" />
            <span>غير مصرح لك بفتح هذه الصفحة</span>
          </div>
          <p className="text-xs text-slate-300 leading-6">
            إدارة موظفي الطابور والأرقام السرية مخصصة لمدير المنشأة فقط. لا يمكن لموظف الكاونتر أو الاستقبال فتح هذه الصفحة.
          </p>
        </div>
      </div>
    );
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setOneTimePin(null);

    const checked = validateQueueStaffDraft({
      full_name: form.full_name,
      phone: form.phone,
      role: form.role,
      counter_id: form.counter_id || null,
      allowAdminRole: Boolean(form.id),
    });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }

    setSaving(true);
    try {
      const isEditing = Boolean(form.id);
      const result = await upsertQueueUser({
        ...checked.data,
        ...(isEditing ? { id: form.id } : {}),
      });
      if (result.status === 403 || result.code === "FORBIDDEN") {
        setDeniedByServer(true);
        return;
      }
      if (!result.ok) {
        setError(result.error || "تعذّر حفظ بيانات الموظف.");
        return;
      }

      if (result.temporaryPin) {
        setOneTimePin({
          userName: result.user?.full_name || checked.data.full_name,
          pin: result.temporaryPin,
          reason: "created",
        });
        setCopiedPin(false);
      }

      setNotice(
        result.message || (isEditing ? "تم تحديث بيانات الموظف بنجاح." : "تمت إضافة الموظف بنجاح.")
      );
      setForm(EMPTY_FORM);
      await load();
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (user: QueueStaffUser) => {
    setError("");
    setNotice("");
    setOneTimePin(null);
    const editableRole: QueueUserRole =
      user.role === "admin" || user.role === "receptionist" || user.role === "counter_agent"
        ? user.role
        : "counter_agent";
    setForm({
      id: user.id,
      full_name: user.full_name || "",
      phone: user.phone || "",
      role: editableRole,
      counter_id: user.counter_id || "",
    });
  };

  const handleResetPin = async (user: QueueStaffUser) => {
    const label = user.full_name || user.id;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`هل تريد إعادة تعيين الرقم السري للموظف "${label}"؟ سيتم إيقاف جلساته الحالية فوراً.`)
    ) {
      return;
    }
    setBusyId(user.id);
    setError("");
    setNotice("");
    setOneTimePin(null);
    try {
      const result = await setQueueUserPin(user.id);
      if (result.status === 403 || result.code === "FORBIDDEN") {
        setDeniedByServer(true);
        return;
      }
      if (!result.ok) {
        setError(result.error || "تعذّر إعادة تعيين الرقم السري.");
        return;
      }
      if (result.temporaryPin) {
        setOneTimePin({
          userName: user.full_name || user.id,
          pin: result.temporaryPin,
          reason: "reset",
        });
        setCopiedPin(false);
      }
      setNotice(result.message || "تم تعيين رقم سري مؤقت جديد وإيقاف الجلسات السابقة.");
      await load();
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDisable = async (user: QueueStaffUser) => {
    const label = user.full_name || user.id;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`هل تريد تعطيل حساب الموظف "${label}"؟ سيتم إيقاف دخوله وفك ارتباطه بالكاونتر فوراً.`)
    ) {
      return;
    }
    setBusyId(user.id);
    setError("");
    setNotice("");
    setOneTimePin(null);
    try {
      const result = await disableQueueUser(user.id);
      if (result.status === 403 || result.code === "FORBIDDEN") {
        setDeniedByServer(true);
        return;
      }
      if (!result.ok) {
        setError(result.error || "تعذّر تعطيل حساب الموظف.");
        return;
      }
      setNotice(result.message || "تم تعطيل الموظف وإيقاف دخوله فوراً.");
      await load();
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setBusyId(null);
    }
  };

  const handleReactivate = async (user: QueueStaffUser) => {
    setBusyId(user.id);
    setError("");
    setNotice("");
    setOneTimePin(null);
    try {
      const role: QueueUserRole =
        user.role === "admin" || user.role === "receptionist" || user.role === "counter_agent"
          ? user.role
          : "counter_agent";
      const result = await upsertQueueUser({
        id: user.id,
        full_name: user.full_name,
        phone: user.phone || "",
        role,
        counter_id: user.counter_id || null,
        is_active: true,
      });
      if (!result.ok) {
        setError(result.error || "تعذّر تفعيل حساب الموظف.");
        return;
      }
      setNotice("تم تفعيل حساب الموظف بنجاح.");
      await load();
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyPin = async () => {
    if (!oneTimePin) return;
    try {
      await navigator.clipboard.writeText(oneTimePin.pin);
      setCopiedPin(true);
    } catch {
      setCopiedPin(false);
    }
  };

  const activeCount = users.filter((u) => u.is_active).length;

  return (
    <div dir="rtl" lang="ar" className="space-y-6 text-right">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-sky-500/10 border border-sky-500/30 text-sky-300 text-xs font-bold">
            <UsersRound className="w-3.5 h-3.5" />
            <span>إدارة موظفي الطابور</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              تحديث
            </button>
            <Link
              href="/queue/staff/login"
              className="flex items-center gap-1.5 px-4 py-2 bg-sky-500/15 border border-sky-500/30 text-sky-300 font-bold text-xs rounded-xl"
            >
              <KeyRound className="w-3.5 h-3.5" />
              شاشة دخول الموظفين
            </Link>
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">موظفو الطابور والكاونترات</h1>
          <p className="text-xs text-slate-400 leading-6">
            أضف موظفي الكاونتر والاستقبال واربط كل موظف بالكاونتر مباشرة بمعرّفه. أي تعديل على الدور أو الكاونتر أو الحالة أو الرقم السري يوقف الجلسة القديمة فوراً.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
          <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
            <p className="text-[11px] text-slate-400">إجمالي الموظفين</p>
            <p className="text-xl font-black text-white mt-0.5">{users.length}</p>
          </div>
          <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
            <p className="text-[11px] text-slate-400">النشطون حالياً</p>
            <p className="text-xl font-black text-emerald-400 mt-0.5">{activeCount}</p>
          </div>
          <div className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800">
            <p className="text-[11px] text-slate-400">الكاونترات المتاحة</p>
            <p className="text-xl font-black text-sky-400 mt-0.5">{counters.length}</p>
          </div>
        </div>
      </div>

      {/* One-time Temporary PIN Banner */}
      {oneTimePin && (
        <div
          role="alert"
          className="p-5 rounded-3xl bg-amber-950/40 border-2 border-amber-500/60 shadow-lg space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-black text-amber-300">
                {oneTimePin.reason === "created"
                  ? `الرقم السري المؤقت للموظف: ${oneTimePin.userName}`
                  : `الرقم السري المؤقت الجديد للموظف: ${oneTimePin.userName}`}
              </p>
              <p className="text-xs text-amber-100/90 leading-6">
                يظهر هذا الرقم السري (6 أرقام) مرة واحدة فقط ولن يُعرض مجدداً بعد إغلاق هذه الرسالة. سلّمه للموظف الآن.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOneTimePin(null)}
              aria-label="إغلاق رسالة الرقم السري"
              className="p-1.5 rounded-lg text-amber-200 hover:bg-amber-900/50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap p-3 rounded-2xl bg-slate-950/80 border border-amber-500/40">
            <span
              dir="ltr"
              data-testid="temporary-pin-value"
              className="text-2xl font-mono font-black tracking-[0.35em] text-amber-300 select-all"
            >
              {oneTimePin.pin}
            </span>
            <button
              type="button"
              onClick={handleCopyPin}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
            >
              {copiedPin ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedPin ? "تم النسخ" : "نسخ الرقم"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-2xl px-4 py-3">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-900/50 rounded-2xl px-4 py-3">
          {notice}
        </p>
      )}

      {/* Add / Edit Staff Form */}
      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-extrabold text-white">
            {form.id ? "تعديل بيانات الموظف" : "إضافة موظف جديد"}
          </h2>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_FORM)}
              className="text-xs font-bold text-slate-400 hover:text-white"
            >
              إلغاء التعديل
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="staff-full-name" className="block text-xs font-bold text-slate-300">
              الاسم الكامل
            </label>
            <input
              id="staff-full-name"
              type="text"
              required
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              placeholder="مثال: سارة العتيبي"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="staff-phone" className="block text-xs font-bold text-slate-300">
              الجوال (اختياري)
            </label>
            <input
              id="staff-phone"
              type="tel"
              dir="ltr"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="+9665xxxxxxxx"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-left focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="staff-role" className="block text-xs font-bold text-slate-300">
              الدور
            </label>
            <select
              id="staff-role"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as QueueUserRole })}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            >
              {QUEUE_STAFF_ROLES.map((role) => (
                <option key={role} value={role}>
                  {QUEUE_ROLE_LABELS[role]}
                </option>
              ))}
              {form.role === "admin" && (
                <option value="admin">{QUEUE_ROLE_LABELS.admin}</option>
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="staff-counter" className="block text-xs font-bold text-slate-300">
              الكاونتر
            </label>
            <select
              id="staff-counter"
              value={form.counter_id}
              onChange={(e) => setForm({ ...form, counter_id: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            >
              <option value="">بدون كاونتر محدد</option>
              {counters.map((counter) => (
                <option key={counter.id} value={counter.id}>
                  {counter.name || `كاونتر ${counter.counter_number}`}
                  {counter.current_user_name ? ` (الحالي: ${counter.current_user_name})` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
          <p className="text-[11px] text-slate-400">
            {form.id
              ? "عند حفظ تغيير الدور أو الكاونتر سيُطلب من الموظف تسجيل الدخول مجدداً."
              : "سيتم توليد رقم سري مؤقت من 6 أرقام تلقائياً ويظهر مرة واحدة فقط بعد الإضافة."}
          </p>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition-all disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {saving ? "جاري الحفظ..." : form.id ? "حفظ التعديلات" : "إضافة موظف وتوليد PIN"}
          </button>
        </div>
      </form>

      {/* Staff List */}
      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <h2 className="text-base font-extrabold text-white">قائمة موظفي الطابور</h2>

        {loading ? (
          <div className="h-28 rounded-2xl bg-slate-950/60 border border-slate-800 animate-pulse" />
        ) : users.length === 0 ? (
          <p className="text-sm text-slate-400">
            لا يوجد موظفو طابور مسجّلون بعد. أضف أول موظف من النموذج أعلاه.
          </p>
        ) : (
          <div className="space-y-3">
            {users.map((user) => {
              const isBusy = busyId === user.id;
              return (
                <div
                  key={user.id}
                  className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-4 flex-wrap"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-white">
                        {user.full_name || user.id}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        {QUEUE_ROLE_LABELS[user.role] || user.role}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          user.is_active
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                        }`}
                      >
                        {user.is_active ? "نشط" : "معطّل"}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap text-xs text-slate-400">
                      <span>الكاونتر: {counterLabelForUser(user, counters)}</span>
                      {user.phone && (
                        <span dir="ltr" className="font-mono">
                          {user.phone}
                        </span>
                      )}
                      <span>{user.has_pin ? "الرقم السري مفعّل" : "بدون رقم سري"}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleEdit(user)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 hover:border-slate-500 text-xs font-bold text-slate-200 disabled:opacity-50"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      تعديل
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleResetPin(user)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-bold text-amber-300 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      إعادة تعيين
                    </button>

                    {user.is_active ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDisable(user)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-bold text-rose-300 disabled:opacity-50"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        تعطيل
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleReactivate(user)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-bold text-emerald-300 disabled:opacity-50"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        تفعيل
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
