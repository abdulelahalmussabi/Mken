export interface InventoryCsvRow {
  line: number;
  name: string;
  sku: string;
  barcode: string;
  cost: number;
  price: number;
  qty: number;
  lowStock: number;
  errors: string[];
}

const HEADER_ALIASES: Record<string, keyof Omit<InventoryCsvRow, "line" | "errors">> = {
  name: "name",
  sku: "sku",
  barcode: "barcode",
  cost: "cost",
  price: "price",
  qty: "qty",
  quantity: "qty",
  low_stock: "lowStock",
  lowstock: "lowStock",
  min_stock: "lowStock",
};

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === "," && !quoted) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function numberCell(value: string, label: string, errors: string[]): number {
  if (!value) return 0;
  const parsed = Number(value.replace(/,/g, ""));
  if (!Number.isFinite(parsed) || parsed < 0) {
    errors.push(`${label} يجب أن يكون رقماً غير سالب`);
    return 0;
  }
  return parsed;
}

/** Parse a CSV with columns name, sku, barcode, cost, price, qty, low_stock. */
export function parseInventoryCsv(text: string): { rows: InventoryCsvRow[]; error?: string } {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = source.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { rows: [], error: "الملف فارغ" };

  const header = splitCsvLine(lines[0]).map((cell) => cell.trim().toLowerCase());
  const index = new Map<keyof Omit<InventoryCsvRow, "line" | "errors">, number>();
  header.forEach((cell, position) => {
    const key = HEADER_ALIASES[cell];
    if (key && !index.has(key)) index.set(key, position);
  });
  if (!index.has("name")) {
    return { rows: [], error: "عمود name مطلوب. الأعمدة: name, sku, barcode, cost, price, qty, low_stock" };
  }

  const rows: InventoryCsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const errors: string[] = [];
    const read = (key: keyof Omit<InventoryCsvRow, "line" | "errors">) => {
      const at = index.get(key);
      return at === undefined ? "" : (cells[at] || "").trim();
    };
    const name = read("name");
    if (!name) errors.push("اسم الصنف مطلوب");
    if (name.length > 160) errors.push("اسم الصنف أطول من المسموح");
    const qty = numberCell(read("qty"), "الكمية", errors);
    if (read("qty") && !Number.isInteger(qty)) errors.push("الكمية يجب أن تكون عدداً صحيحاً");
    const low = numberCell(read("lowStock"), "حد التنبيه", errors);
    rows.push({
      line: i + 1,
      name,
      sku: read("sku").slice(0, 80),
      barcode: read("barcode").slice(0, 80),
      cost: numberCell(read("cost"), "التكلفة", errors),
      price: numberCell(read("price"), "سعر البيع", errors),
      qty,
      lowStock: low,
      errors,
    });
  }

  if (rows.length === 0) return { rows: [], error: "لا توجد صفوف بيانات بعد العناوين" };
  return { rows };
}
