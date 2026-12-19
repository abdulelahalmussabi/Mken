"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { CashShift, ExpensePaymentMethod, ExpenseRecord } from "@/lib/mken/finance";
import { Wallet, Lock, Unlock, PlusCircle, RefreshCw, Trash2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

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
  const { t: _t } = useLanguage();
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
      showToast(_t("ui.s0948"), "error");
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
      showToast(_t("ui.s0948"), "error");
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
      showToast(_t("ui.s0112"), "error");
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
      showToast(_t("ui.s0123"), "error");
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
    <div className="space-y-6 text-start">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {_t("ui.s0896")}
          </button>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
            <Wallet className="w-3.5 h-3.5" />
            <span>{_t("ui.s1515")}</span>
          </div>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold text-white">{_t("ui.s1527")}</h1>
          <p className="text-xs text-slate-400 mt-1">
            {_t("ui.s0441")}
          </p>
        </div>

        {isSuperAdmin && (
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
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
              <span>{_t("ui.s1743")}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">{_t("ui.s0680")}</span>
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
                <span className="block text-xs font-bold text-slate-300">{_t("ui.s0406")}</span>
                <input
                  value={cashierName}
                  onChange={(e) => setCashierName(e.target.value)}
                  placeholder={_t("ui.s1819")}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
                >
                  {_t("ui.s1619")}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                {_t("ui.s2060")} {activeShift.cashierName}
              </span>
              <span className="text-xs text-slate-400">
                {_t("ui.s1653")} {new Date(activeShift.openedAt).toLocaleString("ar-SA")}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">{_t("ui.s0679")}</p>
                <p className="text-base font-black text-white mt-1">{money(activeShift.openingFloat)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">{_t("ui.s1803")}</p>
                <p className="text-base font-black text-emerald-300 mt-1">{money(activeShift.cashSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">{_t("ui.s1490")}</p>
                <p className="text-base font-black text-sky-300 mt-1">{money(activeShift.cardSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">{_t("ui.s0909")}</p>
                <p className="text-base font-black text-violet-300 mt-1">{money(activeShift.transferSales)}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800">
                <p className="text-[11px] text-slate-400">{_t("ui.s1875")}</p>
                <p className="text-base font-black text-rose-300 mt-1">
                  {money(activeShift.cashExpenses + activeShift.cashPurchases)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                <p className="text-[11px] text-amber-200">{_t("ui.s0793")}</p>
                <p className="text-base font-black text-amber-300 mt-1">{money(activeShift.expectedCash)}</p>
              </div>
            </div>

            <form onSubmit={handleCloseShift} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-800">
              <label className="space-y-1">
                <span className="block text-xs font-bold text-slate-300">{_t("ui.s0792")}</span>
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
                <span className="block text-xs font-bold text-slate-300">{_t("ui.s1930")}</span>
                <input
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder={_t("ui.s0888")}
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
                  {_t("ui.s0283")}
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
            {_t("ui.s0926")}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs font-bold text-slate-300">{_t("ui.s0528")}</span>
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
              <span className="block text-xs font-bold text-slate-300">{_t("ui.s1874")}</span>
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as ExpensePaymentMethod)}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              >
                <option value="cash">{_t("ui.s2017")}</option>
                <option value="card">{_t("ui.s0841")}</option>
                <option value="transfer">{_t("ui.s0909")}</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-xs font-bold text-slate-300">{_t("ui.s0515")}</span>
              <input
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder={_t("ui.s1822")}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-bold text-slate-300">{_t("ui.s0717")}</span>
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
            {_t("ui.s1288")}
          </button>
        </form>

        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
          <h2 className="text-base font-extrabold text-white">{_t("ui.s0103")}</h2>
          {expenses.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">{_t("ui.s1734")}</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {expenses.slice(0, 20).map((exp) => (
                <div key={exp.id} className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-white">{exp.description}</p>
                    <p className="text-[11px] text-slate-400">
                      {exp.category} · {exp.paymentMethod === "cash" ? _t("ui.s2014") : exp.paymentMethod === "card" ? _t("ui.s0840") : _t("ui.s0908")} ·{" "}
                      {new Date(exp.createdAt).toLocaleDateString("ar-SA")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-rose-300">{money(exp.amount)}</span>
                    <button
                      type="button"
                      onClick={() => postAction({ action: "delete-expense", id: exp.id }, _t("ui.s1057"))}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      title={_t("ui.s1249")}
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
        <h2 className="text-base font-extrabold text-white">{_t("ui.s1454")}</h2>
        {shifts.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">{_t("ui.s1765")}</p>
        ) : (
          <div className="space-y-2.5">
            {shifts.map((sh) => (
              <div key={sh.id} className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">
                    {sh.cashierName} — {sh.status === "open" ? _t("ui.s1912") : _t("ui.s1904")}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {_t("ui.s1813")} {money(sh.expectedCash)} {_t("ui.s0062")} {sh.actualCash !== null ? money(sh.actualCash) : "—"} {_t("ui.s0061")} {money(sh.cardSales)}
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
                      ? _t("ui.s1878")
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
