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

const locationResolver = loadTs('mkn-theme/src/lib/mken/location-resolver.ts');
const bookingSlots = loadTs('mkn-theme/src/lib/mken/booking-slots.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});
const defaultClientsMod = loadTs('mkn-theme/src/data/default-clients.ts');
const almahrusaContent = loadTs('mkn-theme/src/lib/mken/almahrusa-content.ts');
const rewaqContent = loadTs('mkn-theme/src/lib/mken/rewaq-content.ts');
const rewaContent = loadTs('mkn-theme/src/lib/mken/rewa-content.ts');

const DOB_CONFIG = {
  brand: { name: 'DOB Draw', tagline: 'Digital drawing game', logo: '' },
  location: 'لعبة رسم رقمية من المتصفح — صفحة عرض تجريبية (demo)',
  serviceArea: {
    enabled: true,
    displayOnHomepage: true,
    city: 'جدة',
    center: { lat: 0, lng: 0 },
  },
  locationConfig: {
    mode: 'coverage',
    primaryLocation: {
      name: 'DOB Draw',
      city: '',
      district: '',
      address: '',
      googleMapsUrl: '',
      placeId: '',
    },
    branches: [],
    coverageRegions: ['المملكة العربية السعودية'],
    coverageNote: 'خدمة معتمدة وتغطية لجميع الأحياء',
  },
  pages: {
    enabled: { home: true, about: true, services: false, work: true, contact: false },
    contact: { formEnabled: false, mapEnabled: true, hoursNote: '' },
  },
};

const RONAQ_CONFIG = {
  brand: { name: 'شركة رونق الخيال', tagline: '', logo: '' },
  location: 'جدة',
  serviceArea: {
    enabled: true,
    displayOnHomepage: true,
    city: 'جدة',
    center: { lat: 21.485811, lng: 39.192505 },
  },
  locationConfig: {
    mode: 'coverage',
    primaryLocation: {
      name: 'شركة رونق الخيال',
      city: 'جدة',
      latitude: 21.485811,
      longitude: 39.192505,
      isOpen: true,
    },
    branches: [],
    coverageRegions: ['جدة'],
  },
};

const ASL_CONFIG = {
  brand: { name: 'أصل' },
  locationConfig: {
    mode: 'single',
    primaryLocation: {
      name: 'أصل',
      city: 'المدينة المنورة',
      district: 'الاسكان',
      address: 'الاسكان، المدينة المنورة',
      googleMapsUrl: 'https://maps.app.goo.gl/asl-location-link',
    },
    branches: [],
    coverageRegions: ['الاسكان، المدينة المنورة'],
  },
};

const ALMAHRUSA_PROD_CONFIG = {
  mapsUrl: 'https://maps.app.goo.gl/J3yxQx6r4HF6yeYM8',
  serviceArea: {
    enabled: true,
    displayOnHomepage: true,
    city: 'المدينة المنورة',
    center: { lat: 24.3512531, lng: 39.5107113 },
  },
  booking: { enabled: true, mode: 'stay' },
};

const REWAQ_PROD_CONFIG = {
  mapsUrl: 'https://www.google.com/maps?cid=2595755909754175028',
  serviceArea: {
    enabled: true,
    displayOnHomepage: true,
    city: 'المدينة المنورة',
    center: { lat: 24.4358546, lng: 39.6748747 },
  },
  booking: { enabled: true, mode: 'stay' },
};

const STORE_6AB4E961_CONFIG = {
  brand: { name: 'متجر' },
  booking: { enabled: true },
};

const SAJ_CONFIG = {
  brand: { name: 'مطعم صحن وصاج' },
  location: 'بسبس بن عمرو، الرانوناء، المدينة المنورة 42394',
  mapsUrl: 'https://maps.app.goo.gl/if6JhF5fGtiVoqpK7',
  serviceArea: {
    enabled: true,
    displayOnHomepage: true,
    city: 'المدينة المنورة',
    center: { lat: 24.3836615, lng: 39.6145025 },
  },
  locationConfig: {
    mode: 'single',
    primaryLocation: {
      name: 'مطعم صحن وصاج',
      city: 'المدينة المنورة',
      district: 'الرانوناء',
      address: 'بسبس بن عمرو، الرانوناء، المدينة المنورة 42394',
      googleMapsUrl: 'https://maps.app.goo.gl/if6JhF5fGtiVoqpK7',
      latitude: 24.3836615,
      longitude: 39.6145025,
    },
    branches: [],
    coverageRegions: ['المدينة المنورة'],
  },
};

describe('1. Location coordinate sanitization & auto-hide resolution', () => {
  it('treats (0,0), NaN, Infinity, and out-of-range coordinates as missing', () => {
    assert.equal(locationResolver.isValidCoordinates(0, 0), false);
    assert.equal(locationResolver.isValidCoordinates('0', '0'), false);
    assert.equal(locationResolver.isValidCoordinates(NaN, 39.5), false);
    assert.equal(locationResolver.isValidCoordinates(24.4, Infinity), false);
    assert.equal(locationResolver.isValidCoordinates(95, 39.5), false);
    assert.equal(locationResolver.isValidCoordinates(24.4, 200), false);
    assert.equal(locationResolver.isValidCoordinates('', ''), false);
    assert.equal(locationResolver.isValidCoordinates(null, null), false);

    assert.equal(locationResolver.isValidCoordinates(24.466196, 39.549985), true);
    assert.equal(locationResolver.isValidCoordinates(-33.8688, 151.2093), true);
    assert.deepEqual(locationResolver.resolveCoordinates({ lat: 0, lng: 0 }), null);
    assert.deepEqual(locationResolver.resolveCoordinates({ latitude: 0, longitude: 0 }), null);
    assert.deepEqual(
      locationResolver.extractCoordinatesFromMapsUrl('https://maps.google.com/?q=0.0,0.0'),
      null
    );
    assert.deepEqual(
      locationResolver.extractCoordinatesFromMapsUrl('https://maps.google.com/?q=24.4672,39.6111'),
      { lat: 24.4672, lng: 39.6111 }
    );
  });

  it('does not copy (0,0) from serviceArea.center into locationConfig.primaryLocation in toClientRecord', () => {
    const dobRecord = tenantMod.toClientRecord({
      tenant_slug: 'dob',
      config_data: DOB_CONFIG,
      subscription_status: 'active',
    });
    assert.equal(dobRecord.locationConfig.primaryLocation.latitude, undefined);
    assert.equal(dobRecord.locationConfig.primaryLocation.longitude, undefined);

    // Valid non-zero serviceArea.center IS still copied when primaryLocation has none
    const validRecord = tenantMod.toClientRecord({
      tenant_slug: 'valid-shop',
      config_data: {
        brand: { name: 'Valid Shop' },
        serviceArea: { enabled: true, city: 'الرياض', center: { lat: 24.7136, lng: 46.6753 } },
        locationConfig: {
          mode: 'single',
          primaryLocation: { city: 'الرياض', address: 'طريق الملك فهد' },
          branches: [],
          coverageRegions: [],
        },
      },
      subscription_status: 'active',
    });
    assert.equal(validRecord.locationConfig.primaryLocation.latitude, 24.7136);
    assert.equal(validRecord.locationConfig.primaryLocation.longitude, 46.6753);
  });

  it('auto-hides real prod dob (coverage mode with placeholder coverageRegions, empty primaryLocation, 0,0) and respects explicit true/false overrides', () => {
    const dobAuto = locationResolver.resolveShowLocation({ config: DOB_CONFIG });
    assert.equal(dobAuto.explicit, undefined);
    assert.equal(dobAuto.autoShowLocation, false);
    assert.equal(dobAuto.showLocation, false);

    // Explicit show override forces show even for dob
    const dobForcedShow = locationResolver.resolveShowLocation({
      config: { ...DOB_CONFIG, pages: { ...DOB_CONFIG.pages, home: { showLocation: true } } },
    });
    assert.equal(dobForcedShow.explicit, true);
    assert.equal(dobForcedShow.autoShowLocation, false);
    assert.equal(dobForcedShow.showLocation, true);

    // Blank tenant auto-hides
    const blankAuto = locationResolver.resolveShowLocation({ config: {} });
    assert.equal(blankAuto.showLocation, false);

    // Coverage regions alone with no real place (no city/district/address/coords/maps URL) must auto-hide
    const coverageRegionsOnly = locationResolver.resolveShowLocation({
      config: {
        serviceArea: { enabled: true, displayOnHomepage: true, city: 'جدة', center: { lat: 0, lng: 0 } },
        locationConfig: {
          mode: 'coverage',
          primaryLocation: { city: '', district: '', address: '', googleMapsUrl: '', placeId: '' },
          branches: [],
          coverageRegions: ['الرياض', 'جدة'],
        },
      },
    });
    assert.equal(coverageRegionsOnly.autoShowLocation, false);
    assert.equal(coverageRegionsOnly.showLocation, false);

    // Non-finite coords + empty fields auto-hide
    const nanAuto = locationResolver.resolveShowLocation({
      config: {
        serviceArea: { enabled: true, city: 'جدة', center: { lat: 0, lng: 0 } },
        locationConfig: {
          mode: 'single',
          primaryLocation: { city: '', address: '', district: '', latitude: NaN, longitude: Infinity },
          branches: [],
          coverageRegions: ['المملكة العربية السعودية'],
        },
      },
    });
    assert.equal(nanAuto.showLocation, false);

    // Explicit hide override hides a tenant with a full real location
    const sajForcedHide = locationResolver.resolveShowLocation({
      config: { ...SAJ_CONFIG, pages: { home: { showLocation: false } } },
    });
    assert.equal(sajForcedHide.explicit, false);
    assert.equal(sajForcedHide.autoShowLocation, true);
    assert.equal(sajForcedHide.showLocation, false);

    const ronaqForcedHide = locationResolver.resolveShowLocation({
      config: { ...RONAQ_CONFIG, pages: { home: { showLocation: false } } },
    });
    assert.equal(ronaqForcedHide.explicit, false);
    assert.equal(ronaqForcedHide.autoShowLocation, true);
    assert.equal(ronaqForcedHide.showLocation, false);
  });

  it('keeps existing tenants (asl, rewaq, almahrusa, rewa, saj, ronaq, and all DEFAULT_CLIENTS) visible automatically and booking-enabled', () => {
    // asl real prod shape + legacy variants
    assert.equal(locationResolver.resolveShowLocation({ config: ASL_CONFIG }).showLocation, true);
    assert.equal(
      locationResolver.resolveShowLocation({
        config: { location: 'الرياض' },
      }).showLocation,
      true
    );
    assert.equal(
      locationResolver.resolveShowLocation({
        config: { serviceArea: { enabled: true, city: 'الرياض' } },
      }).showLocation,
      true
    );
    assert.equal(
      locationResolver.resolveShowLocation({
        config: {
          locationConfig: {
            mode: 'single',
            primaryLocation: { city: 'الرياض', district: '', address: '' },
            branches: [],
            coverageRegions: [],
          },
        },
      }).showLocation,
      true
    );

    // almahrusa & rewaq real prod shape (no locationConfig, real serviceArea coords + mapsUrl) + defaults overlay
    assert.equal(locationResolver.resolveShowLocation({ config: ALMAHRUSA_PROD_CONFIG }).showLocation, true);
    assert.equal(locationResolver.resolveShowLocation({ config: REWAQ_PROD_CONFIG }).showLocation, true);
    assert.equal(
      locationResolver.resolveShowLocation({ config: almahrusaContent.applyAlmahrusaDefaults(ALMAHRUSA_PROD_CONFIG) }).showLocation,
      true
    );
    assert.equal(
      locationResolver.resolveShowLocation({ config: rewaqContent.applyRewaqDefaults(REWAQ_PROD_CONFIG) }).showLocation,
      true
    );
    assert.equal(
      locationResolver.resolveShowLocation({ config: rewaContent.applyRewaDefaults({}) }).showLocation,
      true
    );
    assert.equal(
      locationResolver.resolveShowLocation({ config: SAJ_CONFIG }).showLocation,
      true
    );

    // Genuine coverage-area business (ronaq: mode coverage, city جدة, coords 21.485811, 39.192505) stays visible
    assert.equal(locationResolver.resolveShowLocation({ config: RONAQ_CONFIG }).showLocation, true);
    // Coverage-area business with city only (no coords) stays visible
    assert.equal(
      locationResolver.resolveShowLocation({
        config: {
          locationConfig: {
            mode: 'coverage',
            primaryLocation: { city: 'جدة', district: '', address: '' },
            branches: [],
            coverageRegions: ['جدة'],
          },
        },
      }).showLocation,
      true
    );
    // Coverage-area business with valid non-zero coords only (no city) stays visible
    assert.equal(
      locationResolver.resolveShowLocation({
        config: {
          locationConfig: {
            mode: 'coverage',
            primaryLocation: { city: '', latitude: 21.485811, longitude: 39.192505 },
            branches: [],
            coverageRegions: ['جدة'],
          },
        },
      }).showLocation,
      true
    );

    // All DEFAULT_CLIENTS seed records stay visible
    for (const seed of defaultClientsMod.DEFAULT_CLIENTS) {
      const mergedSeedConfig = tenantMod.mergeIntoConfig({}, seed);
      const res = locationResolver.resolveShowLocation({
        config: mergedSeedConfig,
        seedLocationConfig: seed.locationConfig,
        seedLocation: seed.location,
      });
      assert.equal(res.showLocation, true, `Seed tenant ${seed.slug} must stay visible automatically`);
    }

    // Branch location only -> visible
    assert.equal(
      locationResolver.resolveShowLocation({
        config: {
          locationConfig: {
            mode: 'multiple',
            primaryLocation: { city: '' },
            branches: [{ id: 'b1', name: 'فرع 1', city: 'الدمام' }],
            coverageRegions: [],
          },
        },
      }).showLocation,
      true
    );

    // Confirm booking.enabled = true stays enabled for almahrusa, rewaq, store-6ab4e961 and defaults to true for others
    assert.equal(bookingSlots.resolveBookingEnabled(ALMAHRUSA_PROD_CONFIG), true);
    assert.equal(bookingSlots.resolveBookingEnabled(REWAQ_PROD_CONFIG), true);
    assert.equal(bookingSlots.resolveBookingEnabled(STORE_6AB4E961_CONFIG), true);
    assert.equal(bookingSlots.resolveBookingEnabled(almahrusaContent.applyAlmahrusaDefaults(ALMAHRUSA_PROD_CONFIG)), true);
    assert.equal(bookingSlots.resolveBookingEnabled(rewaqContent.applyRewaqDefaults(REWAQ_PROD_CONFIG)), true);
    assert.equal(bookingSlots.resolveBookingEnabled(ASL_CONFIG), true);
    assert.equal(bookingSlots.resolveBookingEnabled(RONAQ_CONFIG), true);
    assert.equal(bookingSlots.resolveBookingEnabled(SAJ_CONFIG), true);
  });
});

describe('2. Settings & pages persistence without dropping sibling config keys', () => {
  it('persists pages.home.showLocation and booking.enabled via updateTenantSettings and preserves other keys', async () => {
    const dbStore = {
      dob: {
        tenant_slug: 'dob',
        type: 'other',
        config_data: {
          ...DOB_CONFIG,
          pages: {
            enabled: { home: true, about: true, services: false, work: true, contact: true },
            home: { heroStyle: 'fullbleed', headerSize: 'large', ctaLabel: 'ابدأ اللعب', ctaHref: '#play' },
          },
          booking: {
            mode: 'form',
            showOpenStatus: false,
            workingHours: { start: '10:00', end: '18:00' },
          },
          customKeepKey: 'keep-me',
        },
      },
      almahrusa: {
        tenant_slug: 'almahrusa',
        type: 'hotel',
        config_data: almahrusaContent.applyAlmahrusaDefaults({}),
      },
    };

    const settingsMod = loadTs(
      'mkn-theme/src/lib/mken/settings.ts',
      {
        '@/lib/mken/tenant': {
          ensureTenantRow: async (slug) => ({ row: dbStore[slug] }),
          writeTenantConfig: async (slug, cfg) => {
            dbStore[slug] = { ...dbStore[slug], config_data: cfg };
            return { row: dbStore[slug] };
          },
          mergeIntoConfig: tenantMod.mergeIntoConfig,
        },
      },
      new Map()
    );

    // Initial settings for dob: auto-hidden location, booking default on
    const initial = await settingsMod.fetchTenantSettings('dob');
    assert.equal(initial.settings.showLocation, undefined);
    assert.equal(initial.settings.autoShowLocation, false);
    assert.equal(initial.settings.effectiveShowLocation, false);
    assert.equal(initial.settings.bookingEnabled, true);

    // Turn showLocation ON and bookingEnabled OFF
    const updated = await settingsMod.updateTenantSettings('dob', {
      showLocation: true,
      bookingEnabled: false,
    });
    assert.equal(updated.settings.showLocation, true);
    assert.equal(updated.settings.effectiveShowLocation, true);
    assert.equal(updated.settings.bookingEnabled, false);

    // Sibling config keys must stay intact
    const savedDob = dbStore.dob.config_data;
    assert.equal(savedDob.customKeepKey, 'keep-me');
    assert.equal(savedDob.pages.home.heroStyle, 'fullbleed');
    assert.equal(savedDob.pages.home.headerSize, 'large');
    assert.equal(savedDob.pages.home.ctaHref, '#play');
    assert.equal(savedDob.pages.home.showLocation, true);
    assert.equal(savedDob.pages.enabled.services, false);
    assert.equal(savedDob.booking.enabled, false);
    assert.equal(savedDob.booking.mode, 'form');
    assert.equal(savedDob.booking.showOpenStatus, false);
    assert.deepEqual(savedDob.booking.workingHours, { start: '10:00', end: '18:00' });

    // Reset showLocation back to automatic (null deletes key)
    const reset = await settingsMod.updateTenantSettings('dob', { showLocation: null });
    assert.equal(reset.settings.showLocation, undefined);
    assert.equal(reset.settings.effectiveShowLocation, false);
    assert.equal(Object.prototype.hasOwnProperty.call(dbStore.dob.config_data.pages.home, 'showLocation'), false);

    // Lodging overlay (almahrusa / rewaq) must respect explicit booking.enabled = false
    const almDisabled = await settingsMod.updateTenantSettings('almahrusa', { bookingEnabled: false });
    assert.equal(almDisabled.settings.bookingEnabled, false);
    assert.equal(almahrusaContent.applyAlmahrusaDefaults({ booking: { enabled: false } }).booking.enabled, false);
    assert.equal(rewaqContent.applyRewaqDefaults({ booking: { enabled: false } }).booking.enabled, false);
    assert.equal(almahrusaContent.applyAlmahrusaDefaults({}).booking.enabled, true);
    assert.equal(rewaqContent.applyRewaqDefaults({}).booking.enabled, true);
  });

  it('preserves pages.home.showLocation across partial mergePages updates from /admin/interface/pages', () => {
    const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
      '@/lib/mken/tenant': {
        ensureTenantRow: async () => ({ row: null }),
        writeTenantConfig: async () => ({ row: null }),
      },
    });

    const base = { pages: { home: { heroStyle: 'card', showLocation: false } } };
    const merged = pagesMod.mergePages(base, { home: { ctaLabel: 'Contact Us', ctaHref: '/contact' } });
    assert.equal(merged.pages.home.showLocation, false);
    assert.equal(merged.pages.home.ctaHref, '/contact');

    // Explicit null clears showLocation
    const cleared = pagesMod.mergePages(merged, { home: { showLocation: null } });
    assert.equal(cleared.pages.home.showLocation, undefined);

    // Validation rejects non-boolean showLocation
    assert.equal(typeof pagesMod.validatePages({ home: { showLocation: 'yes' } }), 'string');
    assert.equal(pagesMod.validatePages({ home: { showLocation: false } }), null);
    assert.equal(pagesMod.validatePages({ home: { showLocation: null } }), null);
  });

  it('exposes resolved showLocation, bookingEnabled, and map in publicContactFromConfig', () => {
    const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
      '@/lib/mken/tenant': {
        ensureTenantRow: async () => ({ row: null }),
        writeTenantConfig: async () => ({ row: null }),
      },
    });

    const dobContact = pagesMod.publicContactFromConfig(DOB_CONFIG);
    assert.equal(dobContact.showLocation, false);
    assert.equal(dobContact.bookingEnabled, true);
    assert.equal(dobContact.map, null);

    // subscription.customFeatures.hasBooking: false must NOT hide storefront booking
    const planNoBookingContact = pagesMod.publicContactFromConfig({
      ...SAJ_CONFIG,
      subscription: { customFeatures: { hasBooking: false } },
    });
    assert.equal(planNoBookingContact.bookingEnabled, true);
    assert.equal(planNoBookingContact.showLocation, true);
    assert.ok(planNoBookingContact.map && planNoBookingContact.map.lat === 24.3836615);

    // Explicit booking.enabled: false and showLocation: false
    const hiddenContact = pagesMod.publicContactFromConfig({
      ...SAJ_CONFIG,
      booking: { enabled: false },
      pages: { home: { showLocation: false } },
    });
    assert.equal(hiddenContact.bookingEnabled, false);
    assert.equal(hiddenContact.showLocation, false);
    assert.equal(hiddenContact.map, null);
  });
});

