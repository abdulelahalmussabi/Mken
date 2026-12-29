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
  const fullPath = path.join(ROOT, rel);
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
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', path.join(base, 'index.ts')];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
    }
    if (id.startsWith('.')) {
      const base = path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', path.join(base, 'index.ts')];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (found) return loadTs(found, stubs, cache);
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
const dateDisplay = loadTs('mkn-theme/src/lib/i18n/date-display.ts');
const hero = loadTs('mkn-theme/src/lib/mken/hero-presentation.ts');
const bookingService = loadTs('mkn-theme/src/lib/mken/booking-service-selection.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');

const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
  '@/lib/mken/almahrusa-content': { applyAlmahrusaDefaults: (c) => c },
  '@/lib/mken/rewaq-content': { applyRewaqDefaults: (c) => c },
  '@/lib/mken/rewa-content': { applyRewaDefaults: (c) => c },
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

const SUN_THU_HOURS = {
  days: {
    sunday: [{ start: '09:00', end: '17:00' }],
    monday: [{ start: '09:00', end: '17:00' }],
    tuesday: [{ start: '09:00', end: '17:00' }],
    wednesday: [{ start: '09:00', end: '17:00' }],
    thursday: [{ start: '09:00', end: '17:00' }],
    friday: [],
    saturday: [],
  },
};

const HOTEL_HOURS = { start: '16:00', end: '23:30' };

const OVERNIGHT_HOURS = {
  days: {
    sunday: [{ start: '20:00', end: '02:00' }],
    monday: [{ start: '20:00', end: '02:00' }],
    tuesday: [{ start: '20:00', end: '02:00' }],
    wednesday: [{ start: '20:00', end: '02:00' }],
    thursday: [{ start: '20:00', end: '02:00' }],
    friday: [],
    saturday: [{ start: '20:00', end: '02:00' }],
  },
};

describe('1. Working Hours (booking-slots.ts + wiring)', () => {
  it('normalizes and validates working hours shapes', () => {
    assert.equal(bookingSlots.validateWorkingHours(REWA_HOURS), null);
    assert.equal(bookingSlots.validateWorkingHours(HOTEL_HOURS), null);
    assert.equal(bookingSlots.validateWorkingHours(OVERNIGHT_HOURS), null);
    assert.equal(bookingSlots.validateWorkingHours(null), null);

    assert.equal(typeof bookingSlots.validateWorkingHours({ start: '25:00', end: '22:00' }), 'string');
    assert.equal(typeof bookingSlots.validateWorkingHours({ start: '09:00', end: '09:00' }), 'string');
    assert.equal(
      typeof bookingSlots.validateWorkingHours({ days: { funday: [{ start: '09:00', end: '17:00' }] } }),
      'string'
    );
    assert.equal(
      typeof bookingSlots.validateWorkingHours({ days: { sunday: [{ start: '09:99', end: '17:00' }] } }),
      'string'
    );

    const normalized = bookingSlots.normalizeWorkingHours({
      days: {
        sunday: [{ start: '9:00', end: '17:00' }],
        friday: { closed: true },
      },
    });
    assert.deepEqual(normalized, {
      days: {
        sunday: [{ start: '09:00', end: '17:00' }],
        friday: [],
      },
    });
    assert.equal(bookingSlots.normalizeWorkingHours({}), undefined);
    assert.equal(bookingSlots.normalizeWorkingHours(null), undefined);
  });

  it('formats slot labels for ar and en locales', () => {
    assert.equal(bookingSlots.formatSlotLabel(9 * 60, 'ar'), '09:00 صباحاً');
    assert.equal(bookingSlots.formatSlotLabel(13 * 60, 'ar'), '01:00 ظهراً');
    assert.equal(bookingSlots.formatSlotLabel(16 * 60, 'ar'), '04:00 مساءً');
    assert.equal(bookingSlots.formatSlotLabel(9 * 60, 'en'), '09:00 AM');
    assert.equal(bookingSlots.formatSlotLabel(13 * 60, 'en'), '01:00 PM');
    assert.equal(bookingSlots.formatSlotLabel(0, 'en'), '12:00 AM');

    const enSlots = bookingSlots.buildBookingSlotsForDate(SUN_THU_HOURS, '2026-12-27', 60, 'en');
    assert.equal(enSlots.closed, false);
    assert.equal(enSlots.slots[0].value, '09:00');
    assert.equal(enSlots.slots[0].label, '09:00 AM');

    const defaultEn = bookingSlots.buildBookingSlotsForDate(null, '2026-12-27', 60, 'en');
    assert.equal(defaultEn.usingDefault, true);
    assert.equal(defaultEn.slots[0].label, '09:00 AM');
  });

  it('formats grouped working hours rows cleanly for Sun-Thu, Rewa split shifts, and Daily hotels', () => {
    const sunThuEn = bookingSlots.formatWorkingHoursRows(SUN_THU_HOURS, 'en');
    assert.deepEqual(sunThuEn, [
      { daysLabel: 'Sun – Thu', hoursLabel: '9:00 AM – 5:00 PM', closed: false },
      { daysLabel: 'Fri & Sat', hoursLabel: 'Closed', closed: true },
    ]);

    const sunThuAr = bookingSlots.formatWorkingHoursRows(SUN_THU_HOURS, 'ar');
    assert.deepEqual(sunThuAr, [
      { daysLabel: 'الأحد – الخميس', hoursLabel: '9:00 ص – 5:00 م', closed: false },
      { daysLabel: 'الجمعة والسبت', hoursLabel: 'مغلق', closed: true },
    ]);

    const rewaEn = bookingSlots.formatWorkingHoursRows(REWA_HOURS, 'en');
    assert.deepEqual(rewaEn, [
      { daysLabel: 'Sat – Wed', hoursLabel: '8:00 AM – 2:00 PM, 4:00 PM – 10:00 PM', closed: false },
      { daysLabel: 'Thu', hoursLabel: '8:00 AM – 2:00 PM, 4:00 PM – 8:00 PM', closed: false },
      { daysLabel: 'Fri', hoursLabel: 'Closed', closed: true },
    ]);

    const hotelEn = bookingSlots.formatWorkingHoursRows(HOTEL_HOURS, 'en');
    assert.deepEqual(hotelEn, [
      { daysLabel: 'Daily', hoursLabel: '4:00 PM – 11:30 PM', closed: false },
    ]);

    const hotelAr = bookingSlots.formatWorkingHoursRows(HOTEL_HOURS, 'ar');
    assert.deepEqual(hotelAr, [
      { daysLabel: 'يومياً', hoursLabel: '4:00 م – 11:30 م', closed: false },
    ]);

    assert.deepEqual(bookingSlots.formatWorkingHoursRows(null, 'ar'), []);
  });

  it('computes Asia/Riyadh open/closed status for open, midday split break, closed day, and overnight shift', () => {
    // Rewa Tuesday 2026-12-29 at 10:00 Riyadh (07:00 UTC) -> open, closes 14:00
    const openMorning = bookingSlots.getOpenStatusNow(REWA_HOURS, new Date('2026-12-29T07:00:00Z'));
    assert.equal(openMorning.isOpen, true);
    assert.equal(openMorning.closesAt, '14:00');
    assert.ok(openMorning.labelAr.includes('مفتوح الآن'));
    assert.ok(openMorning.labelEn.includes('Open Now'));

    // Rewa Tuesday 2026-12-29 at 15:00 Riyadh (12:00 UTC) -> closed during split break, opens 16:00
    const splitBreak = bookingSlots.getOpenStatusNow(REWA_HOURS, new Date('2026-12-29T12:00:00Z'));
    assert.equal(splitBreak.isOpen, false);
    assert.equal(splitBreak.opensAt, '16:00');
    assert.ok(splitBreak.labelEn.includes('4:00 PM'));

    // Rewa Friday 2026-12-25 at 11:00 Riyadh (08:00 UTC) -> closed all day, opens tomorrow 08:00
    const friClosed = bookingSlots.getOpenStatusNow(REWA_HOURS, new Date('2026-12-25T08:00:00Z'));
    assert.equal(friClosed.isOpen, false);
    assert.equal(friClosed.opensAt, '08:00');
    assert.ok(friClosed.labelAr.includes('مغلق الآن'));
    assert.ok(friClosed.labelEn.includes('Closed Now'));

    // Overnight shift (Thu 20:00 - 02:00, Fri closed): Friday 01:30 Riyadh (Thu 22:30 UTC) -> OPEN!
    const overnightOpen = bookingSlots.getOpenStatusNow(
      OVERNIGHT_HOURS,
      new Date('2026-12-24T22:30:00Z')
    );
    assert.equal(overnightOpen.isOpen, true);
    assert.equal(overnightOpen.closesAt, '02:00');

    // Friday 02:30 Riyadh (Thu 23:30 UTC) -> CLOSED after overnight shift ends
    const overnightClosed = bookingSlots.getOpenStatusNow(
      OVERNIGHT_HOURS,
      new Date('2026-12-24T23:30:00Z')
    );
    assert.equal(overnightClosed.isOpen, false);
  });

  it('enforces working hours via isDateTimeWithinWorkingHours', () => {
    // Unconfigured fallback always allows
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(null, '2026-12-25', '03:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours({}, '2026-12-25', '03:00').allowed, true);

    // Sun-Thu 9-5, Fri & Sat closed
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(SUN_THU_HOURS, '2026-12-25', '10:00').allowed, false); // Fri
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(SUN_THU_HOURS, '2026-12-26', '10:00').allowed, false); // Sat
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(SUN_THU_HOURS, '2026-12-27', '09:00').allowed, true);  // Sun
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(SUN_THU_HOURS, '2026-12-27', '17:00').allowed, false); // Closing boundary
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(SUN_THU_HOURS, '2026-12-27', '08:00').allowed, false); // Before open

    // Rewa split shifts (Thu 08:00-14:00 & 16:00-20:00, Fri closed)
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(REWA_HOURS, '2026-12-24', '13:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(REWA_HOURS, '2026-12-24', '15:00').allowed, false);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(REWA_HOURS, '2026-12-24', '19:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(REWA_HOURS, '2026-12-24', '21:00').allowed, false);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(REWA_HOURS, '2026-12-25', '10:00').allowed, false);

    // Hotel daily window (open every day 16:00 - 23:30)
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(HOTEL_HOURS, '2026-12-25', '18:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(HOTEL_HOURS, '2026-12-25', '10:00').allowed, false);

    // Overnight shift (20:00 - 02:00)
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(OVERNIGHT_HOURS, '2026-12-27', '22:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(OVERNIGHT_HOURS, '2026-12-27', '01:00').allowed, true);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(OVERNIGHT_HOURS, '2026-12-27', '02:00').allowed, false);
    assert.equal(bookingSlots.isDateTimeWithinWorkingHours(OVERNIGHT_HOURS, '2026-12-27', '14:00').allowed, false);
  });

  it('removes hardcoded fake hours & badge from TenantLocationSection and wires server enforcement', () => {
    const locSrc = read('mkn-theme/src/components/storefront/TenantLocationSection.tsx');
    assert.equal(locSrc.includes('ui.s1911'), false, 'must not render hardcoded Open Now • Closes 11:00 PM');
    assert.equal(locSrc.includes('ui.s0624'), false, 'must not render hardcoded Sat-Thu label');
    assert.equal(locSrc.includes('ui.s2107'), false, 'must not render hardcoded 9-11 hours');
    assert.equal(locSrc.includes('ui.s0560'), false, 'must not render hardcoded Friday label');
    assert.equal(locSrc.includes('ui.s2106'), false, 'must not render hardcoded Friday hours');
    assert.ok(locSrc.includes('formatWorkingHoursRows'));
    assert.ok(locSrc.includes('getOpenStatusNow'));

    const apptSrc = read('mkn-theme/src/lib/mken/appointments.ts');
    assert.ok(apptSrc.includes('isDateTimeWithinWorkingHours'));

    const slotsSrc = read('mkn-theme/src/lib/mken/slots.ts');
    assert.ok(slotsSrc.includes('buildBookingSlotsForDate'));
  });
});

