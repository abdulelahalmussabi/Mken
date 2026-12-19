"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { InventoryItem } from "@/lib/mken/inventory";
import type { Invoice } from "@/lib/mken/invoices";
import { INVOICE_RENEW_MESSAGE } from "@/lib/mken/saas";
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  computeSaleTotals,
  discountAmountForSubtotal,
  parsePosDraft,
  posDraftKey,
  printSaleDocument,
  printableFromInvoice,
  roundMoney,
  splitMatchesTotal,
  thermalInvoiceHtml,
  a4InvoiceHtml,
  whatsAppInvoiceUrl,
  type PaymentMethod,
  type PosDraft,
  type PosDraftLine,
} from "@/lib/mken/sale-math";
import { Minus, Plus, Printer, Search, ShoppingCart, MessageCircle, Trash2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

interface ServiceHit {
  id: string;
  title: string;
  price: number | null;
}

const money = (value: number) =>
  `${value.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;

function parsePrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const amount = Number(cleaned);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function withParams(path: string, baseQuery: string, extra?: Record<string, string>) {
  const params = new URLSearchParams(baseQuery.replace(/^\?/, ""));
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

export default function AdminSalesPage() {
  const { t: _t } = useLanguage();
  const { session, isSuperAdmin, clients, saas } = useAdmin();
  const searchParams = useSearchParams();
  const { showToast } = useApp();
  const [selectedTenant, setSelectedTenant] = useState("");
  const [products, setProducts] = useState<InventoryItem[]>([]);
  const [services, setServices] = useState<ServiceHit[]>([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<PosDraftLine[]>([]);
  const [walkIn, setWalkIn] = useState(true);
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerHits, setCustomerHits] = useState<{ id: string; name: string; phone: string }[]>([]);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [splitCash, setSplitCash] = useState("");
  const [splitCard, setSplitCard] = useState("");
  const [splitTransfer, setSplitTransfer] = useState("");
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<Invoice | null>(null);
  const [warning, setWarning] = useState("");
  const [vatRate, setVatRate] = useState(0.15);
  const [loadedTenant, setLoadedTenant] = useState("");

  const tenant = isSuperAdmin ? selectedTenant : session?.clientSlug || "";
  const query = isSuperAdmin && tenant ? `?client=${encodeURIComponent(tenant)}` : "";

  useEffect(() => {
    if (!isSuperAdmin || !clients.length) return;
    if (selectedTenant) return;
    const requested = searchParams.get("client")?.trim().toLowerCase() || "";
    const matched = requested ? clients.find((c) => c.slug.toLowerCase() === requested) : null;
    setSelectedTenant(matched ? matched.slug : clients[0].slug);
  }, [isSuperAdmin, selectedTenant, clients, searchParams]);

  useEffect(() => {
    if (!tenant) return;
    try {
      const draft = parsePosDraft(window.localStorage.getItem(posDraftKey(tenant)));
      setCart(draft?.cart || []);
      setCustomerId(draft?.customerId || "");
      setCustomerName(draft?.customerName || "");
      setCustomerPhone(draft?.customerPhone || "");
      setWalkIn(searchParams.get("customer") === "new" ? false : draft ? draft.walkIn : true);
      setDiscountMode(draft?.discountMode || "amount");
      setDiscountValue(draft?.discountValue || "");
      setPaymentMethod(
        draft && (PAYMENT_METHODS as readonly string[]).includes(draft.paymentMethod)
          ? (draft.paymentMethod as PaymentMethod)
          : "cash"
      );
      setSplitCash(draft?.splitCash || "");
      setSplitCard(draft?.splitCard || "");
      setSplitTransfer(draft?.splitTransfer || "");
    } catch {
      /* private mode */
    }
    setLoadedTenant(tenant);
  }, [tenant, searchParams]);

  useEffect(() => {
    if (loadedTenant !== tenant || !tenant || issued) return;
    const draft: PosDraft = {
      cart,
      customerId,
      customerName,
      customerPhone,
      walkIn,
      discountMode,
      discountValue,
      paymentMethod,
      splitCash,
      splitCard,
      splitTransfer,
    };
    try {
      window.localStorage.setItem(posDraftKey(tenant), JSON.stringify(draft));
    } catch {
      /* ignore quota */
    }
  }, [
    loadedTenant,
    tenant,
    issued,
    cart,
    customerId,
    customerName,
    customerPhone,
    walkIn,
    discountMode,
    discountValue,
    paymentMethod,
    splitCash,
    splitCard,
    splitTransfer,
  ]);

  useEffect(() => {
    if (!tenant || (!isSuperAdmin && !saas.hasInvoices)) return;
    let cancelled = false;
    fetch(withParams("/api/inventory", query))
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data.success) return;
        setProducts(data.items || []);
        if (typeof data.vatRate === "number") setVatRate(data.vatRate);
      })
      .catch(() => {
        if (!cancelled) setProducts([]);
      });
    fetch(withParams("/api/services", query))
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data.success) return;
        const hits: ServiceHit[] = (data.services || [])
          .filter((service: { enabled?: boolean; available?: boolean }) => service.enabled !== false && service.available !== false)
          .map((service: { id: string; title?: string; price?: string; overrides?: { price?: string } }) => ({
            id: service.id,
            title: service.title || "خدمة",
            price: parsePrice(service.overrides?.price || service.price),
          }));
        setServices(hits);
      })
      .catch(() => {
        if (!cancelled) setServices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, query, isSuperAdmin, saas.hasInvoices]);

  useEffect(() => {
    if (!tenant || walkIn) return;
    const term = customerQuery.trim();
    if (term.length < 1) {
      setCustomerHits([]);
      return;
    }
    let cancelled = false;
    const handle = window.setTimeout(() => {
      fetch(withParams("/api/customers", query, { q: term }))
        .then((res) => res.json())
        .then((data) => {
          if (!cancelled && data.success) setCustomerHits(data.customers || []);
        })
        .catch(() => {
          if (!cancelled) setCustomerHits([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [customerQuery, tenant, query, walkIn]);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    const productHits = products
      .filter((item) => {
        if (!term) return true;
        return [item.name, item.sku, item.barcode].some((value) => value.toLowerCase().includes(term));
      })
      .slice(0, 8)
      .map((item) => ({
        key: `p-${item.id}`,
        name: item.name,
        price: item.sellPrice,
        hint: `${item.sku || item.barcode || "منتج"} · المخزون ${item.quantity}`,
        kind: "product" as const,
        inventoryItemId: item.id,
      }));
    const serviceHits = services
      .filter((item) => !term || item.title.toLowerCase().includes(term))
      .slice(0, 8)
      .map((item) => ({
        key: `s-${item.id}`,
        name: item.title,
        price: item.price,
        hint: item.price == null ? "خدمة · بدون سعر محفوظ" : "خدمة",
        kind: "service" as const,
        inventoryItemId: undefined as string | undefined,
      }));
    return [...productHits, ...serviceHits].slice(0, 12);
  }, [products, services, search]);

  const discountNumber = Number(discountValue);
  const safeDiscountInput = Number.isFinite(discountNumber) ? discountNumber : 0;
  const preview = useMemo(
    () =>
      computeSaleTotals(
        cart.map((line) => ({
          inventoryItemId: line.inventoryItemId,
          name: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
        })),
        vatRate,
        0
      ),
    [cart, vatRate]
  );
  const discountAmount = discountAmountForSubtotal(
    preview.subtotal,
    discountMode === "amount" ? safeDiscountInput : 0,
    discountMode === "percent" ? safeDiscountInput : null
  );
  const totals = useMemo(
    () =>
      computeSaleTotals(
        cart.map((line) => ({
          inventoryItemId: line.inventoryItemId,
          name: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
        })),
        vatRate,
        discountAmount
      ),
    [cart, vatRate, discountAmount]
  );
  const split = {
    cash: roundMoney(Number(splitCash) || 0),
    card: roundMoney(Number(splitCard) || 0),
    transfer: roundMoney(Number(splitTransfer) || 0),
  };
  const splitOk = paymentMethod !== "split" || splitMatchesTotal(split, totals.totalAmount);
  const vatPercent = Math.round(vatRate * 1000) / 10;

  const addLine = (line: Omit<PosDraftLine, "key" | "qty"> & { key?: string }) => {
    setCart((prev) => {
      const existing = prev.find(
        (item) =>
          (line.inventoryItemId && item.inventoryItemId === line.inventoryItemId) ||
          (!line.inventoryItemId && item.name === line.name && item.unitPrice === line.unitPrice)
      );
      if (existing) {
        return prev.map((item) => (item.key === existing.key ? { ...item, qty: item.qty + 1 } : item));
      }
      return [
        ...prev,
        {
          key: line.key || `${line.kind || "line"}-${Date.now()}`,
          inventoryItemId: line.inventoryItemId,
          name: line.name,
          qty: 1,
          unitPrice: line.unitPrice,
          kind: line.kind,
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
    const exact = products.find((item) => item.barcode.toLowerCase() === term || item.sku.toLowerCase() === term);
    if (exact) {
      addLine({
        key: `p-${exact.id}`,
        inventoryItemId: exact.id,
        name: exact.name,
        unitPrice: exact.sellPrice,
        kind: "product",
      });
      return;
    }
    const priced = matches.filter((item) => item.price != null);
    if (priced.length === 1 && priced[0].price != null) {
      addLine({
        key: priced[0].key,
        inventoryItemId: priced[0].inventoryItemId,
        name: priced[0].name,
        unitPrice: priced[0].price,
        kind: priced[0].kind,
      });
    }
  };

  const addCustom = () => {
    const name = customName.trim();
    const unitPrice = Number(customPrice);
    if (!name || !Number.isFinite(unitPrice) || unitPrice < 0) {
      showToast(_t("ui.s0105"), "error");
      return;
    }
    addLine({ name, unitPrice, kind: "custom" });
    setCustomName("");
    setCustomPrice("");
  };

  const chooseCustomer = (customer: { id: string; name: string; phone: string }) => {
    setWalkIn(false);
    setCustomerId(customer.id);
    setCustomerName(customer.name);
    setCustomerPhone(customer.phone);
    setCustomerQuery("");
    setCustomerHits([]);
  };

  const saveCustomer = async () => {
    const name = newName.trim();
    const phone = newPhone.trim();
    if (!name) {
      showToast(_t("ui.s0106"), "error");
      return;
    }
    setAddingCustomer(true);
    try {
      const res = await fetch(withParams("/api/customers", query), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حفظ العميل", "error");
        return;
      }
      chooseCustomer(data.customer);
      setNewName("");
      setNewPhone("");
      showToast(_t("ui.s1067"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setAddingCustomer(false);
    }
  };

  const issue = async () => {
    if (!cart.length) {
      showToast(_t("ui.s0640"), "error");
      return;
    }
    if (!splitOk) {
      showToast(_t("ui.s1798"), "error");
      return;
    }
    setIssuing(true);
    setWarning("");
    try {
      const res = await fetch(withParams("/api/invoices", query), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart.map((line) => ({
            inventoryItemId: line.inventoryItemId,
            serviceId:
              line.kind === "service" && line.key.startsWith("svc-")
                ? line.key.slice(4)
                : undefined,
            name: line.name,
            qty: line.qty,
            unitPrice: line.unitPrice,
          })),
          customer: walkIn ? {} : { id: customerId || undefined, name: customerName.trim(), phone: customerPhone.trim() },
          paymentMethod,
          discount:
            discountMode === "percent"
              ? { type: "percent", value: safeDiscountInput }
              : { type: "amount", value: safeDiscountInput },
          ...(paymentMethod === "split" ? { split } : {}),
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
      setWalkIn(true);
      setCustomerId("");
      setCustomerName("");
      setCustomerPhone("");
      setDiscountValue("");
      setSplitCash("");
      setSplitCard("");
      setSplitTransfer("");
      try {
        window.localStorage.removeItem(posDraftKey(tenant));
      } catch {
        /* ignore */
      }
      fetch(withParams("/api/inventory", query))
        .then((r) => r.json())
        .then((inv) => {
          if (inv && inv.success && Array.isArray(inv.items)) {
            setProducts(inv.items);
          }
        })
        .catch(() => {
          /* ignore */
        });
      showToast(_t("ui.s1009"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setIssuing(false);
    }
  };

  const startNewSale = () => {
    setIssued(null);
    setCart([]);
    setWalkIn(true);
    setCustomerId("");
    setCustomerName("");
    setCustomerPhone("");
    setDiscountValue("");
  };

  const printable = issued ? printableFromInvoice(issued) : null;

  if (!isSuperAdmin && !saas.hasInvoices) {
    return (
      <div className="mx-auto max-w-lg space-y-4 rounded-3xl border border-amber-500/40 bg-amber-500/10 p-6 text-start">
        <h1 className="text-2xl font-black text-white">{_t("ui.s0489")}</h1>
        <p className="text-sm leading-relaxed text-amber-50">{INVOICE_RENEW_MESSAGE}</p>
        <Link
          href={"/admin/billing" as Route}
          className="inline-flex min-h-14 w-full items-center justify-center rounded-2xl bg-amber-500 px-5 text-base font-black text-slate-950"
        >
          {_t("ui.s0890")}
        </Link>
      </div>
    );
  }

  if (issued && printable) {
    return (
      <div className="mx-auto max-w-lg space-y-4 text-start">
        <div className="rounded-3xl border border-emerald-500/40 bg-white p-5 text-slate-950 shadow-xl">
          <p className="text-center text-xs font-bold text-emerald-700">{_t("ui.s1615")}</p>
          <h1 className="text-center text-2xl font-black">{printable.sellerName}</h1>
          {printable.vatNumber && (
            <p className="text-center text-xs text-slate-600">{_t("ui.s0616")} {printable.vatNumber}</p>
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
            <p className="flex justify-between"><span>{money(printable.subtotal)}</span><span>{_t("ui.s0728")}</span></p>
            {printable.discount > 0 && (
              <p className="flex justify-between"><span>{money(printable.discount)}</span><span>{_t("ui.s0589")}</span></p>
            )}
            <p className="flex justify-between">
              <span>{money(roundMoney(printable.subtotal - printable.discount))}</span>
              <span>{_t("ui.s0727")}</span>
            </p>
            <p className="flex justify-between">
              <span>{money(printable.taxAmount)}</span>
              <span>{_t("ui.s1529")}{Math.round(printable.vatRate * 1000) / 10}%)</span>
            </p>
            <p className="flex justify-between text-lg font-black"><span>{money(printable.totalAmount)}</span><span>{_t("ui.s0460")}</span></p>
          </div>
          {printable.qrTlv && (
            <img
              alt={_t("ui.s1436")}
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
            {_t("ui.s1536")}
          </button>
          <button
            type="button"
            onClick={() => printSaleDocument(a4InvoiceHtml(printable), "a4")}
            className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-slate-800 text-sm font-black text-white"
          >
            <Printer className="h-5 w-5" />
            {_t("ui.s1537")}
          </button>
          <a
            href={whatsAppInvoiceUrl(printable)}
            target="_blank"
            rel="noreferrer"
            className="col-span-2 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-sm font-black text-white"
          >
            <MessageCircle className="h-5 w-5" />
            {_t("ui.s1869")}
          </a>
          <button
            type="button"
            onClick={startNewSale}
            className="col-span-2 min-h-14 rounded-2xl bg-amber-500 text-base font-black text-slate-950"
          >
            {_t("ui.s1614")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 text-start">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-300">
          <ShoppingCart className="h-4 w-4" />
          {_t("ui.s0517")}
        </div>
        <h1 className="text-2xl font-black text-white">{_t("ui.s1614")}</h1>
      </div>

      {isSuperAdmin && (
        <label className="block space-y-1 text-xs font-bold text-slate-300">
          {_t("ui.s0769")}
          <select
            value={selectedTenant}
            onChange={(event) => setSelectedTenant(event.target.value)}
            className="min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-sm text-slate-100"
          >
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block space-y-1 text-xs font-bold text-slate-300" htmlFor="sale-search">
        {_t("ui.s0317")}
        <div className="relative">
          <input
            id="sale-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={_t("ui.s0482")}
            className="min-h-14 w-full rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 ps-12 text-base text-slate-100"
          />
          <Search className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
        </div>
      </label>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {matches.length === 0 ? (
          <p className="text-sm text-slate-400 sm:col-span-2">{_t("ui.s1757")}</p>
        ) : (
          matches.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                if (item.price == null) {
                  setCustomName(item.name);
                  setCustomPrice("");
                  return;
                }
                addLine({
                  key: item.key,
                  inventoryItemId: item.inventoryItemId,
                  name: item.name,
                  unitPrice: item.price,
                  kind: item.kind,
                });
              }}
              className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-4 text-start"
            >
              <span className="font-bold text-amber-300">{item.price == null ? _t("ui.s1246") : money(item.price)}</span>
              <span>
                <span className="block text-base font-bold text-white">{item.name}</span>
                <span className="text-xs text-slate-500">{item.hint}</span>
              </span>
            </button>
          ))
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-3xl border border-slate-800 bg-slate-900/70 p-4 sm:grid-cols-[1fr_8rem_auto]">
        <label className="text-xs font-bold text-slate-300" htmlFor="custom-name">
          {_t("ui.s0847")}
          <input
            id="custom-name"
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-slate-100"
          />
        </label>
        <label className="text-xs font-bold text-slate-300" htmlFor="custom-price">
          {_t("ui.s0633")}
          <input
            id="custom-price"
            value={customPrice}
            onChange={(event) => setCustomPrice(event.target.value)}
            inputMode="decimal"
            className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-slate-100"
          />
        </label>
        <button
          type="button"
          onClick={addCustom}
          className="min-h-12 self-end rounded-xl bg-slate-800 px-4 text-sm font-black text-white"
        >
          {_t("ui.s0237")}
        </button>
      </div>

      <div className="space-y-2">
        {cart.length === 0 ? (
          <p className="rounded-3xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
            {_t("ui.s0641")}
          </p>
        ) : (
          cart.map((line) => (
            <div key={line.key} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={`إنقاص كمية ${line.name}`}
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
                <span className="w-8 text-center text-lg font-black" aria-live="polite">{line.qty}</span>
                <button
                  type="button"
                  aria-label={`زيادة كمية ${line.name}`}
                  onClick={() =>
                    setCart((prev) => prev.map((item) => (item.key === line.key ? { ...item, qty: item.qty + 1 } : item)))
                  }
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800"
                >
                  <Plus className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  aria-label={`حذف ${line.name}`}
                  onClick={() => setCart((prev) => prev.filter((item) => item.key !== line.key))}
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-rose-950 text-rose-300"
                >
                  <Trash2 className="h-5 w-5" />
                </button>
              </div>
              <div>
                <p className="font-bold text-white">{line.name}</p>
                <p className="text-sm text-amber-300">{money(line.unitPrice * line.qty)}</p>
              </div>
            </div>
          ))
        )}
      </div>

      <section className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-4" aria-label={_t("ui.s0671")}>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={walkIn}
            onClick={() => {
              setWalkIn(true);
              setCustomerId("");
              setCustomerName("");
              setCustomerPhone("");
              setCustomerQuery("");
            }}
            className={`min-h-12 rounded-xl text-sm font-black ${walkIn ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-200"}`}
          >
            {_t("ui.s1592")}
          </button>
          <button
            type="button"
            aria-pressed={!walkIn}
            onClick={() => setWalkIn(false)}
            className={`min-h-12 rounded-xl text-sm font-black ${!walkIn ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-200"}`}
          >
            {_t("ui.s0377")}
          </button>
        </div>
        {!walkIn && (
          <div className="space-y-2">
            {customerName && (
              <p className="rounded-xl bg-slate-950 px-3 py-2 text-sm text-white">
                {customerName}
                {customerPhone ? ` · ${customerPhone}` : ""}
              </p>
            )}
            <label className="block text-xs font-bold text-slate-300" htmlFor="customer-search">
              {_t("ui.s0313")}
              <input
                id="customer-search"
                value={customerQuery}
                onChange={(event) => setCustomerQuery(event.target.value)}
                className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base"
              />
            </label>
            {customerHits.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => chooseCustomer(customer)}
                className="flex min-h-12 w-full items-center justify-between rounded-xl bg-slate-950 px-3 text-sm"
              >
                <span dir="ltr" className="text-slate-400">{customer.phone}</span>
                <span className="font-bold text-white">{customer.name}</span>
              </button>
            ))}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <label className="text-xs font-bold text-slate-300" htmlFor="new-customer-name">
                {_t("ui.s1590")}
                <input
                  id="new-customer-name"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder={_t("ui.s0480")}
                  className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base"
                />
              </label>
              <label className="text-xs font-bold text-slate-300" htmlFor="new-customer-phone">
                {_t("ui.s0561")}
                <input
                  id="new-customer-phone"
                  value={newPhone}
                  onChange={(event) => setNewPhone(event.target.value)}
                  inputMode="tel"
                  dir="ltr"
                  placeholder="05xxxxxxxx"
                  className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base"
                />
              </label>
              <button
                type="button"
                onClick={saveCustomer}
                disabled={addingCustomer}
                className="min-h-12 self-end rounded-xl bg-slate-800 px-4 text-sm font-black text-white disabled:opacity-50"
              >
                {addingCustomer ? _t("ui.s1197") : _t("ui.s1283")}
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="space-y-2">
        <p className="text-xs font-bold text-slate-300">{_t("ui.s0589")}</p>
        <div className="grid grid-cols-[auto_auto_1fr] gap-2">
          <button
            type="button"
            aria-pressed={discountMode === "amount"}
            onClick={() => setDiscountMode("amount")}
            className={`min-h-12 rounded-xl px-4 text-sm font-black ${discountMode === "amount" ? "bg-amber-500 text-slate-950" : "bg-slate-800"}`}
          >
            {_t("ui.s1799")}
          </button>
          <button
            type="button"
            aria-pressed={discountMode === "percent"}
            onClick={() => setDiscountMode("percent")}
            className={`min-h-12 rounded-xl px-4 text-sm font-black ${discountMode === "percent" ? "bg-amber-500 text-slate-950" : "bg-slate-800"}`}
          >
            {_t("ui.s1978")}
          </button>
          <input
            id="discount-value"
            value={discountValue}
            onChange={(event) => setDiscountValue(event.target.value)}
            inputMode="decimal"
            placeholder={discountMode === "percent" ? "0" : "0.00"}
            aria-label={discountMode === "percent" ? _t("ui.s1976") : _t("ui.s1800")}
            className="min-h-12 rounded-xl border border-slate-800 bg-slate-950 px-3 text-base"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PAYMENT_METHODS.map((method) => (
          <button
            key={method}
            type="button"
            aria-pressed={paymentMethod === method}
            onClick={() => setPaymentMethod(method)}
            className={`min-h-12 rounded-xl text-sm font-black ${
              paymentMethod === method ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-200"
            }`}
          >
            {PAYMENT_METHOD_LABELS[method]}
          </button>
        ))}
      </div>

      {paymentMethod === "split" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="text-xs font-bold text-slate-300">
            {_t("ui.s2014")}
            <input value={splitCash} onChange={(event) => setSplitCash(event.target.value)} inputMode="decimal" className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base" />
          </label>
          <label className="text-xs font-bold text-slate-300">
            {_t("ui.s0841")}
            <input value={splitCard} onChange={(event) => setSplitCard(event.target.value)} inputMode="decimal" className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base" />
          </label>
          <label className="text-xs font-bold text-slate-300">
            {_t("ui.s0908")}
            <input value={splitTransfer} onChange={(event) => setSplitTransfer(event.target.value)} inputMode="decimal" className="mt-1 min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-base" />
          </label>
          {!splitOk && (
            <p className="text-sm text-amber-300 sm:col-span-3">
              {_t("ui.s0725")} {money(roundMoney(totals.totalAmount - (split.cash + split.card + split.transfer)))}
            </p>
          )}
        </div>
      )}

      <div className="rounded-3xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300" aria-live="polite">
        <p className="flex justify-between"><span>{money(totals.subtotal)}</span><span>{_t("ui.s0728")}</span></p>
        <p className="flex justify-between"><span>{money(totals.discount)}</span><span>{_t("ui.s0589")}</span></p>
        <p className="flex justify-between"><span>{money(roundMoney(totals.subtotal - totals.discount))}</span><span>{_t("ui.s0727")}</span></p>
        <p className="flex justify-between"><span>{money(totals.taxAmount)}</span><span>{_t("ui.s1529")}{vatPercent}%)</span></p>
        <p className="mt-1 flex justify-between text-xl font-black text-white">
          <span>{money(totals.totalAmount)}</span>
          <span>{_t("ui.s0460")}</span>
        </p>
      </div>

      {warning && <p className="rounded-2xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{warning}</p>}

      <button
        type="button"
        onClick={issue}
        disabled={issuing || cart.length === 0 || !splitOk}
        className="min-h-16 w-full rounded-2xl bg-amber-500 text-lg font-black text-slate-950 disabled:opacity-50"
      >
        {issuing ? _t("ui.s1191") : _t("ui.s0233")}
      </button>
    </div>
  );
}
