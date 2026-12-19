"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { FinancialReportSummary, ReportPeriod } from "@/lib/mken/finance";
import { BarChart3, Download, RefreshCw } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

const PERIODS: Array<{ id: ReportPeriod; label: string }> = [
  { id: "today", label: "اليوم" },
  { id: "7d", label: "آخر 7 أيام" },
  { id: "month", label: "هذا الشهر" },
  { id: "all", label: "كل الفترات" },
];

function money(v: number) {
  return `${(Number(v) || 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export default function AdminReportsPage() {
  const { t: _t } = useLanguage();
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [report, setReport] = useState<FinancialReportSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `&client=${encodeURIComponent(tenant)}` : "";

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
    try {
      const res = await fetch(`/api/reports?period=${period}${query}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحميل التقرير المالي", "error");
        setReport(null);
        return;
      }
      setReport(data.report);
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, period, query, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = () => {
    if (!report) return;
    const rows = [
      ["البند", "القيمة (ر.س)"],
      ["إجمالي المبيعات قبل الخصم", String(report.grossSales)],
      ["الخصومات", String(report.discounts)],
      ["صافي المبيعات قبل الضريبة", String(report.netSales)],
      ["ضريبة المخرجات (المبيعات 15%)", String(report.vatOutput)],
      ["إجمالي المحصّل شامل الضريبة", String(report.totalCollected)],
      ["صافي المشتريات", String(report.purchasesNet)],
      ["ضريبة المدخلات (المشتريات)", String(report.vatInput)],
      ["صافي الضريبة المستحقة", String(report.vatNetPayable)],
      ["المصروفات التشغيلية", String(report.expensesTotal)],
      ["خسائر وهدر الجرد", String(report.shrinkageLoss)],
      ["صافي الربح التقديري (P&L)", String(report.netProfit)],
      ["المحصّل نقداً", String(report.paymentBreakdown.cash)],
      ["المحصّل شبكة / مدى", String(report.paymentBreakdown.card)],
      ["المحصّل تحويل بنكي", String(report.paymentBreakdown.transfer)],
      ["قيمة المخزون بالتكلفة", String(report.inventorySummary.costValue)],
      ["قيمة المخزون بسعر البيع", String(report.inventorySummary.sellValue)],
    ];
    const csv = "\uFEFF" + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mken-report-${tenant}-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 text-start">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {_t("ui.s0896")}
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!report}
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs rounded-xl disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              {_t("ui.s0928")}
            </button>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-violet-500/10 border border-violet-500/30 text-violet-300 text-xs font-bold">
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{_t("ui.s0536")}</span>
          </div>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-white">{_t("ui.s0655")}</h1>
            <p className="text-xs text-slate-400 mt-1">
              {_t("ui.s1500")}
            </p>
          </div>
          <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  period === p.id ? "bg-amber-500 text-slate-950" : "text-slate-300 hover:text-white"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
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

      {loading || !report ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* Headline P&L Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <p className="text-xs text-slate-400">{_t("ui.s1502")}{report.invoiceCount} {_t("ui.s1616")}</p>
              <p className="text-2xl font-black text-white mt-1.5">{money(report.netSales)}</p>
              <p className="text-[11px] text-slate-500 mt-1">{_t("ui.s1330")} {money(report.discounts)}</p>
            </div>
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <p className="text-xs text-slate-400">{_t("ui.s0749")}</p>
              <p className="text-2xl font-black text-rose-300 mt-1.5">
                {money(report.purchasesNet + report.expensesTotal)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {_t("ui.s1872")} {money(report.purchasesNet)} {_t("ui.s0081")} {money(report.expensesTotal)}
              </p>
            </div>
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <p className="text-xs text-slate-400">{_t("ui.s1326")}{report.stocktakeCount} {_t("ui.s1214")}</p>
              <p className="text-2xl font-black text-amber-300 mt-1.5">{money(report.shrinkageLoss)}</p>
              <p className="text-[11px] text-slate-500 mt-1">{_t("ui.s0134")} {report.inventorySummary.lowStockCount}</p>
            </div>
            <div className={`p-5 rounded-3xl border ${report.netProfit >= 0 ? "bg-emerald-500/10 border-emerald-500/40" : "bg-rose-500/10 border-rose-500/40"}`}>
              <p className="text-xs text-slate-200 font-bold">{_t("ui.s1499")}</p>
              <p className={`text-2xl font-black mt-1.5 ${report.netProfit >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                {money(report.netProfit)}
              </p>
              <p className="text-[11px] text-slate-300 mt-1">{_t("ui.s0843")}</p>
            </div>
          </div>

          {/* VAT + Payments + Inventory */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">{_t("ui.s1934")}</h2>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s1531")}</span><strong className="text-white">{money(report.vatOutput)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s1532")}</span><strong className="text-emerald-300">- {money(report.vatInput)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-amber-300 font-bold">{_t("ui.s1501")}</span><strong className="text-amber-300 text-sm">{money(report.vatNetPayable)}</strong></div>
            </div>

            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">{_t("ui.s1119")}</h2>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s2015")}</span><strong className="text-emerald-300">{money(report.paymentBreakdown.cash)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s0841")}</span><strong className="text-sky-300">{money(report.paymentBreakdown.card)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s0909")}</span><strong className="text-violet-300">{money(report.paymentBreakdown.transfer)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-slate-300 font-bold">{_t("ui.s0188")}</span><strong className="text-white text-sm">{money(report.totalCollected)}</strong></div>
            </div>

            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">{_t("ui.s1003")}</h2>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s1562")}</span><strong className="text-white">{report.inventorySummary.itemCount}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s1675")}</span><strong className="text-amber-300">{money(report.inventorySummary.costValue)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">{_t("ui.s1676")}</span><strong className="text-emerald-300">{money(report.inventorySummary.sellValue)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-rose-300">{_t("ui.s0133")}</span><strong className="text-rose-300">{report.inventorySummary.lowStockCount}</strong></div>
            </div>
          </div>

          {/* Expenses by category */}
          <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
            <h2 className="text-base font-extrabold text-white">{_t("ui.s1120")}</h2>
            {report.expensesByCategory.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">{_t("ui.s1735")}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {report.expensesByCategory.map((cat) => (
                  <div key={cat.category} className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-white">{cat.category}</p>
                      <p className="text-[11px] text-slate-400">{cat.count} {_t("ui.s1670")}</p>
                    </div>
                    <span className="text-sm font-black text-rose-300">{money(cat.total)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
