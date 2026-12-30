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
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id === 'next/headers') {
      return {
        headers: async () => new Headers(),
        cookies: async () => ({ get: () => undefined }),
      };
    }
    if (id.startsWith('@/') || id.startsWith('./') || id.startsWith('../')) {
      const base = id.startsWith('@/')
        ? path.join('mkn-theme/src', id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        base + '.ts',
        base + '.tsx',
        base + '.js',
        base + '.json',
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
      if (found.endsWith('.json')) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      }
      return loadTs(found, stubs, cache);
    }
    try {
      return require(id);
    } catch {
      return require(path.join(ROOT, 'mkn-theme/node_modules', id));
    }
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

  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/placeholders/restaurant-hero.png')), 'Self-hosted saj PNG hero/og placeholder must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/placeholders/restaurant-hero.svg')), 'Self-hosted saj hero placeholder must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/placeholders/restaurant-service.svg')), 'Self-hosted saj service placeholder must exist');

  const ogFromSelfHostedPng = healthMod.resolveSafeOgImage(
    '/placeholders/restaurant-hero.png',
    '',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromSelfHostedPng, '/placeholders/restaurant-hero.png', 'Self-hosted PNG placeholder is allowed as og:image');

  const ogFromSvg = healthMod.resolveSafeOgImage(
    '/placeholders/restaurant-hero.svg',
    '',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromSvg, 'https://www.mken.live/brand/mken.png', 'SVG must not be emitted as og:image');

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
  assert.ok(
    publicRoutes.PAGE_REWRITES.some((r) => r.source === '/order' && r.destination === '/order.html'),
    'PAGE_REWRITES must map /order -> /order.html'
  );
  assert.ok(
    publicRoutes.PAGE_REWRITES.some((r) => r.source === '/order/' && r.destination === '/order.html'),
    'PAGE_REWRITES must map /order/ -> /order.html'
  );
  assert.ok(fs.existsSync(path.join(ROOT, 'mkn-theme/public/order.html')), 'mkn-theme/public/order.html must exist');
  for (const rule of publicRoutes.PAGE_REWRITES) {
    assert.strictEqual(
      routingMod.isKnownTenantHostPath(rule.source, 'rewa'),
      true,
      `PAGE_REWRITES path ${rule.source} must be allowed on tenant hosts`
    );
    assert.strictEqual(
      routingMod.isKnownTenantHostPath(rule.source, 'saj'),
      true,
      `PAGE_REWRITES path ${rule.source} must be allowed on saj tenant host`
    );
  }
  // Verify /order and /order/ resolve (not 404) on saj.mken.live and www.rewa.care
  for (const [host, expectedSlug] of [
    ['saj.mken.live', 'saj'],
    ['www.rewa.care', 'rewa'],
  ]) {
    const resolvedTenant = tenantHostMod.boundTenantFromHostname(host);
    assert.strictEqual(resolvedTenant, expectedSlug, `${host} must resolve to tenant ${expectedSlug}`);
    for (const p of ['/order', '/order/']) {
      assert.strictEqual(
        routingMod.isKnownTenantHostPath(p, resolvedTenant),
        true,
        `${host}${p} must resolve (not 404)`
      );
      const rewrite = publicRoutes.PAGE_REWRITES.find((r) => r.source === p);
      assert.strictEqual(rewrite && rewrite.destination, '/order.html', `${host}${p} must rewrite to /order.html`);
    }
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
    '/staff.html',
    '/privacy.html',
    '/terms.html',
    '/auth',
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
  assert.ok(proxySrc.includes('extractServiceRouteTarget') && proxySrc.includes('loadPublicStorefront'));
  assert.deepStrictEqual(
    routingMod.extractServiceRouteTarget('/subscriber/rewa/services/rewa-hijama', null),
    { slug: 'rewa', serviceId: 'rewa-hijama', isTenantAlias: false }
  );
  assert.deepStrictEqual(
    routingMod.extractServiceRouteTarget('/services/rewa-hijama', 'rewa'),
    { slug: 'rewa', serviceId: 'rewa-hijama', isTenantAlias: true }
  );
  assert.strictEqual(routingMod.extractServiceRouteTarget('/services/rewa-hijama', null), null);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/services/rewa-physio', 'rewa'), true);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/services/rewa-hijama', 'rewa'), true);

  const staticWhitelistPaths = [
    '/js/queue-client.js',
    '/css/order.css',
    '/css/style.css',
    '/assets/logo.png',
    '/data/tenants/rewa.json',
    '/brand/mken.png',
    '/placeholders/restaurant-hero.png',
    '/fonts/ibm-plex.woff2',
    '/icons/icon-192.png',
    '/manifest.json',
    '/sw.js',
    '/favicon.ico',
    '/robots.txt',
  ];
  for (const hostSlug of ['demo', 'saj', 'rewa']) {
    for (const staticPath of staticWhitelistPaths) {
      assert.strictEqual(
        routingMod.isKnownTenantHostPath(staticPath, hostSlug),
        true,
        `Static asset ${staticPath} must be whitelisted on ${hostSlug} tenant host`
      );
      assert.strictEqual(
        routingMod.isStaticAssetPath(staticPath),
        true,
        `isStaticAssetPath(${staticPath}) must return true`
      );
    }
  }
  assert.strictEqual(routingMod.isKnownTenantHostPath('/unknown-assets/app.js', 'demo'), false);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/js', 'demo'), false);
  console.log('✅ 6. All PAGE_REWRITES paths and static asset whitelist allowed; unknown paths, unknown /subscriber/* and unknown service routes return pre-streaming 404 + noindex');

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
  assert.ok(sql.includes('/placeholders/restaurant-hero.png'), 'saj must use PNG (not SVG) for og:image');
  assert.ok(sql.includes('{pages}') && sql.includes('gallery'), 'Migration must clean saj pages.work.gallery googleusercontent URLs');
  assert.ok(sql.includes("'ronaq'"), 'Migration must include ronaq tenant row');
  assert.ok(sql.includes("'ronaq.store'") && sql.includes("'www.ronaq.store'"), 'Migration must include pending ronaq domains');
  assert.ok(sql.includes('ON CONFLICT (domain) DO NOTHING'), 'mken_tenant_domains insert must conflict on domain, not hostname');
  assert.ok(!sql.includes('ON CONFLICT (hostname)'), 'mken_tenant_domains has no unique constraint on hostname');
  assert.ok(!/DELETE\s+FROM/i.test(sql));

  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/tenants/migrate-tenant-media.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/tenants/audit-tenants.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/tenant-onboarding-runbook.md')));
  console.log('✅ 8. Migration SQL, ronaq/rewa/saj invariants, scripts, and runbook verified');

  // 9. Execute migration against a local Postgres (PGlite) replica of the LIVE schema
  const { PGlite } = require('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`
      DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      CREATE TABLE public.mken_saas_clients (
        tenant_slug text PRIMARY KEY,
        business_name text,
        email text,
        phone text,
        whatsapp text,
        subscription_status text,
        subscription_tier text,
        subscription_end timestamptz,
        config_data jsonb DEFAULT '{}'::jsonb,
        updated_at timestamptz DEFAULT now()
      );

      -- Exact LIVE schema for public.mken_tenant_domains:
      -- domain text NOT NULL UNIQUE, NO unique on hostname,
      -- status CHECK in (active, pending_dns, verifying, error, disabled).
      CREATE TABLE public.mken_tenant_domains (
        id serial PRIMARY KEY,
        tenant_slug text NOT NULL,
        domain text NOT NULL UNIQUE,
        hostname text,
        status text NOT NULL DEFAULT 'pending_dns'
          CHECK (status IN ('active', 'pending_dns', 'verifying', 'error', 'disabled')),
        vercel_verified boolean DEFAULT false,
        ssl_ready boolean DEFAULT false,
        updated_at timestamptz DEFAULT now()
      );

      -- Pre-migration baseline mken_get_public_config
      CREATE FUNCTION public.mken_get_public_config(p_tenant_slug text)
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $fn$
      DECLARE
        v_config jsonb;
        v_business_name text;
        v_phone text;
        v_sub_status text;
        v_sub_end text;
        v_sub_tier text;
        v_email text;
      BEGIN
        SELECT config_data, business_name, phone, subscription_status, subscription_end, subscription_tier, email
        INTO v_config, v_business_name, v_phone, v_sub_status, v_sub_end, v_sub_tier, v_email
        FROM public.mken_saas_clients
        WHERE tenant_slug = p_tenant_slug;
        IF NOT FOUND THEN RETURN NULL; END IF;
        v_config := COALESCE(v_config, '{}'::jsonb);
        RETURN jsonb_build_object(
          'brand', COALESCE(v_config->'brand', jsonb_build_object('name', v_business_name, 'tagline', 'مرحباً بك في موقعنا', 'logo', '')),
          'theme', COALESCE(v_config->'theme', jsonb_build_object()),
          'phone', v_phone,
          'payment', jsonb_build_object(
            'enabled', COALESCE((v_config->'payment'->>'enabled')::boolean, false),
            'provider', COALESCE(v_config->'payment'->>'provider', 'moyasar'),
            'publishableKey', COALESCE(v_config->'payment'->>'publishableKey', ''),
            'requirePayment', COALESCE((v_config->'payment'->>'requirePayment')::boolean, false),
            'sandbox', COALESCE((v_config->'payment'->>'sandbox')::boolean, true),
            'currency', COALESCE(v_config->'payment'->>'currency', 'SAR')
          ),
          'whatsappApi', jsonb_build_object(
            'enabled', COALESCE((v_config->'whatsappApi'->>'enabled')::boolean, false),
            'provider', COALESCE(v_config->'whatsappApi'->>'provider', 'none'),
            'sendConfirmation', COALESCE((v_config->'whatsappApi'->>'sendConfirmation')::boolean, true),
            'sendReminder', COALESCE((v_config->'whatsappApi'->>'sendReminder')::boolean, true)
          ),
          'enabledActivities', COALESCE(v_config->'enabledActivities', '[]'::jsonb),
          'booking', COALESCE(v_config->'booking', jsonb_build_object()),
          'business_name', v_business_name,
          'email', v_email,
          'subscription_status', v_sub_status,
          'subscription_end', v_sub_end,
          'subscription_tier', v_sub_tier
        );
      END;
      $fn$;
    `);

    const dirtyRewaConfig = {
      name: 'رواء',
      phone: '0501234567',
      whatsapp: '966501234567',
      social: { whatsapp: { enabled: true, value: '966501234567' } },
      activities: {
        healthcare: { title: 'الرعاية الطبية', shortTitle: 'طبي', tagline: 'طب بديل ومجمع طبي وتأهيل' },
      },
      services: {
        'dental-checkup': { enabled: true, title: 'فحص أسنان' },
        'gp-consultation': { enabled: true, title: 'استشارة طبيب عام' },
        'rewa-hijama': { enabled: true, title: 'حجامة', category: 'الطب البديل', description: 'جلسة حجامة علاجية' },
        'rewa-healing-caves': { enabled: true, title: 'كهوف استشفائية', category: 'الطب البديل', description: 'تجربة الكهوف الاستشفائية ضمن مسار الطب البديل' },
        'rewa-cancer-rehab': { enabled: true, title: 'تأهيل التعافي من السرطان', category: 'التأهيل النفسي والجسدي' },
        'rewa-physio': { enabled: true, title: 'العلاج الطبيعي', category: 'المجمع الطبي' },
        'rewa-nutritionist': { enabled: true, title: 'أخصائي تغذية', category: 'عيادة السمنة والدايت' },
      },
      ads: {
        secondary: [
          { id: 'rewa-ad-nutrition', enabled: true, title: 'السمنة والتغذية العلاجية', text: 'عيادة السمنة والتغذية العلاجية — احجز استشارتك أو اشتراك الوجبات.' },
          { id: 'rewa-ad-general-medicine', title: 'المجمع الطبي' },
          { id: 'rewa-ad-complementary', title: 'الطب البديل' },
          { id: 'rewa-ad-sports', title: 'النادي الرياضي' },
        ],
      },
      pages: {
        about: {
          story: 'طب بديل ومجمع طبي وعيادة سمنة',
          vision: 'وجهة الاستشفاء والعلاج والتأهيل',
          mission: 'من حجز الحجامة والكهوف إلى عيادات المجمع',
          values: [
            { title: 'الطب البديل', text: 'حجامة، كهوف استشفائية، ورحلات علاجية' },
            { title: 'المجمع الطبي', text: 'أسنان، أطفال، نساء وولادة، طوارئ' },
            { title: 'التأهيل النفسي والجسدي', text: 'سرطان وإدمان وأزمات نفسية' },
          ],
          credentials: [
            { title: 'المدينة المنورة', text: 'حضور محلي' },
            { title: 'مسار حجز واضح', text: 'الطب البديل يُحجز من الموقع' },
          ],
        },
        services: {
          processSteps: [
            { title: 'اختر القسم', text: 'طب بديل، مجمع طبي، تأهيل' },
            { title: 'احجز أو استفسر', text: 'خدمات الطب البديل تُحجز مباشرة' },
            { title: 'نرحب بك', text: 'عيادات وأندية' },
          ],
        },
        work: {
          cases: [
            { title: 'الجمعية', challenge: 'الجمعية ليست عيادة؛ دورها الإعلان عن الدورات المعتمدة.', solution: 'مسار واضح', result: 'تنظيم' },
            { title: 'فعاليات', challenge: 'تعلن في حينها', solution: 'بطاقة الفعاليات', result: 'وضوح' },
            { title: 'ركن المبيعات والمكتبة', challenge: 'ركن داخلي', solution: 'واجهة تسويقية', result: 'امتداد لتجربة الاستشفاء: منتج وقراءة بجانب العيادة والنادي.' },
            { title: 'الشقق الخدمية', challenge: 'بعض البرامج تحتاج مكوثاً قريباً من العيادات والأندية.', solution: 'سكن مهيأ', result: 'راحة' },
          ],
        },
      },
    };

    const dirtySajConfig = {
      name: 'صحن وصاج',
      reviewsCount: 'تقييمات جوجل',
      heroImage: 'https://lh3.googleusercontent.com/p/dead-hero=s1600',
      services: {
        'shawarma': { title: 'شاورما صاج', image: 'https://lh3.googleusercontent.com/p/dead-svc=s800' },
      },
      pages: {
        work: {
          gallery: [
            { image: 'https://lh3.googleusercontent.com/p/dead-gal=s800' },
            { image: '/placeholders/restaurant-service.svg' },
          ],
        },
      },
    };

    await db.query(
      `INSERT INTO public.mken_saas_clients (tenant_slug, business_name, email, phone, subscription_status, subscription_tier, subscription_end, config_data)
       VALUES
         ('rewa', 'رواء', 'rewa@example.com', '0501234567', 'active', 'pro', '2027-01-01T00:00:00Z', $1::jsonb),
         ('saj', 'صحن وصاج', 'saj@example.com', '0509999999', 'active', 'growth', '2027-01-01T00:00:00Z', $2::jsonb),
         ('almahrusa', 'المنصة الافتراضية', 'almahrusa@example.com', '0501111111', 'active', 'growth', '2027-01-01T00:00:00Z', '{"brand":{"name":"المحروسة","tagline":"ضيافة","logo":""}}'::jsonb),
         ('demo', 'المنصة الافتراضية', 'demo@example.com', '0502222222', 'trial', 'growth', '2027-01-01T00:00:00Z', '{"brand":{"name":"متجر تجريبي","tagline":"تجربة","logo":""}}'::jsonb),
         ('rewaq', 'المنصة الافتراضية', 'rewaq@example.com', '0503333333', 'active', 'pro', '2027-01-01T00:00:00Z', '{"brand":{"name":"رواق","tagline":"إقامة","logo":""}}'::jsonb),
         ('almasabi', 'المصابي', 'almasabi@example.com', '0504444444', 'active', 'pro', '2027-01-01T00:00:00Z', '{"brand":{"name":"المصابي","tagline":"أصالة","logo":""},"enabledActivities":["restaurant"]}'::jsonb),
         ('default', 'مكّن', 'default@example.com', '0505555555', 'active', 'growth', '2027-01-01T00:00:00Z', '{"brand":{"name":"مكّن","tagline":"منصة","logo":""},"enabledActivities":["commerce"]}'::jsonb),
         ('whash', 'وحش', 'whash@example.com', '0506666666', 'active', 'pro', '2027-01-01T00:00:00Z', '{"brand":{"name":"وحش","tagline":"لياقة","logo":""},"enabledActivities":["fitness"]}'::jsonb)`,
      [JSON.stringify(dirtyRewaConfig), JSON.stringify(dirtySajConfig)]
    );

    await db.exec(`
      INSERT INTO public.mken_tenant_domains (tenant_slug, domain, hostname, status, vercel_verified, ssl_ready)
      VALUES ('rewa', 'rewa.care', 'rewa.care', 'active', true, true);
    `);

    // Snapshot pre-migration mken_get_public_config output for almasabi, default, whash
    const unchangedSlugs = ['almasabi', 'default', 'whash'];
    const beforeConfigs = {};
    for (const slug of unchangedSlugs) {
      const r = await db.query('SELECT public.mken_get_public_config($1) AS cfg', [slug]);
      beforeConfigs[slug] = r.rows[0].cfg;
    }

    // Run migration TWICE to verify live-schema compatibility and idempotency
    await db.exec(sql);
    await db.exec(sql);

    // 9a. Verify mken_tenant_domains rows (rewa updated, ronaq pending_dns with domain + hostname)
    const domainsRes = await db.query(
      'SELECT tenant_slug, domain, hostname, status FROM public.mken_tenant_domains ORDER BY tenant_slug, domain'
    );
    assert.deepStrictEqual(domainsRes.rows, [
      { tenant_slug: 'rewa', domain: 'rewa.care', hostname: 'www.rewa.care', status: 'active' },
      { tenant_slug: 'ronaq', domain: 'ronaq.store', hostname: 'ronaq.store', status: 'pending_dns' },
      { tenant_slug: 'ronaq', domain: 'www.ronaq.store', hostname: 'www.ronaq.store', status: 'pending_dns' },
    ]);

    // 9b. Verify rewa phone column untouched (mobile), config_data.phone = 0148462524,
    //     post-migration copy clean, and auditLicensedMedicalServices passes over post-migration config
    const rewaRow = (await db.query("SELECT phone, config_data FROM public.mken_saas_clients WHERE tenant_slug = 'rewa'")).rows[0];
    assert.strictEqual(rewaRow.phone, '0501234567', 'rewa phone column (mobile) must remain unchanged');
    assert.strictEqual(rewaRow.config_data.phone, '0148462524', 'rewa config_data.phone must be 0148462524');
    assert.strictEqual(rewaRow.config_data.whatsapp, '966501234567', 'rewa config_data.whatsapp must remain untouched');
    assert.strictEqual(rewaRow.config_data.social.whatsapp.value, '966501234567', 'rewa social.whatsapp must remain untouched');
    assert.strictEqual(rewaRow.config_data.services['dental-checkup'], undefined);
    assert.strictEqual(rewaRow.config_data.services['gp-consultation'], undefined);

    const forbiddenCopyRe = /حجام|كهف|كهوف|طب بديل|سرطان|إدمان|ادمان|جلطات|أزمات نفسية|نفسي|مجمع طبي|عياد/;
    const postMigrationRewaJson = JSON.stringify(rewaRow.config_data);
    assert.strictEqual(
      forbiddenCopyRe.test(postMigrationRewaJson),
      false,
      `Post-migration rewa config_data still contains forbidden medical/clinic copy: ${postMigrationRewaJson.match(forbiddenCopyRe)}`
    );
    assert.ok(
      rewaRow.config_data.ads.secondary[0].text.includes('التغذية العلاجية والوجبات الصحية'),
      'ads.secondary[0].text must replace عيادة السمنة والتغذية العلاجية'
    );
    assert.ok(
      rewaRow.config_data.pages.work.cases[2].result.includes('العلاج الطبيعي والتغذية'),
      'pages.work.cases[2].result must replace العيادة with العلاج الطبيعي والتغذية'
    );
    assert.ok(
      rewaRow.config_data.pages.work.cases[3].challenge.includes('العلاج الطبيعي والتغذية'),
      'pages.work.cases[3].challenge must replace العيادات with العلاج الطبيعي والتغذية'
    );

    const postMigrationEnabled = new Set(rewaRow.config_data.enabled || []);
    const postMigrationServices = Object.entries(rewaRow.config_data.services || {}).map(([id, svc]) => ({
      id,
      ...(svc || {}),
      enabled: svc && svc.enabled !== undefined ? svc.enabled : postMigrationEnabled.has(id),
    }));
    for (const cs of rewaRow.config_data.customServices || []) {
      postMigrationServices.push({ ...cs, enabled: postMigrationEnabled.has(cs.id) });
    }
    const postMigrationMedicalFindings = healthMod.auditLicensedMedicalServices('rewa', postMigrationServices);
    assert.strictEqual(
      postMigrationMedicalFindings.length,
      0,
      `Post-migration rewa config failed auditLicensedMedicalServices: ${JSON.stringify(postMigrationMedicalFindings)}`
    );

    // 9c. Verify ronaq row uses real ronaq.store data, normal 14-day trial, unclaimed, no owner, no invented tagline
    const ronaqRow = (
      await db.query(
        "SELECT slug, name, business_name, type, email, phone, subscription_status, subscription_tier, subscription_end, claim_status, owner_id, config_data FROM public.mken_saas_clients WHERE tenant_slug = 'ronaq'"
      )
    ).rows[0];
    assert.strictEqual(ronaqRow.name, 'شركة رونق الخيال');
    assert.strictEqual(ronaqRow.business_name, 'شركة رونق الخيال');
    assert.strictEqual(ronaqRow.type, 'maintenance');
    assert.strictEqual(ronaqRow.email, 'info@ronaq.store');
    assert.strictEqual(ronaqRow.phone, '9665056138908');
    assert.strictEqual(ronaqRow.subscription_status, 'trial');
    assert.notStrictEqual(ronaqRow.subscription_tier, 'pro');
    assert.strictEqual(ronaqRow.claim_status, 'unclaimed');
    assert.strictEqual(ronaqRow.owner_id, null);
    const trialDays = (new Date(ronaqRow.subscription_end).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
    assert.ok(trialDays > 13 && trialDays < 15, `ronaq subscription_end must be a 14-day trial, got ${trialDays.toFixed(2)} days`);
    assert.strictEqual(ronaqRow.config_data.featuredActivity, 'maintenance');
    assert.deepStrictEqual(ronaqRow.config_data.enabledActivities, ['maintenance']);
    assert.strictEqual(ronaqRow.config_data.location, 'جدة');
    assert.strictEqual(ronaqRow.config_data.phone, '9665056138908');
    assert.strictEqual(ronaqRow.config_data.social.whatsapp.value, '9665056138908');
    assert.strictEqual(ronaqRow.config_data.brand.tagline, '', 'ronaq must have no invented tagline');
    assert.strictEqual(ronaqRow.config_data.demoNotice, undefined, 'ronaq must have no invented demoNotice');

    // 9d. Verify saj ogImage is PNG (not SVG) and googleusercontent URLs removed
    const sajRow = (await db.query("SELECT type, config_data FROM public.mken_saas_clients WHERE tenant_slug = 'saj'")).rows[0];
    assert.strictEqual(sajRow.type, 'restaurant');
    assert.strictEqual(sajRow.config_data.ogImage, '/placeholders/restaurant-hero.png');
    assert.strictEqual(sajRow.config_data.heroImage, '/placeholders/restaurant-hero.png');
    assert.strictEqual(JSON.stringify(sajRow.config_data).includes('googleusercontent.com'), false);

    // 9e. Verify mken_get_public_config fixes almahrusa, demo, rewaq AND keeps almasabi, default, whash identical
    assert.strictEqual((await db.query("SELECT public.mken_get_public_config('almahrusa') AS cfg")).rows[0].cfg.business_name, 'المحروسة');
    assert.strictEqual((await db.query("SELECT public.mken_get_public_config('demo') AS cfg")).rows[0].cfg.business_name, 'متجر تجريبي');
    assert.strictEqual((await db.query("SELECT public.mken_get_public_config('rewaq') AS cfg")).rows[0].cfg.business_name, 'رواق');
    for (const slug of unchangedSlugs) {
      const after = (await db.query('SELECT public.mken_get_public_config($1) AS cfg', [slug])).rows[0].cfg;
      assert.deepStrictEqual(after, beforeConfigs[slug], `mken_get_public_config(${slug}) output must remain identical`);
    }
    // 9f. Execute 20261210020000_ronaq_phone_fix.sql twice (idempotency) and verify phone/whatsapp/config_data replacement
    const ronaqFixSql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/20261210020000_ronaq_phone_fix.sql'),
      'utf8'
    );
    await db.exec("UPDATE public.mken_saas_clients SET whatsapp = '9665056138908' WHERE tenant_slug = 'ronaq';");
    await db.exec(ronaqFixSql);
    await db.exec(ronaqFixSql);
    const ronaqFixed = (
      await db.query("SELECT phone, whatsapp, config_data FROM public.mken_saas_clients WHERE tenant_slug = 'ronaq'")
    ).rows[0];
    assert.strictEqual(ronaqFixed.phone, '966530006585', 'ronaq phone must be updated to 966530006585');
    assert.strictEqual(ronaqFixed.whatsapp, '966530006585', 'ronaq whatsapp must be updated to 966530006585');
    assert.strictEqual(ronaqFixed.config_data.phone, '966530006585', 'ronaq config_data.phone must be updated to 966530006585');
    assert.strictEqual(ronaqFixed.config_data.social.whatsapp.value, '966530006585', 'ronaq social.whatsapp must be updated to 966530006585');

    console.log('✅ 9. Local Postgres (PGlite) live-schema migration test passed (domains, rewa copy/phone/audit, ronaq + phone fix, saj PNG, RPC regression)');

    // 10. Render loadPublicStorefront('rewa') + localBusinessJsonLd with NO DB (Supabase env unset)
    //     AND with the post-migration PGlite config; assert zero forbidden terms and /subscriber/rewa/services/rewa-hijama 404.
    const STRICT_FORBIDDEN_RE = /حجام|كهف|كهوف|طب بديل|سرطان|إدمان|نفسي|عياد|hijama|cave|cancer|addiction|psych/i;
    const savedEnv = {};
    for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    try {
      const commonRenderStubs = {
        '@supabase/supabase-js': { createClient: () => null },
        '@/lib/mken/custom-domain': {
          tenantWebsiteUrl: async () => 'https://www.rewa.care/',
          normalizeHostname: (raw) => {
            const h = String(raw || '').trim().toLowerCase().split(':')[0];
            if (!h || h.endsWith('.mken.live') || h === 'mken.live' || h === 'www.mken.live' || h === 'localhost') return null;
            return h;
          },
        },
      };

      // 10a. NO DB (Supabase env unset)
      const noDbCache = new Map();
      const catalogNoDb = loadTs('mkn-theme/src/lib/mken/catalog.ts', commonRenderStubs, noDbCache);
      const seoNoDb = loadTs('mkn-theme/src/lib/mken/seo.ts', commonRenderStubs, noDbCache);
      const sfNoDb = await catalogNoDb.loadPublicStorefront('rewa');
      assert.ok(sfNoDb, 'loadPublicStorefront("rewa") must resolve without DB');
      const ldNoDb = await seoNoDb.localBusinessJsonLd(sfNoDb.client);
      const noDbBlob = JSON.stringify({ storefront: sfNoDb, jsonLd: ldNoDb });
      assert.strictEqual(
        STRICT_FORBIDDEN_RE.test(noDbBlob),
        false,
        `NO-DB storefront/JSON-LD for rewa leaked forbidden term: ${noDbBlob.match(STRICT_FORBIDDEN_RE)}`
      );
      assert.strictEqual(
        sfNoDb.catalog.services.find((s) => s.id === 'rewa-hijama'),
        undefined,
        'rewa-hijama must not exist in NO-DB public catalog'
      );

      // 10b. Post-migration PGlite config
      const postMigRow = {
        tenant_slug: 'rewa',
        slug: 'rewa',
        name: 'منتجع رواء الاستشفائي الرقمي',
        business_name: 'منتجع رواء الاستشفائي الرقمي',
        phone: rewaRow.phone,
        email: 'rewa@example.com',
        subscription_status: 'active',
        config_data: rewaRow.config_data,
      };
      const baseTenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', commonRenderStubs);
      const postMigStubs = {
        ...commonRenderStubs,
        '@/lib/mken/tenant': {
          ...baseTenantMod,
          fetchTenantRow: async (slug) => (slug === 'rewa' ? postMigRow : null),
          writeTenantConfig: async () => true,
        },
      };
      const postCache = new Map();
      const catalogPost = loadTs('mkn-theme/src/lib/mken/catalog.ts', postMigStubs, postCache);
      const seoPost = loadTs('mkn-theme/src/lib/mken/seo.ts', postMigStubs, postCache);
      const sfPost = await catalogPost.loadPublicStorefront('rewa');
      assert.ok(sfPost, 'loadPublicStorefront("rewa") must resolve with post-migration config');
      const ldPost = await seoPost.localBusinessJsonLd(sfPost.client);
      const postBlob = JSON.stringify({ storefront: sfPost, jsonLd: ldPost });
      assert.strictEqual(
        STRICT_FORBIDDEN_RE.test(postBlob),
        false,
        `Post-migration storefront/JSON-LD for rewa leaked forbidden term: ${postBlob.match(STRICT_FORBIDDEN_RE)}`
      );
      assert.strictEqual(
        sfPost.catalog.services.find((s) => s.id === 'rewa-hijama'),
        undefined,
        'rewa-hijama must not exist in post-migration public catalog'
      );

      // 10c. Verify /subscriber/rewa/services/rewa-hijama triggers notFound()
      const NOT_FOUND_ERR = new Error('NEXT_NOT_FOUND');
      const servicePageMod = loadTs(
        'mkn-theme/src/app/subscriber/[slug]/services/[serviceId]/page.tsx',
        {
          ...postMigStubs,
          'next/navigation': {
            notFound: () => {
              throw NOT_FOUND_ERR;
            },
          },
          'next/link': { __esModule: true, default: () => null },
          'lucide-react': new Proxy({}, { get: () => () => null }),
          '@/lib/mken/catalog': catalogPost,
          '@/lib/mken/seo': seoPost,
        },
        new Map()
      );
      await assert.rejects(
        () =>
          servicePageMod.default({
            params: Promise.resolve({ slug: 'rewa', serviceId: 'rewa-hijama' }),
          }),
        (err) => err === NOT_FOUND_ERR,
        '/subscriber/rewa/services/rewa-hijama must call notFound()'
      );
      await assert.rejects(
        () =>
          servicePageMod.generateMetadata({
            params: Promise.resolve({ slug: 'rewa', serviceId: 'rewa-hijama' }),
          }),
        (err) => err === NOT_FOUND_ERR,
        '/subscriber/rewa/services/rewa-hijama generateMetadata must call notFound() for real HTTP 404'
      );

      // 10d. Verify extractTenantOffers omits customServices not in config.enabled or disabled/hidden
      const customFilterTenantStubs = {
        ...commonRenderStubs,
        '@/lib/mken/tenant': {
          ...baseTenantMod,
          fetchTenantRow: async () => ({
            tenant_slug: 'custom-test',
            business_name: 'Test',
            config_data: {
              enabled: ['allowed-svc'],
              services: { 'hidden-svc': { enabled: false, hidden: true } },
              customServices: [
                { id: 'allowed-svc', title: 'Allowed Service', price: '100' },
                { id: 'unlisted-svc', title: 'Unlisted Service', price: '200' },
                { id: 'hidden-svc', title: 'Hidden Service', price: '300' },
              ],
            },
          }),
        },
      };
      const seoFilterMod = loadTs('mkn-theme/src/lib/mken/seo.ts', customFilterTenantStubs, new Map());
      const filterLd = await seoFilterMod.localBusinessJsonLd({
        slug: 'custom-test',
        name: 'Test',
        type: 'other',
      });
      const emittedOffers = filterLd['@graph'][0].hasOfferCatalog?.itemListElement || [];
      assert.deepStrictEqual(
        emittedOffers.map((o) => o.itemOffered.name),
        ['Allowed Service'],
        'extractTenantOffers must only emit enabled, non-hidden customServices'
      );

      console.log('✅ 10. loadPublicStorefront + localBusinessJsonLd (NO DB & post-migration), /subscriber/rewa/services/rewa-hijama 404, and extractTenantOffers filter passed');
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v !== undefined) process.env[k] = v;
      }
    }
  } finally {
    await db.close();
  }

  console.log('\n🎉 All tenants saj/ronaq/rewa fixes and health tests passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