describe('2. Date Field (formatLocalizedGregorianDate + LocalizedDateInput)', () => {
  it('formats Gregorian dates with Western digits for ar and en, handling empty/invalid safely', () => {
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-12-29', 'ar'), '29 ديسمبر 2026');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-01-05', 'ar'), '5 يناير 2026');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-12-29', 'en'), 'Dec 29, 2026');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-01-05', 'en'), 'Jan 5, 2026');

    assert.equal(/[\u0660-\u0669]/.test(dateDisplay.formatLocalizedGregorianDate('2026-12-29', 'ar')), false);

    assert.equal(dateDisplay.formatLocalizedGregorianDate('', 'ar'), '');
    assert.equal(dateDisplay.formatLocalizedGregorianDate(null, 'ar'), '');
    assert.equal(dateDisplay.formatLocalizedGregorianDate(undefined, 'en'), '');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-02-30', 'ar'), '');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('2026-13-01', 'en'), '');
    assert.equal(dateDisplay.formatLocalizedGregorianDate('invalid', 'ar'), '');
  });

  it('renders LocalizedDateInput with localized placeholder, formatted date, and native overlay input', () => {
    const loadInput = (locale) =>
      loadTs('mkn-theme/src/components/ui/LocalizedDateInput.tsx', {
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
        },
        'lucide-react': {
          Calendar: (props) => React.createElement('svg', { 'data-icon': 'calendar', ...props }),
        },
      });

    const { LocalizedDateInput: DateInputAr } = loadInput('ar');
    const emptyArHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DateInputAr, { id: 'd1', value: '', onChange: () => {}, required: true })
    );
    assert.ok(emptyArHtml.includes('اختر التاريخ'));
    assert.ok(emptyArHtml.includes('type="date"'));
    assert.ok(emptyArHtml.includes('opacity-0'));
    assert.ok(emptyArHtml.includes('required'));

    const filledArHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DateInputAr, { id: 'd2', value: '2026-12-29', onChange: () => {} })
    );
    assert.ok(filledArHtml.includes('29 ديسمبر 2026'));

    const { LocalizedDateInput: DateInputEn } = loadInput('en');
    const emptyEnHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DateInputEn, { value: '', onChange: () => {} })
    );
    assert.ok(emptyEnHtml.includes('Select date'));

    const filledEnHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DateInputEn, { value: '2026-12-29', onChange: () => {} })
    );
    assert.ok(filledEnHtml.includes('Dec 29, 2026'));
  });
});

