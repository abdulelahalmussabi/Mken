"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Contact, ShoppingCart, Sun } from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { withAdminClientHref, writeStoredAdminClient } from "@/lib/mken/admin-client";
import type { DashboardPeriod, MerchantDashboard } from "@/lib/mken/merchant-dashboard";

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
  const max = Math.max(...points.map((point) => point.total), 0);
  const width = 320;
  const height = 112;
  const gap = 10;
  const barWidth = (width - gap * (points.length - 1)) / Math.max(points.length, 1);
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height + 28}`} className="w-full" role="img" aria-label="مبيعات آخر سبعة أيام">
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
        {percent.toLocaleString("ar-SA")}٪
      </text>
    </svg>
  );
}

export default function AdminHomePage() {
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
      setError("تعذّر الاتصال بالخادم");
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
      showToast("تم نسخ رابط الحجز");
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
    <div className="space-y-5 text-right">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="inline-flex items-center gap-2 text-2xl font-black text-white">
            <Sun className="h-6 w-6 text-amber-300" aria-hidden="true" />
            اليوم
          </h1>
          <p className="mt-1 text-xs text-slate-400">أرقام منشأتك بتوقيت الرياض</p>
        </div>
        <div role="tablist" aria-label="فترة المؤشرات" className="flex rounded-2xl bg-slate-900 p-1">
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
          المنشأة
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
            <option value="">اختر المنشأة</option>
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name} ({client.slug})
              </option>
            ))}
          </select>
        </label>
      )}

      <section aria-label="إجراءات سريعة" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link
          href={invoiceHref}
          className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl bg-amber-500 px-4 text-center text-base font-black text-slate-950 shadow-lg shadow-amber-500/20"
        >
          <ShoppingCart className="h-6 w-6" aria-hidden="true" />
          {!isSuperAdmin && !saas.hasInvoices ? "تجديد الاشتراك" : "فاتورة جديدة"}
        </Link>
        {owner && (
          <Link
            href={href("/admin/appointments")}
            className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl border border-slate-700 bg-slate-900 px-4 text-center text-base font-black text-white"
          >
            <CalendarDays className="h-6 w-6 text-emerald-300" aria-hidden="true" />
            حجز جديد
          </Link>
        )}
        <Link
          href={customerHref}
          className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-3xl border border-slate-700 bg-slate-900 px-4 text-center text-base font-black text-white"
        >
          <Contact className="h-6 w-6 text-emerald-300" aria-hidden="true" />
          إضافة عميل
        </Link>
      </section>

      {error && (
        <p className="rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-100" role="alert">
          {error}
        </p>
      )}

      {loading && !data ? (
        <div className="space-y-3" aria-busy="true" aria-label="جارٍ تحميل المؤشرات">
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
          <section aria-label="المؤشرات" className="grid grid-cols-2 gap-3">
            <KpiCard
              title="المبيعات"
              state={data.sections.sales}
              blank={!data.kpis.sales || data.kpis.sales.current === 0}
              value={data.kpis.sales ? money(data.kpis.sales.current) : null}
              hint={data.kpis.sales ? changeText(data.kpis.sales.change) : ""}
              empty="لا مبيعات في هذه الفترة"
            />
            <KpiCard
              title="الفواتير"
              state={data.sections.invoices}
              blank={!data.kpis.invoices || data.kpis.invoices.current === 0}
              value={data.kpis.invoices ? countLabel(data.kpis.invoices.current) : null}
              hint={data.kpis.invoices ? changeText(data.kpis.invoices.change) : ""}
              empty="لا فواتير في هذه الفترة"
            />
            {owner && (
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
                empty="لا حجوزات في هذه الفترة"
              />
            )}
            {owner && (
              <KpiCard
                title="عملاء جدد"
                state={data.sections.customers}
                blank={!data.kpis.customers || data.kpis.customers.current === 0}
                value={data.kpis.customers ? countLabel(data.kpis.customers.current) : null}
                hint={data.kpis.customers ? changeText(data.kpis.customers.change) : ""}
                empty="لا عملاء جدد في هذه الفترة"
              />
            )}
          </section>

          {owner && (
            <section aria-label="أجندة اليوم" className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">أجندة اليوم</h2>
              {data.sections.agenda === "error" ? (
                <p className="text-sm text-rose-200">تعذّر تحميل مواعيد اليوم</p>
              ) : !data.agenda?.length ? (
                <p className="text-sm text-slate-400">لا مواعيد في يوم {data.todayYmd}</p>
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
                        <span className="min-w-0 flex-1 text-right">
                          <span className="block truncate text-sm font-bold text-white">{item.customerName}</span>
                          <span className="block truncate text-xs text-slate-400">
                            {item.service} · {item.staff}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-800 px-2 py-1 text-[11px] font-bold text-slate-200">
                          {item.cancelRequested ? "طلب إلغاء" : item.statusLabel}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {data.alerts.length > 0 && (
            <section aria-label="تنبيهات" className="space-y-2">
              <h2 className="text-sm font-black text-white">تنبيهات</h2>
              <ul className="space-y-2">
                {data.alerts.map((alert) => (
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

          <section aria-label="مبيعات سبعة أيام" className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
            <h2 className="text-sm font-black text-white">مبيعات ٧ أيام</h2>
            {data.sections.chart === "error" ? (
              <p className="text-sm text-rose-200">تعذّر تحميل الرسم</p>
            ) : data.chart.every((point) => point.total === 0) ? (
              <p className="text-sm text-slate-400">لا مبيعات في آخر سبعة أيام</p>
            ) : (
              <SalesBars points={data.chart} />
            )}
          </section>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <section aria-label="الأكثر مبيعاً" className="space-y-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">الأكثر مبيعاً</h2>
              {data.sections.items === "error" ? (
                <p className="text-sm text-rose-200">تعذّر تحميل البنود</p>
              ) : data.topItems.length === 0 ? (
                <p className="text-sm text-slate-400">لا بنود مباعة في هذه الفترة</p>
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
            <section aria-label="طرق الدفع" className="space-y-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-sm font-black text-white">طرق الدفع</h2>
              {data.sections.payments === "error" ? (
                <p className="text-sm text-rose-200">تعذّر تحميل طرق الدفع</p>
              ) : data.payments.length === 0 ? (
                <p className="text-sm text-slate-400">لا مدفوعات في هذه الفترة</p>
              ) : (
                <ul className="space-y-2">
                  {data.payments.map((slice) => (
                    <li key={slice.method} className="flex min-h-12 items-center justify-between gap-3 text-sm">
                      <span className="font-bold text-white">{slice.label}</span>
                      <span className="text-slate-400">
                        {money(slice.total)} · {slice.share.toLocaleString("ar-SA")}٪
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {owner && data.checklist && !checklistHidden && (
            <section aria-label="تهيئة المنشأة" className="space-y-3 rounded-3xl border border-emerald-500/30 bg-slate-900/80 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-black text-white">ابدأ منشأتك</h2>
                  <p className="text-xs text-slate-400">
                    {countLabel(data.checklist.done)} من {countLabel(data.checklist.total)}
                  </p>
                </div>
                <ProgressRing progress={data.checklist.progress} />
              </div>
              <ul className="space-y-2">
                {data.checklist.steps.map((step) => (
                  <li key={step.id} className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-slate-950 px-3">
                    <span className={step.done ? "text-sm font-bold text-emerald-300" : "text-sm font-bold text-white"}>
                      {step.done ? "تم" : "متبقٍ"} · {step.label}
                    </span>
                    {!step.done && step.href && (
                      <Link href={href(step.href)} className="min-h-10 rounded-xl bg-slate-800 px-3 py-2 text-xs font-black text-amber-200">
                        فتح
                      </Link>
                    )}
                    {!step.done && step.action === "share-booking" && (
                      <button
                        type="button"
                        onClick={() => void shareBookingLink()}
                        className="min-h-10 rounded-xl bg-amber-500 px-3 py-2 text-xs font-black text-slate-950"
                      >
                        نسخ الرابط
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
                إخفاء القائمة
              </button>
            </section>
          )}
        </>
      ) : (
        !error && <p className="text-sm text-slate-400">اختر المنشأة لعرض يومها.</p>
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
  return (
    <article className="min-h-28 rounded-3xl border border-slate-800 bg-slate-900/80 p-4">
      <h2 className="text-xs font-bold text-slate-400">{title}</h2>
      {state === "error" ? (
        <p className="mt-3 text-sm text-rose-200">تعذّر التحميل</p>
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
