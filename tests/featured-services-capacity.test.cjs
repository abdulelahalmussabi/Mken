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
const pagesMod = loadTs('mkn-theme/src/lib/mken/pages.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});

const ASL_SIX_SERVICES = [
  {
    id: 'asl-litigation',
    name: 'التمثيل القضائي والترافع',
    badge: 'الترافع',
    price: '500 ر.س',
    features: ['تمثيل أمام المحاكم', 'إعداد المذكرات'],
    image: '',
    description: 'التمثيل القضائي أمام المحاكم التجارية والعامة',
  },
  {
    id: 'asl-corporate',
    name: 'تأسيس وهيكلة الشركات',
    badge: 'الشركات',
    price: '800 ر.س',
    features: ['عقود التأسيس', 'حوكمة الشركات'],
    image: '',
    description: 'تأسيس الشركات التجارية وصياغة العقود',
  },
  {
    id: 'asl-contracts',
    name: 'صياغة ومراجعة العقود',
    badge: 'العقود',
    price: '400 ر.س',
    features: ['مراجعة قانونية دقيقة', 'حفظ الحقوق'],
    image: '',
    description: 'صياغة ومراجعة العقود التجارية والعمالية',
  },
  {
    id: 'asl-consult',
    name: 'الاستشارات القانونية',
    badge: 'استشارة',
    price: '350 ر.س',
    features: ['جلسة مع محامٍ مرخّص'],
    image: '',
    description: 'استشارة قانونية متخصصة للأفراد والمنشآت',
  },
  {
    id: 'asl-labor',
    name: 'القضايا العمالية والموارد البشرية',
    badge: 'عمالي',
    price: '450 ر.س',
    features: ['لوائح تنظيم العمل', 'تسوية النزاعات'],
    image: '',
    description: 'استشارات وتمثيل في النزاعات العمالية',
  },
  {
    id: 'asl-arbitration',
    name: 'التحكيم والوساطة التجارية',
    badge: 'التحكيم',
    price: '900 ر.س',
    features: ['تسوية ودية', 'تحكيم تجاري'],
    image: '',
    description: 'حل النزاعات التجارية عبر التحكيم والوساطة',
  },
];

function renderHomePage({ featuredServiceIds, services = ASL_SIX_SERVICES, servicesPageOn = true, locale = 'ar' }) {
  const translator = i18n.createTranslator(locale);
  const pages = pagesMod.pagesFromConfig({
    pages: {
      enabled: { home: true, about: true, services: servicesPageOn, work: true, contact: true },
      home: { featuredServiceIds },
    },
  });

  const storefrontContextValue = {
    slug: 'asl',
    storeInfo: {
      name: 'شركة أصل للمحاماة والاستشارات القانونية',
      tagline: 'خبرة قانونية متكاملة',
      subtitle: 'خدمات قانونية وتمثيل قضائي للأفراد والشركات',
      location: 'الرياض',
      phone: '0550001122',
      whatsapp: '966550001122',
      rating: '',
      reviewsCount: '',
      heroImage: '',
      logo: '',
      demoNotice: '',
      discountEnabled: false,
    },
    storeClient: { slug: 'asl', type: 'other' },
    appearance: {
      themeKind: 'custom',
      resolvedTheme: 'custom-asl',
      customTheme: { accentColor: '#1E3A5F', badgeBg: '#1E3A5F', bgGradient: '#020617' },
      darkModeEnabled: true,
      ads: { primary: { enabled: false }, secondary: [] },
    },
    pages,
    tenantTranslations: undefined,
    currentServices: services,
    accentColor: '#1E3A5F',
    isCommerce: false,
    isHotel: false,
    isSalon: false,
    href: (p) => (p === 'home' ? '/subscriber/asl' : `/subscriber/asl/${p}`),
    openBooking: () => {},
    whatsappHref: '',
  };

  const stubs = {
    'next/link': nextLinkStub,
    'next/dynamic': () => () => null,
    'lucide-react': iconProxy,
    '@/context/LanguageContext': {
      useLanguage: () => ({ locale, dir: i18n.localeDir(locale), t: translator }),
    },
    '@/context/OccasionContext': {
      useOccasion: () => ({
        copyCoupon: () => {},
        occasionDetails: { id: 'none', shortName: '', slogan: '', discountText: '', couponCode: '' },
        activeOccasion: 'none',
      }),
      visitorMarketingKicker: () => 'خدمات قانونية',
      tenantSafeCopy: (v) => String(v || '').trim(),
    },
    '@/components/occasions/OccasionSymbolsStrip': {
      OccasionSymbolsStrip: () => null,
    },
    '@/components/storefront/StorefrontFrame': {
      localizeKnownStorefrontCta: () => 'احجز الآن',
      useStorefront: () => storefrontContextValue,
      StorefrontSocialLinks: () => null,
    },
    '@/components/social/NeonSocialIcons': {
      WhatsappCta: () => null,
    },
    '@/components/storefront/HeroMedia': {
      HeroMedia: () => null,
    },
    '@/components/storefront/FullBleedHero': {
      FullBleedHero: () => null,
    },
    '@/components/storefront/HomeGalleryPreview': {
      HomeGalleryPreview: () => null,
    },
    '@/components/storefront/Reveal': {
      Reveal: ({ children, className }) => React.createElement('div', { className }, children),
    },
    '@supabase/supabase-js': { createClient: () => null },
  };

  const homeMod = loadTs('mkn-theme/src/app/subscriber/[slug]/page.tsx', stubs, new Map());
  return ReactDOMServer.renderToStaticMarkup(React.createElement(homeMod.default));
}

describe('1. Featured services normalization & capacity in pages.ts', () => {
  it('lifts the cap well above 4 and saves/normalizes 6 featured service IDs in exact order', () => {
    assert.ok(pagesMod.MAX_FEATURED_SERVICES >= 24, 'cap should support at least 24 services');
    assert.equal(pagesMod.DEFAULT_FEATURED_SERVICES_COUNT, 4);

    const sixIds = [
      'asl-arbitration',
      'asl-contracts',
      'asl-litigation',
      'asl-labor',
      'asl-corporate',
      'asl-consult',
    ];

    const normalized = pagesMod.pagesFromConfig({
      pages: { home: { featuredServiceIds: sixIds } },
    });
    assert.deepEqual(normalized.home.featuredServiceIds, sixIds);

    assert.equal(pagesMod.validatePages({ home: { featuredServiceIds: sixIds } }), null);

    const merged = pagesMod.mergePages(
      { pages: { home: { ctaLabel: 'احجز موعدك', featuredServiceIds: ['asl-litigation'] } } },
      { home: { featuredServiceIds: sixIds } }
    );
    assert.deepEqual(merged.pages.home.featuredServiceIds, sixIds);
    assert.equal(merged.pages.home.ctaLabel, 'احجز موعدك');
  });

  it('trims, strips empty lines, deduplicates in first-seen order, and caps at MAX_FEATURED_SERVICES', () => {
    const dirty = [
      '  asl-consult  ',
      '',
      'asl-litigation',
      'asl-consult',
      '   ',
      'asl-arbitration',
      'asl-corporate',
      'asl-contracts',
      'asl-labor',
      'asl-litigation',
    ];
    const normalized = pagesMod.pagesFromConfig({
      pages: { home: { featuredServiceIds: dirty } },
    });
    assert.deepEqual(normalized.home.featuredServiceIds, [
      'asl-consult',
      'asl-litigation',
      'asl-arbitration',
      'asl-corporate',
      'asl-contracts',
      'asl-labor',
    ]);

    const sixty = Array.from({ length: 60 }, (_, idx) => `svc-${idx + 1}`);
    const capped = pagesMod.pagesFromConfig({
      pages: { home: { featuredServiceIds: sixty } },
    });
    assert.equal(capped.home.featuredServiceIds.length, pagesMod.MAX_FEATURED_SERVICES);
    assert.deepEqual(
      capped.home.featuredServiceIds.slice(0, 6),
      ['svc-1', 'svc-2', 'svc-3', 'svc-4', 'svc-5', 'svc-6']
    );
    assert.equal(
      capped.home.featuredServiceIds[pagesMod.MAX_FEATURED_SERVICES - 1],
      `svc-${pagesMod.MAX_FEATURED_SERVICES}`
    );
  });

  it('persists and reloads 6 featured IDs through the /api/pages PUT & GET route handlers', async () => {
    let storedConfig = {
      pages: {
        home: {
          ctaLabel: 'احجز الآن',
          featuredServiceIds: [],
        },
      },
    };

    const nextServerStub = {
      NextResponse: {
        json: (body, init = {}) => ({
          status: init.status || 200,
          json: async () => body,
        }),
      },
    };

    const routeMod = loadTs(
      'mkn-theme/src/app/api/pages/route.ts',
      {
        'next/server': nextServerStub,
        '@/lib/auth/scope': {
          resolveTenantScope: async () => ({ slug: 'asl' }),
        },
        '@/lib/mken/tenant': {
          ensureTenantRow: async (slug) => ({
            row: { tenant_slug: slug, config_data: structuredClone(storedConfig) },
          }),
          writeTenantConfig: async (slug, config) => {
            storedConfig = structuredClone(config);
            return { row: { tenant_slug: slug, config_data: structuredClone(storedConfig) } };
          },
        },
        '@supabase/supabase-js': { createClient: () => null },
      },
      new Map()
    );

    const sixIds = [
      'asl-consult',
      'asl-arbitration',
      'asl-corporate',
      'asl-labor',
      'asl-contracts',
      'asl-litigation',
    ];

    const putRes = await routeMod.PUT(
      new Request('https://www.mken.live/api/pages?tenant=asl', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ home: { featuredServiceIds: sixIds } }),
      })
    );
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.success, true);
    assert.deepEqual(putData.pages.home.featuredServiceIds, sixIds);

    const getRes = await routeMod.GET(new Request('https://www.mken.live/api/pages?tenant=asl'));
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.success, true);
    assert.deepEqual(getData.pages.home.featuredServiceIds, sixIds);
  });
});

