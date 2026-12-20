"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import SaasUpgradeNotice from "@/components/SaasUpgradeNotice";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { SAAS_FEATURE_MESSAGES } from "@/lib/mken/saas";
import type { InventoryItem, InventoryTotals } from "@/lib/mken/inventory";
import { parseInventoryCsv, type InventoryCsvRow } from "@/lib/mken/inventory-csv";
import {
  Package,
  RefreshCw,
  Plus,
  Trash2,
  Search,
  AlertTriangle,
  Save,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

type Filter = "all" | "low";

const money = (value: number) => `${value.toLocaleString("ar-SA")} ر.س`;

const emptyForm = {
  name: "",
  sku: "",
  barcode: "",
  costPrice: "0",
  sellPrice: "0",
  quantity: "0",
  minStockAlert: "0",
};

export default function AdminInventoryPage() {
  const { t: _t } = useLanguage();
  const { session, isSuperAdmin, clients, saas } = useAdmin();
  const { showToast } = useApp();

  const [selectedTenant, setSelectedTenant] = useState("");
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [totals, setTotals] = useState<InventoryTotals | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const [csvRows, setCsvRows] = useState<InventoryCsvRow[]>([]);
  const [csvError, setCsvError] = useState("");
  const [importing, setImporting] = useState(false);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (isSuperAdmin && !selectedTenant && clients.length) setSelectedTenant(clients[0].slug);
  }, [isSuperAdmin, selectedTenant, clients]);

  const load = useCallback(async () => {
    if (!tenant) return;
    if (!isSuperAdmin && !saas.hasInvoices) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");

    try {
      const res = await fetch(`/api/inventory${query}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        setItems([]);
        setTotals(null);
        setError(data.message || "تعذّر تحميل المخزون");
      } else {
        setItems(data.items || []);
        setTotals(data.totals || null);
        setTableMissing(Boolean(data.tableMissing));
        setQtyDraft(
          Object.fromEntries((data.items || []).map((i: InventoryItem) => [i.id, String(i.quantity)]))
        );
      }
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [tenant, query, isSuperAdmin, saas.hasInvoices]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const term = search.trim();
    return items.filter((item) => {
      if (filter === "low" && !item.lowStock) return false;
      if (!term) return true;
      return (
        item.name.includes(term) ||
        item.sku.includes(term) ||
        item.barcode.includes(term)
      );
    });
  }, [items, filter, search]);

  const create = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/inventory${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          sku: form.sku,
          barcode: form.barcode,
          costPrice: Number(form.costPrice),
          sellPrice: Number(form.sellPrice),
          quantity: Number(form.quantity),
          minStockAlert: Number(form.minStockAlert),
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر إضافة الصنف", "error");
        return;
      }

      setItems((prev) => [...prev, data.item].sort((a, b) => a.name.localeCompare(b.name, "ar")));
      setQtyDraft((prev) => ({ ...prev, [data.item.id]: String(data.item.quantity) }));
      setForm(emptyForm);
      setShowForm(false);
      showToast(_t("ui.s1010"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving(false);
    }
  };

  const saveQuantity = async (id: string) => {
    const quantity = Number(qtyDraft[id]);
    if (!Number.isFinite(quantity) || quantity < 0) {
      showToast(_t("ui.s0709"), "error");
      return;
    }

    setBusyId(id);
    try {
      const res = await fetch(`/api/inventory/${id}${query}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تحديث الكمية", "error");
        return;
      }

      setItems((prev) => prev.map((i) => (i.id === id ? data.item : i)));
      showToast(_t("ui.s1031"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setBusyId(null);
    }
  };

  const onCsvFile = async (file: File | undefined) => {
    setCsvError("");
    setCsvRows([]);
    if (!file) return;
    const text = await file.text();
    const parsed = parseInventoryCsv(text);
    if (parsed.error) {
      setCsvError(parsed.error);
      return;
    }
    setCsvRows(parsed.rows);
  };

  const importCsv = async () => {
    const valid = csvRows.filter((row) => row.errors.length === 0);
    if (!valid.length) {
      showToast(_t("ui.s1723"), "error");
      return;
    }
    setImporting(true);
    try {
      const res = await fetch(`/api/inventory/import${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: valid.map((row) => ({
            name: row.name,
            sku: row.sku,
            barcode: row.barcode,
            cost: row.cost,
            price: row.price,
            qty: row.qty,
            lowStock: row.lowStock,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الاستيراد", "error");
        return;
      }
      showToast(`تم استيراد ${data.created} صنفاً`, "success");
      setCsvRows([]);
      await load();
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setImporting(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm(_t("ui.s2044"))) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/inventory/${id}${query}`, { method: "DELETE" });
      const data = await res.json();

      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حذف الصنف", "error");
        return;
      }

      setItems((prev) => prev.filter((i) => i.id !== id));
      showToast(_t("ui.s1056"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      {!isSuperAdmin && !saas.hasInvoices ? (
        <SaasUpgradeNotice title={_t("ui.s0735")} message={SAAS_FEATURE_MESSAGES.invoices} />
      ) : (
      <div className="space-y-6 text-start">
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                {_t("ui.s0896")}
              </button>
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                disabled={tableMissing}
                className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {_t("ui.s0245")}
              </button>
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-orange-500/10 border border-orange-500/30 text-orange-300 text-xs font-bold">
              <Package className="w-3.5 h-3.5" />
              <span>{_t("ui.s0734")}</span>
            </div>
          </div>

          <h1 className="text-2xl font-extrabold text-white">{_t("ui.s0132")}</h1>

          {isSuperAdmin && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
              <select
                value={selectedTenant}
                onChange={(e) => setSelectedTenant(e.target.value)}
                className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              >
                {clients.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} ({c.slug})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap justify-end">
            <div className="relative flex-1 min-w-[200px]">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={_t("ui.s0312")}
                className="w-full px-4 py-2.5 ps-10 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
              />
              <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: "all", label: _t("ui.s0706") },
                  { id: "low", label: _t("ui.s1102") },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                    filter === item.id
                      ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                      : "bg-slate-800/60 border-slate-700 text-slate-400"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {tableMissing && (
          <div className="p-5 rounded-3xl bg-amber-950/20 border border-amber-800/40 text-amber-200 text-xs font-bold space-y-1 text-start">
            <p>{_t("ui.s1206")}</p>
            <p className="font-normal text-amber-300/80">
              {_t("ui.s2012")}
            </p>
          </div>
        )}

        {totals && !tableMissing && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: _t("ui.s1562"), value: String(totals.count) },
              { label: _t("ui.s0895"), value: String(totals.lowStock) },
              { label: _t("ui.s1674"), value: money(totals.stockValueCost) },
              { label: _t("ui.s1673"), value: money(totals.stockValueSell) },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 rounded-3xl bg-slate-900/60 border border-slate-800 text-start"
              >
                <p className="text-lg font-black text-white">{card.value}</p>
                <p className="text-[11px] font-bold text-slate-400 mt-1">{card.label}</p>
              </div>
            ))}
          </div>
        )}

        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
          <h2 className="text-sm font-bold text-white">{_t("ui.s0392")}</h2>
          <p className="text-[11px] text-slate-400">
            {_t("ui.s0453")}
          </p>
          <label className="block text-xs font-bold text-slate-300">
            {_t("ui.s1942")}
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void onCsvFile(event.target.files?.[0])}
              className="mt-1 block w-full text-xs text-slate-300"
            />
          </label>
          {csvError && <p className="text-xs text-rose-300">{csvError}</p>}
          {csvRows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead>
                  <tr className="text-slate-400">
                    <th className="p-2">{_t("ui.s0480")}</th>
                    <th className="p-2">{_t("ui.s1434")}</th>
                    <th className="p-2">{_t("ui.s0501")}</th>
                    <th className="p-2">{_t("ui.s0540")}</th>
                    <th className="p-2">{_t("ui.s0633")}</th>
                    <th className="p-2">{_t("ui.s0708")}</th>
                    <th className="p-2">{_t("ui.s0524")}</th>
                  </tr>
                </thead>
                <tbody>
                  {csvRows.slice(0, 20).map((row) => (
                    <tr key={row.line} className="border-t border-slate-800">
                      <td className="p-2">{row.name || "—"}</td>
                      <td className="p-2" dir="ltr">{row.sku}</td>
                      <td className="p-2" dir="ltr">{row.barcode}</td>
                      <td className="p-2">{row.cost}</td>
                      <td className="p-2">{row.price}</td>
                      <td className="p-2">{row.qty}</td>
                      <td className={`p-2 ${row.errors.length ? "text-rose-300" : "text-emerald-300"}`}>
                        {row.errors.length ? row.errors.join(_t("ui.s0084")) : _t("ui.s1504")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                type="button"
                onClick={importCsv}
                disabled={importing || csvRows.every((row) => row.errors.length > 0)}
                className="mt-3 px-4 py-2 bg-amber-500 text-slate-950 text-xs font-bold rounded-xl disabled:opacity-50"
              >
                {importing ? _t("ui.s1192") : _t("ui.s0867")}
              </button>
            </div>
          )}
        </div>

        {showForm && (
          <div className="p-6 rounded-3xl bg-slate-900/80 border border-amber-500/30 space-y-4">
            <h2 className="text-sm font-bold text-amber-300">{_t("ui.s1516")}</h2>
            <p className="text-[11px] text-slate-400">
              {_t("ui.s0800")}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s0399")}
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s1434")}
                <input
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  dir="ltr"
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-end focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s0501")}
                <input
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  dir="ltr"
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-end focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s1468")}
                <input
                  value={form.costPrice}
                  onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                  type="number"
                  min={0}
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s1467")}
                <input
                  value={form.sellPrice}
                  onChange={(e) => setForm({ ...form, sellPrice: e.target.value })}
                  type="number"
                  min={0}
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s0708")}
                <input
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  type="number"
                  min={0}
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
                />
              </label>
              <label className="text-xs font-bold text-slate-300">
                {_t("ui.s1244")}
                <input
                  value={form.minStockAlert}
                  onChange={(e) => setForm({ ...form, minStockAlert: e.target.value })}
                  type="number"
                  min={0}
                  className="mt-1 w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500"
                />
              </label>
            </div>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setForm(emptyForm);
                }}
                className="px-4 py-2 bg-slate-800 text-slate-300 text-xs font-bold rounded-xl"
              >
                {_t("ui.s0288")}
              </button>
              <button
                type="button"
                onClick={create}
                disabled={saving || !form.name.trim()}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-xl disabled:opacity-50"
              >
                {saving ? _t("ui.s1197") : _t("ui.s1264")}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
            {error}
          </div>
        ) : visible.length === 0 ? (
          <div className="p-12 rounded-3xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
            <Package className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-slate-400 text-sm font-bold">
              {items.length === 0 ? _t("ui.s1704") : _t("ui.s1742")}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {visible.map((item) => (
              <div
                key={item.id}
                className={`p-5 rounded-3xl border space-y-3 ${
                  item.lowStock
                    ? "bg-rose-950/20 border-rose-900/50"
                    : "bg-slate-900/80 border-slate-800"
                }`}
              >
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => remove(item.id)}
                      disabled={busyId === item.id}
                      className="p-2 text-slate-500 hover:text-rose-400 transition-colors disabled:opacity-50"
                      title={_t("ui.s1249")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    {item.lowStock && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        {_t("ui.s2019")}
                      </span>
                    )}
                  </div>

                  <div className="text-start space-y-1">
                    <p className="font-extrabold text-white">{item.name}</p>
                    <div className="flex items-center gap-3 text-xs text-slate-500 justify-end flex-wrap">
                      {item.sku && (
                        <span className="font-mono" dir="ltr">
                          {_t("ui.s1435")} {item.sku}
                        </span>
                      )}
                      {item.barcode && (
                        <span className="font-mono" dir="ltr">
                          {item.barcode}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-end justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => saveQuantity(item.id)}
                      disabled={busyId === item.id || qtyDraft[item.id] === String(item.quantity)}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl disabled:opacity-40"
                      title={_t("ui.s1286")}
                    >
                      <Save className="w-3.5 h-3.5" />
                    </button>
                    <input
                      value={qtyDraft[item.id] ?? String(item.quantity)}
                      onChange={(e) =>
                        setQtyDraft((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      type="number"
                      min={0}
                      className="w-24 px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 text-start focus:outline-none focus:border-amber-500"
                    />
                    <span className="text-[11px] text-slate-500">
                      {_t("ui.s1100")} {item.minStockAlert}
                    </span>
                  </div>

                  <div className="text-xs text-slate-400 space-y-0.5 text-start">
                    <p>
                      {_t("ui.s0542")} <span className="text-slate-200">{money(item.costPrice)}</span>
                    </p>
                    <p>
                      {_t("ui.s0518")}{" "}
                      <span className="text-amber-300 font-bold">{money(item.sellPrice)}</span>
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}
    </>
  );
}
