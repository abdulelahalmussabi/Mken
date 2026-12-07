"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import {
  Tv,
  Smartphone,
  QrCode,
  Printer,
  Copy,
  ExternalLink,
  Layers,
  Settings,
  UsersRound,
  ShieldCheck,
  Check,
  RefreshCw,
  Play,
  CheckCircle2,
  Clock,
  ArrowRight,
  Plus,
  AlertCircle,
  HelpCircle,
  PhoneCall,
  UserCheck,
  ArrowRightLeft,
  Pause,
  Download,
  Building2,
  CreditCard,
  KeyRound,
  Sparkles,
} from "lucide-react";

type QueueZone = {
  id: string;
  code: string;
  name: string;
  floor_or_building?: string | null;
  is_active?: boolean;
};

type QueueItem = {
  id: string;
  name: string;
  code: string;
  prefix: string;
  is_active?: boolean;
};

type CounterItem = {
  id: string;
  counter_number: number;
  name: string;
  operator_name?: string;
  status: "active" | "inactive" | "on_break" | "offline";
  current_ticket_id?: string | null;
  assigned_queue_ids?: string[];
  zone_id?: string | null;
};

type TicketItem = {
  id: string;
  ticket_number: string;
  code?: string;
  queue_name?: string;
  service_name?: string;
  status: "waiting" | "called" | "serving" | "completed" | "no_show" | "transferred";
  priority_level?: string;
  counter_name?: string;
  counter_number?: number;
  created_at: string;
  scheduled_time?: string | null;
  estimated_wait_minutes?: number;
};

type EntitlementInfo = {
  plan_tier: string;
  included_zones_quota: number;
  extra_zones_purchased: number;
  max_allowed_zones: number;
  active_zones_count: number;
  available_zones_remaining: number;
  extra_zone_unit_price_sar: number;
  on_premise_addon_enabled: boolean;
  on_premise_license_key?: string | null;
  license_expires_at?: string | null;
  license_status?: {
    valid: boolean;
    in_grace_period?: boolean;
    days_left_in_grace?: number;
  } | null;
};

