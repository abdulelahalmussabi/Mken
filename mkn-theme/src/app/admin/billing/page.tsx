"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { resolveAdminClient } from "@/lib/mken/admin-client";

type PlanDef = {
  months: 1 | 3 | 6 | 12;
  label: string;
  priceSar: number;
};

type SavedCardView = {
  hasCard: boolean;
  brand: string | null;
  last4: string | null;
  autoRenew: boolean;
  planMonths: number;
  lastPaymentId: string | null;
  lastRenewalAt: string | null;
  lastRenewalError: string | null;
  updatedAt: string | null;
};

type InvoiceRow = {
  id: string;
  amount: number;
  months: number;
  status: string;
  payment_id: string | null;
  payment_method: string | null;
  created_at: string;
};

type BillingSnapshot = {
  tenantSlug: string;
  businessName: string;
  subscriptionStatus: string;
  subscriptionEnd: string | null;
  publishableKey: string;
  isTestMode: boolean;
  plans: PlanDef[];
  savedCard: SavedCardView;
  recentInvoices: InvoiceRow[];
};

declare global {
  interface Window {
    Moyasar?: { init: (opts: Record<string, unknown>) => void };
  }
}

function formatArabicDate(iso: string | null | undefined): string {
  if (!iso) return "غير محدد";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" });
}

