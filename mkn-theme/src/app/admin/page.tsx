"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { getLocalizedOccasion, getLocalizedOccasions, type OccasionDetails } from "@/context/OccasionContext";
import type { ClientRecord } from "@/types/database";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { clientAdminHome } from "@/lib/mken/saas";
import {
  buildActivityApprovalHref,
  findTenantsWithoutApprovedActivities,
} from "@/lib/mken/activity-status";
import {
  Palette,
  Globe,
  Users,
  Check,
  CheckCircle2,
  Eye,
  Plus,
  X,
  Edit3,
  Trash2,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  BarChart3,
  Gift,
  AlertTriangle,
  LayoutGrid,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { TranslationKey } from "@/lib/i18n";

const TYPE_LABEL_KEYS: Record<string, TranslationKey> = {
  hotel: "admin.clientType.hotel",
  salon: "admin.clientType.salon",
  restaurant: "admin.clientType.restaurant",
  cafe: "admin.clientType.cafe",
  commerce: "admin.clientType.commerce",
  other: "admin.clientType.other",
};

type ThemePick = { id: string; name: string; shortName: string; accentColor: string };

function themePicksForClient(
  occasionsList: OccasionDetails[],
  client?: Pick<ClientRecord, "customThemes"> | null
): ThemePick[] {
  const custom = (client?.customThemes || []).map((theme) => ({
    id: theme.id,
    name: theme.name,
    shortName: theme.name,
    accentColor: theme.accentColor,
  }));
  const occasions = occasionsList.map((occ) => ({
    id: occ.id,
    name: occ.name,
    shortName: occ.shortName,
    accentColor: occ.accentColor,
  }));
  return [...custom, ...occasions];
}

export default function AdminDashboardPage() {
  const { locale, t: _t } = useLanguage();
  const occasionsList = getLocalizedOccasions(locale);
  const typeLabel = (type: string) => {
    const key = TYPE_LABEL_KEYS[type];
    return key ? _t(key) : type;
  };
  const {
    session,
    authLoading,
    isSuperAdmin,
    saas,
    globalTheme,
    platformLogo,
    setGlobalTheme,
    setPlatformLogo,
    clients,
    getClientTheme,
    setClientTheme,
    addClient,
    removeClient,
    updateClient,
  } = useAdmin();
  const { showToast } = useApp();
  const router = useRouter();

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [newClient, setNewClient] = useState<Partial<ClientRecord>>({
    type: "hotel",
    theme: "none",
    active: true,
  });

  useEffect(() => {
    if (authLoading) return;
    if (session?.role === "operator") router.replace("/admin/requests" as Route);
    if (session?.role === "client") {
      router.replace(
        (session.access === "sales" ? "/admin/sales" : clientAdminHome(saas)) as Route
      );
    }
  }, [authLoading, session, saas, router]);

  useEffect(() => {
    if (authLoading || session?.role === "client" || session?.role === "operator" || typeof window === "undefined") return;
    const scrollToHash = () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (!hash) return;
      const el = document.getElementById(hash);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    const timer = window.setTimeout(scrollToHash, 50);
    window.addEventListener("hashchange", scrollToHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", scrollToHash);
    };
  }, [authLoading, session]);

  if (session?.role === "client" || session?.role === "operator") return null;

  const tenantsWithoutActivities = isSuperAdmin
    ? findTenantsWithoutApprovedActivities(clients)
    : [];

  const handleAddClient = async () => {
    if (!newClient.slug || !newClient.name || !newClient.adminEmail || !newClient.adminPassword) {
      return;
    }
    const result = await addClient({
      slug: newClient.slug.toLowerCase().replace(/\s/g, "-"),
      name: newClient.name || "",
      tagline: newClient.tagline || "احجز وادخل بدون انتظار",
      subtitle: newClient.subtitle || "",
      type: (newClient.type as ClientRecord["type"]) || "other",
      phone: newClient.phone || "0500000000",
      whatsapp: newClient.whatsapp || "966500000000",
      email: newClient.email,
      location: newClient.location || "المملكة العربية السعودية",
      rating: "",
      reviewsCount: "",
      heroImage:
        newClient.heroImage ||
        "https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=800&q=80",
      demoNotice: newClient.demoNotice || `✨ موقع ${newClient.name} على منصة مكّن`,
      adminEmail: newClient.adminEmail || "",
      adminPassword: newClient.adminPassword || "",
      theme: newClient.theme || "none",
      active: true,
      createdAt: new Date().toISOString(),
    });

    if (!result.success) {
      showToast(result.message || _t("admin.clients.addFailed"), "error");
      return;
    }

    setNewClient({ type: "hotel", theme: "none", active: true });
    setShowAddForm(false);
    showToast(_t("ui.s1094"), "success");
  };

  return (
    <>
      <div className="space-y-10 text-start">
        {/* Page Header */}
        <div className="p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-amber-500/20 shadow-xl space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{_t("ui.s1781")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            {isSuperAdmin ? _t("ui.s0204") : _t("ui.s0279")}
          </h1>
          <p className="text-slate-400 text-xs">
            {isSuperAdmin
              ? _t("ui.s0907")
              : _t("ui.s1667")}
          </p>

          {/* Stats Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
            {[
              { label: _t("ui.s0668"), value: clients.length, icon: Users, color: "text-blue-400" },
              { label: _t("ui.s0553"), value: getLocalizedOccasion(globalTheme, locale).shortName || "—", icon: Globe, color: "text-amber-400" },
              { label: _t("ui.s0669"), value: clients.filter((c) => c.active).length, icon: CheckCircle2, color: "text-emerald-400" },
              { label: _t("ui.s0765"), value: occasionsList.length, icon: Sparkles, color: "text-purple-400" },
            ].map((stat) => (
              <div key={stat.label} className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
                <stat.icon className={`w-4 h-4 ${stat.color}`} />
                <p className="text-lg font-black text-white">{stat.value}</p>
                <p className="text-[10px] text-slate-400">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── Super-Admin Alert: Tenants with Zero Approved Activities ───── */}
        {isSuperAdmin && tenantsWithoutActivities.length > 0 && (
          <section
            role="alert"
            aria-label={_t("admin.activitiesAlert.bannerTitle", {
              count: tenantsWithoutActivities.length,
            })}
            className="p-5 sm:p-6 rounded-3xl bg-amber-950/40 border border-amber-500/40 shadow-xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0 flex-1">
                <h2 className="text-sm sm:text-base font-extrabold text-amber-200">
                  {_t("admin.activitiesAlert.bannerTitle", {
                    count: tenantsWithoutActivities.length,
                  })}
                </h2>
                <p className="text-xs text-amber-100/80 leading-relaxed">
                  {_t("admin.activitiesAlert.bannerDesc")}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {tenantsWithoutActivities.map((client) => (
                <Link
                  key={client.slug}
                  href={buildActivityApprovalHref(client.slug) as Route}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-950/80 hover:bg-amber-500/20 border border-amber-500/40 text-xs font-bold text-amber-100 transition-all"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="truncate max-w-[180px]">{client.name || client.slug}</span>
                  <code className="text-[10px] font-mono text-amber-300/80" dir="ltr">
                    /{client.slug}
                  </code>
                  <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 text-[10px] font-black">
                    {_t("admin.activitiesAlert.approveAction")}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* ── Section 1: Global Platform Theme ───────────────────────────── */}
        {isSuperAdmin && (
          <section id="global-theme" className="space-y-5">
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
              <div className="flex items-center gap-3">
                <Globe className="w-5 h-5 text-amber-400" />
                <h2 className="text-lg font-extrabold text-white">{_t("ui.s1494")}</h2>
              </div>
              <p className="text-xs text-slate-400">
                {_t("ui.s2090")}
              </p>
              <BrandLogoUploader
                value={platformLogo}
                onPersist={async (logo) => {
                  const result = await setPlatformLogo(logo);
                  if (result.success) showToast(logo ? _t("ui.s1070") : _t("ui.s1008"), "success");
                  else showToast(result.message || _t("ui.s0968"), "error");
                  return result;
                }}
              />
            </div>

            <div className="flex items-center gap-3">
              <Globe className="w-5 h-5 text-amber-400" />
              <h2 className="text-lg font-extrabold text-white">{_t("ui.s0548")}</h2>
              <span className="text-xs text-slate-500">{_t("ui.s2119")}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {occasionsList.map((occ) => {
                const isActive = globalTheme === occ.id;
                return (
                  <button
                    key={occ.id}
                    onClick={async () => {
                      const result = await setGlobalTheme(occ.id);
                      if (result.success) {
                        showToast(_t("admin.theme.platformApplied", { name: occ.shortName }), "success");
                      } else {
                        showToast(result.message || _t("ui.s0966"), "error");
                      }
                    }}
                    className={`p-4 rounded-2xl border text-start transition-all relative group ${
                      isActive
                        ? "bg-slate-900 border-amber-500 shadow-xl ring-2 ring-amber-500/30"
                        : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                    }`}
                  >
                    {isActive && (
                      <div className="absolute top-2 left-2 bg-amber-500 text-slate-950 rounded-full p-0.5">
                        <Check className="w-3 h-3" />
                      </div>
                    )}
                    <div className="flex items-center gap-2 mb-2">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: occ.accentColor }}
                      />
                      <span className="text-xs font-extrabold text-slate-100 truncate">{occ.shortName}</span>
                    </div>
                    <p className="text-[10px] text-slate-400 line-clamp-2 leading-relaxed">{occ.slogan}</p>
                    <div className="mt-2 flex items-center gap-1 text-[10px] text-slate-500">
                      <Gift className="w-3 h-3 text-amber-500" />
                      <code className="font-mono text-amber-400">{occ.couponCode}</code>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* ── Section 2: Client Themes & Management ─────────────────────── */}
        <section id="clients" className="space-y-5 scroll-mt-24">
          <div id="manage" className="scroll-mt-24" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Users className="w-5 h-5 text-blue-400" />
              <h2 className="text-lg font-extrabold text-white">{_t("ui.s1140")}</h2>
            </div>
            {isSuperAdmin && (
              <button
                onClick={() => setShowAddForm(!showAddForm)}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                {_t("ui.s0248")}
              </button>
            )}
          </div>

          {/* Add Client Form */}
          {showAddForm && isSuperAdmin && (
            <div className="p-6 rounded-3xl bg-slate-900/90 border border-emerald-500/30 shadow-xl space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-emerald-400 flex items-center gap-2">
                  <Plus className="w-4 h-4" /> {_t("ui.s0249")}
                </h3>
                <button onClick={() => setShowAddForm(false)} className="text-slate-500 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { key: "slug", label: _t("ui.s0759"), placeholder: "my-client", dir: "ltr" },
                  { key: "name", label: _t("ui.s0412"), placeholder: _t("ui.s1505") },
                  { key: "tagline", label: _t("ui.s0648"), placeholder: _t("ui.s0336") },
                  { key: "phone", label: _t("ui.s1415"), placeholder: "05XXXXXXXX / 01XXXXXXXX", dir: "ltr" },
                  { key: "whatsapp", label: _t("ui.s1425"), placeholder: "966XXXXXXXXX", dir: "ltr" },
                  { key: "location", label: _t("ui.s0782"), placeholder: _t("ui.s0621") },
                  { key: "adminEmail", label: _t("ui.s0309"), placeholder: "client@mken.live", dir: "ltr" },
                  { key: "adminPassword", label: _t("ui.s1428"), placeholder: "Client#123", dir: "ltr" },
                ].map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300">{field.label}</label>
                    <input
                      type="text"
                      dir={field.dir || "rtl"}
                      placeholder={field.placeholder}
                      value={(newClient as Record<string, string>)[field.key] || ""}
                      onChange={(e) =>
                        setNewClient((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    />
                  </div>
                ))}

                {/* Type Select */}
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s2027")}</label>
                  <select
                    value={newClient.type || "hotel"}
                    onChange={(e) => setNewClient((prev) => ({ ...prev, type: e.target.value as ClientRecord["type"] }))}
                    className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                  >
                    {Object.entries(TYPE_LABEL_KEYS).map(([val, key]) => (
                      <option key={val} value={val}>{_t(key)}</option>
                    ))}
                  </select>
                </div>

                {/* Theme Select */}
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s0547")}</label>
                  <select
                    value={newClient.theme || "none"}
                    onChange={(e) => setNewClient((prev) => ({ ...prev, theme: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                  >
                    {themePicksForClient(occasionsList).map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                onClick={handleAddClient}
                disabled={!newClient.slug || !newClient.name || !newClient.adminEmail || !newClient.adminPassword}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm rounded-2xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                {_t("ui.s0240")}
              </button>
            </div>
          )}

          {/* Clients Table */}
          <div className="overflow-hidden rounded-3xl border border-slate-800 bg-slate-900/90 shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-start">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60">
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">{_t("ui.s0671")}</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">{_t("ui.s0795")}</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">{_t("ui.s0308")}</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">{_t("ui.s0555")}</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">{_t("ui.s0182")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {clients.map((client) => {
                    const picks = themePicksForClient(occasionsList, client);
                    const clientTheme = getClientTheme(client.slug) || "none";
                    const current = picks.find((opt) => opt.id === clientTheme) || picks.find((opt) => opt.id === "none");
                    const isEditing = editingSlug === client.slug;

                    return (
                      <tr key={client.slug} className="hover:bg-slate-800/20 transition-colors">
                        {/* Client Info */}
                        <td className="px-5 py-4">
                          <div>
                            <p className="font-bold text-sm text-slate-100">{client.name}</p>
                            <code className="text-[11px] text-slate-500 font-mono">/{client.slug}</code>
                          </div>
                        </td>

                        {/* Type */}
                        <td className="px-5 py-4">
                          <span className="text-xs text-slate-300">{typeLabel(client.type)}</span>
                        </td>

                        {/* Admin Email */}
                        <td className="px-5 py-4">
                          <code className="text-[11px] font-mono text-slate-400">{client.adminEmail}</code>
                        </td>

                        {/* Theme Selector */}
                        <td className="px-5 py-4">
                          {isEditing ? (
                            <select
                              value={clientTheme}
                              onChange={async (e) => {
                                const result = await setClientTheme(
                                  client.slug,
                                  e.target.value
                                );
                                setEditingSlug(null);
                                if (!result.success) {
                                  showToast(result.message || _t("ui.s0965"), "error");
                                }
                              }}
                              className="px-3 py-1.5 bg-slate-950 border border-amber-500/50 rounded-xl text-xs text-slate-100 focus:outline-none"
                            >
                              {picks.map((opt) => (
                                <option key={opt.id} value={opt.id}>{opt.name}</option>
                              ))}
                            </select>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span
                                className="w-3 h-3 rounded-full border border-white/20"
                                style={{ backgroundColor: current?.accentColor }}
                              />
                              <span className="text-xs text-slate-300 font-bold">{current?.shortName || clientTheme}</span>
                            </div>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setEditingSlug(isEditing ? null : client.slug)}
                              className="p-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/20 transition-colors"
                              title={_t("ui.s0982")}
                            >
                              <Palette className="w-3.5 h-3.5" />
                            </button>
                            <Link
                              href={`/subscriber/${client.slug}`}
                              target="_blank"
                              className="p-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 transition-colors"
                              title={_t("ui.s1883")}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                            {isSuperAdmin && (
                              <button
                                onClick={() => setConfirmDelete(client.slug)}
                                className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
                                title={_t("ui.s1254")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Confirm Delete Modal */}
          {confirmDelete && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
              <div className="bg-slate-900 border border-rose-800/50 rounded-3xl p-6 max-w-sm w-full text-start space-y-4 shadow-2xl">
                <h3 className="font-extrabold text-white flex items-center gap-2">
                  <Trash2 className="w-5 h-5 text-rose-400" />
                  {_t("ui.s0873")}
                </h3>
                <p className="text-sm text-slate-400">
                  {_t("ui.s2042")} <strong className="text-white">{confirmDelete}</strong>{_t("ui.s0085")}
                </p>
                <div className="flex items-center gap-3 pt-2">
                  <button
                    onClick={() => {
                      removeClient(confirmDelete);
                      setConfirmDelete(null);
                    }}
                    className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl transition-all"
                  >
                    {_t("ui.s2011")}
                  </button>
                  <button
                    onClick={() => setConfirmDelete(null)}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition-all"
                  >
                    {_t("ui.s0288")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
