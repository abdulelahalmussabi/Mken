'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, 'mkn-theme/node_modules', pkg),
    path.join(ROOT, '../../mkn-theme/node_modules', pkg),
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
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [
        base,
        base + '.ts',
        base + '.tsx',
        base + '.js',
        base + '.json',
        path.join(base, 'index.ts'),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
      if (found.endsWith('.json')) return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      return loadTs(found, stubs, cache);
    }
    if (id.startsWith('.')) {
      const base = path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        base + '.ts',
        base + '.tsx',
        base + '.js',
        base + '.json',
        path.join(base, 'index.ts'),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (found) {
        if (found.endsWith('.json')) return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
        return loadTs(found, stubs, cache);
      }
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

const bookingSlots = loadTs('mkn-theme/src/lib/mken/booking-slots.ts');
const almahrusaContent = loadTs('mkn-theme/src/lib/mken/almahrusa-content.ts');
const rewaqContent = loadTs('mkn-theme/src/lib/mken/rewaq-content.ts');
const rewaContent = loadTs('mkn-theme/src/lib/mken/rewa-content.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');

const HOTEL_CHECKIN_HOURS = { start: '16:00', end: '23:30' };
const REWA_HOURS = {
  start: '08:00',
  end: '22:00',
  friday: { closed: true },
  days: {
    saturday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '22:00' },
    ],
    sunday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '22:00' },
    ],
    monday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '22:00' },
    ],
    tuesday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '22:00' },
    ],
    wednesday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '22:00' },
    ],
    thursday: [
      { start: '08:00', end: '14:00' },
      { start: '16:00', end: '20:00' },
    ],
    friday: [],
  },
};
const ASL_HOURS = {
  days: {
    saturday: [{ start: '09:00', end: '22:00' }],
    sunday: [{ start: '09:00', end: '22:00' }],
    monday: [{ start: '09:00', end: '22:00' }],
    tuesday: [{ start: '09:00', end: '22:00' }],
    wednesday: [{ start: '09:00', end: '22:00' }],
    thursday: [{ start: '09:00', end: '22:00' }],
    friday: [],
  },
  friday: { closed: true },
};

const iconProxy = new Proxy(
  {},
  {
    get: (_, name) => (props) =>
      React.createElement('svg', { 'data-icon': String(name), ...props }),
  }
);