describe('3. Header Size (default unchanged, opt-in large Mockup A)', () => {
  it('normalizes and validates pages.home.headerSize', () => {
    assert.equal(pagesMod.normalizeHeaderSize('large'), 'large');
    assert.equal(pagesMod.normalizeHeaderSize('default'), 'default');
    assert.equal(pagesMod.normalizeHeaderSize('huge'), 'default');
    assert.equal(pagesMod.normalizeHeaderSize(undefined), 'default');

    assert.equal(pagesMod.pagesFromConfig({ pages: { home: {} } }).home.headerSize, 'default');
    assert.equal(pagesMod.pagesFromConfig({ pages: { home: { headerSize: 'large' } } }).home.headerSize, 'large');
    assert.equal(pagesMod.validatePages({ home: { headerSize: 'default' } }), null);
    assert.equal(pagesMod.validatePages({ home: { headerSize: 'large' } }), null);
    assert.equal(typeof pagesMod.validatePages({ home: { headerSize: 'xl' } }), 'string');
  });

  it('keeps default hero-presentation classes 100% identical to master', () => {
    assert.equal(
      hero.brandTitleClass(false),
      'font-extrabold text-foreground tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2'
    );
    assert.equal(hero.brandTitleClass(false, 'default'), hero.brandTitleClass(false));
    assert.equal(
      hero.brandTitleClass(true),
      'font-extrabold text-white tracking-tight leading-tight text-[clamp(0.72rem,1.7vw,1.05rem)] line-clamp-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.75)]'
    );
    assert.equal(hero.brandTaglineClass(false), 'text-[11px] text-muted font-medium mt-0.5 truncate');
    assert.equal(hero.brandTaglineClass(false, 'default'), hero.brandTaglineClass(false));
    assert.equal(hero.desktopNavLinkClass(false, false, 'default'), hero.desktopNavLinkClass(false, false));
    assert.equal(
      hero.mobileNavShellClass(false),
      'lg:hidden overflow-x-auto border-t border-line px-3 py-2 flex items-center gap-1'
    );
    assert.equal(hero.mobileNavShellClass(false, 'default'), hero.mobileNavShellClass(false));
    assert.equal(
      hero.mobileNavShellClass(true),
      'lg:hidden overflow-x-auto border-t border-white/15 px-3 py-2 flex items-center gap-1'
    );
    assert.equal(hero.mobileNavShellClass(true, 'default'), hero.mobileNavShellClass(true));
    assert.equal(
      hero.mobileNavLinkClass(false, false),
      'shrink-0 px-3 py-1.5 text-[11px] font-bold rounded-full text-muted bg-surface/80'
    );
    assert.equal(hero.mobileNavLinkClass(false, false, 'default'), hero.mobileNavLinkClass(false, false));
  });

  it('returns Mockup A large classes when headerSize === "large"', () => {
    const logoLarge = hero.headerLogoClass('large');
    assert.ok(logoLarge.includes('h-[60px]'));
    assert.ok(logoLarge.includes('max-w-[6.5rem]'));
    assert.ok(logoLarge.includes('lg:h-[68px]'));
    assert.ok(logoLarge.includes('lg:max-w-[9rem]'));

    const titleLargeSolid = hero.brandTitleClass(false, 'large');
    assert.ok(titleLargeSolid.includes('text-sm'));
    assert.ok(titleLargeSolid.includes('leading-snug'));
    assert.equal(titleLargeSolid.includes('line-clamp-2'), false, 'large header must not truncate business name');

    const taglineLarge = hero.brandTaglineClass(false, 'large');
    assert.ok(taglineLarge.includes('hidden sm:block'), 'large header hides tagline on mobile');

    const mobileShellLarge = hero.mobileNavShellClass(false, 'large');
    assert.ok(mobileShellLarge.includes('px-2.5'));
    assert.ok(mobileShellLarge.includes('justify-between'));
    assert.ok(mobileShellLarge.includes('gap-1'));
    assert.ok(mobileShellLarge.includes('overflow-x-auto'));

    const mobileLinkLarge = hero.mobileNavLinkClass(false, false, 'large');
    assert.ok(mobileLinkLarge.includes('text-sm'));
    assert.ok(mobileLinkLarge.includes('px-2'));
    assert.ok(mobileLinkLarge.includes('whitespace-nowrap'));
    assert.ok(mobileLinkLarge.includes('shrink-0'));

    assert.ok(hero.desktopNavLinkClass(false, false, 'large').includes('text-[15px]'));
    assert.ok(hero.headerBookCtaSizeClass('large').includes('w-8 h-9'));
  });
});