describe('2. Featured service ordering & empty-list default', () => {
  it('orders matched services strictly by tenant featuredServiceIds and ignores unknown/duplicate IDs', () => {
    const orderedIds = [
      'asl-arbitration',
      'asl-consult',
      'nonexistent-id',
      'asl-litigation',
      'asl-labor',
      'asl-consult',
      'asl-contracts',
      'asl-corporate',
    ];
    const resolved = pagesMod.resolveFeaturedServices(ASL_SIX_SERVICES, orderedIds);
    assert.deepEqual(
      resolved.map((s) => s.id),
      [
        'asl-arbitration',
        'asl-consult',
        'asl-litigation',
        'asl-labor',
        'asl-contracts',
        'asl-corporate',
      ]
    );
  });

  it('keeps the empty-list default at the first 4 services', () => {
    const fromEmpty = pagesMod.resolveFeaturedServices(ASL_SIX_SERVICES, []);
    assert.deepEqual(
      fromEmpty.map((s) => s.id),
      ['asl-litigation', 'asl-corporate', 'asl-contracts', 'asl-consult']
    );

    const fromBlankLines = pagesMod.resolveFeaturedServices(ASL_SIX_SERVICES, [' ', '']);
    assert.deepEqual(
      fromBlankLines.map((s) => s.id),
      ['asl-litigation', 'asl-corporate', 'asl-contracts', 'asl-consult']
    );
  });
});

