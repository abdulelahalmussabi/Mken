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
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', base + '.json'];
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

function createProxyHarness({ loadPublicStorefront, attachUnclaimedRobotsHeader, resolveBoundTenantFromHostname }) {
  return loadTs('mkn-theme/src/proxy.ts', {
    'next/server': { NextResponse: MockNextResponse },
    '@/lib/mken/catalog': { loadPublicStorefront },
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
  });
}

async function run() {
  console.log('====================================================');
  console.log('🧪 Proxy Storefront Cache, Fail-Open & Fixture Tests');
  console.log('====================================================\n');

  const realDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;

  try {
    // 1. Cache hit within 60s TTL and expiry after 60s
    let calls = 0;
    let rewaServices = [{ id: 'rewa-physio' }];
    const { proxy } = createProxyHarness({
      loadPublicStorefront: async (slug) => {
        calls += 1;
        if (slug === 'rewa') {
          return { catalog: { services: rewaServices } };
        }
        return null;
      },
      resolveBoundTenantFromHostname: async (host) =>
        host === 'www.rewa.care' ? 'rewa' : null,
    });

    const r1 = await proxy(makeRequest('/subscriber/rewa/services/rewa-physio'));
    assert.strictEqual(r1.kind, 'next', 'Known service must pass through');
    assert.strictEqual(calls, 1, 'First lookup must call loadPublicStorefront once');

    // Second request within 60s for a missing service on the same slug -> cache hit + 404
    fakeNow += 30_000;
    const r2 = await proxy(makeRequest('/subscriber/rewa/services/rewa-hijama'));
    assert.strictEqual(r2.status, 404, 'Unknown service must return HTTP 404');
    assert.strictEqual(r2.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.strictEqual(calls, 1, 'Lookup within 60s TTL must hit cache');

    // Tenant-host alias within 60s -> cache hit + rewrite
    const r3 = await proxy(makeRequest('/services/rewa-physio', 'www.rewa.care'));
    assert.strictEqual(r3.kind, 'rewrite', 'Tenant host valid service must rewrite');
    assert.strictEqual(r3.rewrittenPathname, '/subscriber/rewa/services/rewa-physio');
    assert.strictEqual(calls, 1, 'Tenant host lookup within 60s TTL must reuse slug cache');

    // Advance past 60s TTL -> re-fetch and reflect updated catalog
    fakeNow += 30_001;
    rewaServices = [{ id: 'rewa-physio' }, { id: 'rewa-new-svc' }];
    const r4 = await proxy(makeRequest('/subscriber/rewa/services/rewa-new-svc'));
    assert.strictEqual(r4.kind, 'next', 'Expired TTL must refresh storefront services');
    assert.strictEqual(calls, 2, 'Expired entry must trigger a fresh loadPublicStorefront call');
    console.log('✅ 1. 60s TTL caching and expiration passed');

    // 2. Max 200 entries eviction
    let evictionCalls = 0;
    const { proxy: proxyCap } = createProxyHarness({
      loadPublicStorefront: async (slug) => {
        evictionCalls += 1;
        return { catalog: { services: [{ id: `svc-${slug}` }] } };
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

    // 3. Fail-open on Supabase error (and never cache errors)
    let failMode = true;
    let errorCalls = 0;
    const { proxy: proxyFailOpen } = createProxyHarness({
      loadPublicStorefront: async (slug) => {
        errorCalls += 1;
        if (failMode) {
          throw new Error('Supabase connection timeout');
        }
        return { catalog: { services: slug === 'rewa' ? [{ id: 'rewa-physio' }] : [] } };
      },
      attachUnclaimedRobotsHeader: async (res) => {
        if (failMode) throw new Error('Supabase unreachable');
        return res;
      },
      resolveBoundTenantFromHostname: async (host) =>
        host === 'www.rewa.care' ? 'rewa' : null,
    });

    const errPathRes = await proxyFailOpen(makeRequest('/subscriber/rewa/services/rewa-hijama'));
    assert.strictEqual(errPathRes.kind, 'next', 'Supabase error on /subscriber path must fail open (not 404)');
    assert.notStrictEqual(errPathRes.status, 404);

    const errHostRes = await proxyFailOpen(makeRequest('/services/rewa-hijama', 'www.rewa.care'));
    assert.strictEqual(errHostRes.kind, 'rewrite', 'Supabase error on tenant host must fail open with rewrite');
    assert.strictEqual(errHostRes.rewrittenPathname, '/subscriber/rewa/services/rewa-hijama');
    assert.strictEqual(errorCalls, 2, 'Errors must not be cached');

    // Recover Supabase -> next request enforces 404 again
    failMode = false;
    const recoveredRes = await proxyFailOpen(makeRequest('/subscriber/rewa/services/rewa-hijama'));
    assert.strictEqual(recoveredRes.status, 404, 'After Supabase recovers, unknown service must return 404');
    assert.strictEqual(errorCalls, 3, 'Recovery request must re-query loadPublicStorefront');
    console.log('✅ 3. Fail-open on Supabase error (no error caching) passed');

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
