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

const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});

const iconProxy = new Proxy(
  {},
  {
    get: (_, name) => (props) =>
      React.createElement('svg', { 'data-icon': String(name), ...props }),
  }
);

const SAJ_SINGLE_WITHOUT_BRANCHES = {
  mode: 'single',
  coverageRegions: ['المدينة المنورة'],
  primaryLocation: {
    name: 'مطعم صحن وصاج',
    city: 'المدينة المنورة',
    district: 'العزيزية',
    address: 'العزيزية، المدينة المنورة',
    workingHours: 'يومياً 12:00 م - 12:00 ص',
    isOpen: true,
  },
};

function makeStorefrontContext(locationConfig) {
  return {
    slug: 'saj',
    pathname: '/subscriber/saj',
    storeClient: {
      slug: 'saj',
      name: 'مطعم صحن وصاج',
      type: 'restaurant',
      location: 'المدينة المنورة',
      phone: '0551112233',
      whatsapp: '966551112233',
      locationConfig,
    },
    catalog: { kind: 'generic', featuredActivity: 'restaurant', activities: [], services: [] },
    appearance: null,
    pages: {
      enabled: { home: true, about: true, services: true, work: true, contact: true },
      labels: { home: '', about: '', services: '', work: '', contact: '' },
      home: {},
      about: {},
      services: {},
      work: {},
      contact: { formEnabled: true, mapEnabled: true, hoursNote: '' },
    },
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
    tenantTranslations: undefined,
    kind: 'generic',
    isSalon: false,
    isHotel: false,
    isCommerce: false,
    accentColor: '#10B981',
    servicesNavLabel: 'القائمة',
    currentServices: [],
    storeInfo: {
      name: 'مطعم صحن وصاج',
      tagline: '',
      subtitle: '',
      location: 'المدينة المنورة',
      phone: '0551112233',
      whatsapp: '966551112233',
      rating: '',
      reviewsCount: '',
      heroImage: '',
      logo: '',
      demoNotice: '',
    },
    href: () => '/',
    whatsappHref: '',
    openBooking: () => {},
  };
}

function renderLocationSection(locationConfig, { passAsProp = false, locale = 'ar' } = {}) {
  const storefrontCtx = makeStorefrontContext(passAsProp ? undefined : locationConfig);
  const mod = loadTs(
    'mkn-theme/src/components/storefront/TenantLocationSection.tsx',
    {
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
    },
    new Map()
  );
  const props = passAsProp ? { locationConfig } : {};
  return ReactDOMServer.renderToStaticMarkup(React.createElement(mod.TenantLocationSection, props));
}

function renderLocationSelector(locationConfig, locale = 'ar') {
  const locationResolver = loadTs('mkn-theme/src/lib/mken/location-resolver.ts');
  const mod = loadTs(
    'mkn-theme/src/components/storefront/TenantLocationSelector.tsx',
    {
      'lucide-react': iconProxy,
      '@/components/storefront/TenantLocationSection': {
        resolveGoogleMapsUrl: locationResolver.resolveGoogleMapsUrl,
      },
      '@/components/storefront/StorefrontFrame': {
        useOptionalStorefront: () => null,
      },
      '@/lib/mken/wa-click': {
        buildWhatsappClickUrl: () => '',
        openWhatsappClick: () => {},
      },
      '@/context/LanguageContext': {
        useLanguage: () => ({ locale, t: i18n.createTranslator(locale) }),
      },
    },
    new Map()
  );
  return ReactDOMServer.renderToStaticMarkup(
    React.createElement(mod.TenantLocationSelector, {
      locationConfig,
      storeInfo: {
        name: 'مطعم صحن وصاج',
        location: 'المدينة المنورة',
        phone: '0551112233',
        whatsapp: '966551112233',
      },
      accentColor: '#10B981',
    })
  );
}

