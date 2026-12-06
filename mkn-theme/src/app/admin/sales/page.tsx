"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { InventoryItem } from "@/lib/mken/inventory";
import type { Invoice } from "@/lib/mken/invoices";
import { INVOICE_RENEW_MESSAGE } from "@/lib/mken/saas";
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  computeSaleTotals,
  printSaleDocument,
  printableFromInvoice,
  thermalInvoiceHtml,
  a4InvoiceHtml,
  whatsAppInvoiceUrl,
  type PaymentMethod,
} from "@/lib/mken/sale-math";
import { Minus, Plus, Printer, Search, ShoppingCart, MessageCircle } from "lucide-react";

interface CartLine {
  key: string;
  inventoryItemId?: string;
  name: string;
  qty: number;
  unitPrice: number;
}

const money = (value: number) => `${value.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;

export default function AdminSalesPage() {
  const { session, isSuperAdmin, clients, saas } = useAdmin();
  const { showToast } = useApp();
  const [selectedTenant, setSelectedTenant] = useState("");
  const [products, setProducts] = useState<InventoryItem[]>([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<Invoice | null>(null);
  const [warning, setWarning] = useState("");
  const [vatRate, setVatRate] = useState(0.15);

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (isSuperAdmin && !selectedTenant && clients.length) setSelectedTenant(clients[0].slug);
  }, [isSuperAdmin, selectedTenant, clients]);

  useEffect(() => {
    if (!tenant || (!isSuperAdmin && !saas.hasInvoices)) return;
    let cancelled = false;
    fetch(`/api/inventory${query}`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.success) {
          setProducts(data.items || []);
          if (typeof data.vatRate === "number") setVatRate(data.vatRate);
        }
      })
      .catch(() => {
        if (!cancelled) setProducts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, query, isSuperAdmin, saas.hasInvoices]);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return products.slice(0, 8);
    return products
      .filter((item) =>
        [item.name, item.sku, item.barcode].some((value) => value.toLowerCase().includes(term))
      )
      .slice(0, 8);
  }, [products, search]);

  const totals = useMemo(
    () =>
      computeSaleTotals(
        cart.map((line) => ({
          inventoryItemId: line.inventoryItemId,
          name: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
        })),
        vatRate
      ),
    [cart, vatRate]
  );

  const addProduct = (item: InventoryItem) => {
    setCart((prev) => {
      const existing = prev.find((line) => line.inventoryItemId === item.id);
      if (existing) {
        return prev.map((line) =>
          line.inventoryItemId === item.id ? { ...line, qty: line.qty + 1 } : line
        );
      }
      return [
        ...prev,
        {
          key: item.id,
          inventoryItemId: item.id,
          name: item.name,
          qty: 1,
          unitPrice: item.sellPrice,
        },
      ];
    });
    setSearch("");
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const term = search.trim().toLowerCase();
    if (!term) return;
    const exact = products.find(
      (item) => item.barcode.toLowerCase() === term || item.sku.toLowerCase() === term
    );
    const pick = exact || (matches.length === 1 ? matches[0] : undefined);
    if (pick) addProduct(pick);
  };

  const addCustom = () => {
    const name = customName.trim();
    const unitPrice = Number(customPrice);
    if (!name || !Number.isFinite(unitPrice) || unitPrice < 0) {
      showToast("أدخل اسم البند وسعره", "error");
      return;
    }
    setCart((prev) => [
      ...prev,
      { key: `custom-${Date.now()}`, name, qty: 1, unitPrice },
    ]);
    setCustomName("");
    setCustomPrice("");
  };

  const issue = async () => {
    if (!cart.length) {
      showToast("السلة فارغة", "error");
      return;
    }
    setIssuing(true);
    setWarning("");
    try {
      const res = await fetch(`/api/invoices${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart.map((line) => ({
            inventoryItemId: line.inventoryItemId,
            name: line.name,
            qty: line.qty,
            unitPrice: line.unitPrice,
          })),
          customer: { name: customerName.trim(), phone: customerPhone.trim() },
          paymentMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        const text = data.message || "تعذّر إصدار الفاتورة";
        setWarning(text);
        showToast(text, "error");
        return;
      }
      setIssued(data.invoice);
      setCart([]);
      setCustomerName("");
      setCustomerPhone("");
      showToast("تم إصدار الفاتورة", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setIssuing(false);
    }
  };

  const printable = issued ? printableFromInvoice(issued) : null;

  if (!isSuperAdmin && !saas.hasInvoices) {
    return (
      <div className="mx-auto max-w-lg space-y-4 rounded-3xl border border-amber-500/40 bg-slate-900 p-6 text-right">
        <h1 className="text-2xl font-black text-white">الاشتراك متوقف</h1>
        <p className="text-sm leading-relaxed text-slate-300">{INVOICE_RENEW_MESSAGE}</p>
        <Link
          href={"/admin/billing" as Route}
          className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-amber-500 px-5 text-sm font-black text-slate-950"
        >
          تجديد الاشتراك
        </Link>
      </div>
    );
  }

  if (issued && printable) {
    return (
      <div className="mx-auto max-w-lg space-y-4 text-right">
        <div className="rounded-3xl border border-emerald-500/40 bg-white p-5 text-slate-950 shadow-xl">
          <p className="text-center text-xs font-bold text-emerald-700">فاتورة ضريبية مبسطة</p>
          <h1 className="text-center text-2xl font-black">{printable.sellerName}</h1>
          {printable.vatNumber && (
            <p className="text-center text-xs text-slate-600">الرقم الضريبي: {printable.vatNumber}</p>
          )}
          <p className="mt-2 text-center font-mono text-sm" dir="ltr">
            {printable.invoiceNumber}
          </p>
          <ul className="mt-4 space-y-2 border-t border-slate-200 pt-3 text-sm">
            {printable.items.map((item, index) => (
              <li key={index} className="flex items-center justify-between gap-3">
                <span>{money(item.total)}</span>
                <span>
                  {item.name} × {item.quantity}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 text-sm">
            <p className="flex justify-between"><span>{money(printable.subtotal)}</span><span>قبل الضريبة</span></p>
            <p className="flex justify-between"><span>{money(printable.taxAmount)}</span><span>ضريبة القيمة المضافة</span></p>
            <p className="flex justify-between text-lg font-black"><span>{money(printable.totalAmount)}</span><span>الإجمالي</span></p>
          </div>
          {printable.qrTlv && (
            <img
              alt="رمز الفاتورة الضريبية"
              src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(printable.qrTlv)}`}
              className="mx-auto mt-4 h-36 w-36"
            />
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => printSaleDocument(thermalInvoiceHtml(printable), "80mm")}
            className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-slate-800 text-sm font-black text-white"
          >
            <Printer className="h-5 w-5" />
            طباعة 80مم
          </button>
          <button
            type="button"
            onClick={() => printSaleDocument(a4InvoiceHtml(printable), "a4")}
            className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-slate-800 text-sm font-black text-white"
          >
            <Printer className="h-5 w-5" />
            طباعة A4
          </button>
          <a
            href={whatsAppInvoiceUrl(printable)}
            target="_blank"
            rel="noreferrer"
            className="col-span-2 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-sm font-black text-white"
          >
            <MessageCircle className="h-5 w-5" />
            مشاركة عبر واتساب
          </a>
          <button
            type="button"
            onClick={() => setIssued(null)}
            className="col-span-2 min-h-14 rounded-2xl bg-amber-500 text-base font-black text-slate-950"
          >
            فاتورة جديدة
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 text-right">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300">
          <ShoppingCart className="h-4 w-4" />
          المبيعات
        </div>
        <h1 className="text-2xl font-black text-white">إصدار فاتورة</h1>
      </div>

      {isSuperAdmin && (
        <label className="block space-y-1 text-xs font-bold text-slate-300">
          المنشأة
          <select
            value={selectedTenant}
            onChange={(event) => setSelectedTenant(event.target.value)}
            className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-sm text-slate-100"
          >
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block space-y-1 text-xs font-bold text-slate-300">
        ابحث بالاسم أو رمز الصنف أو الباركود
        <div className="relative">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="امسح الباركود ثم Enter"
            className="min-h-14 w-full rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 pr-12 text-base text-slate-100"
          />
          <Search className="absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
        </div>
      </label>

      {search.trim() && (
        <div className="space-y-2">
          {matches.length === 0 ? (
            <p className="text-sm text-slate-400">لا يوجد صنف مطابق</p>
          ) : (
            matches.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => addProduct(item)}
                className="flex min-h-14 w-full items-center justify-between rounded-2xl border border-slate-800 bg-slate-900 px-4 text-right"
              >
                <span className="font-bold text-amber-300">{money(item.sellPrice)}</span>
                <span>
                  <span className="block font-bold text-white">{item.name}</span>
                  <span className="text-xs text-slate-500" dir="ltr">
                    {item.sku || item.barcode} · {item.quantity}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4 sm:grid-cols-[1fr_8rem_auto]">
        <label className="text-xs font-bold text-slate-300">
          بند حر
          <input
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm text-slate-100"
          />
        </label>
        <label className="text-xs font-bold text-slate-300">
          السعر
          <input
            value={customPrice}
            onChange={(event) => setCustomPrice(event.target.value)}
            inputMode="decimal"
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm text-slate-100"
          />
        </label>
        <button
          type="button"
          onClick={addCustom}
          className="min-h-12 self-end rounded-xl bg-slate-800 px-4 text-sm font-black text-white"
        >
          إضافة
        </button>
      </div>

      <div className="space-y-2">
        {cart.length === 0 ? (
          <p className="rounded-3xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
            السلة فارغة
          </p>
        ) : (
          cart.map((line) => (
            <div key={line.key} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="إنقاص الكمية"
                  onClick={() =>
                    setCart((prev) =>
                      prev
                        .map((item) => (item.key === line.key ? { ...item, qty: item.qty - 1 } : item))
                        .filter((item) => item.qty > 0)
                    )
                  }
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800"
                >
                  <Minus className="h-5 w-5" />
                </button>
                <span className="w-8 text-center text-lg font-black">{line.qty}</span>
                <button
                  type="button"
                  aria-label="زيادة الكمية"
                  onClick={() =>
                    setCart((prev) => prev.map((item) => (item.key === line.key ? { ...item, qty: item.qty + 1 } : item)))
                  }
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800"
                >
                  <Plus className="h-5 w-5" />
                </button>
              </div>
              <div className="text-left">
                <p className="font-bold text-white">{line.name}</p>
                <p className="text-sm text-amber-300">{money(line.unitPrice * line.qty)}</p>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs font-bold text-slate-300">
          اسم العميل (اختياري)
          <input
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm"
          />
        </label>
        <label className="text-xs font-bold text-slate-300">
          جوال العميل (اختياري)
          <input
            value={customerPhone}
            onChange={(event) => setCustomerPhone(event.target.value)}
            inputMode="tel"
            dir="ltr"
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm"
          />
        </label>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {PAYMENT_METHODS.map((method) => (
          <button
            key={method}
            type="button"
            onClick={() => setPaymentMethod(method)}
            className={`min-h-12 rounded-xl text-sm font-black ${
              paymentMethod === method ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-200"
            }`}
          >
            {PAYMENT_METHOD_LABELS[method]}
          </button>
        ))}
      </div>

      <div className="rounded-3xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
        <p className="flex justify-between"><span>{money(totals.subtotal)}</span><span>المجموع</span></p>
        <p className="flex justify-between"><span>{money(totals.taxAmount)}</span><span>ضريبة القيمة المضافة ({Math.round(vatRate * 1000) / 10}%)</span></p>
        <p className="mt-1 flex justify-between text-xl font-black text-white">
          <span>{money(totals.totalAmount)}</span>
          <span>الإجمالي</span>
        </p>
      </div>

      {warning && <p className="rounded-2xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{warning}</p>}

      <button
        type="button"
        onClick={issue}
        disabled={issuing || cart.length === 0}
        className="min-h-16 w-full rounded-2xl bg-amber-500 text-lg font-black text-slate-950 disabled:opacity-50"
      >
        {issuing ? "جارٍ الإصدار…" : "إصدار الفاتورة"}
      </button>
    </div>
  );
}
