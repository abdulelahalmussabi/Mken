"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { useLanguage } from "@/context/LanguageContext";
import { formatDateTime } from "@/lib/i18n/format";

interface InviteSummary {
  status: "active" | "expired" | "used" | "none";
  email: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  createdBy: string | null;
  usedAt: string | null;
}

interface InviteStatePayload {
  adminEmail: string;
  rowEmail: string;
  phone: string;
  hasPassword: boolean;
  passwordSetAt: string | null;
  invite: InviteSummary;
}

interface GeneratedInvitePayload {
  setupUrl: string;
  whatsappShareUrl: string;
  whatsappAnyContactUrl: string;
  adminEmail: string;
  expiresAt: string;
}

interface TenantAdminInviteCardProps {
  slug: string;
  initialAdminEmail?: string;
}

export function TenantAdminInviteCard({
  slug,
  initialAdminEmail = "",
}: TenantAdminInviteCardProps) {
  const { isSuperAdmin } = useAdmin();
  const { showToast } = useApp();
  const { t, locale } = useLanguage();

  const [loading, setLoading] = useState(true);
  const [state, setState] = useState<InviteStatePayload | null>(null);
  const [emailInput, setEmailInput] = useState(initialAdminEmail);
  const [generating, setGenerating] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [generated, setGenerated] = useState<GeneratedInvitePayload | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  const loadStatus = useCallback(async () => {
    if (!isSuperAdmin || !slug) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(slug)}/invite`, {
        method: "GET",
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || tRef.current("admin.clientAccess.loadError"));
        return;
      }
      const payload: InviteStatePayload = {
        adminEmail: data.adminEmail || "",
        rowEmail: data.rowEmail || "",
        phone: data.phone || "",
        hasPassword: Boolean(data.hasPassword),
        passwordSetAt: data.passwordSetAt || null,
        invite: data.invite || {
          status: "none",
          email: null,
          createdAt: null,
          expiresAt: null,
          createdBy: null,
          usedAt: null,
        },
      };
      setState(payload);
      setEmailInput((prev) => prev || payload.adminEmail || payload.rowEmail || initialAdminEmail);
    } catch {
      setErrorMsg(tRef.current("admin.clientAccess.loadError"));
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, slug, initialAdminEmail]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!isSuperAdmin) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setGenerating(true);
    setCopied(false);

    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(slug)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ adminEmail: emailInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        const msg = data.message || t("admin.clientAccess.generateError");
        setErrorMsg(msg);
        showToast(msg, "error");
        return;
      }

      setGenerated({
        setupUrl: data.setupUrl,
        whatsappShareUrl: data.whatsappShareUrl,
        whatsappAnyContactUrl: data.whatsappAnyContactUrl,
        adminEmail: data.adminEmail,
        expiresAt: data.expiresAt,
      });
      setEmailInput(data.adminEmail || emailInput.trim());
      setState((prev) => ({
        adminEmail: data.adminEmail || prev?.adminEmail || "",
        rowEmail: prev?.rowEmail || "",
        phone: prev?.phone || "",
        hasPassword: Boolean(data.hasPassword),
        passwordSetAt: data.passwordSetAt || null,
        invite: data.invite,
      }));
      showToast(t("admin.clientAccess.generatedToast"), "success");
    } catch {
      const msg = t("admin.clientAccess.generateError");
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleRevoke = async () => {
    setErrorMsg(null);
    setRevoking(true);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(slug)}/invite`, {
        method: "DELETE",
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        const msg = data.message || t("admin.clientAccess.revokeError");
        setErrorMsg(msg);
        showToast(msg, "error");
        return;
      }
      setGenerated(null);
      setCopied(false);
      setState((prev) =>
        prev
          ? {
              ...prev,
              hasPassword: Boolean(data.hasPassword),
              passwordSetAt: data.passwordSetAt || null,
              invite: data.invite,
            }
          : prev
      );
      showToast(t("admin.clientAccess.revokedToast"), "success");
    } catch {
      const msg = t("admin.clientAccess.revokeError");
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setRevoking(false);
    }
  };

  const handleCopy = async () => {
    if (!generated?.setupUrl) return;
    try {
      await navigator.clipboard.writeText(generated.setupUrl);
      setCopied(true);
      showToast(t("admin.clientAccess.copiedToast"), "success");
    } catch {
      showToast(t("admin.clientAccess.copyFailed"), "error");
    }
  };

  const inviteStatus = state?.invite?.status ?? "none";
  const statusKey =
    inviteStatus === "active"
      ? "admin.clientAccess.status.active"
      : inviteStatus === "expired"
        ? "admin.clientAccess.status.expired"
        : inviteStatus === "used"
          ? "admin.clientAccess.status.used"
          : "admin.clientAccess.status.none";

  const statusPillClass =
    inviteStatus === "active"
      ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
      : inviteStatus === "used"
        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
        : inviteStatus === "expired"
          ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
          : "bg-slate-800 border-slate-700 text-slate-300";

  const hasTenantPhone = Boolean(state?.phone?.replace(/\D/g, ""));

  return (
    <section className="p-6 rounded-3xl bg-slate-900/90 border border-amber-500/30 shadow-xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">
              {t("admin.clientAccess.title")}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {t("admin.clientAccess.subtitle")}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{t("admin.clientAccess.superOnlyBadge")}</span>
        </span>
      </div>

      {loading ? (
        <div className="py-4 flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>{t("admin.clientAccess.loading")}</span>
        </div>
      ) : (
        <>
          {/* Current Status Overview */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1.5">
              <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-sky-400" />
                <span>{t("admin.clientAccess.currentEmailLabel")}</span>
              </p>
              <p className="text-sm font-mono text-white" dir="ltr">
                {state?.adminEmail || t("admin.clientAccess.noEmailSet")}
              </p>
              {state?.rowEmail && state.rowEmail !== state.adminEmail && (
                <p className="text-[11px] text-slate-400">
                  {t("admin.clientAccess.rowEmailFallback", { email: state.rowEmail })}
                </p>
              )}
              <p className="text-[11px] text-slate-400 pt-1">
                {state?.hasPassword
                  ? t("admin.clientAccess.passwordConfigured")
                  : t("admin.clientAccess.passwordNotSet")}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t("admin.clientAccess.statusLabel")}</span>
                </p>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${statusPillClass}`}
                >
                  {t(statusKey)}
                </span>
              </div>

              {state?.invite?.email && (
                <p className="text-[11px] text-slate-300">
                  {t("admin.clientAccess.issuedFor", { email: state.invite.email })}
                </p>
              )}
              {state?.invite?.expiresAt && (inviteStatus === "active" || inviteStatus === "expired") && (
                <p className="text-[11px] text-slate-400">
                  {t("admin.clientAccess.expiresAt", {
                    time: formatDateTime(state.invite.expiresAt, locale),
                  })}
                </p>
              )}
              {state?.passwordSetAt && (
                <p className="text-[11px] text-emerald-300/90">
                  {t("admin.clientAccess.usedAt", {
                    time: formatDateTime(state.passwordSetAt, locale),
                  })}
                </p>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-800/70 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Email Input + Generate / Revoke Controls */}
          <form onSubmit={handleGenerate} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="tenant-admin-invite-email"
                className="block text-xs font-bold text-slate-300"
              >
                {t("admin.clientAccess.emailInputLabel")}
              </label>
              <input
                id="tenant-admin-invite-email"
                type="email"
                required
                dir="ltr"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={t("admin.clientAccess.emailPlaceholder")}
                disabled={generating || revoking}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500 font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={generating || revoking || !emailInput.trim()}
                className="px-5 py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-xs rounded-xl shadow-lg transition-all flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t("admin.clientAccess.generating")}</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-4 h-4" />
                    <span>
                      {inviteStatus === "active"
                        ? t("admin.clientAccess.regenerateBtn")
                        : t("admin.clientAccess.generateBtn")}
                    </span>
                  </>
                )}
              </button>

              {(inviteStatus === "active" || inviteStatus === "expired") && (
                <button
                  type="button"
                  onClick={handleRevoke}
                  disabled={generating || revoking}
                  className="px-4 py-3 bg-rose-950/60 hover:bg-rose-900/60 border border-rose-800/70 text-rose-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {revoking ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("admin.clientAccess.revoking")}</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t("admin.clientAccess.revokeBtn")}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </form>

          {/* One-Time Generated Link Panel */}
          {generated && (
            <div className="p-4 rounded-2xl bg-emerald-950/35 border border-emerald-500/40 space-y-3">
              <div className="space-y-1">
                <p className="text-xs font-extrabold text-emerald-300">
                  {t("admin.clientAccess.linkReadyTitle")}
                </p>
                <p className="text-[11px] text-slate-300">
                  {t("admin.clientAccess.linkReadyHint")}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={generated.setupUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-emerald-200 font-mono"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-400" />
                      <span>{t("admin.clientAccess.copiedBtn")}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>{t("admin.clientAccess.copyBtn")}</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {hasTenantPhone && (
                  <a
                    href={generated.whatsappShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs rounded-xl transition-all"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{t("admin.clientAccess.whatsappTenantBtn")}</span>
                  </a>
                )}
                <a
                  href={generated.whatsappAnyContactUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 font-bold text-xs rounded-xl transition-all"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{t("admin.clientAccess.whatsappAnyBtn")}</span>
                </a>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
