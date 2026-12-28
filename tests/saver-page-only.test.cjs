'use strict';

/**
 * Tests for the Saver (التوفيرية) page-only plan redefinition:
 * 1. Plan definition: annual-only 898 SAR VAT included, no monthly price/equivalent, page-only flags.
 * 2. Fail-closed missing subscription: tenant with no subscription & no grandfather flag gets zero services.
 * 3. Grandfathering: legacySaverGrandfathered and legacyPreSubscriptionGrandfathered preserve prior behavior.
 * 4. Registration/trial: ?plan=saver creates strictly page-only Saver config (never growth).
 * 5. Server-side entitlement gating: Saver denied (403) on service endpoints (admin & public booking/calendar/availability/queue/payments) while Pro is allowed.
 * 6. Pricing page copy in Arabic & English: exact VAT-included price, "صفحة تعريفية فقط" / "Profile page only" badge, exclusions, refund policy.
 * 7. Upgrade path Saver -> Pro preserves all merchant page content while unlocking Pro services.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function loadTs(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    if (spec.startsWith('@/')) {
      const targetRel = path.join('mkn-theme/src', spec.slice(2));
      if (fs.existsSync(path.join(ROOT, targetRel + '.ts'))) {
        return loadTs(targetRel + '.ts', mocks);
      }
      if (fs.existsSync(path.join(ROOT, targetRel + '.tsx'))) {
        return loadTs(targetRel + '.tsx', mocks);
      }
      if (fs.existsSync(path.join(ROOT, targetRel, 'index.ts'))) {
        return loadTs(path.join(targetRel, 'index.ts'), mocks);
      }
    }
    if (spec.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), spec);
      if (fs.existsSync(base + '.ts')) return loadTs(path.relative(ROOT, base + '.ts'), mocks);
      if (fs.existsSync(base + '.tsx')) return loadTs(path.relative(ROOT, base + '.tsx'), mocks);
      if (fs.existsSync(base + '.js')) return require(base + '.js');
    }
    return require(spec);
  };

  vm.runInNewContext(transpiled, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    __filename: fullPath,
    __dirname: path.dirname(fullPath),
    process,
    console,
    Buffer,
    URL,
    Date,
    Math,
    Set,
    Map,
    Promise,
  });
  return mod.exports;
}

(async () => {
  const plans = loadTs('mkn-theme/src/lib/mken/plans.ts');
  const saas = loadTs('mkn-theme/src/lib/mken/saas.ts');
  const trialMod = require(path.join(ROOT, 'mkn-theme/src/server/platform/_lib/trial-subscription.js'));
  const publicAr = loadTs('mkn-theme/src/lib/i18n/dictionaries/ar/public.ts').publicAr;
  const publicEn = loadTs('mkn-theme/src/lib/i18n/dictionaries/en/public.ts').publicEn;

  // 1. Saver plan definition: 898 SAR/yr VAT included, annual-only, page-only
  const saver = plans.PLANS_BY_ID.saver;
  assert.strictEqual(saver.id, 'saver');
  assert.strictEqual(saver.nameAr, 'صفحة ويب');
  assert.strictEqual(saver.englishLabel, 'Web Page');
  assert.strictEqual(saver.annualPriceSar, 898);
  assert.strictEqual(saver.monthlyPriceSar, null);
  assert.strictEqual(saver.effectiveMonthlyOnAnnualSar, null);
  assert.strictEqual(saver.annualOnly, true);
  assert.strictEqual(saver.vatIncluded, true);
  assert.strictEqual(saver.badgeAr, 'صفحة تعريفية دون أي خدمات إضافية');
  assert.strictEqual(plans.SAVER_ANNUAL_PRICE_SAR, 898);
  assert.strictEqual(plans.SAVER_GRANDFATHERED_ANNUAL_PRICE_SAR, 598);
  assert.strictEqual(plans.SAVER_PRICE_DISPLAY_AR, '898 ر.س / سنوياً شامل الضريبة');
  assert.strictEqual(plans.SAVER_PRICE_DISPLAY_EN, 'SAR 898 / year, VAT included');
  assert.strictEqual(plans.getEffectiveBillingCycle('saver', 'monthly'), 'annual');
  assert.strictEqual(plans.getCheckoutQuote('saver', 'monthly', false).totalSar, 898);
  assert.strictEqual(plans.getCheckoutQuote('saver', 'monthly', false).months, 12);
  assert.strictEqual(plans.verifySaasPaymentAmount({ amountSar: 898, planSlug: 'saver', billingCycle: 'monthly' }).ok, false);
  assert.strictEqual(plans.verifySaasPaymentAmount({ amountSar: 898, planSlug: 'saver', billingCycle: 'annual' }).ok, true);
  assert.strictEqual(plans.verifySaasPaymentAmount({ amountSar: 598, planSlug: 'saver', billingCycle: 'annual' }).ok, false);
  assert.strictEqual(
    plans.verifySaasPaymentAmount({ amountSar: 598, planSlug: 'saver', billingCycle: 'annual', grandfatheredPriceSar: 598 }).ok,
    true
  );

  // Geo-grid & ad generation limits for Saver must be 0 / empty
  assert.strictEqual(saas.geoGridMonthlyCredits('saver'), 0);
  assert.deepStrictEqual(Array.from(saas.geoGridAllowedSizes('saver')), []);
  assert.strictEqual(saas.adGenerateDailyLimit('saver'), 0);

  // 2. Fail-closed missing subscription (no subscription + no grandfather flag = zero services)
  const missingSub = saas.saasFeaturesFromConfig({}, { slug: 'unsubscribed-shop' });
  assert.strictEqual(missingSub.pageOnly, true);
  assert.strictEqual(missingSub.hasPublicPage, true);
  assert.strictEqual(missingSub.hasBasicPageEditor, true);
  assert.strictEqual(missingSub.hasBooking, false);
  assert.strictEqual(missingSub.hasQueue, false);
  assert.strictEqual(missingSub.hasInvoices, false);
  assert.strictEqual(missingSub.hasOrders, false);
  assert.strictEqual(missingSub.hasCommerce, false);
  assert.strictEqual(missingSub.hasPayments, false);
  assert.strictEqual(missingSub.hasWhatsapp, false);
  assert.strictEqual(missingSub.hasWhatsApp, false);
  assert.strictEqual(missingSub.hasSalesPos, false);
  assert.strictEqual(missingSub.hasInventory, false);
  assert.strictEqual(missingSub.hasAiAssistant, false);
  assert.strictEqual(missingSub.hasCrm, false);
  assert.strictEqual(missingSub.hasStaffPortal, false);
  assert.strictEqual(missingSub.hasKds, false);
  assert.strictEqual(missingSub.hasReports, false);
  assert.strictEqual(missingSub.hasGoogleMapsTools, false);
  assert.strictEqual(missingSub.hasIntegrations, false);

  // Null config also fails closed
  const nullConfigSub = saas.saasFeaturesFromConfig(null, { slug: 'null-config-shop' });
  assert.strictEqual(nullConfigSub.pageOnly, true);
  assert.strictEqual(nullConfigSub.hasBooking, false);
  assert.strictEqual(nullConfigSub.hasInvoices, false);

  // 3. Grandfathering flags preserve existing tenants
  const grandfatheredPreSub = saas.saasFeaturesFromConfig(
    { legacyPreSubscriptionGrandfathered: true },
    { slug: 'old-pre-sub-shop' }
  );
  assert.strictEqual(grandfatheredPreSub.pageOnly, false);
  assert.strictEqual(grandfatheredPreSub.hasBooking, true);
  assert.strictEqual(grandfatheredPreSub.hasInvoices, true);

  const grandfatheredSaver = saas.saasFeaturesFromConfig(
    { subscription: { tier: 'saver', status: 'active', legacySaverGrandfathered: true } },
    { slug: 'existing-saver-shop' }
  );
  assert.strictEqual(grandfatheredSaver.pageOnly, false);
  assert.strictEqual(grandfatheredSaver.hasBooking, true);
  assert.strictEqual(grandfatheredSaver.hasQueue, true);
  assert.strictEqual(grandfatheredSaver.hasInvoices, true);
  assert.strictEqual(grandfatheredSaver.hasIntegrations, true);
  assert.strictEqual(grandfatheredSaver.hasSalesPos, false);

  // 4. Registration / trial: Saver signup creates strictly page-only config, never growth
  const saverTrialCfg = trialMod.buildTrialTenantConfig({
    businessName: 'مخبز التوفيرية',
    phone: '966500000001',
    activityId: 'restaurant',
    planId: 'saver',
  });
  assert.strictEqual(saverTrialCfg.subscription.tier, 'saver');
  assert.strictEqual(saverTrialCfg.subscription.planId, 'saver');
  assert.strictEqual(saverTrialCfg.subscription.billingCycle, 'annual');
  assert.strictEqual(saverTrialCfg.booking.enabled, false);
  assert.strictEqual(saverTrialCfg.whatsappApi.enabled, false);
  const saverTrialFeatures = saas.saasFeaturesFromConfig(saverTrialCfg, {
    slug: 'saver-trial-bakery',
    subscriptionTier: 'saver',
    subscriptionStatus: 'trial',
  });
  assert.strictEqual(saverTrialFeatures.pageOnly, true);
  assert.strictEqual(saverTrialFeatures.hasBooking, false);
  assert.strictEqual(saverTrialFeatures.hasInvoices, false);
  assert.strictEqual(saverTrialFeatures.hasWhatsapp, false);
  assert.strictEqual(saas.clientAdminHome(saverTrialFeatures), '/admin/interface');

  // Non-Saver signup keeps growth trial behavior
  const proTrialCfg = trialMod.buildTrialTenantConfig({
    businessName: 'صالون برو',
    phone: '966500000002',
    activityId: 'barber-salon',
  });
  assert.strictEqual(proTrialCfg.subscription.tier, 'growth');
  assert.strictEqual(proTrialCfg.booking.enabled, true);

  // 5. Server-side entitlement gating (admin & public endpoints by page owner's plan)
  const tenantRows = {
    'saver-shop': {
      tenant_slug: 'saver-shop',
      subscription_status: 'active',
      subscription_tier: 'saver',
      config_data: { subscription: { planId: 'saver', billingCycle: 'annual', status: 'active' } },
    },
    'pro-shop': {
      tenant_slug: 'pro-shop',
      subscription_status: 'active',
      subscription_tier: 'pro',
      config_data: { subscription: { planId: 'pro', billingCycle: 'annual', status: 'active' } },
    },
  };

  let activeScopeSlug = 'saver-shop';
  const saasGuard = loadTs('mkn-theme/src/lib/mken/saas-guard.ts', {
    '@/lib/auth/scope': {
      resolveTenantScope: async () => ({
        slug: activeScopeSlug,
        session: { email: 'owner@example.com', role: 'client', clientSlug: activeScopeSlug },
      }),
    },
    '@/lib/mken/tenant': {
      TENANT_TABLE: 'mken_saas_clients',
      fetchTenantRow: async (slug) => tenantRows[slug] || null,
      getServiceRoleDb: () => null,
    },
  });

  // Admin endpoints: Saver denied (403 + upgradeRequired) on all service features
  const deniedForSaver = [
    'booking', 'queue', 'invoices', 'orders', 'commerce', 'payments',
    'whatsapp', 'salesPos', 'inventory', 'crm', 'surveys', 'offers',
    'staff', 'kds', 'reports', 'integrations', 'googleMaps', 'aiAssistant',
  ];
  for (const feat of deniedForSaver) {
    const res = await saasGuard.gatedTenantScope(new Request('https://mken.live/api/test'), feat);
    assert.strictEqual(res.status, 403, `Saver must get 403 on admin feature ${feat}`);
    assert.strictEqual(res.upgradeRequired, true, `Saver 403 on ${feat} must set upgradeRequired`);
    assert.ok(res.message && res.message.length > 10, `Saver 403 on ${feat} must include clear message`);
  }
  // Even read-only invoices must be denied for page-only Saver
  const saverInvoiceRead = await saasGuard.gatedTenantScope(
    new Request('https://mken.live/api/invoices'),
    'invoices',
    { read: true }
  );
  assert.strictEqual(saverInvoiceRead.status, 403, 'Page-only Saver must be denied on GET /api/invoices');

  // Public booking/calendar/availability/queue/payments gated by page owner's plan (Saver denied, Pro allowed)
  for (const pubFeat of ['booking', 'queue', 'payments']) {
    const saverPub = await saasGuard.gatedPublicTenantFeature('saver-shop', pubFeat);
    assert.strictEqual(saverPub.ok, false, `Saver public ${pubFeat} must be denied`);
    assert.strictEqual(saverPub.status, 403);
    assert.strictEqual(saverPub.upgradeRequired, true);

    const proPub = await saasGuard.gatedPublicTenantFeature('pro-shop', pubFeat);
    assert.strictEqual(proPub.ok, true, `Pro public ${pubFeat} must remain allowed`);
  }

  // Pro admin endpoints allowed
  activeScopeSlug = 'pro-shop';
  for (const proFeat of ['booking', 'queue', 'invoices', 'orders', 'commerce', 'payments', 'whatsapp', 'crm', 'staff', 'googleMaps']) {
    const proAdmin = await saasGuard.gatedTenantScope(new Request('https://mken.live/api/test'), proFeat);
    assert.strictEqual(proAdmin.slug, 'pro-shop', `Pro must be allowed on ${proFeat}`);
  }

  // 6. Pricing page AR & EN copy assertions + approved refund policy
  const uiAr = loadTs('mkn-theme/src/lib/i18n/dictionaries/ar/ui.ts').uiAr;
  const uiEn = loadTs('mkn-theme/src/lib/i18n/dictionaries/en/ui.ts').uiEn;
  assert.strictEqual(publicAr['public.pricing.saverPrice'], '898 ر.س / سنوياً شامل الضريبة');
  assert.strictEqual(publicEn['public.pricing.saverPrice'], 'SAR 898 / year, VAT included');
  assert.ok(publicAr['public.pricing.vatNote'].includes('898 ر.س / سنوياً شامل الضريبة'));
  assert.ok(publicEn['public.pricing.vatNote'].includes('SAR 898 / year, VAT included'));
  assert.strictEqual(uiAr['ui.s2852'], 'سنة كاملة — 898 ر.س شامل الضريبة');
  assert.strictEqual(uiEn['ui.s2852'], 'Full Year — SAR 898, VAT included');
  assert.strictEqual(publicAr['public.pricing.saverBadge'], 'صفحة تعريفية دون أي خدمات إضافية');
  assert.strictEqual(publicEn['public.pricing.saverBadge'], 'Profile page, no additional services');
  assert.ok(publicAr['public.pricing.refundNote'].includes('7 أيام'), 'AR refund note must mention 7 days');
  assert.ok(publicEn['public.pricing.refundNote'].includes('7 days'), 'EN refund note must mention 7 days');

  const planPricesSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/components/marketing/PlanPrices.tsx'), 'utf8');
  assert.ok(planPricesSrc.includes('public.pricing.saverPrice'), 'PlanPrices must render exact VAT-included price');
  assert.ok(planPricesSrc.includes('Profile page, no additional services'), 'PlanPrices EN copy must state Profile page, no additional services');
  assert.ok(planPricesSrc.includes('name: "Web Page"'), 'PlanPrices EN plan name must be Web Page');
  assert.ok(planPricesSrc.includes('public.pricing.notIncludedHeading'), 'PlanPrices must render explicit exclusions heading');
  assert.ok(planPricesSrc.includes('public.pricing.refundNote'), 'PlanPrices must render refund policy note');

  // 7. Upgrade path Saver -> Pro preserves all page content while unlocking Pro services
  let updatedRow = null;
  const fakeTenant = {
    tenant_slug: 'bakery-saver',
    business_name: 'مخبز الواحة',
    subscription_status: 'active',
    subscription_end: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
    config_data: {
      brand: { name: 'مخبز الواحة', tagline: 'خبز طازج يومياً', logo: '/uploads/logo.png' },
      heroImage: '/uploads/hero.jpg',
      gallery: ['/uploads/g1.jpg', '/uploads/g2.jpg'],
      workingHours: 'يومياً 6 صباحاً - 11 مساءً',
      locationConfig: { mapsUrl: 'https://maps.google.com/?q=24.7136,46.6753' },
      social: { whatsapp: { enabled: true, value: '966500000001' } },
      services: { bread: { title: 'خبز بلدي', price: 5 } },
      subscription: { tier: 'saver', planId: 'saver', billingCycle: 'annual', status: 'active' },
    },
  };
  const mockDb = {
    from(table) {
      if (table === 'mken_saas_invoices') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          insert: async () => ({ error: null }),
        };
      }
      if (table === 'mken_saas_clients') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: fakeTenant, error: null }) }) }),
          update: (payload) => ({
            eq: async () => {
              updatedRow = payload;
              return { error: null };
            },
          }),
        };
      }
      return {
        upsert: async () => ({ error: null }),
      };
    },
  };
  const billingMod = loadTs('mkn-theme/src/lib/mken/moyasar-billing.ts', {
    '@/lib/mken/whatsapp': { sendOutboundWhatsapp: async () => ({ ok: true }) },
    '@/lib/mken/tenant': { TENANT_TABLE: 'mken_saas_clients' },
    '@/lib/auth/session': { safeEqual: (a, b) => a === b },
    'next/headers': { cookies: async () => ({ get: () => null }) },
  });
  const upgradeRes = await billingMod.processSaaSBillingPayment(mockDb, null, {
    id: 'pay_upgrade_pro_1',
    status: 'paid',
    amount: 159900,
    currency: 'SAR',
    source: { type: 'creditcard' },
    metadata: {
      type: 'saas_billing',
      tenant_slug: 'bakery-saver',
      plan_id: 'pro',
      billing_cycle: 'annual',
      months: 12,
    },
  });
  assert.strictEqual(upgradeRes.status, 200);
  assert.ok(updatedRow && updatedRow.config_data, 'Upgrade must persist updated config_data');
  // Page content preserved intact
  assert.deepStrictEqual(updatedRow.config_data.brand, fakeTenant.config_data.brand);
  assert.strictEqual(updatedRow.config_data.heroImage, '/uploads/hero.jpg');
  assert.deepStrictEqual(updatedRow.config_data.gallery, ['/uploads/g1.jpg', '/uploads/g2.jpg']);
  assert.strictEqual(updatedRow.config_data.workingHours, fakeTenant.config_data.workingHours);
  assert.deepStrictEqual(updatedRow.config_data.locationConfig, fakeTenant.config_data.locationConfig);
  assert.deepStrictEqual(updatedRow.config_data.services, fakeTenant.config_data.services);
  // Pro entitlements unlocked
  const upgradedFeatures = saas.saasFeaturesFromConfig(updatedRow.config_data, {
    slug: 'bakery-saver',
    subscriptionStatus: 'active',
    subscriptionEnd: updatedRow.subscription_end,
  });
  assert.strictEqual(upgradedFeatures.planId, 'pro');
  assert.strictEqual(upgradedFeatures.pageOnly, false);
  assert.strictEqual(upgradedFeatures.hasBooking, true);
  assert.strictEqual(upgradedFeatures.hasInvoices, true);
  assert.strictEqual(upgradedFeatures.hasOrders, true);
  assert.strictEqual(upgradedFeatures.hasWhatsApp, true);

  // 7b. Existing 598 subscriber grandfathering: keeps 598 at FIRST renewal only, then 898 on second renewal
  const gfInvoices = [];
  const gfTenant = {
    tenant_slug: 'existing-598-shop',
    business_name: 'متجر 598 القديم',
    subscription_status: 'active',
    subscription_tier: 'saver',
    subscription_end: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
    config_data: {
      brand: { name: 'متجر 598 القديم' },
      subscription: {
        tier: 'saver',
        planId: 'saver',
        billingCycle: 'annual',
        status: 'active',
        grandfatheredRenewalPriceSar: 598,
        grandfatheredRenewalPlanId: 'saver',
        grandfatheredRenewalRemaining: 1,
        grandfatheredRenewalReason: 'saver_598_to_898_2026_12_28',
      },
    },
    saved_config_data: null,
  };
  const gfDb = {
    from(table) {
      if (table === 'mken_saas_invoices') {
        return {
          select: () => ({
            eq: (_col, val) => ({
              maybeSingle: async () => ({
                data: gfInvoices.find((i) => i.payment_id === val) || null,
                error: null,
              }),
              order: () => ({
                limit: async () => ({ data: gfInvoices, error: null }),
              }),
            }),
          }),
          insert: async (row) => {
            gfInvoices.push(row);
            return { error: null };
          },
        };
      }
      if (table === 'mken_saas_clients') {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: gfTenant, error: null }) }),
          }),
          update: (payload) => ({
            eq: async () => {
              Object.assign(gfTenant, payload);
              return { error: null };
            },
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }),
        upsert: async () => ({ error: null }),
      };
    },
  };

  // Snapshot before first renewal exposes active 598 lock
  const gfSnapBefore = await billingMod.getPublicBillingSnapshot(gfDb, null, 'existing-598-shop');
  assert.ok(gfSnapBefore.grandfatheredRenewal, 'Snapshot must expose active 598 grandfathering lock');
  assert.strictEqual(gfSnapBefore.grandfatheredRenewal.planId, 'saver');
  assert.strictEqual(gfSnapBefore.grandfatheredRenewal.priceSar, 598);
  assert.strictEqual(gfSnapBefore.grandfatheredRenewal.remainingRenewals, 1);
  assert.strictEqual(gfSnapBefore.grandfatheredRenewal.reason, 'saver_598_to_898_2026_12_28');

  // Failed payment must NOT consume the 598 grandfathering lock
  const gfFailedAttempt = await billingMod.processSaaSBillingPayment(gfDb, null, {
    id: 'pay_gf_fail_1',
    status: 'failed',
    amount: 59800,
    currency: 'SAR',
    source: { type: 'creditcard', message: 'Insufficient funds' },
    metadata: { type: 'saas_billing', tenant_slug: 'existing-598-shop', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
  });
  assert.strictEqual(gfFailedAttempt.status, 200);
  assert.strictEqual(gfTenant.config_data.subscription.grandfatheredRenewalRemaining, 1);

  // First paid renewal at 598 SAR (59800 halalas) succeeds and consumes the lock (1 -> 0)
  const gfFirstRenewal = await billingMod.processSaaSBillingPayment(gfDb, null, {
    id: 'pay_gf_first_598',
    status: 'paid',
    amount: 59800,
    currency: 'SAR',
    source: { type: 'creditcard' },
    metadata: { type: 'saas_billing', tenant_slug: 'existing-598-shop', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
  });
  assert.strictEqual(gfFirstRenewal.status, 200);
  assert.strictEqual(gfFirstRenewal.body.grandfatheredPriceApplied, true);
  assert.strictEqual(gfTenant.config_data.subscription.grandfatheredRenewalRemaining, 0);
  assert.ok(gfTenant.config_data.subscription.grandfatheredRenewalConsumedAt);
  assert.strictEqual(gfInvoices[0].amount, 598);

  // Snapshot after first renewal has NO active grandfathered lock (now standard 898)
  const gfSnapAfter = await billingMod.getPublicBillingSnapshot(gfDb, null, 'existing-598-shop');
  assert.strictEqual(gfSnapAfter.grandfatheredRenewal, null);

  // Second renewal at 598 SAR must be REJECTED (expectedSar: 898)
  const gfSecondAt598 = await billingMod.processSaaSBillingPayment(gfDb, null, {
    id: 'pay_gf_second_598_rejected',
    status: 'paid',
    amount: 59800,
    currency: 'SAR',
    source: { type: 'creditcard' },
    metadata: { type: 'saas_billing', tenant_slug: 'existing-598-shop', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
  });
  assert.strictEqual(gfSecondAt598.status, 400);
  assert.strictEqual(gfSecondAt598.body.expectedSar, 898);

  // Second renewal at 898 SAR (89800 halalas) succeeds
  const gfSecondAt898 = await billingMod.processSaaSBillingPayment(gfDb, null, {
    id: 'pay_gf_second_898_ok',
    status: 'paid',
    amount: 89800,
    currency: 'SAR',
    source: { type: 'creditcard' },
    metadata: { type: 'saas_billing', tenant_slug: 'existing-598-shop', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
  });
  assert.strictEqual(gfSecondAt898.status, 200);
  assert.strictEqual(gfSecondAt898.body.grandfatheredPriceApplied, false);
  assert.strictEqual(gfInvoices[1].amount, 898);

  // Expired grandfathered tenant (lock stored inside saved_config_data) recovers at 598 SAR
  const expiredGfTenant = {
    tenant_slug: 'expired-598-shop',
    business_name: 'متجر 598 منتهي',
    subscription_status: 'expired',
    subscription_tier: 'saver',
    subscription_end: '2026-12-01T00:00:00.000Z',
    config_data: { subscription: { status: 'expired' } },
    saved_config_data: {
      brand: { name: 'متجر 598 منتهي' },
      subscription: {
        tier: 'saver',
        planId: 'saver',
        billingCycle: 'annual',
        status: 'active',
        grandfatheredRenewalPriceSar: 598,
        grandfatheredRenewalPlanId: 'saver',
        grandfatheredRenewalRemaining: 1,
      },
    },
  };
  const expiredGfDb = {
    from(table) {
      if (table === 'mken_saas_invoices') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          insert: async () => ({ error: null }),
        };
      }
      if (table === 'mken_saas_clients') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: expiredGfTenant, error: null }) }) }),
          update: (payload) => ({
            eq: async () => {
              Object.assign(expiredGfTenant, payload);
              return { error: null };
            },
          }),
        };
      }
      return { upsert: async () => ({ error: null }) };
    },
  };
  const recoveredGf = await billingMod.processSaaSBillingPayment(expiredGfDb, null, {
    id: 'pay_expired_gf_598',
    status: 'paid',
    amount: 59800,
    currency: 'SAR',
    source: { type: 'creditcard' },
    metadata: { type: 'saas_billing', tenant_slug: 'expired-598-shop', plan_id: 'saver', billing_cycle: 'annual', months: 12 },
  });
  assert.strictEqual(recoveredGf.status, 200);
  assert.strictEqual(recoveredGf.body.grandfatheredPriceApplied, true);
  assert.strictEqual(expiredGfTenant.saved_config_data, null);
  assert.strictEqual(expiredGfTenant.config_data.brand.name, 'متجر 598 منتهي');
  assert.strictEqual(expiredGfTenant.config_data.subscription.grandfatheredRenewalRemaining, 0);

  // Prepared 898-price grandfathering SQL migration & rollback exist and are properly structured
  const gfMigrationSql = fs.readFileSync(
    path.join(ROOT, 'db/migrations/2026-12-28-saver-price-898-grandfathering.sql'),
    'utf8'
  );
  const gfRollbackSql = fs.readFileSync(
    path.join(ROOT, 'db/migrations/2026-12-28-saver-price-898-grandfathering.rollback.sql'),
    'utf8'
  );
  assert.ok(gfMigrationSql.includes('BEGIN;') && gfMigrationSql.includes('COMMIT;'));
  assert.ok(gfMigrationSql.includes("'grandfatheredRenewalPriceSar', 598"));
  assert.ok(gfMigrationSql.includes("'grandfatheredRenewalRemaining', 1"));
  assert.ok(gfMigrationSql.includes('mken_saas_invoices'));
  assert.ok(gfRollbackSql.includes('BEGIN;') && gfRollbackSql.includes('COMMIT;'));
  assert.ok(gfRollbackSql.includes('grandfatheredRenewalPriceSar'));

  // Execute the prepared 898-price grandfathering SQL migration + idempotency + rollback in real Postgres (PGlite)
  const { PGlite } = require('@electric-sql/pglite');
  const pg = new PGlite();
  await pg.exec(`
    CREATE TABLE public.mken_saas_clients (
      tenant_slug TEXT PRIMARY KEY,
      subscription_status TEXT,
      subscription_tier TEXT,
      config_data JSONB,
      saved_config_data JSONB,
      updated_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE public.mken_saas_invoices (
      id TEXT PRIMARY KEY,
      tenant_slug TEXT NOT NULL,
      amount NUMERIC NOT NULL,
      months INTEGER NOT NULL,
      status TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    INSERT INTO public.mken_saas_clients (tenant_slug, subscription_status, subscription_tier, config_data, saved_config_data) VALUES
      ('paid-598', 'active', 'saver', '{"subscription":{"planId":"saver","billingCycle":"annual","status":"active"}}'::jsonb, NULL),
      ('paid-1148-domain', 'active', 'saver', '{"subscription":{"planId":"saver","billingCycle":"annual","status":"active"}}'::jsonb, NULL),
      ('expired-598', 'expired', 'saver', '{"subscription":{"status":"expired"}}'::jsonb, '{"subscription":{"planId":"saver","billingCycle":"annual","status":"active"}}'::jsonb),
      ('trial-saver', 'trial', 'saver', '{"subscription":{"planId":"saver","billingCycle":"annual","status":"trial"}}'::jsonb, NULL),
      ('paid-pro', 'active', 'pro', '{"subscription":{"planId":"pro","billingCycle":"annual","status":"active"}}'::jsonb, NULL),
      ('default', 'active', 'saver', '{"subscription":{"planId":"saver"}}'::jsonb, NULL);
    INSERT INTO public.mken_saas_invoices (id, tenant_slug, amount, months, status) VALUES
      ('inv_1', 'paid-598', 598, 12, 'paid'),
      ('inv_2', 'paid-1148-domain', 1148, 12, 'paid'),
      ('inv_3', 'expired-598', 598, 12, 'paid'),
      ('inv_4', 'paid-pro', 1599, 12, 'paid'),
      ('inv_5', 'default', 598, 12, 'paid');
  `);
  await pg.exec(gfMigrationSql);
  // Idempotent second run must succeed cleanly without changing values
  await pg.exec(gfMigrationSql);

  const afterMig = await pg.query(
    `SELECT tenant_slug, config_data, saved_config_data FROM public.mken_saas_clients ORDER BY tenant_slug`
  );
  const bySlug = Object.fromEntries(afterMig.rows.map((r) => [r.tenant_slug, r]));
  assert.strictEqual(bySlug['paid-598'].config_data.subscription.grandfatheredRenewalPriceSar, 598);
  assert.strictEqual(bySlug['paid-598'].config_data.subscription.grandfatheredRenewalPlanId, 'saver');
  assert.strictEqual(bySlug['paid-598'].config_data.subscription.grandfatheredRenewalRemaining, 1);
  assert.strictEqual(bySlug['paid-1148-domain'].config_data.subscription.grandfatheredRenewalPriceSar, 598);
  assert.strictEqual(bySlug['expired-598'].config_data.subscription.grandfatheredRenewalPriceSar, 598);
  assert.strictEqual(bySlug['expired-598'].saved_config_data.subscription.grandfatheredRenewalPriceSar, 598);
  assert.strictEqual(bySlug['expired-598'].saved_config_data.subscription.grandfatheredRenewalRemaining, 1);
  assert.strictEqual(bySlug['trial-saver'].config_data.subscription.grandfatheredRenewalPriceSar, undefined);
  assert.strictEqual(bySlug['paid-pro'].config_data.subscription.grandfatheredRenewalPriceSar, undefined);
  assert.strictEqual(bySlug['default'].config_data.subscription.grandfatheredRenewalPriceSar, undefined);

  // Rollback removes unconsumed locks cleanly
  await pg.exec(gfRollbackSql);
  const afterRb = await pg.query(
    `SELECT tenant_slug, config_data, saved_config_data FROM public.mken_saas_clients WHERE tenant_slug IN ('paid-598', 'expired-598')`
  );
  for (const row of afterRb.rows) {
    assert.strictEqual(row.config_data.subscription.grandfatheredRenewalPriceSar, undefined);
    if (row.saved_config_data) {
      assert.strictEqual(row.saved_config_data.subscription.grandfatheredRenewalPriceSar, undefined);
    }
  }
  await pg.close();

  // 8. Guard: user-visible copy must NEVER contain «التوفيرية» or standalone "Saver" as a plan name
  // (Internal slug "saver", legacy aliases lite/basic/starter->saver, and code comments/identifiers remain allowed.)
  const userVisiblePlanFiles = [
    'mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts',
    'mkn-theme/src/lib/i18n/dictionaries/ar/common.ts',
    'mkn-theme/src/lib/i18n/dictionaries/ar/public.ts',
    'mkn-theme/src/lib/i18n/dictionaries/ar/storefront.ts',
    'mkn-theme/src/lib/i18n/dictionaries/ar/system.ts',
    'mkn-theme/src/lib/i18n/dictionaries/ar/ui.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/admin.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/common.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/public.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/storefront.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/system.ts',
    'mkn-theme/src/lib/i18n/dictionaries/en/ui.ts',
    'mkn-theme/public/js/mkn-i18n-dict.json',
    'mkn-theme/src/components/marketing/PlanPrices.tsx',
    'mkn-theme/src/components/AdminLayout.tsx',
    'mkn-theme/src/app/help/page.tsx',
    'mkn-theme/src/app/register/page.tsx',
    'mkn-theme/src/app/admin/billing/page.tsx',
    'mkn-theme/src/content/legal-html.ts',
    'mkn-theme/src/lib/mken/plans.ts',
    'mkn-theme/src/lib/mken/saas.ts',
    'mkn-theme/src/lib/mken/start-trial.ts',
    'mkn-theme/src/server/platform/_lib/handlers/moyasar-webhook.js',
  ];
  const forbiddenPlanNameViolations = [];
  for (const rel of userVisiblePlanFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    // Strip block comments and line comments so internal developer comments are allowed
    const withoutComments = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\/\/.*$/, ''));
    withoutComments.forEach((line, idx) => {
      if (line.includes('التوفيرية') || /\bSaver\b/.test(line)) {
        forbiddenPlanNameViolations.push(`${rel}:${idx + 1}: ${line.trim().slice(0, 140)}`);
      }
    });
  }
  assert.strictEqual(
    forbiddenPlanNameViolations.length,
    0,
    `User-visible copy must not contain "التوفيرية" or standalone "Saver":\n${forbiddenPlanNameViolations.join('\n')}`
  );

  console.log('✅ saver-page-only.test.cjs passed (Web Page / صفحة ويب naming, plan definition, fail-closed missing sub, grandfathering, registration, admin & public entitlement gating, AR/EN copy, naming guard, upgrade content preservation)');
})().catch((err) => {
  console.error('❌ saver-page-only.test.cjs failed:', err);
  process.exit(1);
});
