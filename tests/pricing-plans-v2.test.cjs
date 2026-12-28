'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function resolveTypescript() {
  const candidates = [
    path.join(ROOT, 'mkn-theme/node_modules/typescript'),
    path.join(ROOT, '../../mkn-theme/node_modules/typescript'),
    'typescript',
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error('Could not resolve typescript compiler for tests');
}

const ts = resolveTypescript();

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

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function run() {
  const plans = loadTs('mkn-theme/src/lib/mken/plans.ts');
  const saas = loadTs('mkn-theme/src/lib/mken/saas.ts');
  const publicPrices = loadTs('mkn-theme/src/lib/mken/public-prices.ts');

  // 1. All 4 plans: monthly & annual prices + savings math
  assert.deepStrictEqual(plans.PLAN_ORDER, ['saver', 'pro', 'ultra', 'ultimate']);
  assert.strictEqual(plans.PLANS_CATALOG.length, 4);
  assert.strictEqual(plans.DEFAULT_BILLING_CYCLE, 'annual');
  assert.strictEqual(plans.PLAN_CURRENCY, 'SAR');
  assert.ok(plans.VAT_NOTE_AR.includes('ضريبة القيمة المضافة'), 'VAT note must be clear in Arabic');

  const expectedPrices = [
    { id: 'saver', annualOnly: true, vatIncluded: true, monthly: null, annual: 898, savingsSar: 0, savingsPct: 0 },
    { id: 'pro', annualOnly: false, vatIncluded: false, monthly: 169, annual: 1599, savingsSar: 429, savingsPct: 21 },
    { id: 'ultra', annualOnly: false, vatIncluded: false, monthly: 219, annual: 1999, savingsSar: 629, savingsPct: 24 },
    { id: 'ultimate', annualOnly: false, vatIncluded: false, monthly: 259, annual: 2399, savingsSar: 709, savingsPct: 23 },
  ];

  for (const exp of expectedPrices) {
    const def = plans.PLANS_BY_ID[exp.id];
    assert.ok(def, `plan ${exp.id} must exist`);
    assert.strictEqual(def.annualOnly, exp.annualOnly, `${exp.id} annualOnly`);
    assert.strictEqual(def.vatIncluded, exp.vatIncluded, `${exp.id} vatIncluded`);
    assert.strictEqual(def.monthlyPriceSar, exp.monthly, `${exp.id} monthly price`);
    assert.strictEqual(def.annualPriceSar, exp.annual, `${exp.id} annual price`);
    assert.strictEqual(plans.getPlanPriceSar(exp.id, 'annual'), exp.annual);
    if (exp.annualOnly) {
      assert.strictEqual(plans.getPlanPriceSar(exp.id, 'monthly'), exp.annual, `${exp.id} annualOnly forces annual price`);
      assert.strictEqual(def.effectiveMonthlyOnAnnualSar, null, `${exp.id} must not compute monthly equivalent`);
    } else {
      assert.strictEqual(plans.getPlanPriceSar(exp.id, 'monthly'), exp.monthly);
      assert.strictEqual(
        def.monthlyPriceSar * 12 - def.annualPriceSar,
        def.annualSavingsSar,
        `${exp.id} savings identity`
      );
    }
    assert.strictEqual(def.annualSavingsSar, exp.savingsSar, `${exp.id} exact annual savings SAR`);
    assert.strictEqual(plans.getAnnualSavingsSar(exp.id), exp.savingsSar);
    assert.strictEqual(def.annualSavingsPercent, exp.savingsPct, `${exp.id} annual savings %`);
    assert.strictEqual(plans.getAnnualSavingsPercent(exp.id), exp.savingsPct);
  }

  // public-prices re-exports unified saver billing interval (annual-only 898 SAR) without old 89/99/249/449/598/799
  assert.deepStrictEqual(
    publicPrices.SAAS_BILLING_PLANS.map((p) => ({ months: p.months, priceSar: p.priceSar })),
    [
      { months: 12, priceSar: 898 },
    ]
  );

  // System-calculated VAT-inclusive breakdown (derived from plan price, not hardcoded)
  const vat898 = plans.computeVatInclusiveBreakdown(plans.PLANS_BY_ID.saver.annualPriceSar);
  assert.strictEqual(vat898.totalSar, 898);
  assert.strictEqual(vat898.netSar, 780.87);
  assert.strictEqual(vat898.vatSar, 117.13);
  assert.strictEqual(Math.round((vat898.netSar + vat898.vatSar) * 100) / 100, 898);

  const vat598 = plans.computeVatInclusiveBreakdown(plans.SAVER_GRANDFATHERED_ANNUAL_PRICE_SAR);
  assert.strictEqual(vat598.totalSar, 598);
  assert.strictEqual(vat598.netSar, 520);
  assert.strictEqual(vat598.vatSar, 78);

  // 2. Legacy slug mapping & trial behavior
  assert.strictEqual(plans.resolvePlanSlug('lite'), 'saver');
  assert.strictEqual(plans.resolvePlanSlug('Lite'), 'saver');
  assert.strictEqual(plans.resolvePlanSlug('basic'), 'saver');
  assert.strictEqual(plans.resolvePlanSlug('starter'), 'saver');
  assert.strictEqual(plans.resolvePlanSlug('growth'), 'pro');
  assert.strictEqual(plans.resolvePlanSlug('business'), 'ultra');
  assert.strictEqual(plans.resolvePlanSlug('Business'), 'ultra');
  assert.strictEqual(plans.resolvePlanSlug('custom'), 'ultimate');
  assert.strictEqual(plans.resolvePlanSlug('unlimited'), 'ultimate');
  assert.strictEqual(plans.resolvePlanSlug('enterprise'), 'ultimate');
  assert.strictEqual(plans.resolvePlanSlug('unknown_slug'), 'saver');
  assert.strictEqual(plans.resolvePlanSlug(''), 'saver');
  assert.strictEqual(plans.resolvePlanSlug(null), 'saver');

  // Trial / free preserve existing trial behavior
  const trialResolved = plans.resolvePlan('trial');
  assert.strictEqual(trialResolved.isTrial, true);
  assert.strictEqual(trialResolved.planId, 'pro');
  const freeResolved = plans.resolvePlan('free');
  assert.strictEqual(freeResolved.isTrial, true);
  assert.strictEqual(freeResolved.planId, 'pro');

  const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const activeTrialSlug = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'trial', status: 'trial', trialEndsAt: future } },
    { slug: 'new-merchant' }
  );
  assert.strictEqual(activeTrialSlug.isTrial, true);
  assert.strictEqual(activeTrialSlug.planId, 'pro');
  assert.strictEqual(activeTrialSlug.hasInvoices, true);
  assert.strictEqual(activeTrialSlug.hasWhatsapp, true);

  const expiredFreeSlug = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'free', status: 'trial', trialEndsAt: past } },
    { slug: 'old-free-merchant' }
  );
  assert.strictEqual(expiredFreeSlug.isTrial, true);
  assert.strictEqual(expiredFreeSlug.hasInvoices, false);

  // Legacy tenant rows: non-grandfathered lite maps to page-only Saver; grandfathered lite keeps legacy services
  const legacyLite = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'lite', status: 'active' } },
    { slug: 'legacy-lite' }
  );
  assert.strictEqual(legacyLite.planId, 'saver');
  assert.strictEqual(legacyLite.pageOnly, true);
  assert.strictEqual(legacyLite.hasInvoices, false);
  assert.strictEqual(legacyLite.hasBooking, false);
  assert.strictEqual(legacyLite.hasSalesPos, false);

  const grandfatheredLite = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'lite', status: 'active', legacySaverGrandfathered: true } },
    { slug: 'legacy-lite-grandfathered' }
  );
  assert.strictEqual(grandfatheredLite.planId, 'saver');
  assert.strictEqual(grandfatheredLite.pageOnly, false);
  assert.strictEqual(grandfatheredLite.hasInvoices, true);
  assert.strictEqual(grandfatheredLite.hasBooking, true);
  assert.strictEqual(grandfatheredLite.hasSalesPos, false);

  const legacyBusiness = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'business', status: 'active' } },
    { slug: 'legacy-biz' }
  );
  assert.strictEqual(legacyBusiness.planId, 'ultra');
  assert.strictEqual(legacyBusiness.hasSalesPos, true);
  assert.strictEqual(legacyBusiness.hasInventory, true);
  assert.strictEqual(legacyBusiness.maxBranches, 3);

  const legacyCustom = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'custom', status: 'active' } },
    { slug: 'legacy-custom' }
  );
  assert.strictEqual(legacyCustom.planId, 'ultimate');
  assert.strictEqual(legacyCustom.hasAiAssistant, true);
  assert.strictEqual(legacyCustom.maxBranches, null);
  assert.strictEqual(legacyCustom.hasInvoices, true);

  // 3. Centralized capability flags across all 4 plans
  const saverCaps = plans.getPlanCapabilities('saver');
  assert.strictEqual(saverCaps.pageOnly, true);
  assert.strictEqual(saverCaps.hasPublicPage, true);
  assert.strictEqual(saverCaps.hasBasicPageEditor, true);
  assert.strictEqual(saverCaps.hasBooking, false);
  assert.strictEqual(saverCaps.hasQueue, false);
  assert.strictEqual(saverCaps.hasOrders, false);
  assert.strictEqual(saverCaps.hasPayments, false);
  assert.strictEqual(saverCaps.hasCrm, false);
  assert.strictEqual(saverCaps.hasSurveys, false);
  assert.strictEqual(saverCaps.hasOffers, false);
  assert.strictEqual(saverCaps.hasStaffPortal, false);
  assert.strictEqual(saverCaps.hasKds, false);
  assert.strictEqual(saverCaps.hasReports, false);
  assert.strictEqual(saverCaps.hasGoogleMapsTools, false);
  assert.strictEqual(saverCaps.hasSalesPos, false);
  assert.strictEqual(saverCaps.hasInventory, false);
  assert.strictEqual(saverCaps.hasWhatsapp, false);
  assert.strictEqual(saverCaps.hasWhatsApp, false);
  assert.strictEqual(saverCaps.hasCommerce, false);
  assert.strictEqual(saverCaps.hasAiAssistant, false);
  assert.strictEqual(saverCaps.hasIntegrations, false);
  assert.strictEqual(saverCaps.maxBranches, 1);
  assert.strictEqual(saverCaps.freeCustomDomainOnAnnual, false);
  assert.strictEqual(saverCaps.hasInvoices, false);

  const proCaps = plans.getPlanCapabilities('pro');
  assert.strictEqual(proCaps.hasSalesPos, false);
  assert.strictEqual(proCaps.hasInventory, false);
  assert.strictEqual(proCaps.hasWhatsapp, true);
  assert.strictEqual(proCaps.hasWhatsApp, true);
  assert.strictEqual(proCaps.hasCommerce, true);
  assert.strictEqual(proCaps.hasAiAssistant, false);
  assert.strictEqual(proCaps.hasIntegrations, true);
  assert.strictEqual(proCaps.maxBranches, 1);
  assert.strictEqual(proCaps.freeCustomDomainOnAnnual, false);
  assert.strictEqual(proCaps.hasInvoices, true);

  const ultraCaps = plans.getPlanCapabilities('ultra');
  assert.strictEqual(ultraCaps.hasSalesPos, true);
  assert.strictEqual(ultraCaps.hasInventory, true);
  assert.strictEqual(ultraCaps.hasWhatsapp, true);
  assert.strictEqual(ultraCaps.hasAiAssistant, false);
  assert.strictEqual(ultraCaps.hasIntegrations, true);
  assert.strictEqual(ultraCaps.maxBranches, 3);
  assert.strictEqual(ultraCaps.freeCustomDomainOnAnnual, false);
  assert.strictEqual(ultraCaps.hasInvoices, true);

  const ultimateCaps = plans.getPlanCapabilities('ultimate');
  assert.strictEqual(ultimateCaps.hasSalesPos, true);
  assert.strictEqual(ultimateCaps.hasInventory, true);
  assert.strictEqual(ultimateCaps.hasWhatsapp, true);
  assert.strictEqual(ultimateCaps.hasAiAssistant, true);
  assert.strictEqual(ultimateCaps.hasIntegrations, true);
  assert.strictEqual(ultimateCaps.maxBranches, null);
  assert.strictEqual(ultimateCaps.freeCustomDomainOnAnnual, true);
  assert.strictEqual(ultimateCaps.hasInvoices, true);

  // Ultimate annual grants free custom domain automatically; monthly does not
  const ultimateAnnual = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'ultimate', billingCycle: 'annual', status: 'active' } },
    { slug: 'vip-annual' }
  );
  assert.strictEqual(ultimateAnnual.hasCustomDomain, true);

  const ultimateMonthly = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'ultimate', billingCycle: 'monthly', status: 'active' } },
    { slug: 'vip-monthly' }
  );
  assert.strictEqual(ultimateMonthly.hasCustomDomain, false);

  // 4. Custom domain add-on pricing & checkout quotes
  assert.strictEqual(plans.CUSTOM_DOMAIN_ADDON.annualPriceSar, 550);
  assert.strictEqual(plans.CUSTOM_DOMAIN_ADDON.billingCycle, 'annual');

  assert.strictEqual(plans.getCustomDomainPriceSar('saver', 'monthly'), 550);
  assert.strictEqual(plans.getCustomDomainPriceSar('saver', 'annual'), 550);
  assert.strictEqual(plans.getCustomDomainPriceSar('pro', 'annual'), 550);
  assert.strictEqual(plans.getCustomDomainPriceSar('ultra', 'annual'), 550);
  assert.strictEqual(plans.getCustomDomainPriceSar('ultimate', 'monthly'), 550);
  assert.strictEqual(plans.getCustomDomainPriceSar('ultimate', 'annual'), 0);
  assert.strictEqual(plans.getCustomDomainPriceSar('custom', 'annual'), 0, 'legacy custom -> ultimate annual free domain');

  const saverAnnualWithDomain = plans.getCheckoutQuote('saver', 'annual', true);
  assert.strictEqual(saverAnnualWithDomain.planPriceSar, 898);
  assert.strictEqual(saverAnnualWithDomain.standardPlanPriceSar, 898);
  assert.strictEqual(saverAnnualWithDomain.grandfatheredPriceApplied, false);
  assert.strictEqual(saverAnnualWithDomain.vatIncluded, true);
  assert.strictEqual(saverAnnualWithDomain.annualOnly, true);
  assert.strictEqual(saverAnnualWithDomain.customDomainPriceSar, 550);
  assert.strictEqual(saverAnnualWithDomain.totalSar, 1448);
  assert.strictEqual(saverAnnualWithDomain.freeCustomDomainApplied, false);

  const saverGrandfatheredWithDomain = plans.getCheckoutQuote('saver', 'annual', true, {
    grandfatheredPriceSar: 598,
  });
  assert.strictEqual(saverGrandfatheredWithDomain.planPriceSar, 598);
  assert.strictEqual(saverGrandfatheredWithDomain.standardPlanPriceSar, 898);
  assert.strictEqual(saverGrandfatheredWithDomain.grandfatheredPriceApplied, true);
  assert.strictEqual(saverGrandfatheredWithDomain.totalSar, 1148);

  const ultimateAnnualQuote = plans.getCheckoutQuote('ultimate', 'annual', false);
  assert.strictEqual(ultimateAnnualQuote.planPriceSar, 2399);
  assert.strictEqual(ultimateAnnualQuote.customDomainPriceSar, 0);
  assert.strictEqual(ultimateAnnualQuote.totalSar, 2399);
  assert.strictEqual(ultimateAnnualQuote.includeCustomDomain, true);
  assert.strictEqual(ultimateAnnualQuote.freeCustomDomainApplied, true);

  const ultimateMonthlyWithDomain = plans.getCheckoutQuote('ultimate', 'monthly', true);
  assert.strictEqual(ultimateMonthlyWithDomain.totalSar, 259 + 550);
  assert.strictEqual(ultimateMonthlyWithDomain.freeCustomDomainApplied, false);

  // Payment amount verification: Saver is annual-only 898 SAR VAT included for new subscribers;
  // existing 598 subscribers keep 598 at first renewal when grandfatheredPriceSar is supplied; monthly must be rejected.
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 898, planSlug: 'saver', billingCycle: 'annual' }).ok,
    true
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 898 + 550, planSlug: 'saver', billingCycle: 'annual', includeCustomDomain: true }).ok,
    true
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 598, planSlug: 'saver', billingCycle: 'annual' }).ok,
    false,
    'New Saver subscribers must not be accepted at old 598 SAR price without grandfathering'
  );
  const gfVerify = plans.verifySaasPaymentAmount({
    amountSar: 598,
    planSlug: 'saver',
    billingCycle: 'annual',
    grandfatheredPriceSar: 598,
  });
  assert.strictEqual(gfVerify.ok, true, 'Grandfathered 598 Saver renewal must be accepted');
  assert.strictEqual(gfVerify.grandfatheredPriceApplied, true);
  assert.strictEqual(
    plans.verifySaasPaymentAmount({
      amountSar: 598 + 550,
      planSlug: 'saver',
      billingCycle: 'annual',
      includeCustomDomain: true,
      grandfatheredPriceSar: 598,
    }).ok,
    true,
    'Grandfathered 598 Saver + 550 custom domain renewal must be accepted'
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({
      amountSar: 598,
      planSlug: 'saver',
      billingCycle: 'monthly',
      grandfatheredPriceSar: 598,
    }).ok,
    false,
    'Grandfathered Saver monthly billing must still be rejected'
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 89, planSlug: 'saver', billingCycle: 'monthly' }).ok,
    false,
    'Saver monthly billing must be rejected'
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 799, planSlug: 'saver', billingCycle: 'annual' }).ok,
    false,
    'Old 799 SAR Saver price must be rejected'
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 1999, planSlug: 'business', billingCycle: 'annual' }).ok,
    true
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 99, planSlug: 'saver', billingCycle: 'monthly' }).ok,
    false,
    'legacy 99 SAR price must be rejected'
  );
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 249, planSlug: 'saver', months: 3 }).ok,
    false,
    'legacy 249 SAR price must be rejected'
  );

  // 5. UI & copy cleanup checks
  const planPricesSrc = readText('mkn-theme/src/components/marketing/PlanPrices.tsx');
  assert.ok(planPricesSrc.includes('@/lib/mken/plans'), 'PlanPrices must read from single plan config');
  assert.ok(!planPricesSrc.includes('LICENSE_PLAN_PRICES'), 'PlanPrices must not render conflicting license prices');
  assert.ok(!planPricesSrc.includes('399'), 'PlanPrices must not contain old 399 price');
  assert.ok(!planPricesSrc.includes('1800'), 'PlanPrices must not contain old 1800 price');

  const homeSrc = readText('mkn-theme/src/app/page.tsx');
  assert.ok(!homeSrc.includes('+350%'), 'Home page must not contain unverified +350% stat');
  assert.ok(!homeSrc.includes('4.9 / 5'), 'Home page must not contain unverified 4.9 / 5 stat');

  const invoicePrintHtml = readText('mkn-theme/public/invoice-print.html');
  assert.ok(
    invoicePrintHtml.includes('رمز QR للفاتورة الضريبية المبسطة (المرحلة الأولى)'),
    'invoice-print.html must use accurate ZATCA Phase 1 QR wording'
  );
  assert.ok(!invoicePrintHtml.includes('المعتمد من هيئة الزكاة'));

  const orderStatusHtml = readText('mkn-theme/public/order-status.html');
  assert.ok(
    orderStatusHtml.includes('رمز QR للفاتورة الضريبية المبسطة (المرحلة الأولى)'),
    'order-status.html must use accurate ZATCA Phase 1 QR wording'
  );
  assert.ok(!orderStatusHtml.includes('المعتمد لهيئة الزكاة'));

  console.log('✅ pricing-plans-v2.test.cjs passed (all 4 plans, savings, legacy slugs, capabilities, domain add-on, copy cleanup)');
}

run();
