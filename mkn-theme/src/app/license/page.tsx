"use client";

import React, { useEffect, useMemo, useState } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import { formatCurrency } from "@/lib/i18n/format";

type Plan = {
  key: string;
  label: string;
  annual: number;
  perpetual: number;
  maxDevices: number;
};

type Config = {
  publishableKey: string;
  plans: Plan[];
};

const FEATURES_AR: Record<string, string[]> = {
  Lite: ["فوترة + فاتورة ضريبية ZATCA", "مخزون وتقارير تشغيل", "يعمل بدون إنترنت", "نسخ احتياطي محلي", "جهاز واحد", "دعم أساسي"],
  Pro: ["فوترة + فاتورة ضريبية ZATCA", "مخزون وتقارير تشغيل", "يعمل بدون إنترنت", "نسخ احتياطي محلي", "حتى 3 أجهزة", "فروع وورديات", "دعم أولوية"],
  Business: ["فوترة + فاتورة ضريبية ZATCA", "مخزون وتقارير تشغيل", "يعمل بدون إنترنت", "نسخ احتياطي محلي", "حتى 25 جهازاً", "كل مزايا Pro", "مزامنة سحابية اختيارية", "دعم مخصص"],
};

const FEATURES_EN: Record<string, string[]> = {
  Lite: ["Invoicing + ZATCA tax invoice", "Inventory & operations reports", "Works offline", "Local backup", "1 device", "Standard support"],
  Pro: ["Invoicing + ZATCA tax invoice", "Inventory & operations reports", "Works offline", "Local backup", "Up to 3 devices", "Branches & shifts", "Priority support"],
  Business: ["Invoicing + ZATCA tax invoice", "Inventory & operations reports", "Works offline", "Local backup", "Up to 25 devices", "All Pro features", "Optional cloud sync", "Dedicated support"],
};

function cleanPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("966")) return digits;
  if (digits.startsWith("0")) return `966${digits.slice(1)}`;
  if (digits.length === 9) return `966${digits}`;
  return digits;
}

declare global {
  interface Window {
    Moyasar?: { init: (opts: Record<string, unknown>) => void };
  }
}

