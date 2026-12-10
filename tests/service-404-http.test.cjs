'use strict';

/**
 * HTTP-level test against a real `next start` server (with Supabase env vars unset).
 * Verifies pre-streaming HTTP 404 + noindex (and no tenant home title) for unknown
 * service pages, HTTP 200 for valid services, and HTTP 200 for /order on tenant hosts.
 *
 * Usage:
 *   cd mkn-theme && npm run build
 *   node tests/service-404-http.test.cjs
 */

const assert = require('assert');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MKN_DIR = path.join(ROOT, 'mkn-theme');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function httpGet(port, reqPath, hostHeader) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers: hostHeader ? { Host: hostHeader } : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function waitForServer(port, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await httpGet(port, '/robots.txt');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`next start did not become ready on port ${port} within ${timeoutMs}ms`);
}

async function run() {
  const port = await getFreePort();
  const cleanEnv = { ...process.env };
  for (const key of [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_DB_URL',
    'DATABASE_URL',
  ]) {
    delete cleanEnv[key];
  }

  const nextBin = path.join(MKN_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: MKN_DIR,
    env: cleanEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  try {
    await waitForServer(port);
    console.log(`🚀 next start listening on http://127.0.0.1:${port}`);

    // 1. Unknown/removed services on /subscriber/rewa/services/* => true HTTP 404 + noindex + no tenant home title
    for (const badId of ['rewa-hijama', 'rewa-cancer-rehab']) {
      const res = await httpGet(port, `/subscriber/rewa/services/${badId}`);
      assert.strictEqual(res.status, 404, `/subscriber/rewa/services/${badId} must return HTTP 404, got ${res.status}`);
      assert.strictEqual(
        String(res.headers['x-robots-tag'] || '').toLowerCase(),
        'noindex, nofollow',
        `/subscriber/rewa/services/${badId} must send X-Robots-Tag: noindex, nofollow`
      );
      assert.ok(res.body.includes('noindex'), '404 body must include noindex meta');
      assert.ok(!res.body.includes('منتجع رواء'), '404 body must not carry tenant home title');
      assert.ok(!res.body.includes('جاري تحميل'), '404 must return before streaming loading shell');
      console.log(`✅ GET /subscriber/rewa/services/${badId} => 404 (noindex, no tenant title)`);
    }

    // 2. Valid licensed service on /subscriber/rewa/services/rewa-physio => HTTP 200
    const physioRes = await httpGet(port, '/subscriber/rewa/services/rewa-physio');
    assert.strictEqual(physioRes.status, 200, `/subscriber/rewa/services/rewa-physio must return HTTP 200, got ${physioRes.status}`);
    console.log('✅ GET /subscriber/rewa/services/rewa-physio => 200');

    // 3. Tenant-host www.rewa.care /services/rewa-hijama => true HTTP 404 + noindex + no tenant home title
    const hostBadRes = await httpGet(port, '/services/rewa-hijama', 'www.rewa.care');
    assert.strictEqual(hostBadRes.status, 404, `www.rewa.care/services/rewa-hijama must return HTTP 404, got ${hostBadRes.status}`);
    assert.strictEqual(
      String(hostBadRes.headers['x-robots-tag'] || '').toLowerCase(),
      'noindex, nofollow',
      'www.rewa.care/services/rewa-hijama must send X-Robots-Tag: noindex, nofollow'
    );
    assert.ok(!hostBadRes.body.includes('منتجع رواء'), 'Tenant-host 404 must not carry tenant home title');
    console.log('✅ GET www.rewa.care/services/rewa-hijama => 404 (noindex, no tenant title)');

    // 4. Tenant-host www.rewa.care /services/rewa-physio => HTTP 200
    const hostGoodRes = await httpGet(port, '/services/rewa-physio', 'www.rewa.care');
    assert.strictEqual(hostGoodRes.status, 200, `www.rewa.care/services/rewa-physio must return HTTP 200, got ${hostGoodRes.status}`);
    console.log('✅ GET www.rewa.care/services/rewa-physio => 200');

    // 5. Tenant-host /order on saj.mken.live and www.rewa.care => HTTP 200 (not 404)
    for (const host of ['saj.mken.live', 'www.rewa.care']) {
      const orderRes = await httpGet(port, '/order', host);
      assert.strictEqual(orderRes.status, 200, `${host}/order must return HTTP 200, got ${orderRes.status}`);
      console.log(`✅ GET ${host}/order => 200`);
    }

    // 6. Tenant-host static asset whitelist (/js/queue-client.js and /css/*.css) on demo.mken.live & saj.mken.live => HTTP 200
    for (const host of ['demo.mken.live', 'saj.mken.live']) {
      for (const assetPath of ['/js/queue-client.js', '/css/order.css', '/css/style.css']) {
        const assetRes = await httpGet(port, assetPath, host);
        assert.strictEqual(
          assetRes.status,
          200,
          `${host}${assetPath} must return HTTP 200, got ${assetRes.status}`
        );
        console.log(`✅ GET ${host}${assetPath} => 200`);
      }
    }

    console.log('\n🎉 All HTTP-level service 404, tenant /order, and static asset whitelist tests passed!');
  } finally {
    child.kill('SIGTERM');
    if (stderr.trim()) {
      // ignore benign shutdown stderr unless test failed
    }
  }
}

run().catch((err) => {
  console.error('❌ HTTP test failed:', err);
  process.exit(1);
});