describe('locationConfig missing branches hotfix regression', () => {
  it('toClientRecord defaults missing or non-array branches to [] and preserves existing arrays', () => {
    const recordMissing = tenantMod.toClientRecord({
      tenant_slug: 'saj',
      business_name: 'مطعم صحن وصاج',
      subscription_status: 'active',
      config_data: {
        brand: { name: 'مطعم صحن وصاج' },
        locationConfig: { ...SAJ_SINGLE_WITHOUT_BRANCHES },
      },
    });
    assert.ok(recordMissing.locationConfig);
    assert.equal(recordMissing.locationConfig.mode, 'single');
    assert.deepEqual(recordMissing.locationConfig.branches, []);

    const recordNonArray = tenantMod.toClientRecord({
      tenant_slug: 'saj',
      business_name: 'مطعم صحن وصاج',
      subscription_status: 'active',
      config_data: {
        brand: { name: 'مطعم صحن وصاج' },
        locationConfig: { ...SAJ_SINGLE_WITHOUT_BRANCHES, branches: { bad: true } },
      },
    });
    assert.deepEqual(recordNonArray.locationConfig.branches, []);

    const existingBranches = [
      { id: 'b1', name: 'فرع العزيزية', city: 'المدينة المنورة', isMain: true },
    ];
    const recordWithBranches = tenantMod.toClientRecord({
      tenant_slug: 'saj',
      business_name: 'مطعم صحن وصاج',
      subscription_status: 'active',
      config_data: {
        brand: { name: 'مطعم صحن وصاج' },
        locationConfig: { ...SAJ_SINGLE_WITHOUT_BRANCHES, mode: 'multiple', branches: existingBranches },
      },
    });
    assert.deepEqual(recordWithBranches.locationConfig.branches, existingBranches);
  });

  it('TenantLocationSection renders single mode without branches (context and prop) without throwing', () => {
    const htmlFromContext = renderLocationSection({ ...SAJ_SINGLE_WITHOUT_BRANCHES });
    assert.ok(htmlFromContext.includes('مطعم صحن وصاج'));
    assert.ok(htmlFromContext.includes('المدينة المنورة'));

    const htmlFromProp = renderLocationSection(
      { ...SAJ_SINGLE_WITHOUT_BRANCHES },
      { passAsProp: true }
    );
    assert.ok(htmlFromProp.includes('مطعم صحن وصاج'));

    const htmlNonArray = renderLocationSection(
      { ...SAJ_SINGLE_WITHOUT_BRANCHES, branches: null },
      { passAsProp: true }
    );
    assert.ok(htmlNonArray.includes('مطعم صحن وصاج'));

    const htmlMultipleMissing = renderLocationSection(
      { ...SAJ_SINGLE_WITHOUT_BRANCHES, mode: 'multiple' },
      { passAsProp: true }
    );
    assert.ok(htmlMultipleMissing.includes('مطعم صحن وصاج'));

    const htmlMultipleWithBranches = renderLocationSection(
      {
        ...SAJ_SINGLE_WITHOUT_BRANCHES,
        mode: 'multiple',
        branches: [
          { id: 'b1', name: 'فرع العزيزية', city: 'المدينة المنورة', isMain: true },
          { id: 'b2', name: 'فرع سلطانة', city: 'المدينة المنورة' },
        ],
      },
      { passAsProp: true }
    );
    assert.ok(htmlMultipleWithBranches.includes('فرع العزيزية'));
    assert.ok(htmlMultipleWithBranches.includes('فرع سلطانة'));
  });

  it('TenantLocationSelector renders single mode without branches and non-array branches without throwing', () => {
    const htmlMissing = renderLocationSelector({ ...SAJ_SINGLE_WITHOUT_BRANCHES });
    assert.ok(htmlMissing.includes('المدينة المنورة'));

    const htmlNonArray = renderLocationSelector({
      ...SAJ_SINGLE_WITHOUT_BRANCHES,
      branches: { invalid: true },
    });
    assert.ok(htmlNonArray.includes('المدينة المنورة'));

    const htmlMultiple = renderLocationSelector({
      ...SAJ_SINGLE_WITHOUT_BRANCHES,
      mode: 'multiple',
      branches: [
        { id: 'b1', name: 'فرع العزيزية', city: 'المدينة المنورة', isMain: true },
        { id: 'b2', name: 'فرع سلطانة', city: 'الرياض' },
      ],
    });
    assert.ok(htmlMultiple.includes('2 فروع'));
  });
});