describe('1. Lodging detection & showOpenStatus defaults / overrides', () => {
  it('defaults OFF for lodging by booking.mode stay, tenant type hotel, hotels activity, and storefront kind hotel', () => {
    const byMode = bookingSlots.resolveShowOpenStatus({
      config: { booking: { mode: 'stay', workingHours: HOTEL_CHECKIN_HOURS } },
    });
    assert.equal(byMode.isLodging, true);
    assert.equal(byMode.defaultShowOpenStatus, false);
    assert.equal(byMode.showOpenStatus, false);
    assert.equal(byMode.explicit, undefined);

    const byType = bookingSlots.resolveShowOpenStatus({
      config: { booking: { workingHours: HOTEL_CHECKIN_HOURS } },
      tenantType: 'hotel',
    });
    assert.equal(byType.isLodging, true);
    assert.equal(byType.showOpenStatus, false);

    const byActivity = bookingSlots.resolveShowOpenStatus({
      config: { enabledActivities: ['hotels'] },
    });
    assert.equal(byActivity.isLodging, true);
    assert.equal(byActivity.showOpenStatus, false);

    const byKind = bookingSlots.resolveShowOpenStatus({
      config: {},
      storefrontKind: 'hotel',
    });
    assert.equal(byKind.isLodging, true);
    assert.equal(byKind.showOpenStatus, false);

    // Real almahrusa and rewaq defaults without any DB data changes
    const almahrusaRes = bookingSlots.resolveShowOpenStatus({
      config: almahrusaContent.applyAlmahrusaDefaults({}),
      tenantType: 'hotel',
      storefrontKind: 'hotel',
    });
    assert.equal(almahrusaRes.isLodging, true);
    assert.equal(almahrusaRes.showOpenStatus, false);

    const rewaqRes = bookingSlots.resolveShowOpenStatus({
      config: rewaqContent.applyRewaqDefaults({}),
      tenantType: 'hotel',
      storefrontKind: 'hotel',
    });
    assert.equal(rewaqRes.isLodging, true);
    assert.equal(rewaqRes.showOpenStatus, false);
  });

  it('defaults ON for non-lodging tenants including Rewa (salon / multi-activity resort with real weekly hours)', () => {
    const salon = bookingSlots.resolveShowOpenStatus({
      config: { enabledActivities: ['barber-salon'], booking: { workingHours: ASL_HOURS } },
      tenantType: 'salon',
      storefrontKind: 'salon',
    });
    assert.equal(salon.isLodging, false);
    assert.equal(salon.defaultShowOpenStatus, true);
    assert.equal(salon.showOpenStatus, true);

    const asl = bookingSlots.resolveShowOpenStatus({
      config: { booking: { workingHours: ASL_HOURS } },
      tenantType: 'other',
      storefrontKind: 'generic',
    });
    assert.equal(asl.isLodging, false);
    assert.equal(asl.showOpenStatus, true);

    // Rewa in production (type = 'salon', enabledActivities includes 'hotels' as one of 6 departments)
    const rewaProd = bookingSlots.resolveShowOpenStatus({
      config: {
        ...rewaContent.applyRewaDefaults({}),
        booking: { workingHours: REWA_HOURS },
      },
      tenantType: 'salon',
      storefrontKind: 'generic',
    });
    assert.equal(rewaProd.isLodging, false, 'Rewa must NOT be classified as lodging');
    assert.equal(rewaProd.showOpenStatus, true, 'Rewa must keep its open/closed badge by default');

    // Rewa even with seed/other type and no storefrontKind
    const rewaSeed = bookingSlots.resolveShowOpenStatus({
      config: rewaContent.applyRewaDefaults({}),
      tenantType: 'other',
    });
    assert.equal(rewaSeed.isLodging, false, 'Rewa seed must NOT be classified as lodging');
    assert.equal(rewaSeed.showOpenStatus, true);
  });

  it('always respects explicit true / false overrides regardless of tenant type', () => {
    const hotelExplicitOn = bookingSlots.resolveShowOpenStatus({
      config: {
        ...almahrusaContent.applyAlmahrusaDefaults({}),
        booking: { enabled: true, mode: 'stay', workingHours: HOTEL_CHECKIN_HOURS, showOpenStatus: true },
      },
      tenantType: 'hotel',
      storefrontKind: 'hotel',
    });
    assert.equal(hotelExplicitOn.isLodging, true);
    assert.equal(hotelExplicitOn.explicit, true);
    assert.equal(hotelExplicitOn.showOpenStatus, true);

    const hotelExplicitOff = bookingSlots.resolveShowOpenStatus({
      config: {
        booking: { mode: 'stay', showOpenStatus: false },
      },
    });
    assert.equal(hotelExplicitOff.showOpenStatus, false);

    const salonExplicitOff = bookingSlots.resolveShowOpenStatus({
      config: {
        enabledActivities: ['barber-salon'],
        booking: { workingHours: ASL_HOURS, showOpenStatus: false },
      },
      tenantType: 'salon',
      storefrontKind: 'salon',
    });
    assert.equal(salonExplicitOff.isLodging, false);
    assert.equal(salonExplicitOff.explicit, false);
    assert.equal(salonExplicitOff.showOpenStatus, false);

    const salonExplicitOn = bookingSlots.resolveShowOpenStatus({
      config: {
        enabledActivities: ['barber-salon'],
        booking: { workingHours: ASL_HOURS, showOpenStatus: true },
      },
      tenantType: 'salon',
    });
    assert.equal(salonExplicitOn.showOpenStatus, true);
  });

  it('exposes resolved contactExtras.isLodging and contactExtras.showOpenStatus via publicContactFromConfig and catalog', async () => {
    const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
      '@/lib/mken/almahrusa-content': almahrusaContent,
      '@/lib/mken/rewaq-content': rewaqContent,
      '@/lib/mken/rewa-content': rewaContent,
      '@/lib/mken/tenant-host': { isPlatformHostname: () => true },
      '@/lib/mken/settings': {
        EMAIL_TYPES: [],
        SOCIAL_PLATFORMS: [],
        buildSocialUrl: () => '',
        resolveSettings: () => ({
          emails: {},
          social: {},
          serviceArea: { enabled: false, center: { lat: 0, lng: 0 }, city: '' },
        }),
      },
      '@/lib/mken/tenant': {
        ensureTenantRow: async () => ({ row: null }),
        writeTenantConfig: async () => ({ row: null }),
      },
    });

    const almahrusaContact = pagesMod.publicContactFromConfig(
      almahrusaContent.applyAlmahrusaDefaults({}),
      { tenantType: 'hotel', storefrontKind: 'hotel' }
    );
    assert.equal(almahrusaContact.isLodging, true);
    assert.equal(almahrusaContact.showOpenStatus, false);

    const almahrusaForcedOn = pagesMod.publicContactFromConfig(
      almahrusaContent.applyAlmahrusaDefaults({ booking: { showOpenStatus: true } }),
      { tenantType: 'hotel', storefrontKind: 'hotel' }
    );
    assert.equal(almahrusaForcedOn.isLodging, true);
    assert.equal(almahrusaForcedOn.showOpenStatus, true);

    const rewaContact = pagesMod.publicContactFromConfig(
      { ...rewaContent.applyRewaDefaults({}), booking: { workingHours: REWA_HOURS } },
      { tenantType: 'salon', storefrontKind: 'generic' }
    );
    assert.equal(rewaContact.isLodging, false);
    assert.equal(rewaContact.showOpenStatus, true);
  });
});

