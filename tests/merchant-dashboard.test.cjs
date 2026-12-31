'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function loadTs(rel, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  cache.set(rel, mod.exports);
  const localRequire = (id) => {
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, cache);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function run() {
  const dash = loadTs('mkn-theme/src/lib/mken/merchant-dashboard.ts');
  const landing = loadTs('mkn-theme/src/lib/mken/admin-landing.ts');
  const now = new Date('2026-12-06T08:00:00.000Z');

  const today = dash.dashboardWindows('today', now);
  assert.equal(today.todayYmd, '2026-12-06');
  assert.equal(today.current.start, '2026-12-05T21:00:00.000Z');
  assert.equal(today.current.end, '2026-12-06T21:00:00.000Z');
  assert.equal(today.previous.startYmd, '2026-12-05');
  assert.equal(today.previous.endYmd, '2026-12-06');

  const week = dash.dashboardWindows('7d', now);
  assert.equal(week.current.startYmd, '2026-11-30');
  assert.equal(week.current.endYmd, '2026-12-07');
  assert.equal(week.previous.startYmd, '2026-11-23');
  assert.equal(week.previous.endYmd, '2026-11-30');
  assert.equal(week.chartDays[0], '2026-11-30');
  assert.equal(week.chartDays[6], '2026-12-06');

  const month = dash.dashboardWindows('month', now);
  assert.equal(month.current.startYmd, '2026-12-01');
  assert.equal(month.current.endYmd, '2026-12-07');
  assert.equal(month.previous.startYmd, '2026-11-01');
  assert.equal(month.previous.endYmd, '2026-11-07');

  const march = dash.dashboardWindows('month', new Date('2026-03-31T08:00:00.000Z'));
  assert.equal(march.current.startYmd, '2026-03-01');
  assert.equal(march.previous.startYmd, '2026-02-01');
  assert.equal(march.previous.endYmd, '2026-03-01');

  assert.equal(dash.parseDashboardPeriod('today'), 'today');
  assert.equal(dash.parseDashboardPeriod('7d'), '7d');
  assert.equal(dash.parseDashboardPeriod('year'), null);
  assert.equal(dash.percentChange(150, 100), 50);
  assert.equal(dash.percentChange(0, 0), 0);
  assert.equal(dash.percentChange(10, 0), null);
  assert.equal(dash.parseAggregateSum([{ sum: '12.5' }]), 12.5);
  assert.equal(dash.parseAggregateSum([{ total_amount: { sum: 4 } }]), 4);
  assert.equal(dash.parseAggregateSum([]), 0);

  const ranked = dash.rankInvoiceItems([
    {
      items: [
        { name: 'شاي', quantity: 2, total: 10 },
        { isZatcaMeta: true, title: 'بيانات', quantity: 9, total: 99 },
        { serviceTitle: 'قص', quantity: 1, price: 40 },
      ],
    },
    { items: JSON.stringify([{ title: 'شاي', quantity: 1, total: 5 }]) },
  ]);
  assert.equal(ranked[0].name, 'شاي');
  assert.equal(ranked[0].quantity, 3);
  assert.equal(ranked[0].total, 15);
  assert.equal(ranked.some((item) => item.name === 'بيانات'), false);

  const split = dash.paymentSplit({ cash: 70, card: 30 }, 120);
  assert.deepEqual(
    split.map((slice) => slice.method),
    ['cash', 'card', 'other']
  );
  assert.equal(split.find((slice) => slice.method === 'other').total, 20);

  assert.equal(dash.isLowStockQuantity(2, 5), true);
  assert.equal(dash.isLowStockQuantity(6, 5), false);
  const low = dash.pickLowStock([
    { id: 'a', name: 'سكر', quantity: 1, min_stock_alert: 3 },
    { id: 'b', name: 'دقيق', quantity: 9, min_stock_alert: 2 },
  ]);
  assert.equal(low.length, 1);
  assert.equal(low[0].name, 'سكر');

  const unpaid = dash.unpaidAlert(2, '2026-11-20T08:00:00.000Z', now);
  assert.ok(unpaid);
  assert.ok(unpaid.title.includes('غير مدفوعة منذ'));
  assert.equal(dash.unpaidAlert(1, '2026-12-05T08:00:00.000Z', now), null);

  const buckets = dash.bucketSalesByDay(
    [{ createdAt: '2026-12-05T22:00:00.000Z', total: 15 }],
    ['2026-12-05', '2026-12-06']
  );
  assert.equal(buckets[1].total, 15);
  assert.ok(dash.arabicWeekday('2026-12-06').includes('أحد'));

  const emptySignals = {
    servicesAdded: false,
    staffAdded: false,
    logoAdded: false,
    vatAdded: false,
    invoiceAdded: false,
    bookingAdded: false,
    googleConnected: false,
    bookingLinkShared: false,
    dismissed: false,
  };
  const fresh = dash.checklistFromSignals(emptySignals);
  assert.equal(fresh.visible, true);
  assert.equal(fresh.total, 8);
  assert.equal(fresh.progress, 0);
  assert.equal(fresh.steps.find((s) => s.id === 'logo').href, '/admin/interface/identity');

  const done = dash.checklistFromSignals({
    servicesAdded: true,
    staffAdded: true,
    logoAdded: true,
    vatAdded: true,
    invoiceAdded: true,
    bookingAdded: true,
    googleConnected: true,
    bookingLinkShared: true,
    dismissed: false,
  });
  assert.equal(done.visible, false);
  assert.equal(done.complete, true);

  const hidden = dash.checklistFromSignals({ ...emptySignals, dismissed: true });
  assert.equal(hidden.visible, false);
  assert.equal(dash.vatNumberCounts('311234567800003'), false);
  assert.equal(dash.vatNumberCounts('300000000000003'), true);
  assert.equal(dash.logoCountsAsIdentity(''), false);

  const ownerFacts = {
    period: 'today',
    view: 'owner',
    now,
    todayYmd: '2026-12-06',
    chartDays: ['2026-12-06'],
    sales: { current: 40, previous: 20, state: 'ok' },
    invoices: { current: 2, previous: 1, state: 'ok' },
    bookings: { count: 3, pending: 1, state: 'ok' },
    customers: { current: 1, previous: 0, state: 'ok' },
    agenda: [{
      id: 'b',
      time: '9:00',
      customerName: 'نورة',
      service: 'قص',
      staff: 'سارة',
      status: 'pending',
      statusLabel: 'قيد الانتظار',
      cancelRequested: false,
      href: '/admin/appointments',
    }, {
      id: 'a',
      time: '08:30',
      customerName: 'علي',
      service: 'حناء',
      staff: 'بدون موظف',
      status: 'confirmed',
      statusLabel: 'مؤكد',
      cancelRequested: false,
      href: '/admin/appointments',
    }],
    agendaState: 'ok',
    chartTotals: [{ ymd: '2026-12-06', total: 40 }],
    chartState: 'ok',
    itemRows: [],
    itemsState: 'ok',
    payments: { cash: 40 },
    paymentsState: 'ok',
    lowStock: [{ id: '1', name: 'حبر', quantity: 0, minStockAlert: 1 }],
    lowStockTotal: 1,
    lowStockState: 'ok',
    unpaidCount: 2,
    unpaidOldestAt: '2026-11-01T00:00:00.000Z',
    pendingBookings: 4,
    cancelRequests: 1,
    storeOrders: 2,
    whatsappFailures: 3,
    contactsError: 'انقطع الربط',
    subscription: {
      status: 'active',
      phase: 'grace',
      subscriptionEnd: '2026-12-01T00:00:00.000Z',
      daysLeft: 0,
      graceDaysLeft: 2,
      graceEndsAt: '2026-12-08T00:00:00.000Z',
    },
    checklist: {
      servicesAdded: true,
      staffAdded: false,
      logoAdded: false,
      vatAdded: false,
      invoiceAdded: false,
      bookingAdded: false,
      googleConnected: false,
      bookingLinkShared: false,
      dismissed: false,
    },
  };
  const owner = dash.composeDashboard(ownerFacts);
  assert.equal(owner.kpis.sales.current, 40);
  assert.equal(owner.kpis.sales.change, 100);
  assert.equal(owner.kpis.bookings.pending, 1);
  assert.equal(owner.agenda[0].time, '08:30');
  assert.ok(owner.alerts.some((alert) => alert.id === 'unpaid' && alert.title.includes('غير مدفوعة منذ')));
  assert.ok(owner.alerts.some((alert) => alert.id === 'subscription'));
  assert.ok(owner.alerts.some((alert) => alert.id === 'orders'));
  assert.ok(owner.alerts.some((alert) => alert.id === 'whatsapp'));
  assert.ok(owner.checklist && owner.checklist.visible);

  const sales = dash.composeDashboard({
    ...ownerFacts,
    view: 'sales',
    storeOrders: 9,
    whatsappFailures: 9,
    contactsError: 'سر',
    pendingBookings: 9,
    cancelRequests: 9,
  });
  assert.equal(sales.view, 'sales');
  assert.equal(sales.kpis.bookings, null);
  assert.equal(sales.kpis.customers, null);
  assert.equal(sales.agenda, null);
  assert.equal(sales.checklist, null);
  assert.equal(sales.kpis.sales.current, 40);
  assert.ok(sales.alerts.some((alert) => alert.id === 'stock'));
  assert.ok(sales.alerts.some((alert) => alert.id === 'unpaid'));
  assert.ok(!sales.alerts.some((alert) => alert.id === 'orders' || alert.id === 'whatsapp' || alert.id === 'contacts' || alert.id === 'subscription' || alert.id === 'pending-bookings'));

  assert.equal(landing.salesScopedPageAllowed('/admin/home'), true);
  assert.equal(landing.salesScopedPageAllowed('/admin/customers'), false);
  assert.equal(landing.salesScopedRequestAllowed('/api/merchant/dashboard', 'GET'), true);
  assert.equal(landing.salesScopedRequestAllowed('/api/merchant/dashboard', 'POST'), false);
  assert.equal(landing.adminReturnPath('client', true, ''), '/admin/home');
  assert.equal(landing.adminReturnPath('client', true, '', 'sales'), '/admin/sales');

  const layout = read('mkn-theme/src/components/AdminLayout.tsx');
  const navHelper = read('mkn-theme/src/lib/mken/admin-nav.ts');
  const todayLink = navHelper.indexOf('admin.nav.today');
  const salesLink = navHelper.indexOf('admin.nav.sales');
  assert.ok(todayLink > -1 && salesLink > todayLink);
  assert.ok(navHelper.includes('"/admin/home"'));
  assert.ok(layout.includes('buildClientAdminGroups'));
  const { resolveUiSource } = require('./_i18n-source.cjs');
  const home = resolveUiSource(read('mkn-theme/src/app/admin/home/page.tsx'));
  assert.ok(home.includes('فاتورة جديدة'));
  assert.ok(home.includes('أجندة اليوم'));
  assert.ok(!home.includes('المرحلة 2'));
  assert.ok(!home.includes('phase-2'));
  const route = read('mkn-theme/src/app/api/merchant/dashboard/route.ts');
  assert.ok(route.includes('resolveTenantScope'));
  assert.ok(route.includes('access === "sales"'));

  console.log('merchant dashboard tests passed');
}

run();
