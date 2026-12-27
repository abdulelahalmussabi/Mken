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
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

class MockNextResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.headers = new Map(Object.entries(init.headers || {}));
    this.kind = 'response';
    this.rewrittenPathname = null;
  }

  static next() {
    const res = new MockNextResponse(null, { status: 200 });
    res.kind = 'next';
    return res;
  }

  static rewrite(url) {
    const res = new MockNextResponse(null, { status: 200 });
    res.kind = 'rewrite';
    res.rewrittenPathname = typeof url === 'string' ? url : url.pathname;
    return res;
  }

  static redirect(url, status = 307) {
    const res = new MockNextResponse(null, { status });
    res.kind = 'redirect';
    res.location = typeof url === 'string' ? url : url.toString();
    return res;
  }

  static json(data, init = {}) {
    const res = new MockNextResponse(JSON.stringify(data), init);
    res.kind = 'json';
    return res;
  }
}

function makeRequest(pathname, host = 'www.mken.live') {
  const url = new URL(`https://${host}${pathname}`);
  const nextUrl = Object.assign(new URL(url.toString()), {
    clone() {
      return new URL(url.toString());
    },
  });
  return {
    url: url.toString(),
    method: 'GET',
    nextUrl,
    headers: {
      get(name) {
        if (String(name).toLowerCase() === 'host') return host;
        return null;
      },
    },
    cookies: {
      get() {
        return undefined;
      },
    },
  };
}

function createProxyHarness({
  loadPublicStorefrontResult,
  attachUnclaimedRobotsHeader,
  resolveBoundTenantFromHostname,
  extraStubs = {},
}) {
  const stubs = {
    'next/server': { NextResponse: MockNextResponse },
    'next/headers': {
      cookies: async () => ({ get: () => undefined }),
      headers: async () => new Headers(),
    },
    '@/lib/mken/preview': {
      attachUnclaimedRobotsHeader:
        attachUnclaimedRobotsHeader || (async (res) => res),
    },
    '@/lib/mken/bound-host': {
      resolveBoundTenantFromHostname:
        resolveBoundTenantFromHostname || (async () => null),
    },
    '@/lib/mken/tenant-host': {
      boundTenantFromHostname: () => null,
    },
    '@/lib/mken/custom-domain': {
      activeHostnameForSlug: async () => null,
    },
    '@/lib/mken/google-html-verification': {
      googleHtmlVerificationResponse: () => null,
    },
    ...extraStubs,
  };
  if (loadPublicStorefrontResult) {
    stubs['@/lib/mken/catalog'] = { loadPublicStorefrontResult };
  }
  return loadTs('mkn-theme/src/proxy.ts', stubs);
}

