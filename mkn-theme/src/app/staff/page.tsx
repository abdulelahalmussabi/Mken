"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Appointment } from "@/lib/mken/appointments";
import { ACTIVITIES } from "@/lib/mken/catalog";
import { ROLE_LABELS, type StaffRole } from "@/lib/mken/staff";
import { LogOut, CalendarDays, Phone, MapPin, Shield, Fingerprint } from "lucide-react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";

interface StaffView {
  id: string;
  name: string;
  role: string;
  phone: string;
  tenantSlug: string;
  activities: string[];
}

interface PasskeyDevice {
  id: string;
  device_name: string;
  created_at: string | null;
}

function activityTitle(id: string): string {
  return ACTIVITIES.find((item) => item.id === id)?.title || id;
}

function statusLabel(status: string): string {
  if (status === "confirmed") return "مؤكد";
  if (status === "cancelled") return "ملغي";
  if (status === "started") return "قيد التنفيذ";
  if (status === "completed") return "مكتمل";
  return "قيد الانتظار";
}

function serviceLabel(item: Appointment): string {
  const fromNotes = (item.notes || "").match(/الخدمة:\s*([^|]+)/);
  if (fromNotes?.[1]) return fromNotes[1].trim();
  if (item.activityId && item.activityId !== "storefront") return activityTitle(item.activityId);
  return item.serviceId && item.serviceId !== "general" ? item.serviceId : "موعد من الموقع";
}

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function bufferToBase64url(buffer: ArrayBuffer): string {
  return bufferToBase64(buffer).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64urlToBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export default function StaffHomePage() {
  const { t: _t } = useLanguage();
  const router = useRouter();
  const { t } = useLanguage();
  const [staff, setStaff] = useState<StaffView | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [passkeyReady, setPasskeyReady] = useState(false);
  const [passkeyEnrolled, setPasskeyEnrolled] = useState(false);
  const [passkeyDevices, setPasskeyDevices] = useState<PasskeyDevice[]>([]);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyMessage, setPasskeyMessage] = useState("");

  useEffect(() => {
    setPasskeyReady(typeof window !== "undefined" && "credentials" in navigator && "PublicKeyCredential" in window);

    fetch("/api/staff/me/appointments", { signal: AbortSignal.timeout(12000) })
      .then(async (res) => {
        const data = await res.json();
        if (res.status === 401) {
          router.replace("/staff/login");
          return;
        }
        if (!res.ok || !data.success) {
          setError(data.message || "تعذّر تحميل المهام");
          if (data.staff) setStaff(data.staff);
          return;
        }
        setStaff(data.staff);
        setAppointments(data.appointments || []);
        if (data.message) setError(data.message);
      })
      .catch(() => setError(_t("ui.s0948")))
      .finally(() => setLoading(false));

    fetch("/api/staff/me/passkey")
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setPasskeyEnrolled(Boolean(data.enrolled));
          setPasskeyDevices(data.devices || []);
        }
      })
      .catch(() => {});
  }, [router]);

  const logout = async () => {
    await fetch("/api/staff/session", { method: "DELETE" }).catch(() => {});
    router.replace("/staff/login");
  };

  const canSell = staff?.activities?.includes("sales");

  const enrollPasskey = async () => {
    if (!passkeyReady) {
      setPasskeyMessage(_t("ui.s0593"));
      return;
    }
    setPasskeyBusy(true);
    setPasskeyMessage("");
    try {
      const challengeRes = await fetch("/api/staff/me/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: "enroll-challenge" }),
      });
      const options = await challengeRes.json();
      if (!challengeRes.ok || !options.success) {
        setPasskeyMessage(options.message || "تعذّر تحضير التسجيل");
        return;
      }

      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge: base64urlToBuffer(options.challenge),
          rp: options.rp,
          user: {
            id: base64urlToBuffer(options.user.id),
            name: options.user.name,
            displayName: options.user.displayName,
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          timeout: 60_000,
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            userVerification: "required",
          },
          excludeCredentials: (options.excludeCredentials || []).map((item: { id: string }) => ({
            type: "public-key" as const,
            id: base64urlToBuffer(item.id),
          })),
        },
      })) as PublicKeyCredential | null;

      if (!credential) {
        setPasskeyMessage(_t("ui.s0177"));
        return;
      }

      const attestation = credential.response as AuthenticatorAttestationResponse;
      if (typeof attestation.getPublicKey !== "function" || !attestation.getPublicKey()) {
        setPasskeyMessage(_t("ui.s0726"));
        return;
      }

      const verifyRes = await fetch("/api/staff/me/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: "enroll-verify",
          credentialId: bufferToBase64url(credential.rawId),
          publicKeyDer: bufferToBase64(attestation.getPublicKey() as ArrayBuffer),
          challenge: options.challenge,
          expiresAt: options.expiresAt,
          challengeSignature: options.challengeSignature,
        }),
      });
      const data = await verifyRes.json();
      if (!verifyRes.ok || !data.success) {
        setPasskeyMessage(data.message || "فشل حفظ البصمة");
        return;
      }

      setPasskeyEnrolled(true);
      setPasskeyMessage(_t("ui.s1043"));
      const refresh = await fetch("/api/staff/me/passkey").then((res) => res.json());
      if (refresh.success) setPasskeyDevices(refresh.devices || []);
    } catch (err) {
      setPasskeyMessage(err instanceof Error ? err.message : "فشل تفعيل البصمة");
    } finally {
      setPasskeyBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
        {_t("ui.s1171")}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/95">
        <div className="max-w-3xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-sky-400">{t("admin.staff.title")}</p>
            <h1 className="font-extrabold text-white">{staff?.name || t("admin.nav.staff")}</h1>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher variant="pill" />
            <button
              type="button"
              onClick={logout}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 border border-rose-900/40 hover:bg-rose-950/40 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t("nav.logout")}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        {canSell && (
          <a
            href="/admin/sales"
            className="flex min-h-14 items-center justify-center rounded-2xl bg-amber-500 text-base font-black text-slate-950"
          >
            {_t("ui.s0517")}
          </a>
        )}
        <section className="p-5 rounded-3xl bg-slate-900 border border-slate-800 space-y-2">
          <p className="text-xs text-slate-400 flex items-center gap-1 justify-end">
            {ROLE_LABELS[(staff?.role as StaffRole) || "technician"] || staff?.role}
            <Shield className="w-3.5 h-3.5 text-sky-400" />
          </p>
          <p className="text-xs text-slate-500 font-mono text-end" dir="ltr">{staff?.phone}</p>
          {staff?.activities?.length ? (
            <div className="flex flex-wrap gap-1.5 justify-end pt-2">
              {staff.activities.map((id) => (
                <span
                  key={id}
                  className="px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[10px] font-bold text-sky-300"
                >
                  {activityTitle(id)}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">{_t("ui.s1764")}</p>
          )}
        </section>

        {passkeyReady && (
          <section className="p-5 rounded-3xl bg-slate-900 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={enrollPasskey}
                disabled={passkeyBusy}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-sky-300 border border-sky-900/50 hover:bg-sky-950/40 disabled:opacity-60"
              >
                <Fingerprint className="w-3.5 h-3.5" />
                {passkeyEnrolled ? _t("ui.s0243") : _t("ui.s0995")}
              </button>
              <div className="text-start">
                <h2 className="text-sm font-extrabold text-white">{_t("ui.s0592")}</h2>
                <p className="text-[11px] text-slate-500">
                  {passkeyEnrolled
                    ? `${passkeyDevices.length} جهاز مسجّل — بعد التفعيل استخدم «دخول بالبصمة» من صفحة الدخول.`
                    : _t("ui.s0379")}
                </p>
              </div>
            </div>
            {passkeyMessage && (
              <p className="text-xs text-sky-300 bg-sky-950/30 border border-sky-900/40 rounded-xl px-3 py-2">
                {passkeyMessage}
              </p>
            )}
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2 justify-end">
            {_t("ui.s0777")}
            <CalendarDays className="w-4 h-4 text-sky-400" />
          </h2>
          {error && (
            <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-900/40 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
          {!error && appointments.length === 0 && (
            <p className="text-sm text-slate-500 text-center py-10">{_t("ui.s1738")}</p>
          )}
          {appointments.map((item) => (
            <article key={item.id} className="p-5 rounded-3xl bg-slate-900 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-slate-400">
                  {statusLabel(item.status)}
                  {!item.staffId ? _t("ui.s0082") : ""}
                </span>
                <h3 className="font-extrabold text-white text-sm">{serviceLabel(item)}</h3>
              </div>
              <p className="text-xs text-slate-300">{item.customerName}</p>
              <p className="text-xs text-slate-500">
                {item.date} — {item.time}
              </p>
              {item.notes ? <p className="text-xs text-slate-500">{item.notes}</p> : null}
              {item.locationAddress && (
                <p className="text-xs text-slate-500 flex items-center gap-1 justify-end">
                  {item.locationAddress}
                  <MapPin className="w-3 h-3" />
                </p>
              )}
              {item.phone && (() => {
                let p = item.phone.replace(/\D/g, "");
                if (p.startsWith("00966")) p = p.slice(2);
                else if (p.startsWith("0")) p = `966${p.slice(1)}`;
                else if (p.length === 9) p = `966${p}`;
                return (
                  <a
                    href={`https://wa.me/${p}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400"
                  >
                    {_t("ui.s2051")}
                    <Phone className="w-3 h-3" />
                  </a>
                );
              })()}
            </article>
          ))}
        </section>

        <Link href="/" className="block text-center text-xs text-slate-500 hover:text-slate-300">
          {_t("ui.s0688")}
        </Link>
      </main>
    </div>
  );
}
