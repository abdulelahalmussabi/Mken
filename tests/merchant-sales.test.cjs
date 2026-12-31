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

function oracleTlv(seller, vat, timestamp, total, tax) {
  function record(tag, value) {
    const bytes = Buffer.from(String(value), 'utf8');
    return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
  }
  return Buffer.concat([
    record(1, seller),
    record(2, vat),
    record(3, timestamp),
    record(4, String(total)),
    record(5, String(tax)),
  ]).toString('base64');
}

function run() {
  const saas = loadTs('mkn-theme/src/lib/mken/saas.ts');
  const sale = loadTs('mkn-theme/src/lib/mken/sale-math.ts');
  const csv = loadTs('mkn-theme/src/lib/mken/inventory-csv.ts');
  const slugs = loadTs('mkn-theme/src/lib/mken/trial-slug.ts');
  const trial = require('../mkn-theme/src/server/platform/_lib/trial-subscription.js');

  const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const grace = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const config = trial.buildTrialTenantConfig({
    businessName: 'متجر التجربة',
    phone: '966500000000',
    trialEndsAt: future,
  });

  const active = saas.saasFeaturesFromConfig(config, {
    slug: 'trial-shop',
    subscriptionStatus: 'trial',
    subscriptionEnd: future,
  });
  assert.equal(active.hasInvoices, true, 'active trial keeps invoices');
  assert.equal(active.hasWhatsApp, true);
  assert.equal(active.tier, 'growth');

  const fromConfigDate = saas.saasFeaturesFromConfig(
    trial.buildTrialTenantConfig({ businessName: 'أ', trialEndsAt: future }),
    { slug: 'trial-shop' }
  );
  assert.equal(fromConfigDate.hasInvoices, true, 'trialEndsAt inside config is enough');

  const expired = saas.saasFeaturesFromConfig(config, {
    slug: 'trial-shop',
    subscriptionStatus: 'trial',
    subscriptionEnd: past,
  });
  assert.equal(expired.hasInvoices, false, 'expired trial blocks new invoices');
  assert.equal(expired.hasWhatsApp, true, 'growth matrix stays');
  assert.equal(expired.hasCustomDomain, false, 'expiry does not grant a custom domain');
  assert.equal(expired.tier, 'growth');

  const graceTrial = saas.saasFeaturesFromConfig(config, {
    slug: 'trial-shop',
    subscriptionStatus: 'trial',
    subscriptionEnd: grace,
  });
  assert.equal(graceTrial.hasInvoices, true, 'grace period still allows trial invoices');

  const hardExpired = saas.saasFeaturesFromConfig(config, {
    slug: 'trial-shop',
    subscriptionStatus: 'expired',
    subscriptionEnd: future,
  });
  assert.equal(hardExpired.hasInvoices, false);

  const suspendedBasic = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'basic', status: 'suspended', customFeatures: { hasWhatsApp: true, hasCommerce: true } } },
    { slug: 'almahrusa', subscriptionStatus: 'suspended', subscriptionEnd: future }
  );
  assert.equal(suspendedBasic.hasInvoices, false, 'suspended basic is blocked');
  assert.equal(suspendedBasic.hasWhatsApp, false, 'suspension does not open WhatsApp');
  assert.equal(suspendedBasic.hasCommerce, false, 'suspension does not open commerce');

  const paidBasic = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'basic', status: 'active' } },
    { slug: 'almahrusa', subscriptionStatus: 'active' }
  );
  assert.equal(paidBasic.hasInvoices, false, 'new basic/saver tier is page-only (no invoices)');
  assert.equal(paidBasic.pageOnly, true);
  assert.equal(paidBasic.hasWhatsApp, false);
  assert.equal(paidBasic.hasCommerce, false);

  const grandfatheredBasic = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'basic', status: 'active', legacySaverGrandfathered: true } },
    { slug: 'almahrusa', subscriptionStatus: 'active' }
  );
  assert.equal(grandfatheredBasic.hasInvoices, true, 'grandfathered legacy saver keeps invoices');
  assert.equal(grandfatheredBasic.hasWhatsApp, false);
  assert.equal(grandfatheredBasic.hasCommerce, false);

  const paidGrowth = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'growth', status: 'active' } },
    { slug: 'shop', subscriptionStatus: 'active' }
  );
  assert.equal(paidGrowth.hasInvoices, true, 'growth includes invoices without a custom flag');

  const flaggedGrowth = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'growth', status: 'active', customFeatures: { hasInvoices: true } } },
    { slug: 'shop', subscriptionStatus: 'active', subscriptionEnd: future }
  );
  assert.equal(flaggedGrowth.hasInvoices, true);

  assert.equal(
    saas.saasFeaturesFromConfig({ subscription: { tier: 'unlimited' } }, { slug: 'pro' }).hasInvoices,
    true
  );
  assert.equal(
    saas.saasFeaturesFromConfig({ subscription: { tier: 'custom' } }, { slug: 'bespoke' }).hasInvoices,
    true,
    'custom includes invoices unless explicitly disabled'
  );
  assert.equal(
    saas.saasFeaturesFromConfig(
      { subscription: { tier: 'custom', customFeatures: { hasInvoices: false, hasWhatsApp: true } } },
      { slug: 'bespoke', subscriptionStatus: 'active', subscriptionEnd: future }
    ).hasInvoices,
    true,
    'an active custom tier is not opted out of invoices'
  );
  assert.equal(
    saas.saasFeaturesFromConfig(
      { subscription: { tier: 'custom', customFeatures: { hasInvoices: true } } },
      { slug: 'bespoke', subscriptionStatus: 'cancelled' }
    ).hasInvoices,
    false
  );
  assert.equal(saas.clientAdminHome(true), '/admin/home');
  assert.equal(saas.clientAdminHome(false), '/admin/billing');
  assert.equal(saas.INVOICE_RENEW_MESSAGE, 'انتهى اشتراكك، جدّده لإصدار الفواتير');

  const totals = sale.computeSaleTotals(
    [{ name: 'شاي', qty: 2, unitPrice: 10 }],
    0.15
  );
  assert.equal(totals.subtotal, 20);
  assert.equal(totals.taxAmount, 3);
  assert.equal(totals.totalAmount, 23);

  const customVat = sale.vatRateFromConfig({ zatcaConfig: { vatRate: 10 } });
  assert.equal(customVat, 0.1);
  assert.equal(sale.vatRateFromConfig({}), 0.15);
  const ten = sale.computeSaleTotals([{ name: 'بند', qty: 1, unitPrice: 100 }], customVat);
  assert.equal(ten.taxAmount, 10);
  assert.equal(ten.totalAmount, 110);

  const parsed = sale.parseSaleBody({
    items: [{ name: 'خدمة', qty: 1, unitPrice: 5 }],
    paymentMethod: 'cash',
  });
  assert.equal(parsed.walkIn, true);
  assert.equal(parsed.customerName, 'عميل نقدي');
  assert.equal(parsed.discountAmount, 0);
  assert.equal(typeof sale.parseSaleBody({ items: [], paymentMethod: 'cash' }), 'string');
  assert.equal(typeof sale.parseSaleBody({ items: [{ name: 'س', qty: 1, unitPrice: 1 }], paymentMethod: 'cheque' }), 'string');

  const percent = sale.parseSaleBody({
    items: [{ name: 'شاي', qty: 2, unitPrice: 10 }],
    paymentMethod: 'card',
    discount: { type: 'percent', value: 10 },
  });
  assert.equal(percent.discountPercent, 10);
  const percentTotals = sale.computeSaleTotals(percent.lines, 0.15, sale.discountAmountForSubtotal(20, 0, 10));
  assert.equal(percentTotals.discount, 2);
  assert.equal(percentTotals.taxAmount, 2.7);
  assert.equal(percentTotals.totalAmount, 20.7);

  const splitBody = sale.parseSaleBody({
    items: [{ name: 'شاي', qty: 1, unitPrice: 10 }],
    paymentMethod: 'split',
    split: { cash: 5, card: 6.5, transfer: 0 },
  });
  const splitTotals = sale.computeSaleTotals(splitBody.lines, 0.15, 0);
  assert.equal(splitTotals.totalAmount, 11.5);
  assert.equal(sale.splitMatchesTotal(splitBody.split, splitTotals.totalAmount), true);
  assert.equal(sale.splitMatchesTotal(splitBody.split, 10), false);
  assert.equal(typeof sale.parseSaleBody({
    items: [{ name: 'س', qty: 1, unitPrice: 1 }],
    paymentMethod: 'split',
  }), 'string');

  const now = new Date('2026-12-06T12:00:00+03:00');
  assert.equal(sale.createdInPeriod('2026-12-06T08:00:00+03:00', 'today', now), true);
  assert.equal(sale.createdInPeriod('2026-12-05T22:00:00+03:00', 'today', now), false);
  assert.equal(sale.createdInPeriod('2026-12-05T10:00:00+03:00', 'week', now), true);
  assert.equal(sale.createdInPeriod('2026-12-04T10:00:00+03:00', 'week', now), false);
  assert.equal(sale.createdInPeriod('2026-12-01T10:00:00+03:00', 'month', now), true);
  assert.equal(sale.createdInPeriod('2026-11-30T10:00:00+03:00', 'month', now), false);

  const draft = sale.parsePosDraft(JSON.stringify({
    cart: [{ key: 'a', name: 'شاي', qty: 2, unitPrice: 10 }],
    walkIn: true,
    paymentMethod: 'cash',
    discountMode: 'amount',
    discountValue: '1',
  }));
  assert.equal(draft.cart.length, 1);
  assert.equal(draft.cart[0].qty, 2);
  assert.equal(sale.posDraftKey('Shop'), 'mken-pos-draft:shop');
  assert.equal(sale.parsePosDraft('not-json'), null);

  const landing = loadTs('mkn-theme/src/lib/mken/admin-landing.ts');
  assert.equal(landing.adminReturnPath('client', true, ''), '/admin/home');
  assert.equal(landing.adminReturnPath('client', true, 'from=/admin'), '/admin/home');
  assert.equal(landing.adminReturnPath('client', true, '', 'sales'), '/admin/sales');
  assert.equal(landing.adminReturnPath('client', false, 'from=/admin/sales'), '/admin/billing');
  assert.equal(landing.adminReturnPath('client', true, 'from=/admin/settings'), '/admin/settings');
  assert.equal(landing.staffHomePath(['sales']), '/admin/sales');
  assert.equal(landing.staffHomePath(['storefront']), '/staff');
  assert.equal(landing.salesScopedRequestAllowed('/api/invoices', 'POST'), true);
  assert.equal(landing.salesScopedRequestAllowed('/api/settings', 'GET'), false);
  assert.equal(landing.salesScopedPageAllowed('/admin/sales'), true);
  assert.equal(landing.salesScopedPageAllowed('/admin/theme'), false);

  const qr = sale.zatcaPhase1Tlv({
    sellerName: 'متجر',
    vatNumber: '300000000000003',
    timestamp: '2026-01-01T00:00:00.000Z',
    totalAmount: 23,
    taxAmount: 3,
  });
  assert.equal(qr, oracleTlv('متجر', '300000000000003', '2026-01-01T00:00:00.000Z', 23, 3));
  assert.ok(!sale.whatsAppInvoiceUrl({
    id: 'shop-INV-000001',
    invoiceNumber: '000001',
    sellerName: 'متجر',
    vatNumber: '300',
    vatRate: 0.15,
    customerName: 'عميل نقدي',
    customerPhone: '',
    items: [],
    subtotal: 20,
    discount: 0,
    taxAmount: 3,
    totalAmount: 23,
  }).includes('/invoice/'), 'no public invoice link is invented');

  const sheet = csv.parseInventoryCsv('name,sku,barcode,cost,price,qty,low_stock\nشاي,TEA,100,2,5,3,1\n,BAD,1,-1,5,1,0\n');
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[0].errors.length, 0);
  assert.equal(sheet.rows[0].sku, 'TEA');
  assert.ok(sheet.rows[1].errors.length > 0);
  assert.ok(csv.parseInventoryCsv('sku,price\nA,1').error);

  const arabic = slugs.baseSlugFromBusinessName('متجر النور', 'ABCD1234-eeee');
  assert.equal(arabic, 'store-abcd1234');
  const latin = slugs.baseSlugFromBusinessName('Al Noor Shop', 'user');
  assert.equal(latin, 'al-noor-shop');
  assert.equal(slugs.nextSlugCandidate('al-noor-shop', new Set(['al-noor-shop'])), 'al-noor-shop-2');
  assert.ok(slugs.isBlockedTenantSlug('admin'));
  assert.ok(!slugs.isBlockedTenantSlug('al-noor-shop'));

  const sql = read('db/migrations/2026-12-06-pos-invoice-stock.sql');
  assert.ok(sql.includes('deduct_inventory_stock'));
  assert.ok(sql.includes('SECURITY DEFINER'));
  assert.ok(sql.includes('search_path = public, pg_temp'));
  assert.ok(sql.includes('FOR UPDATE'));
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.deduct_inventory_stock(text, text, integer, text) FROM PUBLIC, anon, authenticated'));
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION public.deduct_inventory_stock(text, text, integer, text) TO service_role'));
  assert.ok(sql.includes('mken_inventory_transactions'));
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.deduct_inventory_stock[\s\S]*TO anon/.test(sql));

  const invoicesRoute = read('mkn-theme/src/app/api/invoices/route.ts');
  assert.ok(invoicesRoute.includes('export async function POST'));
  assert.ok(invoicesRoute.includes('createPosSale'));
  assert.ok(read('mkn-theme/src/app/admin/sales/page.tsx').includes('إصدار الفاتورة'));
  const loginPage = read('mkn-theme/src/app/admin/login/page.tsx');
  assert.ok(loginPage.includes('adminReturnPath'));
  assert.ok(read('mkn-theme/src/app/admin/page.tsx').includes('clientAdminHome(saas)'));
  assert.ok(read('mkn-theme/src/components/AdminLayout.tsx').includes('clientAdminHome(saas)'));
  assert.ok(read('mkn-theme/src/app/api/invoices/route.ts').includes('read: true'));
  assert.ok(read('mkn-theme/src/app/admin/sales/page.tsx').includes('INVOICE_RENEW_MESSAGE'));
  assert.ok(!read('mkn-theme/src/app/admin/sales/page.tsx').includes('router.replace'));
  const adminLayoutSrc = read('mkn-theme/src/components/AdminLayout.tsx');
  const adminNavSrc = read('mkn-theme/src/lib/mken/admin-nav.ts');
  const adminArDict = read('mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts');
  assert.ok(
    adminLayoutSrc.includes('buildClientAdminGroups') &&
      adminNavSrc.includes('admin.nav.sales') &&
      adminArDict.includes('"admin.nav.sales": "البيع"')
  );
  assert.ok(read('mkn-theme/src/components/AdminLayout.tsx').includes('فاتورة جديدة'));
  assert.ok(read('mkn-theme/public/manifest.webmanifest').includes('/admin/sales'));
  assert.ok(read('mkn-theme/src/app/admin/sales/page.tsx').includes('posDraftKey'));
  assert.ok(!read('mkn-theme/src/app/admin/sales/page.tsx').includes('المرحلة'));
  assert.ok(!read('mkn-theme/src/app/admin/invoices/page.tsx').includes('هيئة الزكاة'));
  const { resolveUiSource } = require('./_i18n-source.cjs');
  assert.ok(resolveUiSource(read('mkn-theme/src/app/dashboard/page.tsx')).includes('أنشئ متجرك وابدأ التجربة المجانية 14 يوم'));
  assert.ok(resolveUiSource(read('mkn-theme/src/app/admin/inventory/page.tsx')).includes('رمز الصنف (SKU)'));
  assert.ok(read('mkn-theme/src/proxy.ts').includes('"/admin/sales"'));

  console.log('merchant-sales: ok');
}

run();
