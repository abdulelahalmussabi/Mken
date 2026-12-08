"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { FinancialReportSummary, ReportPeriod } from "@/lib/mken/finance";
import { BarChart3, Download, RefreshCw } from "lucide-react";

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
      showToast("تعذّر الاتصال بالخادم", "error");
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
    <div className="space-y-6 text-right">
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
              تحديث
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!report}
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs rounded-xl disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير CSV
            </button>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-violet-500/10 border border-violet-500/30 text-violet-300 text-xs font-bold">
            <BarChart3 className="w-3.5 h-3.5" />
            <span>التقارير المالية والأرباح والخسائر (P&amp;L)</span>
          </div>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-white">الصورة المالية الشاملة للقرار الإداري</h1>
            <p className="text-xs text-slate-400 mt-1">
              صافي الربح، المشتريات، المصروفات، هدر الجرد، ملخص ضريبة القيمة المضافة، وأداء الورديات في شاشة واحدة.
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
              <p className="text-xs text-slate-400">صافي المبيعات ({report.invoiceCount} فاتورة)</p>
              <p className="text-2xl font-black text-white mt-1.5">{money(report.netSales)}</p>
              <p className="text-[11px] text-slate-500 mt-1">خصومات: {money(report.discounts)}</p>
            </div>
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <p className="text-xs text-slate-400">المشتريات + المصروفات</p>
              <p className="text-2xl font-black text-rose-300 mt-1.5">
                {money(report.purchasesNet + report.expensesTotal)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                مشتريات: {money(report.purchasesNet)} · مصروفات: {money(report.expensesTotal)}
              </p>
            </div>
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800">
              <p className="text-xs text-slate-400">خسائر وهدر الجرد ({report.stocktakeCount} جرد)</p>
              <p className="text-2xl font-black text-amber-300 mt-1.5">{money(report.shrinkageLoss)}</p>
              <p className="text-[11px] text-slate-500 mt-1">أصناف ناقصة حالياً: {report.inventorySummary.lowStockCount}</p>
            </div>
            <div className={`p-5 rounded-3xl border ${report.netProfit >= 0 ? "bg-emerald-500/10 border-emerald-500/40" : "bg-rose-500/10 border-rose-500/40"}`}>
              <p className="text-xs text-slate-200 font-bold">صافي الربح التقديري (P&amp;L)</p>
              <p className={`text-2xl font-black mt-1.5 ${report.netProfit >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                {money(report.netProfit)}
              </p>
              <p className="text-[11px] text-slate-300 mt-1">بعد خصم التكلفة والمصروفات والهدر</p>
            </div>
          </div>

          {/* VAT + Payments + Inventory */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">ملخص ضريبة القيمة المضافة (15%)</h2>
              <div className="flex justify-between"><span className="text-slate-400">ضريبة المبيعات (مخرجات)</span><strong className="text-white">{money(report.vatOutput)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">ضريبة المشتريات (مدخلات)</span><strong className="text-emerald-300">- {money(report.vatInput)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-amber-300 font-bold">صافي الضريبة المستحقة</span><strong className="text-amber-300 text-sm">{money(report.vatNetPayable)}</strong></div>
            </div>

            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">توزيع التحصيل حسب طريقة الدفع</h2>
              <div className="flex justify-between"><span className="text-slate-400">نقد (كاش)</span><strong className="text-emerald-300">{money(report.paymentBreakdown.cash)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">بطاقة / مدى</span><strong className="text-sky-300">{money(report.paymentBreakdown.card)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">تحويل بنكي</span><strong className="text-violet-300">{money(report.paymentBreakdown.transfer)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-slate-300 font-bold">إجمالي المحصّل</span><strong className="text-white text-sm">{money(report.totalCollected)}</strong></div>
            </div>

            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
              <h2 className="text-sm font-extrabold text-white">تقييم المخزون الحالي</h2>
              <div className="flex justify-between"><span className="text-slate-400">عدد الأصناف</span><strong className="text-white">{report.inventorySummary.itemCount}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">قيمة المخزون بالتكلفة</span><strong className="text-amber-300">{money(report.inventorySummary.costValue)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">قيمة المخزون بسعر البيع</span><strong className="text-emerald-300">{money(report.inventorySummary.sellValue)}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-800"><span className="text-rose-300">أصناف تحت الحد الأدنى</span><strong className="text-rose-300">{report.inventorySummary.lowStockCount}</strong></div>
            </div>
          </div>

          {/* Expenses by category */}
          <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
            <h2 className="text-base font-extrabold text-white">توزيع المصروفات التشغيلية حسب التصنيف</h2>
            {report.expensesByCategory.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">لا توجد مصروفات مسجلة في هذه الفترة.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {report.expensesByCategory.map((cat) => (
                  <div key={cat.category} className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-white">{cat.category}</p>
                      <p className="text-[11px] text-slate-400">{cat.count} قيد</p>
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
