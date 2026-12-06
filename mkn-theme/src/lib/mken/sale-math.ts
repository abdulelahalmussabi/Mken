/**
 * Pure POS math, ZATCA phase-1 TLV, and sale-body parsing.
 * Safe for client components — no server or database imports.
 */

export const DEFAULT_VAT_RATE = 0.15;
export const WALK_IN_CUSTOMER_NAME = "عميل نقدي";
export const PAYMENT_METHODS = ["cash", "card", "transfer"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "نقد",
  card: "بطاقة",
  transfer: "تحويل",
};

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
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  stockPolicy: "reject" | "warn";
  walkIn: boolean;
}

/** Returns an Arabic error string or a normalized sale. */
export function parseSaleBody(body: unknown): ParsedSale | string {
  if (!body || typeof body !== "object") return "طلب غير صالح";
  const bag = body as {
    items?: unknown;
    customer?: unknown;
    paymentMethod?: unknown;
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
    return "طريقة الدفع يجب أن تكون نقد أو بطاقة أو تحويل";
  }

  let customerName = "";
  let customerPhone = "";
  if (bag.customer && typeof bag.customer === "object") {
    const customer = bag.customer as { name?: unknown; phone?: unknown };
    if (typeof customer.name === "string") customerName = customer.name.trim();
    if (typeof customer.phone === "string") customerPhone = customer.phone.trim();
  }
  if (customerName.length > 120) return "اسم العميل أطول من المسموح";
  if (customerPhone.length > 20) return "رقم الجوال أطول من المسموح";
  const walkIn = !customerName && !customerPhone;

  const stockPolicy = bag.stockPolicy === "warn" ? "warn" : "reject";
  return {
    lines,
    customerName: customerName || WALK_IN_CUSTOMER_NAME,
    customerPhone,
    paymentMethod: method as PaymentMethod,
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

export function thermalInvoiceHtml(sale: PrintableSale): string {
  const qr = sale.qrTlv
    ? `<div style="text-align:center;margin-top:12px"><img alt="ZATCA QR" src="${qrImageUrl(sale.qrTlv, 140)}" width="120" height="120" /><div style="font-size:11px;color:#166534;font-weight:700">فاتورة مبسطة معتمدة ضريبياً</div></div>`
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
      <div>المجموع قبل الضريبة: ${money(sale.subtotal)}</div>
      <div>ضريبة القيمة المضافة (${vatLabel(sale.vatRate)}%): ${money(sale.taxAmount)}</div>
      <div style="font-weight:800;font-size:14px">الإجمالي: ${money(sale.totalAmount)}</div>
    </div>
    ${qr}
  </div>`;
}

export function a4InvoiceHtml(sale: PrintableSale): string {
  const qr = sale.qrTlv
    ? `<img alt="ZATCA QR" src="${qrImageUrl(sale.qrTlv, 150)}" width="130" height="130" />`
    : "";
  const rows = sale.items
    .map((item, index) => {
      const tax = roundMoney(item.total * sale.vatRate);
      return `<tr>
        <td style="padding:8px;text-align:center">${index + 1}</td>
        <td style="padding:8px">${escapeHtml(item.name)}</td>
        <td style="padding:8px;text-align:center">${item.quantity}</td>
        <td style="padding:8px;text-align:left">${item.price.toFixed(2)}</td>
        <td style="padding:8px;text-align:center">${vatLabel(sale.vatRate)}%</td>
        <td style="padding:8px;text-align:left">${tax.toFixed(2)}</td>
        <td style="padding:8px;text-align:left;font-weight:700">${roundMoney(item.total + tax).toFixed(2)}</td>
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
        <th style="padding:8px">السعر</th><th style="padding:8px">الضريبة</th><th style="padding:8px">مبلغ الضريبة</th><th style="padding:8px">الإجمالي</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p>المجموع قبل الضريبة: ${money(sale.subtotal)}</p>
    <p>ضريبة القيمة المضافة (${vatLabel(sale.vatRate)}%): ${money(sale.taxAmount)}</p>
    <p style="font-size:18px;font-weight:800">الإجمالي: ${money(sale.totalAmount)}</p>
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
    `ضريبة القيمة المضافة: ${roundMoney(sale.taxAmount).toFixed(2)} ر.س`,
    ...sale.items.map((item) => `${item.name} × ${item.quantity} = ${item.total.toFixed(2)}`),
  ].filter(Boolean);
  const text = encodeURIComponent(lines.join("\n"));
  const phone = normalizeWhatsAppPhone(sale.customerPhone || "");
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}
