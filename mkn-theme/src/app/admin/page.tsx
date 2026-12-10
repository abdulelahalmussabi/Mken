"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { SAUDI_OCCASIONS } from "@/context/OccasionContext";
import type { ClientRecord } from "@/types/database";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { clientAdminHome } from "@/lib/mken/saas";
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
  KeyRound,
  Copy,
  MessageCircle,
} from "lucide-react";

const TYPE_LABELS: Record<string, string> = {
  hotel: "🏢 فندق / شقق",
  salon: "💈 صالون / حلاقة",
  restaurant: "🍽️ مطعم",
  cafe: "☕ مقهى / كافيه شباك",
  other: "🏪 أخرى",
};

const occasionsList = Object.values(SAUDI_OCCASIONS);

type ThemePick = { id: string; name: string; shortName: string; accentColor: string };

function themePicksForClient(client?: Pick<ClientRecord, "customThemes"> | null): ThemePick[] {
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
  const [usePasswordSetupLink, setUsePasswordSetupLink] = useState(true);
  const [inviteModal, setInviteModal] = useState<{
    businessName: string;
    setupUrl: string;
    whatsappShareUrl?: string;
    expiresAt?: string;
  } | null>(null);
  const [issuingInviteSlug, setIssuingInviteSlug] = useState<string | null>(null);
  const [newClient, setNewClient] = useState<Partial<ClientRecord> & { activityId?: string }>({
    type: "cafe",
    activityId: "drive-thru-cafe",
    theme: "none",
    active: true,
  });

  useEffect(() => {
    if (authLoading) return;
    if (session?.role === "client") router.replace(clientAdminHome(saas.hasInvoices));
  }, [authLoading, session, saas.hasInvoices, router]);

  if (session?.role === "client") return null;

  const handleAddClient = async () => {
    if (!newClient.slug || !newClient.name || !newClient.adminEmail) {
      return;
    }
    if (!usePasswordSetupLink && !newClient.adminPassword) {
      return;
    }
    const result = await addClient({
      slug: newClient.slug.toLowerCase().replace(/\s/g, "-"),
      name: newClient.name || "",
      tagline: newClient.tagline || "اطلب واستلم من الشباك بدون انتظار",
      subtitle: newClient.subtitle || "",
      type: (newClient.type as ClientRecord["type"]) || "other",
      activityId: newClient.activityId,
      sendPasswordSetupLink: usePasswordSetupLink,
      phone: newClient.phone || "0500000000",
      whatsapp: newClient.whatsapp || "966500000000",
      email: newClient.email,
      location: newClient.location || "المملكة العربية السعودية",
      rating: "4.9",
      reviewsCount: "0 تقييم",
      heroImage:
        newClient.heroImage ||
        "https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=800&q=80",
      demoNotice: newClient.demoNotice || `✨ موقع ${newClient.name} على منصة مكّن`,
      adminEmail: newClient.adminEmail || "",
      adminPassword: usePasswordSetupLink ? "" : newClient.adminPassword || "",
      theme: newClient.theme || "none",
      active: true,
      createdAt: new Date().toISOString(),
    });

    if (!result.success) {
      showToast(result.message || "تعذّر إضافة المنشأة", "error");
      return;
    }

    const createdName = newClient.name || newClient.slug;
    setNewClient({ type: "cafe", activityId: "drive-thru-cafe", theme: "none", active: true });
    setShowAddForm(false);
    showToast("تمت إضافة المنشأة بنجاح", "success");
    if (result.setupUrl) {
      setInviteModal({
        businessName: createdName,
        setupUrl: result.setupUrl,
        whatsappShareUrl: result.whatsappShareUrl,
        expiresAt: result.setupExpiresAt,
      });
    }
  };

  const handleGenerateInviteLink = async (client: ClientRecord) => {
    setIssuingInviteSlug(client.slug);
    try {
      const res = await fetch(`/api/clients/${encodeURIComponent(client.slug)}/invite`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.setupUrl) {
        showToast(data.message || "تعذّر إنشاء رابط كلمة المرور", "error");
        return;
      }
      setInviteModal({
        businessName: data.businessName || client.name,
        setupUrl: data.setupUrl,
        whatsappShareUrl: data.whatsappShareUrl,
        expiresAt: data.expiresAt,
      });
      showToast("تم توليد رابط تعيين كلمة المرور للعميل", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setIssuingInviteSlug(null);
    }
  };

  return (
    <>
      <div className="space-y-10 text-right">
        {/* Page Header */}
        <div className="p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-amber-500/20 shadow-xl space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>لوحة التحكم المركزية — منصة مكّن</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            {isSuperAdmin ? "إدارة الثيمات والعملاء" : "إعدادات حساب العميل"}
          </h1>
          <p className="text-slate-400 text-xs">
            {isSuperAdmin
              ? "تحكم بالثيم الافتراضي للمنصة وثيمات كل عميل على حدة — يُطبَّق فوراً على جميع صفحات الموقع."
              : "قم بتخصيص ثيم صفحة عميلك وإعداداتها من هنا."}
          </p>

          {/* Stats Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
            {[
              { label: "العملاء المسجلين", value: clients.length, icon: Users, color: "text-blue-400" },
              { label: "الثيم العالمي", value: SAUDI_OCCASIONS[globalTheme]?.shortName || "—", icon: Globe, color: "text-amber-400" },
              { label: "العملاء النشطين", value: clients.filter((c) => c.active).length, icon: CheckCircle2, color: "text-emerald-400" },
              { label: "المناسبات المتاحة", value: occasionsList.length, icon: Sparkles, color: "text-purple-400" },
            ].map((stat) => (
              <div key={stat.label} className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
                <stat.icon className={`w-4 h-4 ${stat.color}`} />
                <p className="text-lg font-black text-white">{stat.value}</p>
                <p className="text-[10px] text-slate-400">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── Section 1: Global Platform Theme ───────────────────────────── */}
        {isSuperAdmin && (
          <section id="global-theme" className="space-y-5">
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
              <div className="flex items-center gap-3">
                <Globe className="w-5 h-5 text-amber-400" />
                <h2 className="text-lg font-extrabold text-white">شعار المنصة</h2>
              </div>
              <p className="text-xs text-slate-400">
                يظهر في رأس موقع mken.live وتذييله ولوحة التحكم بعد الحفظ مباشرة.
              </p>
              <BrandLogoUploader
                value={platformLogo}
                enableSvgConvert={isSuperAdmin}
                svgTarget="platform"
                onPersist={async (logo) => {
                  const result = await setPlatformLogo(logo);
                  if (result.success) showToast(logo ? "تم حفظ شعار المنصة" : "تم إزالة شعار المنصة", "success");
                  else showToast(result.message || "تعذّر حفظ شعار المنصة", "error");
                  return result;
                }}
              />
            </div>

            <div className="flex items-center gap-3">
              <Globe className="w-5 h-5 text-amber-400" />
              <h2 className="text-lg font-extrabold text-white">الثيم الافتراضي للمنصة</h2>
              <span className="text-xs text-slate-500">← يُطبَّق على جميع صفحات مكّن ما لم يكن للعميل ثيم مخصص</span>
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
                        showToast(`تم اعتماد ثيم المنصة: ${occ.shortName}`, "success");
                      } else {
                        showToast(result.message || "تعذّر حفظ الثيم", "error");
                      }
                    }}
                    className={`p-4 rounded-2xl border text-right transition-all relative group ${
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

        {/* ── Section 2: Client Themes ──────────────────────────────────── */}
        <section id="clients" className="space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Users className="w-5 h-5 text-blue-400" />
              <h2 className="text-lg font-extrabold text-white">ثيمات العملاء</h2>
            </div>
            {isSuperAdmin && (
              <button
                onClick={() => setShowAddForm(!showAddForm)}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة عميل
              </button>
            )}
          </div>

          {/* Add Client Form */}
          {showAddForm && isSuperAdmin && (
            <div className="p-6 rounded-3xl bg-slate-900/90 border border-emerald-500/30 shadow-xl space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-emerald-400 flex items-center gap-2">
                  <Plus className="w-4 h-4" /> إضافة عميل جديد
                </h3>
                <button onClick={() => setShowAddForm(false)} className="text-slate-500 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { key: "slug", label: "المعرّف (slug) *", placeholder: "my-client", dir: "ltr" },
                  { key: "name", label: "اسم المنشأة *", placeholder: "صالون النخبة" },
                  { key: "tagline", label: "الشعار القصير", placeholder: "احجز وادخل بدون انتظار" },
                  { key: "phone", label: "رقم الهاتف", placeholder: "05XXXXXXXX / 01XXXXXXXX", dir: "ltr" },
                  { key: "whatsapp", label: "رقم واتساب", placeholder: "966XXXXXXXXX", dir: "ltr" },
                  { key: "location", label: "الموقع", placeholder: "الرياض، المملكة العربية السعودية" },
                  { key: "adminEmail", label: "إيميل الأدمن *", placeholder: "client@mken.live", dir: "ltr" },
                  ...(usePasswordSetupLink
                    ? []
                    : [{ key: "adminPassword", label: "رمز الأدمن *", placeholder: "Client#123", dir: "ltr" }]),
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
                  <label className="block text-xs font-bold text-slate-300">نوع المنشأة *</label>
                  <select
                    value={newClient.type || "cafe"}
                    onChange={(e) => {
                      const nextType = e.target.value as ClientRecord["type"];
                      setNewClient((prev) => ({
                        ...prev,
                        type: nextType,
                        activityId:
                          nextType === "cafe"
                            ? "drive-thru-cafe"
                            : nextType === "restaurant"
                              ? "restaurant"
                              : nextType === "salon"
                                ? "barber-salon"
                                : nextType === "hotel"
                                  ? "hotels"
                                  : undefined,
                      }));
                    }}
                    className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                  >
                    {Object.entries(TYPE_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>{label}</option>
                    ))}
                  </select>
                </div>

                {/* Password Setup Link Toggle */}
                <label className="sm:col-span-2 flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 cursor-pointer">
                  <div>
                    <p className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      إنشاء الحساب برابط تعيين كلمة المرور عبر العميل (موصى به)
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      يُنشئ الحساب بدون كلمة مرور ويصدر رابطاً آمناً لمرة واحدة ترسله للعميل عبر واتساب لينشئ رمزه السري بنفسه.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={usePasswordSetupLink}
                    onChange={(e) => setUsePasswordSetupLink(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 shrink-0"
                  />
                </label>

                {/* Theme Select */}
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300">الثيم الافتراضي</label>
                  <select
                    value={newClient.theme || "none"}
                    onChange={(e) => setNewClient((prev) => ({ ...prev, theme: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                  >
                    {themePicksForClient().map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                onClick={handleAddClient}
                disabled={
                  !newClient.slug ||
                  !newClient.name ||
                  !newClient.adminEmail ||
                  (!usePasswordSetupLink && !newClient.adminPassword)
                }
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm rounded-2xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                {usePasswordSetupLink ? "إنشاء الحساب وتوليد رابط كلمة المرور" : "إضافة العميل الآن"}
              </button>
            </div>
          )}

          {/* Clients Table */}
          <div className="overflow-hidden rounded-3xl border border-slate-800 bg-slate-900/90 shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-right">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60">
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">العميل</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">النوع</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">إيميل الأدمن</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">الثيم المخصص</th>
                    <th className="px-5 py-4 text-xs font-bold text-slate-400">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {clients.map((client) => {
                    const picks = themePicksForClient(client);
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
                          <span className="text-xs text-slate-300">{TYPE_LABELS[client.type] || client.type}</span>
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
                                  showToast(result.message || "تعذّر تغيير الثيم", "error");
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
                              title="تغيير الثيم"
                            >
                              <Palette className="w-3.5 h-3.5" />
                            </button>
                            <Link
                              href={`/subscriber/${client.slug}`}
                              target="_blank"
                              className="p-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 transition-colors"
                              title="معاينة الصفحة"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                            {isSuperAdmin && (
                              <button
                                onClick={() => handleGenerateInviteLink(client)}
                                disabled={issuingInviteSlug === client.slug}
                                className="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 transition-colors disabled:opacity-50"
                                title="إنشاء رابط تعيين كلمة المرور للعميل"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {isSuperAdmin && (
                              <button
                                onClick={() => setConfirmDelete(client.slug)}
                                className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
                                title="حذف العميل"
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

          {/* Password Setup Invite Modal */}
          {inviteModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
              <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl p-6 max-w-lg w-full text-right space-y-4 shadow-2xl">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-white flex items-center gap-2">
                    <KeyRound className="w-5 h-5 text-emerald-400" />
                    رابط تعيين كلمة المرور — {inviteModal.businessName}
                  </h3>
                  <button
                    onClick={() => setInviteModal(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  أرسل هذا الرابط للعميل ليقوم بإنشاء كلمة المرور الخاصة به والدخول مباشرة إلى لوحة التحكم.
                  الرابط آمن، صالح لمدة 72 ساعة، ويُستخدم لمرة واحدة فقط.
                </p>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 break-all font-mono text-[11px] text-emerald-300" dir="ltr">
                  {inviteModal.setupUrl}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(inviteModal.setupUrl);
                        showToast("تم نسخ رابط تعيين كلمة المرور", "success");
                      } catch {
                        showToast("تعذّر النسخ التلقائي — انسخ الرابط يدوياً", "error");
                      }
                    }}
                    className="flex-1 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    نسخ الرابط
                  </button>
                  {inviteModal.whatsappShareUrl && (
                    <a
                      href={inviteModal.whatsappShareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      إرسال عبر واتساب
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Confirm Delete Modal */}
          {confirmDelete && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
              <div className="bg-slate-900 border border-rose-800/50 rounded-3xl p-6 max-w-sm w-full text-right space-y-4 shadow-2xl">
                <h3 className="font-extrabold text-white flex items-center gap-2">
                  <Trash2 className="w-5 h-5 text-rose-400" />
                  تأكيد الحذف
                </h3>
                <p className="text-sm text-slate-400">
                  هل أنت متأكد من حذف العميل <strong className="text-white">{confirmDelete}</strong>؟ لا يمكن التراجع عن هذا الإجراء.
                </p>
                <div className="flex items-center gap-3 pt-2">
                  <button
                    onClick={() => {
                      removeClient(confirmDelete);
                      setConfirmDelete(null);
                    }}
                    className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl transition-all"
                  >
                    نعم، احذف
                  </button>
                  <button
                    onClick={() => setConfirmDelete(null)}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition-all"
                  >
                    إلغاء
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