function BillingPageInner() {
  const { isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();
  const router = useRouter();
  const searchParams = useSearchParams();

  const clientQuery = isSuperAdmin
    ? resolveAdminClient(searchParams.get("client") || "", clients.map((c) => c.slug))
    : "";
  const apiUrl = clientQuery
    ? `/api/admin/billing?client=${encodeURIComponent(clientQuery)}`
    : "/api/admin/billing";

  const callbackPaymentId = searchParams.get("id") || searchParams.get("payment_id") || "";
  const handledCallbackRef = useRef<string>("");
  const moyasarHostRef = useRef<HTMLDivElement | null>(null);

  const [snapshot, setSnapshot] = useState<BillingSnapshot | null>(null);
  const [selectedMonths, setSelectedMonths] = useState<1 | 3 | 6 | 12>(1);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [moyasarReady, setMoyasarReady] = useState(false);
  const [checkoutRunId, setCheckoutRunId] = useState(0);
  const [formInitError, setFormInitError] = useState("");
  const [busyAction, setBusyAction] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    void fetch(apiUrl, { cache: "no-store" })
      .then((res) =>
        res.json().then((data: { success?: boolean; message?: string; billing?: BillingSnapshot }) => ({
          ok: res.ok,
          data,
        }))
      )
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok || !data.success || !data.billing) {
          setPageError(data.message || "تعذّر تحميل بيانات الاشتراك");
          setLoading(false);
          return;
        }
        setPageError("");
        setSnapshot(data.billing);
        if (
          data.billing.savedCard.planMonths === 3 ||
          data.billing.savedCard.planMonths === 6 ||
          data.billing.savedCard.planMonths === 12
        ) {
          setSelectedMonths(data.billing.savedCard.planMonths);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setPageError("تعذّر الاتصال بخادم الفوترة");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiUrl]);

  useEffect(() => {
    if (!document.getElementById("moyasar-css")) {
      const css = document.createElement("link");
      css.id = "moyasar-css";
      css.rel = "stylesheet";
      css.href = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.css";
      document.head.appendChild(css);
    }

    const onReady = () => setMoyasarReady(true);
    const onError = () => setFormInitError("تعذّر تحميل مكتبة الدفع من cdn.moyasar.com (تحقق من مانع الإعلانات أو الاتصال)");

    if (window.Moyasar) {
      queueMicrotask(onReady);
      return;
    }

    let script = document.getElementById("moyasar-js") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = "moyasar-js";
      script.src = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.js";
      script.async = true;
      document.body.appendChild(script);
    }

    script.addEventListener("load", onReady);
    script.addEventListener("error", onError);
    const poll = window.setInterval(() => {
      if (window.Moyasar) {
        window.clearInterval(poll);
        onReady();
      }
    }, 200);
    return () => {
      window.clearInterval(poll);
      script?.removeEventListener("load", onReady);
      script?.removeEventListener("error", onError);
    };
  }, []);

  useEffect(() => {
    if (!callbackPaymentId || handledCallbackRef.current === callbackPaymentId) return;
    handledCallbackRef.current = callbackPaymentId;

    void fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "confirm_payment", paymentId: callbackPaymentId }),
    })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (d.billing) setSnapshot(d.billing as BillingSnapshot);
        if (ok && d.success) {
          showToast(
            d.cardSaved
              ? "تم تأكيد الدفعة وحفظ البطاقة للتجديد التلقائي بنجاح"
              : "تم تأكيد الدفعة وتجديد الاشتراك بنجاح",
            "success"
          );
        } else {
          showToast(d.message || d.error || "لم تكتمل عملية الدفع عبر Moyasar", "error");
        }
        const nextUrl = clientQuery
          ? `/admin/billing?client=${encodeURIComponent(clientQuery)}`
          : "/admin/billing";
        router.replace(nextUrl as Route);
      })
      .catch(() => {
        showToast("تعذّر التحقق من الدفعة بعد العودة من 3DS", "error");
      });
  }, [apiUrl, callbackPaymentId, clientQuery, router, showToast]);

  const activePlan = useMemo(() => {
    const list = snapshot?.plans || [];
    return list.find((p) => p.months === selectedMonths) || list[0] || { months: 1 as const, label: "شهري", priceSar: 99 };
  }, [snapshot, selectedMonths]);

  const activeMonths = activePlan.months;
  const activePriceSar = activePlan.priceSar;
  const activeLabel = activePlan.label;
  const tenantSlug = snapshot?.tenantSlug || "";
  const publishableKey = snapshot?.publishableKey || "";

  useEffect(() => {
    if (checkoutRunId === 0 || !publishableKey || !tenantSlug) return;
    if (!moyasarReady && !window.Moyasar) return;
    const host = moyasarHostRef.current;
    if (!host) return;
    if (!window.Moyasar) {
      queueMicrotask(() => setFormInitError("مكتبة الدفع Moyasar غير متاحة حالياً"));
      return;
    }

    const callbackUrl = clientQuery
      ? `${window.location.origin}/admin/billing?client=${encodeURIComponent(clientQuery)}`
      : `${window.location.origin}/admin/billing`;

    // Use a fresh unmanaged DOM node because Moyasar.init mutates element.id to "mysr-form-form-el".
    const mountEl = document.createElement("div");
    mountEl.className = "mysr-form w-full";
    host.replaceChildren(mountEl);

    try {
      window.Moyasar.init({
        element: mountEl,
        amount: Math.round(activePriceSar * 100),
        currency: "SAR",
        description: `اشتراك مكّن — ${tenantSlug} (${activeLabel})`,
        publishable_api_key: publishableKey,
        callback_url: callbackUrl,
        methods: ["creditcard"],
        supported_networks: ["visa", "mastercard", "mada"],
        credit_card: {
          save_card: true,
        },
        metadata: {
          type: "saas_billing",
          tenant_slug: tenantSlug,
          months: activeMonths,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذّر تهيئة نموذج الدفع Moyasar";
      queueMicrotask(() => setFormInitError(msg));
    }

    return () => {
      host.replaceChildren();
    };
  }, [
    checkoutRunId,
    moyasarReady,
    publishableKey,
    tenantSlug,
    activeMonths,
    activePriceSar,
    activeLabel,
    clientQuery,
  ]);

  const startThreeDsSaveCardCheckout = () => {
    if (!snapshot?.publishableKey) {
      showToast("مفتاح MOYASAR_PUBLISHABLE_KEY غير مهيّأ في البيئة", "error");
      return;
    }
    setFormInitError("");
    setCheckoutRunId((n) => n + 1);
    if (!window.Moyasar && !moyasarReady) {
      showToast("جاري تحميل نموذج الدفع Moyasar...", "info");
    }
  };

  const runTokenRenewal = async () => {
    setBusyAction("renew");
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renew_with_token", months: activePlan.months }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        paymentId?: string;
        billing?: BillingSnapshot;
      };
      if (data.billing) setSnapshot(data.billing);
      if (!res.ok || !data.success) {
        showToast(data.message || "فشلت دورة التجديد بالتوكن", "error");
        return;
      }
      showToast(`تمت دورة التجديد بالتوكن بنجاح (${data.paymentId || ""})`, "success");
    } catch {
      showToast("تعذّر الاتصال بخادم التجديد", "error");
    } finally {
      setBusyAction("");
    }
  };

  const toggleAutoRenew = async () => {
    if (!snapshot) return;
    setBusyAction("toggle");
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_auto_renew",
          autoRenew: !snapshot.savedCard.autoRenew,
          planMonths: activePlan.months,
        }),
      });
      const data = (await res.json()) as { success?: boolean; billing?: BillingSnapshot; message?: string };
      if (data.billing) setSnapshot(data.billing);
      if (res.ok && data.success) {
        showToast(!snapshot.savedCard.autoRenew ? "تم تفعيل التجديد التلقائي" : "تم إيقاف التجديد التلقائي", "success");
      } else {
        showToast(data.message || "تعذّر تحديث الإعداد", "error");
      }
    } finally {
      setBusyAction("");
    }
  };

  const removeSavedCard = async () => {
    setBusyAction("remove");
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_card" }),
      });
      const data = (await res.json()) as { success?: boolean; billing?: BillingSnapshot; message?: string };
      if (data.billing) setSnapshot(data.billing);
      if (res.ok && data.success) {
        showToast("تم حذف البطاقة المحفوظة", "info");
      } else {
        showToast(data.message || "تعذّر حذف البطاقة", "error");
      }
    } finally {
      setBusyAction("");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        <span>جاري تحميل بيانات الاشتراك والفوترة...</span>
      </div>
    );
  }

  if (pageError || !snapshot) {
    return (
      <div className="p-6 rounded-3xl bg-rose-950/40 border border-rose-800/60 text-rose-200 text-sm flex items-center gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span>{pageError || "تعذّر تحميل بيانات الفوترة"}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-right">
      {/* Header & Current Subscription */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <CreditCard className="w-3.5 h-3.5" />
            <span>الاشتراك والدفع المتكرر (Moyasar)</span>
            {snapshot.isTestMode && (
              <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 text-[10px]">بيئة تجريبية</span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-white">{snapshot.businessName}</h1>
          <p className="text-xs text-slate-400">
            حالة الاشتراك:{" "}
            <span className="text-emerald-400 font-bold">{snapshot.subscriptionStatus}</span>
            {" · "}
            ينتهي في: <span className="text-slate-200 font-bold">{formatArabicDate(snapshot.subscriptionEnd)}</span>
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 min-w-[260px]">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-bold">البطاقة المحفوظة (Token)</span>
            {snapshot.savedCard.hasCard ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                محفوظة
              </span>
            ) : (
              <span className="text-slate-500">غير محفوظة بعد</span>
            )}
          </div>

          {snapshot.savedCard.hasCard ? (
            <>
              <div className="text-sm font-mono font-bold text-white" dir="ltr">
                {(snapshot.savedCard.brand || "CARD").toUpperCase()} •••• {snapshot.savedCard.last4 || "****"}
              </div>
              {snapshot.savedCard.lastRenewalError && (
                <p className="text-[11px] text-rose-400">{snapshot.savedCard.lastRenewalError}</p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={toggleAutoRenew}
                  disabled={busyAction !== ""}
                  className={`flex-1 px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-all ${
                    snapshot.savedCard.autoRenew
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-900 border-slate-700 text-slate-300"
                  }`}
                >
                  {snapshot.savedCard.autoRenew ? "التجديد التلقائي: مفعّل" : "التجديد التلقائي: متوقف"}
                </button>
                <button
                  type="button"
                  onClick={removeSavedCard}
                  disabled={busyAction !== ""}
                  title="إزالة البطاقة المحفوظة"
                  className="p-1.5 rounded-xl bg-rose-950/60 border border-rose-800/60 text-rose-300 hover:bg-rose-900/60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            <p className="text-[11px] text-slate-500">
              أكمل الدفعة الأولى عبر 3DS أدناه لحفظ رمز البطاقة للتجديد التلقائي.
            </p>
          )}
        </div>
      </div>

      {/* Plan selection + First 3DS save_card checkout + Token renewal */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
          <ShieldCheck className="w-5 h-5 text-amber-400" />
          <h2 className="text-base font-extrabold text-white">اختر مدة الاشتراك</h2>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {snapshot.plans.map((plan) => {
            const active = plan.months === activePlan.months;
            return (
              <button
                key={plan.months}
                type="button"
                onClick={() => setSelectedMonths(plan.months)}
                className={`p-4 rounded-2xl border text-right transition-all ${
                  active
                    ? "bg-amber-500/15 border-amber-500 text-white shadow-lg"
                    : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700"
                }`}
              >
                <div className="text-xs font-bold text-amber-300">{plan.label}</div>
                <div className="text-2xl font-black mt-1">{plan.priceSar} ر.س</div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={startThreeDsSaveCardCheckout}
            disabled={busyAction !== ""}
            className="px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-xs shadow-lg flex items-center gap-2 disabled:opacity-50"
          >
            <CreditCard className="w-4 h-4" />
            <span>الدفع الأول بـ 3DS وحفظ البطاقة ({activePlan.priceSar} ر.س)</span>
          </button>

          {snapshot.savedCard.hasCard && (
            <button
              type="button"
              onClick={runTokenRenewal}
              disabled={busyAction !== ""}
              className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-lg flex items-center gap-2 disabled:opacity-50"
            >
              {busyAction === "renew" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              <span>تشغيل دورة تجديد بالتوكن المحفوظ ({activePlan.priceSar} ر.س)</span>
            </button>
          )}
        </div>

        {snapshot.isTestMode && (
          <div className="p-3.5 rounded-2xl bg-sky-950/40 border border-sky-800/60 text-sky-200 text-xs space-y-1">
            <p className="font-bold">بيانات الاختبار (Sandbox):</p>
            <p>
              Visa: <code className="font-mono bg-slate-950 px-1.5 py-0.5 rounded" dir="ltr">4111 1111 1111 1111</code>
              {" · "}mada: <code className="font-mono bg-slate-950 px-1.5 py-0.5 rounded" dir="ltr">4201 3201 1111 1010</code>
              {" · "}اسم من كلمتين (مثل <code className="font-mono" dir="ltr">Test User</code>)، وتاريخ مستقبلي (<code className="font-mono" dir="ltr">12/28</code>) و CVC أي 3 أرقام.
            </p>
          </div>
        )}

        {checkoutRunId > 0 && (
          <div className="p-4 rounded-2xl bg-white text-slate-900 min-h-[120px] flex flex-col items-center justify-center">
            {formInitError ? (
              <p className="text-xs font-bold text-rose-700 text-center py-4">{formInitError}</p>
            ) : !moyasarReady ? (
              <p className="text-xs font-bold text-slate-600 text-center py-6">
                جاري تحميل نموذج الدفع الآمن من Moyasar...
              </p>
            ) : null}
            <div ref={moyasarHostRef} className="w-full flex justify-center" />
          </div>
        )}
      </div>

      {/* Recent Invoices */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
        <h2 className="text-base font-extrabold text-white">سجل فواتير الاشتراك</h2>
        {snapshot.recentInvoices.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد فواتير مسجلة لهذا المستأجر بعد.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 px-3">الفاتورة</th>
                  <th className="py-2 px-3">المبلغ</th>
                  <th className="py-2 px-3">المدة</th>
                  <th className="py-2 px-3">الوسيلة</th>
                  <th className="py-2 px-3">الحالة</th>
                  <th className="py-2 px-3">التاريخ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {snapshot.recentInvoices.map((inv) => (
                  <tr key={inv.id} className="text-slate-200">
                    <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">{inv.payment_id || inv.id}</td>
                    <td className="py-2.5 px-3 font-bold">{inv.amount} ر.س</td>
                    <td className="py-2.5 px-3">{inv.months} شهر</td>
                    <td className="py-2.5 px-3 font-mono" dir="ltr">{inv.payment_method || "-"}</td>
                    <td className="py-2.5 px-3 text-emerald-400 font-bold">{inv.status}</td>
                    <td className="py-2.5 px-3 text-slate-400">{formatArabicDate(inv.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminBillingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-slate-400 text-sm">
          جاري تحميل صفحة الاشتراك...
        </div>
      }
    >
      <BillingPageInner />
    </Suspense>
  );
}
