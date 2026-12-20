'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function loadTs(rel, mocks = {}, cache = new Map()) {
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
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, mocks, cache);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function createFakeDb(handlers) {
  return {
    from(table) {
      const state = { table, filters: {}, op: 'select', payload: null };
      const builder = {
        select() { return builder; },
        insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
        update(payload) { state.op = 'update'; state.payload = payload; return builder; },
        upsert(payload) { state.op = 'upsert'; state.payload = payload; return builder; },
        eq(col, val) { state.filters[col] = val; return builder; },
        in(col, vals) { state.filters[col + '__in'] = vals; return builder; },
        gte(col, val) { state.filters[col + '__gte'] = val; return builder; },
        order() { return builder; },
        limit() { return builder; },
        maybeSingle() {
          return Promise.resolve(handlers(state, true));
        },
        then(resolve, reject) {
          return Promise.resolve(handlers(state, false)).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

async function testOAuthStateFailClosed() {
  process.env.ADMIN_SESSION_SECRET = 'test-oauth-secret-32-chars-minimum-value';
  const oauth = loadTs('mkn-theme/src/lib/mken/google-oauth.ts');

  const signed = oauth.encodeGbpOAuthState('alpha-salon', 'www.mken.live');
  const parsed = oauth.parseGbpOAuthState(signed);
  assert.strictEqual(parsed.error, undefined);
  assert.strictEqual(parsed.slug, 'alpha-salon');

  // Unsigned plain slug MUST be rejected (CSRF / cross-tenant protection)
  const unsigned = oauth.parseGbpOAuthState('victim-tenant');
  assert.ok(unsigned.error, 'unsigned tenant slug must be rejected');
  assert.strictEqual(unsigned.slug, undefined);

  // Tampered signature MUST be rejected
  const tampered = signed.slice(0, -2) + (signed.endsWith('aa') ? 'bb' : 'aa');
  const badSig = oauth.parseGbpOAuthState(tampered);
  assert.ok(badSig.error, 'tampered OAuth state must be rejected');

  // Expired state MUST be rejected
  const expiredPayload = Buffer.from(`alpha-salon|www.mken.live|${Date.now() - 5000}|deadbeef`).toString('base64url');
  const expired = oauth.parseGbpOAuthState(expiredPayload);
  assert.ok(expired.error, 'expired OAuth state must be rejected');
}

async function testVisibilityMetricsAndSafeDegradation() {
  const queries = [];
  const fakeDb = createFakeDb((state) => {
    queries.push({ table: state.table, op: state.op, filters: { ...state.filters } });
    if (state.table === 'mken_gbp_visibility_metrics') {
      return { data: null, error: { code: '42P01', message: 'relation "mken_gbp_visibility_metrics" does not exist' } };
    }
    if (state.table === 'mken_review_requests') {
      if (state.filters.tenant_slug === 'merchant-a') {
        return {
          data: [
            { status: 'SENT', sent_at: '2026-12-18T10:00:00Z', created_at: '2026-12-18T10:00:00Z' },
            { status: 'FAILED', sent_at: null, created_at: '2026-12-17T10:00:00Z' },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    }
    if (state.table === 'mken_local_rank_scans') {
      return { data: null, error: null };
    }
    return { data: null, error: null };
  });

  const gbpMetrics = loadTs('mkn-theme/src/lib/mken/gbp-metrics.ts', {
    '@/lib/mken/catalog': {
      resolveCatalog: () => ({ services: [{ id: 's1', enabled: true, available: true }] }),
    },
    '@/lib/mken/gbp': {
      fetchGbpStatus: async (slug) => ({
        status: {
          connected: slug === 'merchant-a',
          expiry: null,
          selectedLocationId: slug === 'merchant-a' ? 'accounts/1/locations/999' : null,
          mapsUrl: slug === 'merchant-a' ? 'https://maps.app.goo.gl/abc' : undefined,
          mapsPlaceId: slug === 'merchant-a' ? 'ChIJ123' : undefined,
        },
      }),
      getValidGbpAccessToken: async () => 'fake-access-token',
      isGbpQuotaError: (msg) => /quota|RESOURCE_EXHAUSTED/i.test(msg),
    },
    '@/lib/mken/preview': {
      fetchLivePlaceDetails: async () => null,
    },
    '@/lib/mken/tenant': {
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
      fetchTenantRow: async (slug) => ({
        tenant_slug: slug,
        business_name: slug === 'merchant-a' ? 'منشأة أ' : 'منشأة ب',
        phone: '+966500000001',
        config_data: {
          brand: { name: slug === 'merchant-a' ? 'منشأة أ' : 'منشأة ب' },
          serviceArea: { city: 'الرياض' },
          booking: { workingHours: { start: '09:00', end: '22:00' } },
        },
      }),
      getServiceRoleDb: () => fakeDb,
      TENANT_TABLE: 'mken_saas_clients',
    },
  });

  const resA = await gbpMetrics.getMerchantLocalVisibilityMetrics('merchant-a', '30d');
  assert.strictEqual(resA.tenantSlug, 'merchant-a');
  assert.strictEqual(resA.tableReady, false, 'missing table must degrade safely');
  assert.strictEqual(resA.performance.available, false);
  assert.ok(resA.performance.reasonIfUnavailable, 'unavailable performance must explain why');
  assert.strictEqual(resA.performance.source, 'gbp_performance_api');
  assert.strictEqual(resA.reputation.available, false);
  assert.ok(resA.reputation.reasonIfUnavailable);
  assert.strictEqual(resA.completeness.available, true);
  assert.strictEqual(resA.completeness.value.score, 100);
  assert.strictEqual(resA.reviewFunnel.available, true);
  assert.strictEqual(resA.reviewFunnel.value.sent, 1);
  assert.strictEqual(resA.reviewFunnel.value.failed, 1);
  assert.strictEqual(resA.reviewFunnel.period.key, '30d');
  assert.ok(resA.reviewFunnel.lastSync);

  // Tenant B isolation: must NOT see Merchant A's review funnel counts
  const resB = await gbpMetrics.getMerchantLocalVisibilityMetrics('merchant-b', '30d');
  assert.strictEqual(resB.tenantSlug, 'merchant-b');
  assert.strictEqual(resB.reviewFunnel.value.sent, 0);
  assert.strictEqual(resB.completeness.value.score, 63); // 5/8 items done

  // GBP Performance API quota error during sync must return unavailable (never simulate)
  const origFetch = global.fetch;
  global.fetch = async () => ({
    ok: false,
    status: 429,
    text: async () => '{"error":{"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}',
  });
  try {
    const synced = await gbpMetrics.syncMerchantLocalVisibilityMetrics('merchant-a', '30d');
    assert.strictEqual(synced.performance.available, false);
    assert.strictEqual(synced.performance.value, null);
    assert.ok(synced.performance.reasonIfUnavailable.includes('لا تُعرض أرقام تقديرية'));
  } finally {
    global.fetch = origFetch;
  }

  // Every query to tenant-scoped tables must have filtered by tenant_slug
  for (const q of queries) {
    assert.ok(q.filters.tenant_slug, `query on ${q.table} must filter by tenant_slug`);
  }
}

async function testCompliantReviewRequestsAndCooldown() {
  const sentMessages = [];
  const dncByTenant = {
    'merchant-a': new Set(['966511111111']),
    'merchant-b': new Set(),
  };
  const recentRows = [
    { tenant_slug: 'merchant-a', phone: '966522222222', status: 'SENT', sent_at: new Date().toISOString() },
  ];

  const fakeDb = createFakeDb((state) => {
    if (state.table === 'mken_review_requests' && state.op === 'select') {
      if (state.filters.status__in) {
        const hit = recentRows.find(
          (r) => r.tenant_slug === state.filters.tenant_slug && r.phone === state.filters.phone
        );
        return { data: hit ? { id: 'rr-existing', sent_at: hit.sent_at } : null, error: null };
      }
      if (state.filters.status === 'SENT') {
        return {
          data: {
            id: 'rr-inflight',
            customer_name: 'أحمد',
            google_review_url: 'https://mken.live/r/' + state.filters.tenant_slug,
          },
          error: null,
        };
      }
      return { data: [], error: null };
    }
    if (state.table === 'mken_review_requests' && state.op === 'insert') {
      return { data: { id: 'rr-new-1' }, error: null };
    }
    return { data: null, error: null };
  });

  const reviewFunnel = loadTs('mkn-theme/src/lib/mken/review-funnel.ts', {
    '@/lib/mken/tenant': {
      canonicalTenantSlug: (s) => String(s || '').trim().toLowerCase(),
      getServiceRoleDb: () => fakeDb,
      fetchTenantRow: async (slug) => ({
        tenant_slug: slug,
        business_name: 'صالون النخبة',
        config_data: { brand: { name: 'صالون النخبة' } },
      }),
    },
    '@/lib/mken/whatsapp': {
      fetchOptedOutPhones: async (_db, slug) => dncByTenant[slug] || new Set(),
      normalizeWaPhone: (p) => {
        const d = String(p || '').replace(/\D/g, '');
        if (d.startsWith('05')) return '966' + d.slice(1);
        return d;
      },
      sendOutboundWhatsapp: async (slug, phone, body, eventType) => {
        sentMessages.push({ slug, phone, body, eventType });
        return {};
      },
    },
  });

  // 1. DNC / Opt-out phone MUST be blocked
  const blockedOptOut = await reviewFunnel.sendCompliantReviewRequest({
    slug: 'merchant-a',
    phoneRaw: '0511111111',
    customerName: 'خالد',
  });
  assert.strictEqual(blockedOptOut.ok, false);
  assert.strictEqual(blockedOptOut.status, 'BLOCKED_OPT_OUT');
  assert.strictEqual(sentMessages.length, 0);

  // 2. Cooldown (30 days) MUST block repeat for same merchant
  const blockedCooldown = await reviewFunnel.sendCompliantReviewRequest({
    slug: 'merchant-a',
    phoneRaw: '0522222222',
    customerName: 'سعد',
  });
  assert.strictEqual(blockedCooldown.ok, false);
  assert.strictEqual(blockedCooldown.status, 'BLOCKED_COOLDOWN');
  assert.strictEqual(sentMessages.length, 0);

  // 3. Same phone on DIFFERENT merchant is NOT blocked (per-merchant cooldown isolation)
  const allowedOtherTenant = await reviewFunnel.sendCompliantReviewRequest({
    slug: 'merchant-b',
    phoneRaw: '0522222222',
    customerName: 'سعد',
  });
  assert.strictEqual(allowedOtherTenant.ok, true);
  assert.strictEqual(allowedOtherTenant.status, 'SENT');
  assert.strictEqual(sentMessages.length, 1);
  assert.ok(sentMessages[0].body.includes('/r/merchant-b'), 'must include direct zero-gating review link');
  assert.ok(sentMessages[0].body.includes('إيقاف'), 'must include opt-out instruction');
  assert.ok(!/أرسل رقم من 1 إلى 5/.test(sentMessages[0].body), 'must NOT pre-gate with star survey');

  // 4. Backward-compatible handleReviewRatingReply: BOTH 1-star and 5-star receive neutral direct Google review link
  const lowReply = await reviewFunnel.handleReviewRatingReply('merchant-a', '0533333333', '1');
  assert.strictEqual(lowReply.handled, true);
  assert.ok(lowReply.reply.includes('https://mken.live/r/merchant-a'), '1-star reply must still include direct Google review link');

  const highReply = await reviewFunnel.handleReviewRatingReply('merchant-a', '0533333333', '5');
  assert.strictEqual(highReply.handled, true);
  assert.ok(highReply.reply.includes('https://mken.live/r/merchant-a'), '5-star reply must include direct Google review link');

  // 5. Legacy JS review-funnel.js also always includes direct review link regardless of star rating
  const legacyFunnel = require('../mkn-theme/src/server/platform/_lib/review-funnel.js');
  const legacyLow = await legacyFunnel.handleRatingReply(fakeDb, 'merchant-a', '0533333333', '2');
  assert.ok(legacyLow && legacyLow.includes('https://mken.live/r/merchant-a'));
}

function testStaticGuards() {
  const homePage = read('mkn-theme/src/app/page.tsx');
  assert.ok(!homePage.includes('+350%'), 'homepage must not contain hardcoded +350%');
  assert.ok(!homePage.includes('4.9 / 5'), 'homepage must not contain hardcoded 4.9 / 5');
  assert.ok(!homePage.includes('إحصائيات التأثير المحقق'), 'homepage must not contain fabricated impact stats heading');

  const heroCards = read('mkn-theme/src/components/TenantSeoHeroCards.tsx');
  assert.ok(!heroCards.includes('تحديث فوري مباشر'), 'hero cards must show real lastSync, not hardcoded live claim');
  assert.ok(!heroCards.includes('تقييمات إيجابية'), 'hero cards must not solicit positive-only reviews');
  assert.ok(!/isMapBound\s*\?\s*60\s*:\s*20/.test(heroCards), 'hero cards must not hardcode 60/20 NAP fallback');

  const gbpLib = read('mkn-theme/src/lib/mken/gbp.ts');
  assert.ok(!gbpLib.includes('gemini_simulation'), 'gbp.ts must not simulate competitors with Gemini');
  assert.ok(gbpLib.includes('encryptTenantSecret'), 'gbp.ts must encrypt Google OAuth tokens');
  assert.ok(gbpLib.includes('decryptTenantSecret'), 'gbp.ts must decrypt Google OAuth tokens');

  const storefront = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
  assert.ok(!storefront.includes('rating: "4.9"'), 'StorefrontFrame must not hardcode rating: "4.9"');
  assert.ok(!storefront.includes('reviewsCount: "128"'), 'StorefrontFrame must not hardcode reviewsCount: "128"');

  const adminPage = read('mkn-theme/src/app/admin/page.tsx');
  assert.ok(!adminPage.includes('rating: "4.9"'), 'admin/page.tsx must not seed new merchants with rating: "4.9"');

  const migration = read('supabase/migrations/20261219000000_gbp_visibility_metrics.sql');
  assert.ok(migration.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migration.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migration.includes('REVOKE ALL ON TABLE public.mken_gbp_visibility_metrics FROM anon'));
  assert.ok(migration.includes('REVOKE ALL ON TABLE public.mken_gbp_visibility_metrics FROM authenticated'));
}

async function main() {
  await testOAuthStateFailClosed();
  await testVisibilityMetricsAndSafeDegradation();
  await testCompliantReviewRequestsAndCooldown();
  testStaticGuards();
  console.log('gbp-local-visibility: PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
