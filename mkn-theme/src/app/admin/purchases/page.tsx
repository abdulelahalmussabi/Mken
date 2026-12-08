"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { InventoryItem } from "@/lib/mken/inventory";
import type { PurchaseInvoice, PurchasePaymentMethod, SupplierRecord } from "@/lib/mken/finance";
import { Plus, RefreshCw, ShoppingBag, Trash2, CheckCircle2 } from "lucide-react";

type DraftLine = { inventoryItemId: string; qty: string; unitCost: string };

const METHOD_LABELS: Record<PurchasePaymentMethod, string> = {
  cash: "نقد (من الصندوق)",
  transfer: "تحويل بنكي",
  credit: "آجل (على الحساب)",
};

function money(v: number) {
  return `${(Number(v) || 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export default function AdminPurchasesPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PurchasePaymentMethod>("cash");
  const [includeVat, setIncludeVat] = useState(true);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ inventoryItemId: "", qty: "1", unitCost: "0" }]);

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
    setPurchases([]);
    try {
      const res = await fetch(`/api/purchases${query}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحميل المشتريات", "error");
        return;
      }
      setInventory(data.inventory || []);
      setSuppliers(data.suppliers || []);
      setPurchases(data.purchases || []);
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, query, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const updateLine = (idx: number, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        const next = { ...line, ...patch };
        if (patch.inventoryItemId) {
          const found = inventory.find((it) => it.id === patch.inventoryItemId);
          if (found) next.unitCost = String(found.costPrice || 0);
        }
        return next;
      })
    );
  };

  const subtotal = lines.reduce(
    (sum, l) => sum + Math.max(0, Number(l.qty) || 0) * Math.max(0, Number(l.unitCost) || 0),
    0
  );
  const vatAmount = includeVat ? subtotal * 0.15 : 0;
  const total = subtotal + vatAmount;

  const submitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = lines
      .filter((l) => l.inventoryItemId && Number(l.qty) > 0)
      .map((l) => ({
        inventoryItemId: l.inventoryItemId,
        qty: Number(l.qty),
        unitCost: Number(l.unitCost) || 0,
      }));
    if (!supplierName.trim()) {
      showToast("أدخل اسم المورد", "error");
      return;
    }
    if (validItems.length === 0) {
      showToast("اختر صنفاً واحداً على الأقل بكمية صحيحة", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/purchases${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName: supplierName.trim(),
          supplierPhone: supplierPhone.trim(),
          paymentMethod,
          includeVat,
          notes: notes.trim(),
          items: validItems,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تسجيل فاتورة المشتريات", "error");
        return;
      }
      showToast("تم تسجيل فاتورة المشتريات وتحديث أرصدة المخزون فوراً", "success");
      setSupplierName("");
      setSupplierPhone("");
      setNotes("");
      setLines([{ inventoryItemId: "", qty: "1", unitCost: "0" }]);
      await load();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSaving(false);
    }
  };

  const totalPurchasesSpend = purchases.reduce((s, p) => s + p.total, 0);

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
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>المشتريات والموردون</span>
          </div>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold text-white">فواتير المشتريات وتوريد المواد</h1>
          <p className="text-xs text-slate-400 mt-1">
            سجّل فواتير شراء مواد التشغيل (شامبو، ملمعات، مناشف) لتُضاف تلقائياً للمخزون وتُحتسب في الصندوق والتقارير.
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
            <p className="text-xs text-slate-400">عدد فواتير المشتريات</p>
            <p className="text-xl font-black text-white mt-1">{purchases.length}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
            <p className="text-xs text-slate-400">إجمالي المشتريات</p>
            <p className="text-xl font-black text-amber-300 mt-1">{money(totalPurchasesSpend)}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
            <p className="text-xs text-slate-400">الموردون المسجلون</p>
            <p className="text-xl font-black text-emerald-300 mt-1">{suppliers.length}</p>
          </div>
        </div>
      </div>

      {/* New Purchase Form */}
      <form onSubmit={submitPurchase} className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-5">
        <h2 className="text-base font-extrabold text-white">تسجيل فاتورة مشتريات جديدة</h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="block text-xs font-bold text-slate-300">اسم المورد *</span>
            <input
              list="suppliers-list"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              placeholder="مثال: مؤسسة العناية للمنظفات"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
            />
            <datalist id="suppliers-list">
              {suppliers.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-bold text-slate-300">جوال المورد (اختياري)</span>
            <input
              dir="ltr"
              value={supplierPhone}
              onChange={(e) => setSupplierPhone(e.target.value)}
              placeholder="05xxxxxxxx"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white text-right"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-bold text-slate-300">طريقة الدفع</span>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PurchasePaymentMethod)}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
            >
              <option value="cash">نقد (يُخصم من الصندوق)</option>
              <option value="transfer">تحويل بنكي</option>
              <option value="credit">آجل (ذمة مورد)</option>
            </select>
          </label>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300">الأصناف المورّدة</span>
            <button
              type="button"
              onClick={() => setLines((prev) => [...prev, { inventoryItemId: "", qty: "1", unitCost: "0" }])}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-amber-300"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة بند
            </button>
          </div>

          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
              <select
                value={line.inventoryItemId}
                onChange={(e) => updateLine(idx, { inventoryItemId: e.target.value })}
                className="sm:col-span-6 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white"
              >
                <option value="">اختر الصنف من المخزون...</option>
                {inventory.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} (الرصيد الحالي: {item.quantity})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={line.qty}
                onChange={(e) => updateLine(idx, { qty: e.target.value })}
                placeholder="الكمية"
                className="sm:col-span-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                value={line.unitCost}
                onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                placeholder="التكلفة للوحدة"
                className="sm:col-span-3 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white"
              />
              <button
                type="button"
                disabled={lines.length === 1}
                onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                className="sm:col-span-1 p-2 rounded-xl text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 flex justify-center"
                title="حذف البند"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800">
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeVat}
              onChange={(e) => setIncludeVat(e.target.checked)}
              className="rounded"
            />
            <span>إضافة ضريبة القيمة المضافة 15% (ضريبة مدخلات)</span>
          </label>
          <div className="flex items-center gap-4 text-xs">
            <span className="text-slate-400">الصافي: <strong className="text-white">{money(subtotal)}</strong></span>
            <span className="text-slate-400">الضريبة: <strong className="text-amber-300">{money(vatAmount)}</strong></span>
            <span className="text-slate-400">الإجمالي: <strong className="text-emerald-300 text-sm">{money(total)}</strong></span>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="ملاحظات الفاتورة أو رقم فاتورة المورد..."
            className="flex-1 min-w-[220px] px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? "جارٍ الاعتماد..." : "اعتماد المشتريات وتحديث المخزون"}
          </button>
        </div>
      </form>

      {/* Purchases History */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        <h2 className="text-base font-extrabold text-white">سجل فواتير المشتريات</h2>
        {purchases.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">لا توجد فواتير مشتريات مسجلة بعد.</p>
        ) : (
          <div className="space-y-2.5">
            {purchases.map((p) => (
              <div key={p.id} className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">
                    {p.invoiceNumber} — {p.supplierName}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {METHOD_LABELS[p.paymentMethod]} · {p.items.length} أصناف ·{" "}
                    {new Date(p.createdAt).toLocaleString("ar-SA")}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {p.items.map((it) => `${it.itemName} (${it.qty} × ${it.unitCost})`).join(" ، ")}
                  </p>
                </div>
                <div className="text-left">
                  <p className="text-base font-black text-amber-300">{money(p.total)}</p>
                  <p className="text-[11px] text-slate-500">ضريبة: {money(p.vatAmount)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
