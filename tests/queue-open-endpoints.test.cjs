'use strict';

const assert = require('assert');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const notifyHandler = require('../mkn-theme/src/server/platform/queue/notify-whatsapp');
const createOrderHandler = require('../mkn-theme/src/server/platform/pos/create-order-with-ticket');
const completeHandler = require('../mkn-theme/src/server/platform/pos/complete-service');
const loyaltyHandler = require('../mkn-theme/src/server/platform/pos/loyalty');
const kitchen = require('../mkn-theme/public/js/kitchen-display.js');
const { tenantHeaders, staffCookie } = require('./queue-http.cjs');
const { ensureFromRequest } = require('./queue-fixture.cjs');

const GUARDED_ACTIONS = [
  'notify-whatsapp',
  'create-order-with-ticket',
  'pos-ticket',
  'create-pos-order',
  'pos-complete-service',
  'complete-pos-order',
  'finalize-pos-invoice',
  'loyalty-balance',
  'loyalty-redeem',
  'loyalty-earn',
  'loyalty',
  'loyalty-adjust'
];

const STANDALONE = [
  ['queue/notify-whatsapp', notifyHandler],
  ['pos/create-order-with-ticket', createOrderHandler],
  ['pos/complete-service', completeHandler],
  ['pos/loyalty', loyaltyHandler]
];

function mock(options) {
  const req = {
    method: options.method || 'POST',
    url: options.url || '/api/v1/queue',
    query: options.query || {},
    body: options.body || {},
    headers: options.headers || tenantHeaders(options),
    on: function () {}
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(data) { this.body = data; return this; },
    end(data) { if (data !== undefined) this.body = data; return this; }
  };
  ensureFromRequest(req);
  return { req: req, res: res };
}

async function callQueue(options) {
  const pair = mock(options);
  await queueHandler(pair.req, pair.res);
  return pair.res;
}

async function callHandler(handler, options) {
  const pair = mock(options);
  await handler(pair.req, pair.res);
  return pair.res;
}

function attackBody(otherTenant) {
  return {
    tenant: otherTenant,
    tenantSlug: otherTenant,
    phone: '0550000099',
    customer_phone: '0550000099',
    items: [{ name: 'صنف', price: 10, qty: 1 }],
    ticket_number: 'A-001',
    action: 'get_balance',
    amount: 50
  };
}

function staffHeaders(home, hostTenant, seq) {
  const host = String(hostTenant).toLowerCase() + '.mken.live';
  return {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(home),
    'x-forwarded-for': '198.51.100.' + seq
  };
}

async function withoutWhatsAppEnv(fn) {
  const keys = ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_TOKEN'];
  const saved = {};
  keys.forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(process.env, key)) saved[key] = process.env[key];
    delete process.env[key];
  });
  try {
    await fn();
  } finally {
    keys.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(saved, key)) process.env[key] = saved[key];
      else delete process.env[key];
    });
  }
}

