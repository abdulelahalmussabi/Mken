#!/usr/bin/env node
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, 'mkn-theme', 'node_modules', pkg),
    path.join(ROOT, '..', '..', 'mkn-theme', 'node_modules', pkg),
    pkg,
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error(`Could not resolve ${pkg} for tests`);
}

const ts = resolveFromTheme('typescript');
const React = resolveFromTheme('react');
const ReactDOMServer = resolveFromTheme('react-dom/server');

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id === 'react') return React;
    if (id === 'react/jsx-runtime') return resolveFromTheme('react/jsx-runtime');
    if (id.startsWith('@/') || id.startsWith('./') || id.startsWith('../')) {
      const base = id.startsWith('@/')
        ? path.join('mkn-theme', 'src', id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.json`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`missing module ${id} (from ${rel})`);
      if (found.endsWith('.json')) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      }
      return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const iconProxy = new Proxy(
  {},
  {
    get: (_, name) => (props) =>
      React.createElement('svg', { 'data-icon': String(name), ...props }),
  }
);

const nextLinkStub = {
  __esModule: true,
  default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
};

const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
const settingsMod = loadTs('mkn-theme/src/lib/mken/settings.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});
const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});
const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
  '@/lib/mken/tenant': {
    ensureTenantRow: async () => ({ row: null }),
    writeTenantConfig: async () => ({ row: null }),
  },
  '@supabase/supabase-js': { createClient: () => null },
});
const almahrusaContent = loadTs('mkn-theme/src/lib/mken/almahrusa-content.ts');
const rewaqContent = loadTs('mkn-theme/src/lib/mken/rewaq-content.ts');
const rewaContent = loadTs('mkn-theme/src/lib/mken/rewa-content.ts');
const dateDisplay = loadTs('mkn-theme/src/lib/i18n/date-display.ts');
const bookingValidation = loadTs('mkn-theme/src/lib/mken/booking-service-selection.ts');
const operatorScope = loadTs('mkn-theme/src/lib/auth/operator-scope.ts');
const bookPageData = loadTs('mkn-theme/src/lib/mken/book-page-data.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});

const occasionMod = loadTs(
  'mkn-theme/src/context/OccasionContext.tsx',
  {
    'next/navigation': {
      usePathname: () => '/',
      useSearchParams: () => new URLSearchParams(),
    },
    '@/context/LanguageContext': {
      useLanguage: () => ({ locale: 'ar', t: i18n.createTranslator('ar') }),
    },
  },
  new Map()
);

describe('1. WhatsApp channel switch (config_data.social.whatsapp.enabled)', () => {
  it('matches resolveSettings/toggleMap rule strictly (true / "true" / 1 only)', () => {
    // Explicitly ON forms
    for (const enabledVal of [true, 'true', 1]) {
      const cfg = {
        phone: '0551112233',
        social: { whatsapp: { enabled: enabledVal, value: '966551112233' } },
      };
      assert.equal(settingsMod.resolveWhatsappEnabled(cfg), true);
      assert.equal(settingsMod.resolveSettings(cfg).social.whatsapp.enabled, true);
      assert.equal(pagesMod.publicContactFromConfig(cfg).whatsappEnabled, true);
      assert.ok(pagesMod.publicContactFromConfig(cfg).social.some((s) => s.id === 'whatsapp'));
      assert.ok(tenantMod.buildSocialLinksMap(cfg.social).whatsapp);
    }

    // Legacy string form
    assert.equal(
      pagesMod.publicContactFromConfig({ social: { whatsapp: '966551112233' } }).whatsappEnabled,
      true
    );
    assert.equal(
      pagesMod.publicContactFromConfig({ social: { whatsapp: '' } }).whatsappEnabled,
      false
    );

    // OFF forms — even when whatsapp number and phone are saved
    for (const cfg of [
      { phone: '0551112233' },
      { phone: '0551112233', social: {} },
      { phone: '0551112233', social: { whatsapp: { value: '966551112233' } } },
      { phone: '0551112233', social: { whatsapp: { enabled: false, value: '966551112233' } } },
      { phone: '0551112233', social: { whatsapp: { enabled: 'false', value: '966551112233' } } },
      { phone: '0551112233', social: { whatsapp: { enabled: 0, value: '966551112233' } } },
    ]) {
      assert.equal(settingsMod.resolveWhatsappEnabled(cfg), false);
      assert.equal(settingsMod.resolveSettings(cfg).social.whatsapp.enabled, false);
      const contact = pagesMod.publicContactFromConfig(cfg);
      assert.equal(contact.whatsappEnabled, false);
      assert.equal(contact.social.some((s) => s.id === 'whatsapp'), false);
      assert.equal(tenantMod.buildSocialLinksMap(cfg.social).whatsapp, undefined);
    }

    // Tenant content defaults preserve explicit social.whatsapp.enabled = false
    assert.equal(
      almahrusaContent.applyAlmahrusaDefaults({ social: { whatsapp: { enabled: false, value: '966554453287' } } }).social.whatsapp.enabled,
      false
    );
    assert.equal(
      rewaqContent.applyRewaqDefaults({ social: { whatsapp: { enabled: false, value: '966541303411' } } }).social.whatsapp.enabled,
      false
    );
    assert.equal(
      rewaContent.applyRewaDefaults({ social: { whatsapp: { enabled: false, value: '966148462524' } } }).social.whatsapp.enabled,
      false
    );
  });

  it('replaces default WhatsApp hero kicker with neutral copy when off, preserving custom promo/slogan unless it is the WhatsApp phrase', () => {
    const arDefaultWa = i18n.t('ar', 'storefront.kicker.default');
    const enDefaultWa = i18n.t('en', 'storefront.kicker.default');

    // Channel ON -> keeps default WhatsApp kicker
    const arOn = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      locale: 'ar',
      whatsappEnabled: true,
    });
    assert.equal(arOn, arDefaultWa);
    assert.ok(arOn.includes('واتساب'));

    const enOn = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      locale: 'en',
      whatsappEnabled: true,
    });
    assert.equal(enOn, enDefaultWa);
    assert.ok(enOn.includes('WhatsApp'));

    // Channel OFF -> neutral kicker without WhatsApp in both AR & EN
    const arOff = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      locale: 'ar',
      whatsappEnabled: false,
    });
    assert.ok(arOff.length > 0);
    assert.equal(arOff.includes('واتساب'), false);
    assert.equal(arOff, i18n.t('ar', 'storefront.kicker.defaultNeutral'));

    const enOff = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      locale: 'en',
      whatsappEnabled: false,
    });
    assert.ok(enOff.length > 0);
    assert.equal(/whatsapp/i.test(enOff), false);
    assert.equal(enOff, i18n.t('en', 'storefront.kicker.defaultNeutral'));

    // Custom promo/slogan preserved when channel is OFF
    assert.equal(
      occasionMod.visitorMarketingKicker({
        activeOccasion: 'none',
        shortName: '',
        slogan: '',
        promoTitle: 'خصم 20% على أول زيارة',
        locale: 'ar',
        whatsappEnabled: false,
      }),
      'خصم 20% على أول زيارة'
    );
    assert.equal(
      occasionMod.visitorMarketingKicker({
        activeOccasion: 'ramadan',
        shortName: 'رمضان المبارك',
        slogan: 'مبارك عليكم الشهر الكريم',
        locale: 'ar',
        whatsappEnabled: false,
      }),
      'رمضان المبارك — مبارك عليكم الشهر الكريم'
    );

    // Custom promo/slogan that IS the WhatsApp phrase gets replaced when channel is OFF
    const replacedPromoAr = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      promoTitle: arDefaultWa,
      locale: 'ar',
      whatsappEnabled: false,
    });
    assert.equal(replacedPromoAr.includes('واتساب'), false);
    assert.equal(replacedPromoAr, i18n.t('ar', 'storefront.kicker.defaultNeutral'));

    const replacedPromoEn = occasionMod.visitorMarketingKicker({
      activeOccasion: 'none',
      shortName: '',
      slogan: '',
      promoTitle: enDefaultWa,
      locale: 'en',
      whatsappEnabled: false,
    });
    assert.equal(/whatsapp/i.test(replacedPromoEn), false);
    assert.equal(replacedPromoEn, i18n.t('en', 'storefront.kicker.defaultNeutral'));
  });

  it('hides WhatsApp buttons in TenantLocationSection across single, multiple, and coverage modes when whatsappEnabled is false', () => {
    function renderSection(locationConfig, whatsappEnabled) {
      const mod = loadTs(
        'mkn-theme/src/components/storefront/TenantLocationSection.tsx',
        {
          'lucide-react': iconProxy,
          '@/components/storefront/Reveal': {
            Reveal: ({ children, className, style }) =>
              React.createElement('div', { className, style }, children),
          },
          '@/context/LanguageContext': {
            useLanguage: () => ({ locale: 'ar', t: i18n.createTranslator('ar') }),
          },
          '@/components/storefront/StorefrontFrame': {
            useStorefront: () => ({
              storeInfo: {
                name: 'مطعم صحن وصاج',
                location: 'المدينة المنورة',
                phone: '0551112233',
                whatsapp: '966551112233',
              },
              accentColor: '#10B981',
              storeClient: { locationConfig, type: 'restaurant', socialLinks: {} },
              tenantTranslations: undefined,
              contactExtras: { showLocation: true, whatsappEnabled, showOpenStatus: false, map: null },
              pages: { contact: { hoursNote: '' } },
              isHotel: false,
              kind: 'generic',
            }),
          },
        },
        new Map()
      );
      return ReactDOMServer.renderToStaticMarkup(React.createElement(mod.TenantLocationSection, {}));
    }

    const singleCfg = {
      mode: 'single',
      primaryLocation: { name: 'مطعم صحن وصاج', city: 'المدينة المنورة', address: 'العزيزية' },
      branches: [],
      coverageRegions: [],
    };
    assert.equal(renderSection(singleCfg, false).includes('تواصل عبر واتساب'), false);
    assert.equal(renderSection(singleCfg, true).includes('تواصل عبر واتساب'), true);

    const multiCfg = {
      mode: 'multiple',
      primaryLocation: { name: 'مطعم صحن وصاج', city: 'المدينة المنورة' },
      branches: [
        { id: 'b1', name: 'فرع 1', city: 'المدينة المنورة', whatsapp: '966559998877', isMain: true },
      ],
      coverageRegions: [],
    };
    assert.equal(renderSection(multiCfg, false).includes('تواصل بخصوص هذا الفرع'), false);
    assert.equal(renderSection(multiCfg, true).includes('تواصل بخصوص هذا الفرع'), true);

    const covCfg = {
      mode: 'coverage',
      primaryLocation: { name: 'مطعم صحن وصاج', city: 'المدينة المنورة' },
      branches: [],
      coverageRegions: ['المدينة المنورة', 'جدة'],
    };
    assert.equal(renderSection(covCfg, false).includes('اطلب الخدمة الآن في'), false);
    assert.equal(renderSection(covCfg, true).includes('اطلب الخدمة الآن في'), true);
  });

  it('hides WhatsApp buttons and WhatsApp-only form on Contact page when whatsappEnabled is false', () => {
    function renderContact(whatsappEnabled, locale = 'ar') {
      const mod = loadTs(
        'mkn-theme/src/components/storefront/StorefrontSitePage.tsx',
        {
          'next/link': nextLinkStub,
          'lucide-react': iconProxy,
          '@/context/LanguageContext': {
            useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
          },
          '@/components/social/NeonSocialIcons': {
            WhatsappCta: ({ href, label }) => React.createElement('a', { href }, label || 'WA'),
          },
          '@/components/storefront/StorefrontFrame': {
            StorefrontSocialLinks: () => null,
            useStorefront: () => ({
              slug: 'saj',
              storeInfo: {
                name: 'مطعم صحن وصاج',
                location: 'المدينة المنورة',
                phone: '0551112233',
                whatsapp: '966551112233',
              },
              pages: {
                labels: { contact: '' },
                contact: { formEnabled: true, mapEnabled: false, hoursNote: '' },
              },
              contactExtras: {
                emails: [{ id: 'inquiries', name: 'الاستفسارات', value: 'info@example.com' }],
                social: [],
                hoursStart: '',
                hoursEnd: '',
                showLocation: true,
                whatsappEnabled,
                map: null,
              },
              accentColor: '#10B981',
              whatsappHref: whatsappEnabled ? 'https://wa.me/966551112233' : '',
              whatsappEnabled,
              tenantTranslations: undefined,
              isHotel: false,
              storeClient: { type: 'restaurant' },
              kind: 'generic',
              bookingEnabled: true,
            }),
          },
        },
        new Map()
      );
      return ReactDOMServer.renderToStaticMarkup(
        React.createElement(mod.StorefrontSitePage, { page: 'contact' })
      );
    }

    const offAr = renderContact(false, 'ar');
    assert.equal(offAr.includes('wa.me'), false);
    assert.equal(offAr.includes('واتساب'), false);
    assert.ok(offAr.includes('0551112233'));
    assert.ok(offAr.includes('info@example.com'));

    const offEn = renderContact(false, 'en');
    assert.equal(offEn.includes('wa.me'), false);
    assert.equal(/whatsapp/i.test(offEn), false);

    const onAr = renderContact(true, 'ar');
    assert.ok(onAr.includes('wa.me/966551112233'));
    assert.ok(onAr.includes('إرسال عبر واتساب'));
  });

  it('hides WhatsApp link on service detail page when whatsappEnabled is false, shows when true', async () => {
    async function renderServiceDetail(whatsappEnabled) {
      const storefront = {
        client: {
          slug: 'saj',
          name: 'مطعم صحن وصاج',
          tagline: 'فطائر ومشاوي',
          subtitle: '',
          type: 'restaurant',
          phone: '0551112233',
          whatsapp: '966551112233',
          location: 'المدينة المنورة',
          rating: '',
          reviewsCount: '',
          heroImage: '',
          logo: '',
          demoNotice: '',
          theme: 'none',
        },
        catalog: {
          kind: 'generic',
          featuredActivity: 'restaurant',
          activities: [],
          services: [
            {
              id: 'svc-1',
              activityId: 'restaurant',
              name: 'شاورما صاج',
              badge: 'مميز',
              price: '24 ر.س',
              features: ['طازج'],
              image: '',
              description: 'شاورما صاج طازجة يومياً',
              duration: '15 دقيقة',
              category: 'فطائر',
            },
          ],
        },
        appearance: { themeKind: 'none', resolvedTheme: 'none', darkModeEnabled: true, ads: { primary: { enabled: false }, secondary: [] } },
        pages: {},
        contactExtras: {
          emails: [],
          social: [],
          hoursStart: '',
          hoursEnd: '',
          showLocation: true,
          bookingEnabled: true,
          whatsappEnabled,
          map: null,
        },
        translations: undefined,
        source: 'database',
      };

      const mod = loadTs(
        'mkn-theme/src/app/subscriber/[slug]/services/[serviceId]/page.tsx',
        {
          'next/link': nextLinkStub,
          'next/navigation': { notFound: () => { throw new Error('notFound'); } },
          'lucide-react': iconProxy,
          '@/lib/mken/catalog': { loadPublicStorefront: async () => storefront },
          '@/lib/mken/seo': {
            noIndexRobots: { index: false, follow: false },
            siteOrigin: () => 'https://www.mken.live',
            tenantCanonicalOrigin: async () => 'https://saj.mken.live',
            toHttpsSchemaImageUrl: () => undefined,
          },
          '@/lib/i18n/server': {
            getServerI18n: async () => ({ locale: 'ar', t: i18n.createTranslator('ar') }),
          },
        },
        new Map()
      );

      const el = await mod.default({ params: Promise.resolve({ slug: 'saj', serviceId: 'svc-1' }) });
      return ReactDOMServer.renderToStaticMarkup(el);
    }

    const htmlOff = await renderServiceDetail(false);
    assert.equal(htmlOff.includes('wa.me'), false);
    assert.equal(htmlOff.includes('استفسار عبر واتساب'), false);

    const htmlOn = await renderServiceDetail(true);
    assert.ok(htmlOn.includes('https://wa.me/966551112233'));
    assert.ok(htmlOn.includes('استفسار عبر واتساب'));
  });

  it('guards StorefrontFrame inquiry/floating/booking-success WhatsApp and book-page-data on whatsappEnabled', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('const whatsappEnabled = contactExtras.whatsappEnabled !== false;'));
    assert.ok(frameSrc.includes('whatsappEnabled && storeInfo?.whatsapp'));
    assert.ok(
      frameSrc.includes(
        'const href = whatsappEnabled\n      ? buildWhatsappClickUrl(storeInfo.whatsapp, buildBookingWhatsappText(fields))\n      : "";'
      ) ||
        frameSrc.includes(
          'const href = whatsappEnabled\r\n      ? buildWhatsappClickUrl(storeInfo.whatsapp, buildBookingWhatsappText(fields))\r\n      : "";'
        )
    );

    const selectorSrc = read('mkn-theme/src/components/storefront/TenantLocationSelector.tsx');
    assert.ok(selectorSrc.includes('optionalStorefront?.contactExtras?.whatsappEnabled !== false'));
    assert.ok(selectorSrc.includes('if (!effectiveWhatsappEnabled) return;'));

    const offBookData = bookPageData.buildInitialBookTenantData('saj', {
      client: { slug: 'saj', name: 'صحن وصاج', whatsapp: '966551112233', logo: '', tagline: '', type: 'restaurant' },
      catalog: { kind: 'generic', services: [] },
      contactExtras: { whatsappEnabled: false, bookingEnabled: true },
    });
    assert.equal(offBookData.whatsappEnabled, false);
    assert.equal(offBookData.whatsapp, '');

    const onBookData = bookPageData.buildInitialBookTenantData('saj', {
      client: { slug: 'saj', name: 'صحن وصاج', whatsapp: '966551112233', logo: '', tagline: '', type: 'restaurant' },
      catalog: { kind: 'generic', services: [] },
      contactExtras: { whatsappEnabled: true, bookingEnabled: true },
    });
    assert.equal(onBookData.whatsappEnabled, true);
    assert.equal(onBookData.whatsapp, '966551112233');
  });

  it('uses non-WhatsApp booking modal confirm label when whatsappEnabled is false, keeps ui.s0872 when on and ui.s1184 while submitting', () => {
    assert.equal(i18n.t('ar', 'storefront.booking.confirmNoWhatsapp'), 'تأكيد الحجز');
    assert.equal(i18n.t('en', 'storefront.booking.confirmNoWhatsapp'), 'Confirm booking');
    assert.equal(/واتساب|whatsapp/i.test(i18n.t('ar', 'storefront.booking.confirmNoWhatsapp')), false);
    assert.equal(/واتساب|whatsapp/i.test(i18n.t('en', 'storefront.booking.confirmNoWhatsapp')), false);

    assert.equal(i18n.t('ar', 'ui.s0872'), 'تأكيد الحجز ومتابعة عبر الواتساب');
    assert.equal(i18n.t('en', 'ui.s0872'), 'Confirm Booking & Continue on WhatsApp');
    assert.equal(i18n.t('ar', 'ui.s1184'), 'جاري حفظ الحجز...');
    assert.equal(i18n.t('en', 'ui.s1184'), 'Saving booking...');

    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.equal(
      frameSrc.includes('{isSubmitting ? _t("ui.s1184") : _t("ui.s0872")}'),
      false,
      'StorefrontFrame confirm button must not unconditionally show ui.s0872'
    );
    assert.match(
      frameSrc,
      /\{isSubmitting\s*\?\s*_t\("ui\.s1184"\)\s*:\s*whatsappEnabled\s*\?\s*_t\("ui\.s0872"\)\s*:\s*_t\("storefront\.booking\.confirmNoWhatsapp"\)\}/
    );
  });
});

describe('2. Booking modal numeric dd/mm/yyyy date display (scoped)', () => {
  it('formats valid yyyy-mm-dd numerically as dd/mm/yyyy with Western digits and rejects invalid dates', () => {
    assert.equal(dateDisplay.formatNumericGregorianDate('2026-12-29'), '29/12/2026');
    assert.equal(dateDisplay.formatNumericGregorianDate('2026-01-05'), '05/01/2026');
    assert.equal(dateDisplay.isValidYmdDate('2026-12-29'), true);
    assert.equal(dateDisplay.isValidYmdDate('2026-02-29'), false);
    assert.equal(dateDisplay.isValidYmdDate('2026-02-30'), false);
    assert.equal(dateDisplay.isValidYmdDate('29/12/2026'), false);
    assert.equal(dateDisplay.isValidYmdDate(''), false);
    assert.equal(dateDisplay.formatNumericGregorianDate('2026-02-30'), '');
    assert.equal(dateDisplay.formatNumericGregorianDate(''), '');
    assert.equal(dateDisplay.formatNumericGregorianDate(null), '');
  });

  it('renders LocalizedDateInput numerically in AR & EN when displayFormat="numeric" while keeping default format intact and native input opacity-0', () => {
    for (const locale of ['ar', 'en']) {
      const { LocalizedDateInput } = loadTs(
        'mkn-theme/src/components/ui/LocalizedDateInput.tsx',
        {
          '@/context/LanguageContext': {
            useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
          },
          'lucide-react': iconProxy,
        },
        new Map()
      );

      const numericHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(LocalizedDateInput, {
          id: 'storefront-booking-date',
          value: '2026-01-05',
          onChange: () => {},
          displayFormat: 'numeric',
        })
      );
      assert.ok(numericHtml.includes('05/01/2026'), `numeric overlay must show dd/mm/yyyy (${locale})`);
      assert.ok(numericHtml.includes('dir="ltr"'), `numeric overlay must stay LTR (${locale})`);
      assert.ok(numericHtml.includes('type="date"'));
      assert.ok(numericHtml.includes('opacity-0'));

      // Default (non-modal) usage stays localized month name
      const defaultHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(LocalizedDateInput, {
          id: 'other-date',
          value: '2026-01-05',
          onChange: () => {},
        })
      );
      assert.ok(
        defaultHtml.includes(locale === 'ar' ? '5 يناير 2026' : 'Jan 5, 2026'),
        `unrelated LocalizedDateInput must keep localized display (${locale})`
      );
    }

    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('displayFormat="numeric"'));
  });
});

describe('3. Booking modal confirm button & handleBookingSubmit validation', () => {
  const s1 = { id: 'svc-1', name: 'خدمة 1', price: '100 ر.س' };
  const s2 = { id: 'svc-2', name: 'خدمة 2', price: '200 ر.س' };

  it('rejects missing/invalid service, name, phone, date, time, or closed day and accepts complete valid inputs', () => {
    const validMulti = {
      services: [s1, s2],
      selectedService: s1,
      customerName: 'محمد العلي',
      customerPhone: '0551112233',
      date: '2026-12-30',
      time: '16:00',
      closed: false,
      locale: 'ar',
    };
    assert.equal(bookingValidation.validateBookingModalForm(validMulti).valid, true);

    // Multiple services without selection -> invalid
    assert.equal(
      bookingValidation.validateBookingModalForm({ ...validMulti, selectedService: null }).valid,
      false
    );
    assert.equal(
      bookingValidation.validateBookingModalForm({ ...validMulti, selectedService: null }).reason,
      'service'
    );

    // Single service mode auto-uses the single service even if selectedService is null
    const singleValid = bookingValidation.validateBookingModalForm({
      ...validMulti,
      services: [s1],
      selectedService: null,
    });
    assert.equal(singleValid.valid, true);
    assert.deepEqual(singleValid.service, s1);

    // Zero services mode -> valid
    assert.equal(
      bookingValidation.validateBookingModalForm({
        ...validMulti,
        services: [],
        selectedService: null,
      }).valid,
      true
    );

    // Name trimmed length < 2 -> invalid
    for (const badName of ['', '   ', 'أ', ' A ']) {
      const res = bookingValidation.validateBookingModalForm({ ...validMulti, customerName: badName });
      assert.equal(res.valid, false);
      assert.equal(res.reason, 'name');
    }
    assert.equal(
      bookingValidation.validateBookingModalForm({ ...validMulti, customerName: '  Al  ' }).valid,
      true
    );

    // Phone digits length outside 8..15 -> invalid
    for (const badPhone of ['', '1234567', 'abc-123', '1234567890123456']) {
      const res = bookingValidation.validateBookingModalForm({ ...validMulti, customerPhone: badPhone });
      assert.equal(res.valid, false);
      assert.equal(res.reason, 'phone');
    }
    for (const okPhone of ['12345678', '0551112233', '+966 55 111 2233', '123456789012345']) {
      assert.equal(
        bookingValidation.validateBookingModalForm({ ...validMulti, customerPhone: okPhone }).valid,
        true
      );
    }

    // Invalid dates -> invalid
    for (const badDate of ['', '2026-02-30', '2026-13-01', '30/12/2026', '2026-1-5']) {
      const res = bookingValidation.validateBookingModalForm({ ...validMulti, date: badDate });
      assert.equal(res.valid, false);
      assert.equal(res.reason, 'date');
    }

    // Missing/invalid time or closed day -> invalid
    assert.equal(
      bookingValidation.validateBookingModalForm({ ...validMulti, time: '' }).reason,
      'time'
    );
    assert.equal(
      bookingValidation.validateBookingModalForm({ ...validMulti, closed: true }).reason,
      'closed'
    );
  });

  it('wires validation to both confirm button disabled state and handleBookingSubmit guard while preserving server validation', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('const bookingValidation = useMemo('));
    assert.ok(frameSrc.includes('!bookingValidation.valid'));
    assert.ok(frameSrc.includes('if (!validation.valid) {'));

    const apptSrc = read('mkn-theme/src/lib/mken/appointments.ts');
    assert.ok(apptSrc.includes('if (customerName.length < 2) return { error: "الاسم غير صالح" };'));
    assert.ok(
      apptSrc.includes('if (phoneDigits.length < 8 || phoneDigits.length > 15) return { error: "رقم الجوال غير صالح" };')
    );
  });
});

describe('4. Operator catalog services (/admin/services & /api/services)', () => {
  it('allows /admin/services in operator page allowlist and points operator nav there', () => {
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/services'), true);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/services/'), true);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/interface/services'), true);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/settings'), true);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/requests'), true);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/billing'), false);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin/licenses'), false);
    assert.equal(operatorScope.operatorScopedPageAllowed('/admin'), false);

    assert.equal(operatorScope.operatorScopedRequestAllowed('/api/services', 'GET'), true);
    assert.equal(operatorScope.operatorScopedRequestAllowed('/api/services', 'PUT'), true);
    assert.equal(operatorScope.operatorScopedRequestAllowed('/api/services', 'DELETE'), false);

    const layoutSrc = read('mkn-theme/src/components/AdminLayout.tsx');
    assert.ok(layoutSrc.includes('buildOperatorAdminGroups'));
    const adminNav = loadTs('mkn-theme/src/lib/mken/admin-nav.ts');
    const operatorGroups = adminNav.buildOperatorAdminGroups('saj');
    const operatorHrefs = operatorGroups.flatMap((g) => g.links.map((l) => l.href));
    assert.ok(operatorHrefs.includes('/admin/services'));

    const servicesPageSrc = read('mkn-theme/src/app/admin/services/page.tsx');
    assert.ok(servicesPageSrc.includes('useAdminTenant()'));
    assert.ok(servicesPageSrc.includes('{canPickAnyClient && ('));
    assert.ok(servicesPageSrc.includes('if (!isSuperAdmin || locked) return;'));
    assert.ok(servicesPageSrc.includes('{isSuperAdmin && activity.enabled && ('));
    assert.ok(servicesPageSrc.includes('{!isSuperAdmin && !isOperator && ('));
  });

  it('enforces server-side operator rules in GET & PUT /api/services: blocks activity edits, allows toggling services inside enabled activities', async () => {
    const catalogData = loadTs('mkn-theme/src/lib/mken/catalog.ts', {
      '@supabase/supabase-js': { createClient: () => null },
    });
    const enabledActivity = catalogData.ACTIVITIES[0].id;
    const otherActivity = catalogData.ACTIVITIES.find((a) => a.id !== enabledActivity && a.id !== 'commerce').id;
    const enabledActServices = catalogData.SERVICES.filter((s) => s.activityId === enabledActivity);
    const otherActServices = catalogData.SERVICES.filter((s) => s.activityId === otherActivity);
    assert.ok(enabledActServices.length >= 2, 'need at least 2 services in enabled activity');
    assert.ok(otherActServices.length >= 1, 'need at least 1 service in another activity');

    let storedConfig = {
      enabledActivities: [enabledActivity],
      featuredActivity: enabledActivity,
      enabled: [enabledActServices[0].id],
      featured: enabledActServices[0].id,
    };

    let currentSession = { role: 'operator', email: 'muse@mken.live' };

    const nextServerStub = {
      NextResponse: {
        json: (body, init = {}) => ({
          status: init.status || 200,
          json: async () => body,
        }),
      },
    };

    const routeMod = loadTs(
      'mkn-theme/src/app/api/services/route.ts',
      {
        'next/server': nextServerStub,
        '@/lib/auth/scope': {
          resolveTenantScope: async (request) => {
            const url = new URL(request.url);
            const slug =
              currentSession.role === 'client'
                ? currentSession.clientSlug
                : url.searchParams.get('client');
            return { slug, session: currentSession };
          },
        },
        '@/lib/mken/catalog': {
          SERVICES: catalogData.SERVICES,
          fetchTenantCatalog: async () => ({
            catalog: catalogData.resolveCatalog(storedConfig),
          }),
          updateTenantCatalog: async (_slug, update) => {
            const next = { ...storedConfig };
            if (update.enabledActivities !== undefined) next.enabledActivities = update.enabledActivities;
            if (update.featuredActivity !== undefined) next.featuredActivity = update.featuredActivity;
            if (update.enabled !== undefined) next.enabled = update.enabled;
            if (update.featured !== undefined) next.featured = update.featured;
            storedConfig = next;
            return { catalog: catalogData.resolveCatalog(storedConfig) };
          },
        },
        '@/lib/mken/saas-guard': {
          tenantSaasFeatures: async () => ({ hasCommerce: false }),
        },
      },
      new Map()
    );

    // 1. Operator GET returns only already-enabled activities & canManageActivities: false
    const getRes = await routeMod.GET(new Request('https://www.mken.live/api/services?client=saj'));
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.success, true);
    assert.equal(getJson.canManageActivities, false);
    assert.deepEqual(
      getJson.activities.map((a) => a.id),
      [enabledActivity]
    );
    assert.ok(getJson.services.every((s) => s.activityId === enabledActivity));

    // 2. Operator PUT with enabledActivities -> 403
    const actRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabledActivities: [enabledActivity, otherActivity] }),
      })
    );
    assert.equal(actRes.status, 403);
    assert.deepEqual(storedConfig.enabledActivities, [enabledActivity]);

    // 3. Operator PUT with featuredActivity -> 403
    const featRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ featuredActivity: otherActivity }),
      })
    );
    assert.equal(featRes.status, 403);
    assert.equal(storedConfig.featuredActivity, enabledActivity);

    // 4. Operator PUT with activityOverrides -> 403
    const actOverrideRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ activityOverrides: { [enabledActivity]: { title: 'Hacked' } } }),
      })
    );
    assert.equal(actOverrideRes.status, 403);

    // 5. Operator PUT enabling service outside already-enabled activities -> 403
    const outOfScopeRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: [enabledActServices[0].id, otherActServices[0].id] }),
      })
    );
    assert.equal(outOfScopeRes.status, 403);
    assert.deepEqual(storedConfig.enabled, [enabledActServices[0].id]);

    // 6. Operator PUT toggling services INSIDE already-enabled activities -> 200
    const toggleOnRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: [enabledActServices[0].id, enabledActServices[1].id] }),
      })
    );
    assert.equal(toggleOnRes.status, 200);
    const toggleOnJson = await toggleOnRes.json();
    assert.equal(toggleOnJson.success, true);
    assert.equal(toggleOnJson.canManageActivities, false);
    assert.deepEqual(storedConfig.enabled, [enabledActServices[0].id, enabledActServices[1].id]);

    // Operator can also disable a service inside already-enabled activities -> 200
    const toggleOffRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: [enabledActServices[1].id] }),
      })
    );
    assert.equal(toggleOffRes.status, 200);
    assert.deepEqual(storedConfig.enabled, [enabledActServices[1].id]);

    // 7. Client role behavior preserved
    currentSession = { role: 'client', email: 'owner@saj.sa', clientSlug: 'saj' };
    const clientActRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabledActivities: [enabledActivity, otherActivity] }),
      })
    );
    assert.equal(clientActRes.status, 403);

    const clientSvcRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: [enabledActServices[0].id] }),
      })
    );
    assert.equal(clientSvcRes.status, 200);
    assert.deepEqual(storedConfig.enabled, [enabledActServices[0].id]);

    // 8. Super admin retains full activity management
    currentSession = { role: 'super', email: 'admin@mken.live' };
    const superRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/services?client=saj', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabledActivities: [enabledActivity, otherActivity],
          featuredActivity: otherActivity,
        }),
      })
    );
    assert.equal(superRes.status, 200);
    assert.deepEqual(storedConfig.enabledActivities, [enabledActivity, otherActivity]);
    assert.equal(storedConfig.featuredActivity, otherActivity);
  });
});
