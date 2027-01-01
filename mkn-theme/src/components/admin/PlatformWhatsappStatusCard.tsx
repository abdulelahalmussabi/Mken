"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, AlertTriangle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { WhatsappConnectionState } from "@/lib/mken/whatsapp-shared";

interface PlatformChannelPayload {
  tenantSlug: string;
  displayPhoneNumber: string;
  enabled: boolean;
  provider: string;
  connectionState: WhatsappConnectionState;
  tokenSet: boolean;
}

const STATE_KEY_MAP = {
  connected: "admin.platformWa.state.connected",
  token_expiring: "admin.platformWa.state.token_expiring",
  pending_verification: "admin.platformWa.state.pending_verification",
  disconnected: "admin.platformWa.state.disconnected",
  not_connected: "admin.platformWa.state.not_connected",
} as const;

export default function PlatformWhatsappStatusCard() {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState<PlatformChannelPayload | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/platform-whatsapp/channel", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          channel?: PlatformChannelPayload;
        };
        if (!active) return;
        if (res.ok && json.success && json.channel) {
          setChannel(json.channel);
          setUnavailable(false);
        } else {
          setChannel(null);
          setUnavailable(true);
        }
      })
      .catch(() => {
        if (!active) return;
        setChannel(null);
        setUnavailable(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="p-4 rounded-2xl bg-slate-900/80 border border-emerald-500/25 shadow-md space-y-3 text-start">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex items-center gap-2 text-emerald-300 font-bold text-sm">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{t("admin.platformWa.cardTitle")}</span>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold">
          {t("admin.platformWa.readOnlyBadge")}
        </span>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400">{t("admin.platformWa.loading")}</p>
      ) : unavailable || !channel ? (
        <div className="flex items-center gap-2 text-xs text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{t("admin.platformWa.unavailable")}</span>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.tenantLabel")}</div>
            <div className="font-mono font-bold text-slate-100 mt-0.5" dir="ltr">
              {channel.tenantSlug}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.displayPhoneLabel")}</div>
            <div className="font-mono font-bold text-emerald-300 mt-0.5" dir="ltr">
              {channel.displayPhoneNumber}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.providerLabel")}</div>
            <div className="font-mono font-bold text-slate-100 mt-0.5" dir="ltr">
              {channel.provider}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.stateLabel")}</div>
            <div className="font-bold text-slate-100 mt-0.5">
              {t(STATE_KEY_MAP[channel.connectionState] || "admin.platformWa.state.not_connected")}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.enabledLabel")}</div>
            <div className="font-bold text-slate-100 mt-0.5">
              {channel.enabled ? t("admin.platformWa.enabledYes") : t("admin.platformWa.enabledNo")}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] text-slate-400">{t("admin.platformWa.tokenLabel")}</div>
            <div className="font-bold text-slate-100 mt-0.5">
              {channel.tokenSet ? t("admin.platformWa.tokenSet") : t("admin.platformWa.tokenUnset")}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
