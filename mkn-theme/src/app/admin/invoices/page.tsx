"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { INVOICE_RENEW_MESSAGE } from "@/lib/mken/saas";
import {
  INVOICE_PAYMENT_STATUSES,
  type Invoice,
  type InvoicePaymentStatus,
} from "@/lib/mken/invoices";
import {
  a4InvoiceHtml,
  printSaleDocument,
  printableFromInvoice,
  thermalInvoiceHtml,
  whatsAppInvoiceUrl,
} from "@/lib/mken/sale-math";
import {
  createdInPeriod,
  roundMoney,
  type SalePeriod,
} from "@/lib/mken/sale-math";
import {
  Receipt,
  RefreshCw,
  Search,
  User,
  Phone,
  FileText,
  Printer,
  MessageCircle,
  Plus,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

type Filter = "all" | "invoice" | "estimate" | "unpaid";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "invoice", label: "فواتير" },
  { id: "estimate", label: "عروض سعر" },
  { id: "unpaid", label: "غير مدفوعة" },
];

const PERIODS: { id: SalePeriod; label: string }[] = [
  { id: "today", label: "اليوم" },
  { id: "week", label: "هذا الأسبوع" },
  { id: "month", label: "هذا الشهر" },
  { id: "all", label: "كل المدة" },
];

const PAYMENT_LABELS: Record<InvoicePaymentStatus, string> = {
  unpaid: "غير مدفوعة",
  partial: "مدفوعة جزئيًا",
  paid: "مدفوعة",
};

const PAYMENT_CLASSES: Record<InvoicePaymentStatus, string> = {
  unpaid: "bg-rose-500/10 border-rose-500/30 text-rose-300",
  partial: "bg-amber-500/10 border-amber-500/30 text-amber-300",
  paid: "bg-emerald-500/10 border-emerald-500/30 text-emerald-300",
};

const money = (value: number) => `${value.toLocaleString("ar-SA")} ر.س`;

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("ar-SA");
}

