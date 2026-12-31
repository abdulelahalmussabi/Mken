"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CalendarDays, Contact, ShoppingCart, Sun } from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { withAdminClientHref, writeStoredAdminClient } from "@/lib/mken/admin-client";
import type { DashboardPeriod, MerchantDashboard } from "@/lib/mken/merchant-dashboard";
import { useLanguage } from "@/context/LanguageContext";

const PERIODS: { id: DashboardPeriod; label: string }[] = [
  { id: "today", label: "اليوم" },
  { id: "7d", label: "٧ أيام" },
  { id: "month", label: "هذا الشهر" },
];

const BOOKING_LABEL: Record<DashboardPeriod, string> = {
  today: "حجوزات اليوم",
  "7d": "حجوزات ٧ أيام",
  month: "حجوزات الشهر",
};

function money(value: number): string {
  return `${value.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

function countLabel(value: number): string {
  return value.toLocaleString("ar-SA");
}

function changeText(change: number | null): string {
  if (change == null) return "لا توجد فترة سابقة للمقارنة";
  if (change === 0) return "مثل الفترة السابقة";
  const amount = Math.abs(change).toLocaleString("ar-SA");
  return change > 0 ? `أعلى ${amount}٪ من الفترة السابقة` : `أقل ${amount}٪ من الفترة السابقة`;
}

function dismissKey(slug: string): string {
  return `mken-home-checklist:${slug}`;
}

function SalesBars({ points }: { points: { label: string; total: number; ymd: string }[] }) {
  const { t: _t } = useLanguage();
  const max = Math.max(...points.map((point) => point.total), 0);
  const width = 320;
  const height = 112;
  const gap = 10;
  const barWidth = (width - gap * (points.length - 1)) / Math.max(points.length, 1);
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height + 28}`} className="w-full" role="img" aria-label={_t("ui.s1801")}>
        {points.map((point, index) => {
          const barHeight = max <= 0 ? 3 : Math.max(4, (point.total / max) * height);
          const x = index * (barWidth + gap);
          const y = height - barHeight;
          return (
            <g key={point.ymd}>
              <rect x={x} y={y} width={barWidth} height={barHeight} rx="6" fill="#34d399" />
              <text x={x + barWidth / 2} y={height + 18} textAnchor="middle" fill="#94a3b8" fontSize="11">
                {point.label}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className="sr-only">
        {points.map((point) => (
          <li key={point.ymd}>
            {point.label}: {money(point.total)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProgressRing({ progress }: { progress: number }) {
  const { t: _t } = useLanguage();
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(1, Math.max(0, progress)));
  const percent = Math.round(progress * 100);
  return (
    <svg viewBox="0 0 72 72" className="h-16 w-16 shrink-0" role="img" aria-label={`اكتمال التهيئة ${percent} بالمئة`}>
      <circle cx="36" cy="36" r={radius} fill="none" stroke="#1e293b" strokeWidth="6" />
      <circle
        cx="36"
        cy="36"
        r={radius}
        fill="none"
        stroke="#34d399"
        strokeWidth="6"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        transform="rotate(-90 36 36)"
      />
      <text x="36" y="40" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">
        {percent.toLocaleString("ar-SA")}{_t("ui.s2108")}
      </text>
    </svg>
  );
}

export default function AdminHomePage() {
  const { t: _t } = useLanguage();
  const { session, isSuperAdmin, clients, saas } = useAdmin();
  const { showToast } = useApp();
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlClient = (searchParams.get("client") || "").trim().toLowerCase();
  const [selectedTenant, setSelectedTenant] = useState(urlClient);
  const [period, setPeriod] = useState<DashboardPeriod>("today");
  const [data, setData] = useState<MerchantDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [checklistHidden, setChecklistHidden] = useState(false);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const clientQuery = isSuperAdmin && tenant ? `client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (isSuperAdmin && !selectedTenant && clients.length) setSelectedTenant(clients[0].slug);
  }, [clients, isSuperAdmin, selectedTenant]);

  useEffect(() => {
    if (!tenant || typeof window === "undefined") return;
    try {
      setChecklistHidden(window.localStorage.getItem(dismissKey(tenant)) === "1");
    } catch {
      setChecklistHidden(false);
    }
  }, [tenant]);

  const load = useCallback(async () => {
    if (!tenant) {
      setLoading(false);
      setData(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams(clientQuery);
      params.set("period", period);
      const res = await fetch(`/api/merchant/dashboard?${params.toString()}`, { credentials: "same-origin" });
      const body = (await res.json()) as Partial<MerchantDashboard> & { success?: boolean; message?: string };
      if (!res.ok || body.success !== true || !body.kpis || !body.sections) {
        setData(null);
        setError(body.message || "تعذّر تحميل لوحة اليوم");
      } else {
        setData(body as MerchantDashboard);
      }
    } catch {
      setData(null);
      setError(_t("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [clientQuery, period, tenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const href = (path: string) => withAdminClientHref(path, isSuperAdmin ? tenant : "") as Route;
  const salesOnly = session?.access === "sales";
  const invoiceHref = !isSuperAdmin && !saas.hasInvoices ? href("/admin/billing") : href("/admin/sales");
  const customerHref = salesOnly
    ? (href("/admin/sales?customer=new") as Route)
    : (href("/admin/customers?add=1") as Route);
  const owner = !salesOnly;
  const showBooking = isSuperAdmin || saas.hasBooking;
  const noActivityAlert =
    data?.alerts.find((alert) => alert.id === "no-approved-activities") || null;
  const remainingAlerts = data
    ? data.alerts.filter((alert) => alert.id !== "no-approved-activities")
    : [];

  async function postAction(action: "dismiss-checklist" | "share-booking-link") {
    const params = clientQuery ? `?${clientQuery}` : "";
    const res = await fetch(`/api/merchant/dashboard${params}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || "تعذّر الحفظ");
    }
  }

  async function dismissChecklist() {
    setChecklistHidden(true);
    try {
      window.localStorage.setItem(dismissKey(tenant), "1");
    } catch {
      /* private mode keeps the in-memory hide */
    }
    try {
      await postAction("dismiss-checklist");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "حُفظ الإخفاء على هذا الجهاز", "error");
    }
  }

  async function shareBookingLink() {
    const path = `/book?tenant=${encodeURIComponent(tenant)}`;
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(_t("ui.s1088"));
    } catch {
      showToast(url);
    }
    try {
      await postAction("share-booking-link");
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "تعذّر حفظ مشاركة الرابط", "error");
    }
  }

  return (
    <div className="space-y-5 text-start">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="inline-flex items-center gap-2 text-2xl font-black text-white">
            <Sun className="h-6 w-6 text-amber-300" aria-hidden="true" />
            {_t("ui.s0811")}
          </h1>
          <p className="mt-1 text-xs text-slate-400">{_t("ui.s0126")}</p>
        </div>
        <div role="tablist" aria-label={_t("ui.s1624")} className="flex rounded-2xl bg-slate-900 p-1">
          {PERIODS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={period === item.id}
              onClick={() => setPeriod(item.id)}
              className={`min-h-12 rounded-xl px-4 text-sm font-black ${
                period === item.id ? "bg-amber-500 text-slate-950" : "text-slate-300"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {isSuperAdmin && (
        <label className="block text-xs font-bold text-slate-300">
          {_t("ui.s0769")}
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
              router.replace((qs ? `/admin/home?${qs}` : "/admin/home") as Route);
            }}
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm text-slate-100"
          >
            <option value="">{_t("ui.s0353")}</option>
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name} ({client.slug})
              </option>
            ))}
          </select>
        </label>
      )}

      {owner && noActivityAlert && (
        <section
          role="alert"
          aria-label={_t("admin.home.noActivitiesAlertTitle")}
          className="rounded-3xl border border-amber-500/45 bg-amber-950/40 p-4 sm:p-5 text-amber-50 shadow-lg"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="h-5 w-5 text-amber-300 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-sm sm:text-base font-black text-amber-200">
                  {_t("admin.home.noActivitiesAlertTitle")}
                </h2>
                <p className="text-xs text-amber-100/85 leading-relaxed">
                  {_t("admin.home.noActivitiesAlertDesc")}
                </p>
              </div>
            </div>
            <Link
              href={href(noActivityAlert.href)}
              className="shrink-0 inline-flex min-h-11 items-center justify-center rounded-2xl bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-black text-slate-950 transition-colors"
            >
              {_t("admin.home.noActivitiesAlertCta")}
            </Link>
          </div>
        </section>
      )}

      {owner && data?.checklist && data.checklist.visible && !checklistHidden && (
        <section aria-label={_t("ui.s1107")} className="space-y-3 rounded-3xl border border-emerald-500/30 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-white">{_t("ui.s0323")}</h2>
              <p className="text-xs text-slate-400">
                {countLabel(data.checklist.done)} {_t("ui.s1943")} {countLabel(data.checklist.total)}
              </p>
            </div>
            <ProgressRing progress={data.checklist.progress} />
          </div>
          <ul className="space-y-2">
            {data.checklist.steps.map((step) => (
              <li key={step.id} className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-slate-950 px-3">
                <span className={step.done ? "text-sm font-bold text-emerald-300" : "text-sm font-bold text-white"}>
                  {step.done ? _t("ui.s1004") : _t("ui.s1806")} · {step.label}
                </span>
                {!step.done && step.href && (
                  <Link href={href(step.href)} className="min-h-10 rounded-xl bg-slate-800 px-3 py-2 text-xs font-black text-amber-200">
                    {_t("ui.s1617")}
                  </Link>
                )}
                {!step.done && step.action === "share-booking" && showBooking && (
                  <button
                    type="button"
                    onClick={() => void shareBookingLink()}
                    className="min-h-10 rounded-xl bg-amber-500 px-3 py-2 text-xs font-black text-slate-950"
                  >
                    {_t("ui.s1981")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void dismissChecklist()}
            className="min-h-12 w-full rounded-2xl border border-slate-700 text-sm font-bold text-slate-300"
          >
            {_t("ui.s0194")}
          </button>
        </section>
      )}

      <section
        aria-label={_t("ui.s0183")}
        className={`grid grid-cols-1 gap-3 ${owner && showBooking ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}
      >
        <Link
          href={invoiceHref}
          className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl bg-amber-500 px-4 text-center text-base font-black text-slate-950 shadow-lg shadow-amber-500/20"
        >
          <ShoppingCart className="h-6 w-6" aria-hidden="true" />
          {!isSuperAdmin && !saas.hasInvoices ? _t("ui.s0890") : _t("ui.s1614")}
        </Link>
        {owner && showBooking && (
          <Link
            href={href("/admin/appointments")}
            className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl border border-slate-700 bg-slate-900 px-4 text-center text-base font-black text-white"
          >
            <CalendarDays className="h-6 w-6 text-emerald-300" aria-hidden="true" />
            {_t("ui.s1234")}
          </Link>
        )}
        <Link
          href={customerHref}
          className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl border border-slate-700 bg-slate-900 px-4 text-center text-base font-black text-white"
        >
          <Contact className="h-6 w-6 text-emerald-300" aria-hidden="true" />
          {_t("ui.s0248")}
        </Link>
      </section>

      {error && (
        <p className="rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-100" role="alert">
          {error}
        </p>
      )}

      {loading && !data ? (
        <div className="space-y-3" aria-busy="true" aria-label={_t("ui.s1198")}>
          <div className="grid grid-cols-2 gap-3">
            <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
            <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
            <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
            <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
          </div>
          <div className="h-40 animate-pulse rounded-3xl bg-slate-900" />
        </div>
      ) : data ? (
        <>
          <section aria-label={_t("ui.s0713")} className="grid grid-cols-2 gap-3">
            <KpiCard
              title={_t("ui.s0723")}
              state={data.sections.sales}
              blank={!data.kpis.sales || data.kpis.sales.current === 0}
              value={data.kpis.sales ? money(data.kpis.sales.current) : null}
              hint={data.kpis.sales ? changeText(data.kpis.sales.change) : ""}
              empty={_t("ui.s1750")}
            />
            <KpiCard
              title={_t("ui.s0698")}
              state={data.sections.invoices}
              blank={!data.kpis.invoices || data.kpis.invoices.current === 0}
              value={data.kpis.invoices ? countLabel(data.kpis.invoices.current) : null}
              hint={data.kpis.invoices ? changeText(data.kpis.invoices.change) : ""}
              empty={_t("ui.s1747")}
            />
            {owner && showBooking && (
              <KpiCard
                title={BOOKING_LABEL[data.period]}
                state={data.sections.bookings}
                blank={!data.kpis.bookings || data.kpis.bookings.count === 0}
                value={data.kpis.bookings ? countLabel(data.kpis.bookings.count) : null}
                hint={
                  data.kpis.bookings && data.kpis.bookings.pending
                    ? `${countLabel(data.kpis.bookings.pending)} بانتظار التأكيد`
                    : ""
                }
                empty={_t("ui.s1744")}
              />
            )}
            {owner && (
              <KpiCard
                title={_t("ui.s1587")}
                state={data.sections.customers}
                blank={!data.kpis.customers || data.kpis.customers.current === 0}
                value={data.kpis.customers ? countLabel(data.kpis.customers.current) : null}
                hint={data.kpis.customers ? changeText(data.kpis.customers.change) : ""}
                empty={_t("ui.s1745")}
              />
            )}
          </section>

          {owner && showBooking && (
            <section aria-label={_t("ui.s0100")} className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">{_t("ui.s0100")}</h2>
              {data.sections.agenda === "error" ? (
                <p className="text-sm text-rose-200">{_t("ui.s0964")}</p>
              ) : !data.agenda?.length ? (
                <p className="text-sm text-slate-400">{_t("ui.s1753")} {data.todayYmd}</p>
              ) : (
                <ul className="space-y-2">
                  {data.agenda.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={href(item.href)}
                        className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-slate-950 px-3 py-2"
                      >
                        <span className="text-xs font-black text-amber-300" dir="ltr">
                          {item.time || "—"}
                        </span>
                        <span className="min-w-0 flex-1 text-start">
                          <span className="block truncate text-sm font-bold text-white">{item.customerName}</span>
                          <span className="block truncate text-xs text-slate-400">
                            {item.service} · {item.staff}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-800 px-2 py-1 text-[11px] font-bold text-slate-200">
                          {item.cancelRequested ? _t("ui.s1542") : item.statusLabel}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {remainingAlerts.length > 0 && (
            <section aria-label={_t("ui.s1103")} className="space-y-2">
              <h2 className="text-sm font-black text-white">{_t("ui.s1103")}</h2>
              <ul className="space-y-2">
                {remainingAlerts.map((alert) => (
                  <li key={alert.id}>
                    <Link
                      href={href(alert.href)}
                      className={`block min-h-16 rounded-2xl border px-4 py-3 ${
                        alert.tone === "rose"
                          ? "border-rose-500/40 bg-rose-950/40 text-rose-50"
                          : "border-amber-500/40 bg-amber-950/30 text-amber-50"
                      }`}
                    >
                      <span className="block text-sm font-black">{alert.title}</span>
                      <span className="mt-1 block text-xs opacity-80">{alert.detail}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label={_t("ui.s1802")} className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
            <h2 className="text-sm font-black text-white">{_t("ui.s1804")}</h2>
            {data.sections.chart === "error" ? (
              <p className="text-sm text-rose-200">{_t("ui.s0959")}</p>
            ) : data.chart.every((point) => point.total === 0) ? (
              <p className="text-sm text-slate-400">{_t("ui.s1749")}</p>
            ) : (
              <SalesBars points={data.chart} />
            )}
          </section>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <section aria-label={_t("ui.s0456")} className="space-y-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">{_t("ui.s0456")}</h2>
              {data.sections.items === "error" ? (
                <p className="text-sm text-rose-200">{_t("ui.s0958")}</p>
              ) : data.topItems.length === 0 ? (
                <p className="text-sm text-slate-400">{_t("ui.s1703")}</p>
              ) : (
                <ul className="space-y-2">
                  {data.topItems.map((item) => (
                    <li key={item.name} className="flex min-h-12 items-center justify-between gap-3 text-sm">
                      <span className="font-bold text-white">{item.name}</span>
                      <span className="text-slate-400">
                        {countLabel(item.quantity)} · {money(item.total)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-label={_t("ui.s1539")} className="space-y-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">{_t("ui.s1539")}</h2>
              {data.sections.payments === "error" ? (
                <p className="text-sm text-rose-200">{_t("ui.s0963")}</p>
              ) : data.payments.length === 0 ? (
                <p className="text-sm text-slate-400">{_t("ui.s1751")}</p>
              ) : (
                <ul className="space-y-2">
                  {data.payments.map((slice) => (
                    <li key={slice.method} className="flex min-h-12 items-center justify-between gap-3 text-sm">
                      <span className="font-bold text-white">{slice.label}</span>
                      <span className="text-slate-400">
                        {money(slice.total)} · {slice.share.toLocaleString("ar-SA")}{_t("ui.s2108")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : (
        !error && <p className="text-sm text-slate-400">{_t("ui.s0358")}</p>
      )}
    </div>
  );
}

function KpiCard({
  title,
  value,
  hint,
  empty,
  state,
  blank,
}: {
  title: string;
  value: string | null;
  hint: string;
  empty: string;
  state: "ok" | "missing" | "error";
  blank: boolean;
}) {
  const { t: _t } = useLanguage();
  return (
    <article className="min-h-28 rounded-3xl border border-slate-800 bg-slate-900/80 p-4">
      <h2 className="text-xs font-bold text-slate-400">{title}</h2>
      {state === "error" ? (
        <p className="mt-3 text-sm text-rose-200">{_t("ui.s0953")}</p>
      ) : blank ? (
        <p className="mt-3 text-sm text-slate-400">{empty}</p>
      ) : (
        <>
          <p className="mt-2 text-xl font-black text-white">{value}</p>
          {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
        </>
      )}
    </article>
  );
}
