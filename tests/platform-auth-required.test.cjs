'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('node:url');
const { registerHooks } = require('node:module');

[
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
  'SUPABASE_KEY',
  'SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_KEY',
  'QUEUE_DATABASE_URL'
].forEach(function (key) { delete process.env[key]; });
Object.keys(process.env).forEach(function (key) {
  if (key.indexOf('sb_secret_') === 0 || key.indexOf('sb_publishable_') === 0) delete process.env[key];
});

const erp = require('../mkn-theme/src/server/platform/_lib/handlers/erp-reports');
const procurement = require('../mkn-theme/src/server/platform/_lib/handlers/procurement');
const governance = require('../mkn-theme/src/server/platform/_lib/handlers/governance');
const ticketDetails = require('../mkn-theme/src/server/platform/pos/get-ticket-details');
const { signStaffSession } = require('../mkn-theme/src/server/platform/_lib/queue-guard');
const { cronAuthFailure } = require('../mkn-theme/src/server/platform/_lib/cron-auth');
const cronNotify = require('../mkn-theme/src/server/platform/cron-queue-notify');
const cronPdpl = require('../mkn-theme/src/server/platform/cron-queue-pdpl');
const cronWhatsapp = require('../mkn-theme/src/server/platform/_lib/handlers/cron-whatsapp');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
    end() { return this; }
  };
}

function request(url, extra) {
  return Object.assign({
    method: 'GET',
    url: url,
    query: { tenant_slug: 'saj', tenant: 'saj', action: 'sales-cogs-margin' },
    body: { tenant_slug: 'saj', tenantSlug: 'saj' },
    headers: {}
  }, extra || {});
}

async function expectUnauthenticated(name, handler, url) {
  const res = mockRes();
  await handler(request(url), res);
  assert.strictEqual(res.statusCode, 401, name + ' status ' + res.statusCode + ' ' + JSON.stringify(res.body));
  assert.strictEqual(res.body && res.body.code, 'AUTH_REQUIRED', name);
}

function cronRouteFile(cronPath) {
  const rel = String(cronPath || '').replace(/^\//, '');
  return path.join(__dirname, '..', 'mkn-theme', 'src', 'app', rel, 'route.ts');
}

const NEXT_SERVER_STUB = [
  'export const NextResponse = {',
  '  json(body, init) {',
  '    const status = init && init.status ? init.status : 200;',
  '    return new Response(JSON.stringify(body), {',
  '      status: status,',
  '      headers: { "content-type": "application/json; charset=utf-8" }',
  '    });',
  '  }',
  '};',
  ''
].join('\n');

let pdplRoutePromise = null;
function loadPdplRoute() {
  if (!pdplRoutePromise) {
    const stub = path.join(os.tmpdir(), 'mken-next-server-stub-' + process.pid + '.mjs');
    fs.writeFileSync(stub, NEXT_SERVER_STUB);
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === 'next/server') {
          return { url: pathToFileURL(stub).href, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
    });
    const file = cronRouteFile('/api/cron-queue-pdpl');
    pdplRoutePromise = import(pathToFileURL(file).href);
  }
  return pdplRoutePromise;
}

function cronRequest(method, authorization, extra) {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  const init = { method: method, headers: headers };
  if (extra && extra.body != null) {
    headers.set('content-type', 'application/json');
    init.body = JSON.stringify(extra.body);
  }
  return new Request('http://localhost/api/cron-queue-pdpl', init);
}

async function assertCronDenied(routeFn, method, authorization, expectedStatus) {
  const res = await routeFn(cronRequest(method, authorization));
  const body = await res.json();
  assert.strictEqual(res.status, expectedStatus, method + ' ' + res.status + ' ' + JSON.stringify(body));
  assert.ok(body && body.success === false);
  assert.ok(!String(JSON.stringify(body)).includes('<html'), 'cron must not return the Next not-found page');
  return body;
}