describe('2. Storefront badge visibility & lodging check-in hours display', () => {
  function renderLocation(storefrontCtx, locale = 'ar') {
    const mod = loadTs('mkn-theme/src/components/storefront/TenantLocationSection.tsx', {
      'lucide-react': iconProxy,
      '@/components/storefront/Reveal': {
        Reveal: ({ children, className }) => React.createElement('div', { className }, children),
      },
      '@/lib/mken/storefront-reveal': { REVEAL_STAGGER: 0 },
      '@/components/storefront/StorefrontFrame': {
        useStorefront: () => storefrontCtx,
      },
      '@/lib/mken/wa-click': {
        buildWhatsappClickUrl: () => '',
        openWhatsappClick: () => {},
      },
      '@/context/LanguageContext': {
        useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
      },
    });
    return ReactDOMServer.renderToStaticMarkup(React.createElement(mod.TenantLocationSection, {}));
  }

  function renderContactPage(storefrontCtx, locale = 'ar') {
    const mod = loadTs('mkn-theme/src/components/storefront/StorefrontSitePage.tsx', {
      'next/link': {
        __esModule: true,
        default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
      },
      'lucide-react': iconProxy,
      '@/components/storefront/StorefrontFrame': {
        useStorefront: () => storefrontCtx,
        StorefrontSocialLinks: () => null,
      },
      '@/components/social/NeonSocialIcons': {
        WhatsappCta: () => null,
      },
      '@/lib/mken/wa-click': {
        buildContactWhatsappText: () => '',
        buildWhatsappClickUrl: () => '',
        openWhatsappClick: () => {},
      },
      '@/lib/mken/pages': {
        defaultProcessSteps: () => [],
        resolvePageLabel: (_, id) => id,
      },
      '@/context/LanguageContext': {
        useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
      },
    });
    return ReactDOMServer.renderToStaticMarkup(
      React.createElement(mod.StorefrontSitePage, { page: 'contact' })
    );
  }

  function baseStorefront(overrides = {}) {
    return {
      slug: 'almahrusa',
      pathname: '/subscriber/almahrusa',
      storeClient: {
        slug: 'almahrusa',
        name: 'المحروسة للشقق المفروشة',
        type: 'hotel',
        location: 'المدينة المنورة',
        phone: '0554453287',
        whatsapp: '966554453287',
        locationConfig: {
          mode: 'single',
          primaryLocation: {
            name: 'المحروسة للشقق المفروشة',
            city: 'المدينة المنورة',
            district: 'الجماوات',
            address: 'شداد بن عارض، المدينة المنورة',
            workingHours: 'مكتب الاستقبال متاح 24 ساعة',
            isOpen: true,
          },
          branches: [],
          coverageRegions: ['المدينة المنورة'],
        },
      },
      catalog: { kind: 'hotel', featuredActivity: 'hotels', activities: [], services: [] },
      appearance: null,
      pages: {
        enabled: { home: true, about: true, services: true, work: true, contact: true },
        labels: { home: '', about: '', services: '', work: '', contact: '' },
        home: { heroStyle: 'card', headerSize: 'default', heroVideoUrl: '', heroPosterUrl: '', heroVideoMobileUrl: '', ctaLabel: '', ctaHref: '', featuredServiceIds: [], stats: [], partners: [] },
        about: { story: '', vision: '', mission: '', values: [], team: [], credentials: [] },
        services: { processSteps: [], showPrices: true },
        work: { gallery: [], cases: [], testimonials: [] },
        contact: {
          formEnabled: true,
          mapEnabled: false,
          hoursNote: 'تسجيل الوصول من 16:00 حتى 23:30 — المغادرة حتى 12:00.',
        },
      },
      contactExtras: {
        emails: [],
        social: [],
        hoursStart: '16:00',
        hoursEnd: '23:30',
        workingHours: HOTEL_CHECKIN_HOURS,
        isLodging: true,
        showOpenStatus: false,
        map: null,
      },
      tenantTranslations: undefined,
      kind: 'hotel',
      isSalon: false,
      isHotel: true,
      isCommerce: false,
      accentColor: '#6B2D91',
      servicesNavLabel: 'خيارات الإقامة',
      currentServices: [],
      storeInfo: {
        name: 'المحروسة للشقق المفروشة',
        tagline: '',
        subtitle: '',
        location: 'المدينة المنورة',
        phone: '0554453287',
        whatsapp: '966554453287',
        rating: '',
        reviewsCount: '',
        heroImage: '',
        logo: '',
        demoNotice: '',
      },
      href: () => '/',
      whatsappHref: '',
      openBooking: () => {},
      ...overrides,
    };
  }

  it('hides open/closed badge and replaces generated rows with hoursNote for lodging tenants in TenantLocationSection', () => {
    const htmlAr = renderLocation(baseStorefront(), 'ar');
    assert.equal(htmlAr.includes('مفتوح الآن'), false, 'must hide Open Now badge for lodging when off');
    assert.equal(htmlAr.includes('مغلق الآن'), false, 'must hide Closed Now badge for lodging when off');
    assert.ok(htmlAr.includes('وقت تسجيل الوصول'), 'must use Check-in time heading for lodging');
    assert.equal(htmlAr.includes('أوقات العمل واستقبال العملاء'), false, 'must not show opening hours heading for lodging');
    assert.ok(
      htmlAr.includes('تسجيل الوصول من 16:00 حتى 23:30 — المغادرة حتى 12:00.'),
      'must render hoursNote instead of generated rows'
    );
    assert.equal(htmlAr.includes('يومياً'), false, 'must not render generated Daily row when hoursNote is set');
  });

  it('shows check-in heading with rows when lodging tenant has no hoursNote (AR and EN)', () => {
    const ctx = baseStorefront();
    ctx.pages.contact.hoursNote = '';

    const htmlAr = renderLocation(ctx, 'ar');
    assert.equal(htmlAr.includes('مفتوح الآن'), false);
    assert.equal(htmlAr.includes('مغلق الآن'), false);
    assert.ok(htmlAr.includes('وقت تسجيل الوصول'));
    assert.equal(htmlAr.includes('أوقات العمل واستقبال العملاء'), false);
    assert.ok(htmlAr.includes('يومياً'));

    const htmlEn = renderLocation(ctx, 'en');
    assert.equal(htmlEn.includes('Open Now'), false);
    assert.equal(htmlEn.includes('Closed Now'), false);
    assert.ok(htmlEn.includes('Check-in time'));
    assert.equal(htmlEn.includes('Working &amp; Reception Hours'), false);
    assert.ok(htmlEn.includes('Daily'));
  });

  it('shows badge when explicitly enabled on a lodging tenant, and hides badge when explicitly disabled on non-lodging', () => {
    const hotelForcedOn = baseStorefront();
    hotelForcedOn.contactExtras.showOpenStatus = true;
    const htmlHotelOn = renderLocation(hotelForcedOn, 'ar');
    assert.ok(
      htmlHotelOn.includes('مفتوح الآن') || htmlHotelOn.includes('مغلق الآن'),
      'explicit true must render the live badge even for lodging'
    );

    const rewaCtx = baseStorefront({
      slug: 'rewa',
      kind: 'generic',
      isHotel: false,
      storeClient: {
        slug: 'rewa',
        name: 'منتجع رواء',
        type: 'salon',
        location: 'المدينة المنورة',
        phone: '0148462524',
        whatsapp: '966148462524',
      },
      contactExtras: {
        emails: [],
        social: [],
        hoursStart: '08:00',
        hoursEnd: '22:00',
        workingHours: REWA_HOURS,
        isLodging: false,
        showOpenStatus: true,
        map: null,
      },
    });
    const htmlRewaOn = renderLocation(rewaCtx, 'ar');
    assert.ok(
      htmlRewaOn.includes('مفتوح الآن') || htmlRewaOn.includes('مغلق الآن'),
      'Rewa keeps its live open/closed badge by default'
    );
    assert.ok(htmlRewaOn.includes('أوقات العمل واستقبال العملاء'));
    assert.equal(htmlRewaOn.includes('وقت تسجيل الوصول'), false);

    // Non-lodging explicitly turned OFF
    const rewaOff = { ...rewaCtx, contactExtras: { ...rewaCtx.contactExtras, showOpenStatus: false } };
    const htmlRewaOff = renderLocation(rewaOff, 'ar');
    assert.equal(htmlRewaOff.includes('مفتوح الآن'), false);
    assert.equal(htmlRewaOff.includes('مغلق الآن'), false);
    assert.ok(htmlRewaOff.includes('أوقات العمل واستقبال العملاء'));
  });

  it('applies lodging check-in label and hoursNote replacement in StorefrontSitePage ContactBody while leaving non-lodging unchanged', () => {
    // Lodging WITH hoursNote
    const lodgingWithNoteAr = renderContactPage(baseStorefront(), 'ar');
    assert.ok(lodgingWithNoteAr.includes('وقت تسجيل الوصول:'));
    assert.ok(lodgingWithNoteAr.includes('تسجيل الوصول من 16:00 حتى 23:30 — المغادرة حتى 12:00.'));
    assert.equal(lodgingWithNoteAr.includes('ساعات العمل:'), false);
    assert.equal(lodgingWithNoteAr.includes('يومياً'), false);

    // Lodging WITHOUT hoursNote
    const ctxNoNote = baseStorefront();
    ctxNoNote.pages.contact.hoursNote = '';
    const lodgingNoNoteAr = renderContactPage(ctxNoNote, 'ar');
    assert.ok(lodgingNoNoteAr.includes('وقت تسجيل الوصول'));
    assert.equal(lodgingNoNoteAr.includes('ساعات العمل:'), false);
    assert.ok(lodgingNoNoteAr.includes('يومياً'));

    const lodgingNoNoteEn = renderContactPage(ctxNoNote, 'en');
    assert.ok(lodgingNoNoteEn.includes('Check-in time'));
    assert.equal(lodgingNoNoteEn.includes('Business Hours:'), false);
    assert.ok(lodgingNoNoteEn.includes('Daily'));

    // Non-lodging without hoursNote remains unchanged
    const nonLodging = baseStorefront({
      kind: 'salon',
      isHotel: false,
      isSalon: true,
      storeClient: { slug: 'asl', name: 'أصل', type: 'salon', location: 'الرياض' },
      contactExtras: {
        emails: [],
        social: [],
        hoursStart: '',
        hoursEnd: '',
        workingHours: ASL_HOURS,
        isLodging: false,
        showOpenStatus: true,
        map: null,
      },
    });
    nonLodging.pages.contact.hoursNote = '';
    const nonLodgingAr = renderContactPage(nonLodging, 'ar');
    assert.ok(nonLodgingAr.includes('ساعات العمل:'));
    assert.equal(nonLodgingAr.includes('وقت تسجيل الوصول'), false);
  });
});

