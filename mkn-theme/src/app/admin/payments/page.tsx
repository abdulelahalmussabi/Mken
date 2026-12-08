"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  PlugZap,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { resolveAdminClient } from "@/lib/mken/admin-client";

type PublicPaymentsConfig = {
  tenantSlug: string;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  hasWebhookSecret: boolean;
  configured: boolean;
  mode: "test" | "live" | "unknown";
  webhookUrl: string;
  updatedAt: string | null;
  encryptionReady: boolean;
  platformFallbackAvailable: boolean;
};

type TestStatus = {
  ok: boolean;
  message: string;
  mode?: "test" | "live" | "unknown";
} | null;

function formatArabicDate(iso: string | null | undefined): string {
  if (!iso) return "لم يُحدّث بعد";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ar-SA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function PaymentsPageInner() {
  const { isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();
  const router = useRouter();
  const searchParams = useSearchParams();

  const clientQuery = isSuperAdmin
    ? resolveAdminClient(searchParams.get("client") || "", clients.map((c) => c.slug))
    : "";
  const apiUrl = clientQuery
    ? `/api/admin/payments?client=${encodeURIComponent(clientQuery)}`
    : "/api/admin/payments";

  const [config, setConfig] = useState<PublicPaymentsConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");

  const [publishableKey, setPublishableKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");

  const [showPublishable, setShowPublishable] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showWebhook, setShowWebhook] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [testStatus, setTestStatus] = useState<TestStatus>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const res = await fetch(apiUrl, { cache: "no-store" });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        payments?: PublicPaymentsConfig;
      };
      if (!res.ok || !data.success || !data.payments) {
        setPageError(data.message || "تعذّر تحميل إعدادات بوابة الدفع");
        setConfig(null);
      } else {
        setConfig(data.payments);
      }
    } catch {
      setPageError("تعذّر الاتصال بالخادم");
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, [apiUrl]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publishableKey.trim() && !secretKey.trim() && !webhookSecret.trim()) {
      showToast("أدخل مفتاحاً واحداً على الأقل قبل الحفظ", "error");
      return;
    }

    setSaving(true);
    setTestStatus(null);
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          publishableKey: publishableKey.trim(),
          secretKey: secretKey.trim(),
          webhookSecret: webhookSecret.trim(),
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        payments?: PublicPaymentsConfig;
      };
      if (!res.ok || !data.success || !data.payments) {
        showToast(data.message || "تعذّر حفظ المفاتيح", "error");
        return;
      }
      setConfig(data.payments);
      // Never retain secrets in client state after saving.
      setPublishableKey("");
      setSecretKey("");
      setWebhookSecret("");
      showToast(data.message || "تم حفظ مفاتيح ميسر مشفّرة بنجاح", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم أثناء الحفظ", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestStatus(null);
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          ...(secretKey.trim() ? { secretKey: secretKey.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        success?: boolean;
        mode?: "test" | "live" | "unknown";
        message?: string;
      };
      const ok = Boolean(res.ok && (data.ok ?? data.success));
      const msg = data.message || (ok ? "تم الاتصال ببوابة ميسر بنجاح" : "فشل اختبار الاتصال مع ميسر");
      setTestStatus({ ok, message: msg, mode: data.mode });
      showToast(msg, ok ? "success" : "error");
    } catch {
      const msg = "تعذّر الاتصال بالخادم لإجراء اختبار الاتصال";
      setTestStatus({ ok: false, message: msg });
      showToast(msg, "error");
    } finally {
      setTesting(false);
    }
  };

  const handleClearKeys = async () => {
    setClearing(true);
    setTestStatus(null);
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        payments?: PublicPaymentsConfig;
      };
      if (!res.ok || !data.success || !data.payments) {
        showToast(data.message || "تعذّر مسح المفاتيح", "error");
        return;
      }
      setConfig(data.payments);
      setPublishableKey("");
      setSecretKey("");
      setWebhookSecret("");
      showToast(data.message || "تم مسح مفاتيح المنشأة", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setClearing(false);
    }
  };

  const copyWebhookUrl = async () => {
    if (!config?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(config.webhookUrl);
      showToast("تم نسخ رابط الـ Webhook بنجاح", "success");
    } catch {
      showToast("تعذّر النسخ التلقائي — انسخ الرابط يدوياً", "error");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
        <span>جاري تحميل إعدادات بوابة الدفع...</span>
      </div>
    );
  }

  if (pageError || !config) {
    return (
      <div className="p-6 rounded-3xl bg-rose-950/40 border border-rose-800/60 text-rose-200 text-sm flex items-center gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span>{pageError || "تعذّر تحميل إعدادات بوابة الدفع"}</span>
      </div>
    );
  }

  const hasAnyTenantKey =
    config.hasPublishableKey || config.hasSecretKey || config.hasWebhookSecret;

  return (
    <div className="space-y-6 text-right" dir="rtl">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
            <CreditCard className="w-3.5 h-3.5" />
            <span>بوابة الدفع الإلكتروني — ميسر (Moyasar)</span>
            {config.mode === "test" && (
              <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 text-[10px]">
                بيئة تجريبية
              </span>
            )}
            {config.mode === "live" && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px]">
                بيئة فعلية
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-white">مفاتيح ميسر الخاصة بالمنشأة</h1>
          <p className="text-xs text-slate-400">
            المنشأة:{" "}
            <span className="text-slate-200 font-bold" dir="ltr">
              {config.tenantSlug}
            </span>
            {" · "}
            آخر تحديث: <span className="text-slate-300">{formatArabicDate(config.updatedAt)}</span>
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          {isSuperAdmin && clients.length > 0 && (
            <select
              value={clientQuery}
              onChange={(e) => {
                const next = e.target.value;
                router.push((next ? `/admin/payments?client=${encodeURIComponent(next)}` : "/admin/payments") as Route);
              }}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
            >
              {clients.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          )}
          <div
            className={`px-4 py-2.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
              config.configured
                ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-300"
                : "bg-amber-950/40 border-amber-500/30 text-amber-300"
            }`}
          >
            {config.configured ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>مفعّلة بمفاتيح المنشأة</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>تستخدم مفتاح المنصة الافتراضي</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Encryption Warning if TOKEN_ENCRYPTION_KEY / TENANT_SECRETS_KEY missing */}
      {!config.encryptionReady && (
        <div className="p-4 rounded-2xl bg-rose-950/50 border border-rose-700/60 text-rose-200 text-xs flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">مفتاح التشفير TOKEN_ENCRYPTION_KEY غير مهيّأ على الخادم</p>
            <p className="text-rose-300/80 mt-1">
              لا يمكن حفظ مفاتيح جديدة قبل إضافة المتغير البيئي{" "}
              <code className="px-1.5 py-0.5 rounded bg-rose-900/60" dir="ltr">
                TOKEN_ENCRYPTION_KEY
              </code>{" "}
              في إعدادات الخادم.
            </p>
          </div>
        </div>
      )}

      {/* Key Status Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            label: "المفتاح المنشور (Publishable Key)",
            saved: config.hasPublishableKey,
          },
          {
            label: "المفتاح السري (Secret Key)",
            saved: config.hasSecretKey,
          },
          {
            label: "سر الـ Webhook (Webhook Secret)",
            saved: config.hasWebhookSecret,
          },
        ].map((item) => (
          <div
            key={item.label}
            className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-xs font-bold text-slate-200">{item.label}</span>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                item.saved
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-slate-800 text-slate-400 border border-slate-700"
              }`}
            >
              {item.saved ? "محفوظ ومشفّر" : "غير محفوظ"}
            </span>
          </div>
        ))}
      </div>

      {/* Keys Form */}
      <form
        onSubmit={handleSave}
        className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-5"
      >
        <div className="flex items-start gap-3 p-4 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <p>
              تُحفظ جميع المفاتيح مشفّرة باستخدام خوارزمية{" "}
              <span className="font-bold text-slate-100">AES-256-GCM</span> عبر مفتاح{" "}
              <code className="px-1 py-0.5 rounded bg-slate-800 text-emerald-300" dir="ltr">
                TOKEN_ENCRYPTION_KEY
              </code>{" "}
              ولا تُعاد إلى المتصفح أبداً بعد الحفظ. اترك أي حقل فارغاً للإبقاء على قيمته المحفوظة دون تغيير.
            </p>
            <p className="text-amber-300/90 font-semibold">
              مهم: يجب إدخال كلٍّ من المفتاح السري (Secret Key) وسر الـ Webhook (Webhook Secret) معاً لتفعيل المدفوعات والتحقق من إشعارات ميسر بشكل صحيح.
            </p>
          </div>
        </div>

        {(config.hasSecretKey !== config.hasWebhookSecret) && (
          <div className="p-4 rounded-2xl bg-amber-950/50 border border-amber-600/50 text-amber-200 text-xs flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <p>
              الإعداد غير مكتمل: يلزم حفظ كلٍّ من <strong>المفتاح السري (Secret Key)</strong> و<strong>سر الـ Webhook (Webhook Secret)</strong> معاً؛ حفظ أحدهما دون الآخر سيؤدي إلى رفض إشعارات الدفع.
            </p>
          </div>
        )}

        {/* Publishable Key */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-200">
            المفتاح المنشور (Publishable Key)
          </label>
          <div className="relative">
            <input
              type={showPublishable ? "text" : "password"}
              value={publishableKey}
              onChange={(e) => setPublishableKey(e.target.value)}
              placeholder={
                config.hasPublishableKey
                  ? "محفوظ ومشفّر — أدخل قيمة جديدة للاستبدال (pk_live_... أو pk_test_...)"
                  : "pk_live_... أو pk_test_..."
              }
              autoComplete="off"
              dir="ltr"
              className="w-full px-4 py-3 pl-11 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => setShowPublishable((v) => !v)}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              aria-label={showPublishable ? "إخفاء المفتاح المنشور" : "إظهار المفتاح المنشور"}
            >
              {showPublishable ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Secret Key */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-200">
            المفتاح السري (Secret Key) <span className="text-amber-400 font-normal">(مطلوب)</span>
          </label>
          <div className="relative">
            <input
              type={showSecret ? "text" : "password"}
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder={
                config.hasSecretKey
                  ? "محفوظ ومشفّر — أدخل قيمة جديدة للاستبدال (sk_live_... أو sk_test_...)"
                  : "sk_live_... أو sk_test_..."
              }
              autoComplete="off"
              dir="ltr"
              className="w-full px-4 py-3 pl-11 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              aria-label={showSecret ? "إخفاء المفتاح السري" : "إظهار المفتاح السري"}
            >
              {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Webhook Secret */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-200">
            سر الـ Webhook (Webhook Secret Token) <span className="text-amber-400 font-normal">(مطلوب)</span>
          </label>
          <div className="relative">
            <input
              type={showWebhook ? "text" : "password"}
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder={
                config.hasWebhookSecret
                  ? "محفوظ ومشفّر — أدخل قيمة جديدة للاستبدال"
                  : "أدخل سر الـ Webhook المُعد في لوحة ميسر"
              }
              autoComplete="off"
              dir="ltr"
              className="w-full px-4 py-3 pl-11 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => setShowWebhook((v) => !v)}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              aria-label={showWebhook ? "إخفاء سر الـ Webhook" : "إظهار سر الـ Webhook"}
            >
              {showWebhook ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Test Connection Result Banner */}
        {testStatus && (
          <div
            className={`p-4 rounded-2xl border text-xs flex items-center gap-3 ${
              testStatus.ok
                ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-200"
                : "bg-rose-950/50 border-rose-600/50 text-rose-200"
            }`}
          >
            {testStatus.ok ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
            )}
            <span>{testStatus.message}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={saving || !config.encryptionReady}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>حفظ المفاتيح مشفّرة</span>
          </button>

          <button
            type="button"
            onClick={handleTestConnection}
            disabled={testing || (!secretKey.trim() && !config.hasSecretKey)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 disabled:opacity-50 text-sky-200 text-xs font-bold transition-colors"
          >
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
            <span>اختبار الاتصال</span>
          </button>

          {hasAnyTenantKey && (
            <button
              type="button"
              onClick={handleClearKeys}
              disabled={clearing}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-800/50 disabled:opacity-50 text-rose-300 text-xs font-bold transition-colors mr-auto"
            >
              {clearing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              <span>مسح مفاتيح المنشأة</span>
            </button>
          )}
        </div>
      </form>

      {/* Webhook URL Guide */}
      <div className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
        <div className="flex items-center gap-2 text-white font-bold text-sm">
          <Link2 className="w-4 h-4 text-emerald-400" />
          <span>رابط الـ Webhook الخاص بالمنشأة</span>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          انسخ الرابط التالي وأضفه في لوحة تحكم ميسر (Settings → Webhooks) مع نفس سر الـ Webhook الذي حفظته أعلاه.
          عند وصول أي إشعار دفع على هذا الرابط، يتحقق النظام من التوقيع باستخدام سر منشأتك تلقائياً، ويرجع لمفتاح المنصة فقط في حال لم تكن للمنشأة مفاتيح خاصة.
        </p>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <code
            dir="ltr"
            className="flex-1 px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 font-mono break-all"
          >
            {config.webhookUrl}
          </code>
          <button
            type="button"
            onClick={copyWebhookUrl}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold transition-colors shrink-0"
          >
            <Copy className="w-4 h-4" />
            <span>نسخ الرابط</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminPaymentsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-slate-400 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
          <span>جاري تحميل صفحة بوابة الدفع...</span>
        </div>
      }
    >
      <PaymentsPageInner />
    </Suspense>
  );
}