export default function AdminInvoicesPage() {
  const { t: _t } = useLanguage();
  const { session, isSuperAdmin, clients, saas } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [tableMissing, setTableMissing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [period, setPeriod] = useState<SalePeriod>("today");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (!isSuperAdmin || !clients.length) return;
    if (selectedTenant) return;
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
    setError("");

    try {
      const res = await fetch(`/api/invoices${query}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        setInvoices([]);
        setError(data.message || "تعذّر تحميل الفواتير");
      } else {
        setInvoices(data.invoices || []);
        setTableMissing(Boolean(data.tableMissing));
      }
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [tenant, query]);

  useEffect(() => {
    load();
  }, [load]);

  const changePayment = async (id: string, paymentStatus: InvoicePaymentStatus) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/invoices/${id}${query}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentStatus }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحديث الفاتورة", "error");
        return;
      }

      setInvoices((prev) => prev.map((i) => (i.id === id ? data.invoice : i)));
      showToast(`تم التحديث إلى: ${PAYMENT_LABELS[paymentStatus]}`, "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setBusyId(null);
    }
  };

  const visible = useMemo(() => {
    const term = search.trim();
    return invoices.filter((invoice) => {
      if (filter === "invoice" && invoice.type !== "invoice") return false;
      if (filter === "estimate" && invoice.type !== "estimate") return false;
      if (filter === "unpaid" && (invoice.type !== "invoice" || invoice.paymentStatus === "paid")) {
        return false;
      }
      if (!createdInPeriod(invoice.createdAt, period)) return false;
      if (!term) return true;
      return (
        invoice.customerName.includes(term) ||
        invoice.customerPhone.includes(term) ||
        invoice.id.includes(term) ||
        (invoice.invoiceNumber || "").includes(term)
      );
    });
  }, [invoices, filter, search, period]);

  const periodInvoices = useMemo(
    () => invoices.filter((invoice) => invoice.type === "invoice" && createdInPeriod(invoice.createdAt, period)),
    [invoices, period]
  );
  const periodTotals = useMemo(() => {
    const netTaxable = roundMoney(
      periodInvoices.reduce((sum, invoice) => sum + Math.max(0, invoice.subtotal - (invoice.discount || 0)), 0)
    );
    const tax = roundMoney(periodInvoices.reduce((sum, invoice) => sum + invoice.taxAmount, 0));
    const total = roundMoney(periodInvoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0));
    return { count: periodInvoices.length, netTaxable, tax, total };
  }, [periodInvoices]);
  const opened = invoices.find((invoice) => invoice.id === openId) || null;

  const cards = [
    { label: "عدد فواتير الفترة", value: String(periodTotals.count) },
    { label: "صافي قبل الضريبة", value: money(periodTotals.netTaxable) },
    { label: "ضريبة القيمة المضافة", value: money(periodTotals.tax) },
    { label: "إجمالي الفترة", value: money(periodTotals.total) },
  ];

  return (
    <>
      <div className="space-y-6 text-start">
        {!isSuperAdmin && !saas.hasInvoices && (
          <div className="rounded-3xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
            {INVOICE_RENEW_MESSAGE}{" "}
            <Link href={"/admin/billing" as Route} className="font-black text-amber-300 underline">
              {_t("ui.s0890")}
            </Link>
          </div>
        )}
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {_t("ui.s0896")}
            </button>
            <Link
              href={
                (!isSuperAdmin && !saas.hasInvoices
                  ? "/admin/billing"
                  : isSuperAdmin && tenant
                    ? `/admin/sales?client=${encodeURIComponent(tenant)}`
                    : "/admin/sales") as Route
              }
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl"
            >
              <Plus className="w-3.5 h-3.5" />
              {!isSuperAdmin && !saas.hasInvoices ? _t("ui.s0890") : _t("ui.s1614")}
            </Link>
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-violet-500/10 border border-violet-500/30 text-violet-300 text-xs font-bold">
              <Receipt className="w-3.5 h-3.5" />
              <span>{_t("ui.s0698")}</span>
            </div>
          </div>

          <h1 className="text-2xl font-extrabold text-white">{_t("ui.s1646")}</h1>

          {isSuperAdmin && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
              <select
                value={selectedTenant}
                onChange={(e) => setSelectedTenant(e.target.value)}
                className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              >
                {clients.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} ({c.slug})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap justify-end">
            <div className="relative flex-1 min-w-[200px]">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={_t("ui.s0316")}
                placeholder={_t("ui.s0311")}
                className="w-full px-4 py-2.5 ps-10 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
              />
              <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {PERIODS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={period === item.id}
                  onClick={() => setPeriod(item.id)}
                  className={`min-h-11 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                    period === item.id
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-800/60 border-slate-700 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                    filter === item.id
                      ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                      : "bg-slate-800/60 border-slate-700 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {tableMissing && (
          <div className="p-5 rounded-3xl bg-amber-950/20 border border-amber-800/40 text-amber-200 text-xs font-bold space-y-1 text-start">
            <p>{_t("ui.s1205")}</p>
            <p className="font-normal text-amber-300/80">
              {_t("ui.s2013")}
            </p>
          </div>
        )}

        {!tableMissing && !loading && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {cards.map((card) => (
              <div
                key={card.label}
                className="p-4 rounded-3xl bg-slate-900/60 border border-slate-800 text-start"
              >
                <p className="text-lg font-black text-white">{card.value}</p>
                <p className="text-[11px] font-bold text-slate-400 mt-1">{card.label}</p>
              </div>
            ))}
          </div>
        )}

        {opened && (
          <article className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900 p-5 text-start">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setOpenId(null)}
                className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-slate-800 px-3 text-xs font-bold"
              >
                <ArrowRight className="h-4 w-4" />
                {_t("ui.s1388")}
              </button>
              <h2 className="text-lg font-black text-white">{_t("ui.s0988")}</h2>
            </div>
            <p className="text-sm text-slate-300">
              {opened.type === "estimate" ? _t("ui.s1579") : _t("ui.s1615")} · {opened.invoiceNumber || opened.id}
            </p>
            <p className="text-sm text-white">{opened.customerName || _t("ui.s1592")}</p>
            {opened.customerPhone && (
              <p className="font-mono text-sm text-slate-400" dir="ltr">{opened.customerPhone}</p>
            )}
            <ul className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950 p-3 text-sm">
              {opened.items.map((item, index) => (
                <li key={index} className="flex items-center justify-between gap-3">
                  <span>{item.total != null ? money(Number(item.total)) : ""}</span>
                  <span>
                    {item.name || item.title || item.serviceTitle || _t("ui.s0846")} × {item.quantity ?? 1}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 text-sm text-slate-300">
              <p className="flex justify-between"><span>{money(opened.subtotal)}</span><span>{_t("ui.s1662")}</span></p>
              {opened.discount > 0 && (
                <p className="flex justify-between"><span>{money(opened.discount)}</span><span>{_t("ui.s0589")}</span></p>
              )}
              <p className="flex justify-between"><span>{money(opened.taxAmount)}</span><span>{_t("ui.s1528")}</span></p>
              <p className="flex justify-between text-lg font-black text-white"><span>{money(opened.totalAmount)}</span><span>{_t("ui.s0460")}</span></p>
            </div>
            {opened.zatcaQrCode && (
              <img
                alt={_t("ui.s1436")}
                src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(opened.zatcaQrCode)}`}
                className="mx-auto h-32 w-32"
              />
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => printSaleDocument(thermalInvoiceHtml(printableFromInvoice(opened)), "80mm")}
                className="inline-flex min-h-12 items-center justify-center gap-1 rounded-xl bg-slate-800 text-xs font-bold"
              >
                <Printer className="h-4 w-4" />
                {_t("ui.s1536")}
              </button>
              <button
                type="button"
                onClick={() => printSaleDocument(a4InvoiceHtml(printableFromInvoice(opened)), "a4")}
                className="inline-flex min-h-12 items-center justify-center gap-1 rounded-xl bg-slate-800 text-xs font-bold"
              >
                <Printer className="h-4 w-4" />
                {_t("ui.s1537")}
              </button>
              <a
                href={whatsAppInvoiceUrl(printableFromInvoice(opened))}
                target="_blank"
                rel="noreferrer"
                className="col-span-2 inline-flex min-h-12 items-center justify-center gap-1 rounded-xl bg-emerald-700 text-xs font-bold text-white"
              >
                <MessageCircle className="h-4 w-4" />
                {_t("ui.s1869")}
              </a>
            </div>
          </article>
        )}

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-28 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
            {error}
          </div>
        ) : opened ? null : visible.length === 0 ? (
          <div className="p-12 rounded-3xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
            <Receipt className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-slate-400 text-sm font-bold">
              {invoices.length === 0 ? _t("ui.s1728") : _t("ui.s1742")}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((invoice) => (
              <div
                key={invoice.id}
                className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-4"
              >
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center px-3 py-1 rounded-full border text-[11px] font-bold ${PAYMENT_CLASSES[invoice.paymentStatus]}`}
                    >
                      {PAYMENT_LABELS[invoice.paymentStatus]}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-3 py-1 rounded-full border text-[11px] font-bold ${
                        invoice.type === "estimate"
                          ? "bg-sky-500/10 border-sky-500/30 text-sky-300"
                          : "bg-violet-500/10 border-violet-500/30 text-violet-300"
                      }`}
                    >
                      <FileText className="w-3 h-3" />
                      {invoice.type === "estimate" ? _t("ui.s1579") : _t("ui.s1615")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenId(invoice.id)}
                      className="min-h-10 rounded-full border border-slate-700 px-3 text-[11px] font-bold text-slate-200"
                    >
                      {_t("ui.s0534")}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <p className="font-extrabold text-white flex items-center gap-2 justify-end">
                      {invoice.customerName || "—"}
                      <User className="w-4 h-4 text-amber-400" />
                    </p>
                    <div className="flex items-center gap-3 text-xs text-slate-400 justify-end flex-wrap">
                      {invoice.customerPhone && (
                        <span className="flex items-center gap-1 font-mono" dir="ltr">
                          {invoice.customerPhone}
                          <Phone className="w-3 h-3 text-emerald-400" />
                        </span>
                      )}
                      <span>{formatDate(invoice.createdAt)}</span>
                    </div>
                  </div>
                </div>

                {invoice.items.length > 0 && (
                  <ul className="space-y-1 bg-slate-950/60 border border-slate-800/60 rounded-2xl p-3">
                    {invoice.items.map((item, index) => (
                      <li
                        key={index}
                        className="flex items-center justify-between text-xs text-slate-300"
                      >
                        <span className="text-slate-400">
                          {item.total != null ? money(Number(item.total)) : ""}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <strong className="text-amber-400">× {item.quantity ?? 1}</strong>
                          {item.name || item.title || item.serviceTitle || _t("ui.s0846")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex items-end justify-between gap-4 flex-wrap pt-3 border-t border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printSaleDocument(thermalInvoiceHtml(printableFromInvoice(invoice)), "80mm")}
                    className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-slate-800 px-3 text-xs font-bold"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {_t("ui.s0045")}
                  </button>
                  <button
                    type="button"
                    onClick={() => printSaleDocument(a4InvoiceHtml(printableFromInvoice(invoice)), "a4")}
                    className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-slate-800 px-3 text-xs font-bold"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    A4
                  </button>
                  <a
                    href={whatsAppInvoiceUrl(printableFromInvoice(invoice))}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    {_t("ui.s2050")}
                  </a>
                  <select
                    value={invoice.paymentStatus}
                    disabled={busyId === invoice.id || (!isSuperAdmin && !saas.hasInvoices)}
                    onChange={(e) =>
                      changePayment(invoice.id, e.target.value as InvoicePaymentStatus)
                    }
                    className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-50"
                  >
                    {INVOICE_PAYMENT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {PAYMENT_LABELS[status]}
                      </option>
                    ))}
                  </select>
                  </div>

                  <div className="text-start space-y-0.5 text-xs text-slate-400">
                    <p>
                      {_t("ui.s0464")} <span className="text-slate-200">{money(invoice.subtotal)}</span>
                    </p>
                    {invoice.discount > 0 && (
                      <p>
                        {_t("ui.s0590")} <span className="text-slate-200">{money(invoice.discount)}</span>
                      </p>
                    )}
                    <p>
                      {_t("ui.s0656")} <span className="text-slate-200">{money(invoice.taxAmount)}</span>
                    </p>
                    <p className="text-base font-black text-white pt-1">
                      {money(invoice.totalAmount)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
