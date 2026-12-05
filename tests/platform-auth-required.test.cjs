'use strict';

const assert = require('assert');
const crypto = require('crypto');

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

async function run() {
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