describe('3. Home page rendering for 6, 5, and empty featuredServiceIds', () => {
  function extractServicesSection(html) {
    const start = html.indexOf('<section id="services"');
    assert.ok(start > -1, 'expected #services section to render');
    const end = html.indexOf('</section>', start);
    assert.ok(end > start, 'expected #services section closing tag');
    return html.slice(start, end + '</section>'.length);
  }

  function extractCardTitles(servicesHtml) {
    return Array.from(servicesHtml.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g), (m) => m[1]);
  }

  it('renders all 6 configured featured services in tenant-specified order with responsive grid classes', () => {
    const customOrder = [
      'asl-arbitration',
      'asl-labor',
      'asl-consult',
      'asl-contracts',
      'asl-corporate',
      'asl-litigation',
    ];
    const html = renderHomePage({ featuredServiceIds: customOrder });
    const servicesHtml = extractServicesSection(html);

    assert.ok(
      servicesHtml.includes('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'),
      'home services grid should use mobile 1-col, tablet 2-col, desktop 3-col layout'
    );
    assert.ok(servicesHtml.includes('h-full'), 'service cards should match row height across multi-row grids');

    const expectedNames = customOrder.map((id) => ASL_SIX_SERVICES.find((s) => s.id === id).name);
    assert.deepEqual(extractCardTitles(servicesHtml), expectedNames);
  });

  it('renders 5 configured featured services in tenant-specified order', () => {
    const fiveOrder = [
      'asl-labor',
      'asl-litigation',
      'asl-arbitration',
      'asl-consult',
      'asl-corporate',
    ];
    const html = renderHomePage({ featuredServiceIds: fiveOrder });
    const servicesHtml = extractServicesSection(html);

    const expectedNames = fiveOrder.map((id) => ASL_SIX_SERVICES.find((s) => s.id === id).name);
    assert.deepEqual(extractCardTitles(servicesHtml), expectedNames);
  });

  it('defaults to the first 4 services when featuredServiceIds is empty', () => {
    const html = renderHomePage({ featuredServiceIds: [] });
    const servicesHtml = extractServicesSection(html);

    assert.deepEqual(
      extractCardTitles(servicesHtml),
      ASL_SIX_SERVICES.slice(0, 4).map((s) => s.name)
    );
  });
});

describe('4. Dashboard copy & layout invariants', () => {
  it('provides bilingual Arabic and English helper text reflecting raised capacity and 4-service default', () => {
    const arHint = i18n.arDictionary['admin.pages.featuredServicesHint'];
    const enHint = i18n.enDictionary['admin.pages.featuredServicesHint'];
    assert.ok(arHint && arHint.includes('50') && arHint.includes('4'));
    assert.ok(enHint && enHint.includes('50') && enHint.includes('4'));
    assert.equal(/\bMakkan\b/i.test(enHint), false);

    const adminPagesSrc = read('mkn-theme/src/app/admin/interface/pages/page.tsx');
    assert.ok(adminPagesSrc.includes('admin.pages.featuredServicesHint'));
    assert.ok(adminPagesSrc.includes('MAX_FEATURED_PICKER_SERVICES'));
    assert.ok(adminPagesSrc.includes('toggleFeaturedService'));
    assert.equal(adminPagesSrc.includes('.slice(0, 4)'), false);
  });

  it('does not alter logo or header size definitions', () => {
    const heroPresSrc = read('mkn-theme/src/lib/mken/hero-presentation.ts');
    assert.ok(heroPresSrc.includes('min-h-[76px] lg:min-h-[84px]'));
    assert.ok(heroPresSrc.includes('h-[60px] max-w-[6.5rem] sm:h-[64px] sm:max-w-[7.5rem] lg:h-[68px] lg:max-w-[9rem]'));
  });
});
