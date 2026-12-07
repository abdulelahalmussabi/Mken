"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound, LogIn } from "lucide-react";

type Step = "login" | "request" | "confirm" | "done";
type Channels = { email: boolean; whatsapp: boolean };

async function postQueue(action: string, body: Record<string, string>) {
  const res = await fetch(`/api/v1/queue?action=${encodeURIComponent(action)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export default function QueueStaffLoginPage() {
  const [step, setStep] = useState<Step>("login");
  const [identifier, setIdentifier] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [channels, setChannels] = useState<Channels>({ email: false, whatsapp: false });
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reset") === "1") setStep("request");
    postQueue("staff-pin-reset-channels", {})
      .then(({ ok, data }) => {
        if (!ok) {
          setError(data?.error || "تعذّر تحميل وسائل الإرسال");
          return;
        }
        const next = {
          email: Boolean(data?.channels?.email),
          whatsapp: Boolean(data?.channels?.whatsapp),
        };
        setChannels(next);
        if (next.whatsapp && !next.email) setChannel("whatsapp");
      })
      .catch(() => setError("تعذّر الاتصال بالخادم"))
      .finally(() => setChannelsLoaded(true));
  }, []);

  const available = (["email", "whatsapp"] as const).filter((item) => channels[item]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { ok, data } = await postQueue("staff-login", { identifier, pin });
      if (ok && data?.ok) {
        setPin("");
        setSignedIn(true);
        setInfo("تم تسجيل الدخول. الجلسة محفوظة في هذا المتصفح.");
        setStep("done");
        return;
      }
      setError(data?.error || "تعذّر تسجيل الدخول");
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  };

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    if (!available.length) {
      setError("إعادة التعيين غير متاحة حالياً لأن قنوات الإرسال غير مهيأة على الخادم.");
      return;
    }
    setLoading(true);
    try {
      const { ok, data } = await postQueue("staff-pin-reset-request", { identifier, channel });
      if (!ok || data?.ok === false) {
        setError(data?.error || "تعذّر إرسال رمز التحقق");
        return;
      }
      setInfo(data?.message || "إذا وُجد حساب مطابق، أرسلنا رمز التحقق.");
      setStep("confirm");
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (nextPin !== confirmPin) {
      setError("الرقمان السريان غير متطابقين.");
      return;
    }
    setLoading(true);
    try {
      const { ok, data } = await postQueue("staff-pin-reset-confirm", {
        identifier,
        code,
        pin: nextPin,
      });
      if (!ok || data?.ok === false) {
        setError(data?.error || "تعذّر تعيين الرقم السري");
        return;
      }
      setInfo(data?.message || "تم تعيين الرقم السري. يمكنك الدخول الآن.");
      setPin("");
      setCode("");
      setNextPin("");
      setConfirmPin("");
      setStep("done");
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div dir="rtl" lang="ar" className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center space-y-3">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-3xl bg-gradient-to-br from-sky-500 to-cyan-600 mx-auto shadow-xl">
            <KeyRound className="w-8 h-8 text-slate-950" />
          </div>
          <h1 className="text-3xl font-black text-white">دخول موظفي الطابور</h1>
          <p className="text-slate-400 text-sm">اسم المستخدم أو البريد أو الجوال، ثم الرقم السري المكوّن من 6 أرقام</p>
        </div>

        <div className="p-8 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-5 text-right">
          {step === "login" && (
            <form onSubmit={handleLogin} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">اسم المستخدم أو البريد أو الجوال</span>
                <input
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">الرقم السري</span>
                <input
                  required
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  maxLength={6}
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setInfo("");
                  setStep("request");
                }}
                className="text-xs font-bold text-sky-400 hover:text-sky-300"
              >
                نسيت الرقم السري؟
              </button>
              {error && <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-xl px-3 py-2">{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" />
                دخول
              </button>
            </form>
          )}

          {step === "request" && (
            <form onSubmit={handleRequest} className="space-y-4">
              <h2 className="text-lg font-black text-white">نسيت الرقم السري؟</h2>
              <p className="text-xs text-slate-400 leading-6">
                أدخل اسم المستخدم أو البريد أو الجوال المسجّل على حسابك. يُرسل الرمز إلى الوسيلة المحفوظة لدينا فقط، وليس إلى عنوان تكتبه هنا.
              </p>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">اسم المستخدم أو البريد أو الجوال</span>
                <input
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              {channelsLoaded && !error && available.length === 0 && (
                <p className="text-xs text-amber-200 bg-amber-950/40 border border-amber-900/50 rounded-xl px-3 py-2">
                  إعادة التعيين غير متاحة حالياً لأن قنوات الإرسال غير مهيأة على الخادم.
                </p>
              )}
              {available.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="text-xs font-bold text-slate-300">وسيلة الإرسال</legend>
                  {channels.email && (
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 px-3 py-2 text-sm text-slate-200">
                      <input
                        type="radio"
                        name="channel"
                        checked={channel === "email"}
                        onChange={() => setChannel("email")}
                      />
                      <span>البريد الإلكتروني</span>
                    </label>
                  )}
                  {channels.whatsapp && (
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 px-3 py-2 text-sm text-slate-200">
                      <input
                        type="radio"
                        name="channel"
                        checked={channel === "whatsapp"}
                        onChange={() => setChannel("whatsapp")}
                      />
                      <span>واتساب</span>
                    </label>
                  )}
                </fieldset>
              )}
              {error && <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-xl px-3 py-2">{error}</p>}
              <button
                type="submit"
                disabled={loading || !available.length}
                className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm disabled:opacity-60"
              >
                إرسال رمز التحقق
              </button>
              <button type="button" onClick={() => setStep("login")} className="w-full text-xs text-slate-400 hover:text-slate-200">
                العودة لتسجيل الدخول
              </button>
            </form>
          )}

          {step === "confirm" && (
            <form onSubmit={handleConfirm} className="space-y-4">
              <h2 className="text-lg font-black text-white">تعيين رقم سري جديد</h2>
              {info && <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-900/50 rounded-xl px-3 py-2">{info}</p>}
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">رمز التحقق</span>
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  maxLength={6}
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">الرقم السري الجديد</span>
                <input
                  required
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={nextPin}
                  onChange={(e) => setNextPin(e.target.value)}
                  maxLength={6}
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-300">تأكيد الرقم السري</span>
                <input
                  required
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  maxLength={6}
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 font-mono text-left focus:outline-none focus:border-sky-500"
                />
              </label>
              <p className="text-[11px] text-slate-500 leading-5">ستة أرقام، بلا تكرار كامل وبلا تسلسل.</p>
              {error && <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-xl px-3 py-2">{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm disabled:opacity-60"
              >
                حفظ الرقم السري
              </button>
            </form>
          )}

          {step === "done" && (
            <div className="space-y-4">
              <p className="text-sm text-emerald-300">{info}</p>
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  if (signedIn) {
                    setLoading(true);
                    try {
                      await postQueue("staff-logout", {});
                    } catch {
                      /* cookie clear is best-effort; the form still returns */
                    } finally {
                      setLoading(false);
                    }
                  }
                  setSignedIn(false);
                  setInfo("");
                  setStep("login");
                }}
                className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm disabled:opacity-60"
              >
                {signedIn ? "تسجيل الخروج" : "العودة لتسجيل الدخول"}
              </button>
            </div>
          )}

          <Link href="/staff/login" className="block text-center text-xs text-slate-500 hover:text-slate-300">
            بوابة الموظفين
          </Link>
        </div>
      </div>
    </div>
  );
}