export default function AdminQueueCommandCenter() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";

  // Active Main Tab
  const [activeTab, setActiveTab] = useState<"launchpad" | "counter" | "dispatcher" | "settings">("launchpad");

  // State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [zones, setZones] = useState<QueueZone[]>([]);
  const [selectedDisplayZone, setSelectedDisplayZone] = useState<string>("all");
  const [queues, setQueues] = useState<QueueItem[]>([]);
  const [counters, setCounters] = useState<CounterItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [selectedCounterId, setSelectedCounterId] = useState<string>("");
  const [activeTicket, setActiveTicket] = useState<TicketItem | null>(null);

  // Billing & Entitlements
  const [entitlement, setEntitlement] = useState<EntitlementInfo | null>(null);

  // Copy state tracker
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // New Zone Form
  const [newZoneName, setNewZoneName] = useState("");
  const [newZoneCode, setNewZoneCode] = useState("");
  const [newZoneFloor, setNewZoneFloor] = useState("");
  const [savingZone, setSavingZone] = useState(false);

  // KPI Stats
  const [stats, setStats] = useState({
    waitingNow: 0,
    activeCounters: 0,
    completedToday: 0,
    avgWaitMin: 5,
  });

  // Base domain origin
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

  useEffect(() => {
    if (isSuperAdmin && !selectedTenant && clients.length) {
      setSelectedTenant(clients[0].slug);
    }
  }, [isSuperAdmin, selectedTenant, clients]);

  // Load Data
  const loadQueueData = useCallback(async (isSilent = false) => {
    if (!tenant) return;
    if (!isSilent) setLoading(true);
    setRefreshing(true);
    setError("");

    try {
      // 1. Fetch public gate & general config
      const resGate = await fetch(`/api/v1/queue?action=public-gate&tenant=${encodeURIComponent(tenant)}`, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      const dataGate = await resGate.json();

      // 2. Fetch full config
      const resConfig = await fetch(`/api/v1/queue?action=config&tenant=${encodeURIComponent(tenant)}`, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      const dataConfig = await resConfig.json();

      if (dataConfig && dataConfig.ok) {
        setQueues(dataConfig.queues || []);
        setCounters(dataConfig.counters || []);
        if (dataConfig.counters && dataConfig.counters.length && !selectedCounterId) {
          setSelectedCounterId(dataConfig.counters[0].id);
        }

        const rawTickets: TicketItem[] = dataConfig.tickets || [];
        setTickets(rawTickets);

        // Calculate KPI stats
        const waiting = rawTickets.filter((t) => t.status === "waiting" || t.status === "called").length;
        const activeCnts = (dataConfig.counters || []).filter((c: CounterItem) => c.status === "active").length;
        const completed = dataGate.issued_today || rawTickets.filter((t) => t.status === "completed").length;

        setStats({
          waitingNow: waiting,
          activeCounters: activeCnts,
          completedToday: completed,
          avgWaitMin: dataConfig.est_wait_minutes || 6,
        });
      }

      // 3. Fetch Zones
      const resZones = await fetch(`/api/v1/queue?action=list-zones&tenant=${encodeURIComponent(tenant)}`, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      const dataZones = await resZones.json();
      if (dataZones && dataZones.ok) {
        setZones(dataZones.zones || []);
      }

      // 4. Fetch Billing & Entitlements
      const resBilling = await fetch(`/api/v1/queue?action=billing-summary&tenant=${encodeURIComponent(tenant)}`, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      const dataBilling = await resBilling.json();
      if (dataBilling && dataBilling.ok && dataBilling.entitlement) {
        setEntitlement(dataBilling.entitlement);
      }
    } catch (err: any) {
      console.error("[Queue Admin Error]", err);
      setError("تعذر تحديث بيانات الطابور. تأكد من اتصال الخادم.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tenant, selectedCounterId]);

  useEffect(() => {
    loadQueueData();
    const interval = setInterval(() => loadQueueData(true), 15000);
    return () => clearInterval(interval);
  }, [loadQueueData]);

  // Determine current active serving ticket for selected counter
  useEffect(() => {
    if (!selectedCounterId) {
      setActiveTicket(null);
      return;
    }
    const currentCounter = counters.find((c) => c.id === selectedCounterId);
    if (!currentCounter || !currentCounter.current_ticket_id) {
      setActiveTicket(null);
      return;
    }
    const found = tickets.find((t) => t.id === currentCounter.current_ticket_id);
    setActiveTicket(found || null);
  }, [selectedCounterId, counters, tickets]);

  // URLs
  const displayUrl = useMemo(() => {
    if (!origin || !tenant) return "";
    let url = `${origin}/queue-display.html?tenant=${encodeURIComponent(tenant)}`;
    if (selectedDisplayZone && selectedDisplayZone !== "all") {
      url += `&zone=${encodeURIComponent(selectedDisplayZone)}`;
    }
    return url;
  }, [origin, tenant, selectedDisplayZone]);

  const kioskUrl = useMemo(() => {
    if (!origin || !tenant) return "";
    return `${origin}/kiosk.html?tenant=${encodeURIComponent(tenant)}`;
  }, [origin, tenant]);

  const publicBookingUrl = useMemo(() => {
    if (!origin || !tenant) return "";
    return `${origin}/queue?tenant=${encodeURIComponent(tenant)}`;
  }, [origin, tenant]);

  const qrImageUrl = useMemo(() => {
    if (!publicBookingUrl) return "";
    return `https://api.qrserver.com/v1/create-qr-code/?size=400x400&margin=2&data=${encodeURIComponent(publicBookingUrl)}`;
  }, [publicBookingUrl]);

  // Copy helper
  const copyToClipboard = (text: string, key: string) => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      showToast("تم نسخ الرابط بنجاح 📋", "success");
      setTimeout(() => setCopiedKey(null), 2500);
    });
  };

  // Actions for counter operations
  const handleCallNext = async () => {
    if (!selectedCounterId) {
      showToast("يرجى اختيار الكاونتر أولاً", "error");
      return;
    }
    try {
      const res = await fetch(`/api/v1/queue?action=call-next&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ counterId: selectedCounterId }),
      });
      const data = await res.json();
      if (data.ok && data.ticket) {
        showToast(`تم استدعاء التذكرة (${data.ticket.ticket_number || data.ticket.code}) بنجاح 🔔`, "success");
        loadQueueData(true);
      } else {
        showToast(data.error || "لا توجد تذاكر انتظار في المسارات المخصصة لهذا الكاونتر", "info");
      }
    } catch (e: any) {
      showToast(e.message || "حدث خطأ أثناء الاستدعاء", "error");
    }
  };

  const handleStartServing = async () => {
    if (!activeTicket) return;
    try {
      const res = await fetch(`/api/v1/queue?action=start-service&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ticketId: activeTicket.id, counterId: selectedCounterId }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast("بدأت الخدمة للمراجع الحالي", "success");
        loadQueueData(true);
      } else {
        showToast(data.error || "تعذر بدء الخدمة", "error");
      }
    } catch (e: any) {
      showToast(e.message || "خطأ في الاتصال", "error");
    }
  };

  const handleCompleteService = async () => {
    if (!activeTicket) return;
    try {
      const res = await fetch(`/api/v1/queue?action=complete-service&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ticketId: activeTicket.id, counterId: selectedCounterId }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast("تم إنهاء المعاملة بنجاح ✅", "success");
        loadQueueData(true);
      } else {
        showToast(data.error || "تعذر إنهاء المعاملة", "error");
      }
    } catch (e: any) {
      showToast(e.message || "خطأ في الاتصال", "error");
    }
  };

  const handleSnoozeNoShow = async () => {
    if (!activeTicket) return;
    try {
      const res = await fetch(`/api/v1/queue?action=snooze-ticket&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ticketId: activeTicket.id, counterId: selectedCounterId, minutes: 5 }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast("تم تأجيل التذكرة 5 دقائق لعدم الحضور (No-Show)", "info");
        loadQueueData(true);
      } else {
        showToast(data.error || "تعذر تأجيل التذكرة", "error");
      }
    } catch (e: any) {
      showToast(e.message || "خطأ في الاتصال", "error");
    }
  };

  // Add Zone Action
  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newZoneName || !newZoneCode) return;
    setSavingZone(true);
    try {
      const res = await fetch(`/api/v1/queue?action=upsert-zone&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: newZoneName.trim(),
          code: newZoneCode.trim().toUpperCase(),
          floor_or_building: newZoneFloor.trim() || null,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast("تمت إضافة مكتب الاستقبال بنجاح", "success");
        setNewZoneName("");
        setNewZoneCode("");
        setNewZoneFloor("");
        loadQueueData(true);
      } else if (data.code === "ZONE_QUOTA_EXCEEDED" || res.status === 402) {
        const confirmBuy = window.confirm(
          `⚠️ تنبيه الحصة:\n\n${data.error || "تم بلوغ الحد الأقصى لمكاتب الاستقبال المشمولة في باقتك."}\n\nهل ترغب بشراء مكتب استقبال إضافي الآن مقابل 149 ر.س/شهرياً (+15% ضريبة ZATCA)؟`
        );
        if (confirmBuy) {
          handlePurchaseExtraZone();
        }
      } else {
        showToast(data.error || "فشل حفظ المنطقة", "error");
      }
    } catch (e: any) {
      showToast(e.message || "خطأ في الاتصال", "error");
    } finally {
      setSavingZone(false);
    }
  };

  // Purchase Extra Zone
  const handlePurchaseExtraZone = async () => {
    const confirmed = window.confirm(
      "💳 تأكيد ترقية سعة مكاتب الاستقبال:\n\n- مكتب استقبال إضافي: 149.00 ر.س\n- ضريبة القيمة المضافة (15%): 22.35 ر.س\n- الإجمالي المستحق: 171.35 ر.س/شهرياً\n\nهل ترغب في تأكيد الترقية وإصدار الفاتورة الفورية؟"
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/v1/queue?action=purchase-extra-zones&tenant=${encodeURIComponent(tenant)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ quantity: 1 }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(`تمت ترقية السعة بنجاح! السعة الحالية: ${data.max_allowed_zones} مكاتب استقبال.`, "success");
        loadQueueData(true);
      } else {
        showToast(data.error || "تعذر إتمام عملية الترقية", "error");
      }
    } catch (e: any) {
      showToast(e.message || "خطأ في الاتصال", "error");
    }
  };

  // Print Entrance Poster Action
  const handlePrintEntrancePoster = () => {
    const posterWindow = window.open("", "_blank");
    if (!posterWindow) return;
    posterWindow.document.write(`
      <!DOCTYPE html>
      <html lang="ar" dir="rtl">
      <head>
        <meta charset="UTF-8">
        <title>ملصق حجز الدور الذكي | ${tenant}</title>
        <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700;800&display=swap" rel="stylesheet">
        <style>
          @page { size: A4 portrait; margin: 15mm; }
          body {
            font-family: 'IBM Plex Sans Arabic', sans-serif;
            margin: 0;
            padding: 20px;
            text-align: center;
            background: #ffffff;
            color: #0f172a;
          }
          .poster-box {
            border: 4px solid #0284c7;
            border-radius: 24px;
            padding: 40px 30px;
            max-width: 650px;
            margin: 0 auto;
            box-shadow: 0 10px 30px rgba(0,0,0,0.05);
          }
          .badge {
            display: inline-block;
            background: #e0f2fe;
            color: #0369a1;
            padding: 8px 24px;
            border-radius: 50px;
            font-size: 1.1rem;
            font-weight: 700;
            margin-bottom: 20px;
          }
          h1 { font-size: 2.2rem; margin: 0 0 12px 0; color: #0f172a; }
          p.lead { font-size: 1.25rem; color: #475569; margin: 0 0 30px 0; }
          .qr-img {
            width: 280px;
            height: 280px;
            margin: 0 auto 24px auto;
            display: block;
            border: 2px solid #e2e8f0;
            border-radius: 16px;
            padding: 10px;
          }
          .steps {
            display: flex;
            justify-content: space-around;
            margin: 30px 0 20px 0;
            border-top: 1px dashed #cbd5e1;
            padding-top: 20px;
          }
          .step-item { flex: 1; font-size: 1rem; color: #334155; }
          .step-num {
            display: block;
            width: 32px;
            height: 32px;
            background: #0284c7;
            color: #fff;
            border-radius: 50%;
            margin: 0 auto 8px auto;
            line-height: 32px;
            font-weight: 800;
          }
          .footer { font-size: 0.85rem; color: #94a3b8; margin-top: 20px; }
        </style>
      </head>
      <body>
        <div class="poster-box">
          <div class="badge">🚀 خدمة ذاتية بدون انتظار</div>
          <h1>احجز دورك الآن من جوالك</h1>
          <p class="lead">امسح رمز الاستجابة السريعة (QR) بكاميرا هاتفك لتأكيد وصولك وتتبع تذكرتك مباشرة</p>
          <img src="${qrImageUrl}" class="qr-img" alt="QR Code" />
          <div class="steps">
            <div class="step-item"><span class="step-num">1</span>افتح كاميرا الجوال</div>
            <div class="step-item"><span class="step-num">2</span>امسح الباركود</div>
            <div class="step-item"><span class="step-num">3</span>تابع دورك براحة</div>
          </div>
          <div class="footer">نظام الطوابير الذكي | منصة مَكَن (${tenant})</div>
        </div>
        <script>
          window.onload = function() { window.print(); };
        </script>
      </body>
      </html>
    `);
    posterWindow.document.close();
  };

  return (
    <div className="space-y-8 pb-16">
      {/* Top Banner & Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-6">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-extrabold text-slate-100">مركز قيادة الطابور والخدمات (Queue Hub)</h1>
            <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              بث حي متزامن
            </span>
          </div>
          <p className="text-slate-400 text-sm">
            إدارة متكاملة لشاشات العرض، أكشاك الخدمة الذاتية، خدمة الكاونترات، ومكاتب الاستقبال للمنشأة ({tenant}).
          </p>
        </div>

        <div className="flex items-center gap-3">
          {isSuperAdmin && (
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-300">
              <span>المنشأة:</span>
              <select
                value={selectedTenant}
                onChange={(e) => setSelectedTenant(e.target.value)}
                className="bg-transparent text-emerald-400 font-bold outline-none cursor-pointer"
              >
                {clients.map((c) => (
                  <option key={c.slug} value={c.slug} className="bg-slate-900 text-slate-100">
                    {c.name} ({c.slug})
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => loadQueueData(false)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-all shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-emerald-400" : ""}`} />
            تحديث
          </button>
        </div>
      </div>

      {/* KPI Counters Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 mb-1">المنتظرون الآن</div>
            <div className="text-2xl font-extrabold text-amber-400">{stats.waitingNow}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 mb-1">كاونترات عاملة</div>
            <div className="text-2xl font-extrabold text-emerald-400">{stats.activeCounters}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <UserCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 mb-1">تذاكر اليوم المنجزة</div>
            <div className="text-2xl font-extrabold text-sky-400">{stats.completedToday}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 mb-1">متوسط الانتظار</div>
            <div className="text-2xl font-extrabold text-purple-400">~{stats.avgWaitMin} د</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex border-b border-slate-800 gap-2 overflow-x-auto pb-1 text-sm font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab("launchpad")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl transition-all border-b-2 ${
            activeTab === "launchpad"
              ? "border-emerald-500 text-emerald-400 bg-slate-900/60"
              : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/30"
          }`}
        >
          <Tv className="w-4 h-4" />
          الوصول السريع للشاشات والباركود
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("counter")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl transition-all border-b-2 ${
            activeTab === "counter"
              ? "border-emerald-500 text-emerald-400 bg-slate-900/60"
              : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/30"
          }`}
        >
          <PhoneCall className="w-4 h-4" />
          خدمة الكاونتر والنداء
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("dispatcher")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl transition-all border-b-2 ${
            activeTab === "dispatcher"
              ? "border-emerald-500 text-emerald-400 bg-slate-900/60"
              : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/30"
          }`}
        >
          <Layers className="w-4 h-4" />
          لوحة الإشراف والمراقبة
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl transition-all border-b-2 ${
            activeTab === "settings"
              ? "border-emerald-500 text-emerald-400 bg-slate-900/60"
              : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/30"
          }`}
        >
          <Settings className="w-4 h-4" />
          مكاتب الاستقبال والتراخيص
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: LAUNCHPAD & SCREENS & DIRECT QR POSTER                            */}
      {/* ========================================================================= */}
      {activeTab === "launchpad" && (
        <div className="space-y-8 animate-fadeIn">
          {/* Launchpad Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Card 1: TV Display */}
            <div className="bg-slate-900/70 border border-slate-800 hover:border-sky-500/40 rounded-2xl p-6 flex flex-col justify-between transition-all group">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400">
                    <Tv className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300">
                    شاشة التلفزيون
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-100 mb-1.5">شاشة الانتظار العامة (TV Display)</h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-4">
                  مخصصة للشاشات الكبيرة في صالة الانتظار. تشمل النداء الصوتي الآلي (TTS)، جدول الكاونترات، وتحديثات SSE اللحظية.
                </p>

                {/* Optional Zone Scoping */}
                {zones.length > 0 && (
                  <div className="mb-4 bg-slate-950/80 p-2.5 rounded-xl border border-slate-800">
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      تخصيص الشاشة لمنطقة استقبال محددة:
                    </label>
                    <select
                      value={selectedDisplayZone}
                      onChange={(e) => setSelectedDisplayZone(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 text-xs text-slate-200 rounded-lg p-1.5 outline-none cursor-pointer"
                    >
                      <option value="all">كل مناطق المنشأة (شاشة عامة موحدة)</option>
                      {zones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name} ({z.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex items-center gap-2">
                <a
                  href={displayUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-sky-600/20"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  فتح الشاشة ↗
                </a>
                <button
                  type="button"
                  onClick={() => copyToClipboard(displayUrl, "display")}
                  className="p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-all"
                  title="نسخ الرابط"
                >
                  {copiedKey === "display" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Card 2: Self Kiosk */}
            <div className="bg-slate-900/70 border border-slate-800 hover:border-emerald-500/40 rounded-2xl p-6 flex flex-col justify-between transition-all group">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                    <Smartphone className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300">
                    جهاز اللمس الذاتي
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-100 mb-1.5">كشك الخدمة الذاتية (Self Kiosk)</h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-4">
                  مخصص لأجهزة الأكشاك والآيباد في مدخل الاستقبال. يتيح تسجيل الوصول الذاتي للمواعيد بالهوية الوطنية أو الباركود، والطباعة الفورية.
                </p>
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex items-center gap-2">
                <a
                  href={kioskUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-emerald-600/20"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  تشغيل الكشك ↗
                </a>
                <button
                  type="button"
                  onClick={() => copyToClipboard(kioskUrl, "kiosk")}
                  className="p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-all"
                  title="نسخ الرابط"
                >
                  {copiedKey === "kiosk" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Card 3: Visitor Booking */}
            <div className="bg-slate-900/70 border border-slate-800 hover:border-purple-500/40 rounded-2xl p-6 flex flex-col justify-between transition-all group">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400">
                    <UsersRound className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-300">
                    حجز الجوال
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-100 mb-1.5">صفحة حجز الزوار (Public Mobile)</h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-4">
                  الرابط العام المخصص للمراجعين لحجز رقم في الطابور ومتابعة دورهم لحظياً من هواتفهم دون الحاجة لتثبيت أي تطبيق.
                </p>
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex items-center gap-2">
                <a
                  href={publicBookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-purple-600/20"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  معاينة الحجز ↗
                </a>
                <button
                  type="button"
                  onClick={() => copyToClipboard(publicBookingUrl, "booking")}
                  className="p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-all"
                  title="نسخ الرابط"
                >
                  {copiedKey === "booking" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Direct QR Code Poster Section */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 border border-slate-800 rounded-3xl p-8 shadow-xl">
            <div className="flex flex-col md:flex-row items-center gap-8 justify-between">
              <div className="space-y-4 max-w-xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30">
                  <Sparkles className="w-3.5 h-3.5" />
                  ملصق الدخول الذاتي الفوري
                </div>
                <h2 className="text-2xl font-black text-slate-100">رمز الاستجابة السريعة (QR Code) للمنشأة</h2>
                <p className="text-sm text-slate-400 leading-relaxed">
                  اطبع هذا الملصق وعلقه على مدخل المنشأة أو بجوار الاستقبال. يتيح للمراجعين مسح الرمز بكاميرا الجوال وحجز دورهم فوراً ومتابعة زمن الانتظار دون ملامسة أو ازدحام.
                </p>

                <div className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl text-xs font-mono text-slate-400 break-all select-all">
                  {publicBookingUrl}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handlePrintEntrancePoster}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-600/20"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة ملصق مدخل المنشأة (A4 Poster)
                  </button>

                  <a
                    href={qrImageUrl}
                    download={`mken-queue-qr-${tenant}.png`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold transition-all"
                  >
                    <Download className="w-4 h-4" />
                    تحميل صورة الـ QR
                  </a>

                  <button
                    type="button"
                    onClick={() => copyToClipboard(publicBookingUrl, "qrlink")}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold transition-all"
                  >
                    {copiedKey === "qrlink" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    نسخ الرابط
                  </button>
                </div>
              </div>

              {/* QR Preview Card */}
              <div className="bg-white p-6 rounded-2xl shadow-2xl border-4 border-slate-800/40 text-center flex flex-col items-center">
                <span className="text-slate-900 font-extrabold text-sm mb-2">{tenant.toUpperCase()}</span>
                <img
                  src={qrImageUrl}
                  alt="QR Code"
                  className="w-52 h-52 object-contain rounded-lg border border-slate-200"
                />
                <span className="text-[11px] font-bold text-slate-500 mt-2">امسح بكاميرا الجوال لحجز دورك</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: COUNTER TERMINAL & CALLING WORKSPACE                              */}
      {/* ========================================================================= */}
      {activeTab === "counter" && (
        <div className="space-y-6 animate-fadeIn">
          {/* Counter Selector Bar */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-slate-400">الكاونتر الحالي:</span>
              <select
                value={selectedCounterId}
                onChange={(e) => setSelectedCounterId(e.target.value)}
                className="bg-slate-950 border border-slate-700 text-sm font-bold text-emerald-400 rounded-xl px-4 py-2 outline-none cursor-pointer"
              >
                {counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    كاونتر {c.counter_number} — {c.name} ({c.operator_name || "بدون مشغل"})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">حالة الكاونتر:</span>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                نشط وجاهز للخدمة
              </span>
            </div>
          </div>

          {/* Active Serving Card */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
                <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                  <PhoneCall className="w-5 h-5 text-emerald-400" />
                  المراجع الحالي قيد الخدمة (Serving Now)
                </h3>
                {activeTicket && (
                  <span className="px-2 py-0.5 rounded text-xs font-mono font-bold bg-amber-500/10 text-amber-300">
                    {activeTicket.priority_level === "scheduled_appointment" ? "⭐ موعد مجدول" : "عادي FIFO"}
                  </span>
                )}
              </div>

              {activeTicket ? (
                <div className="space-y-6">
                  <div className="flex items-center justify-between bg-slate-950/80 border border-slate-800 p-6 rounded-2xl">
                    <div>
                      <div className="text-xs font-bold text-slate-400 mb-1">رقم التذكرة:</div>
                      <div className="text-5xl font-black text-emerald-400 tracking-wider">
                        {activeTicket.ticket_number || activeTicket.code}
                      </div>
                      <div className="text-xs text-slate-400 mt-2">
                        الخدمة: <strong className="text-slate-200">{activeTicket.service_name || activeTicket.queue_name}</strong>
                      </div>
                    </div>

                    <div className="text-left space-y-1">
                      <div className="text-xs text-slate-400">وقت الإصدار:</div>
                      <div className="text-sm font-mono text-slate-200">
                        {new Date(activeTicket.created_at).toLocaleTimeString("ar-SA")}
                      </div>
                      <div className="text-xs text-slate-400 mt-2">الحالة:</div>
                      <div className="text-xs font-bold text-sky-400 uppercase">{activeTicket.status}</div>
                    </div>
                  </div>

                  {/* Operational Buttons */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <button
                      type="button"
                      onClick={handleStartServing}
                      className="px-4 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-md shadow-emerald-600/20"
                    >
                      <Play className="w-4 h-4" />
                      بدء الخدمة
                    </button>

                    <button
                      type="button"
                      onClick={handleCompleteService}
                      className="px-4 py-3 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-md shadow-sky-600/20"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      إنهاء الخدمة
                    </button>

                    <button
                      type="button"
                      onClick={handleSnoozeNoShow}
                      className="px-4 py-3 bg-amber-600/80 hover:bg-amber-600 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all"
                    >
                      <Pause className="w-4 h-4" />
                      غياب (تأجيل 5د)
                    </button>

                    <button
                      type="button"
                      onClick={handleCallNext}
                      className="px-4 py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-md shadow-purple-600/20"
                    >
                      <ArrowRight className="w-4 h-4" />
                      النداء التالي
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 space-y-4">
                  <div className="w-16 h-16 rounded-full bg-slate-800 text-slate-500 flex items-center justify-center mx-auto">
                    <UsersRound className="w-8 h-8" />
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-slate-300">لا يوجد مراجع قيد الخدمة حالياً</h4>
                    <p className="text-xs text-slate-500">اضغط على زر استدعاء العميل التالي لبدء خدمة التذكرة الأولى في الطابور.</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCallNext}
                    className="inline-flex items-center gap-2 px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-bold transition-all shadow-lg shadow-emerald-600/20"
                  >
                    <PhoneCall className="w-4 h-4" />
                    استدعاء العميل التالي الآن 🔔
                  </button>
                </div>
              )}
            </div>

            {/* Waiting Queue List for this Counter */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-sm font-bold text-slate-200 mb-4 pb-2 border-b border-slate-800 flex items-center justify-between">
                <span>تذاكر الانتظار التالية</span>
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400">
                  {tickets.filter((t) => t.status === "waiting").length} في الانتظار
                </span>
              </h3>

              <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                {tickets
                  .filter((t) => t.status === "waiting")
                  .slice(0, 10)
                  .map((t, idx) => (
                    <div
                      key={t.id}
                      className="p-3 bg-slate-950/70 border border-slate-800/80 rounded-xl flex items-center justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-6 h-6 rounded-full bg-slate-800 text-slate-400 text-xs flex items-center justify-center font-mono">
                          {idx + 1}
                        </span>
                        <div>
                          <div className="text-sm font-bold text-slate-200 font-mono">
                            {t.ticket_number || t.code}
                          </div>
                          <div className="text-[11px] text-slate-400">{t.service_name || t.queue_name}</div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        {new Date(t.created_at).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  ))}

                {tickets.filter((t) => t.status === "waiting").length === 0 && (
                  <div className="text-center py-10 text-slate-500 text-xs">
                    لا توجد تذاكر تنتظر الخدمة حالياً.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: DISPATCHER & HALL MONITOR                                          */}
      {/* ========================================================================= */}
      {activeTab === "dispatcher" && (
        <div className="space-y-6 animate-fadeIn">
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
              <div>
                <h3 className="text-base font-bold text-slate-100">سجل التذاكر وحالة الصالة اللحظية</h3>
                <p className="text-xs text-slate-400">مراقبة التذاكر، الحالات، وأوقات الانتظار لمسؤولي الصالة والمشرفين.</p>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">إجمالي التذاكر المسجلة:</span>
                <span className="text-xs font-bold text-slate-200 font-mono bg-slate-800 px-2 py-1 rounded-md">
                  {tickets.length} تذكرة
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-3 px-4">رقم التذكرة</th>
                    <th className="py-3 px-4">الخدمة / العيادة</th>
                    <th className="py-3 px-4">الأولوية</th>
                    <th className="py-3 px-4">الكاونتر</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4">وقت الحجز</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-300">
                  {tickets.map((t) => {
                    const statusBadge: Record<string, { label: string; class: string }> = {
                      waiting: { label: "في الانتظار", class: "bg-amber-500/10 text-amber-400" },
                      called: { label: "مستدعى 🔔", class: "bg-purple-500/10 text-purple-400 font-bold" },
                      serving: { label: "قيد الخدمة", class: "bg-emerald-500/10 text-emerald-400 font-bold" },
                      completed: { label: "مكتملة ✅", class: "bg-slate-800 text-slate-400" },
                      no_show: { label: "لم يحضر", class: "bg-rose-500/10 text-rose-400" },
                      transferred: { label: "محوّلة 🔄", class: "bg-sky-500/10 text-sky-400" },
                    };
                    const s = statusBadge[t.status] || { label: t.status, class: "bg-slate-800 text-slate-400" };

                    return (
                      <tr key={t.id} className="hover:bg-slate-800/30 transition-all">
                        <td className="py-3 px-4 font-bold font-mono text-slate-100">
                          {t.ticket_number || t.code}
                        </td>
                        <td className="py-3 px-4">{t.service_name || t.queue_name || "الاستقبال العام"}</td>
                        <td className="py-3 px-4">
                          {t.priority_level === "scheduled_appointment" ? (
                            <span className="text-amber-400 font-bold">موعد مسبق ⭐</span>
                          ) : (
                            <span className="text-slate-400">عادي (FIFO)</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-400">{t.counter_name || "—"}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded text-[11px] ${s.class}`}>{s.label}</span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-400">
                          {new Date(t.created_at).toLocaleTimeString("ar-SA")}
                        </td>
                      </tr>
                    );
                  })}

                  {tickets.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-10 text-slate-500">
                        لا توجد تذاكر مسجلة اليوم بعد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: SETTINGS & RECEPTION ZONES & ON-PREMISE LICENSING                  */}
      {/* ========================================================================= */}
      {activeTab === "settings" && (
        <div className="space-y-8 animate-fadeIn">
          {/* Subscription & Entitlements Banner */}
          {entitlement && (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
                <div>
                  <div className="text-xs font-bold text-slate-400 mb-1">باقة المنشأة وسعة مكاتب الاستقبال:</div>
                  <div className="flex items-center gap-3">
                    <span className="text-lg font-black text-sky-400 uppercase">{entitlement.plan_tier} TIER</span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
                      مكاتب مستخدمة: <strong>{entitlement.active_zones_count}</strong> من <strong>{entitlement.max_allowed_zones}</strong>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handlePurchaseExtraZone}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-sky-600/20"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة مكتب استقبال (+149 ر.س/شهرياً)
                </button>
              </div>

              {/* Quota Progress */}
              <div className="w-full bg-slate-950 rounded-full h-2.5 mb-2 overflow-hidden border border-slate-800">
                <div
                  className="bg-emerald-500 h-2.5 rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((entitlement.active_zones_count / entitlement.max_allowed_zones) * 100))}%`,
                  }}
                ></div>
              </div>
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>المشمول مجاناً في الباقة: {entitlement.included_zones_quota}</span>
                <span>المكاتب الإضافية المشتراة: {entitlement.extra_zones_purchased}</span>
              </div>
            </div>
          )}

          {/* Current Zones & Add Zone Form */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Zones List */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-base font-bold text-slate-100 mb-4 pb-2 border-b border-slate-800 flex items-center justify-between">
                <span>مكاتب ومناطق الاستقبال الحالية ({zones.length})</span>
                <span className="text-xs text-slate-400">Zones</span>
              </h3>

              <div className="space-y-3 max-h-[300px] overflow-y-auto">
                {zones.map((z) => (
                  <div
                    key={z.id}
                    className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl flex items-center justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-sm text-slate-200">{z.name}</strong>
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-sky-500/10 text-sky-400">
                          {z.code}
                        </span>
                      </div>
                      {z.floor_or_building && (
                        <div className="text-xs text-slate-500 mt-1">{z.floor_or_building}</div>
                      )}
                    </div>
                    <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400">
                      نشط
                    </span>
                  </div>
                ))}

                {zones.length === 0 && (
                  <div className="text-center py-8 text-slate-500 text-xs">
                    النظام يعمل حالياً بوضع الاستقبال العام الموحد. يمكنك إضافة مناطق مخصصة أدناه.
                  </div>
                )}
              </div>
            </div>

            {/* Add Zone Form */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-base font-bold text-slate-100 mb-4 pb-2 border-b border-slate-800">
                + إضافة مكتب / منطقة استقبال جديدة
              </h3>

              <form onSubmit={handleCreateZone} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-400 mb-1">
                    اسم مكتب الاستقبال / المنطقة:
                  </label>
                  <input
                    type="text"
                    required
                    value={newZoneName}
                    onChange={(e) => setNewZoneName(e.target.value)}
                    placeholder="مثال: استقبال العيادات الباطنية"
                    className="w-full bg-slate-950 border border-slate-700 text-xs text-slate-100 rounded-xl px-3.5 py-2.5 outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-1">
                      كود المنطقة:
                    </label>
                    <input
                      type="text"
                      required
                      value={newZoneCode}
                      onChange={(e) => setNewZoneCode(e.target.value)}
                      placeholder="REC-01 أو CLINIC-A"
                      className="w-full bg-slate-950 border border-slate-700 text-xs text-slate-100 rounded-xl px-3.5 py-2.5 outline-none font-mono uppercase"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-1">
                      المبنى أو الدور (اختياري):
                    </label>
                    <input
                      type="text"
                      value={newZoneFloor}
                      onChange={(e) => setNewZoneFloor(e.target.value)}
                      placeholder="الدور الثاني"
                      className="w-full bg-slate-950 border border-slate-700 text-xs text-slate-100 rounded-xl px-3.5 py-2.5 outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingZone}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-emerald-600/20 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  {savingZone ? "جاري الحفظ..." : "حفظ مكتب الاستقبال"}
                </button>
              </form>
            </div>
          </div>

          {/* On-Premise Docker Package Card */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-100">
                    حزمة التشغيل المحلي المؤسسي المستقل (On-Premise Docker)
                  </h3>
                  <p className="text-xs text-slate-400">
                    تشغيل النظام بالكامل في شبكة المستشفى/المنشأة دون إنترنت (Air-Gapped) مع ترخيص Ed25519 وموزع PgBouncer.
                  </p>
                </div>
              </div>

              {entitlement?.on_premise_addon_enabled ? (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                  ✅ مرخصة ومفعلة
                </span>
              ) : (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-slate-700">
                  إضافة مدفوعة (4,999 ر.س/سنوياً)
                </span>
              )}
            </div>

            {entitlement?.on_premise_addon_enabled && entitlement.on_premise_license_key ? (
              <div className="space-y-4 pt-2">
                <div>
                  <label className="block text-xs font-bold text-slate-400 mb-1">
                    مفتاح الترخيص الرقمي (Ed25519 License Key):
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={entitlement.on_premise_license_key}
                      className="flex-1 bg-slate-950 border border-slate-800 text-sky-400 font-mono text-xs rounded-xl px-3 py-2 outline-none select-all"
                    />
                    <button
                      type="button"
                      onClick={() => copyToClipboard(entitlement.on_premise_license_key!, "lic")}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                    >
                      {copiedKey === "lic" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                      نسخ
                    </button>
                  </div>
                </div>

                <div className="text-xs text-slate-400 flex flex-wrap justify-between gap-2 pt-2">
                  <span>
                    تاريخ انتهاء الترخيص:{" "}
                    <strong className="text-slate-200 font-mono">
                      {entitlement.license_expires_at
                        ? new Date(entitlement.license_expires_at).toLocaleDateString("ar-SA")
                        : "مستمر"}
                    </strong>
                  </span>
                  <span>فترة السماح التلقائية: <strong>14 يوماً بعد الانتهاء</strong></span>
                </div>
              </div>
            ) : (
              <div className="pt-2 flex items-center justify-between">
                <span className="text-xs text-slate-400">
                  تشمل رخصة Ed25519 الرقمية، وحاوية PgBouncer لـ 600+ عيادة، ودعم البث اللحظي عبر Nginx.
                </span>
                <span className="text-xs font-bold text-emerald-400">
                  تواصل مع إدارة مَكَن لتفعيل الحزمة المحلية
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
