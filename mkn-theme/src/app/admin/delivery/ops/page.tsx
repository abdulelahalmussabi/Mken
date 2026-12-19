"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import {
  DELIVERY_STATUS_LABELS_AR,
  type DeliveryTaskRecord,
  type StuckTaskAlert,
} from "@/lib/mken/ronaq-delivery-types";
import { AlertTriangle, RefreshCw, ShieldAlert } from "lucide-react";

const ALERT_LABELS_AR: Record<StuckTaskAlert["alertType"], string> = {
  no_rider_assigned: "لم يُعيَّن مندوب",
  overdue_pickup: "تأخر استلام المندوب",
  overdue_delivery: "تأخر التسليم عن ETA",
  webhook_silence: "انقطاع تحديثات Webhook",
  dispatch_failed: "فشل إرسال المهمة",
};

export default function AdminDeliveryOpsPage() {
  const { isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [tenantFilter, setTenantFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [tasks, setTasks] = useState<DeliveryTaskRecord[]>([]);
  const [stuckAlerts, setStuckAlerts] = useState<StuckTaskAlert[]>([]);
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
  const [reasonByTask, setReasonByTask] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      const qs = tenantFilter ? `?tenant=${encodeURIComponent(tenantFilter)}` : "";
      const res = await fetch(`/api/admin/delivery/ops${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحميل عمليات التوصيل", "error");
        return;
      }
      setTasks(data.tasks || []);
      setStuckAlerts(data.stuckAlerts || []);
      setAuditLogs(data.auditLogs || []);
      setTableMissing(data.tableMissing === true);
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, tenantFilter, showToast]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const executeOpsAction = async (
    task: DeliveryTaskRecord,
    action: "retry" | "cancel"
  ) => {
    const reason = (reasonByTask[task.id] || "").trim();
    if (!reason) {
      showToast("يرجى كتابة سبب الإجراء لتسجيله في سجل التدقيق", "error");
      return;
    }
    const res = await fetch("/api/admin/delivery/ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantSlug: task.tenantSlug,
        taskId: task.id,
        action,
        reason,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "فشل تنفيذ الإجراء", "error");
      return;
    }
    showToast(data.message || "تم تنفيذ الإجراء وتوثيقه", "success");
    setReasonByTask((prev) => ({ ...prev, [task.id]: "" }));
    await load();
  };

  if (!isSuperAdmin) {
    return (
      <div className="p-8 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-center text-sm font-bold text-rose-300">
        هذه الصفحة مخصصة لفريق عمليات مكّن (Super Admin) فقط.
      </div>
    );
  }

  return (
    <div className="space-y-6 text-right" dir="rtl">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <ShieldAlert className="w-4 h-4" />
            <span>عمليات التوصيل المركزية — مكّن</span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-extrabold text-white">متابعة مهام التوصيل والتنبيهات العالقة</h1>
            <p className="text-xs text-slate-400 mt-1">
              رؤية تشغيلية عبر المنشآت مع الحفاظ على عزل بيانات كل تاجر وسجل تدقيق إلزامي لكل إجراء يدوي.
            </p>
          </div>
          <select
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100"
          >
            <option value="">جميع المنشآت</option>
            {clients.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name} ({c.slug})
              </option>
            ))}
          </select>
        </div>
      </div>

      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs">
          جداول التوصيل غير مطبّقة بعد في قاعدة البيانات (وضع القراءة الآمن).
        </div>
      )}

      {/* Stuck-Task Alerts */}
      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          <span>التنبيهات والمهام العالقة ({stuckAlerts.length})</span>
        </h2>
        {stuckAlerts.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد مهام عالقة حالياً.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {stuckAlerts.map((alert) => (
              <div
                key={`${alert.taskId}:${alert.alertType}`}
                className="p-4 rounded-2xl bg-rose-950/30 border border-rose-800/50 text-xs space-y-1"
              >
                <div className="flex items-center justify-between font-bold text-rose-200">
                  <span>{ALERT_LABELS_AR[alert.alertType]}</span>
                  <span>منذ {alert.minutesElapsed} دقيقة</span>
                </div>
                <p className="text-slate-300">
                  المنشأة: <span className="font-mono">{alert.tenantSlug}</span> · الطلب:{" "}
                  <span className="font-mono">#{alert.orderId}</span>
                </p>
                {alert.lastError && <p className="text-rose-300/90">{alert.lastError}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Tasks with Manual Retry / Cancel */}
      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-sm font-extrabold text-white">جميع المهام ({tasks.length})</h2>
        {tasks.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد مهام توصيل.</p>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => (
              <div
                key={task.id}
                className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-800 font-mono text-slate-200">
                      {task.tenantSlug}
                    </span>
                    <span className="font-mono text-amber-300">#{task.orderId}</span>
                    <span className="text-emerald-300 font-bold">
                      {DELIVERY_STATUS_LABELS_AR[task.status]}
                    </span>
                  </div>
                  <span className="text-slate-400">حالة الإرسال: {task.dispatchState}</span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="text"
                    placeholder="سبب الإجراء (إلزامي لسجل التدقيق)"
                    value={reasonByTask[task.id] || ""}
                    onChange={(e) =>
                      setReasonByTask((prev) => ({ ...prev, [task.id]: e.target.value }))
                    }
                    className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void executeOpsAction(task, "retry")}
                    className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold"
                  >
                    إعادة محاولة
                  </button>
                  <button
                    type="button"
                    onClick={() => void executeOpsAction(task, "cancel")}
                    className="px-3 py-1.5 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-300 font-bold"
                  >
                    إلغاء يدوي
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Audit Log */}
      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-sm font-extrabold text-white">سجل التدقيق الإداري ({auditLogs.length})</h2>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد إجراءات إدارية مسجلة بعد.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {auditLogs.map((log, idx) => (
              <div
                key={String(log.id || idx)}
                className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-3 flex-wrap"
              >
                <div>
                  <span className="font-bold text-emerald-300">{String(log.action || "")}</span>{" "}
                  · <span className="font-mono">{String(log.tenant_slug || "")}</span> ·{" "}
                  <span className="font-mono">#{String(log.order_id || "")}</span> —{" "}
                  <span className="text-slate-300">{String(log.reason || "")}</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  {String(log.actor_email || "")}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
