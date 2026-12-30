'use strict';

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
  throw new Error(`Could not resolve ${pkg}`);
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
    if (id === 'next/headers') {
      return {
        headers: async () => new Headers(),
        cookies: async () => ({ get: () => undefined }),
      };
    }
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
      const found = candidates.find((c) => {
        const p = path.join(ROOT, c);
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

async function run() {
  console.log('=== Technical SEO Verification Suite ===');

  // -------------------------------------------------------------------------
  // FIX 1: Per-domain robots.txt & hostname sanitization
  // -------------------------------------------------------------------------
  const tenantHost = loadTs('mkn-theme/src/lib/mken/tenant-host.ts');
  assert.equal(tenantHost.sanitizeRequestHostname('saj.mken.live'), 'saj.mken.live');
  assert.equal(tenantHost.sanitizeRequestHostname('www.rewa.care:443'), 'www.rewa.care');
  assert.equal(tenantHost.sanitizeRequestHostname('www.ronaq.store, proxy.internal'), 'www.ronaq.store');
  assert.equal(tenantHost.sanitizeRequestHostname('mken.live'), 'www.mken.live');
  assert.equal(tenantHost.sanitizeRequestHostname('www.mken.live'), 'www.mken.live');
  assert.equal(tenantHost.sanitizeRequestHostname('localhost:3000'), null);
  assert.equal(tenantHost.sanitizeRequestHostname('127.0.0.1:3000'), null);
  assert.equal(tenantHost.sanitizeRequestHostname('preview-123.vercel.app'), null);
  assert.equal(tenantHost.sanitizeRequestHostname('evil.com\r\nDisallow: /'), null);
  assert.equal(tenantHost.sanitizeRequestHostname('bad host/path'), null);
  assert.equal(tenantHost.knownCustomHostnameForSlug('rewa'), 'www.rewa.care');
  assert.equal(tenantHost.knownCustomHostnameForSlug('ronaq'), 'www.ronaq.store');

  const testRobotsForHost = async (headerMap) => {
    const hdrs = new Headers(headerMap);
    const robotsMod = loadTs(
      'mkn-theme/src/app/robots.ts',
      {
        'next/headers': { headers: async () => hdrs },
        '@supabase/supabase-js': { createClient: () => null },
      },
      new Map()
    );
    return robotsMod.default();
  };

  const rSaj = await testRobotsForHost({ host: 'saj.mken.live' });
  assert.equal(rSaj.host, 'https://saj.mken.live');
  assert.equal(rSaj.sitemap, 'https://saj.mken.live/sitemap.xml');
  assert.deepEqual(rSaj.rules.disallow, ['/admin/', '/dashboard/', '/staff/', '/api/']);

  const rRewa = await testRobotsForHost({ 'x-forwarded-host': 'www.rewa.care:443' });
  assert.equal(rRewa.host, 'https://www.rewa.care');
  assert.equal(rRewa.sitemap, 'https://www.rewa.care/sitemap.xml');

  const rRonaq = await testRobotsForHost({ host: 'www.ronaq.store' });
  assert.equal(rRonaq.host, 'https://www.ronaq.store');
  assert.equal(rRonaq.sitemap, 'https://www.ronaq.store/sitemap.xml');

  const rInvalid = await testRobotsForHost({ host: 'localhost:3000' });
  assert.equal(rInvalid.host, 'https://www.mken.live');
  assert.equal(rInvalid.sitemap, 'https://www.mken.live/sitemap.xml');

  const routingMod = loadTs('mkn-theme/src/lib/mken/tenant-routing.ts', {
    '@/lib/mken/custom-domain': { normalizeHostname: (h) => h },
  });
  assert.equal(routingMod.isStaticAssetPath('/sitemap.xml'), true);
  assert.equal(routingMod.isStaticAssetPath('/robots.txt'), true);
  console.log('✓ FIX 1: Per-domain robots.txt + host sanitization passed');

  // -------------------------------------------------------------------------
  // FIX 2: Clean sitemap.xml (custom domains, filtering, no /subscriber/ dups)
  // -------------------------------------------------------------------------
  const filterMod = loadTs('mkn-theme/src/lib/mken/sitemap-filter.ts', {
    '@supabase/supabase-js': { createClient: () => null },
  });
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'almasasi', subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'default', subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'store-1a2b3c4d', subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'demo', subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', subscription_status: 'inactive' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', subscription_status: 'suspended' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', claim_status: 'unclaimed', subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', config_data: { deleted: true }, subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', config_data: { published: false }, subscription_status: 'active' }), false);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'saj', subscription_status: 'active', claim_status: 'claimed' }), true);
  assert.equal(filterMod.isIndexableSitemapTenant({ tenant_slug: 'ronaq', subscription_status: 'active', claim_status: 'claimed' }, 'www.ronaq.store'), true);

  const sitemapMod = loadTs(
    'mkn-theme/src/app/sitemap.ts',
    {
      'next/headers': { headers: async () => new Headers({ host: 'www.mken.live' }) },
      '@supabase/supabase-js': { createClient: () => null },
      '@/lib/mken/tenant': {
        fetchSitemapTenantRows: async () => [
          { tenant_slug: 'rewa', subscription_status: 'active', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'ronaq', subscription_status: 'active', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'saj', subscription_status: 'active', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'almasasi', subscription_status: 'active', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'default', subscription_status: 'active', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'store-abc123', subscription_status: 'trial', claim_status: 'claimed', config_data: {} },
          { tenant_slug: 'dead-shop', subscription_status: 'expired', claim_status: 'claimed', config_data: {} },
        ],
        fetchTenantRow: async () => null,
        isPlatformSlug: (s) => s === '_mken_platform',
      },
      '@/lib/mken/custom-domain': {
        listVerifiedCustomDomainMap: async () =>
          new Map([
            ['rewa', 'www.rewa.care'],
            ['ronaq', 'www.ronaq.store'],
          ]),
        normalizeHostname: (h) => h,
      },
      '@/lib/mken/catalog': {
        loadPublicStorefront: async () => null,
      },
    },
    new Map()
  );

  const entries = await sitemapMod.default();
  const urls = entries.map((e) => e.url);
  assert.ok(urls.includes('https://www.rewa.care'), 'must emit custom domain https://www.rewa.care');
  assert.ok(urls.includes('https://www.ronaq.store'), 'must emit custom domain https://www.ronaq.store');
  assert.ok(urls.includes('https://saj.mken.live'), 'must emit live subdomain https://saj.mken.live');
  assert.equal(urls.some((u) => u.includes('rewa.mken.live')), false, 'must not emit rewa.mken.live when custom domain exists');
  assert.equal(urls.some((u) => u.includes('ronaq.mken.live')), false, 'must not emit ronaq.mken.live when custom domain exists');
  assert.equal(urls.some((u) => u.includes('/subscriber/')), false, 'must not emit redundant /subscriber/ URLs');
  assert.equal(urls.some((u) => u.includes('almasasi')), false, 'must exclude dead subdomain almasasi');
  assert.equal(urls.some((u) => u.includes('default.mken.live')), false, 'must exclude default');
  assert.equal(urls.some((u) => u.includes('store-abc123')), false, 'must exclude store-* test record');
  assert.equal(urls.some((u) => u.includes('dead-shop')), false, 'must exclude expired client');
  assert.equal(new Set(urls).size, urls.length, 'sitemap URLs must be deduplicated');
  console.log('✓ FIX 2: Clean sitemap.xml (custom domains, filtering, dedup) passed');

  // -------------------------------------------------------------------------
  // FIX 3: JSON-LD cleanup (canonical URL, no base64, openingHours, hasMenu/hasOfferCatalog) + Homepage schemas
  // -------------------------------------------------------------------------
  const seoMod = loadTs(
    'mkn-theme/src/lib/mken/seo.ts',
    {
      '@supabase/supabase-js': { createClient: () => null },
      '@/lib/mken/tenant': {
        fetchTenantRow: async (slug) => {
          if (slug === 'saj') {
            return {
              tenant_slug: 'saj',
              config_data: {
                featuredActivity: 'restaurant',
                booking: {
                  workingHours: {
                    days: {
                      saturday: [{ start: '12:00', end: '23:59' }],
                      friday: [{ start: '13:00', end: '23:59' }],
                    },
                  },
                },
                enabled: ['saj-shawarma'],
                customServices: [
                  { id: 'saj-shawarma', title: 'شاورما صاج', price: '24 ر.س', category: 'الفطائر' },
                ],
              },
            };
          }
          if (slug === 'ronaq') {
            return {
              tenant_slug: 'ronaq',
              config_data: {
                featuredActivity: 'maintenance',
                locationConfig: {
                  mode: 'single',
                  primaryLocation: {
                    city: 'جدة',
                    workingHours: 'السبت - الخميس: 09:00 ص - 10:00 م | الجمعة: مغلق',
                  },
                },
                enabled: ['ronaq-clean'],
                customServices: [{ id: 'ronaq-clean', title: 'تنظيف منازل', price: '250 ر.س' }],
              },
            };
          }
          return null;
        },
        isPlatformSlug: () => false,
        toClientRecord: (r) => r,
      },
      '@/lib/mken/custom-domain': {
        tenantWebsiteUrl: async (slug) =>
          slug === 'ronaq' ? 'https://www.ronaq.store/' : `https://${slug}.mken.live/`,
        normalizeHostname: (raw) => {
          const h = String(raw || '').trim().toLowerCase().split(':')[0];
          if (!h || h.endsWith('.mken.live') || h === 'mken.live' || h === 'www.mken.live') return null;
          return h;
        },
      },
    },
    new Map()
  );

  // Base64 stripping
  assert.equal(seoMod.toHttpsSchemaImageUrl('data:image/png;base64,iVBORw0KGgo='), undefined);
  assert.equal(seoMod.toHttpsSchemaImageUrl('http://insecure.example/a.png'), undefined);
  assert.equal(seoMod.toHttpsSchemaImageUrl('/brand/rewa.png'), 'https://www.mken.live/brand/rewa.png');
  assert.equal(seoMod.toHttpsSchemaImageUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');

  const ronaqLd = await seoMod.localBusinessJsonLd({
    slug: 'ronaq',
    name: 'شركة رونق الخيال',
    type: 'other',
    logo: 'data:image/png;base64,AAAA',
    heroImage: 'data:image/jpeg;base64,BBBB',
    location: 'جدة',
  });
  const ronaqEntity = ronaqLd['@graph'][0];
  assert.equal(ronaqEntity.url, 'https://www.ronaq.store/');
  assert.equal(ronaqEntity.image, undefined, 'data:image must be stripped from image');
  assert.equal(ronaqEntity.logo, undefined, 'data:image must be stripped from logo');
  assert.ok(Array.isArray(ronaqEntity.openingHoursSpecification) && ronaqEntity.openingHoursSpecification.length > 0, 'must parse workingHours into openingHoursSpecification');
  assert.ok(ronaqEntity.hasOfferCatalog && ronaqEntity.hasOfferCatalog.itemListElement.length === 1, 'must emit hasOfferCatalog');
  assert.equal(JSON.stringify(ronaqLd).includes('data:image/'), false, 'no base64 in JSON-LD');

  const sajLd = await seoMod.localBusinessJsonLd({
    slug: 'saj',
    name: 'مطعم صحن وصاج',
    type: 'restaurant',
    heroImage: '/placeholders/restaurant-hero.png',
    logo: 'data:image/png;base64,CCCC',
    location: 'المدينة المنورة',
  });
  const sajEntity = sajLd['@graph'][0];
  assert.equal(sajEntity['@type'], 'Restaurant');
  assert.equal(sajEntity.image, 'https://www.mken.live/placeholders/restaurant-hero.png');
  assert.equal(sajEntity.logo, undefined);
  assert.ok(Array.isArray(sajEntity.openingHoursSpecification) && sajEntity.openingHoursSpecification.length === 2, 'must emit per-day openingHoursSpecification');
  assert.ok(sajEntity.hasMenu && sajEntity.hasMenu['@type'] === 'Menu', 'restaurant must emit hasMenu');
  assert.ok(sajEntity.hasOfferCatalog && sajEntity.hasOfferCatalog.itemListElement.length === 1, 'restaurant must emit hasOfferCatalog');

  const homeLdAr = seoMod.platformHomeJsonLd('ar');
  const homeLdEn = seoMod.platformHomeJsonLd('en');
  assert.ok(homeLdAr['@graph'].some((n) => n['@type'] === 'Organization'), 'homepage JSON-LD must include Organization');
  const homeSoftwareAr = homeLdAr['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
  const homeSoftwareEn = homeLdEn['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
  assert.ok(homeSoftwareAr, 'homepage JSON-LD must include SoftwareApplication');
  assert.equal(homeSoftwareAr.offers.price, '898', 'AR SoftwareApplication offer price must be 898');
  assert.equal(homeSoftwareEn.offers.price, '898', 'EN SoftwareApplication offer price must be 898');
  assert.equal(JSON.stringify(homeLdAr).includes('data:image/'), false, 'no base64 in homepage JSON-LD');
  const homeOrgEn = homeLdEn['@graph'].find((n) => n['@type'] === 'Organization');
  assert.equal(homeOrgEn.name, 'Mken');
  assert.equal(homeSoftwareEn.name, 'Mken Platform');
  assert.equal(JSON.stringify(homeLdEn).includes('Makkan'), false, 'EN homepage JSON-LD must not contain Makkan');
  assert.equal(JSON.stringify(homeLdAr).includes('Makkan'), false, 'AR homepage JSON-LD must not contain Makkan');
  console.log('✓ FIX 3: JSON-LD cleanup + homepage Organization/SoftwareApplication passed');

  // -------------------------------------------------------------------------
  // FIX 4: English SEO (?lang=en) on marketing pages
  // -------------------------------------------------------------------------
  const arHomeMeta = seoMod.marketingPageMeta('/', 'منصة مكّن', 'وصف عربي', 'ar');
  assert.equal(arHomeMeta.alternates.canonical, 'https://www.mken.live');
  assert.equal(arHomeMeta.alternates.languages['x-default'], 'https://www.mken.live');
  assert.equal(arHomeMeta.alternates.languages.ar, 'https://www.mken.live?lang=ar');
  assert.equal(arHomeMeta.alternates.languages.en, 'https://www.mken.live?lang=en');

  const enHomeMeta = seoMod.marketingPageMeta('/', 'Mken Platform', 'English desc', 'en');
  assert.equal(enHomeMeta.alternates.canonical, 'https://www.mken.live?lang=en');
  assert.equal(enHomeMeta.openGraph.url, 'https://www.mken.live?lang=en');
  assert.equal(enHomeMeta.openGraph.siteName, 'Mken');
  assert.equal(enHomeMeta.alternates.languages['x-default'], 'https://www.mken.live');
  assert.equal(enHomeMeta.alternates.languages.ar, 'https://www.mken.live?lang=ar');
  assert.equal(enHomeMeta.alternates.languages.en, 'https://www.mken.live?lang=en');

  const enTenantMeta = seoMod.tenantPageMetadata(
    {
      slug: 'saj',
      name: 'Saj Restaurant',
      type: 'restaurant',
      heroImage: '/placeholders/restaurant-hero.png',
      logo: '',
      location: 'Madinah',
      subtitle: 'Fresh grilled dishes',
    },
    'https://saj.mken.live',
    'storefront',
    'en'
  );
  assert.equal(enTenantMeta.title.absolute, 'Saj Restaurant | Mken');
  assert.equal(enTenantMeta.openGraph.siteName, 'Mken');
  assert.equal(JSON.stringify(enTenantMeta).includes('Makkan'), false, 'EN tenant metadata must not contain Makkan');

  const enPricingMeta = seoMod.marketingPageMeta('/pricing', 'Pricing & Plans', 'English pricing desc', 'en');
  assert.equal(enPricingMeta.alternates.canonical, 'https://www.mken.live/pricing?lang=en');
  assert.equal(enPricingMeta.alternates.languages.en, 'https://www.mken.live/pricing?lang=en');
  assert.equal(enPricingMeta.alternates.languages['x-default'], 'https://www.mken.live/pricing');

  const pageSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/app/page.tsx'), 'utf8');
  assert.ok(pageSrc.includes('generateMetadata'), 'homepage must use generateMetadata for ?lang=en');
  assert.ok(pageSrc.includes('platformHomeJsonLd'), 'homepage must render platformHomeJsonLd');
  console.log('✓ FIX 4: English SEO (?lang=en) canonical + hreflang + metadata passed');

  // -------------------------------------------------------------------------
  // FIX 5: Client page SSR initial HTML
  // -------------------------------------------------------------------------
  const ssrMod = loadTs('mkn-theme/src/lib/mken/storefront-ssr.ts', {
    '@supabase/supabase-js': { createClient: () => null },
  });
  const summary = ssrMod.buildStorefrontSsrSummary({
    client: {
      slug: 'rewa',
      name: 'منتجع رواء الاستشفائي الرقمي',
      tagline: 'رواء.. توازن واسترخاء',
      subtitle: 'العلاج الطبيعي والتغذية العلاجية المرخّصة في المدينة المنورة',
      phone: '0148462524',
      location: 'زيد الخيل بن مهلهل، المدينة المنورة',
      locationConfig: {
        mode: 'single',
        primaryLocation: {
          city: 'المدينة المنورة',
          district: 'الجماوات',
          address: 'زيد الخيل بن مهلهل',
          workingHours: 'السبت - الأربعاء: 08:00 - 22:00',
        },
        branches: [],
        coverageRegions: ['المدينة المنورة'],
      },
    },
    catalog: {
      kind: 'generic',
      featuredActivity: 'healthcare',
      activities: [],
      services: [
        { id: 'rewa-physio', name: 'العلاج الطبيعي', price: '200 ر.س', description: 'جلسة علاج طبيعي' },
      ],
    },
    pages: { about: { story: '' }, contact: { hoursNote: '' } },
    contactExtras: { emails: [], social: [], hoursStart: '08:00', hoursEnd: '22:00', map: null },
  });

  assert.equal(summary.name, 'منتجع رواء الاستشفائي الرقمي');
  assert.ok(summary.address.includes('المدينة المنورة'));
  assert.ok(summary.openingHours.includes('08:00'));
  assert.equal(summary.services.length, 1);

  const subscriberLayoutSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/app/subscriber/[slug]/layout.tsx'), 'utf8');
  assert.ok(subscriberLayoutSrc.includes('buildStorefrontSsrSummary'), 'SubscriberLayout must build ssrSummary on server');
  assert.ok(subscriberLayoutSrc.includes('ssrSummary={ssrSummary}'), 'SubscriberLayout must pass ssrSummary to StorefrontFrame');

  const frameSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/components/storefront/StorefrontFrame.tsx'), 'utf8');
  assert.ok(frameSrc.includes('data-ssr-storefront-summary="true"'), 'StorefrontFrame must render SSR summary in initial loading branch');
  assert.ok(frameSrc.includes('<h1>{ssrSummary.name}</h1>'), 'SSR summary must include <h1> with business name');
  console.log('✓ FIX 5: Client page SSR initial HTML summary passed');

  console.log('\n🎉 All Technical SEO tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
