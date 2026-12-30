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
const bookData = loadTs('mkn-theme/src/lib/mken/book-page-data.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});

const ASL_STOREFRONT = {
  client: {
    slug: 'asl',
    name: 'شركة أصل للمحاماة والاستشارات القانونية',
    tagline: '',
    subtitle: 'استشارات قانونية وتمثيل قضائي في المملكة',
    type: 'other',
    phone: '0550001122',
    whatsapp: '966550001122',
    location: 'الرياض',
    rating: '',
    reviewsCount: '',
    heroImage: '',
    logo: '',
    demoNotice: '',
    theme: 'none',
  },
  catalog: {
    kind: 'generic',
    featuredActivity: 'legal',
    activities: [],
    services: [
      {
        id: 'legal-consult',
        activityId: 'legal',
        name: 'استشارة قانونية',
        badge: 'استشارة',
        price: '350 ر.س',
        features: [],
        description: 'جلسة استشارية مع محامٍ مرخّص',
        image: '',
        duration: '45 دقيقة',
        category: 'الاستشارات',
      },
    ],
  },
  appearance: {
    themeKind: 'custom',
    resolvedTheme: 'custom-asl',
    customTheme: { accentColor: '#1E3A5F', badgeBg: '#1E3A5F', bgGradient: '#020617' },
    darkModeEnabled: true,
    ads: { primary: { enabled: false }, secondary: [] },
  },
  pages: {},
  contactExtras: {
    emails: [],
    social: [],
    hoursStart: '09:00',
    hoursEnd: '17:00',
    workingHours: { start: '09:00', end: '17:00' },
    isLodging: false,
    showOpenStatus: true,
    map: null,
  },
  translations: {
    en: {
      name: 'ASL Law Firm',
      services: {
        'legal-consult': {
          name: 'Legal Consultation',
          description: 'Session with a licensed attorney',
        },
      },
    },
  },
  source: 'database',
};

const SAJ_STOREFRONT = {
  client: {
    slug: 'saj',
    name: 'مطعم صحن وصاج',
    tagline: 'فطائر ومشاوي الصاج الطازجة يومياً',
    subtitle: 'أشهى فطائر الصاج والمشاوي',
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
        id: 'saj-table',
        activityId: 'restaurant',
        name: 'حجز طاولة عائلية',
        badge: 'طاولة',
        price: '0',
        features: [],
        description: 'جلسة عائلية مريحة',
        image: '',
        duration: '60 دقيقة',
        category: 'الحجوزات',
      },
    ],
  },
  appearance: {
    themeKind: 'none',
    resolvedTheme: 'none',
    darkModeEnabled: true,
    ads: { primary: { enabled: false }, secondary: [] },
  },
  pages: {},
  contactExtras: {
    emails: [],
    social: [],
    hoursStart: '12:00',
    hoursEnd: '23:00',
    workingHours: { start: '12:00', end: '23:00' },
    isLodging: false,
    showOpenStatus: true,
    map: null,
  },
  translations: {
    en: {
      name: 'Sahn & Saj Restaurant',
      tagline: 'Fresh daily saj pies and grills',
    },
  },
  source: 'database',
};

const ALMAHRUSA_STOREFRONT = {
  client: {
    slug: 'almahrusa',
    name: 'المحروسة للشقق المفروشة | Mahrousa Apartment',
    tagline: 'شقق مفروشة راقية بالمدينة المنورة — حجز مباشر',
    subtitle: 'شقق مفروشة مجهزة بالكامل في المدينة المنورة',
    type: 'hotel',
    phone: '0554453287',
    whatsapp: '966554453287',
    location: 'المدينة المنورة',
    rating: '4.7',
    reviewsCount: '32',
    heroImage: '',
    logo: '/brand/almahrusa.png',
    demoNotice: '',
    theme: 'custom-almahrusa',
  },
  catalog: {
    kind: 'hotel',
    featuredActivity: 'hotels',
    activities: [],
    services: [
      {
        id: 'deluxe-room',
        activityId: 'hotels',
        name: 'غرفة ديلوكس',
        badge: 'ديلوكس',
        price: '320 ر.س',
        features: [],
        description: 'إقامة مريحة بالمدينة المنورة',
        image: '',
        duration: 'حجز ليلة',
        category: 'شقق مفروشة',
      },
    ],
  },
  appearance: {
    themeKind: 'custom',
    resolvedTheme: 'custom-almahrusa',
    customTheme: { accentColor: '#6B2D91', badgeBg: '#6B2D91', bgGradient: '#020617' },
    darkModeEnabled: true,
    ads: { primary: { enabled: false }, secondary: [] },
  },
  pages: {},
  contactExtras: {
    emails: [],
    social: [],
    hoursStart: '16:00',
    hoursEnd: '23:30',
    workingHours: { start: '16:00', end: '23:30' },
    isLodging: true,
    showOpenStatus: false,
    map: null,
  },
  translations: {
    en: {
      name: 'Mahrousa Serviced Apartments',
      tagline: 'Furnished apartments in Madinah — Direct booking',
    },
  },
  source: 'database',
};

