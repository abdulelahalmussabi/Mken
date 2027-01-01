"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileText,
  Globe,
  Loader2,
  Mail,
  Printer,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { resolveAdminClient } from "@/lib/mken/admin-client";
import { useLanguage } from "@/context/LanguageContext";
import { formatCurrency, formatNumber } from "@/lib/i18n/format";
import {
  CUSTOM_DOMAIN_ADDON,
  DEFAULT_BILLING_CYCLE,
  PLANS_CATALOG,
  VAT_NOTE_AR,
  formatBranchesLabelAr,
  formatSaverPriceDisplay,
  getCheckoutQuote,
  parseBillingCycle,
  resolvePlanSlug,
  type BillingCycle,
  type GrandfatheredRenewalLock,
  type PlanDefinition,
  type PlanId,
} from "@/lib/mken/plans";

type PlanDef = {
  months: 1 | 12;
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

type IssuerProfile = {
  entityName: string;
  crNumber: string | null;
  vatNumber: string | null;
  vatRegistered: boolean;
};

type BillingSnapshot = {
  tenantSlug: string;
  businessName: string;
  subscriptionStatus: string;
  subscriptionEnd: string | null;
  currentPlanId?: PlanId;
  currentPlanName?: string;
  currentBillingCycle?: BillingCycle;
  hasCustomDomain?: boolean;
  grandfatheredRenewal?: GrandfatheredRenewalLock | null;
  publishableKey: string;
  isTestMode: boolean;
  issuer?: IssuerProfile;
  defaultBillingCycle?: BillingCycle;
  vatNote?: string;
  catalog?: readonly PlanDefinition[];
  customDomainAddon?: typeof CUSTOM_DOMAIN_ADDON;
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

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolveIssuer(snap: BillingSnapshot | null): IssuerProfile {
  return (
    snap?.issuer || {
      entityName: "منصة مكّن — مؤسسة عبدالاله علي المصعبي التجارية",
      crNumber: null,
      vatNumber: null,
      vatRegistered: false,
    }
  );
}

function buildReceiptShareText(inv: InvoiceRow, snap: BillingSnapshot): string {
  const issuer = resolveIssuer(snap);
  const opNumber = inv.payment_id || inv.id;
  const lines = [
    issuer.vatRegistered ? "فاتورة ضريبية مبسطة" : "إيصال دفع إلكتروني (غير ضريبي)",
    `الجهة المُصدرة: ${issuer.entityName}`,
    ...(issuer.crNumber ? [`السجل التجاري: ${issuer.crNumber}`] : []),
    ...(issuer.vatRegistered && issuer.vatNumber ? [`الرقم الضريبي: ${issuer.vatNumber}`] : []),
    `العميل: ${snap.businessName}`,
    `رقم الفاتورة: ${inv.id}`,
    `رقم العملية: ${opNumber}`,
    `الباقة: اشتراك مكّن (${inv.months} شهر)`,
    `وسيلة الدفع: ${(inv.payment_method || "-").toUpperCase()}`,
    `المبلغ: ${inv.amount} ر.س${issuer.vatRegistered ? "" : " (غير خاضع لضريبة القيمة المضافة)"}`,
    `الحالة: ${inv.status}`,
    `التاريخ: ${formatArabicDate(inv.created_at)}`,
  ];
  return lines.join("\n");
}

function BillingPageInner() {
  const { locale, dir, t: _t } = useLanguage();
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

  const queryPlanParam = searchParams.get("plan");
  const queryCycleParam = searchParams.get("cycle");

  const [snapshot, setSnapshot] = useState<BillingSnapshot | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<PlanId>(() =>
    queryPlanParam ? resolvePlanSlug(queryPlanParam) : "saver"
  );
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>(() =>
    queryCycleParam ? parseBillingCycle(queryCycleParam, DEFAULT_BILLING_CYCLE) : DEFAULT_BILLING_CYCLE
  );
  const [includeCustomDomain, setIncludeCustomDomain] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [moyasarReady, setMoyasarReady] = useState(false);
  const [checkoutRunId, setCheckoutRunId] = useState(0);
  const [formInitError, setFormInitError] = useState("");
  const [busyAction, setBusyAction] = useState<string>("");
  const [activeReceipt, setActiveReceipt] = useState<InvoiceRow | null>(null);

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
        if (!queryPlanParam && data.billing.currentPlanId) {
          setSelectedPlanId(resolvePlanSlug(data.billing.currentPlanId));
        }
        if (!queryCycleParam) {
          setSelectedCycle(data.billing.defaultBillingCycle || DEFAULT_BILLING_CYCLE);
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
        showToast(_t("ui.s0952"), "error");
      });
  }, [apiUrl, callbackPaymentId, clientQuery, router, showToast]);

  const catalog = snapshot?.catalog && snapshot.catalog.length > 0 ? snapshot.catalog : PLANS_CATALOG;
  const domainAddon = snapshot?.customDomainAddon || CUSTOM_DOMAIN_ADDON;
  const vatNote = snapshot?.vatNote || VAT_NOTE_AR;

  const activeGrandfatheredPriceSar =
    snapshot?.grandfatheredRenewal &&
    snapshot.grandfatheredRenewal.planId === selectedPlanId &&
    snapshot.grandfatheredRenewal.remainingRenewals > 0
      ? snapshot.grandfatheredRenewal.priceSar
      : null;

  const quote = useMemo(
    () =>
      getCheckoutQuote(selectedPlanId, selectedCycle, includeCustomDomain, {
        grandfatheredPriceSar: activeGrandfatheredPriceSar,
      }),
    [selectedPlanId, selectedCycle, includeCustomDomain, activeGrandfatheredPriceSar]
  );

  const activeMonths = quote.months;
  const activePriceSar = quote.totalSar;
  const activeLabel = `${quote.planNameAr} (${quote.billingCycle === "annual" ? "سنوي" : "شهري"})${
    quote.includeCustomDomain
      ? quote.freeCustomDomainApplied
        ? " + دومين خاص مجاناً"
        : " + دومين خاص"
      : ""
  }`;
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
          plan_id: quote.planId,
          billing_cycle: quote.billingCycle,
          months: activeMonths,
          include_custom_domain: quote.includeCustomDomain,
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
    quote.planId,
    quote.billingCycle,
    quote.includeCustomDomain,
    activeMonths,
    activePriceSar,
    activeLabel,
    clientQuery,
  ]);

  const startThreeDsSaveCardCheckout = () => {
    if (!snapshot?.publishableKey) {
      showToast(_t("ui.s1906"), "error");
      return;
    }
    setFormInitError("");
    setCheckoutRunId((n) => n + 1);
    if (!window.Moyasar && !moyasarReady) {
      showToast(_t("ui.s1179"), "info");
    }
  };

  const runTokenRenewal = async () => {
    setBusyAction("renew");
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "renew_with_token",
          planId: quote.planId,
          billingCycle: quote.billingCycle,
          months: quote.months,
          includeCustomDomain: quote.includeCustomDomain,
        }),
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
      showToast(_t("ui.s0951"), "error");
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
          planMonths: quote.months,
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
        showToast(_t("ui.s1053"), "info");
      } else {
        showToast(data.message || "تعذّر حذف البطاقة", "error");
      }
    } finally {
      setBusyAction("");
    }
  };

  const printReceipt = (inv: InvoiceRow) => {
    if (!snapshot) return;
    const issuer = resolveIssuer(snapshot);
    const opNumber = inv.payment_id || inv.id;
    const oldFrame = document.getElementById("mken-receipt-print-frame");
    if (oldFrame) oldFrame.remove();

    const frame = document.createElement("iframe");
    frame.id = "mken-receipt-print-frame";
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);

    const doc = frame.contentDocument || frame.contentWindow?.document;
    if (!doc || !frame.contentWindow) {
      showToast(_t("ui.s0956"), "error");
      return;
    }

    const titleText = issuer.vatRegistered ? "فاتورة ضريبية مبسطة" : "إيصال سداد إلكتروني (غير ضريبي)";
    const noteText = issuer.vatRegistered && issuer.vatNumber
      ? `الرقم الضريبي: ${escapeHtml(issuer.vatNumber)}`
      : "المنشأة غير مسجلة في ضريبة القيمة المضافة — هذا المستند إيصال دفع إلكتروني لا يتضمن ضريبة قيمة مضافة.";

    doc.open();
    doc.write(`<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(titleText)} — ${escapeHtml(opNumber)}</title>
<style>
  body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; margin: 32px; direction: ${dir}; }
  .sheet { max-width: 680px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px; }
  .head { border-bottom: 2px solid #e2e8f0; padding-bottom: 14px; margin-bottom: 18px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #ecfdf5; color: #065f46; font-size: 12px; font-weight: bold; }
  h1 { margin: 8px 0 4px; font-size: 20px; }
  .sub { color: #475569; font-size: 13px; margin: 2px 0; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; }
  td { padding: 9px 6px; border-bottom: 1px solid #e2e8f0; }
  td:first-child { color: #475569; width: 38%; }
  .total { font-size: 16px; font-weight: bold; background: #f8fafc; }
  .note { margin-top: 16px; padding: 10px 12px; border-radius: 8px; background: #f8fafc; border: 1px solid #e2e8f0; color: #334155; font-size: 12px; }
  .ltr { direction: ltr; display: inline-block; font-family: monospace; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <span class="badge">${escapeHtml(titleText)}</span>
      <h1>${escapeHtml(issuer.entityName)}</h1>
      ${issuer.crNumber ? `<p class="sub">${locale === "en" ? "CR Number" : "السجل التجاري"}: <span class="ltr">${escapeHtml(issuer.crNumber)}</span></p>` : ""}
      <p class="sub">${locale === "en" ? "Customer" : "العميل"}: ${escapeHtml(snapshot.businessName)} (<span class="ltr">${escapeHtml(snapshot.tenantSlug)}</span>)</p>
    </div>
    <table>
      <tr><td>${locale === "en" ? "Invoice #" : "رقم الفاتورة"}</td><td><span class="ltr">${escapeHtml(inv.id)}</span></td></tr>
      <tr><td>${locale === "en" ? "Transaction #" : "رقم العملية"}</td><td><span class="ltr">${escapeHtml(opNumber)}</span></td></tr>
      <tr><td>${locale === "en" ? "Plan & Duration" : "الباقة والمدة"}</td><td>${locale === "en" ? `Mken Platform (${escapeHtml(String(inv.months))} mo)` : `اشتراك منصة مكّن (${escapeHtml(String(inv.months))} شهر)`}</td></tr>
      <tr><td>${locale === "en" ? "Payment Method" : "وسيلة الدفع"}</td><td><span class="ltr">${escapeHtml((inv.payment_method || "-").toUpperCase())}</span></td></tr>
      <tr><td>${_t("field.status")}</td><td>${escapeHtml(inv.status)}</td></tr>
      <tr><td>${_t("field.date")}</td><td>${escapeHtml(formatArabicDate(inv.created_at))}</td></tr>
      <tr class="total"><td>${locale === "en" ? "Total Paid" : "المبلغ الإجمالي المدفوع"}</td><td>${locale === "en" ? `SAR ${escapeHtml(String(inv.amount))}` : `${escapeHtml(String(inv.amount))} ر.س`}</td></tr>
    </table>
    <div class="note">${noteText}</div>
  </div>
</body>
</html>`);
    doc.close();
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };

  const copyReceiptText = async (inv: InvoiceRow) => {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(buildReceiptShareText(inv, snapshot));
      showToast(_t("ui.s1086"), "success");
    } catch {
      showToast(_t("ui.s0955"), "error");
    }
  };

  const shareReceipt = async (inv: InvoiceRow) => {
    if (!snapshot) return;
    const text = buildReceiptShareText(inv, snapshot);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `فاتورة اشتراك مكّن — ${inv.payment_id || inv.id}`,
          text,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    await copyReceiptText(inv);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        <span>{_t("ui.s1172")}</span>
      </div>
    );
  }

  if (pageError || !snapshot) {
    return (
      <div className="p-6 rounded-3xl bg-rose-950/40 border border-rose-800/60 text-rose-200 text-sm flex items-center gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span>{pageError || _t("ui.s0962")}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-start">
      {/* Header & Current Subscription */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <CreditCard className="w-3.5 h-3.5" />
            <span>{_t("ui.s0490")}</span>
            {snapshot.isTestMode && (
              <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 text-[10px]">{_t("ui.s0857")}</span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-white">{snapshot.businessName}</h1>
          <p className="text-xs text-slate-400">
            {_t("admin.billing.currentPlan")}{" "}
            <span className="text-amber-300 font-bold">
              {snapshot.currentPlanName || (locale === "en" ? "Web Page" : "صفحة ويب")}
              {snapshot.currentBillingCycle
                ? ` (${snapshot.currentBillingCycle === "annual" ? _t("admin.billing.annualShort") : _t("admin.billing.monthlyShort")})`
                : ""}
            </span>
            {" · "}
            {_t("admin.billing.subscriptionStatus")}{" "}
            <span className="text-emerald-400 font-bold">{snapshot.subscriptionStatus}</span>
            {" · "}
            {_t("ui.s2095")} <span className="text-slate-200 font-bold">{formatArabicDate(snapshot.subscriptionEnd)}</span>
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 min-w-[260px]">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-bold">{_t("ui.s0513")}</span>
            {snapshot.savedCard.hasCard ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {_t("ui.s1845")}
              </span>
            ) : (
              <span className="text-slate-500">{_t("ui.s1609")}</span>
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
                  {snapshot.savedCard.autoRenew ? _t("ui.s0522") : _t("ui.s0521")}
                </button>
                <button
                  type="button"
                  onClick={removeSavedCard}
                  disabled={busyAction !== ""}
                  title={_t("ui.s0228")}
                  className="p-1.5 rounded-xl bg-rose-950/60 border border-rose-800/60 text-rose-300 hover:bg-rose-900/60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            <p className="text-[11px] text-slate-500">
              {_t("ui.s0145")}
            </p>
          )}
        </div>
      </div>

      {/* Plan selection + Monthly/Annual toggle + Custom Domain add-on + Checkout */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-extrabold text-white">{_t("admin.billing.choosePlanAndCycle")}</h2>
          </div>

          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-950 border border-slate-800"
            role="group"
            aria-label={_t("public.pricing.cycleLabel")}
          >
            <button
              type="button"
              onClick={() => setSelectedCycle("annual")}
              aria-pressed={selectedCycle === "annual"}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 ${
                selectedCycle === "annual"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>{_t("admin.billing.annualShort")}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  selectedCycle === "annual" ? "bg-slate-950/20 text-slate-950" : "bg-emerald-500/20 text-emerald-300"
                }`}
              >
                {_t("public.pricing.saveUpTo", { percent: formatNumber(25, locale) })}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedCycle("monthly")}
              aria-pressed={selectedCycle === "monthly"}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                selectedCycle === "monthly"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              {_t("admin.billing.monthlyShort")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {catalog.map((plan) => {
            const active = plan.id === selectedPlanId;
            const isAnnual = plan.annualOnly || selectedCycle === "annual";
            const displayPrice =
              plan.annualOnly || isAnnual
                ? plan.annualPriceSar
                : plan.monthlyPriceSar ?? plan.annualPriceSar;
            const branchesLabel =
              locale === "en"
                ? plan.capabilities.maxBranches === null
                  ? _t("public.pricing.branchesUnlimited")
                  : plan.capabilities.maxBranches === 1
                    ? _t("public.pricing.branchesOne")
                    : _t("public.pricing.branchesUpTo", { count: formatNumber(plan.capabilities.maxBranches, locale) })
                : formatBranchesLabelAr(plan.capabilities.maxBranches);
            return (
              <button
                key={plan.id}
                type="button"
                onClick={() => {
                  setSelectedPlanId(plan.id);
                  if (plan.annualOnly) setSelectedCycle("annual");
                }}
                className={`p-4 rounded-2xl border text-start transition-all flex flex-col justify-between gap-2 ${
                  active
                    ? "bg-amber-500/15 border-amber-500 text-white shadow-lg"
                    : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-amber-300">
                      {locale === "en" ? plan.englishLabel : plan.nameAr}{" "}
                      {locale === "ar" && (
                        <span className="text-[11px] font-mono text-slate-400" dir="ltr">
                          ({plan.englishLabel})
                        </span>
                      )}
                    </span>
                    {plan.badgeAr && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                        {plan.capabilities.pageOnly
                          ? _t("public.pricing.saverBadge")
                          : plan.id === "ultra"
                            ? _t("public.pricing.ultraBadge")
                            : plan.id === "ultimate"
                              ? _t("public.pricing.ultimateBadge")
                              : plan.badgeAr}
                      </span>
                    )}
                  </div>
                  {plan.annualOnly ? (() => {
                    const lockedForPlan =
                      snapshot.grandfatheredRenewal &&
                      snapshot.grandfatheredRenewal.planId === plan.id &&
                      snapshot.grandfatheredRenewal.remainingRenewals > 0
                        ? snapshot.grandfatheredRenewal
                        : null;
                    return (
                      <>
                        <div className="text-base font-black tabular-nums text-emerald-300 leading-snug">
                          {lockedForPlan
                            ? formatSaverPriceDisplay(lockedForPlan.priceSar, locale)
                            : _t("public.pricing.saverPrice")}
                        </div>
                        <div className="text-[11px] text-slate-400 font-semibold">
                          {lockedForPlan
                            ? _t("admin.billing.grandfatheredRenewalNote", {
                                standardPrice: formatCurrency(plan.annualPriceSar, locale),
                              })
                            : _t("public.pricing.annualOnlyNote")}
                        </div>
                      </>
                    );
                  })() : (
                    <>
                      <div className="text-2xl font-black tabular-nums">
                        {formatCurrency(displayPrice, locale)}{" "}
                        <span className="text-xs font-bold text-slate-400">
                          / {isAnnual ? _t("public.pricing.perYear") : _t("public.pricing.perMonth")}
                        </span>
                      </div>
                      {isAnnual ? (
                        <div className="text-[11px] text-emerald-300 font-bold">
                          {_t("public.pricing.saveYearly", {
                            amount: formatCurrency(plan.annualSavingsSar, locale),
                            percent: formatNumber(plan.annualSavingsPercent, locale),
                          })}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400">
                          {_t("admin.billing.annualPriceLabel", {
                            price: formatCurrency(plan.annualPriceSar, locale),
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800/80 flex items-center justify-between">
                  <span>{branchesLabel}</span>
                  {active && <Check className="w-4 h-4 text-amber-400" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom Domain Add-on */}
        <label className="flex items-start justify-between gap-4 p-4 rounded-2xl bg-slate-950/80 border border-slate-800 cursor-pointer">
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={quote.freeCustomDomainApplied ? true : includeCustomDomain}
              disabled={quote.freeCustomDomainApplied}
              onChange={(e) => setIncludeCustomDomain(e.target.checked)}
              className="mt-1 accent-amber-500 w-4 h-4"
            />
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Globe className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-extrabold text-white">
                  {locale === "en" ? _t("public.pricing.domainAddonName") : domainAddon.nameAr}
                </span>
                {quote.freeCustomDomainApplied && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    {_t("admin.billing.freeDomainUltimate")}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {locale === "en" ? _t("public.pricing.domainAddonDesc") : domainAddon.descriptionAr}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-end">
            <span className="text-sm font-black text-amber-300 tabular-nums">
              {quote.freeCustomDomainApplied
                ? formatCurrency(0, locale)
                : _t("admin.billing.plusPerYear", {
                    price: formatCurrency(domainAddon.annualPriceSar, locale),
                    unit: _t("public.pricing.perYear"),
                  })}
            </span>
          </div>
        </label>

        <p className="text-[11px] text-slate-400">{locale === "en" ? _t("public.pricing.vatNote") : vatNote}</p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={startThreeDsSaveCardCheckout}
            disabled={busyAction !== ""}
            className="px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-xs shadow-lg flex items-center gap-2 disabled:opacity-50"
          >
            <CreditCard className="w-4 h-4" />
            <span>
              {_t("admin.billing.first3dsPay", { total: formatCurrency(quote.totalSar, locale) })}
            </span>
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
              <span>
                {_t("admin.billing.tokenRenewBtn", { total: formatCurrency(quote.totalSar, locale) })}
              </span>
            </button>
          )}
        </div>

        {snapshot.isTestMode && (
          <div className="p-3.5 rounded-2xl bg-sky-950/40 border border-sky-800/60 text-sky-200 text-xs space-y-1">
            <p className="font-bold">{_t("ui.s0859")}</p>
            <p>
              Visa: <code className="font-mono bg-slate-950 px-1.5 py-0.5 rounded" dir="ltr">4111 1111 1111 1111</code>
              {" · "}mada: <code className="font-mono bg-slate-950 px-1.5 py-0.5 rounded" dir="ltr">4201 3201 1111 1010</code>
              {" · "}{_t("ui.s0420")} <code className="font-mono" dir="ltr">Test User</code>{_t("ui.s0008")}<code className="font-mono" dir="ltr">12/28</code>{_t("ui.s0006")}
            </p>
          </div>
        )}

        {checkoutRunId > 0 && (
          <div className="p-4 rounded-2xl bg-white text-slate-900 min-h-[120px] flex flex-col items-center justify-center">
            {formInitError ? (
              <p className="text-xs font-bold text-rose-700 text-center py-4">{formInitError}</p>
            ) : !moyasarReady ? (
              <p className="text-xs font-bold text-slate-600 text-center py-6">
                {_t("ui.s1180")}
              </p>
            ) : null}
            <div ref={moyasarHostRef} className="w-full flex justify-center" />
          </div>
        )}
      </div>

      {/* Recent Invoices */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
        <h2 className="text-base font-extrabold text-white">{_t("ui.s1458")}</h2>
        {snapshot.recentInvoices.length === 0 ? (
          <p className="text-xs text-slate-500">{_t("ui.s1729")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 px-3">{_t("ui.s1411")}</th>
                  <th className="py-2 px-3">{_t("ui.s0716")}</th>
                  <th className="py-2 px-3">{_t("ui.s0736")}</th>
                  <th className="py-2 px-3">{_t("ui.s0804")}</th>
                  <th className="py-2 px-3">{_t("ui.s0564")}</th>
                  <th className="py-2 px-3">{_t("ui.s0519")}</th>
                  <th className="py-2 px-3">{_t("ui.s0474")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {snapshot.recentInvoices.map((inv) => (
                  <tr key={inv.id} className="text-slate-200">
                    <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">{inv.payment_id || inv.id}</td>
                    <td className="py-2.5 px-3 font-bold">{inv.amount} {_t("ui.s1359")}</td>
                    <td className="py-2.5 px-3">{inv.months} {_t("ui.s1496")}</td>
                    <td className="py-2.5 px-3 font-mono" dir="ltr">{inv.payment_method || "-"}</td>
                    <td className="py-2.5 px-3 text-emerald-400 font-bold">{inv.status}</td>
                    <td className="py-2.5 px-3 text-slate-400">{formatArabicDate(inv.created_at)}</td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setActiveReceipt(inv)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-bold transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-400" />
                        <span>{_t("ui.s1581")}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Electronic Receipt / Invoice Modal */}
      {activeReceipt && (() => {
        const issuer = resolveIssuer(snapshot);
        const opNumber = activeReceipt.payment_id || activeReceipt.id;
        const shareText = buildReceiptShareText(activeReceipt, snapshot);
        const encodedText = encodeURIComponent(shareText);
        const shareUrl = typeof window !== "undefined" ? encodeURIComponent(window.location.origin) : "";
        const emailSubject = encodeURIComponent(`إيصال اشتراك مكّن — رقم العملية ${opNumber}`);
        return (
          <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-700 shadow-2xl p-6 space-y-5 text-start max-h-[90vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
                    {issuer.vatRegistered ? _t("ui.s1615") : _t("ui.s0302")}
                  </span>
                  <h3 className="text-base font-extrabold text-white">{issuer.entityName}</h3>
                  {issuer.crNumber && (
                    <p className="text-[11px] text-slate-400">
                      {_t("ui.s0631")} <span className="font-mono" dir="ltr">{issuer.crNumber}</span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveReceipt(null)}
                  aria-label={_t("ui.s0282")}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
                  <span className="text-slate-400">{_t("ui.s0671")}</span>
                  <span className="text-slate-100 font-bold">{snapshot.businessName}</span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70 gap-3">
                  <span className="text-slate-400 shrink-0">{_t("ui.s1412")}</span>
                  <span className="text-slate-200 font-mono text-[11px] truncate" dir="ltr">{activeReceipt.id}</span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70 gap-3">
                  <span className="text-slate-400 shrink-0">{_t("ui.s1411")}</span>
                  <span className="text-amber-300 font-mono text-[11px] font-bold truncate" dir="ltr">{opNumber}</span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
                  <span className="text-slate-400">{_t("ui.s0503")}</span>
                  <span className="text-slate-200 font-bold">{_t("ui.s0423")}{activeReceipt.months} {_t("ui.s1497")}</span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
                  <span className="text-slate-400">{_t("ui.s2063")}</span>
                  <span className="text-slate-200 font-mono" dir="ltr">{(activeReceipt.payment_method || "-").toUpperCase()}</span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-800/70">
                  <span className="text-slate-400">{_t("ui.s0519")}</span>
                  <span className="text-slate-200">{formatArabicDate(activeReceipt.created_at)}</span>
                </div>
                <div className="flex items-center justify-between py-2 rounded-2xl bg-slate-950/80 border border-slate-800 px-3">
                  <span className="text-slate-300 font-bold">{_t("ui.s0718")}</span>
                  <span className="text-lg font-black text-emerald-400">{activeReceipt.amount} {_t("ui.s1359")}</span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400">
                {issuer.vatRegistered && issuer.vatNumber
                  ? `الرقم الضريبي: ${issuer.vatNumber}`
                  : _t("ui.s0303")}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => printReceipt(activeReceipt)}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{_t("ui.s1535")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void shareReceipt(activeReceipt)}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs inline-flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{_t("ui.s1867")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void copyReceiptText(activeReceipt)}
                  className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{_t("ui.s1979")}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3 text-[11px]">
                <span className="text-slate-400 font-bold me-1">{_t("ui.s1870")}</span>
                <a
                  href={`https://wa.me/?text=${encodedText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-emerald-950/70 border border-emerald-700/50 text-emerald-300 font-bold hover:bg-emerald-900/60"
                >
                  {_t("ui.s2050")}
                </a>
                <a
                  href={`https://t.me/share/url?url=${shareUrl}&text=${encodedText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-sky-950/70 border border-sky-700/50 text-sky-300 font-bold hover:bg-sky-900/60"
                >
                  {_t("ui.s1132")}
                </a>
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodedText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-bold hover:bg-slate-700"
                >
                  {_t("ui.s0286")}
                </a>
                <a
                  href={`mailto:?subject=${emailSubject}&body=${encodedText}`}
                  className="px-3 py-1.5 rounded-xl bg-amber-950/60 border border-amber-700/50 text-amber-300 font-bold hover:bg-amber-900/60 inline-flex items-center gap-1"
                >
                  <Mail className="w-3 h-3" />
                  <span>{_t("ui.s0475")}</span>
                </a>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default function AdminBillingPage() {
  const { t: _t } = useLanguage();
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-slate-400 text-sm">
          {_t("ui.s1175")}
        </div>
      }
    >
      <BillingPageInner />
    </Suspense>
  );
}
