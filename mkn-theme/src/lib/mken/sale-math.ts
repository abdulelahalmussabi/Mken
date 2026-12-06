/**
 * Pure POS math, ZATCA phase-1 TLV, and sale-body parsing.
 * Safe for client components — no server or database imports.
 */

export const DEFAULT_VAT_RATE = 0.15;
export const WALK_IN_CUSTOMER_NAME = "عميل نقدي";
export const PAYMENT_METHODS = ["cash", "card", "transfer", "split"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "نقد",
  card: "بطاقة / مدى",
  transfer: "تحويل",
  split: "مقسّم",
};

export interface PaymentSplit {
  cash: number;
  card: number;
  transfer: number;
}

export interface SaleLineInput {
  inventoryItemId?: string;
  name: string;
  qty: number;
  unitPrice: number;
}

export interface SaleLine extends SaleLineInput {
  lineTotal: number;
}

export interface SaleTotals {
  items: SaleLine[];
  subtotal: number;
  discount: number;
  taxAmount: number;
  totalAmount: number;
  vatRate: number;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function vatRateFromConfig(config: unknown): number {
  if (!config || typeof config !== "object") return DEFAULT_VAT_RATE;
  const bag = config as {
    zatcaConfig?: { vatRate?: unknown; taxRate?: unknown };
    tax?: { vatRate?: unknown; rate?: unknown };
  };
  const raw =
    bag.zatcaConfig?.vatRate ??
    bag.zatcaConfig?.taxRate ??
    bag.tax?.vatRate ??
    bag.tax?.rate;
  const rate = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(rate) || rate < 0) return DEFAULT_VAT_RATE;
  const fraction = rate > 1 ? rate / 100 : rate;
  if (fraction > 1) return DEFAULT_VAT_RATE;
  return fraction;
}

export function sellerFromConfig(
  config: unknown,
  businessName?: string | null
): { sellerName: string; vatNumber: string; phone: string } {
  const bag = (config && typeof config === "object" ? config : {}) as {
    brand?: { name?: string };
    phone?: string;
    zatcaConfig?: { vatNumber?: string; vat?: string; vat_number?: string; sellerName?: string };
  };
  const sellerName = (
    bag.zatcaConfig?.sellerName ||
    bag.brand?.name ||
    businessName ||
    "منشأتي"
  ).trim();
  const vatNumber = String(
    bag.zatcaConfig?.vatNumber || bag.zatcaConfig?.vat || bag.zatcaConfig?.vat_number || ""
  ).trim();
  return { sellerName: sellerName || "منشأتي", vatNumber, phone: String(bag.phone || "").trim() };
}

export function computeSaleTotals(
  lines: SaleLineInput[],
  vatRate = DEFAULT_VAT_RATE,
  discount = 0
): SaleTotals {
  const items = lines.map((line) => {
    const qty = line.qty;
    const unitPrice = roundMoney(line.unitPrice);
    return {
      ...line,
      unitPrice,
      lineTotal: roundMoney(qty * unitPrice),
    };
  });
  const subtotal = roundMoney(items.reduce((sum, line) => sum + line.lineTotal, 0));
  const safeDiscount = roundMoney(Math.min(Math.max(discount, 0), subtotal));
  const taxable = roundMoney(subtotal - safeDiscount);
  const taxAmount = roundMoney(taxable * vatRate);
  return {
    items,
    subtotal,
    discount: safeDiscount,
    taxAmount,
    totalAmount: roundMoney(taxable + taxAmount),
    vatRate,
  };
}

export interface ParsedSale {
  lines: SaleLineInput[];
  customerId?: string;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  discountAmount: number;
  discountPercent: number | null;
  split: PaymentSplit | null;
  stockPolicy: "reject" | "warn";
  walkIn: boolean;
}

function finiteMoney(value: unknown, max = 10_000_000): number | null {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > max) return null;
  return roundMoney(amount);
}

/** Absolute discount from a stored amount, or a percent of the pre-tax subtotal. */
export function discountAmountForSubtotal(
  subtotal: number,
  discountAmount: number,
  discountPercent: number | null
): number {
  if (discountPercent != null) {
    const percent = Math.min(Math.max(discountPercent, 0), 100);
    return roundMoney(Math.min(subtotal, subtotal * (percent / 100)));
  }
  return roundMoney(Math.min(Math.max(discountAmount, 0), subtotal));
}