describe('3. Contact map respects BOTH pages.contact.mapEnabled AND showLocation', () => {
  function renderContact({ mapEnabled, showLocation, map }) {
    const translator = i18n.createTranslator('ar');
    const mod = loadTs(
      'mkn-theme/src/components/storefront/StorefrontSitePage.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale: 'ar', t: translator }),
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: ({ href }) => React.createElement('a', { href }, 'WA'),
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
              contact: { formEnabled: false, mapEnabled, hoursNote: '' },
            },
            contactExtras: {
              emails: [],
              social: [],
              hoursStart: '',
              hoursEnd: '',
              showLocation,
              map,
            },
            accentColor: '#10B981',
            whatsappHref: 'https://wa.me/966551112233',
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

  it('shows contact map ONLY when both pages.contact.mapEnabled AND showLocation are true', () => {
    const validMap = { lat: 24.3836615, lng: 39.6145025, city: 'المدينة المنورة', mapsUrl: 'https://maps.app.goo.gl/test' };

    const bothOn = renderContact({ mapEnabled: true, showLocation: true, map: validMap });
    assert.ok(bothOn.includes('<iframe'), 'map must show when both flags are true');
    assert.ok(bothOn.includes('المدينة المنورة'));

    const locOff = renderContact({ mapEnabled: true, showLocation: false, map: validMap });
    assert.equal(locOff.includes('<iframe'), false, 'map must hide when showLocation is false');
    assert.equal(locOff.includes('maps.app.goo.gl/test'), false);

    const mapOff = renderContact({ mapEnabled: false, showLocation: true, map: validMap });
    assert.equal(mapOff.includes('<iframe'), false, 'map must hide when pages.contact.mapEnabled is false');

    const bothOff = renderContact({ mapEnabled: false, showLocation: false, map: validMap });
    assert.equal(bothOff.includes('<iframe'), false);
  });
});

describe('4. Verified badge removed & WhatsApp never falls back to Mken number', () => {
  function renderLocationSection({ storeInfo, locationConfig, showLocation = true, locale = 'ar' }) {
    const translator = i18n.createTranslator(locale);
    const mod = loadTs(
      'mkn-theme/src/components/storefront/TenantLocationSection.tsx',
      {
        'lucide-react': iconProxy,
        '@/components/storefront/Reveal': {
          Reveal: ({ children, className, style }) =>
            React.createElement('div', { className, style }, children),
        },
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale, t: translator }),
        },
        '@/components/storefront/StorefrontFrame': {
          useStorefront: () => ({
            storeInfo,
            accentColor: '#10B981',
            storeClient: { locationConfig, type: 'other', socialLinks: {} },
            tenantTranslations: undefined,
            contactExtras: { showLocation, showOpenStatus: false, map: null },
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

  it('never renders hardcoded "✓ نشاط موثّق عبر مكّن" / "✓ Verified Business via Mken" badge', () => {
    const baseLocationConfig = SAJ_CONFIG.locationConfig;
    const arHtml = renderLocationSection({
      storeInfo: { name: 'مطعم صحن وصاج', location: 'المدينة المنورة', phone: '0551112233', whatsapp: '966551112233' },
      locationConfig: baseLocationConfig,
      locale: 'ar',
    });
    const enHtml = renderLocationSection({
      storeInfo: { name: 'Sahn & Saj', location: 'Madinah', phone: '0551112233', whatsapp: '966551112233' },
      locationConfig: baseLocationConfig,
      locale: 'en',
    });
    assert.equal(arHtml.includes('نشاط موثّق'), false);
    assert.equal(enHtml.includes('Verified Business via Mken'), false);
    const src = read('mkn-theme/src/components/storefront/TenantLocationSection.tsx');
    assert.equal(src.includes('ui.s2121'), false);
  });

  it('auto-hides real prod DOB_CONFIG across homepage section, hero link, footer guard, SSR summary, and contact map', () => {
    const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
      '@/lib/mken/tenant': {
        ensureTenantRow: async () => ({ row: null }),
        writeTenantConfig: async () => ({ row: null }),
      },
    });
    const dobContact = pagesMod.publicContactFromConfig(DOB_CONFIG);
    const dobPages = pagesMod.pagesFromConfig(DOB_CONFIG);
    assert.equal(dobContact.showLocation, false);
    assert.equal(dobContact.map, null);
    assert.equal(dobPages.contact.mapEnabled, true);
    assert.equal(dobPages.enabled.contact, false);

    // 1. Homepage TenantLocationSection renders nothing
    const dobSectionHtml = renderLocationSection({
      storeInfo: { name: DOB_CONFIG.brand.name, location: DOB_CONFIG.location, phone: '', whatsapp: '' },
      locationConfig: DOB_CONFIG.locationConfig,
      showLocation: dobContact.showLocation,
    });
    assert.equal(dobSectionHtml, '');

    // 2. Contact page hides map & location text even though pages.contact.mapEnabled is true
    const translator = i18n.createTranslator('ar');
    const sitePageMod = loadTs(
      'mkn-theme/src/components/storefront/StorefrontSitePage.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale: 'ar', t: translator }),
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: ({ href }) => React.createElement('a', { href }, 'WA'),
        },
        '@/components/storefront/StorefrontFrame': {
          StorefrontSocialLinks: () => null,
          useStorefront: () => ({
            slug: 'dob',
            storeInfo: {
              name: DOB_CONFIG.brand.name,
              location: DOB_CONFIG.location,
              phone: '',
              whatsapp: '',
            },
            pages: dobPages,
            contactExtras: dobContact,
            accentColor: '#10B981',
            whatsappHref: '',
            tenantTranslations: undefined,
            isHotel: false,
            storeClient: { type: 'other', locationConfig: DOB_CONFIG.locationConfig },
            kind: 'generic',
            bookingEnabled: dobContact.bookingEnabled,
          }),
        },
      },
      new Map()
    );
    const dobContactHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(sitePageMod.StorefrontSitePage, { page: 'contact' })
    );
    assert.equal(dobContactHtml.includes('<iframe'), false);
    assert.equal(dobContactHtml.includes(DOB_CONFIG.location), false);

    // 3. Hero location link hidden for real DOB_CONFIG
    const { FullBleedHero } = loadTs(
      'mkn-theme/src/components/storefront/FullBleedHero.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale: 'ar', t: translator }),
        },
        '@/components/occasions/OccasionSymbolsStrip': {
          OccasionSymbolsStrip: () => null,
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: ({ href }) => React.createElement('a', { href }, 'WA'),
        },
      },
      new Map()
    );
    const dobHeroHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: DOB_CONFIG.brand.name,
        tagline: DOB_CONFIG.brand.tagline,
        subtitle: '',
        location: DOB_CONFIG.location,
        kicker: 'تجربة',
        accentColor: '#10B981',
        primaryCta: 'ابدأ اللعب',
        ctaHref: '#play',
        bookHref: '/book?tenant=dob',
        whatsappHref: '',
        onBook: () => {},
        showLocation: dobContact.showLocation,
        bookingEnabled: dobContact.bookingEnabled,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: '',
        scrimClassName: '',
      })
    );
    assert.equal(dobHeroHtml.includes('#tenant-locations'), false);
    assert.equal(dobHeroHtml.includes(DOB_CONFIG.location), false);

    // 4. SSR summary omits address when showLocation is false
    const ssrMod = loadTs('mkn-theme/src/lib/mken/storefront-ssr.ts');
    const dobClient = tenantMod.toClientRecord({
      tenant_slug: 'dob',
      config_data: DOB_CONFIG,
      subscription_status: 'active',
    });
    const dobSsr = ssrMod.buildStorefrontSsrSummary({
      client: dobClient,
      catalog: { kind: 'generic', featuredActivity: '', activities: [], services: [] },
      appearance: {},
      pages: dobPages,
      contactExtras: dobContact,
      source: 'database',
    });
    assert.equal(dobSsr.address, '');
  });

  it('hides WhatsApp buttons when tenant has no whatsapp/phone and never falls back to Mken number', () => {
    const locSectionSrc = read('mkn-theme/src/components/storefront/TenantLocationSection.tsx');
    assert.equal(locSectionSrc.includes('543530333'), false, 'TenantLocationSection must not reference Mken phone');

    // Single mode without phone/whatsapp -> WhatsApp button hidden
    const singleNoWa = renderLocationSection({
      storeInfo: { name: 'No WA Biz', location: 'الرياض', phone: '', whatsapp: '' },
      locationConfig: {
        mode: 'single',
        primaryLocation: { name: 'No WA Biz', city: 'الرياض', address: 'طريق الملك فهد' },
        branches: [],
        coverageRegions: [],
      },
    });
    assert.equal(singleNoWa.includes('تواصل عبر واتساب'), false);
    assert.equal(singleNoWa.includes('543530333'), false);

    // Single mode WITH tenant whatsapp -> WhatsApp button shown
    const singleWithWa = renderLocationSection({
      storeInfo: { name: 'With WA Biz', location: 'الرياض', phone: '', whatsapp: '966559998877' },
      locationConfig: {
        mode: 'single',
        primaryLocation: { name: 'With WA Biz', city: 'الرياض', address: 'طريق الملك فهد' },
        branches: [],
        coverageRegions: [],
      },
    });
    assert.ok(singleWithWa.includes('تواصل عبر واتساب'));

    // Multi-branch mode without any phone/whatsapp -> branch WhatsApp button hidden
    const multiNoWa = renderLocationSection({
      storeInfo: { name: 'Multi No WA', location: 'الرياض', phone: '', whatsapp: '' },
      locationConfig: {
        mode: 'multiple',
        primaryLocation: { name: 'Multi No WA', city: 'الرياض' },
        branches: [{ id: 'b1', name: 'الفرع الأول', city: 'الرياض', address: 'شارع العليا', isMain: true }],
        coverageRegions: [],
      },
    });
    assert.equal(multiNoWa.includes('تواصل بخصوص هذا الفرع'), false);

    // Coverage mode without phone/whatsapp -> coverage WhatsApp button hidden
    const coverageNoWa = renderLocationSection({
      storeInfo: { name: 'Coverage No WA', location: 'الرياض', phone: '', whatsapp: '' },
      locationConfig: {
        mode: 'coverage',
        primaryLocation: { name: 'Coverage No WA', city: 'الرياض' },
        branches: [],
        coverageRegions: ['الرياض', 'جدة'],
      },
    });
    assert.equal(coverageNoWa.includes('اطلب الخدمة الآن في'), false);

    // Platform pages keep Mken's own number untouched
    assert.ok(read('mkn-theme/src/components/Footer.tsx').includes('966543530333'));
    assert.ok(read('mkn-theme/src/app/page.tsx').includes('966543530333'));
  });

  it('renders cleanly without throwing when locationConfig omits branches or has non-array branches (e.g. /subscriber/saj)', () => {
    // Single mode with missing/undefined branches (reproduces /subscriber/saj crash in useMemo deps)
    const sajMissingBranches = renderLocationSection({
      storeInfo: {
        name: 'مطعم صحن وصاج',
        location: SAJ_CONFIG.location,
        phone: '0551112233',
        whatsapp: '966551112233',
      },
      locationConfig: {
        mode: 'single',
        primaryLocation: SAJ_CONFIG.locationConfig.primaryLocation,
        branches: undefined,
      },
    });
    assert.ok(sajMissingBranches.includes('مطعم صحن وصاج'));
    assert.ok(sajMissingBranches.includes('<iframe'));

    // Multiple mode with missing branches falls back cleanly without throwing
    const multiMissingBranches = renderLocationSection({
      storeInfo: { name: 'Multi Missing', location: 'الرياض', phone: '', whatsapp: '' },
      locationConfig: {
        mode: 'multiple',
        primaryLocation: { name: 'Multi Missing', city: 'الرياض', address: 'طريق الملك فهد' },
      },
    });
    assert.ok(multiMissingBranches.includes('Multi Missing'));

    // Coverage mode with missing branches & coverageRegions renders without throwing
    const coverageMissingArrays = renderLocationSection({
      storeInfo: { name: 'Coverage Missing', location: 'جدة', phone: '', whatsapp: '' },
      locationConfig: {
        mode: 'coverage',
        primaryLocation: { name: 'Coverage Missing', city: 'جدة' },
        branches: null,
        coverageRegions: undefined,
      },
    });
    assert.ok(coverageMissingArrays.includes('Coverage Missing'));
  });
});

