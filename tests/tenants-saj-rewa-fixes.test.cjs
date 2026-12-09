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
  console.log('🧪 Tenants (saj/rewa) Fixes, Health Rules & Migration Tests');
  console.log('====================================================\n');

  // Fix 1: Images, og:image fallback, and tenant-health rules (disallowed hosts, placeholder flag, licensed medical services)
  const healthMod = loadTs('mkn-theme/src/lib/mken/tenant-health.ts');

  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://lh3.googleusercontent.com/p/AF1Qip=s1600'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://images.unsplash.com/photo-1555396273-367ea4eb4db5'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://sandbox.imgix.net/food.jpg'), true);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('/rewa/hero.web.jpg'), false);
  assert.strictEqual(healthMod.isDisallowedExternalImageHost('https://www.mken.live/brand/rewa.png'), false);

  const ogFromUnsplash = healthMod.resolveSafeOgImage(
    'https://images.unsplash.com/photo-1555396273-367ea4eb4db5',
    'data:image/png;base64,iVBORw0KGgo=',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromUnsplash, '/api/brand-icon/saj', 'Disallowed hero host must fall back to brand logo route for og:image');

  const ogFromGoogle = healthMod.resolveSafeOgImage(
    'https://lh3.googleusercontent.com/p/dead',
    '',
    'saj',
    'https://www.mken.live/brand/mken.png'
  );
  assert.strictEqual(ogFromGoogle, 'https://www.mken.live/brand/mken.png', 'Fallback to platform icon when logo is missing');

  const healthFindings = healthMod.auditTenantHealth({
    slug: 'saj',
    heroImage: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5',
    imagesArePlaceholders: true,
    services: [{ id: 's1', title: 'شاورما صاج', image: 'https://lh3.googleusercontent.com/p/dead' }],
  });
  assert.ok(healthFindings.some((f) => f.code === 'disallowed_image_host' && f.field === 'heroImage'));
  assert.ok(healthFindings.some((f) => f.code === 'disallowed_image_host' && f.field === 'services.s1'));
  assert.ok(healthFindings.some((f) => f.code === 'placeholder_images'));

  // Owner decision: Rewa licensed medical services health rule
  const rewaMedicalFindings = healthMod.auditTenantHealth({
    slug: 'rewa',
    services: [
      { id: 'rewa-physio', title: 'العلاج الطبيعي', enabled: true },
      { id: 'rewa-nutritionist', title: 'التغذية العلاجية', enabled: true },
      { id: 'rewa-apartments', title: 'الشقق الخدمية', enabled: true },
      { id: 'rewa-dental', title: 'أسنان', enabled: true },
      { id: 'rewa-obgyn', title: 'نساء وولادة', enabled: false, hidden: true },
    ],
  });
  assert.strictEqual(rewaMedicalFindings.length, 1, `Expected only unlicensed enabled dental to be flagged, got ${rewaMedicalFindings.length}`);
  assert.strictEqual(rewaMedicalFindings[0].code, 'unlicensed_medical_service');
  assert.strictEqual(rewaMedicalFindings[0].field, 'services.rewa-dental');
  console.log('✅ 1. Image host checks, og:image fallback, placeholder audit, and licensed medical service rule pass');

  // Fix 2: Canonical / og:url on bound custom host + 308 redirect from subdomain to active custom domain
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
    seoMod.resolveCanonicalOrigin('rewa', { requestHost: 'rewa.care' }),
    'https://rewa.care',
    'Bound custom host rewa.care must be canonical origin'
  );
  assert.strictEqual(
    seoMod.resolveCanonicalOrigin('rewa', { requestHost: 'rewa.mken.live', activeCustomHost: 'rewa.care' }),
    'https://rewa.care',
    'Active custom host must win over subdomain'
  );
  const rewaMeta = seoMod.tenantPageMetadata(
    {
      slug: 'rewa',
      name: 'منتجع رواء الاستشفائي الرقمي',
      tagline: '',
      subtitle: '',
      type: 'other',
      phone: '0148462524',
      whatsapp: '',
      location: 'المدينة المنورة',
      rating: '5.0',
      reviewsCount: '12',
      heroImage: 'https://images.unsplash.com/photo-1629909613654-28e377c37b09',
      logo: 'data:image/png;base64,iVBORw0KGgo=',
      demoNotice: '',
      theme: 'custom-rewa',
    },
    'https://rewa.care'
  );
  assert.strictEqual(rewaMeta.alternates.canonical, 'https://rewa.care');
  assert.strictEqual(rewaMeta.openGraph.url, 'https://rewa.care');
  assert.strictEqual(rewaMeta.openGraph.images[0].url, '/api/brand-icon/rewa', 'og:image must fall back to brand logo for unsplash hero');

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
    'https://rewa.care/services?ref=1',
    'rewa.mken.live should 308 to rewa.care when active custom domain exists'
  );
  assert.strictEqual(
    routingMod.subdomainRedirectTarget('rewa.care', 'rewa', 'rewa.care', '/services'),
    null,
    'Already on custom domain should not redirect'
  );
  console.log('✅ 2. Canonical, og:url on custom host, and 308 subdomain-to-custom-domain redirect pass');

  // Fix 3: Remove stale saj defaults & show social links only if enabled in config
  const defaultClientsMod = loadTs('mkn-theme/src/data/default-clients.ts');
  const staleSaj = defaultClientsMod.DEFAULT_CLIENTS.find((c) => c.slug === 'saj');
  assert.strictEqual(staleSaj, undefined, 'Stale saj seed must be removed from DEFAULT_CLIENTS');
  const defaultClientsSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/data/default-clients.ts'), 'utf8');
  assert.ok(!defaultClientsSrc.includes('saj_alreef'), 'saj_alreef social defaults must be removed');

  const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
    '@supabase/supabase-js': { createClient: () => null },
  });
  const socialEnabledOnly = tenantMod.buildSocialLinksMap({
    instagram: { enabled: false, value: 'saj_alreef_sa' },
    tiktok: { enabled: true, value: 'real_saj' },
    snapchat: { value: 'missing_enabled_flag' },
  });
  assert.strictEqual(socialEnabledOnly.instagram, undefined, 'Disabled social link must not appear');
  assert.strictEqual(socialEnabledOnly.snapchat, undefined, 'Social link without enabled=true must not appear');
  assert.strictEqual(socialEnabledOnly.tiktok, 'https://www.tiktok.com/@real_saj', 'Enabled social link must appear');
  console.log('✅ 3. Stale saj seed removed and social links only appear when enabled in config');

  // Fix 4: Booking time slots from tenant workingHours (closed days, split shifts, fallback only when unconfigured)
  const slotsMod = loadTs('mkn-theme/src/lib/mken/booking-slots.ts');
  const rewaHours = {
    start: '08:00',
    end: '22:00',
    friday: { closed: true },
    days: {
      saturday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      sunday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      monday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      tuesday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      wednesday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '22:00' }],
      thursday: [{ start: '08:00', end: '14:00' }, { start: '16:00', end: '20:00' }],
      friday: [],
    },
  };
  // 2026-12-11 is Friday
  const fridaySlots = slotsMod.buildBookingSlotsForDate(rewaHours, '2026-12-11');
  assert.strictEqual(fridaySlots.closed, true, 'Friday must be closed for Rewa');
  assert.strictEqual(fridaySlots.slots.length, 0, 'Closed day must have 0 slots');

  // 2026-12-10 is Thursday (08:00-14:00 and 16:00-20:00)
  const thuSlots = slotsMod.buildBookingSlotsForDate(rewaHours, '2026-12-10');
  assert.strictEqual(thuSlots.closed, false);
  const thuValues = thuSlots.slots.map((s) => s.value);
  assert.ok(thuValues.includes('08:00') && thuValues.includes('13:00'), 'Morning shift slots must be included');
  assert.ok(!thuValues.includes('14:00') && !thuValues.includes('15:00'), 'Midday break between split shifts must be excluded');
  assert.ok(thuValues.includes('16:00') && thuValues.includes('19:00'), 'Evening shift slots must be included');
  assert.ok(!thuValues.includes('20:00') && !thuValues.includes('21:00'), 'Thursday closes at 20:00');

  // Fallback only when no workingHours configured
  const fallbackSlots = slotsMod.buildBookingSlotsForDate(null, '2026-12-11');
  assert.strictEqual(fallbackSlots.usingDefault, true);
  assert.strictEqual(fallbackSlots.slots.length, slotsMod.DEFAULT_BOOKING_SLOTS.length);
  console.log('✅ 4. Booking slots respect closed days, split shifts, and fallback only when unconfigured');

  // Fix 5: No fake verified ratings or placeholder stats
  assert.strictEqual(healthMod.hasVerifiedRating('5.0', '12').valid, true);
  assert.strictEqual(healthMod.hasVerifiedRating('4.2', '').valid, false, 'Missing review count must not count as verified rating');
  assert.strictEqual(healthMod.hasVerifiedRating('4.2', 'تقييمات جوجل').valid, false, 'Placeholder text without number must not count');
  assert.strictEqual(healthMod.hasVerifiedRating('', '12').valid, false, 'Missing rating must not count');
  console.log('✅ 5. Rating verification rejects missing counts and placeholder text');

  // Fix 6: Unknown paths on a tenant host return 404 with noindex (not home page)
  assert.strictEqual(routingMod.isKnownTenantHostPath('/', 'rewa'), true);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/services', 'rewa'), true);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/book', 'rewa'), true);
  assert.strictEqual(routingMod.isKnownTenantHostPath('/unknown-xyz-page', 'rewa'), false, 'Unknown path must NOT be treated as known');
  assert.strictEqual(routingMod.isKnownTenantHostPath('/almahrusa', 'rewa'), false, 'Other tenant slug on rewa host must NOT be treated as known');
  const proxySrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/proxy.ts'), 'utf8');
  assert.ok(proxySrc.includes('status: 404') && proxySrc.includes('noindex, nofollow'), 'proxy.ts must return real 404 with X-Robots-Tag noindex');
  console.log('✅ 6. Unknown paths on tenant hosts return real 404 with noindex');

  // Fix 7: Base64 logos served via /api/brand-icon and below-the-fold images lazy-loaded
  const logoCropMod = loadTs('mkn-theme/src/lib/mken/logo-crop.ts');
  assert.strictEqual(
    logoCropMod.resolveLogoRenderSrc('data:image/png;base64,AAAA', 'rewa'),
    '/api/brand-icon/rewa',
    'Base64 logo must be served through /api/brand-icon/<slug>'
  );
  assert.strictEqual(
    logoCropMod.resolveLogoRenderSrc('https://www.mken.live/brand/rewa.png', 'rewa'),
    'https://www.mken.live/brand/rewa.png',
    'Normal hosted logo URL should pass through'
  );
  const sitePageSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/src/components/storefront/StorefrontSitePage.tsx'), 'utf8');
  assert.ok(sitePageSrc.includes('loading="lazy"'), 'Below-the-fold images in StorefrontSitePage must be lazy-loaded');
  console.log('✅ 7. Base64 logos route via /api/brand-icon and below-the-fold images lazy-load');

  // Fix 8 + Migration verification (static SQL checks, migration NOT applied)
  const migrationPath = path.join(ROOT, 'supabase/migrations/20261209120000_tenants_saj_rewa_verified_data.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.ok(/CREATE OR REPLACE FUNCTION public\.mken_get_public_config/i.test(sql), 'Migration must CREATE OR REPLACE mken_get_public_config');
  assert.ok(/SECURITY DEFINER/i.test(sql), 'RPC must keep SECURITY DEFINER');
  assert.ok(sql.includes('المنصة الافتراضية'), 'RPC must prefer name when business_name is المنصة الافتراضية');
  assert.ok(sql.includes('منتجع رواء الاستشفائي الرقمي'), 'Migration must set verified rewa name');
  assert.ok(sql.includes('0148462524'), 'Migration must set rewa displayed phone 0148462524');
  assert.ok(sql.includes('0x15bdb9f8144e6c89:0x5cc4a7c24c3bf9a2'), 'Migration must set rewa google_place_id');
  assert.ok(sql.includes('مطعم صحن وصاج'), 'Migration must set verified saj name');
  assert.ok(sql.includes('0x15bdc162e0b43c5b:0x65e61b92dc6b7894'), 'Migration must set saj google_place_id');
  assert.ok(sql.includes('imagesArePlaceholders'), 'Migration must mark saj placeholder stock images');
  assert.ok(!/TODO.*whatsapp/i.test(sql), 'Owner decision: no WhatsApp TODO in migration');
  assert.ok(!/DELETE\s+FROM/i.test(sql), 'Migration must not delete rows (reversible)');
  console.log('✅ 8. Migration SQL verified (idempotent, reversible, RPC security preserved, owner decisions honored)');

  console.log('\n🎉 All tenants saj/rewa fixes and health tests passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