export default function LicensePricingPage() {
  const { t: _t } = useLanguage();
  const { locale, t } = useLanguage();
  const FEATURES = locale === "en" ? FEATURES_EN : FEATURES_AR;
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState("");
  const [cycle, setCycle] = useState<"annual" | "perpetual">("annual");
  const [selected, setSelected] = useState<Plan | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [showPay, setShowPay] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", email: "", crNumber: "", taxNumber: "" });

  useEffect(() => {
    fetch("/api/license-checkout/config")
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!ok) throw new Error(d.error || "تعذّر تحميل الباقات");
        setConfig({ publishableKey: d.publishableKey || "", plans: d.plans || [] });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "تعذّر التحميل"));

    if (!document.getElementById("moyasar-css")) {
      const css = document.createElement("link");
      css.id = "moyasar-css";
      css.rel = "stylesheet";
      css.href = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.css";
      document.head.appendChild(css);
    }
    if (!document.getElementById("moyasar-js")) {
      const script = document.createElement("script");
      script.id = "moyasar-js";
      script.src = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.js";
      document.body.appendChild(script);
    }
  }, []);

  const plans = config?.plans || [];
  const subtitle = useMemo(() => {
    if (!selected) return "";
    const price = cycle === "perpetual" ? selected.perpetual : selected.annual;
    return `${price} ر.س — ${cycle === "perpetual" ? "رخصة دائمة" : "اشتراك سنوي"} · حتى ${selected.maxDevices} جهاز`;
  }, [selected, cycle]);

  const choose = (plan: Plan) => {
    setSelected(plan);
    setFormErr("");
    setShowPay(false);
    setOverlay(true);
  };

  const proceed = () => {
    if (!config?.publishableKey) {
      setFormErr(_t("ui.s0851"));
      return;
    }
    if (!selected) return;
    const name = form.name.trim();
    const phone = cleanPhone(form.phone);
    const crNumber = form.crNumber.trim();
    const taxNumber = form.taxNumber.trim();
    if (!name) {
      setFormErr(_t("ui.s0108"));
      return;
    }
    if (phone.length < 12) {
      setFormErr(_t("ui.s0118"));
      return;
    }
    if (!crNumber) {
      setFormErr(_t("ui.s0117"));
      return;
    }
    if (taxNumber && !/^[0-9]{15}$/.test(taxNumber)) {
      setFormErr(_t("ui.s0615"));
      return;
    }
    if (!window.Moyasar) {
      setFormErr(_t("ui.s0852"));
      return;
    }

    const price = cycle === "perpetual" ? selected.perpetual : selected.annual;
    setFormErr("");
    setShowPay(true);
    window.Moyasar.init({
      element: "#moyasar-form",
      amount: Math.round(price * 100),
      currency: "SAR",
      description: `Mken Lite — ${selected.label} (${cycle === "perpetual" ? "دائم" : "سنوي"})`,
      publishable_api_key: config.publishableKey,
      callback_url: `${window.location.origin}/license/success`,
      methods: ["creditcard", "mada", "applepay", "stcpay"],
      metadata: {
        type: "mken_lite_license",
        plan: selected.key,
        billing_cycle: cycle,
        max_devices: selected.maxDevices,
        customer_name: name,
        phone,
        email: form.email.trim(),
        commercial_registry_number: crNumber,
        tax_number: taxNumber || null,
      },
    });
  };

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100 flex flex-col">
      <div className="max-w-5xl mx-auto w-full px-5 pt-5 flex justify-end">
        <LanguageSwitcher variant="pill" />
      </div>
      <main className="max-w-5xl mx-auto w-full px-5 py-8 flex-1">
        <header className="text-center mb-12">
          <p className="text-sky-400 text-xs font-bold mb-2">Mken Lite</p>
          <h1 className="text-3xl sm:text-4xl font-black mb-3">{t("public.license.title")}</h1>
          <p className="text-slate-400 text-sm max-w-xl mx-auto">
            {t("public.license.subtitle")}
          </p>
        </header>

        <div className="flex justify-center gap-2 mb-10">
          <button
            type="button"
            onClick={() => setCycle("annual")}
            className={`px-4 py-2 rounded-full text-sm font-bold ${cycle === "annual" ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}
          >
            {locale === "en" ? "Annual Subscription" : _t("ui.s0422")}
          </button>
          <button
            type="button"
            onClick={() => setCycle("perpetual")}
            className={`px-4 py-2 rounded-full text-sm font-bold ${cycle === "perpetual" ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}
          >
            {locale === "en" ? "Perpetual License" : _t("ui.s1389")}
          </button>
        </div>

        {error ? (
          <p className="text-center text-rose-400 text-sm">{error}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((plan) => {
              const price = cycle === "perpetual" ? plan.perpetual : plan.annual;
              const unit = cycle === "perpetual" ? _t("ui.s1774") : _t("ui.s0016");
              const popular = plan.key === "Pro";
              return (
                <div
                  key={plan.key}
                  className={`rounded-3xl border p-6 bg-slate-900/70 ${popular ? "border-sky-400" : "border-slate-800"}`}
                >
                  {popular ? <p className="text-[11px] font-bold text-sky-400 mb-2">{_t("ui.s0454")}</p> : null}
                  <h2 className="text-xl font-extrabold">{plan.label}</h2>
                  <p className="text-3xl font-black mt-3">
                    {price} <span className="text-sm font-bold text-slate-400">{_t("ui.s1359")} {unit}</span>
                  </p>
                  <ul className="mt-5 space-y-2 text-sm text-slate-300">
                    {(FEATURES[plan.key] || FEATURES.Lite).map((f) => (
                      <li key={f}>• {f}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => choose(plan)}
                    className="mt-6 w-full py-2.5 rounded-xl font-bold text-sm border border-sky-400 text-sky-300 hover:bg-sky-500 hover:text-slate-950"
                  >
                    {_t("ui.s0424")}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <footer className="text-center text-xs text-slate-500 py-8 border-t border-slate-800">
        <p>{_t("ui.s0836")}</p>
        <p className="mt-2">
          <a className="text-sky-400" href="https://www.mken.live/privacy">
            {_t("ui.s1475")}
          </a>
          {" · "}
          <a className="text-sky-400" href="https://www.mken.live/terms">
            {_t("ui.s1492")}
          </a>
          {" · "}
          <a className="text-sky-400" href="/admin/licenses">
            {_t("ui.s1779")}
          </a>
        </p>
      </footer>

      {overlay && selected ? (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-md p-6 relative max-h-[90vh] overflow-y-auto">
            <button type="button" onClick={() => setOverlay(false)} className="absolute top-4 left-4 text-slate-400 text-xl">
              ×
            </button>
            <h2 className="text-lg font-extrabold">{_t("ui.s0421")} {selected.label}</h2>
            <p className="text-sky-400 text-sm mt-1 mb-5">{subtitle}</p>
            {formErr ? <p className="mb-4 text-sm text-rose-300 bg-rose-950/40 border border-rose-800 rounded-xl px-3 py-2">{formErr}</p> : null}
            <div className="space-y-3">
              <input className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm" placeholder={_t("ui.s0413")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <input className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm" placeholder={_t("ui.s1407")} dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <input className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm" placeholder={_t("ui.s0508")} dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <input className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm" placeholder={_t("ui.s0628")} dir="ltr" value={form.crNumber} onChange={(e) => setForm({ ...form, crNumber: e.target.value })} />
              <input className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm" placeholder={_t("ui.s0613")} dir="ltr" value={form.taxNumber} onChange={(e) => setForm({ ...form, taxNumber: e.target.value })} />
            </div>
            {!showPay ? (
              <button type="button" onClick={proceed} className="mt-5 w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm">
                {_t("ui.s0498")}
              </button>
            ) : null}
            <div id="moyasar-form" className="mt-4" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