export function splitMatchesTotal(split: PaymentSplit, total: number): boolean {
  const sum = roundMoney(split.cash + split.card + split.transfer);
  return Math.abs(sum - roundMoney(total)) <= 0.009;
}

/** Returns an Arabic error string or a normalized sale. */
export function parseSaleBody(body: unknown): ParsedSale | string {
  if (!body || typeof body !== "object") return "طلب غير صالح";
  const bag = body as {
    items?: unknown;
    customer?: unknown;
    paymentMethod?: unknown;
    discount?: unknown;
    split?: unknown;
    stockPolicy?: unknown;
  };
  if (!Array.isArray(bag.items) || bag.items.length === 0) return "أضف صنفاً واحداً على الأقل";
  if (bag.items.length > 50) return "الحد الأقصى 50 بنداً في الفاتورة";

  const lines: SaleLineInput[] = [];
  for (const raw of bag.items) {
    if (!raw || typeof raw !== "object") return "بند غير صالح";
    const item = raw as {
      inventoryItemId?: unknown;
      name?: unknown;
      qty?: unknown;
      unitPrice?: unknown;
    };
    const inventoryItemId =
      typeof item.inventoryItemId === "string" ? item.inventoryItemId.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!inventoryItemId && !name) return "كل بند يحتاج اسماً أو صنفاً من المخزون";
    if (name.length > 160) return "اسم الصنف أطول من المسموح";
    const qty = Number(item.qty);
    const unitPrice = Number(item.unitPrice);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000) return "الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر";
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10_000_000) {
      return "سعر الوحدة غير صالح";
    }
    lines.push({
      inventoryItemId: inventoryItemId || undefined,
      name,
      qty,
      unitPrice,
    });
  }

  const method = typeof bag.paymentMethod === "string" ? bag.paymentMethod.trim() : "";
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) {
    return "طريقة الدفع يجب أن تكون نقد أو بطاقة أو تحويل أو تقسيم";
  }

  let discountAmount = 0;
  let discountPercent: number | null = null;
  if (bag.discount != null && bag.discount !== "") {
    if (typeof bag.discount === "number" || typeof bag.discount === "string") {
      const amount = finiteMoney(bag.discount);
      if (amount == null) return "قيمة الخصم غير صالحة";
      discountAmount = amount;
    } else if (typeof bag.discount === "object") {
      const spec = bag.discount as { type?: unknown; value?: unknown };
      const value = finiteMoney(spec.value, spec.type === "percent" ? 100 : 10_000_000);
      if (value == null) return "قيمة الخصم غير صالحة";
      if (spec.type === "percent") discountPercent = value;
      else if (spec.type === "amount") discountAmount = value;
      else return "نوع الخصم يجب أن يكون مبلغاً أو نسبة";
    } else {
      return "قيمة الخصم غير صالحة";
    }
  }

  let split: PaymentSplit | null = null;
  if (method === "split") {
    if (!bag.split || typeof bag.split !== "object") return "أدخل مبالغ التقسيم";
    const parts = bag.split as { cash?: unknown; card?: unknown; transfer?: unknown };
    const cash = finiteMoney(parts.cash ?? 0);
    const card = finiteMoney(parts.card ?? 0);
    const transfer = finiteMoney(parts.transfer ?? 0);
    if (cash == null || card == null || transfer == null) return "مبالغ التقسيم غير صالحة";
    split = { cash, card, transfer };
  }

  let customerId = "";
  let customerName = "";
  let customerPhone = "";
  if (bag.customer && typeof bag.customer === "object") {
    const customer = bag.customer as { id?: unknown; name?: unknown; phone?: unknown };
    if (typeof customer.id === "string") customerId = customer.id.trim();
    if (typeof customer.name === "string") customerName = customer.name.trim();
    if (typeof customer.phone === "string") customerPhone = customer.phone.trim();
  }
  if (customerId.length > 80) return "معرّف العميل غير صالح";
  if (customerName.length > 120) return "اسم العميل أطول من المسموح";
  if (customerPhone.length > 20) return "رقم الجوال أطول من المسموح";
  const walkIn = !customerName && !customerPhone;

  const stockPolicy = bag.stockPolicy === "warn" ? "warn" : "reject";
  return {
    lines,
    customerId: customerId || undefined,
    customerName: customerName || WALK_IN_CUSTOMER_NAME,
    customerPhone,
    paymentMethod: method as PaymentMethod,
    discountAmount,
    discountPercent,
    split,
    stockPolicy,
    walkIn,
  };
}

