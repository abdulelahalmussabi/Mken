import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  computeShiftTotals,
  loadTenantFinance,
  makeId,
  roundMoney,
  saveTenantFinance,
  type CashShift,
  type ExpensePaymentMethod,
  type ExpenseRecord,
} from "@/lib/mken/finance";
import { fetchInvoices } from "@/lib/mken/invoices";

const VALID_EXPENSE_METHODS: ExpensePaymentMethod[] = ["cash", "card", "transfer"];

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const [{ finance, error }, invRes] = await Promise.all([
    loadTenantFinance(scope.slug),
    fetchInvoices(scope.slug, 500),
  ]);
  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  const invoices = invRes.invoices || [];
  const shifts = finance.shifts.map((s) =>
    computeShiftTotals(s, invoices, finance.expenses, finance.purchases)
  );
  const activeShift = shifts.find((s) => s.status === "open") || null;

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    activeShift,
    shifts,
    expenses: finance.expenses,
  });
}

export async function POST(request: Request) {
  const scope = await gatedTenantScope(request, "invoices");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action.trim() : "";

    const [{ finance, error }, invRes] = await Promise.all([
      loadTenantFinance(scope.slug),
      fetchInvoices(scope.slug, 500),
    ]);
    if (error) {
      return NextResponse.json({ success: false, message: error }, { status: 500 });
    }
    const invoices = invRes.invoices || [];

    if (action === "open-shift") {
      if (finance.shifts.some((s) => s.status === "open")) {
        return NextResponse.json(
          { success: false, message: "توجد وردية مفتوحة حالياً. أغلقها أولاً قبل فتح وردية جديدة." },
          { status: 400 }
        );
      }
      const openingFloat = Number(body.openingFloat ?? 0);
      if (!Number.isFinite(openingFloat) || openingFloat < 0) {
        return NextResponse.json(
          { success: false, message: "الرصيد الافتتاحي يجب أن يكون رقماً غير سالب" },
          { status: 400 }
        );
      }
      const cashierName =
        typeof body.cashierName === "string" && body.cashierName.trim()
          ? body.cashierName.trim()
          : scope.session?.email || "الكاشير";
      const shift: CashShift = {
        id: makeId("shf"),
        cashierName,
        status: "open",
        openedAt: new Date().toISOString(),
        closedAt: null,
        openingFloat: roundMoney(openingFloat),
        cashSales: 0,
        cardSales: 0,
        transferSales: 0,
        cashExpenses: 0,
        cashPurchases: 0,
        expectedCash: roundMoney(openingFloat),
        actualCash: null,
        variance: null,
        notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 300) : "",
      };
      const saved = await saveTenantFinance(scope.slug, {
        ...finance,
        shifts: [shift, ...finance.shifts].slice(0, 200),
      });
      if (!saved.ok) {
        return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
      }
      return NextResponse.json({ success: true, shift }, { status: 201 });
    }

    if (action === "close-shift") {
      const idx = finance.shifts.findIndex((s) => s.status === "open");
      if (idx === -1) {
        return NextResponse.json({ success: false, message: "لا توجد وردية مفتوحة لإغلاقها" }, { status: 400 });
      }
      const actualCash = Number(body.actualCash);
      if (!Number.isFinite(actualCash) || actualCash < 0) {
        return NextResponse.json(
          { success: false, message: "أدخل المبلغ النقدي الفعلي المعدود في الصندوق" },
          { status: 400 }
        );
      }
      const closingBase: CashShift = {
        ...finance.shifts[idx],
        status: "closed",
        closedAt: new Date().toISOString(),
        actualCash: roundMoney(actualCash),
        notes:
          typeof body.notes === "string" && body.notes.trim()
            ? body.notes.trim().slice(0, 300)
            : finance.shifts[idx].notes,
      };
      const finalized = computeShiftTotals(closingBase, invoices, finance.expenses, finance.purchases);
      const nextShifts = [...finance.shifts];
      nextShifts[idx] = finalized;
      const saved = await saveTenantFinance(scope.slug, { ...finance, shifts: nextShifts });
      if (!saved.ok) {
        return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
      }
      return NextResponse.json({ success: true, shift: finalized });
    }

    if (action === "add-expense") {
      const category = typeof body.category === "string" ? body.category.trim() : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      const amount = Number(body.amount);
      if (!category) {
        return NextResponse.json({ success: false, message: "تصنيف المصروف مطلوب" }, { status: 400 });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          { success: false, message: "مبلغ المصروف يجب أن يكون أكبر من صفر" },
          { status: 400 }
        );
      }
      const paymentMethod = VALID_EXPENSE_METHODS.includes(body.paymentMethod as ExpensePaymentMethod)
        ? (body.paymentMethod as ExpensePaymentMethod)
        : "cash";
      const openShift = finance.shifts.find((s) => s.status === "open") || null;

      const expense: ExpenseRecord = {
        id: makeId("exp"),
        category,
        description: description || category,
        amount: roundMoney(amount),
        paymentMethod,
        shiftId: openShift ? openShift.id : null,
        createdAt: new Date().toISOString(),
      };
      const saved = await saveTenantFinance(scope.slug, {
        ...finance,
        expenses: [expense, ...finance.expenses].slice(0, 500),
      });
      if (!saved.ok) {
        return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
      }
      return NextResponse.json({ success: true, expense }, { status: 201 });
    }

    if (action === "delete-expense") {
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (!id) return NextResponse.json({ success: false, message: "معرّف المصروف مطلوب" }, { status: 400 });
      const nextExpenses = finance.expenses.filter((e) => e.id !== id);
      const saved = await saveTenantFinance(scope.slug, { ...finance, expenses: nextExpenses });
      if (!saved.ok) {
        return NextResponse.json({ success: false, message: saved.error }, { status: 500 });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
  } catch {
    return NextResponse.json({ success: false, message: "طلب غير صالح" }, { status: 400 });
  }
}