describe('4. Booking Modal Service Selector logic', () => {
  const s1 = { id: 'svc-1', name: 'العلاج الطبيعي', price: '200 ر.س' };
  const s2 = { id: 'svc-2', name: 'أخصائي تغذية', price: '150 ر.س' };

  it('handles 0 services without requiring selection', () => {
    assert.equal(bookingService.getServiceSelectorMode([]), 'none');
    assert.equal(bookingService.isServiceSelectionRequired([]), false);
    assert.equal(bookingService.resolveInitialBookingService([], undefined), null);
    assert.deepEqual(bookingService.validateBookingServiceSelection([], null, 'ar'), {
      ok: true,
      service: null,
    });
  });

  it('auto-selects when exactly 1 service exists', () => {
    assert.equal(bookingService.getServiceSelectorMode([s1]), 'single');
    assert.equal(bookingService.isServiceSelectionRequired([s1]), false);
    assert.deepEqual(bookingService.resolveInitialBookingService([s1], undefined), s1);
    assert.deepEqual(bookingService.validateBookingServiceSelection([s1], null, 'ar'), {
      ok: true,
      service: s1,
    });
  });

  it('requires explicit selection when >1 services exist and respects preselection vs generic CTA', () => {
    const list = [s1, s2];
    assert.equal(bookingService.getServiceSelectorMode(list), 'select');
    assert.equal(bookingService.isServiceSelectionRequired(list), true);

    // Generic CTA open -> null (no silent default!)
    assert.equal(bookingService.resolveInitialBookingService(list, undefined), null);
    assert.equal(bookingService.resolveInitialBookingService(list, null), null);

    // Card open -> preselects clicked service
    assert.deepEqual(bookingService.resolveInitialBookingService(list, s2), s2);

    // Validation rejects missing selection and accepts picked service
    const missingAr = bookingService.validateBookingServiceSelection(list, null, 'ar');
    assert.equal(missingAr.ok, false);
    assert.ok(missingAr.error && missingAr.error.length > 0);

    const missingEn = bookingService.validateBookingServiceSelection(list, null, 'en');
    assert.equal(missingEn.ok, false);
    assert.ok(missingEn.error && missingEn.error.includes('service'));

    assert.deepEqual(bookingService.validateBookingServiceSelection(list, s1, 'ar'), {
      ok: true,
      service: s1,
    });
  });

  it('uses logical end positioning for booking modal close button and pads title so it never overlaps', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('mobileNavShellClass(headerOverlay, headerSize)'));
    assert.ok(frameSrc.includes('absolute top-5 end-5'));
    assert.equal(frameSrc.includes('absolute top-5 left-5'), false);
    assert.ok(frameSrc.includes('flex items-center gap-2 pe-10'));
  });
});