export function formatInvoiceNumber(seq: number): string {
  const safe = Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 1;
  return String(safe).padStart(6, "0");
}

export function invoiceIdForTenant(slug: string, seq: number): string {
  const clean = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) || "store";
  return `${clean}-INV-${formatInvoiceNumber(seq)}`;
}

/**
 * ZATCA phase-1 simplified tax invoice QR: TLV tags 1–5, UTF-8, base64.
 * Ported from public/js/admin-invoices.js getZatcaTlvQrCode.
 */
export function zatcaPhase1Tlv(input: {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  totalAmount: number | string;
  taxAmount: number | string;
}): string {
  const encoder = new TextEncoder();
  const records = [
    tlvRecord(encoder, 1, input.sellerName),
    tlvRecord(encoder, 2, input.vatNumber),
    tlvRecord(encoder, 3, input.timestamp),
    tlvRecord(encoder, 4, String(input.totalAmount)),
    tlvRecord(encoder, 5, String(input.taxAmount)),
  ];
  const totalLen = records.reduce((sum, record) => sum + record.length, 0);
  const buffer = new Uint8Array(totalLen);
  let offset = 0;
  for (const record of records) {
    buffer.set(record, offset);
    offset += record.length;
  }
  let binary = "";
  for (let i = 0; i < buffer.length; i++) binary += String.fromCharCode(buffer[i]);
  return btoa(binary);
}

function tlvRecord(encoder: TextEncoder, tag: number, value: string): Uint8Array {
  const valBytes = encoder.encode(value);
  const len = Math.min(valBytes.length, 255);
  const record = new Uint8Array(2 + len);
  record[0] = tag;
  record[1] = len;
  record.set(valBytes.subarray(0, len), 2);
  return record;
}

