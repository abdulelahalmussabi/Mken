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

function loadTs(rel, stubs = {}, cache = new Map()) {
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
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js', base + '.json'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      if (found.endsWith('.json')) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      }
      return loadTs(found, stubs, cache);
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

async function run() {
  console.log('====================================================');
  console.log('🧪 Tenants (saj/ronaq/rewa) Fixes, Health Rules & Migration Tests');
  console.log('====================================================\n');

  // 1. Images, self-hosted saj placeholders, og:image fallback, and tenant-health rules
  const healthMod = loadTs('mkn-theme/src/lib/mken/tenant-health.ts');

  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://lh3.googleusercontent.com/p/AF1Qip=s1600'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://images.unsplash.com/photo-1555396273-367ea4eb4db5'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://sandbox.imgix.net/food.jpg'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('/placeholders/restaurant-hero.svg'), false);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('/rewa/hero.web.jpg'), false);

  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/placeholders/restaurant-hero.svg')), 'Self-hosted saj hero placeholder must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/placeholders/restaurant-service.svg')), 'Self-hosted saj service placeholder must exist');

  const ogFromSelfHostedPlaceholder = healthMod.resolveSafeOgImage(
    '/placeholders/restaurant-hero.svg',
    '',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromSelfHostedPlaceholder, '/placeholders/restaurant-hero.svg', 'Self-hosted placeholder is allowed as og:image');

  const ogFromUnsplash = healthMod.resolveSafeOgImage(
    'https://images.unsplash.com/photo-1555396273-367ea4eb4db5',
    'data:image/png;base64,iVBORw0KGgo=',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromUnsplash, '/api/brand-icon/saj', 'Disallowed hero host must fall back to brand logo route for og:image');

  const healthFindings = healthMod.auditTenantHealth({
    slug: 'saj',
    heroImage: '/placeholders/restaurant-hero.svg',
    imagesArePlaceholders: true,
    services: [{ id: 's1', title: 'شاورما صاج', image: 'https://lh3.googleusercontent.com/p/dead' }],
  });
  assert.ok(healthFindings.some((f) => f.code === 'disallowed_image_host' && f.field === 'services.s1'));
  assert.ok(healthFindings.some((f) => f.code === 'placeholder_images'));

  // 1b. Wire auditLicensedMedicalServices directly against applyRewaDefaults({})
  const rewaContentMod = loadTs('mkn-theme/src/lib/mken/rewa-content.ts');
  const rewaDefaultConfig = rewaContentMod.applyRewaDefaults({});
  const enabledSet = new Set(rewaDefaultConfig.enabled || []);
  const rewaServicesForAudit = rewaContentMod.REWA_CUSTOM_SERVICES.map((svc) => ({
    id: svc.id,
    title: svc.title,
    category: svc.category,
    enabled: enabledSet.has(svc.id),
  }));
  const defaultRewaMedicalViolations = healthMod.auditLicensedMedicalServices('rewa', rewaServicesForAudit);
  assert.strictEqual(
    defaultRewaMedicalViolations.length,
    0,
    `applyRewaDefaults must not enable unlicensed medical services, found: ${JSON.stringify(defaultRewaMedicalViolations)}`
  );

  // Confirm auditLicensedMedicalServices FAILS when any unlicensed medical service is enabled
  const unlicensedTest = healthMod.auditLicensedMedicalServices('rewa', [
    { id: 'rewa-physio', title: 'العلاج الطبيعي', enabled: true },
    { id: 'rewa-nutritionist', title: 'التغذية العلاجية', enabled: true },
    { id: 'rewa-dental', title: 'أسنان', enabled: true },
    { id: 'rewa-obgyn', title: 'نساء وولادة', enabled: false, hidden: true },
  ]);
  assert.strictEqual(unlicensedTest.length, 1, 'Enabled unlicensed medical service must be flagged');
  assert.strictEqual(unlicensedTest[0].field, 'services.rewa-dental');
  console.log('✅ 1. Image host checks, self-hosted saj placeholders, og:image fallback, and licensed medical service audit pass');

  // 2. KNOWN_CUSTOM_HOSTS (ronaq.store + www.ronaq.store + rewa.care), canonical, 308 straight to www.rewa.care, and cache
  const tenantHostMod = loadTs('mkn-theme/src/lib/mken/tenant-host.ts');
  assert.strictEqual(tenantHostMod.KNOWN_CUSTOM_HOSTS['ronaq.store'], 'ronaq');
  assert.strictEqual(tenantHostMod.KNOWN_CUSTOM_HOSTS['www.ronaq.store'], 'ronaq');
  assert.strictEqual(tenantHostMod.KNOWN_CUSTOM_HOSTS['rewa.care'], 'rewa');
  assert.strictEqual(tenantHostMod.KNOWN_CUSTOM_HOSTS['www.rewa.care'], 'rewa');
  assert.strictEqual(tenantHostMod.boundTenantFromHostname('ronaq.store'), 'ronaq');
  assert.strictEqual(tenantHostMod.boundTenantFromHostname('www.ronaq.store'), 'ronaq');

  const seoMod = loadTs('mkn-theme/src/lib/mken/seo.ts', {
    '@/lib/mken/tenant': {
      fetchTenantRow: async () => null,
      isPlatformSlug: () => false,
      toClientRecord: (r) => r,
    },
    '@/lib/mken/custom-domain': {
      tenantWebsiteUrl: async (slug) => `https://${slug}.mken.live/`,
      normalizeHostname: (raw) => {
        const h = String(raw || '').trim().toLowerCase().split(':')[0];
        if (!h || h.endsWith('.mken.live') || h === 'mken.live' || h === 'www.mken.live' || h === 'localhost') return null;
        return h;
      },
    },
  });

  assert.strictEqual(
    seoMod.resolveCanonicalOrigin('rewa', { requestHost: 'www.rewa.care' }),
    'https://www.rewa.care'
  );
  assert.strictEqual(
    seoMod.resolveCanonicalOrigin('rewa', { requestHost: 'rewa.mken.live', activeCustomHost: 'www.rewa.care' }),
    'https://www.rewa.care'
  );

  const routingMod = loadTs('mkn-theme/src/lib/mken/tenant-routing.ts', {
    '@/lib/mken/custom-domain': {
      normalizeHostname: (raw) => {
        const h = String(raw || '').trim().toLowerCase().split(':')[0];
        if (!h || h.endsWith('.mken.live') || h === 'mken.live' || h === 'www.mken.live' || h === 'localhost') return null;
        return h;
      },
    },
  });
  assert.strictEqual(
    routingMod.subdomainRedirectTarget('rewa.mken.live', 'rewa', 'rewa.care', '/services', '?ref=1'),
    'https://www.rewa.care/services?ref=1',
    'rewa.mken.live must 308 straight to www.rewa.care in one hop keeping path and query'
  );
  assert.strictEqual(
    routingMod.subdomainRedirectTarget('rewa.mken.live', 'rewa', 'www.rewa.care', '/book', '?service=rewa-physio'),
    'https://www.rewa.care/book?service=rewa-physio'
  );
  assert.strictEqual(
    routingMod.subdomainRedirectTarget('www.rewa.care', 'rewa', 'www.rewa.care', '/services'),
    null
  );

  // Verify activeHostnameForSlug caches briefly
  let dbCalls = 0;
  const customDomainMod = loadTs('mkn-theme/src/lib/mken/custom-domain.ts', {
    '@/lib/mken/tenant': {
      fetchTenantRow: async () => null,
      getTenantDb: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => {
                      dbCalls += 1;
                      return { data: { hostname: 'www.rewa.care' } };
                    },
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    },
    '@/lib/mken/saas': { saasFeaturesFromConfig: () => ({}) },
    '@/lib/mken/subscription-state': { isSubscriptionWithinGrace: () => true },
  });
  assert.strictEqual(await customDomainMod.activeHostnameForSlug('rewa'), 'www.rewa.care');
  assert.strictEqual(await customDomainMod.activeHostnameForSlug('rewa'), 'www.rewa.care');
  assert.strictEqual(dbCalls, 1, 'activeHostnameForSlug must cache result briefly instead of querying DB every request');
  console.log('✅ 2. Custom hosts (ronaq.store/www.ronaq.store), canonical, direct www.rewa.care 308, and slugHostCache pass');

  // 3. Stale saj defaults removed & social links only when enabled
  const defaultClientsMod = loadTs('mkn-theme/src/data/default-clients.ts');
  assert.strictEqual(defaultClientsMod.DEFAULT_CLIENTS.find((c) => c.slug === 'saj'), undefined);
  const defaultClientsSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/data/default-clients.ts'), 'utf8');
  assert.ok(!defaultClientsSrc.includes('saj_alreef'));

  const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
    '@supabase/supabase-js': { createClient: () => null },
  });
  const socialEnabledOnly = tenantMod.buildSocialLinksMap({
    instagram: { enabled: false, value: 'saj_alreef_sa' },
    tiktok: { enabled: true, value: 'real_saj' },
    snapchat: { value: 'missing_enabled_flag' },
  });
  assert.strictEqual(socialEnabledOnly.instagram, undefined);
  assert.strictEqual(socialEnabledOnly.snapchat, undefined);
  assert.strictEqual(socialEnabledOnly.tiktok, 'https://www.tiktok.com/@real_saj');
  console.log('✅ 3. Stale saj seed removed and social links only appear when enabled in config');

  // 4. Booking slots from workingHours (closed days, split shifts, fallback)
  const slotsMod = loadTs('mkn-theme/src/lib/mken/booking-slots.ts');
  const rewaHours = {
    start: '08:00',
    end: '22:00',
    friday: { closed: true },
    days: {
      saturday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      thursday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '20:00' }],
      friday: [],
    },
  };
  const fridaySlots = slotsMod.buildBookingSlotsForDate(rewaHours, '2026-12-11');
  assert.strictEqual(fridaySlots.closed, true);
  assert.strictEqual(fridaySlots.slots.length, 0);
  const thuSlots = slotsMod.buildBookingSlotsForDate(rewaHours, '2026-12-10');
  assert.deepStrictEqual(
    thuSlots.slots.map((s) => s.value),
    ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '16:00', '17:00', '18:00', '19:00']
  );
  assert.strictEqual(slotsMod.buildBookingSlotsForDate(null, '2026-12-11').usingDefault, true);
  console.log('✅ 4. Booking slots respect closed days, split shifts, and fallback only when unconfigured');

  // 5. Verified ratings & stats
  assert.strictEqual(healthMod.hasVerifiedRating('5.0', '12').valid, true);
  assert.strictEqual(healthMod.hasVerifiedRating('4.2', '').valid, false);
  assert.strictEqual(healthMod.hasVerifiedRating('4.2', 'تقييمات جوجل').valid, false);
  console.log('✅ 5. Rating verification rejects missing counts and placeholder text');

  // 6. isKnownTenantHostPath allows EVERY PAGE_REWRITES path and only 404s unknown paths / unknown /subscriber/* paths
  const publicRoutes = require(path.join(ROOT, 'mkn-theme/src/server/platform/public-routes.cjs'));
  for (const rule of publicRoutes.PAGE_REWRITES) {
    assert.strictEqual(
      routingMod.isKnownTenantHostPath(rule.source, 'rewa'),
      true,
      `PAGE_REWRITES path ${rule.source} must be allowed on tenant hosts`
    );
  }
  const extraKnownPaths = [
    '/',
    '/about',
    '/services',
    '/work',
    '/contact',
    '/book',
    '/store',
    '/queue',
    '/display',
    '/track',
    '/order',
    '/order/abc-123',
    '/orders/abc-123',
    '/kiosk',
    '/kitchen-display',
    '/ticket-print',
    '/invoice-print',
    '/staff',
    '/pricing',
    '/preview',
    '/license',
    '/admin-tables',
    '/subscriber/rewa',
    '/subscriber/rewa/services',
    '/subscriber/rewa/services/rewa-physio',
  ];
  for (const p of extraKnownPaths) {
    assert.strictEqual(routingMod.isKnownTenantHostPath(p, 'rewa'), true, `Known path ${p} must be allowed`);
  }
  const unknownPaths = [
    '/subscriber/rewa/unknown-subpage',
    '/subscriber/rewa/foo/bar',
    '/unknown-xyz-page',
    '/almahrusa',
  ];
  for (const p of unknownPaths) {
    assert.strictEqual(routingMod.isKnownTenantHostPath(p, 'rewa'), false, `Unknown path ${p} must 404`);
  }
  const proxySrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/proxy.ts'), 'utf8');
  assert.ok(proxySrc.includes('status: 404') && proxySrc.includes('noindex, nofollow'));
  console.log('✅ 6. All PAGE_REWRITES paths allowed; unknown paths and unknown /subscriber/* paths return 404 + noindex');

  // 7. Base64 logos via /api/brand-icon + SVG security headers + lazy loading
  const logoCropMod = loadTs('mkn-theme/src/lib/mken/logo-crop.ts');
  assert.strictEqual(logoCropMod.resolveLogoRenderSrc('data:image/png;base64,AAAA', 'rewa'), '/api/brand-icon/rewa');
  const brandIconSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/app/api/brand-icon/[[...slug]]/route.ts'), 'utf8');
  assert.ok(brandIconSrc.includes('X-Content-Type-Options'), '/api/brand-icon must set X-Content-Type-Options: nosniff');
  assert.ok(brandIconSrc.includes('nosniff'), '/api/brand-icon must set nosniff');
  assert.ok(
    brandIconSrc.includes("default-src 'none'; style-src 'unsafe-inline'"),
    '/api/brand-icon SVG responses must set strict CSP'
  );
  const sitePageSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/components/storefront/StorefrontSitePage.tsx'), 'utf8');
  assert.ok(sitePageSrc.includes('loading="lazy"'));
  console.log('✅ 7. Base64 logos route via /api/brand-icon with nosniff + SVG CSP and below-the-fold images lazy-load');

  // 8. Migration SQL & scripts/runbook checks
  const migrationPath = path.join(ROOT, 'supabase/migrations/20261209120000_tenants_saj_rewa_verified_data.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.ok(!/^\s*BEGIN\s*;/im.test(sql) && !/^\s*COMMIT\s*;/im.test(sql), 'Migration must not contain BEGIN/COMMIT');
  assert.ok(/CREATE OR REPLACE FUNCTION public\.mken_get_public_config/i.test(sql));
  assert.ok(/SECURITY DEFINER/i.test(sql));
  assert.ok(sql.includes("'phone', v_phone"), 'mken_get_public_config must keep live phone column behaviour');
  assert.ok(!sql.includes('hockeyCoaching') && !sql.includes('footballCoaching'), 'mken_get_public_config must not include hockey/football keys');
  assert.ok(sql.includes('المنصة الافتراضية'));
  assert.ok(sql.includes('منتجع رواء الاستشفائي الرقمي'));
  assert.ok(sql.includes('0148462524'));
  assert.ok(sql.includes("google_place_id = '0x15bdb9f8144e6c89:0x5cc4a7c24c3bf9a2'"));
  assert.ok(sql.includes("- 'dental-checkup' - 'gp-consultation'"), 'Migration must delete dental-checkup and gp-consultation junk keys');
  assert.ok(sql.includes("hostname = 'www.rewa.care'"), 'Migration must set rewa domain to www.rewa.care');
  assert.ok(sql.includes("type = 'restaurant'"), 'Migration must set saj type column to restaurant');
  assert.ok(sql.includes("google_place_id = '0x15bdc162e0b43c5b:0x65e61b92dc6b7894'"));
  assert.ok(sql.includes('/placeholders/restaurant-hero.svg'));
  assert.ok(sql.includes('{pages,work,gallery}'), 'Migration must clean saj pages.work.gallery googleusercontent URLs');
  assert.ok(sql.includes("'ronaq'"), 'Migration must include ronaq tenant row');
  assert.ok(sql.includes("'ronaq.store'") && sql.includes("'www.ronaq.store'"), 'Migration must include pending ronaq domains');
  assert.ok(!/DELETE\s+FROM/i.test(sql));

  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/tenants/migrate-tenant-media.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/tenants/audit-tenants.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/tenant-onboarding-runbook.md')));
  console.log('✅ 8. Migration SQL, ronaq/rewa/saj invariants, scripts, and runbook verified');

  console.log('\n🎉 All tenants saj/ronaq/rewa fixes and health tests passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