async function run() {
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mkn-theme', 'vercel.json'), 'utf8'));
  assert.ok(Array.isArray(vercel.crons) && vercel.crons.length, 'vercel.json crons missing');
  vercel.crons.forEach(function (cron) {
    const file = cronRouteFile(cron.path);
    assert.ok(fs.existsSync(file), 'missing Next route for cron ' + cron.path + ' (' + file + ')');
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(src.includes('cronAuthFailure'), cron.path + ' must use cronAuthFailure');
    assert.ok(/export\s+(async\s+function|const)\s+GET\b/.test(src), cron.path + ' must export GET');
  });
  const pdplSrc = fs.readFileSync(cronRouteFile('/api/cron-queue-pdpl'), 'utf8');
  assert.ok(pdplSrc.includes('cron-queue-pdpl'), 'PDPL route must invoke cron-queue-pdpl');
  assert.ok(/export\s+(async\s+function|const)\s+POST\b/.test(pdplSrc), 'PDPL route must export POST');
  await expectUnauthenticated('erp-reports', erp, '/api/v1/erp-reports');
  await expectUnauthenticated('procurement', procurement, '/api/v1/procurement');
  await expectUnauthenticated('governance', governance, '/api/v1/governance');
  await expectUnauthenticated('get-ticket-details', ticketDetails, '/api/v1/pos/get-ticket-details');

  const secret = 'test-' + crypto.randomBytes(24).toString('hex');
  process.env.ADMIN_SESSION_SECRET = secret;
  const cookie = 'mkn_admin_session=' + signStaffSession({
    email: 'rewa@mken.live',
    role: 'client',
    clientSlug: 'rewa'
  });
  const scoped = mockRes();
  await erp(request('/api/v1/erp-reports', {
    query: { action: 'queue-pos-analytics', tenant_slug: 'saj' },
    headers: { cookie: cookie }
  }), scoped);
  assert.strictEqual(scoped.statusCode, 200, JSON.stringify(scoped.body));
  assert.strictEqual(scoped.body.tenant_slug, 'rewa');

  const previousCron = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const missing = cronAuthFailure({});
  assert.strictEqual(missing.status, 500);
  assert.ok(String(missing.body.error).includes('CRON_SECRET'));

  const pdplRoute = await loadPdplRoute();
  const missingRoute = await assertCronDenied(pdplRoute.GET, 'GET', '', 500);
  assert.ok(String(missingRoute.error).includes('CRON_SECRET'));
  await assertCronDenied(pdplRoute.POST, 'POST', '', 500);

  const notifyRes = mockRes();
  await cronNotify({ method: 'GET', url: '/api/cron-queue-notify', headers: {}, query: {} }, notifyRes);
  assert.strictEqual(notifyRes.statusCode, 500, JSON.stringify(notifyRes.body));

  const pdplRes = mockRes();
  await cronPdpl({
    method: 'GET',
    url: '/api/cron-queue-pdpl',
    headers: { 'x-vercel-cron': '1' },
    query: { test_token: '1' }
  }, pdplRes);
  assert.strictEqual(pdplRes.statusCode, 500, JSON.stringify(pdplRes.body));

  const waRes = mockRes();
  await cronWhatsapp({ method: 'GET', url: '/api/cron-whatsapp', headers: {}, query: {} }, waRes);
  assert.strictEqual(waRes.statusCode, 500, JSON.stringify(waRes.body));

  process.env.CRON_SECRET = 'cron-' + crypto.randomBytes(16).toString('hex');
  const wrong = cronAuthFailure({ authorization: 'Bearer nope' });
  assert.strictEqual(wrong.status, 401);
  const deniedRoute = await assertCronDenied(pdplRoute.GET, 'GET', '', 401);
  assert.strictEqual(deniedRoute.error, 'Unauthorized');
  await assertCronDenied(pdplRoute.GET, 'GET', 'Bearer nope', 401);
  await assertCronDenied(pdplRoute.POST, 'POST', '', 401);

  const allowed = await pdplRoute.GET(cronRequest('GET', 'Bearer ' + process.env.CRON_SECRET));
  const allowedBody = await allowed.json();
  assert.strictEqual(allowed.status, 200, JSON.stringify(allowedBody));
  assert.strictEqual(allowedBody.ok, true);
  assert.ok(allowedBody.reports_count >= 1, JSON.stringify(allowedBody));

  const posted = await pdplRoute.POST(cronRequest('POST', 'Bearer ' + process.env.CRON_SECRET, {
    body: { tenant: 'cafe-chain', days: 15 }
  }));
  const postedBody = await posted.json();
  assert.strictEqual(posted.status, 200, JSON.stringify(postedBody));
  assert.strictEqual(postedBody.ok, true);
  assert.strictEqual(postedBody.retention_period_days, 15);
  assert.strictEqual(postedBody.reports_count, 1);
  assert.strictEqual(postedBody.reports[0].tenant, 'cafe-chain');
  const notifyDenied = mockRes();
  await cronNotify({
    method: 'GET',
    url: '/api/cron-queue-notify',
    headers: { authorization: 'Bearer nope' },
    query: {}
  }, notifyDenied);
  assert.strictEqual(notifyDenied.statusCode, 401);

  if (previousCron == null) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousCron;

  console.log('platform routes reject unauthenticated requests and cron fails closed');
}

run().catch(function (err) {
  console.error(err);
  process.exit(1);
});