async function run() {
  console.log('====================================================');
  console.log('🧪 Proxy Storefront Cache, Fail-Open & Fixture Tests');
  console.log('====================================================\n');

  const realDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;

  try {
    // 1. 60s TTL for "found" and 10s TTL for "not_found"
    let calls = 0;
    let rewaServices = [{ id: 'rewa-physio' }];
    let ghostStorefront = null;
    const { proxy } = createProxyHarness({
      loadPublicStorefrontResult: async (slug) => {
        calls += 1;
        if (slug === 'rewa') {
          return { storefront: { catalog: { services: rewaServices } } };
        }
        if (slug === 'ghost') {
          return { storefront: ghostStorefront };
        }
        return { storefront: null };
      },
      resolveBoundTenantFromHostname: async (host) =>
        host === 'www.rewa.care' ? 'rewa' : null,
    });

    const r1 = await proxy(makeRequest('/subscriber/rewa/services/rewa-physio'));
    assert.strictEqual(r1.kind, 'next', 'Known service must pass through');
    assert.strictEqual(calls, 1, 'First lookup must call loadPublicStorefrontResult once');

    // Within 10s: missing service on same slug hits cache -> 404 without extra DB call
    fakeNow += 5_000;
    const r2 = await proxy(makeRequest('/subscriber/rewa/services/rewa-hijama'));
    assert.strictEqual(r2.status, 404, 'Unknown service must return HTTP 404');
    assert.strictEqual(r2.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.strictEqual(calls, 1, 'not_found lookup within 10s must hit cache');

    // At +35s (past 10s not_found TTL, still within 60s found TTL):
    // Known service ("found") MUST still hit cache!
    fakeNow += 30_000;
    const r3 = await proxy(makeRequest('/services/rewa-physio', 'www.rewa.care'));
    assert.strictEqual(r3.kind, 'rewrite', 'Tenant host valid service must rewrite');
    assert.strictEqual(r3.rewrittenPathname, '/subscriber/rewa/services/rewa-physio');
    assert.strictEqual(calls, 1, 'found lookup within 60s TTL must reuse slug cache');

    // At +35s (past 10s not_found TTL): unknown service MUST re-fetch so newly added services stop 404ing within 10s
    rewaServices = [{ id: 'rewa-physio' }, { id: 'rewa-new-svc' }];
    const r4 = await proxy(makeRequest('/subscriber/rewa/services/rewa-new-svc'));
    assert.strictEqual(r4.kind, 'next', 'not_found past 10s TTL must refresh storefront services');
    assert.strictEqual(calls, 2, 'not_found past 10s TTL must trigger a fresh lookup');

    // Advance past 60s TTL from r4 -> found entry expires and re-fetches
    fakeNow += 60_001;
    const r5 = await proxy(makeRequest('/subscriber/rewa/services/rewa-physio'));
    assert.strictEqual(r5.kind, 'next');
    assert.strictEqual(calls, 3, 'found entry past 60s TTL must re-fetch');

    // Unknown tenant ("not_found" with storefront: null) cached for only 10s
    const g1 = await proxy(makeRequest('/subscriber/ghost/services/svc-1'));
    assert.strictEqual(g1.status, 404);
    assert.strictEqual(calls, 4);

    fakeNow += 5_000;
    const g2 = await proxy(makeRequest('/subscriber/ghost/services/svc-1'));
    assert.strictEqual(g2.status, 404);
    assert.strictEqual(calls, 4, 'Unknown tenant not_found within 10s must hit cache');

    fakeNow += 5_001;
    ghostStorefront = { catalog: { services: [{ id: 'svc-1' }] } };
    const g3 = await proxy(makeRequest('/subscriber/ghost/services/svc-1'));
    assert.strictEqual(g3.kind, 'next', 'Unknown tenant not_found past 10s must re-fetch');
    assert.strictEqual(calls, 5, 'Unknown tenant not_found past 10s must expire');
    console.log('✅ 1. 60s found TTL and 10s not_found TTL passed');

    // 2. Max 200 entries eviction
    let evictionCalls = 0;
    const { proxy: proxyCap } = createProxyHarness({
      loadPublicStorefrontResult: async (slug) => {
        evictionCalls += 1;
        return { storefront: { catalog: { services: [{ id: `svc-${slug}` }] } } };
      },
    });

    for (let i = 0; i < 205; i += 1) {
      const slug = `tenant-${i}`;
      const res = await proxyCap(makeRequest(`/subscriber/${slug}/services/svc-${slug}`));
      assert.strictEqual(res.kind, 'next');
    }
    assert.strictEqual(evictionCalls, 205, 'Initial 205 distinct slugs must each load once');

    // Newest entry (tenant-204) must still be cached
    await proxyCap(makeRequest('/subscriber/tenant-204/services/svc-tenant-204'));
    assert.strictEqual(evictionCalls, 205, 'Newest entry within 200 cap must remain cached');

    // Oldest entry (tenant-0) must have been evicted
    await proxyCap(makeRequest('/subscriber/tenant-0/services/svc-tenant-0'));
    assert.strictEqual(evictionCalls, 206, 'Oldest entry beyond 200 cap must be evicted');
    console.log('✅ 2. Max 200 entries eviction passed');

    // 3. End-to-end simulated Supabase { data: null, error } through real catalog.ts + tenant.ts
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://mock.supabase.local';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';

    try {
      let supabaseMode = 'error';
      let supabaseQueryCount = 0;
      const mockSupabaseClient = {
        from() {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      supabaseQueryCount += 1;
                      if (supabaseMode === 'error') {
                        return { data: null, error: { message: 'connection refused' } };
                      }
                      if (supabaseMode === 'throw') {
                        throw new Error('ECONNRESET');
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        },
      };

      const { proxy: proxyRealChain } = createProxyHarness({
        resolveBoundTenantFromHostname: async (host) =>
          host === 'acme-clinic.mken.live' ? 'acme-clinic' : null,
        extraStubs: {
          '@supabase/supabase-js': {
            createClient: () => mockSupabaseClient,
          },
        },
      });

      // 3a. DB-only tenant on Supabase { data: null, error }: must NOT 404, must NOT cache
      const dbErr1 = await proxyRealChain(makeRequest('/subscriber/acme-clinic/services/svc-1'));
      assert.strictEqual(dbErr1.kind, 'next', 'Simulated Supabase error must fail open (not 404)');
      assert.notStrictEqual(dbErr1.status, 404);
      assert.strictEqual(supabaseQueryCount, 1);

      const dbErr2 = await proxyRealChain(makeRequest('/subscriber/acme-clinic/services/svc-1'));
      assert.strictEqual(dbErr2.kind, 'next', 'Second request during Supabase error must still fail open');
      assert.strictEqual(supabaseQueryCount, 2, 'Supabase error must NOT be cached');

      // 3b. Tenant host during Supabase error: must fail open (rewrite), not 404, not cache
      const hostErr = await proxyRealChain(makeRequest('/services/svc-1', 'acme-clinic.mken.live'));
      assert.strictEqual(hostErr.kind, 'rewrite', 'Tenant host on Supabase error must fail open with rewrite');
      assert.strictEqual(hostErr.rewrittenPathname, '/subscriber/acme-clinic/services/svc-1');
      assert.strictEqual(supabaseQueryCount, 3);

      // 3c. Thrown Supabase client error: must fail open, not cache
      supabaseMode = 'throw';
      const throwErr = await proxyRealChain(makeRequest('/subscriber/acme-clinic/services/svc-1'));
      assert.strictEqual(throwErr.kind, 'next', 'Thrown Supabase error must fail open');
      assert.strictEqual(supabaseQueryCount, 4, 'Thrown error must NOT be cached');

      // 3d. Supabase recovers (returns { data: null, error: null }): now unknown tenant properly 404s
      supabaseMode = 'ok_missing';
      const recovered = await proxyRealChain(makeRequest('/subscriber/acme-clinic/services/svc-1'));
      assert.strictEqual(recovered.status, 404, 'After Supabase recovers, unknown tenant/service must return 404');
      assert.strictEqual(supabaseQueryCount, 5, 'Recovery request must re-query Supabase');
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
    console.log('✅ 3. End-to-end simulated Supabase error (fail-open + no error caching) passed');

    // 4. Moved public/data JSON fixtures
    const movedFiles = [
      'n8n-whatsapp-ai-sales-agent.json',
      'n8n-whatsapp-dispatch-workflow.json',
      'synthetic-test-suite.json',
    ];
    for (const file of movedFiles) {
      const oldPath = path.join(ROOT, 'mkn-theme', 'public', 'data', file);
      const newPath = path.join(ROOT, 'tests', 'fixtures', file);
      assert.strictEqual(fs.existsSync(oldPath), false, `${oldPath} must no longer exist in public/data`);
      assert.strictEqual(fs.existsSync(newPath), true, `${newPath} must exist in tests/fixtures`);
      const parsed = JSON.parse(fs.readFileSync(newPath, 'utf8'));
      assert.ok(parsed && typeof parsed === 'object', `${file} in tests/fixtures must be valid JSON`);
    }
    console.log('✅ 4. Moved public/data fixtures to tests/fixtures verified');

    console.log('\n🎉 All proxy storefront cache, fail-open, and fixture cleanup tests passed!');
  } finally {
    Date.now = realDateNow;
  }
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