async function main() {
  const stamp = Date.now().toString(36);
  const tenantA = 'opena' + stamp;
  const tenantB = 'openb' + stamp;
  const phoneA = '0551112233';
  const phoneDone = '0552223344';
  const phoneB = '0553334455';

  for (let i = 0; i < GUARDED_ACTIONS.length; i++) {
    const action = GUARDED_ACTIONS[i];
    const anon = await callQueue({
      staff: false,
      query: { tenant: tenantA, action: action },
      body: attackBody(tenantB)
    });
    assert.strictEqual(anon.statusCode, 401, action + ' anonymous must be 401, got ' + anon.statusCode);
    assert.strictEqual(anon.body && anon.body.code, 'AUTH_REQUIRED', action + ' anonymous code');
  }

  for (let s = 0; s < STANDALONE.length; s++) {
    const name = STANDALONE[s][0];
    const handler = STANDALONE[s][1];
    const anon = await callHandler(handler, {
      staff: false,
      url: '/api/v1/' + name,
      query: { tenant: tenantA, action: 'get_balance' },
      body: attackBody(tenantB)
    });
    assert.strictEqual(anon.statusCode, 401, name + ' anonymous must be 401, got ' + anon.statusCode);
    assert.strictEqual(anon.body && anon.body.code, 'AUTH_REQUIRED', name + ' anonymous code');
  }

  for (let i = 0; i < GUARDED_ACTIONS.length; i++) {
    const action = GUARDED_ACTIONS[i];
    const crossed = await callQueue({
      headers: staffHeaders(tenantA, tenantB, 40 + i),
      query: { action: action, tenant: tenantB },
      body: attackBody(tenantB)
    });
    assert.strictEqual(crossed.statusCode, 403, action + ' cross-tenant must be 403, got ' + crossed.statusCode);
    assert.strictEqual(crossed.body && crossed.body.code, 'TENANT_MISMATCH', action + ' cross-tenant code');
  }

  for (let s = 0; s < STANDALONE.length; s++) {
    const name = STANDALONE[s][0];
    const handler = STANDALONE[s][1];
    const crossed = await callHandler(handler, {
      headers: staffHeaders(tenantA, tenantB, 80 + s),
      url: '/api/v1/' + name,
      query: { tenant: tenantB, action: 'earn' },
      body: attackBody(tenantB)
    });
    assert.strictEqual(crossed.statusCode, 403, name + ' cross-tenant must be 403, got ' + crossed.statusCode);
    assert.strictEqual(crossed.body && crossed.body.code, 'TENANT_MISMATCH', name + ' cross-tenant code');
  }

  const joined = await callQueue({
    staff: false,
    query: { tenant: tenantA, action: 'join-queue' },
    body: { queueId: 'q-cs-' + tenantA, customerName: 'عميل الاختبار', customerPhone: phoneA }
  });
  assert.strictEqual(joined.statusCode, 200, 'join A ' + JSON.stringify(joined.body));

  const joinedDone = await callQueue({
    staff: false,
    query: { tenant: tenantA, action: 'join-queue' },
    body: { queueId: 'q-cs-' + tenantA, customerName: 'عميل منته', customerPhone: phoneDone }
  });
  assert.strictEqual(joinedDone.statusCode, 200, 'join done ' + JSON.stringify(joinedDone.body));

  const joinedB = await callQueue({
    staff: false,
    query: { tenant: tenantB, action: 'join-queue' },
    body: { queueId: 'q-cs-' + tenantB, customerName: 'عميل آخر', customerPhone: phoneB }
  });
  assert.strictEqual(joinedB.statusCode, 200, 'join B ' + JSON.stringify(joinedB.body));

  const stranger = await callQueue({
    headers: staffHeaders(tenantA, tenantA, 11),
    query: { tenant: tenantA, action: 'notify-whatsapp' },
    body: {
      tenant: tenantB,
      tenantSlug: tenantB,
      customer_phone: '0559998877',
      eventType: 'order_ready'
    }
  });
  assert.strictEqual(stranger.statusCode, 403, 'unknown phone must be rejected');
  assert.strictEqual(stranger.body && stranger.body.code, 'PHONE_NOT_ON_ACTIVE_TICKET');

  const otherTenantPhone = await callQueue({
    headers: staffHeaders(tenantA, tenantA, 12),
    query: { tenant: tenantB, action: 'notify-whatsapp' },
    body: {
      tenant: tenantB,
      tenantSlug: tenantB,
      customer_phone: phoneB,
      eventType: 'order_ready'
    }
  });
  assert.strictEqual(otherTenantPhone.statusCode, 403, 'body tenant must not reach another tenant ticket');
  assert.strictEqual(otherTenantPhone.body && otherTenantPhone.body.code, 'PHONE_NOT_ON_ACTIVE_TICKET');

  const ticketsA = queueHandler._memory.tickets[tenantA] || [];
  const doneTicket = ticketsA.find(function (ticket) { return ticket.customer_phone === phoneDone; });
  assert.ok(doneTicket, 'completed-path ticket exists');
  doneTicket.status = 'completed';
  const closed = await callQueue({
    headers: staffHeaders(tenantA, tenantA, 13),
    query: { action: 'notify-whatsapp' },
    body: { customer_phone: phoneDone, eventType: 'order_ready', tenant: tenantB }
  });
  assert.strictEqual(closed.statusCode, 403);
  assert.strictEqual(closed.body && closed.body.code, 'PHONE_NOT_ON_ACTIVE_TICKET');

  await withoutWhatsAppEnv(async function () {
    for (let n = 1; n <= 3; n++) {
      const sent = await callQueue({
        headers: staffHeaders(tenantA, tenantA, 20 + n),
        query: { action: 'notify-whatsapp', tenant: tenantB },
        body: {
          tenant: tenantB,
          customer_phone: phoneA,
          eventType: 'order_ready'
        }
      });
      assert.strictEqual(sent.statusCode, 200, 'notify ' + n + ' ' + JSON.stringify(sent.body));
      assert.strictEqual(sent.body && sent.body.ok, true);
    }
    const capped = await callQueue({
      headers: staffHeaders(tenantA, tenantA, 24),
      query: { action: 'notify-whatsapp' },
      body: { customer_phone: phoneA, eventType: 'order_ready', tenant: tenantB }
    });
    assert.strictEqual(capped.statusCode, 429);
    assert.strictEqual(capped.body && capped.body.code, 'WHATSAPP_TICKET_CAP');
  });

  const directStranger = await callHandler(notifyHandler, {
    headers: staffHeaders(tenantA, tenantA, 30),
    url: '/api/v1/queue/notify-whatsapp',
    body: { tenant: tenantB, phone: '0550000000', eventType: 'called' }
  });
  assert.strictEqual(directStranger.statusCode, 403);
  assert.strictEqual(directStranger.body && directStranger.body.code, 'PHONE_NOT_ON_ACTIVE_TICKET');

  const tenantCfg = { phoneNumberId: 'tenant-phone', token: 'tenant-token', provider: 'whatsapp_business' };
  const envCfg = { phoneNumberId: 'env-phone', token: 'env-token', provider: 'whatsapp_business' };
  assert.strictEqual(notifyHandler.pickWhatsAppConfig(tenantCfg, envCfg), tenantCfg);
  assert.strictEqual(notifyHandler.pickWhatsAppConfig(null, envCfg), envCfg);
  assert.strictEqual(notifyHandler.pickWhatsAppConfig(null, null), null);

  const skipped = await kitchen.markOrderReady('tkt-1', 'A-001', phoneA, '');
  assert.strictEqual(skipped.ok, false);
  assert.strictEqual(skipped.skipped, true);
  assert.strictEqual(skipped.code, 'AUTH_REQUIRED');

  console.log('queue open endpoint auth checks passed');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
