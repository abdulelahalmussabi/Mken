"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Inbox,
  FileText,
  BarChart3,
  RefreshCw,
  Send,
  ShieldAlert,
  Tag,
  Trash2,
  Ban,
  Play,
} from "lucide-react";
import {
  CONNECTION_STATE_LABELS,
  COST_PAYER_LABELS,
  type WhatsappApiPublic,
  type WhatsappContactThread,
  type WhatsappLog,
  type WhatsappOutboxItem,
  type WhatsappTemplateRecord,
  type WhatsappUsageSummary,
} from "@/lib/mken/whatsapp-shared";
import { useLanguage } from "@/context/LanguageContext";

async function readJson(res: Response): Promise<{ ok: boolean; message?: string; data: Record<string, unknown> }> {
  const text = await res.text();
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    return {
      ok: res.ok && data.success !== false,
      message: typeof data.message === "string" ? data.message : undefined,
      data,
    };
  } catch {
    return { ok: false, message: `تعذّر قراءة رد الخادم (${res.status})`, data: {} };
  }
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ar-SA", { dateStyle: "short", timeStyle: "short" });
}

export function WhatsappConnectionBanner({
  config,
  tenantQuery,
  isSuperAdmin,
  tenant,
  onReload,
  showToast,
}: {
  config: WhatsappApiPublic;
  tenantQuery: string;
  isSuperAdmin: boolean;
  tenant: string;
  onReload: () => void;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}) {
  const [busy, setBusy] = useState(false);

  const runAction = async (action: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/whatsapp-settings${tenantQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const parsed = await readJson(res);
      if (!parsed.ok) {
        showToast(parsed.message || "تعذّر تنفيذ العملية", "error");
      } else {
        showToast(parsed.message || "تم التحديث بنجاح", "success");
        onReload();
      }
    } finally {
      setBusy(false);
    }
  };

  const state = config.connectionState;
  const tone =
    state === "connected"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-100"
      : state === "token_expiring" || state === "pending_verification"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-100"
        : "border-rose-500/30 bg-rose-500/10 text-rose-100";

  return (
    <div className={`rounded-2xl border p-4 space-y-3 ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {state === "connected" ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold">
                حالة قناة التاجر: {CONNECTION_STATE_LABELS[state] || state}
              </span>
              {config.qualityRating && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/30 border border-white/15">
                  الجودة: {config.qualityRating}
                </span>
              )}
              {config.messagingLimitTier && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/30 border border-white/15">
                  الحد اليومي: {config.messagingLimitTier}
                </span>
              )}
              {config.queuedCount > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-100 font-bold">
                  {config.queuedCount} رسالة في الطابور
                </span>
              )}
            </div>
            <p className="text-xs opacity-85 mt-1">
              {state === "connected"
                ? "هذه القناة مملوكة بالكامل للمنشأة ومعزولة عن باقي التجار وعن رقم منصة مكّن (B2B فقط)."
                : "عند فصل القناة أو انتهاء التوكن تُحفظ الرسائل الصادرة في طابور المنشأة (مع البريد البديل إن فُعّل) ولا تُرسل أبداً من رقم منصة مكّن أو أي تاجر آخر."}
            </p>
            {config.lastErrorMessage && (
              <p className="text-xs text-rose-200 mt-1 font-medium">آخر خطأ: {config.lastErrorMessage}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction("health_check")}
            className="px-3 py-1.5 rounded-xl bg-black/30 hover:bg-black/45 border border-white/15 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            فحص صحة القناة
          </button>
          {config.queuedCount > 0 && state === "connected" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction("drain_outbox")}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              إرسال المعلّق ({config.queuedCount})
            </button>
          )}
          {state !== "not_connected" && state !== "disconnected" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction("disconnect")}
              className="px-3 py-1.5 rounded-xl bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-bold disabled:opacity-50"
            >
              فصل القناة
            </button>
          )}
        </div>
      </div>

      {isSuperAdmin && (
        <div className="text-[11px] flex items-center gap-1.5 bg-black/25 rounded-lg px-3 py-1.5 border border-white/10">
          <ShieldAlert className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span>
            وضع مشرف المنصة (عرض معزول لمنشأة واحدة فقط: <strong>{tenant}</strong> — جميع عمليات القراءة والتعديل مسجّلة في سجل التدقيق).
          </span>
        </div>
      )}

      {!config.embeddedSignupAvailable && (
        <div className="text-[11px] bg-black/25 rounded-lg px-3 py-1.5 border border-white/10 opacity-90">
          التسجيل المدمج (Meta Embedded Signup) بانتظار اعتماد تطبيق ميتا (Meta Business Verification / App Review). يمكنك إكمال الربط الآن بأمان عبر إدخال بيانات أصول التاجر يدوياً في تبويب الإعدادات.
        </div>
      )}
    </div>
  );
}

export function WhatsappInboxTab({
  tenantQuery,
  templates,
  showToast,
}: {
  tenantQuery: string;
  templates: WhatsappTemplateRecord[];
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}) {
  const { t: _t } = useLanguage();
  const [threads, setThreads] = useState<WhatsappContactThread[]>([]);
  const [selectedPhone, setSelectedPhone] = useState("");
  const [messages, setMessages] = useState<WhatsappLog[]>([]);
  const [withinWindow, setWithinWindow] = useState(false);
  const [windowExpiresAt, setWindowExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyBody, setReplyBody] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [sending, setSending] = useState(false);

  // Contact CRM editor state
  const [displayName, setDisplayName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [savingContact, setSavingContact] = useState(false);

  const applyThreadFields = useCallback((t: WhatsappContactThread | null) => {
    setDisplayName(t?.displayName || "");
    setContactEmail(t?.email || "");
    setTagsInput(t ? t.tags.join(", ") : "");
    setNotesInput(t?.notes || "");
  }, []);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/whatsapp-inbox${tenantQuery}`);
      const parsed = await readJson(res);
      if (parsed.ok && Array.isArray(parsed.data.threads)) {
        const list = parsed.data.threads as WhatsappContactThread[];
        setThreads(list);
        if (!selectedPhone && list.length > 0) {
          setSelectedPhone(list[0].phone);
          applyThreadFields(list[0]);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [tenantQuery, selectedPhone, applyThreadFields]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/whatsapp-inbox${tenantQuery}`);
        const parsed = await readJson(res);
        if (!active) return;
        if (parsed.ok && Array.isArray(parsed.data.threads)) {
          const list = parsed.data.threads as WhatsappContactThread[];
          setThreads(list);
          if (list.length > 0) {
            setSelectedPhone((prev) => {
              if (prev) return prev;
              applyThreadFields(list[0]);
              return list[0].phone;
            });
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantQuery, applyThreadFields]);

  const currentThread = threads.find((t) => t.phone === selectedPhone) || null;

  const loadMessages = useCallback(async () => {
    if (!selectedPhone) {
      setMessages([]);
      return;
    }
    const sep = tenantQuery.includes("?") ? "&" : "?";
    const res = await fetch(`/api/whatsapp-inbox${tenantQuery}${sep}phone=${encodeURIComponent(selectedPhone)}`);
    const parsed = await readJson(res);
    if (parsed.ok) {
      setMessages(Array.isArray(parsed.data.messages) ? (parsed.data.messages as WhatsappLog[]) : []);
      setWithinWindow(Boolean(parsed.data.withinServiceWindow));
      setWindowExpiresAt(typeof parsed.data.windowExpiresAt === "string" ? parsed.data.windowExpiresAt : null);
    }
  }, [tenantQuery, selectedPhone]);

  useEffect(() => {
    if (!selectedPhone) return;
    let active = true;
    (async () => {
      const sep = tenantQuery.includes("?") ? "&" : "?";
      const res = await fetch(`/api/whatsapp-inbox${tenantQuery}${sep}phone=${encodeURIComponent(selectedPhone)}`);
      const parsed = await readJson(res);
      if (!active) return;
      if (parsed.ok) {
        setMessages(Array.isArray(parsed.data.messages) ? (parsed.data.messages as WhatsappLog[]) : []);
        setWithinWindow(Boolean(parsed.data.withinServiceWindow));
        setWindowExpiresAt(typeof parsed.data.windowExpiresAt === "string" ? parsed.data.windowExpiresAt : null);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantQuery, selectedPhone]);

  const approvedTemplates = templates.filter((t) => t.status === "APPROVED");

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPhone || !replyBody.trim()) return;
    setSending(true);
    try {
      const res = await fetch(`/api/whatsapp-inbox${tenantQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reply",
          phone: selectedPhone,
          body: replyBody.trim(),
          customerEmail: contactEmail.trim() || undefined,
          templateName: !withinWindow && selectedTemplate ? selectedTemplate : undefined,
        }),
      });
      const parsed = await readJson(res);
      if (parsed.ok) {
        setReplyBody("");
        showToast("تم إرسال الرد بنجاح", "success");
        void loadMessages();
        void loadThreads();
      } else if (parsed.data.queued) {
        setReplyBody("");
        showToast(parsed.message || "تم حفظ الرسالة في طابور المنشأة لعدم اتصال القناة", "info");
        void loadMessages();
      } else {
        showToast(parsed.message || "تعذّر الإرسال", "error");
      }
    } finally {
      setSending(false);
    }
  };

  const saveContact = async () => {
    if (!selectedPhone) return;
    setSavingContact(true);
    try {
      const tags = tagsInput
        .split(/[،,]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await fetch(`/api/whatsapp-inbox${tenantQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_contact",
          phone: selectedPhone,
          displayName,
          email: contactEmail,
          tags,
          notes: notesInput,
          markRead: true,
        }),
      });
      const parsed = await readJson(res);
      if (parsed.ok) {
        showToast("تم حفظ بيانات جهة الاتصال والملاحظات", "success");
        void loadThreads();
      } else {
        showToast(parsed.message || "تعذّر الحفظ", "error");
      }
    } finally {
      setSavingContact(false);
    }
  };

  const toggleDnc = async () => {
    if (!currentThread) return;
    const res = await fetch(`/api/whatsapp-inbox${tenantQuery}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set_dnc",
        phone: currentThread.phone,
        optedOut: !currentThread.optedOut,
      }),
    });
    const parsed = await readJson(res);
    if (parsed.ok) {
      showToast(currentThread.optedOut ? "تمت إزالة الرقم من قائمة المنع (DNC)" : "تمت إضافة الرقم لقائمة المنع (DNC)", "success");
      void loadThreads();
    } else {
      showToast(parsed.message || "تعذّر التحديث", "error");
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-4 rounded-2xl bg-slate-900/70 border border-slate-800 p-3 space-y-2 max-h-[600px] overflow-y-auto">
        <div className="flex items-center justify-between px-1 pb-2 border-b border-slate-800">
          <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
            <Inbox className="w-4 h-4 text-emerald-400" />
            صندوق الوارد المعزول ({threads.length})
          </span>
          <button
            type="button"
            onClick={() => void loadThreads()}
            className="text-xs text-slate-400 hover:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
        {threads.length === 0 ? (
          <p className="text-xs text-slate-400 p-4 text-center">{_t("admin.whatsapp.inbox.empty")}</p>
        ) : (
          threads.map((t) => (
            <button
              key={t.phone}
              type="button"
              onClick={() => {
                setSelectedPhone(t.phone);
                applyThreadFields(t);
              }}
              className={`w-full text-right p-3 rounded-xl border transition-colors ${
                selectedPhone === t.phone
                  ? "bg-emerald-500/15 border-emerald-500/40"
                  : "bg-slate-950/60 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white truncate">
                  {t.displayName || t.phone}
                </span>
                <span className="text-[10px] text-slate-400">{fmtTime(t.lastMessageAt)}</span>
              </div>
              <div className="text-[11px] text-slate-400 dir-ltr text-right">{t.phone}</div>
              <p className="text-[11px] text-slate-300 truncate mt-1">{t.lastMessagePreview || "—"}</p>
              <div className="flex flex-wrap gap-1 mt-1.5">
                {t.withinServiceWindow ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    نافذة 24س مفتوحة
                  </span>
                ) : (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                    خارج نافذة 24س
                  </span>
                )}
                {t.optedOut && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                    DNC
                  </span>
                )}
                {t.tags.slice(0, 2).map((tag) => (
                  <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">
                    #{tag}
                  </span>
                ))}
              </div>
            </button>
          ))
        )}
      </div>

      <div className="lg:col-span-5 rounded-2xl bg-slate-900/70 border border-slate-800 p-4 flex flex-col h-[600px]">
        {selectedPhone ? (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <div className="text-sm font-extrabold text-white">{displayName || selectedPhone}</div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <Clock className="w-3 h-3" />
                  {withinWindow
                    ? `نافذة خدمة العملاء مفتوحة حتى ${fmtTime(windowExpiresAt)}`
                    : "خارج نافذة 24 ساعة — يُشترط اختيار قالب معتمد من ميتا"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void toggleDnc()}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 ${
                  currentThread?.optedOut
                    ? "bg-rose-500/20 text-rose-200 border border-rose-500/40"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                <Ban className="w-3 h-3" />
                {currentThread?.optedOut ? "موقوف (DNC)" : "إيقاف (DNC)"}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.inbound ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.inbound
                        ? "bg-slate-800 text-slate-100"
                        : m.status === "queued"
                          ? "bg-amber-900/40 border border-amber-500/40 text-amber-100"
                          : "bg-emerald-600/90 text-white"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.body}</p>
                    <div className="text-[10px] opacity-75 mt-1 flex items-center gap-2">
                      <span>{fmtTime(m.createdAt)}</span>
                      {m.deliveryStatus && <span>• {m.deliveryStatus}</span>}
                      {m.status === "queued" && <span>{_t("admin.whatsapp.inbox.queuedBadge")}</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={sendReply} className="pt-3 border-t border-slate-800 space-y-2">
              {!withinWindow && (
                <select
                  value={selectedTemplate}
                  onChange={(e) => setSelectedTemplate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-500/40 text-xs text-amber-100"
                >
                  <option value="">{_t("admin.whatsapp.inbox.selectTemplate")}</option>
                  {approvedTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.name}>
                      {tpl.name} ({tpl.language} - {tpl.category})
                    </option>
                  ))}
                </select>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="اكتب ردك المباشر للعميل..."
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={sending || !replyBody.trim()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  إرسال
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            اختر محادثة من القائمة لعرضها
          </div>
        )}
      </div>

      <div className="lg:col-span-3 rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-3">
        <h3 className="text-xs font-extrabold text-white flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-sky-400" />
          بطاقة العميل (معزولة للمنشأة)
        </h3>
        {selectedPhone ? (
          <div className="space-y-2.5 text-xs">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">{_t("admin.whatsapp.crm.customerName")}</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">{_t("admin.whatsapp.crm.emailFallback")}</label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">{_t("admin.whatsapp.crm.tags")}</label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="VIP, عميل متكرر"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">{_t("admin.whatsapp.crm.internalNotes")}</label>
              <textarea
                rows={4}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <button
              type="button"
              disabled={savingContact}
              onClick={() => void saveContact()}
              className="w-full py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold disabled:opacity-50"
            >
              {savingContact ? "جارٍ الحفظ..." : "حفظ بطاقة العميل"}
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-400">{_t("admin.whatsapp.crm.selectThreadHint")}</p>
        )}
      </div>
    </div>
  );
}

export function WhatsappTemplatesTab({
  tenantQuery,
  templates,
  onReload,
  showToast,
}: {
  tenantQuery: string;
  templates: WhatsappTemplateRecord[];
  onReload: () => void;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}) {
  const { t: _t } = useLanguage();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("ar");
  const [category, setCategory] = useState<"UTILITY" | "MARKETING" | "AUTHENTICATION">("UTILITY");
  const [bodyText, setBodyText] = useState("");
  const [busy, setBusy] = useState(false);

  const syncFromMeta = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/whatsapp-templates${tenantQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      const parsed = await readJson(res);
      showToast(parsed.message || (parsed.ok ? "تمت المزامنة" : "فشلت المزامنة"), parsed.ok ? "success" : "error");
      if (parsed.ok) onReload();
    } finally {
      setBusy(false);
    }
  };

  const addDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/whatsapp-templates${tenantQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", name, language, category, status: "PENDING", bodyText }),
      });
      const parsed = await readJson(res);
      if (parsed.ok) {
        setName("");
        setBodyText("");
        showToast("تم حفظ القالب في سجل المنشأة", "success");
        onReload();
      } else {
        showToast(parsed.message || "تعذّر حفظ القالب", "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const removeTemplate = async (id: string) => {
    const sep = tenantQuery.includes("?") ? "&" : "?";
    const res = await fetch(`/api/whatsapp-templates${tenantQuery}${sep}id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const parsed = await readJson(res);
    if (parsed.ok) {
      showToast("تم حذف القالب", "success");
      onReload();
    } else {
      showToast(parsed.message || "تعذّر الحذف", "error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <FileText className="w-4 h-4 text-emerald-400" />
          قوالب رسائل المنشأة المعتمدة من ميتا
        </h2>
        <button
          type="button"
          disabled={busy}
          onClick={() => void syncFromMeta()}
          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
          مزامنة القوالب من Meta WABA
        </button>
      </div>

      <form onSubmit={addDraft} className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-2xl bg-slate-900/70 border border-slate-800 p-4 text-xs">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="اسم القالب (مثال: booking_reminder)"
          className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white dir-ltr"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as "UTILITY" | "MARKETING" | "AUTHENTICATION")}
          className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
        >
          <option value="UTILITY">{_t("admin.whatsapp.templates.catUtility")}</option>
          <option value="MARKETING">{_t("admin.whatsapp.templates.catMarketing")}</option>
          <option value="AUTHENTICATION">{_t("admin.whatsapp.templates.catAuth")}</option>
        </select>
        <input
          type="text"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          placeholder="ar"
          className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white dir-ltr"
        />
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold disabled:opacity-50"
        >
          تسجيل قالب
        </button>
        <input
          type="text"
          value={bodyText}
          onChange={(e) => setBodyText(e.target.value)}
          placeholder="نص القالب المرجعي (اختياري)"
          className="md:col-span-4 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
        />
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {templates.length === 0 ? (
          <div className="md:col-span-2 rounded-2xl bg-slate-900/50 border border-slate-800 p-6 text-center text-xs text-slate-400">
            لا توجد قوالب مسجّلة لهذه المنشأة. اضغط «مزامنة القوالب من Meta WABA» أو أضف قالباً مرجعياً.
          </div>
        ) : (
          templates.map((tpl) => (
            <div key={tpl.id} className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-xs text-white dir-ltr">{tpl.name}</div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      tpl.status === "APPROVED"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : tpl.status === "REJECTED"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {tpl.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeTemplate(tpl.id)}
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-slate-400">
                {tpl.category} • {tpl.language} • آخر مزامنة: {fmtTime(tpl.lastSyncedAt)}
              </div>
              {tpl.bodyText && <p className="text-xs text-slate-300 whitespace-pre-wrap">{tpl.bodyText}</p>}
              {tpl.rejectionReason && (
                <p className="text-[11px] text-rose-300">سبب الرفض: {tpl.rejectionReason}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function WhatsappUsageTab({
  tenantQuery,
}: {
  tenantQuery: string;
}) {
  const { t: _t } = useLanguage();
  const [usage, setUsage] = useState<WhatsappUsageSummary | null>(null);
  const [outbox, setOutbox] = useState<WhatsappOutboxItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/whatsapp-usage${tenantQuery}`);
        const parsed = await readJson(res);
        if (!active) return;
        if (parsed.ok) {
          setUsage((parsed.data.usage as WhatsappUsageSummary) || null);
          setOutbox(Array.isArray(parsed.data.outbox) ? (parsed.data.outbox as WhatsappOutboxItem[]) : []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantQuery]);

  if (loading) {
    return <div className="text-xs text-slate-400 p-6 text-center">{_t("admin.whatsapp.usage.loading")}</div>;
  }

  return (
    <div className="space-y-4">
      {usage && (
        <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-400" />
              الاستهلاك والفوترة (آخر 30 يوماً — أرقام فعلية من السجلات)
            </h2>
            <span className="text-[11px] text-slate-400">
              المصدر: {usage.source} • آخر مزامنة: {fmtTime(usage.lastSyncedAt)}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-lg font-extrabold text-white">{usage.totals.inbound}</div>
              <div className="text-[11px] text-slate-400">{_t("admin.whatsapp.usage.inbound")}</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-lg font-extrabold text-white">{usage.totals.outbound}</div>
              <div className="text-[11px] text-slate-400">{_t("admin.whatsapp.usage.outbound")}</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-lg font-extrabold text-emerald-300">{usage.totals.billableConversations}</div>
              <div className="text-[11px] text-slate-400">{_t("admin.whatsapp.usage.billable")}</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-lg font-extrabold text-amber-300">{usage.queuedCount}</div>
              <div className="text-[11px] text-slate-400">{_t("admin.whatsapp.usage.queued")}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
            <div className="rounded-lg bg-slate-950/60 p-2 border border-slate-800">Service: {usage.totals.byCategory.service}</div>
            <div className="rounded-lg bg-slate-950/60 p-2 border border-slate-800">Utility: {usage.totals.byCategory.utility}</div>
            <div className="rounded-lg bg-slate-950/60 p-2 border border-slate-800">Marketing: {usage.totals.byCategory.marketing}</div>
            <div className="rounded-lg bg-slate-950/60 p-2 border border-slate-800">Auth: {usage.totals.byCategory.authentication}</div>
            <div className="rounded-lg bg-slate-950/60 p-2 border border-slate-800">Other: {usage.totals.byCategory.unknown}</div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs space-y-1">
            <div className="font-bold text-slate-200">
              جهة دفع تكاليف ميتا: {COST_PAYER_LABELS[usage.costPayer]}
            </div>
            <p className="text-slate-400">{usage.pricingNote}</p>
            <div className="text-[11px] text-slate-500">
              الفترة: {fmtTime(usage.periodStart)} → {fmtTime(usage.periodEnd)}
            </div>
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-2">
        <h3 className="text-xs font-extrabold text-white">طابور الرسائل المعلّقة عند الفصل أو انتهاء التوكن ({outbox.length})</h3>
        {outbox.length === 0 ? (
          <p className="text-xs text-slate-400">{_t("admin.whatsapp.outbox.empty")}</p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {outbox.map((item) => (
              <div key={item.id} className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs flex flex-wrap justify-between gap-2">
                <div>
                  <div className="font-bold text-white dir-ltr">{item.phone}</div>
                  <p className="text-slate-300 mt-0.5">{item.body.slice(0, 140)}</p>
                  {item.errorMessage && <p className="text-[11px] text-amber-300 mt-0.5">{item.errorMessage}</p>}
                </div>
                <div className="text-left text-[11px] text-slate-400">
                  <div>الحالة: {item.status}</div>
                  <div>السبب: {item.queueReason}</div>
                  <div>{fmtTime(item.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