const STOREFRONTS_BY_SLUG = {
  asl: ASL_STOREFRONT,
  saj: SAJ_STOREFRONT,
  almahrusa: ALMAHRUSA_STOREFRONT,
};

async function renderServerBookPage({ host = 'www.mken.live', searchParams = {}, locale = 'ar', storefronts = STOREFRONTS_BY_SLUG }) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    if (typeof v === 'string') qs.set(k, v);
  }
  const translator = i18n.createTranslator(locale);

  const clientStubs = {
    'next/link': nextLinkStub,
    'next/navigation': {
      useSearchParams: () => qs,
    },
    'lucide-react': iconProxy,
    '@/context/LanguageContext': {
      useLanguage: () => ({ locale, dir: i18n.localeDir(locale), t: translator }),
    },
    '@/context/OccasionContext': {
      useOccasion: () => ({
        currentSlug: qs.get('tenant') || null,
        occasionDetails: {
          id: 'none',
          slogan: '',
          discountText: '',
          couponCode: '',
          accentColor: '#c2410c',
        },
      }),
      tenantSafeCopy: (v) => String(v || '').trim(),
    },
    '@/context/AppContext': {
      useApp: () => ({ showToast: () => {} }),
    },
    '@/components/occasions/OccasionSymbolsStrip': {
      OccasionSymbolsStrip: () => null,
    },
    '@/components/PlatformMark': {
      BrandCutout: ({ src, alt, className }) =>
        React.createElement('img', { src, alt, className }),
    },
    '@/components/social/NeonSocialIcons': {
      WhatsappCta: ({ href, label }) => React.createElement('a', { href }, label || 'WhatsApp'),
    },
    '@/components/ui/LocalizedDateInput': {
      LocalizedDateInput: (props) => React.createElement('input', { type: 'date', id: props.id }),
    },
    '@/lib/mken/book-request': {
      submitPublicBooking: async () => ({ id: 'apt_1' }),
    },
    '@supabase/supabase-js': { createClient: () => null },
  };

  const clientMod = loadTs(
    'mkn-theme/src/app/book/BookAppointmentClient.tsx',
    clientStubs,
    new Map()
  );

  const pageMod = loadTs(
    'mkn-theme/src/app/book/page.tsx',
    {
      'next/headers': {
        headers: async () => new Headers({ host }),
      },
      '@/lib/mken/bound-host': {
        hostnameFromHeaders: (h) => (h.get('host') || '').split(':')[0].toLowerCase(),
        resolveBoundTenantFromHostname: async (h) => {
          if (h === 'custom-asl.sa') return 'asl';
          return null;
        },
      },
      '@/lib/mken/catalog': {
        loadPublicStorefront: async (slug) => storefronts[slug] || null,
      },
      './BookAppointmentClient': clientMod,
      '@supabase/supabase-js': { createClient: () => null },
    },
    new Map()
  );

  const element = await pageMod.default({ searchParams: Promise.resolve(searchParams) });
  return ReactDOMServer.renderToStaticMarkup(element);
}