describe('5. Storefront hero, service cards, frame & /book routes when booking/location are toggled off', () => {
  it('hides hero location link and booking buttons in FullBleedHero while keeping custom non-booking CTA links', () => {
    const translator = i18n.createTranslator('ar');
    const { FullBleedHero } = loadTs(
      'mkn-theme/src/components/storefront/FullBleedHero.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale: 'ar', t: translator }),
        },
        '@/components/occasions/OccasionSymbolsStrip': {
          OccasionSymbolsStrip: () => null,
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: ({ href }) => React.createElement('a', { href }, 'WA'),
        },
      },
      new Map()
    );

    // Both disabled, no custom ctaHref -> no booking button, no /book link, no #tenant-locations link
    const hiddenHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: 'DOB',
        tagline: 'لعبة رسم',
        subtitle: '',
        location: 'جدة',
        kicker: 'تجربة',
        accentColor: '#10B981',
        primaryCta: 'احجز موعدك',
        ctaHref: '',
        bookHref: '/book?tenant=dob',
        whatsappHref: '',
        onBook: () => {},
        showLocation: false,
        bookingEnabled: false,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: '',
        scrimClassName: '',
      })
    );
    assert.equal(hiddenHtml.includes('#tenant-locations'), false);
    assert.equal(hiddenHtml.includes('/book?tenant=dob'), false);
    assert.equal(hiddenHtml.includes('احجز موعدك'), false);
    assert.equal(hiddenHtml.includes('احجز موعد أونلاين'), false);

    // Booking disabled + custom non-booking ctaHref -> keep custom link, still hide /book
    const customCtaHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: 'DOB',
        tagline: 'لعبة رسم',
        subtitle: '',
        location: '',
        kicker: 'تجربة',
        accentColor: '#10B981',
        primaryCta: 'العب الآن',
        ctaHref: 'https://dob.example/play',
        bookHref: '/book?tenant=dob',
        whatsappHref: '',
        onBook: () => {},
        showLocation: false,
        bookingEnabled: false,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: '',
        scrimClassName: '',
      })
    );
    assert.ok(customCtaHtml.includes('https://dob.example/play'));
    assert.ok(customCtaHtml.includes('العب الآن'));
    assert.equal(customCtaHtml.includes('/book?tenant=dob'), false);

    // Booking disabled + custom /book ctaHref -> hidden
    const bookCtaHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: 'DOB',
        tagline: 'لعبة رسم',
        subtitle: '',
        location: '',
        kicker: 'تجربة',
        accentColor: '#10B981',
        primaryCta: 'احجز الآن',
        ctaHref: '/book?tenant=dob',
        bookHref: '/book?tenant=dob',
        whatsappHref: '',
        onBook: () => {},
        showLocation: false,
        bookingEnabled: false,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: '',
        scrimClassName: '',
      })
    );
    assert.equal(bookCtaHtml.includes('/book?tenant=dob'), false);

    // Helper checks
    assert.equal(bookingSlots.isBookingCtaHref('/book'), true);
    assert.equal(bookingSlots.isBookingCtaHref('/book?tenant=dob'), true);
    assert.equal(bookingSlots.isBookingCtaHref('/book/dob/calendar'), true);
    assert.equal(bookingSlots.isBookingCtaHref('https://dob.mken.live/book'), true);
    assert.equal(bookingSlots.isBookingCtaHref('#services'), false);
    assert.equal(bookingSlots.isBookingCtaHref('/contact'), false);
    assert.equal(bookingSlots.isBookingCtaHref('https://example.com/play'), false);
  });

  it('hides booking buttons on ServiceCard when showBookButton is false', () => {
    const translator = i18n.createTranslator('ar');
    const { ServiceCard } = loadTs(
      'mkn-theme/src/components/storefront/StorefrontSitePage.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale: 'ar', t: translator }),
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: () => null,
        },
        '@/components/storefront/StorefrontFrame': {
          StorefrontSocialLinks: () => null,
          useStorefront: () => ({}),
        },
      },
      new Map()
    );

    const srv = {
      id: 'svc-1',
      name: 'خدمة اختبار',
      badge: 'مميز',
      price: '100 ر.س',
      features: ['ميزة 1'],
      image: '',
      description: 'وصف',
    };

    const withBook = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ServiceCard, {
        srv,
        accentColor: '#10B981',
        showPrice: true,
        showBookButton: true,
        onBook: () => {},
      })
    );
    assert.ok(withBook.includes('احجز هذه الخدمة الآن'));

    const withoutBook = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ServiceCard, {
        srv,
        accentColor: '#10B981',
        showPrice: true,
        showBookButton: false,
        onBook: undefined,
      })
    );
    assert.equal(withoutBook.includes('احجز هذه الخدمة الآن'), false);
    assert.equal(withoutBook.includes('<button'), false);
  });

  it('renders neutral branded "Booking is not available right now" page on /book and /book/[tenant] when booking.enabled is false (AR & EN)', async () => {
    const disabledStorefront = {
      client: {
        slug: 'dob',
        name: 'DOB Draw',
        tagline: 'لعبة رسم رقمية',
        subtitle: '',
        type: 'other',
        phone: '',
        whatsapp: '',
        location: '',
        rating: '',
        reviewsCount: '',
        heroImage: '',
        logo: '',
        demoNotice: '',
        theme: 'none',
      },
      catalog: { kind: 'generic', featuredActivity: 'tech-digital', activities: [], services: [] },
      appearance: {
        themeKind: 'custom',
        resolvedTheme: 'custom-dob',
        customTheme: { accentColor: '#2563EB', badgeBg: '#2563EB', bgGradient: '#020617' },
        darkModeEnabled: true,
        ads: { primary: { enabled: false }, secondary: [] },
      },
      pages: {},
      contactExtras: {
        emails: [],
        social: [],
        hoursStart: '',
        hoursEnd: '',
        isLodging: false,
        showOpenStatus: true,
        showLocation: false,
        bookingEnabled: false,
        map: null,
      },
      translations: { en: { name: 'DOB Draw Studio', tagline: 'Browser drawing game' } },
      source: 'database',
    };

    for (const locale of ['ar', 'en']) {
      const translator = i18n.createTranslator(locale);
      const qs = new URLSearchParams({ tenant: 'dob' });
      const commonStubs = {
        'next/link': nextLinkStub,
        'next/navigation': { useSearchParams: () => qs },
        'lucide-react': iconProxy,
        '@/context/LanguageContext': {
          useLanguage: () => ({ locale, dir: i18n.localeDir(locale), t: translator }),
        },
        '@/context/OccasionContext': {
          useOccasion: () => ({
            currentSlug: 'dob',
            occasionDetails: { id: 'none', slogan: '', discountText: '', couponCode: '', accentColor: '#c2410c' },
          }),
          tenantSafeCopy: (v) => String(v || '').trim(),
        },
        '@/context/AppContext': { useApp: () => ({ showToast: () => {} }) },
        '@/components/occasions/OccasionSymbolsStrip': { OccasionSymbolsStrip: () => null },
        '@/components/PlatformMark': {
          BrandCutout: ({ src, alt }) => React.createElement('img', { src, alt }),
        },
        '@/components/social/NeonSocialIcons': {
          WhatsappCta: ({ href }) => React.createElement('a', { href }, 'WA'),
        },
        '@/components/ui/LocalizedDateInput': {
          LocalizedDateInput: (props) => React.createElement('input', { type: 'date', id: props.id }),
        },
        '@/lib/mken/book-request': { submitPublicBooking: async () => ({ id: 'apt_1' }) },
        '@supabase/supabase-js': { createClient: () => null },
      };

      const bookClientMod = loadTs('mkn-theme/src/app/book/BookAppointmentClient.tsx', commonStubs, new Map());
      const bookPageMod = loadTs(
        'mkn-theme/src/app/book/page.tsx',
        {
          'next/headers': { headers: async () => new Headers({ host: 'dob.mken.live' }) },
          '@/lib/mken/bound-host': {
            hostnameFromHeaders: (h) => (h.get('host') || '').split(':')[0].toLowerCase(),
            resolveBoundTenantFromHostname: async () => null,
          },
          '@/lib/mken/catalog': { loadPublicStorefront: async () => disabledStorefront },
          './BookAppointmentClient': bookClientMod,
          '@supabase/supabase-js': { createClient: () => null },
        },
        new Map()
      );

      const el = await bookPageMod.default({ searchParams: Promise.resolve({}) });
      const html = ReactDOMServer.renderToStaticMarkup(el);

      assert.ok(html.includes('data-booking-unavailable="true"'));
      assert.equal(html.includes('<form'), false, `/book must not render booking form when disabled (${locale})`);
      assert.ok(html.includes('/subscriber/dob'), 'must link back to tenant home');
      if (locale === 'ar') {
        assert.ok(html.includes('الحجز غير متاح حالياً'));
        assert.ok(html.includes('DOB Draw'));
      } else {
        assert.ok(html.includes('Booking is not available right now'));
        assert.ok(html.includes('DOB Draw Studio'));
      }

      // Also verify /book/[tenant] renders the neutral unavailable page
      const tenantRefClientMod = loadTs(
        'mkn-theme/src/app/book/[tenant]/TenantDirectReferralClient.tsx',
        commonStubs,
        new Map()
      );
      const tenantRefPageMod = loadTs(
        'mkn-theme/src/app/book/[tenant]/page.tsx',
        {
          'lucide-react': iconProxy,
          '@/lib/mken/catalog': { loadPublicStorefront: async () => disabledStorefront },
          './TenantDirectReferralClient': tenantRefClientMod,
          '@supabase/supabase-js': { createClient: () => null },
        },
        new Map()
      );
      const refEl = await tenantRefPageMod.default({ params: Promise.resolve({ tenant: 'dob' }) });
      const refHtml = ReactDOMServer.renderToStaticMarkup(refEl);
      assert.ok(refHtml.includes('data-booking-unavailable="true"'));
      assert.ok(refHtml.includes('/subscriber/dob'));
      assert.equal(refHtml.includes('/book/calendar'), false);
    }
  });

  it('guards openBooking, header/bottom booking links, footer location, and /book/[tenant]/calendar new-booking CTA', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('if (!bookingEnabled) return;'));
    assert.ok(frameSrc.includes('{bookingEnabled && bookingOpen && ('));
    assert.ok(frameSrc.includes('{showLocation && storeInfo.location ? ('));

    const homeSrc = read('mkn-theme/src/app/subscriber/[slug]/page.tsx');
    assert.ok(homeSrc.includes('{showLocation ? <TenantLocationSection /> : null}'));
    assert.ok(homeSrc.includes('showLocation={showLocation}'));
    assert.ok(homeSrc.includes('bookingEnabled={bookingEnabled}'));

    // /book/[tenant]/calendar keeps managing existing appointments while hiding "+ Book new appointment" when booking is disabled
    const customerCalSrc = read('mkn-theme/src/app/book/[tenant]/calendar/page.tsx');
    assert.ok(customerCalSrc.includes('setBookingEnabled(catJson.bookingEnabled !== false)'));
    assert.ok(customerCalSrc.includes('{bookingEnabled ? ('));
    assert.ok(customerCalSrc.includes('/api/customer/calendar/'));
  });

  it('rejects direct POST requests to public new-booking endpoints with 403 when booking.enabled is false', async () => {
    const disabledRow = {
      tenant_slug: 'dob',
      config_data: { ...DOB_CONFIG, booking: { enabled: false } },
    };
    const nextServerStub = {
      NextResponse: {
        json: (body, init = {}) => ({
          status: init.status || 200,
          headers: init.headers || {},
          json: async () => body,
        }),
      },
    };
    let bookAttempted = false;
    let calBookAttempted = false;
    let holdAttempted = false;
    let nightlyAttempted = false;

    const bookRoute = loadTs('mkn-theme/src/app/api/book/route.ts', {
      'next/server': nextServerStub,
      '@/lib/mken/appointments': {
        createPublicAppointment: async () => {
          bookAttempted = true;
          return { appointment: { id: 'apt_should_not_run', phone: '', status: 'pending' } };
        },
      },
      '@/lib/mken/tenant': {
        fetchTenantRow: async () => disabledRow,
        isPlatformSlug: () => false,
      },
      '@/lib/mken/tenant-host': {
        boundTenantFromHostname: () => null,
        hostnameFromHeaders: () => '',
      },
      '@/lib/mken/meta-ads': {
        capiIdsFromRequest: () => ({}),
        sendMetaCapiEvent: async () => {},
      },
      '@/lib/mken/custom-domain': {
        tenantWebsiteUrl: async () => 'https://dob.mken.live',
      },
      '@/lib/mken/saas-guard': {
        gatedPublicTenantFeature: async () => ({ ok: true }),
      },
    });
    const bookRes = await bookRoute.POST(
      new Request('https://www.mken.live/api/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant: 'dob', customerName: 'Test', phone: '0551112233' }),
      })
    );
    assert.equal(bookRes.status, 403);
    assert.equal((await bookRes.json()).success, false);
    assert.equal(bookAttempted, false);

    const calBookRoute = loadTs('mkn-theme/src/app/api/public/calendar/book/route.ts', {
      'next/server': nextServerStub,
      '@/lib/calendar/service': {
        bookAppointment: async () => {
          calBookAttempted = true;
          return {};
        },
      },
      '@/lib/calendar/hospitality-service': {
        checkPublicRateLimit: () => true,
      },
      '@/lib/mken/tenant': {
        fetchTenantRow: async () => disabledRow,
        isPlatformSlug: () => false,
      },
      '@/lib/mken/bound-host': {
        resolveBoundTenant: async () => null,
      },
      '@/lib/mken/saas-guard': {
        gatedPublicTenantFeature: async () => ({ ok: true }),
      },
    });
    const calBookRes = await calBookRoute.POST(
      new Request('https://www.mken.live/api/public/calendar/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant: 'dob', date: '2026-12-31', serviceId: 'svc-1' }),
      })
    );
    assert.equal(calBookRes.status, 403);
    assert.equal((await calBookRes.json()).success, false);
    assert.equal(calBookAttempted, false);

    const holdRoute = loadTs('mkn-theme/src/app/api/public/calendar/hold/route.ts', {
      'next/server': nextServerStub,
      '@/lib/calendar/service': {
        createSlotHold: async () => {
          holdAttempted = true;
          return {};
        },
      },
      '@/lib/calendar/hospitality-service': {
        checkPublicRateLimit: () => true,
      },
      '@/lib/mken/tenant': {
        fetchTenantRow: async () => disabledRow,
        isPlatformSlug: () => false,
      },
      '@/lib/mken/bound-host': {
        resolveBoundTenant: async () => null,
      },
      '@/lib/mken/saas-guard': {
        gatedPublicTenantFeature: async () => ({ ok: true }),
      },
    });
    const holdRes = await holdRoute.POST(
      new Request('https://www.mken.live/api/public/calendar/hold', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenant: 'dob', date: '2026-12-31', serviceId: 'svc-1' }),
      })
    );
    assert.equal(holdRes.status, 403);
    assert.equal((await holdRes.json()).success, false);
    assert.equal(holdAttempted, false);

    const nightlyRoute = loadTs('mkn-theme/src/app/api/public/calendar/nightly-book/route.ts', {
      'next/server': nextServerStub,
      '@/lib/calendar/hospitality-service': {
        checkPublicRateLimit: () => true,
        resolvePublicTenantFailClosed: async () => 'dob',
        createDirectNightlyBooking: async () => {
          nightlyAttempted = true;
          return { ok: true };
        },
      },
      '@/lib/mken/tenant': {
        fetchTenantRow: async () => disabledRow,
      },
      '@/lib/mken/saas-guard': {
        gatedPublicTenantFeature: async () => ({ ok: true }),
      },
    });
    const nightlyRes = await nightlyRoute.POST(
      new Request('https://www.mken.live/api/public/calendar/nightly-book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tenant: 'dob',
          resource: 'unit-1',
          checkin: '2026-12-31',
          checkout: '2027-01-01',
          customerName: 'Test',
          customerEmail: 't@example.com',
        }),
      })
    );
    assert.equal(nightlyRes.status, 403);
    assert.equal((await nightlyRes.json()).success, false);
    assert.equal(nightlyAttempted, false);
  });
});

