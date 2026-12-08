"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { InventoryItem } from "@/lib/mken/inventory";
import type { BomLine, StocktakeSession } from "@/lib/mken/finance";
import { ClipboardCheck, Layers, Plus, RefreshCw, Save, Trash2 } from "lucide-react";

const UNITS = ["حبة", "لتر", "مل", "عبوة", "جالون", "كجم", "علبة"];

function money(v: number) {
  return `${(Number(v) || 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export default function AdminStocktakingPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [stocktakes, setStocktakes] = useState<StocktakeSession[]>([]);
  const [itemUnits, setItemUnits] = useState<Record<string, string>>({});
  const [serviceBom, setServiceBom] = useState<Record<string, BomLine[]>>({});
  const [services, setServices] = useState<Array<{ id: string; title: string }>>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"full" | "partial">("full");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (!isSuperAdmin || !clients.length || selectedTenant) return;
    const requested =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("client")?.trim().toLowerCase() || ""
        : "";
    const matched = requested ? clients.find((c) => c.slug.toLowerCase() === requested) : null;
    setSelectedTenant(matched ? matched.slug : clients[0].slug);
  }, [isSuperAdmin, selectedTenant, clients]);

  const load = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const [stkRes, bomRes] = await Promise.all([
        fetch(`/api/stocktaking${query}`),
        fetch(`/api/inventory/bom${query}`),
      ]);
      const [stkData, bomData] = await Promise.all([stkRes.json(), bomRes.json()]);
      if (stkRes.ok && stkData.success) {
        const items: InventoryItem[] = stkData.inventory || [];
        setInventory(items);
        setStocktakes(stkData.stocktakes || []);
        setCounts(Object.fromEntries(items.map((i) => [i.id, String(i.quantity)])));
      }
      if (bomRes.ok && bomData.success) {
        setItemUnits(bomData.itemUnits || {});
        setServiceBom(bomData.serviceBom || {});
        setServices(bomData.services || []);
      }
    } catch {
      showToast("تعذّر تحميل بيانات الجرد والربط", "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, query, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const submitStocktake = async () => {
    const lines = inventory
      .filter((item) => mode === "full" || Number(counts[item.id]) !== item.quantity)
      .map((item) => ({
        inventoryItemId: item.id,
        actualQty: Number(counts[item.id] ?? item.quantity),
        reason: reasons[item.id] || "",
      }));
    if (lines.length === 0) {
      showToast("لا توجد أصناف معدّلة للجرد", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/stocktaking${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, notes: notes.trim(), lines }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر اعتماد الجرد", "error");
        return;
      }
      showToast("تم اعتماد الجرد وتحديث الأرصدة وتسجيل الفروقات", "success");
      setNotes("");
      setReasons({});
      await load();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSaving(false);
    }
  };

  const saveBomAndUnits = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/inventory/bom${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemUnits, serviceBom }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حفظ وحدات القياس وربط المواد", "error");
        return;
      }
      showToast("تم حفظ وحدات القياس وربط المواد الاستهلاكية بالخدمات (BOM)", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSaving(false);
    }
  };

  const addBomRow = (serviceId: string) => {
    if (!inventory.length) return;
    setServiceBom((prev) => ({
      ...prev,
      [serviceId]: [...(prev[serviceId] || []), { inventoryItemId: inventory[0].id, qtyPerService: 0.1 }],
    }));
  };

  const totalPreviewVariance = inventory.reduce((sum, item) => {
    const actual = Number(counts[item.id] ?? item.quantity);
    const diff = (Number.isFinite(actual) ? actual : item.quantity) - item.quantity;
    return sum + diff * item.costPrice;
  }, 0);

  return (
    <div className="space-y-6 text-right">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>الجرد وربط المواد الاستهلاكية (BOM)</span>
          </div>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold text-white">الجرد الفعلي وضبط الهدر + وصفات المواد</h1>
          <p className="text-xs text-slate-400 mt-1">
            قارن الرصيد الدفتري بالفعلي لكشف أي هدر في الصابون والملمعات، واربط المواد الاستهلاكية بكل خدمة لتُخصم تلقائياً عند البيع.
          </p>
        </div>

        {isSuperAdmin && (
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">المنشأة</label>
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenant(e.target.value)}
              className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100"
            >
              {clients.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Stocktake Session */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h2 className="text-base font-extrabold text-white">جلسة جرد جديدة</h2>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setMode("full")}
              className={`px-3 py-1.5 rounded-xl font-bold ${mode === "full" ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}
            >
              جرد دوري كامل
            </button>
            <button
              type="button"
              onClick={() => setMode("partial")}
              className={`px-3 py-1.5 rounded-xl font-bold ${mode === "partial" ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}
            >
              جرد جزئي (المعدّل فقط)
            </button>
          </div>
        </div>

        {inventory.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">أضف أصنافاً في المخزون أولاً لإجراء الجرد.</p>
        ) : (
          <div className="space-y-2.5">
            {inventory.map((item) => {
              const actual = Number(counts[item.id] ?? item.quantity);
              const diff = (Number.isFinite(actual) ? actual : item.quantity) - item.quantity;
              const diffVal = diff * item.costPrice;
              return (
                <div key={item.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-3 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs">
                  <div className="sm:col-span-3">
                    <p className="font-bold text-white text-sm">{item.name}</p>
                    <p className="text-slate-400">دفتري: {item.quantity} · تكلفة: {money(item.costPrice)}</p>
                  </div>
                  <select
                    value={itemUnits[item.id] || "حبة"}
                    onChange={(e) => setItemUnits((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    className="sm:col-span-2 px-2.5 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={counts[item.id] ?? String(item.quantity)}
                    onChange={(e) => setCounts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    className="sm:col-span-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white"
                    placeholder="الفعلي"
                  />
                  <div className={`sm:col-span-2 font-extrabold ${diff < 0 ? "text-rose-400" : diff > 0 ? "text-emerald-400" : "text-slate-400"}`}>
                    {diff === 0 ? "مطابق" : `${diff > 0 ? "+" : ""}${diff.toFixed(2)} (${money(diffVal)})`}
                  </div>
                  <input
                    value={reasons[item.id] || ""}
                    onChange={(e) => setReasons((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    placeholder="سبب الفرق (هدر، تالف...)"
                    className="sm:col-span-3 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-white"
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <p className="text-xs text-slate-300">
            إجمالي أثر الفروقات المالي:{" "}
            <strong className={totalPreviewVariance < 0 ? "text-rose-400" : "text-emerald-300"}>
              {money(totalPreviewVariance)}
            </strong>
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظة جلسة الجرد..."
              className="px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white"
            />
            <button
              type="button"
              disabled={saving || inventory.length === 0}
              onClick={submitStocktake}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs disabled:opacity-50"
            >
              {saving ? "جارٍ الاعتماد..." : "اعتماد الجرد وتحديث الأرصدة"}
            </button>
          </div>
        </div>
      </div>

      {/* Service BOM & Units */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              ربط المواد الاستهلاكية بالخدمات (BOM — خصم تلقائي مع كل فاتورة)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              مثال: عند بيع «غسيل كامل»، يُخصم تلقائياً 0.15 لتر شامبو + 0.05 لتر ملمع إطارات من المخزون.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={saveBomAndUnits}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            حفظ الوحدات وربط المواد
          </button>
        </div>

        <div className="space-y-3">
          {services.map((svc) => {
            const rows = serviceBom[svc.id] || [];
            return (
              <div key={svc.id} className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-white">{svc.title}</span>
                  <button
                    type="button"
                    onClick={() => addBomRow(svc.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-amber-300 text-xs font-bold"
                  >
                    <Plus className="w-3 h-3" />
                    ربط مادة
                  </button>
                </div>
                {rows.length === 0 ? (
                  <p className="text-[11px] text-slate-500">لا توجد مواد مرتبطة بهذه الخدمة بعد.</p>
                ) : (
                  rows.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-2 flex-wrap">
                      <select
                        value={row.inventoryItemId}
                        onChange={(e) =>
                          setServiceBom((prev) => ({
                            ...prev,
                            [svc.id]: (prev[svc.id] || []).map((r, i) =>
                              i === idx ? { ...r, inventoryItemId: e.target.value } : r
                            ),
                          }))
                        }
                        className="flex-1 min-w-[180px] px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white"
                      >
                        {inventory.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({itemUnits[it.id] || "حبة"})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={row.qtyPerService}
                        onChange={(e) =>
                          setServiceBom((prev) => ({
                            ...prev,
                            [svc.id]: (prev[svc.id] || []).map((r, i) =>
                              i === idx ? { ...r, qtyPerService: Number(e.target.value) || 0 } : r
                            ),
                          }))
                        }
                        className="w-28 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white"
                        placeholder="الكمية"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setServiceBom((prev) => ({
                            ...prev,
                            [svc.id]: (prev[svc.id] || []).filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Stocktake Audit History */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-base font-extrabold text-white">سجل جلسات الجرد والفروقات</h2>
        {stocktakes.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">لم تُنفَّذ أي جلسة جرد بعد.</p>
        ) : (
          <div className="space-y-2.5">
            {stocktakes.map((st) => (
              <div key={st.id} className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <p className="text-sm font-bold text-white">
                    جرد {st.mode === "full" ? "كامل" : "جزئي"} · {st.lines.length} أصناف · {st.createdBy}
                  </p>
                  <span className={`text-xs font-extrabold ${st.totalVarianceValue < 0 ? "text-rose-400" : "text-emerald-300"}`}>
                    أثر الفروقات: {money(st.totalVarianceValue)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  {new Date(st.createdAt).toLocaleString("ar-SA")} {st.notes ? `— ${st.notes}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