describe('1. Shared booking UI source hygiene & layout preservation', () => {
  it('removes ui.s1313 and all hospitality fallbacks from shared booking pages', () => {
    const sharedBookingFiles = [
      'mkn-theme/src/app/book/page.tsx',
      'mkn-theme/src/app/book/BookAppointmentClient.tsx',
      'mkn-theme/src/app/book/layout.tsx',
      'mkn-theme/src/app/book/calendar/page.tsx',
      'mkn-theme/src/app/book/manage/page.tsx',
      'mkn-theme/src/app/book/[tenant]/page.tsx',
      'mkn-theme/src/app/book/[tenant]/calendar/page.tsx',
    ];
    for (const rel of sharedBookingFiles) {
      const src = read(rel);
      assert.equal(src.includes('ui.s1313'), false, `${rel} must not reference ui.s1313`);
      assert.equal(
        src.includes('Direct Hospitality & Accommodation Services'),
        false,
        `${rel} must not contain English hospitality fallback`
      );
      assert.equal(
        src.includes('خدمات الضيافة والإقامة المباشرة'),
        false,
        `${rel} must not contain Arabic hospitality fallback`
      );
      assert.equal(
        /\bMakkan\b/.test(src),
        false,
        `${rel} must use brand name "Mken", never "Makkan"`
      );
    }
  });

  it('does not hardcode Arabic title fallback in /book/calendar and resolves publicStoreName in catalog API', () => {
    const calSrc = read('mkn-theme/src/app/book/calendar/page.tsx');
    assert.equal(
      calSrc.includes('useState("حجز موعد")'),
      false,
      'book/calendar must not hardcode Arabic default title in state'
    );
    assert.ok(calSrc.includes('_t("storefront.booking.title")'));

    const calApiSrc = read('mkn-theme/src/app/api/public/calendar/catalog/route.ts');
    assert.ok(calApiSrc.includes('publicStoreName('));
  });

  it('preserves logo, header sizes, and home service cards count unchanged', () => {
    const bookClientSrc = read('mkn-theme/src/app/book/BookAppointmentClient.tsx');
    assert.ok(bookClientSrc.includes('h-20 flex items-center justify-between gap-4'));
    assert.ok(bookClientSrc.includes('className="h-11 sm:h-12 max-w-[4.75rem]"'));

    const bookLayoutSrc = read('mkn-theme/src/app/book/layout.tsx');
    assert.ok(bookLayoutSrc.includes('h-12 flex items-center justify-between gap-2'));

    const homeSrc = read('mkn-theme/src/app/subscriber/[slug]/page.tsx');
    assert.ok(homeSrc.includes('currentServices.slice(0, 4)'));
  });
});

describe('2. Pure booking tenant/header helpers', () => {
  it('resolves host-bound slug over query params and ignores platform slug', () => {
    assert.equal(
      bookData.resolveBookRequestSlug({
        boundSlug: 'asl',
        queryTenant: 'almahrusa',
      }),
      'asl'
    );
    assert.equal(
      bookData.resolveBookRequestSlug({
        boundSlug: null,
        queryTenant: '  SAJ ',
      }),
      'saj'
    );
    assert.equal(
      bookData.resolveBookRequestSlug({
        boundSlug: null,
        queryTenant: '_mken_platform',
        queryStore: 'rewa',
      }),
      'rewa'
    );
    assert.equal(
      bookData.resolveBookRequestSlug({
        boundSlug: null,
        queryClient: ['asl', 'other'],
      }),
      'asl'
    );
  });

  it('never falls back to raw slug or hospitality text in resolveBookHeaderCopy', () => {
    const aslPreloadEn = bookData.resolveBookHeaderCopy({
      rawTenantName: '',
      rawTenantTagline: '',
      tenantSlug: 'asl',
      locale: 'en',
      brandName: 'Mken',
      bookingTitle: 'Book an Appointment',
    });
    assert.equal(aslPreloadEn.hasTenantDisplayName, false);
    assert.equal(aslPreloadEn.tenantName, 'Book an Appointment');
    assert.equal(aslPreloadEn.tenantTagline, '');

    const aslSlugOnlyAr = bookData.resolveBookHeaderCopy({
      rawTenantName: 'asl',
      rawTenantTagline: '',
      tenantSlug: 'asl',
      locale: 'ar',
      brandName: 'مكّن',
      bookingTitle: 'حجز موعد',
    });
    assert.equal(aslSlugOnlyAr.hasTenantDisplayName, false);
    assert.equal(aslSlugOnlyAr.tenantName, 'حجز موعد');
    assert.equal(aslSlugOnlyAr.tenantTagline, '');

    const platformEn = bookData.resolveBookHeaderCopy({
      rawTenantName: '',
      rawTenantTagline: '',
      tenantSlug: '',
      locale: 'en',
      brandName: 'Mken',
      bookingTitle: 'Book an Appointment',
    });
    assert.equal(platformEn.hasTenantDisplayName, false);
    assert.equal(platformEn.tenantName, 'Mken');
    assert.equal(platformEn.tenantTagline, '');
  });
});