export function qrImageUrl(payload: string, size = 180): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(payload)}`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface PrintableSale {
  id: string;
  invoiceNumber?: string | null;
  sellerName: string;
  sellerPhone?: string;
  vatNumber: string;
  vatRate: number;
  customerName: string;
  customerPhone?: string;
  createdAt?: string | null;
  paymentMethod?: string;
  items: { name: string; quantity: number; price: number; total: number }[];
  subtotal: number;
  discount: number;
  taxAmount: number;
  totalAmount: number;
  qrTlv?: string | null;
  paymentSplit?: PaymentSplit | null;
}

export function printableFromInvoice(invoice: {
  id: string;
  invoiceNumber?: string | null;
  sellerName?: string | null;
  vatNumber?: string | null;
  vatRate?: number | null;
  customerName: string;
  customerPhone?: string;
  createdAt?: string | null;
  paymentMethod?: string;
  items: { name?: string; title?: string; serviceTitle?: string; quantity?: number; price?: number; total?: number }[];
  subtotal: number;
  discount: number;
  taxAmount: number;
  totalAmount: number;
  zatcaQrCode?: string | null;
  paymentSplit?: PaymentSplit | null;
}): PrintableSale {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber || invoice.id,
    sellerName: invoice.sellerName || "منشأتي",
    vatNumber: invoice.vatNumber || "",
    vatRate: invoice.vatRate ?? DEFAULT_VAT_RATE,
    customerName: invoice.customerName || WALK_IN_CUSTOMER_NAME,
    customerPhone: invoice.customerPhone || "",
    createdAt: invoice.createdAt,
    paymentMethod: invoice.paymentMethod,
    subtotal: invoice.subtotal,
    discount: invoice.discount,
    taxAmount: invoice.taxAmount,
    totalAmount: invoice.totalAmount,
    qrTlv: invoice.zatcaQrCode,
    paymentSplit: invoice.paymentSplit || null,
    items: invoice.items.map((item) => {
      const quantity = Number(item.quantity) || 0;
      const price = Number(item.price) || 0;
      return {
        name: item.name || item.title || item.serviceTitle || "بند",
        quantity,
        price,
        total: item.total != null ? Number(item.total) : roundMoney(quantity * price),
      };
    }),
  };
}

function money(value: number): string {
  return `${roundMoney(value).toFixed(2)} ريال`;
}

function vatLabel(rate: number): string {
  const pct = roundMoney(rate * 100);
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2);
}

function splitHtml(sale: PrintableSale): string {
  const split = sale.paymentSplit;
  if (!split || sale.paymentMethod !== "split") return "";
  return `<div>تقسيم الدفع — نقد: ${money(split.cash)} · بطاقة / مدى: ${money(split.card)} · تحويل: ${money(split.transfer)}</div>`;
}

export function thermalInvoiceHtml(sale: PrintableSale): string {
  const qr = sale.qrTlv
    ? `<div style="text-align:center;margin-top:12px"><img alt="رمز الفاتورة" src="${qrImageUrl(sale.qrTlv, 140)}" width="120" height="120" /><div style="font-size:11px;font-weight:700">فاتورة ضريبية مبسطة</div></div>`
    : "";
  const rows = sale.items
    .map(
      (item) =>
        `<tr><td style="padding:4px 0;text-align:right">${escapeHtml(item.name)}</td><td style="text-align:center">${item.quantity}</td><td style="text-align:left">${item.price.toFixed(2)}</td><td style="text-align:left">${item.total.toFixed(2)}</td></tr>`
    )
    .join("");
  const when = sale.createdAt ? new Date(sale.createdAt).toLocaleString("ar-SA") : "";
  const pay = PAYMENT_METHOD_LABELS[sale.paymentMethod as PaymentMethod] || sale.paymentMethod || "";
  return `<div style="width:72mm;margin:0 auto;font-family:Tahoma,sans-serif;font-size:12px;color:#000;direction:rtl;text-align:right">
    <div style="text-align:center;border-bottom:2px dashed #000;padding-bottom:8px;margin-bottom:8px">
      <div style="font-size:16px;font-weight:800">${escapeHtml(sale.sellerName)}</div>
      <div>فاتورة ضريبية مبسطة</div>
      ${sale.vatNumber ? `<div>الرقم الضريبي: ${escapeHtml(sale.vatNumber)}</div>` : ""}
      ${sale.sellerPhone ? `<div>الهاتف: ${escapeHtml(sale.sellerPhone)}</div>` : ""}
    </div>
    <div style="font-size:11px;line-height:1.5;margin-bottom:8px">
      <div>رقم الفاتورة: ${escapeHtml(sale.invoiceNumber || sale.id)}</div>
      <div>التاريخ: ${escapeHtml(when)}</div>
      <div>العميل: ${escapeHtml(sale.customerName)}</div>
      ${sale.customerPhone ? `<div>الجوال: ${escapeHtml(sale.customerPhone)}</div>` : ""}
      ${pay ? `<div>الدفع: ${escapeHtml(pay)}</div>` : ""}
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:11px"><thead><tr style="border-bottom:1px solid #000"><th style="text-align:right">الصنف</th><th>الكمية</th><th style="text-align:left">السعر</th><th style="text-align:left">المجموع</th></tr></thead><tbody>${rows}</tbody></table>
    <div style="border-top:1px solid #000;margin-top:8px;padding-top:6px">
      <div>المجموع قبل الخصم: ${money(sale.subtotal)}</div>
      ${sale.discount > 0 ? `<div>الخصم: ${money(sale.discount)}</div>` : ""}
      <div>المجموع الخاضع للضريبة: ${money(roundMoney(sale.subtotal - sale.discount))}</div>
      <div>ضريبة القيمة المضافة (${vatLabel(sale.vatRate)}%): ${money(sale.taxAmount)}</div>
      <div style="font-weight:800;font-size:14px">الإجمالي: ${money(sale.totalAmount)}</div>
      ${splitHtml(sale)}
    </div>
    ${qr}
  </div>`;
}

export function a4InvoiceHtml(sale: PrintableSale): string {
  const qr = sale.qrTlv
    ? `<img alt="رمز الفاتورة" src="${qrImageUrl(sale.qrTlv, 150)}" width="130" height="130" />`
    : "";
  const rows = sale.items
    .map((item, index) => {
      return `<tr>
        <td style="padding:8px;text-align:center">${index + 1}</td>
        <td style="padding:8px">${escapeHtml(item.name)}</td>
        <td style="padding:8px;text-align:center">${item.quantity}</td>
        <td style="padding:8px;text-align:left">${item.price.toFixed(2)}</td>
        <td style="padding:8px;text-align:left;font-weight:700">${item.total.toFixed(2)}</td>
      </tr>`;
    })
    .join("");
  const when = sale.createdAt ? new Date(sale.createdAt).toLocaleString("ar-SA") : "";
  return `<div style="font-family:Tahoma,sans-serif;color:#000;direction:rtl;text-align:right">
    <h1 style="margin:0 0 4px">فاتورة ضريبية مبسطة</h1>
    <p style="margin:0">${escapeHtml(sale.sellerName)}</p>
    <p style="margin:0">الرقم الضريبي: ${escapeHtml(sale.vatNumber || "—")}</p>
    <p style="margin:0 0 12px">رقم الفاتورة: ${escapeHtml(sale.invoiceNumber || sale.id)} — ${escapeHtml(when)}</p>
    <p>العميل: ${escapeHtml(sale.customerName)} ${sale.customerPhone ? "— " + escapeHtml(sale.customerPhone) : ""}</p>
    <table style="width:100%;border-collapse:collapse;border:1px solid #ddd">
      <thead><tr style="background:#f4f4f5">
        <th style="padding:8px">#</th><th style="padding:8px">الصنف</th><th style="padding:8px">الكمية</th>
        <th style="padding:8px">السعر</th><th style="padding:8px">المجموع</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p>المجموع قبل الخصم: ${money(sale.subtotal)}</p>
    ${sale.discount > 0 ? `<p>الخصم: ${money(sale.discount)}</p>` : ""}
    <p>المجموع الخاضع للضريبة: ${money(roundMoney(sale.subtotal - sale.discount))}</p>
    <p>ضريبة القيمة المضافة (${vatLabel(sale.vatRate)}%): ${money(sale.taxAmount)}</p>
    <p style="font-size:18px;font-weight:800">الإجمالي: ${money(sale.totalAmount)}</p>
    ${splitHtml(sale)}
    <div>${qr}</div>
  </div>`;
}

export function printSaleDocument(html: string, size: "80mm" | "a4"): boolean {
  if (typeof window === "undefined") return false;
  const popup = window.open("", "_blank", "noopener,noreferrer,width=840,height=900");
  if (!popup) return false;
  const page = size === "80mm" ? "80mm auto" : "A4";
  const margin = size === "80mm" ? "3mm" : "14mm";
  popup.document.write(
    `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>فاتورة ضريبية مبسطة</title><style>@page{size:${page};margin:${margin}}body{margin:0;background:#fff}</style></head><body>${html}<script>window.addEventListener("load",function(){window.print()})<\/script></body></html>`
  );
  popup.document.close();
  return true;
}