describe('3. Dashboard toggle UI, settings validation, and booking key preservation', () => {
  it('renders the WorkingHoursEditor toggle with exact Arabic and English labels, effective state, and lodging hint', () => {
    const renderEditor = (props, locale) => {
      const mod = loadTs('mkn-theme/src/components/admin/WorkingHoursEditor.tsx', {
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
        },
      });
      return ReactDOMServer.renderToStaticMarkup(React.createElement(mod.WorkingHoursEditor, props));
    };

    const arLodgingDefault = renderEditor(
      {
        value: HOTEL_CHECKIN_HOURS,
        onChange: () => {},
        showOpenStatus: undefined,
        effectiveShowOpenStatus: false,
        isLodging: true,
        onShowOpenStatusChange: () => {},
      },
      'ar'
    );
    assert.ok(
      arLodgingDefault.includes('إظهار حالة «مفتوح الآن / مغلق الآن» في الموقع'),
      'must render exact required Arabic label'
    );
    assert.ok(arLodgingDefault.includes('متوقف (افتراضي للإيواء)'));
    assert.ok(arLodgingDefault.includes('تسجيل الوصول'));
    assert.ok(arLodgingDefault.includes('aria-checked="false"'));

    const enLodgingDefault = renderEditor(
      {
        value: HOTEL_CHECKIN_HOURS,
        onChange: () => {},
        showOpenStatus: undefined,
        effectiveShowOpenStatus: false,
        isLodging: true,
        onShowOpenStatusChange: () => {},
      },
      'en'
    );
    assert.ok(
      enLodgingDefault.includes('Show the “Open now / Closed now” status on the website'),
      'must render exact required English label'
    );
    assert.ok(enLodgingDefault.includes('Off (default for lodging)'));
    assert.ok(enLodgingDefault.includes('check-in'));

    const enExplicitOverride = renderEditor(
      {
        value: HOTEL_CHECKIN_HOURS,
        onChange: () => {},
        showOpenStatus: true,
        effectiveShowOpenStatus: true,
        isLodging: true,
        onShowOpenStatusChange: () => {},
      },
      'en'
    );
    assert.ok(enExplicitOverride.includes('aria-checked="true"'));
    assert.ok(enExplicitOverride.includes('Reset to default'));
  });

  it('validates bookingShowOpenStatus strictly and preserves other booking keys when saving or resetting', async () => {
    const storedConfigs = {
      almahrusa: {
        tenant_slug: 'almahrusa',
        type: 'hotel',
        config_data: {
          brand: { name: 'المحروسة للشقق المفروشة' },
          booking: {
            enabled: true,
            mode: 'stay',
            workingHours: { start: '16:00', end: '23:30' },
          },
        },
      },
    };

    const settingsMod = loadTs('mkn-theme/src/lib/mken/settings.ts', {
      '@/lib/mken/tenant': {
        ensureTenantRow: async (slug) => ({ row: storedConfigs[slug] }),
        mergeIntoConfig: (c) => c,
        writeTenantConfig: async (slug, config) => {
          storedConfigs[slug] = { ...storedConfigs[slug], config_data: config };
          return { row: storedConfigs[slug] };
        },
      },
    });

    // Validation: accept booleans, null, undefined; reject all non-boolean/non-null values
    assert.equal(settingsMod.validateSettings({ bookingShowOpenStatus: true }), null);
    assert.equal(settingsMod.validateSettings({ bookingShowOpenStatus: false }), null);
    assert.equal(settingsMod.validateSettings({ bookingShowOpenStatus: null }), null);
    assert.equal(settingsMod.validateSettings({ bookingShowOpenStatus: undefined }), null);

    for (const bad of ['true', 'false', '', 1, 0, {}, []]) {
      const err = settingsMod.validateSettings({ bookingShowOpenStatus: bad });
      assert.equal(typeof err, 'string', `must reject invalid bookingShowOpenStatus: ${JSON.stringify(bad)}`);
    }

    // Default read for almahrusa -> OFF
    const initial = await settingsMod.fetchTenantSettings('almahrusa');
    assert.equal(initial.settings.isLodging, true);
    assert.equal(initial.settings.bookingShowOpenStatus, undefined);
    assert.equal(initial.settings.effectiveShowOpenStatus, false);

    // Save explicit true -> preserves mode, enabled, workingHours
    const afterOn = await settingsMod.updateTenantSettings('almahrusa', {
      bookingShowOpenStatus: true,
    });
    assert.equal(afterOn.settings.bookingShowOpenStatus, true);
    assert.equal(afterOn.settings.effectiveShowOpenStatus, true);
    assert.equal(storedConfigs.almahrusa.config_data.booking.showOpenStatus, true);
    assert.equal(storedConfigs.almahrusa.config_data.booking.mode, 'stay');
    assert.equal(storedConfigs.almahrusa.config_data.booking.enabled, true);
    assert.deepEqual(storedConfigs.almahrusa.config_data.booking.workingHours, {
      start: '16:00',
      end: '23:30',
    });

    // Updating workingHours alone must preserve showOpenStatus
    await settingsMod.updateTenantSettings('almahrusa', {
      bookingWorkingHours: { start: '15:00', end: '23:00' },
    });
    assert.equal(storedConfigs.almahrusa.config_data.booking.showOpenStatus, true);
    assert.equal(storedConfigs.almahrusa.config_data.booking.mode, 'stay');
    assert.equal(storedConfigs.almahrusa.config_data.booking.enabled, true);

    // Save null -> resets to default (deletes key) while preserving mode, enabled, workingHours
    const afterReset = await settingsMod.updateTenantSettings('almahrusa', {
      bookingShowOpenStatus: null,
    });
    assert.equal(afterReset.settings.bookingShowOpenStatus, undefined);
    assert.equal(afterReset.settings.effectiveShowOpenStatus, false);
    assert.equal(
      Object.prototype.hasOwnProperty.call(storedConfigs.almahrusa.config_data.booking, 'showOpenStatus'),
      false
    );
    assert.equal(storedConfigs.almahrusa.config_data.booking.mode, 'stay');
    assert.equal(storedConfigs.almahrusa.config_data.booking.enabled, true);
    assert.deepEqual(storedConfigs.almahrusa.config_data.booking.workingHours, {
      start: '15:00',
      end: '23:00',
    });
  });

  it('rejects non-boolean bookingShowOpenStatus at PUT /api/settings even alongside other valid fields', async () => {
    let savedUpdate = null;
    const settingsMod = loadTs('mkn-theme/src/lib/mken/settings.ts', {
      '@/lib/mken/tenant': {
        ensureTenantRow: async () => ({ row: { tenant_slug: 'almahrusa', type: 'hotel', config_data: {} } }),
        mergeIntoConfig: (c) => c,
        writeTenantConfig: async (slug, config) => ({ row: { tenant_slug: slug, type: 'hotel', config_data: config } }),
      },
    });

    const routeMod = loadTs('mkn-theme/src/app/api/settings/route.ts', {
      'next/server': {
        NextResponse: {
          json: (body, init = {}) => ({ status: init.status || 200, body }),
        },
      },
      '@/lib/auth/scope': {
        resolveTenantScope: async () => ({ slug: 'almahrusa' }),
      },
      '@/lib/mken/settings': {
        ...settingsMod,
        updateTenantSettings: async (slug, update) => {
          savedUpdate = update;
          return { settings: { effectiveShowOpenStatus: Boolean(update.bookingShowOpenStatus) } };
        },
      },
      '@/lib/i18n/server': {
        getRequestLocale: () => 'ar',
      },
    });

    const badRes = await routeMod.PUT(
      new Request('http://localhost/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '0554453287', bookingShowOpenStatus: 'yes' }),
      })
    );
    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.success, false);
    assert.equal(savedUpdate, null);

    const okRes = await routeMod.PUT(
      new Request('http://localhost/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bookingShowOpenStatus: true }),
      })
    );
    assert.equal(okRes.status, 200);
    assert.equal(savedUpdate.bookingShowOpenStatus, true);

    const resetRes = await routeMod.PUT(
      new Request('http://localhost/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bookingShowOpenStatus: null }),
      })
    );
    assert.equal(resetRes.status, 200);
    assert.equal(savedUpdate.bookingShowOpenStatus, null);
  });
});