describe('3. Server-rendered HTML of /book across non-lodging, lodging, and fallback cases (AR & EN)', () => {
  it('renders law firm asl real name server-side without slug flash or hospitality subtitle (AR & EN)', async () => {
    const arHtml = await renderServerBookPage({
      host: 'asl.mken.live',
      searchParams: {},
      locale: 'ar',
    });
    assert.ok(arHtml.includes('شركة أصل للمحاماة والاستشارات القانونية'));
    assert.ok(arHtml.includes('استشارة قانونية'));
    assert.equal(arHtml.includes('خدمات الضيافة والإقامة المباشرة'), false);
    assert.equal(arHtml.includes('Direct Hospitality'), false);
    assert.equal(arHtml.includes('منشأة asl'), false);

    const enHtml = await renderServerBookPage({
      host: 'asl.mken.live',
      searchParams: { lang: 'en' },
      locale: 'en',
    });
    assert.ok(enHtml.includes('ASL Law Firm'));
    assert.ok(enHtml.includes('Book your appointment at ASL Law Firm'));
    assert.ok(enHtml.includes('Legal Consultation'));
    assert.equal(enHtml.includes('Direct Hospitality &amp; Accommodation Services'), false);
    assert.equal(enHtml.includes('Direct Hospitality'), false);
    assert.equal(enHtml.includes('خدمات الضيافة'), false);
    assert.equal(enHtml.includes('>asl<'), false);
    assert.equal(enHtml.includes('at asl<'), false);
  });

  it('renders custom-domain tenant server-side via resolveBoundTenantFromHostname', async () => {
    const enHtml = await renderServerBookPage({
      host: 'custom-asl.sa',
      searchParams: {},
      locale: 'en',
    });
    assert.ok(enHtml.includes('ASL Law Firm'));
    assert.equal(enHtml.includes('Direct Hospitality'), false);
  });

  it('renders restaurant saj real name and tagline server-side via query param (AR & EN)', async () => {
    const arHtml = await renderServerBookPage({
      host: 'www.mken.live',
      searchParams: { tenant: 'saj' },
      locale: 'ar',
    });
    assert.ok(arHtml.includes('مطعم صحن وصاج'));
    assert.ok(arHtml.includes('فطائر ومشاوي الصاج الطازجة يومياً'));
    assert.equal(arHtml.includes('خدمات الضيافة والإقامة المباشرة'), false);

    const enHtml = await renderServerBookPage({
      host: 'www.mken.live',
      searchParams: { tenant: 'saj', lang: 'en' },
      locale: 'en',
    });
    assert.ok(enHtml.includes('Sahn &amp; Saj Restaurant'));
    assert.ok(enHtml.includes('Fresh daily saj pies and grills'));
    assert.equal(enHtml.includes('Direct Hospitality'), false);
    assert.equal(enHtml.includes('>saj<'), false);
  });

  it('preserves lodging tenant own tagline server-side in AR and EN', async () => {
    const arHtml = await renderServerBookPage({
      host: 'almahrusa.mken.live',
      searchParams: {},
      locale: 'ar',
    });
    assert.ok(arHtml.includes('المحروسة للشقق المفروشة'));
    assert.ok(arHtml.includes('شقق مفروشة راقية بالمدينة المنورة — حجز مباشر'));
    assert.equal(arHtml.includes('خدمات الضيافة والإقامة المباشرة'), false);

    const enHtml = await renderServerBookPage({
      host: 'almahrusa.mken.live',
      searchParams: { lang: 'en' },
      locale: 'en',
    });
    assert.ok(enHtml.includes('Mahrousa Serviced Apartments'));
    assert.ok(enHtml.includes('Furnished apartments in Madinah — Direct booking'));
    assert.equal(enHtml.includes('Direct Hospitality &amp; Accommodation Services'), false);
  });

  it('renders neutral fallback when server cannot load tenant or no tenant is specified (no slug flash, no hospitality wording)', async () => {
    const missingTenantEn = await renderServerBookPage({
      host: 'asl.mken.live',
      searchParams: { lang: 'en' },
      locale: 'en',
      storefronts: {},
    });
    assert.ok(missingTenantEn.includes('Book an Appointment'));
    assert.equal(missingTenantEn.includes('>asl<'), false);
    assert.equal(missingTenantEn.includes('at asl'), false);
    assert.equal(missingTenantEn.includes('Direct Hospitality'), false);
    assert.equal(missingTenantEn.includes('Makkan'), false);

    const missingTenantAr = await renderServerBookPage({
      host: 'asl.mken.live',
      searchParams: {},
      locale: 'ar',
      storefronts: {},
    });
    assert.ok(missingTenantAr.includes('حجز موعد'));
    assert.equal(missingTenantAr.includes('منشأة asl'), false);
    assert.equal(missingTenantAr.includes('خدمات الضيافة والإقامة المباشرة'), false);

    const platformEn = await renderServerBookPage({
      host: 'www.mken.live',
      searchParams: { lang: 'en' },
      locale: 'en',
    });
    assert.ok(platformEn.includes('Mken'));
    assert.equal(platformEn.includes('Makkan'), false);
    assert.equal(platformEn.includes('Direct Hospitality'), false);
  });
});