export function normalizeWhatsAppPhone(phone: string): string {
  let digits = phone.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `966${digits.slice(1)}`;
  if (digits.length < 8) return "";
  return digits;
}

export function whatsAppInvoiceUrl(sale: PrintableSale): string {
  const lines = [
    `فاتورة ضريبية مبسطة ${sale.invoiceNumber || sale.id}`,
    sale.sellerName,
    sale.vatNumber ? `الرقم الضريبي: ${sale.vatNumber}` : "",
    `الإجمالي: ${roundMoney(sale.totalAmount).toFixed(2)} ر.س`,
    sale.discount > 0 ? `الخصم: ${roundMoney(sale.discount).toFixed(2)} ر.س` : "",
    `ضريبة القيمة المضافة (${vatLabel(sale.vatRate)}%): ${roundMoney(sale.taxAmount).toFixed(2)} ر.س`,
    ...sale.items.map((item) => `${item.name} × ${item.quantity} = ${item.total.toFixed(2)}`),
  ].filter(Boolean);
  const text = encodeURIComponent(lines.join("\n"));
  const phone = normalizeWhatsAppPhone(sale.customerPhone || "");
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}

export type SalePeriod = "all" | "today" | "week" | "month";

/** Calendar date in Asia/Riyadh as YYYY-MM-DD. */
export function riyadhYmd(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Inclusive start of the period. Week starts Saturday, matching the Saudi weekend. */
export function periodStartYmd(period: SalePeriod, now = new Date()): string | null {
  if (period === "all") return null;
  const today = riyadhYmd(now);
  if (period === "today") return today;
  if (period === "month") return `${today.slice(0, 8)}01`;
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh",
    weekday: "short",
  }).format(now);
  const index = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);
  const sinceSaturday = index < 0 ? 0 : (index + 1) % 7;
  const [year, month, day] = today.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  start.setUTCDate(start.getUTCDate() - sinceSaturday);
  return start.toISOString().slice(0, 10);
}

