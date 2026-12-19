"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import {
  CLAIM_STATUS_LABELS_AR,
  CLAIM_STATUSES,
  COD_RECONCILIATION_LABELS_AR,
  COD_RECONCILIATION_STATUSES,
  DELIVERY_STATUS_LABELS_AR,
  type ClaimStatus,
  type CodReconciliationStatus,
  type DeliveryLedgerRecord,
  type DeliveryMetricsSummary,
  type DeliveryTaskRecord,
  type PublicRonaqDeliverySettings,
} from "@/lib/mken/ronaq-delivery-types";
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";

type TabId = "orders" | "settings" | "ledger" | "claims";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ar-SA", { dateStyle: "short", timeStyle: "short" });
}

export default function AdminDeliveryPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenantOverride, setSelectedTenantOverride] = useState("");
  const [tab, setTab] = useState<TabId>("orders");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tableMissing, setTableMissing] = useState(false);

  const [settings, setSettings] = useState<PublicRonaqDeliverySettings | null>(null);
  const [tasks, setTasks] = useState<DeliveryTaskRecord[]>([]);
  const [ledger, setLedger] = useState<DeliveryLedgerRecord[]>([]);
  const [metrics, setMetrics] = useState<DeliveryMetricsSummary | null>(null);
  const [alertsCount, setAlertsCount] = useState(0);

  // Editable settings form state
  const [enabled, setEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [merchantExternalId, setMerchantExternalId] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [webhookSecretInput, setWebhookSecretInput] = useState("");
  const [coverageText, setCoverageText] = useState("");
  const [workStart, setWorkStart] = useState("09:00");
  const [workEnd, setWorkEnd] = useState("23:00");
  const [feePayer, setFeePayer] = useState<"customer" | "merchant">("customer");
  const [deliveryFeeSar, setDeliveryFeeSar] = useState("0");
  const [estimatedMinutes, setEstimatedMinutes] = useState("45");
  const [minOrderSar, setMinOrderSar] = useState("0");
  const [maxParcelValueSar, setMaxParcelValueSar] = useState("0");
  const [maxParcelWeightKg, setMaxParcelWeightKg] = useState("15");
  const [codEnabled, setCodEnabled] = useState(false);
  const [insuranceEnabled, setInsuranceEnabled] = useState(false);
  const [insuranceFeeSar, setInsuranceFeeSar] = useState("0");
  const [liabilityCapSar, setLiabilityCapSar] = useState("0");
  const [makkanCommissionRateBps, setMakkanCommissionRateBps] = useState("0");
  const [ronaqShareMode, setRonaqShareMode] = useState<"fixed" | "percentage">("fixed");
  const [ronaqShareValue, setRonaqShareValue] = useState("0");

  const defaultSuperTenant = (() => {
    if (!isSuperAdmin || !clients.length) return "";
    const requested =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("client")?.trim().toLowerCase() || ""
        : "";
    const matched = requested ? clients.find((c) => c.slug.toLowerCase() === requested) : null;
    return matched ? matched.slug : clients[0].slug;
  })();
  const selectedTenant = selectedTenantOverride || defaultSuperTenant;
  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  const hydrateForm = (s: PublicRonaqDeliverySettings) => {
    setEnabled(s.enabled);
    setApiBaseUrl(s.apiBaseUrl);
    setMerchantExternalId(s.merchantExternalId);
    setCoverageText(s.coverageAreas.join("، "));
    setWorkStart(s.workingHours.start);
    setWorkEnd(s.workingHours.end);
    setFeePayer(s.feePayer);
    setDeliveryFeeSar(String(s.deliveryFeeSar));
    setEstimatedMinutes(String(s.estimatedMinutes));
    setMinOrderSar(String(s.minOrderSar));
    setMaxParcelValueSar(String(s.maxParcelValueSar));
    setMaxParcelWeightKg(String(s.maxParcelWeightKg));
    setCodEnabled(s.codEnabled);
    setInsuranceEnabled(s.insuranceEnabled);
    setInsuranceFeeSar(String(s.insuranceFeeSar));
    setLiabilityCapSar(String(s.liabilityCapSar));
    setMakkanCommissionRateBps(String(s.makkanCommissionRateBps));
    setRonaqShareMode(s.ronaqShareMode);
    setRonaqShareValue(String(s.ronaqShareValue));
  };

  const loadAll = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const [settingsRes, tasksRes] = await Promise.all([
        fetch(`/api/admin/delivery/settings${query}`, { cache: "no-store" }),
        fetch(`/api/admin/delivery/tasks${query}`, { cache: "no-store" }),
      ]);
      const settingsJson = await settingsRes.json();
      const tasksJson = await tasksRes.json();

      if (settingsRes.ok && settingsJson.success && settingsJson.settings) {
        setSettings(settingsJson.settings);
        hydrateForm(settingsJson.settings);
      }
      if (tasksRes.ok && tasksJson.success) {
        setTasks(tasksJson.tasks || []);
        setLedger(tasksJson.ledger || []);
        setMetrics(tasksJson.metrics || null);
        setAlertsCount(tasksJson.alertsCount || 0);
        setTableMissing(tasksJson.tableMissing === true);
      }
    } catch {
      showToast("تعذّر تحميل بيانات التوصيل", "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, query, showToast]);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const coverageAreas = coverageText
        .split(/[،,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch(`/api/admin/delivery/settings${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          enabled,
          apiBaseUrl,
          merchantExternalId,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
          ...(webhookSecretInput.trim() ? { webhookSecret: webhookSecretInput.trim() } : {}),
          coverageAreas,
          workingHours: { start: workStart, end: workEnd },
          feePayer,
          deliveryFeeSar: Number(deliveryFeeSar) || 0,
          estimatedMinutes: Number(estimatedMinutes) || 45,
          minOrderSar: Number(minOrderSar) || 0,
          maxParcelValueSar: Number(maxParcelValueSar) || 0,
          maxParcelWeightKg: Number(maxParcelWeightKg) || 15,
          codEnabled,
          insuranceEnabled,
          insuranceFeeSar: Number(insuranceFeeSar) || 0,
          liabilityCapSar: Number(liabilityCapSar) || 0,
          makkanCommissionRateBps: Number(makkanCommissionRateBps) || 0,
          ronaqShareMode,
          ronaqShareValue: Number(ronaqShareValue) || 0,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حفظ الإعدادات", "error");
        return;
      }
      setSettings(data.settings);
      hydrateForm(data.settings);
      setApiKeyInput("");
      setWebhookSecretInput("");
      showToast(data.message || "تم حفظ إعدادات التوصيل", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleClearSecrets = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/delivery/settings${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear_secrets" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر مسح المفاتيح", "error");
        return;
      }
      setSettings(data.settings);
      hydrateForm(data.settings);
      showToast(data.message || "تم مسح المفاتيح", "success");
    } finally {
      setSaving(false);
    }
  };

  const runTaskAction = async (taskId: string, body: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/admin/delivery/tasks/${encodeURIComponent(taskId)}${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تنفيذ الإجراء", "error");
        return;
      }
      showToast(data.message || "تم التحديث بنجاح", "success");
      await loadAll();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    }
  };

  return (
    <div className="space-y-6 text-right" dir="rtl">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
            <Bike className="w-4 h-4" />
            <span>تكامل التوصيل — رونق الخيال</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-extrabold text-white">إدارة التوصيل (رونق الخيال)</h1>
            <p className="text-xs text-slate-400 mt-1">
              مكّن يبقى نظام الطلبات، ورونق الخيال هو مشغّل التوصيل. التفعيل اختياري لكل منشأة (معطّل افتراضياً).
            </p>
          </div>
          {isSuperAdmin && (
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenantOverride(e.target.value)}
              className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100"
            >
              {clients.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap pt-2 border-t border-slate-800">
          {(
            [
              { id: "orders", label: `الطلبات والمقاييس (${tasks.length})` },
              { id: "settings", label: "الإعدادات والربط" },
              { id: "ledger", label: `المالية و COD (${ledger.length})` },
              { id: "claims", label: "التأمين والمطالبات" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                tab === item.id
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-950 text-slate-400 hover:text-white border border-slate-800"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>جداول التوصيل لم تُطبّق بعد على قاعدة البيانات الإنتاجية (الوضع الآمن مفعّل). يمكنك مراجعة الإعدادات، وسيعمل التتبع فور تطبيق الترحيل.</span>
        </div>
      )}

      {alertsCount > 0 && (
        <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>يوجد {alertsCount} مهمة توصيل تعذّر إرسالها لرونق وتنتظر إعادة المحاولة.</span>
          </div>
          <button
            type="button"
            onClick={() => setTab("orders")}
            className="px-3 py-1.5 rounded-lg bg-rose-500 text-slate-950 font-extrabold text-[11px]"
          >
            عرض المهام
          </button>
        </div>
      )}

      {/* TAB 1: ORDERS & METRICS */}
      {tab === "orders" && (
        <div className="space-y-6">
          {metrics && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { label: "مكتملة", value: metrics.completedCount },
                  { label: "متأخرة", value: metrics.lateCount },
                  { label: "مرتجعة", value: metrics.returnedCount },
                  {
                    label: "متوسط الاستلام (دقيقة)",
                    value: metrics.avgPickupMinutes ?? "—",
                  },
                  {
                    label: "متوسط التوصيل (دقيقة)",
                    value: metrics.avgDeliveryMinutes ?? "—",
                  },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800"
                  >
                    <p className="text-xl font-black text-white">{m.value}</p>
                    <p className="text-[11px] text-slate-400 mt-1">{m.label}</p>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                المصدر: <span className="font-mono">{metrics.source}</span> · الفترة:{" "}
                {fmtDate(metrics.periodStart)} — {fmtDate(metrics.periodEnd)} · آخر مزامنة:{" "}
                {fmtDate(metrics.lastSyncAt)}
              </p>
            </div>
          )}

          {tasks.length === 0 ? (
            <div className="p-10 rounded-3xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
              لا توجد مهام توصيل عبر رونق الخيال خلال الفترة المحددة.
            </div>
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-amber-300">#{task.orderId}</span>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
                        {DELIVERY_STATUS_LABELS_AR[task.status]}
                      </span>
                      {task.dispatchState !== "dispatched" && (
                        <span className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
                          {task.dispatchState}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400">{fmtDate(task.createdAt)}</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-300">
                    <div>المندوب: {task.riderDisplayName || task.riderId || "—"}</div>
                    <div>COD: {task.codAmountSar} ر.س</div>
                    <div>القيمة المصرّحة: {task.declaredValueSar} ر.س</div>
                    <div>إثبات التسليم: {task.podReference ? `${task.podType || "POD"} (${task.podReference})` : "—"}</div>
                  </div>

                  {task.lastError && (
                    <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-800/40 rounded-xl p-2.5">
                      خطأ الإرسال: {task.lastError} (محاولات: {task.retryCount})
                    </p>
                  )}

                  <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-800">
                    {task.dispatchState !== "dispatched" && task.status !== "cancelled" && (
                      <button
                        type="button"
                        onClick={() => void runTaskAction(task.id, { action: "retry_dispatch" })}
                        className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
                      >
                        إعادة الإرسال لرونق
                      </button>
                    )}
                    {task.merchantAlertRequired && !task.merchantAlertAckAt && (
                      <button
                        type="button"
                        onClick={() => void runTaskAction(task.id, { action: "ack_alert" })}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-200 font-bold text-xs"
                      >
                        تأكيد قراءة التنبيه
                      </button>
                    )}
                    {task.status !== "delivered" && task.status !== "cancelled" && task.status !== "returned" && (
                      <button
                        type="button"
                        onClick={() =>
                          void runTaskAction(task.id, {
                            action: "cancel",
                            reason: "merchant_cancelled",
                          })
                        }
                        className="px-3 py-1.5 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-300 font-bold text-xs"
                      >
                        إلغاء التوصيل
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SETTINGS & CREDENTIALS */}
      {tab === "settings" && (
        <form
          onSubmit={handleSaveSettings}
          className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-6"
        >
          <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
            <div>
              <p className="text-sm font-extrabold text-white">تفعيل التوصيل عبر رونق الخيال</p>
              <p className="text-xs text-slate-400">
                الافتراضي معطّل. عند التفعيل يظهر خيار التوصيل للعميل قبل تأكيد الطلب.
              </p>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-5 h-5 accent-emerald-500"
            />
          </div>

          {settings && (
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-300 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-emerald-400" />
                  رابط Webhook الخاص بمنشأتك (يُزوّد لرونق الخيال):
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(settings.webhookUrl);
                    showToast("تم نسخ رابط Webhook", "success");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-emerald-300 font-bold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  نسخ
                </button>
              </div>
              <p className="font-mono text-[11px] text-emerald-300 break-all" dir="ltr">
                {settings.webhookUrl}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-bold text-slate-300">رابط Ronaq API Base URL</span>
              <input
                type="url"
                dir="ltr"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="https://api.ronaq.store/v1"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">معرّف التاجر لدى رونق</span>
              <input
                type="text"
                dir="ltr"
                value={merchantExternalId}
                onChange={(e) => setMerchantExternalId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">
                مفتاح API (مشفر){" "}
                {settings?.hasApiKey && <span className="text-emerald-400">· محفوظ</span>}
              </span>
              <input
                type="password"
                dir="ltr"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={settings?.hasApiKey ? "•••••••• (اتركه فارغاً للإبقاء)" : "أدخل مفتاح API"}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">
                سر توقيع Webhook (مشفر){" "}
                {settings?.hasWebhookSecret && <span className="text-emerald-400">· محفوظ</span>}
              </span>
              <input
                type="password"
                dir="ltr"
                value={webhookSecretInput}
                onChange={(e) => setWebhookSecretInput(e.target.value)}
                placeholder={
                  settings?.hasWebhookSecret ? "•••••••• (اتركه فارغاً للإبقاء)" : "أدخل سر Webhook"
                }
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1 sm:col-span-2">
              <span className="font-bold text-slate-300">نطاق التغطية (الأحياء/المدن مفصولة بفاصلة)</span>
              <input
                type="text"
                value={coverageText}
                onChange={(e) => setCoverageText(e.target.value)}
                placeholder="العزيزية، شوران، الدفاع، الهجرة"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">بداية ساعات التوصيل</span>
              <input
                type="time"
                value={workStart}
                onChange={(e) => setWorkStart(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">نهاية ساعات التوصيل</span>
              <input
                type="time"
                value={workEnd}
                onChange={(e) => setWorkEnd(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">من يتحمّل رسوم التوصيل؟</span>
              <select
                value={feePayer}
                onChange={(e) => setFeePayer(e.target.value === "merchant" ? "merchant" : "customer")}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              >
                <option value="customer">العميل</option>
                <option value="merchant">التاجر (توصيل مجاني للعميل)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">رسوم التوصيل (ر.س)</span>
              <input
                type="number"
                min="0"
                step="0.5"
                value={deliveryFeeSar}
                onChange={(e) => setDeliveryFeeSar(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">الوقت المتوقع للتوصيل (دقيقة)</span>
              <input
                type="number"
                min="5"
                value={estimatedMinutes}
                onChange={(e) => setEstimatedMinutes(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">الحد الأدنى للطلب (ر.س)</span>
              <input
                type="number"
                min="0"
                step="1"
                value={minOrderSar}
                onChange={(e) => setMinOrderSar(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">الحد الأقصى لقيمة الطرد (ر.س — 0 = بدون حد)</span>
              <input
                type="number"
                min="0"
                step="1"
                value={maxParcelValueSar}
                onChange={(e) => setMaxParcelValueSar(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">الحد الأقصى لوزن الطرد (كجم)</span>
              <input
                type="number"
                min="0"
                step="0.5"
                value={maxParcelWeightKg}
                onChange={(e) => setMaxParcelWeightKg(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="flex items-center gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800">
              <input
                type="checkbox"
                checked={codEnabled}
                onChange={(e) => setCodEnabled(e.target.checked)}
                className="accent-emerald-500"
              />
              <span className="font-bold text-slate-200">السماح بالدفع عند الاستلام (COD)</span>
            </label>

            <label className="flex items-center gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800">
              <input
                type="checkbox"
                checked={insuranceEnabled}
                onChange={(e) => setInsuranceEnabled(e.target.checked)}
                className="accent-emerald-500"
              />
              <span className="font-bold text-slate-200">إتاحة خيار التأمين / القيمة المصرّح بها</span>
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">رسوم التأمين الإضافية (ر.س)</span>
              <input
                type="number"
                min="0"
                step="0.5"
                value={insuranceFeeSar}
                onChange={(e) => setInsuranceFeeSar(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="font-bold text-slate-300">سقف المسؤولية المتفق عليه (ر.س)</span>
              <input
                type="number"
                min="0"
                step="1"
                value={liabilityCapSar}
                onChange={(e) => setLiabilityCapSar(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            {/* Contract revenue split rates — safe 0 defaults */}
            <label className="space-y-1">
              <span className="font-bold text-slate-300">عمولة مكّن التعاقدية (نقاط أساس: 100 = 1%، افتراضي 0)</span>
              <input
                type="number"
                min="0"
                max="10000"
                value={makkanCommissionRateBps}
                onChange={(e) => setMakkanCommissionRateBps(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="font-bold text-slate-300">نمط حصة رونق</span>
                <select
                  value={ronaqShareMode}
                  onChange={(e) =>
                    setRonaqShareMode(e.target.value === "percentage" ? "percentage" : "fixed")
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
                >
                  <option value="fixed">مبلغ ثابت (ر.س)</option>
                  <option value="percentage">نسبة (نقاط أساس)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-300">قيمة حصة رونق (افتراضي 0)</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={ronaqShareValue}
                  onChange={(e) => setRonaqShareValue(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-800 flex-wrap">
            <button
              type="button"
              onClick={() => void handleClearSecrets()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-950/50 border border-rose-800/60 text-rose-300 text-xs font-bold"
            >
              <Trash2 className="w-4 h-4" />
              مسح المفاتيح وإيقاف التوصيل
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? "جاري الحفظ..." : "حفظ الإعدادات"}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: LEDGER & COD */}
      {tab === "ledger" && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-white">
            <Wallet className="w-4 h-4 text-amber-400" />
            <span>دفتر قيود التوصيل وتسوية COD</span>
          </div>
          {ledger.length === 0 ? (
            <p className="text-xs text-slate-400">لا توجد قيود مالية للتوصيل بعد.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-2">الطلب</th>
                    <th className="py-2 px-2">الدافع</th>
                    <th className="py-2 px-2">الرسوم</th>
                    <th className="py-2 px-2">عمولة مكّن</th>
                    <th className="py-2 px-2">حصة رونق</th>
                    <th className="py-2 px-2">التأمين</th>
                    <th className="py-2 px-2">COD</th>
                    <th className="py-2 px-2">تسوية COD</th>
                    <th className="py-2 px-2">الفوترة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ledger.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 px-2 font-mono text-amber-300">#{row.orderId}</td>
                      <td className="py-2.5 px-2">{row.feePayer === "merchant" ? "التاجر" : "العميل"}</td>
                      <td className="py-2.5 px-2">{row.deliveryFeeSar} ر.س</td>
                      <td className="py-2.5 px-2">{row.makkanCommissionSar} ر.س</td>
                      <td className="py-2.5 px-2">{row.ronaqShareSar} ر.س</td>
                      <td className="py-2.5 px-2">{row.insuranceFeeSar} ر.س</td>
                      <td className="py-2.5 px-2">{row.codAmountSar} ر.س</td>
                      <td className="py-2.5 px-2">
                        <select
                          value={row.codReconciliationStatus}
                          onChange={(e) =>
                            void runTaskAction(row.taskId, {
                              action: "update_cod",
                              codStatus: e.target.value as CodReconciliationStatus,
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px]"
                        >
                          {COD_RECONCILIATION_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {COD_RECONCILIATION_LABELS_AR[st]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-2">{row.invoiceStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: INSURANCE & LIABILITY CLAIMS */}
      {tab === "claims" && (
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-white">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>التأمين، القيمة المصرّح بها، وسجل المطالبات</span>
          </div>
          {tasks.length === 0 ? (
            <p className="text-xs text-slate-400">لا توجد شحنات مسجلة بعد.</p>
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-4 flex-wrap text-xs"
                >
                  <div className="space-y-1">
                    <p className="font-bold text-white">
                      طلب #{task.orderId} · القيمة المصرّح بها: {task.declaredValueSar} ر.س
                    </p>
                    <p className="text-slate-400">
                      التأمين: {task.insuranceOptedIn ? `مفعّل (${task.insuranceFeeSar} ر.س)` : "غير مفعّل"} · سقف المسؤولية: {task.liabilityCapSar} ر.س
                    </p>
                  </div>
                  <select
                    value={task.claimStatus}
                    onChange={(e) =>
                      void runTaskAction(task.id, {
                        action: "update_claim",
                        claimStatus: e.target.value as ClaimStatus,
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  >
                    {CLAIM_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {CLAIM_STATUS_LABELS_AR[st]}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