describe('4. BookLayout SSR localization & real tenant name', () => {
  async function renderBookLayout({ host, locale }) {
    const translator = i18n.createTranslator(locale);
    const layoutMod = loadTs(
      'mkn-theme/src/app/book/layout.tsx',
      {
        'next/headers': {
          headers: async () => new Headers({ host }),
        },
        '@/lib/i18n/server': {
          getServerI18n: async () => ({ locale, dir: i18n.localeDir(locale), t: translator }),
        },
        '@/lib/mken/bound-host': {
          hostnameFromHeaders: (h) => (h.get('host') || '').split(':')[0].toLowerCase(),
          resolveBoundTenantFromHostname: async () => null,
        },
        '@/lib/mken/catalog': {
          loadPublicStorefront: async (slug) => STOREFRONTS_BY_SLUG[slug] || null,
        },
        '@/lib/mken/seo': {
          SITE_DEFAULT_DESCRIPTION: 'desc',
          SITE_DEFAULT_TITLE: 'title',
          SITE_NAME: 'مكّن',
          loadStorefrontSeo: async (slug) => STOREFRONTS_BY_SLUG[slug]?.client || null,
          marketingPageMeta: () => ({}),
          noIndexRobots: { index: false, follow: false },
          tenantCanonicalOrigin: async (slug) => `https://${slug}.mken.live`,
          tenantPageMetadata: () => ({}),
        },
        '@/components/seo/PersistHead': {
          PersistHead: () => null,
        },
        '@/components/LanguageSwitcher': {
          LanguageSwitcher: () => React.createElement('button', null, 'Lang'),
        },
        '@supabase/supabase-js': { createClient: () => null },
      },
      new Map()
    );
    const el = await layoutMod.default({ children: React.createElement('div', null, 'BODY') });
    return ReactDOMServer.renderToStaticMarkup(el);
  }

  it('shows localized real tenant name on bound hosts and "Mken" / "مكّن" on unbound hosts', async () => {
    const aslEn = await renderBookLayout({ host: 'asl.mken.live', locale: 'en' });
    assert.ok(aslEn.includes('ASL Law Firm'));
    assert.equal(aslEn.includes('مكّن'), false);
    assert.equal(aslEn.includes('Makkan'), false);

    const unboundEn = await renderBookLayout({ host: 'www.mken.live', locale: 'en' });
    assert.ok(unboundEn.includes('Mken'));
    assert.equal(unboundEn.includes('Makkan'), false);
    assert.equal(unboundEn.includes('مكّن'), false);

    const unboundAr = await renderBookLayout({ host: 'www.mken.live', locale: 'ar' });
    assert.ok(unboundAr.includes('مكّن'));
  });
});