describe('4. Booking enforcement, listOpenSlots, and client slot lists for lodging vs non-lodging', () => {
  function makeMockDb(existingAppointments = []) {
    const inserted = [];
    const buildQuery = (table) => {
      const filters = {};
      const q = {
        select() { return q; },
        eq(col, val) { filters[col] = val; return q; },
        in(col, vals) { filters[col] = vals; return q; },
        like(col, pat) { filters[col] = pat; return q; },
        neq() { return q; },
        maybeSingle: async () => ({ data: null, error: null }),
        insert(row) {
          inserted.push(row);
          return {
            select() {
              return {
                single: async () => ({ data: row, error: null }),
              };
            },
          };
        },
        then(resolve, reject) {
          if (table === 'mken_appointments') {
            const rows = existingAppointments.filter(
              (a) =>
                (!filters.tenant_slug || a.tenant_slug === filters.tenant_slug) &&
                (!filters.date || a.date === filters.date)
            );
            return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return q;
    };
    return {
      inserted,
      from: (table) => buildQuery(table),
    };
  }

  it('skips working-hours rejection in createPublicAppointment for lodging tenants while keeping non-lodging enforcement intact', async () => {
    const tenantRows = {
      almahrusa: {
        tenant_slug: 'almahrusa',
        type: 'hotel',
        config_data: {
          booking: { enabled: true, mode: 'stay', workingHours: HOTEL_CHECKIN_HOURS },
          enabledActivities: ['hotels'],
        },
      },
      'custom-hotel-by-type': {
        tenant_slug: 'custom-hotel-by-type',
        type: 'hotel',
        config_data: {
          booking: { workingHours: ASL_HOURS }, // even Friday closed must be skipped for lodging
        },
      },
      'custom-hotel-by-activity': {
        tenant_slug: 'custom-hotel-by-activity',
        config_data: {
          enabledActivities: ['hotels'],
          booking: { workingHours: HOTEL_CHECKIN_HOURS },
        },
      },
      asl: {
        tenant_slug: 'asl',
        type: 'other',
        config_data: {
          enabledActivities: ['barber-salon'],
          booking: { workingHours: ASL_HOURS },
        },
      },
      rewa: {
        tenant_slug: 'rewa',
        type: 'salon',
        config_data: {
          ...rewaContent.applyRewaDefaults({}),
          booking: { workingHours: REWA_HOURS },
        },
      },
    };

    const db = makeMockDb();
    const appointmentsMod = loadTs('mkn-theme/src/lib/mken/appointments.ts', {
      '@/lib/mken/tenant': {
        fetchTenantRow: async (slug) => tenantRows[slug] || null,
        getServiceRoleDb: () => db,
        getTenantDb: () => db,
      },
      '@/lib/mken/slots': {
        isSlotFree: async () => true,
      },
      '@/lib/mken/customer-directory': {
        upsertCustomerFromBooking: async () => {},
      },
      '@/lib/mken/google-contacts': {
        notifyCustomerContacts: () => {},
      },
    });

    // Use dates within allowed window relative to current UTC date: pick upcoming Friday & Tuesday
    const nextWeekdayIso = (targetDay) => {
      const d = new Date();
      d.setUTCHours(12, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() + 1);
      while (d.getUTCDay() !== targetDay) d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    };
    const nextFriday = nextWeekdayIso(5);
    const nextTuesday = nextWeekdayIso(2);

    // 1. almahrusa booking at 10:00 (before 16:00 check-in window) on Friday -> ALLOWED
    const almahrusaBooking = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'almahrusa',
      customerName: 'ضيف المحروسة',
      phone: '0551112233',
      date: nextFriday,
      time: '10:00',
    });
    assert.equal(almahrusaBooking.error, undefined);
    assert.ok(almahrusaBooking.appointment);

    // 2. Lodging detected by DB row type='hotel' -> ALLOWED even on Friday
    const byTypeBooking = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'custom-hotel-by-type',
      customerName: 'ضيف فندق',
      phone: '0551112234',
      date: nextFriday,
      time: '10:00',
    });
    assert.equal(byTypeBooking.error, undefined);
    assert.ok(byTypeBooking.appointment);

    // 3. Lodging detected by enabledActivities=['hotels'] -> ALLOWED at 09:00
    const byActBooking = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'custom-hotel-by-activity',
      customerName: 'ضيف شقق',
      phone: '0551112235',
      date: nextFriday,
      time: '09:00',
    });
    assert.equal(byActBooking.error, undefined);
    assert.ok(byActBooking.appointment);

    // 4. Non-lodging Asl on Friday (closed) -> REJECTED
    const aslFri = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'asl',
      customerName: 'عميل أصل',
      phone: '0551112236',
      date: nextFriday,
      time: '10:00',
    });
    assert.equal(aslFri.appointment, undefined);
    assert.ok(aslFri.error && aslFri.error.includes('مغلقة'));

    // 5. Non-lodging Asl on Tuesday at 10:00 -> ALLOWED
    const aslTue = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'asl',
      customerName: 'عميل أصل',
      phone: '0551112237',
      date: nextTuesday,
      time: '10:00',
    });
    assert.equal(aslTue.error, undefined);
    assert.ok(aslTue.appointment);

    // 6. Non-lodging Rewa on Friday and during midday break (15:00) -> REJECTED
    const rewaFri = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'rewa',
      customerName: 'عميل رواء',
      phone: '0551112238',
      date: nextFriday,
      time: '10:00',
    });
    assert.equal(rewaFri.appointment, undefined);
    assert.ok(rewaFri.error);

    const rewaBreak = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'rewa',
      customerName: 'عميل رواء',
      phone: '0551112239',
      date: nextTuesday,
      time: '15:00',
    });
    assert.equal(rewaBreak.appointment, undefined);
    assert.ok(rewaBreak.error);

    // 7. Rewa during open Tuesday shift (10:00) -> ALLOWED
    const rewaOpen = await appointmentsMod.createPublicAppointment({
      tenantSlug: 'rewa',
      customerName: 'عميل رواء',
      phone: '0551112240',
      date: nextTuesday,
      time: '10:00',
    });
    assert.equal(rewaOpen.error, undefined);
    assert.ok(rewaOpen.appointment);
  });

  it('keeps listOpenSlots unrestricted by check-in window for lodging while preserving closed-day filtering for non-lodging', async () => {
    const tenantRows = {
      almahrusa: {
        tenant_slug: 'almahrusa',
        type: 'hotel',
        config_data: {
          booking: { enabled: true, mode: 'stay', workingHours: HOTEL_CHECKIN_HOURS },
          enabledActivities: ['hotels'],
        },
      },
      'hotel-with-closed-fri': {
        tenant_slug: 'hotel-with-closed-fri',
        type: 'hotel',
        config_data: {
          booking: { mode: 'stay', workingHours: ASL_HOURS },
        },
      },
      asl: {
        tenant_slug: 'asl',
        type: 'other',
        config_data: {
          booking: { workingHours: ASL_HOURS },
        },
      },
    };

    const db = makeMockDb([{ tenant_slug: 'almahrusa', date: '2026-12-25', time: '09:30:00' }]);
    const slotsMod = loadTs('mkn-theme/src/lib/mken/slots.ts', {
      '@/lib/mken/tenant': {
        fetchTenantRow: async (slug) => tenantRows[slug] || null,
        getServiceRoleDb: () => db,
      },
    });

    // almahrusa on Friday: NOT restricted to 16:00-23:30, starts at 09:00, excludes booked 09:30
    const almahrusaSlots = await slotsMod.listOpenSlots({ tenantSlug: 'almahrusa', date: '2026-12-25' });
    assert.ok(almahrusaSlots.includes('09:00'), 'lodging slots must include morning times (not restricted to check-in)');
    assert.equal(almahrusaSlots.includes('09:30'), false, 'already booked slot must still be excluded');
    assert.ok(almahrusaSlots.includes('16:00'));

    // Lodging with closed Friday rule: still returns default open slots
    const hotelFriSlots = await slotsMod.listOpenSlots({
      tenantSlug: 'hotel-with-closed-fri',
      date: '2026-12-25',
    });
    assert.ok(hotelFriSlots.length > 0, 'lodging must never show closed day in listOpenSlots');
    assert.ok(hotelFriSlots.includes('09:00'));

    // Non-lodging Asl on Friday (closed): still returns []
    const aslFriSlots = await slotsMod.listOpenSlots({ tenantSlug: 'asl', date: '2026-12-25' });
    assert.deepEqual(aslFriSlots, []);
  });

  it('keeps client-side booking modal and /book slot lists open for lodging without closed-day or check-in restriction', () => {
    const lodgingFromCheckin = bookingSlots.buildBookingSlotsForDate(
      HOTEL_CHECKIN_HOURS,
      '2026-12-25',
      60,
      'ar',
      { isLodging: true }
    );
    assert.equal(lodgingFromCheckin.closed, false);
    assert.equal(lodgingFromCheckin.usingDefault, true);
    assert.equal(lodgingFromCheckin.slots[0].value, '09:00');
    assert.ok(lodgingFromCheckin.slots.some((s) => s.value === '16:00'));

    const lodgingFromClosedFri = bookingSlots.buildBookingSlotsForDate(
      ASL_HOURS,
      '2026-12-25',
      60,
      'en',
      { isLodging: true }
    );
    assert.equal(lodgingFromClosedFri.closed, false);
    assert.equal(lodgingFromClosedFri.usingDefault, true);
    assert.equal(lodgingFromClosedFri.slots[0].label, '09:00 AM');

    // Non-lodging Friday closed unchanged
    const nonLodgingFri = bookingSlots.buildBookingSlotsForDate(
      ASL_HOURS,
      '2026-12-25',
      60,
      'ar',
      { isLodging: false }
    );
    assert.equal(nonLodgingFri.closed, true);
    assert.deepEqual(nonLodgingFri.slots, []);

    // Verify StorefrontFrame.tsx and /book pass { isLodging } to buildBookingSlotsForDate
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('buildBookingSlotsForDate(contactExtras.workingHours, bookingDate, 60, locale, { isLodging })'));
    const bookSrc =
      read('mkn-theme/src/app/book/page.tsx') +
      '\n' +
      read('mkn-theme/src/app/book/BookAppointmentClient.tsx');
    assert.ok(bookSrc.includes('buildBookingSlotsForDate(workingHours, selectedDate, 60, locale, {'));
    assert.ok(bookSrc.includes('isLodging'));
  });
});
