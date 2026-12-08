"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { CashShift, ExpensePaymentMethod, ExpenseRecord } from "@/lib/mken/finance";
import { Wallet, Lock, Unlock, PlusCircle, RefreshCw, Trash2 } from "lucide-react";

const EXPENSE_CATEGORIES = [
  "مياه وكهرباء",
  "صيانة ومعدات",
  "أجور ويوميات عمال",
  "إيجار ومرافق",
  "مواد تنظيف ومستلزمات",
  "تسويق وإعلانات",
  "مصروفات أخرى",
];

function money(v: number) {
  return `${(Number(v) || 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export default function AdminCashPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [activeShift, setActiveShift] = useState<CashShift | null>(null);
  const [shifts, setShifts] = useState<CashShift[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [openingFloat, setOpeningFloat] = useState("200");
  const [cashierName, setCashierName] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [closeNotes, setCloseNotes] = useState("");

  const [expCategory, setExpCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [expDesc, setExpDesc] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expMethod, setExpMethod] = useState<ExpensePaymentMethod>("cash");

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (!isSuperAdmin || !clients.length || selectedTenant) return;
    const requested =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("client")?.trim().toLowerCase() || ""
        : "";
    const matched = requested ? clients.find((c) => c.slug.toLowerCase() === requested) : null;
    setSelectedTenant(matched ? matched.slug : clients[0].slug);
  }, [isSuperAdmin, selectedTenant, clients]);

  const load = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    setActiveShift(null);
    setShifts([]);
    setExpenses([]);
    try {
      const res = await fetch(`/api/cash${query}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحميل بيانات الصندوق", "error");
        return;
      }
      setActiveShift(data.activeShift || null);
      setShifts(data.shifts || []);
      setExpenses(data.expenses || []);
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, query, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const postAction = async (payload: Record<string, unknown>, okMessage: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/cash${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تنفيذ العملية", "error");
        return false;
      }
      showToast(okMessage, "success");
      await load();
      return true;
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await postAction(
      { action: "open-shift", openingFloat: Number(openingFloat) || 0, cashierName: cashierName.trim() },
      "تم فتح وردية الصندوق بنجاح"
    );
    if (ok) setCashierName("");
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actualCash === "") {
      showToast("أدخل المبلغ النقدي المعدود فعلياً في الدرج", "error");
      return;
    }
    const ok = await postAction(
      { action: "close-shift", actualCash: Number(actualCash), notes: closeNotes.trim() },
      "تم إغلاق الوردية ومطابقة الصندوق"
    );
    if (ok) {
      setActualCash("");
      setCloseNotes("");
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(Number(expAmount) > 0)) {
      showToast("أدخل مبلغ المصروف بشكل صحيح", "error");
      return;
    }
    const ok = await postAction(
      {
        action: "add-expense",
        category: expCategory,
        description: expDesc.trim(),
        amount: Number(expAmount),
        paymentMethod: expMethod,
      },
      "تم تسجيل المصروف التشغيلي"
    );
    if (ok) {
      setExpDesc("");
      setExpAmount("");
    }
  };

  return (
    <div className="space-y-6 text-right">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
            <Wallet className="w-3.5 h-3.5" />
            <span>صناديق النقد والورديات والمصروفات</span>
          </div>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold text-white">ضبط الصندوق والورديات والمصروفات</h1>
          <p className="text-xs text-slate-400 mt-1">
            افتح وردية الكاشير، راقب النقد مقابل الشبكة/التحويل لحظياً، سجّل المصروفات، وأغلق الدرج بكشف فوري لأي عجز أو فائض.
          </p>
        </div>

        {isSuperAdmin && (
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">المنشأة</label>
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenant(e.target.value)}
              className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100"
            >
              {clients.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Active Shift / Open Shift */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-5">
        {!activeShift ? (
          <form onSubmit={handleOpenShift} className="space-y-4">
            <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
              <Unlock className="w-4 h-4" />
              <span>لا توجد وردية مفتوحة — افتح صندوق الوردية الآن</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">العهدة الافتتاحية (ر.س)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">اسم الكاشير / المسؤول</span>
                <input
                  value={cashierName}
                  onChange={(e) => setCashierName(e.target.value)}
                  placeholder="مثال: خالد - وردية الصباح"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
                >
                  فتح الصندوق الآن
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                وردية مفتوحة · {activeShift.cashierName}
              </span>
              <span className="text-xs text-slate-400">
                فُتحت في: {new Date(activeShift.openedAt).toLocaleString("ar-SA")}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">العهدة الافتتاحية</p>
                <p className="text-base font-black text-white mt-1">{money(activeShift.openingFloat)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">مبيعات نقد</p>
                <p className="text-base font-black text-emerald-300 mt-1">{money(activeShift.cashSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">شبكة / مدى</p>
                <p className="text-base font-black text-sky-300 mt-1">{money(activeShift.cardSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">تحويل بنكي</p>
                <p className="text-base font-black text-violet-300 mt-1">{money(activeShift.transferSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">مصروفات + مشتريات نقد</p>
                <p className="text-base font-black text-rose-300 mt-1">
                  {money(activeShift.cashExpenses + activeShift.cashPurchases)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                <p className="text-[11px] text-amber-200">النقد المتوقع بالدرج</p>
                <p className="text-base font-black text-amber-300 mt-1">{money(activeShift.expectedCash)}</p>
              </div>
            </div>

            <form onSubmit={handleCloseShift} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-800">
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">النقد الفعلي المعدود في الدرج *</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                  placeholder={String(activeShift.expectedCash)}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">ملاحظة الإغلاق</span>
                <input
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="تبرير أي فرق إن وجد..."
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  إغلاق الوردية ومطابقة الصندوق
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Operational Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleAddExpense} className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <PlusCircle className="w-4 h-4 text-amber-400" />
            تسجيل مصروف تشغيلي
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs font-bold text-slate-300">التصنيف</span>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-bold text-slate-300">مصدر الدفع</span>
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as ExpensePaymentMethod)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              >
                <option value="cash">نقد من الصندوق</option>
                <option value="card">بطاقة / مدى</option>
                <option value="transfer">تحويل بنكي</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-bold text-slate-300">البيان / الوصف</span>
              <input
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="مثال: صيانة مضخة الضغط العالي"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-bold text-slate-300">المبلغ (ر.س) *</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="350"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
          >
            حفظ المصروف
          </button>
        </form>

        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
          <h2 className="text-base font-extrabold text-white">أحدث المصروفات التشغيلية</h2>
          {expenses.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">لا توجد مصروفات مسجلة بعد.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {expenses.slice(0, 20).map((exp) => (
                <div key={exp.id} className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-white">{exp.description}</p>
                    <p className="text-[11px] text-slate-400">
                      {exp.category} · {exp.paymentMethod === "cash" ? "نقد" : exp.paymentMethod === "card" ? "بطاقة" : "تحويل"} ·{" "}
                      {new Date(exp.createdAt).toLocaleDateString("ar-SA")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-rose-300">{money(exp.amount)}</span>
                    <button
                      type="button"
                      onClick={() => postAction({ action: "delete-expense", id: exp.id }, "تم حذف المصروف")}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      title="حذف"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Closed Shifts History */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-base font-extrabold text-white">سجل الورديات والمطابقات</h2>
        {shifts.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">لم تُسجّل أي ورديات بعد.</p>
        ) : (
          <div className="space-y-2.5">
            {shifts.map((sh) => (
              <div key={sh.id} className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">
                    {sh.cashierName} — {sh.status === "open" ? "مفتوحة حالياً" : "مغلقة"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    متوقع: {money(sh.expectedCash)} | فعلي: {sh.actualCash !== null ? money(sh.actualCash) : "—"} | شبكة: {money(sh.cardSales)}
                  </p>
                </div>
                {sh.variance !== null && (
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                      sh.variance === 0
                        ? "bg-emerald-500/15 text-emerald-300"
                        : sh.variance < 0
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {sh.variance === 0
                      ? "مطابق 100%"
                      : sh.variance < 0
                        ? `عجز ${money(Math.abs(sh.variance))}`
                        : `فائض ${money(sh.variance)}`}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