describe('6. Dashboard switches & AR/EN i18n labels', () => {
  it('renders booking toggle switch in WorkingHoursEditor in AR and EN', () => {
    for (const locale of ['ar', 'en']) {
      const translator = i18n.createTranslator(locale);
      const { WorkingHoursEditor } = loadTs(
        'mkn-theme/src/components/admin/WorkingHoursEditor.tsx',
        {
          'lucide-react': iconProxy,
          '@/context/LanguageContext': {
            useLanguage: () => ({ locale, t: translator }),
          },
        },
        new Map()
      );
      const htmlOn = ReactDOMServer.renderToStaticMarkup(
        React.createElement(WorkingHoursEditor, {
          value: undefined,
          onChange: () => {},
          bookingEnabled: true,
          onBookingEnabledChange: () => {},
          showOpenStatus: undefined,
          effectiveShowOpenStatus: true,
          onShowOpenStatusChange: () => {},
        })
      );
      const expectedLabel =
        locale === 'ar'
          ? 'تفعيل الحجز وأزرار الحجز في الموقع'
          : 'Enable booking and booking buttons on the site';
      assert.ok(htmlOn.includes(expectedLabel), `Missing ${locale} booking toggle label`);
      assert.ok(htmlOn.includes('role="switch"'));
    }
  });

  it('wires location toggle inside "مواقع وفروع المنشأة ونطاق التغطية" in /admin/settings and booking toggle in /admin/interface/identity with AR/EN i18n keys', () => {
    const settingsPageSrc = read('mkn-theme/src/app/admin/settings/page.tsx');
    const identityPageSrc = read('mkn-theme/src/app/admin/interface/identity/page.tsx');
    assert.ok(settingsPageSrc.includes('admin.settings.showLocationLabel'));
    assert.ok(settingsPageSrc.includes('admin.settings.showLocationHint'));
    assert.ok(settingsPageSrc.includes('admin.settings.showLocationResetDefault'));
    assert.ok(identityPageSrc.includes('bookingEnabled={settings.bookingEnabled}'));

    assert.equal(
      i18n.t('ar', 'admin.settings.showLocationLabel'),
      'إظهار قسم الموقع والخريطة في الموقع'
    );
    assert.equal(
      i18n.t('en', 'admin.settings.showLocationLabel'),
      'Show the location and map section on the site'
    );
    assert.equal(
      i18n.t('ar', 'admin.settings.bookingEnabledLabel'),
      'تفعيل الحجز وأزرار الحجز في الموقع'
    );
    assert.equal(
      i18n.t('en', 'admin.settings.bookingEnabledLabel'),
      'Enable booking and booking buttons on the site'
    );
  });
});