export function createdInPeriod(
  createdAt: string | null | undefined,
  period: SalePeriod,
  now = new Date()
): boolean {
  if (period === "all") return true;
  if (!createdAt) return false;
  const when = new Date(createdAt);
  if (Number.isNaN(when.getTime())) return false;
  const day = riyadhYmd(when);
  const start = periodStartYmd(period, now);
  const today = riyadhYmd(now);
  return !!start && day >= start && day <= today;
}

export interface PosDraftLine {
  key: string;
  inventoryItemId?: string;
  name: string;
  qty: number;
  unitPrice: number;
  kind?: "product" | "service" | "custom";
}

export interface PosDraft {
  cart: PosDraftLine[];
  customerId: string;
  customerName: string;
  customerPhone: string;
  walkIn: boolean;
  discountMode: "amount" | "percent";
  discountValue: string;
  paymentMethod: string;
  splitCash: string;
  splitCard: string;
  splitTransfer: string;
}

export function posDraftKey(tenant: string): string {
  const slug = tenant.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) || "store";
  return `mken-pos-draft:${slug}`;
}

export function parsePosDraft(raw: string | null | undefined): PosDraft | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<PosDraft>;
    if (!data || !Array.isArray(data.cart)) return null;
    const cart: PosDraftLine[] = [];
    for (const line of data.cart) {
      if (!line || typeof line !== "object") continue;
      const name = typeof line.name === "string" ? line.name.trim() : "";
      const qty = Number(line.qty);
      const unitPrice = Number(line.unitPrice);
      if (!name || !Number.isInteger(qty) || qty < 1 || qty > 100000) continue;
      if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10_000_000) continue;
      cart.push({
        key: typeof line.key === "string" && line.key ? line.key : `line-${cart.length}`,
        inventoryItemId: typeof line.inventoryItemId === "string" ? line.inventoryItemId : undefined,
        name: name.slice(0, 160),
        qty,
        unitPrice,
        kind: line.kind === "service" || line.kind === "custom" || line.kind === "product" ? line.kind : undefined,
      });
      if (cart.length >= 50) break;
    }
    const mode = data.discountMode === "percent" ? "percent" : "amount";
    const method = (PAYMENT_METHODS as readonly string[]).includes(data.paymentMethod || "")
      ? (data.paymentMethod as string)
      : "cash";
    return {
      cart,
      customerId: typeof data.customerId === "string" ? data.customerId.slice(0, 80) : "",
      customerName: typeof data.customerName === "string" ? data.customerName.slice(0, 120) : "",
      customerPhone: typeof data.customerPhone === "string" ? data.customerPhone.slice(0, 20) : "",
      walkIn: data.walkIn !== false,
      discountMode: mode,
      discountValue: typeof data.discountValue === "string" ? data.discountValue.slice(0, 12) : "",
      paymentMethod: method,
      splitCash: typeof data.splitCash === "string" ? data.splitCash.slice(0, 12) : "",
      splitCard: typeof data.splitCard === "string" ? data.splitCard.slice(0, 12) : "",
      splitTransfer: typeof data.splitTransfer === "string" ? data.splitTransfer.slice(0, 12) : "",
    };
  } catch {
    return null;
  }
}
