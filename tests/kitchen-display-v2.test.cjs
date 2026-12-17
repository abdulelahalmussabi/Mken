'use strict';

/**
 * Automated Unit & API Integration Tests for Mken KDS Order-Preparer v2
 * Covers:
 * - Top color-coded order-number strip & strict rolling 3-order gray cap (no 4th-gray resurrection)
 * - Undo / restore flow ("إرجاع للتحضير (تراجع)") with backend persistence
 * - Public join-queue KDS field stripping + staff/kiosk strict length/count/allowlist validation
 * - Counter cleanup on KDS pass & safe counter-aware restore
 * - Per-ticket Pass/Undo serialization & isolated per-ticket rollback on failure
 * - Server-side WhatsApp "order_ready" notification for counter_agent KDS staff (no client-side notify-whatsapp)
 * - Scoped ticket lookup (today's active queue/branch/zone within authenticated tenant)
 * - Public SSE kds_status_updated redaction (strips notes, items, table_number, PII)
 * - In-flight guarded sequential polling with AbortController timeout, stale-poll guard, no duplicate refresh timers, 403 handling
 * - Restaurant tenant (e.g. saj) isKitchenOrder prefix compatibility & trusted session tenant header
 * - Flicker-free incremental DOM structure checks on kitchen-display.html
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const kds = require('../mkn-theme/public/js/kitchen-display.js');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const queueGuard = require('../mkn-theme/src/server/platform/_lib/queue-guard.js');
const notifyWhatsapp = require('../mkn-theme/src/server/platform/queue/notify-whatsapp.js');
const { tenantHeaders, staffCookie } = require('./queue-http.cjs');
const { ensureFromRequest } = require('./queue-fixture.cjs');

const ROOT = path.join(__dirname, '..');

function loadReservedSlugs() {
  const tsPath = path.join(ROOT, 'mkn-theme/src/lib/mken/reserved-slugs.ts');
  const raw = fs.readFileSync(tsPath, 'utf8');
  const js = raw
    .replace(/export\s+const\s+/g, 'const ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/:\s*string\b/g, '')
    .replace(/:\s*boolean\b/g, '') +
    '\nmodule.exports = { PLATFORM_SYSTEM_SLUGS, SAUDI_SOVEREIGN_SLUGS, isReservedSlug, isValidTenantSlugPattern };';
  const mod = { exports: {} };
  vm.runInNewContext(js, { module: mod, exports: mod.exports });
  return mod.exports;
}

function createMockReqRes(options) {
  const req = {
    method: options.method || 'GET',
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
    chunks: [],
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; },
    writeHead(code, hdrs) { this.statusCode = code; Object.assign(this.headers, hdrs || {}); return this; },
    write(chunk) { this.chunks.push(String(chunk)); return true; },
    flushHeaders() {},
    json(data) { this.body = data; return this; },
    end(data) { if (data !== undefined) this.body = data; return this; }
  };
  ensureFromRequest(req);
  return { req, res };
}

async function callQueue(options) {
  const pair = createMockReqRes(options);
  await queueHandler(pair.req, pair.res);
  return pair.res;
}

function makeOrder(num, overrides) {
  return Object.assign({
    id: 'ord-' + num,
    ticket_number: 'F-0' + num,
    queue_id: 'q-food-test',
    queue_prefix: 'F',
    status: 'waiting',
    kds_status: 'new',
    in_prep: false,
    first_arrived_at: new Date(Date.now() - (num * 60000)).toISOString(),
    table_number: String(num),
    service_type: 'dine_in',
    notes: 'بدون بصل ' + num,
    items: [{ name: 'شاورما عربي', qty: num, category: 'food' }]
  }, overrides || {});
}

async function testRollingThreeGrayCapAndUndoState() {
  kds.resetState();
  const calls = [];
  const origFetch = global.fetch;
  let mockSeq = 0;

  global.fetch = async function (url, opts) {
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    calls.push({ url, body });
    if (url.includes('action=kds-update-status')) {
      const isPass = body.status === 'passed';
      if (isPass) mockSeq += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transition: isPass ? 'passed' : 'restored',
          whatsapp_notified: isPass,
          ticket: {
            id: body.ticketId,
            ticket_number: body.ticketNumber,
            queue_id: 'q-food-test',
            queue_prefix: 'F',
            status: isPass ? 'completed' : 'waiting',
            kds_status: isPass ? 'passed' : 'preparing',
            in_prep: !isPass,
            kds_passed_at: isPass ? new Date(Date.now() + mockSeq * 1000).toISOString() : null,
            kds_passed_seq: isPass ? mockSeq : 0,
            items: [{ name: 'برجر لحم', qty: 1, category: 'food' }],
            table_number: '4',
            service_type: 'dine_in',
            notes: 'ملاحظة اختبار'
          }
        })
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    kds.seedStateForTests({
      staffAuthenticated: true,
      activeOrders: [makeOrder(1), makeOrder(2), makeOrder(3), makeOrder(4), makeOrder(5)],
      passedOrders: []
    });

    assert.strictEqual(kds.MAX_GRAY_PASSED_ORDERS, 3);
    assert.strictEqual(kds.getActiveOrders().length, 5);
    assert.strictEqual(kds.getPassedOrders().length, 0);

    // Pass orders 1, 2, 3 -> all 3 visible in gray (and NO client-side notify-whatsapp call!)
    await kds.passOrder('ord-1', 'F-01', '0551111111', '1');
    await kds.passOrder('ord-2', 'F-02', '0552222222', '2');
    await kds.passOrder('ord-3', 'F-03', '0553333333', '3');
    assert.ok(
      !calls.some((c) => c.url.includes('notify-whatsapp')),
      'Client must NOT call notify-whatsapp directly (handled server-side in kds-update-status)'
    );

    let strip = kds.getTopStripItems();
    assert.strictEqual(strip.active.length, 2, '2 orders remain active');
    assert.strictEqual(strip.passed.length, 3, '3 passed orders visible in gray');
    assert.deepStrictEqual(
      strip.passed.map((c) => c.ticket_number),
      ['F-03', 'F-02', 'F-01'],
      'Passed gray chips ordered newest-first'
    );
    assert.ok(strip.passed.every((c) => c.color === 'gray'), 'All passed chips are gray');

    // Pass 4th order -> oldest gray chip (F-01) disappears automatically!
    await kds.passOrder('ord-4', 'F-04', '', '4');
    strip = kds.getTopStripItems();
    assert.strictEqual(strip.active.length, 1, '1 order remains active');
    assert.strictEqual(strip.passed.length, 3, 'Rolling 3-order gray cap strictly enforced');
    assert.deepStrictEqual(
      strip.passed.map((c) => c.ticket_number),
      ['F-04', 'F-03', 'F-02'],
      'Oldest gray order F-01 disappeared once 4th order was passed'
    );
    assert.strictEqual(kds.findPassedOrder('ord-1'), null, 'Evicted order F-01 is no longer in gray list');

    // Pass 5th order -> F-02 disappears, keeping [F-05, F-04, F-03]
    await kds.passOrder('ord-5', 'F-05', '', '5');
    strip = kds.getTopStripItems();
    assert.strictEqual(strip.active.length, 0);
    assert.deepStrictEqual(
      strip.passed.map((c) => c.ticket_number),
      ['F-05', 'F-04', 'F-03'],
      'Rolling window shifts cleanly to [F-05, F-04, F-03]'
    );

    // Click gray chip F-04 and undo / restore back to preparing
    const reviewed = kds.findPassedOrder('ord-4');
    assert.ok(reviewed, 'Gray chip order F-04 can be opened for review');
    const restored = await kds.restoreOrderToPrep(reviewed.id, reviewed.ticket_number);
    assert.strictEqual(restored.ok, true, 'Restore to prep succeeds');
    assert.strictEqual(restored.order.in_prep, true, 'Restored order is marked in_prep');
    assert.strictEqual(restored.order.kds_status, 'preparing');

    strip = kds.getTopStripItems();
    assert.deepStrictEqual(strip.active.map((c) => c.ticket_number), ['F-04']);
    assert.strictEqual(strip.active[0].color, 'preparing', 'Restored active chip shows preparing color');
    assert.deepStrictEqual(strip.passed.map((c) => c.ticket_number), ['F-05', 'F-03']);

    // Verify backend persistence payload was sent for both pass and restore
    const restoreCall = calls[calls.length - 1];
    assert.ok(restoreCall.url.includes('action=kds-update-status'));
    assert.strictEqual(restoreCall.body.ticketId, 'ord-4');
    assert.strictEqual(restoreCall.body.restore, true);
    assert.strictEqual(restoreCall.body.status, 'preparing');
  } finally {
    global.fetch = origFetch;
    kds.resetState();
  }
}

function testStripColorCodingAndItemCheckPersistence() {
  kds.resetState();
  const now = Date.now();
  const freshOrder = makeOrder(1, { first_arrived_at: new Date(now - 2 * 60000).toISOString(), in_prep: false });
  const prepOrder = makeOrder(2, { first_arrived_at: new Date(now - 3 * 60000).toISOString(), in_prep: true, kds_status: 'preparing' });
  const warnOrder = makeOrder(3, { first_arrived_at: new Date(now - 9 * 60000).toISOString(), in_prep: true });
  const urgentOrder = makeOrder(4, { first_arrived_at: new Date(now - 18 * 60000).toISOString(), in_prep: false });
  const passedOrder = makeOrder(5, { status: 'completed', kds_status: 'passed', kds_passed_at: new Date(now - 1000).toISOString() });

  assert.strictEqual(kds.getStripChipColor(freshOrder, now), 'new');
  assert.strictEqual(kds.getStripChipColor(prepOrder, now), 'preparing');
  assert.strictEqual(kds.getStripChipColor(warnOrder, now), 'warning');
  assert.strictEqual(kds.getStripChipColor(urgentOrder, now), 'urgent');
  assert.strictEqual(kds.getStripChipColor(passedOrder, now), 'gray');

  // Checked-off item survives board poll updates
  kds.applyBoardPayload({
    ok: true,
    queues: [{ id: 'q-food', prefix: 'F', waitingTickets: [freshOrder] }]
  });
  assert.strictEqual(kds.isItemDone('ord-1', 0), false);
  kds.toggleItemDone('ord-1', 0);
  assert.strictEqual(kds.isItemDone('ord-1', 0), true);

  kds.applyBoardPayload({
    ok: true,
    queues: [{ id: 'q-food', prefix: 'F', waitingTickets: [freshOrder] }]
  });
  assert.strictEqual(kds.isItemDone('ord-1', 0), true, 'Checked-off item must persist across polls');

  // Restaurant tenant prefixes outside F/T/D/K (e.g. saj using A/S) must NOT be hidden
  assert.strictEqual(kds.isKitchenOrder({ queue_id: 'q-saj', queue_prefix: 'A', ticket_number: 'A-01' }), true);
  assert.strictEqual(kds.isKitchenOrder({ queue_id: 'q-saj', queue_prefix: 'S', ticket_number: 'S-12', items: [{ name: 'صاج دجاج', qty: 2 }] }), true);
  assert.strictEqual(kds.isKitchenOrder({ queue_id: 'q-billing', queue_prefix: 'B', kds_excluded: true }), false);
  assert.strictEqual(kds.isKitchenOrder({ queue_id: 'C', items: [{ name: 'قهوة', category: 'drink' }] }), false);
  assert.strictEqual(kds.isKitchenOrder({ queue_id: 'C', items: [{ name: 'كرواسون', category: 'food' }] }), true);

  kds.resetState();
}

async function testPublicJoinFieldStrippingAndValidationLimits() {
  const tenant = 'kdslim' + Date.now().toString(36);
  const host = tenant + '.mken.live';
  const authHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(tenant),
    'x-forwarded-for': '198.51.100.78'
  };

  const createdQ = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'المطبخ', code: 'F', prefix: 'F', target_service_minutes: 8 }
  });
  assert.strictEqual(createdQ.statusCode, 201);
  const foodQueueId = createdQ.body.queue.id;

  // 1. Public customer join-queue MUST strip/ignore items, notes, table_number, service_type
  const pubJoin = await callQueue({
    method: 'POST',
    staff: false,
    query: { tenant: tenant, action: 'join-queue' },
    body: {
      queueId: foodQueueId,
      customerName: 'عميل عام',
      table_number: '99',
      service_type: 'dine_in',
      notes: 'ملاحظة مزورة من العميل العام',
      items: [{ name: 'بند مزور', qty: 5, category: 'food' }]
    }
  });
  assert.strictEqual(pubJoin.statusCode, 200);
  const pubTicket = pubJoin.body.ticket;
  assert.deepStrictEqual(pubTicket.items, [], 'Public join-queue must strip items');
  assert.deepStrictEqual(pubTicket.order_summary, [], 'Public join-queue must strip order_summary');
  assert.strictEqual(pubTicket.table_number, null, 'Public join-queue must strip table_number');
  assert.strictEqual(pubTicket.service_type, null, 'Public join-queue must strip service_type');
  assert.notStrictEqual(pubTicket.notes, 'ملاحظة مزورة من العميل العام', 'Public join-queue must ignore custom notes');

  // 2. Authenticated staff join-queue accepts KDS fields with strict validation limits
  const oversizedItems = [];
  for (let i = 0; i < 65; i++) {
    oversizedItems.push({
      name: 'صنف طويل جداً ' + 'X'.repeat(120) + i,
      qty: i === 0 ? -5 : (i === 1 ? 0 : (i === 2 ? 99999 : 2)),
      category: 'food'
    });
  }
  const staffJoin = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'join-queue' },
    body: {
      queueId: foodQueueId,
      table_number: 'T-' + '9'.repeat(60),
      service_type: 'malicious_type',
      notes: 'ملاحظة ' + 'N'.repeat(300),
      items: oversizedItems
    }
  });
  assert.strictEqual(staffJoin.statusCode, 200);
  const stTicket = staffJoin.body.ticket;
  assert.strictEqual(stTicket.items.length, 50, 'Items must be capped to max 50');
  assert.ok(stTicket.items[0].name.length <= 80, 'Item name must be capped to 80 chars');
  assert.strictEqual(stTicket.items[0].qty, 1, 'Negative qty bounded to 1');
  assert.strictEqual(stTicket.items[1].qty, 1, 'Zero qty bounded to 1');
  assert.strictEqual(stTicket.items[2].qty, 999, 'Excessive qty bounded to 999');
  assert.ok(stTicket.table_number.length <= 30, 'table_number must be capped to 30 chars');
  assert.strictEqual(stTicket.service_type, 'dine_in', 'Unlisted service_type rejected and falls back cleanly');
  assert.ok(stTicket.notes.length <= 200, 'notes must be capped to 200 chars');

  // 3. manual-ticket enforces the exact same limits & allowlist
  const manualRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'manual-ticket' },
    body: {
      queueId: foodQueueId,
      table_number: '',
      service_type: 'not_in_allowlist',
      notes: 'M'.repeat(260),
      items: [{ name: 'A'.repeat(110), qty: -10 }]
    }
  });
  assert.strictEqual(manualRes.statusCode, 200);
  assert.strictEqual(manualRes.body.ticket.items[0].name.length, 80);
  assert.strictEqual(manualRes.body.ticket.items[0].qty, 1);
  assert.strictEqual(manualRes.body.ticket.service_type, null, 'Disallowed service_type stripped when no table');
  assert.strictEqual(manualRes.body.ticket.notes.length, 200);

  // 4. Registered kiosk token IS allowed to submit validated KDS fields on join-queue
  const kioskCreate = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'upsert-kiosk' },
    body: { code: 'K1', name: 'كشك الطلبات 1' }
  });
  assert.strictEqual(kioskCreate.statusCode, 200);
  const kioskToken = kioskCreate.body.rawToken || kioskCreate.body.token;
  assert.ok(kioskToken, 'Kiosk token issued');

  const kioskJoin = await callQueue({
    method: 'POST',
    headers: {
      host: host,
      origin: 'https://' + host,
      'x-kiosk-token': kioskToken,
      'x-forwarded-for': '198.51.100.79'
    },
    query: { action: 'join-queue' },
    body: {
      queueId: foodQueueId,
      table_number: '7',
      service_type: 'dine_in',
      notes: 'من الكشك',
      items: [{ name: 'شاورما صاج', qty: 3, category: 'food' }]
    }
  });
  assert.strictEqual(kioskJoin.statusCode, 200);
  assert.strictEqual(kioskJoin.body.ticket.items.length, 1);
  assert.strictEqual(kioskJoin.body.ticket.table_number, '7');
  assert.strictEqual(kioskJoin.body.ticket.notes, 'من الكشك');
}

async function testBackendQueuePayloadAndPersistenceRoundtrip() {
  const tenant = 'kdsv2' + Date.now().toString(36);
  const host = tenant + '.mken.live';
  const authHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(tenant),
    'x-forwarded-for': '198.51.100.77'
  };

  // 1. Create a kitchen queue (prefix F)
  const createdQ = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'المطبخ الرئيسي', code: 'F', prefix: 'F', target_service_minutes: 8 }
  });
  assert.strictEqual(createdQ.statusCode, 201, 'Create kitchen queue: ' + JSON.stringify(createdQ.body));
  const foodQueueId = createdQ.body.queue.id;

  // 2. Create 4 kitchen tickets via authenticated staff join-queue with items, table_number, service_type, notes
  const createdTickets = [];
  for (let i = 1; i <= 4; i++) {
    const joined = await callQueue({
      method: 'POST',
      headers: authHeaders,
      query: { action: 'join-queue' },
      body: {
        queueId: foodQueueId,
        customerName: 'عميل ' + i,
        customerPhone: '055100000' + i,
        table_number: String(10 + i),
        service_type: i === 4 ? 'delivery_pickup' : 'dine_in',
        notes: 'ملاحظة خاصة للطلب ' + i,
        items: [
          { name: 'كبسة دجاج ' + i, qty: i, category: 'food', notes: 'حار' },
          { name: 'لبن', qty: 1, category: 'drink' }
        ]
      }
    });
    assert.strictEqual(joined.statusCode, 200, 'Join ticket ' + i);
    createdTickets.push(joined.body.ticket);
  }

  // 3. Unauthenticated kds-board & kds-update-status must fail with 401
  const anonBoard = await callQueue({
    method: 'GET',
    staff: false,
    query: { tenant: tenant, action: 'kds-board' }
  });
  assert.strictEqual(anonBoard.statusCode, 401);
  assert.strictEqual(anonBoard.body.code, 'AUTH_REQUIRED');

  const anonMut = await callQueue({
    method: 'POST',
    staff: false,
    query: { tenant: tenant, action: 'kds-update-status' },
    body: { ticketId: createdTickets[0].id, status: 'passed' }
  });
  assert.strictEqual(anonMut.statusCode, 401);

  // 4. Public list-queues remains strictly Zero-PII
  const pubBoard = await callQueue({
    method: 'GET',
    staff: false,
    query: { tenant: tenant, action: 'list-queues' }
  });
  assert.strictEqual(pubBoard.statusCode, 200);
  const pubQ = pubBoard.body.queues.find((q) => q.id === foodQueueId);
  assert.ok(pubQ && pubQ.waitingTickets.length === 4);
  assert.strictEqual(pubQ.waitingTickets[0].customer_name, undefined, 'Zero-PII preserved on list-queues');
  assert.strictEqual(pubQ.waitingTickets[0].customer_phone, undefined, 'Zero-PII preserved on list-queues');

  // 5. Authenticated kds-board includes tenant slug, items, table_number, service_type, notes
  let board = await callQueue({
    method: 'GET',
    headers: authHeaders,
    query: { action: 'kds-board' }
  });
  assert.strictEqual(board.statusCode, 200);
  assert.strictEqual(board.body.tenant, tenant, 'kds-board returns authoritative authenticated tenant');
  let qData = board.body.queues.find((q) => q.id === foodQueueId);
  assert.strictEqual(qData.waitingTickets.length, 4);
  const firstTicket = qData.waitingTickets[0];
  assert.strictEqual(firstTicket.table_number, '11');
  assert.strictEqual(firstTicket.service_type, 'dine_in');
  assert.strictEqual(firstTicket.notes, 'ملاحظة خاصة للطلب 1');
  assert.strictEqual(firstTicket.items.length, 2);
  assert.strictEqual(firstTicket.items[0].name, 'كبسة دجاج 1');
  assert.strictEqual(firstTicket.items[0].qty, 1);
  assert.strictEqual(firstTicket.items[0].notes, 'حار');

  // 6. Start prep persists across next poll
  const prepRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: createdTickets[0].id, status: 'preparing' }
  });
  assert.strictEqual(prepRes.statusCode, 200);
  assert.strictEqual(prepRes.body.ticket.in_prep, true);
  assert.strictEqual(prepRes.body.ticket.kds_status, 'preparing');

  board = await callQueue({ method: 'GET', headers: authHeaders, query: { action: 'kds-board' } });
  qData = board.body.queues.find((q) => q.id === foodQueueId);
  const polledFirst = qData.waitingTickets.find((t) => t.id === createdTickets[0].id);
  assert.strictEqual(polledFirst.in_prep, true, 'in_prep must persist on next poll');

  // 7. Pass all 4 tickets -> server returns ONLY 3 visible gray orders (ticket 1 evicted!)
  for (let i = 0; i < 4; i++) {
    const passRes = await callQueue({
      method: 'POST',
      headers: authHeaders,
      query: { action: 'kds-update-status' },
      body: { ticketId: createdTickets[i].id, status: 'passed' }
    });
    assert.strictEqual(passRes.statusCode, 200);
    assert.strictEqual(passRes.body.transition, 'passed');
    assert.strictEqual(passRes.body.ticket.kds_status, 'passed');
  }

  board = await callQueue({ method: 'GET', headers: authHeaders, query: { action: 'kds-board' } });
  qData = board.body.queues.find((q) => q.id === foodQueueId);
  assert.strictEqual(qData.waitingTickets.length, 0, 'Passed tickets must NOT reappear in waitingTickets on next poll');
  assert.strictEqual(board.body.passedTickets.length, 3, 'Server returns strictly 3 visible gray passed tickets');
  assert.deepStrictEqual(
    board.body.passedTickets.map((t) => t.id),
    [createdTickets[3].id, createdTickets[2].id, createdTickets[1].id],
    'Oldest passed order (ticket 1) evicted on server after 4th pass'
  );

  kds.resetState();
  kds.applyBoardPayload(board.body);
  const stripAfter4 = kds.getTopStripItems();
  assert.strictEqual(stripAfter4.active.length, 0);
  assert.strictEqual(stripAfter4.passed.length, 3);
  assert.deepStrictEqual(
    stripAfter4.passed.map((c) => c.id),
    [createdTickets[3].id, createdTickets[2].id, createdTickets[1].id]
  );

  // 8. Undo / restore ticket 3 -> evicted ticket 1 MUST NOT resurrect on next poll OR page refresh!
  const undoRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: createdTickets[2].id, status: 'preparing', restore: true }
  });
  assert.strictEqual(undoRes.statusCode, 200);
  assert.strictEqual(undoRes.body.transition, 'restored');
  assert.strictEqual(undoRes.body.ticket.in_prep, true);
  assert.strictEqual(undoRes.body.ticket.status, 'waiting');

  board = await callQueue({ method: 'GET', headers: authHeaders, query: { action: 'kds-board' } });
  qData = board.body.queues.find((q) => q.id === foodQueueId);
  assert.strictEqual(qData.waitingTickets.length, 1, 'Restored ticket appears in waitingTickets on next poll');
  assert.strictEqual(qData.waitingTickets[0].id, createdTickets[2].id);
  assert.strictEqual(qData.waitingTickets[0].in_prep, true);
  assert.deepStrictEqual(
    board.body.passedTickets.map((t) => t.id),
    [createdTickets[3].id, createdTickets[1].id],
    'Evicted ticket 1 must NOT resurrect when ticket 3 is restored'
  );

  // Simulate full page refresh -> still only [ticket 4, ticket 2] in gray strip
  kds.resetState();
  kds.applyBoardPayload(board.body);
  const stripAfterRefresh = kds.getTopStripItems();
  assert.deepStrictEqual(
    stripAfterRefresh.passed.map((c) => c.id),
    [createdTickets[3].id, createdTickets[1].id],
    'Evicted ticket 1 must NOT resurrect after page refresh'
  );
  kds.resetState();
}

async function testCounterCleanupOnKdsPassAndSafeRestore() {
  const tenant = 'kdscnt' + Date.now().toString(36);
  const host = tenant + '.mken.live';
  const authHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(tenant),
    'x-forwarded-for': '198.51.100.80'
  };

  const qRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'المطبخ', code: 'F', prefix: 'F', target_service_minutes: 6 }
  });
  assert.strictEqual(qRes.statusCode, 201);
  const foodQueueId = qRes.body.queue.id;

  const qOtherRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'المشروبات', code: 'D', prefix: 'D', target_service_minutes: 4 }
  });
  const otherQueueId = qOtherRes.body.queue.id;

  const cRes = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'add-counter' },
    body: { name: 'كاونتر المطبخ 1', counter_number: 1, assigned_queue_ids: [foodQueueId] }
  });
  assert.strictEqual(cRes.statusCode, 201);
  const counterId = cRes.body.counter.id;

  // Create 2 tickets
  const t1 = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'join-queue' },
    body: { queueId: foodQueueId, items: [{ name: 'برجر', qty: 1 }] }
  })).body.ticket;
  const t2 = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'join-queue' },
    body: { queueId: foodQueueId, items: [{ name: 'بيتزا', qty: 1 }] }
  })).body.ticket;

  // Call t1 to counter & start service -> status = in_service, counter.current_ticket_id = t1.id
  const call1 = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'call-next' },
    body: { counterId }
  });
  assert.strictEqual(call1.statusCode, 200);
  assert.strictEqual(call1.body.counter.current_ticket_id, t1.id);

  await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'start-service' },
    body: { counterId }
  });

  // Pass t1 from KDS -> counter MUST be cleaned up + completion duration & log recorded
  const pass1 = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: t1.id, status: 'passed' }
  });
  assert.strictEqual(pass1.statusCode, 200);

  const counterAfterPass = queueHandler._memory.counters[tenant].find((c) => c.id === counterId);
  assert.strictEqual(counterAfterPass.current_ticket_id, null, 'Counter current_ticket_id cleared on KDS pass');
  assert.strictEqual(counterAfterPass.current_ticket_number, null, 'Counter current_ticket_number cleared on KDS pass');
  assert.strictEqual(counterAfterPass.current_session_started_at, null);
  assert.strictEqual(counterAfterPass.completed_today_count, 1, 'Counter completed_today_count incremented on KDS pass');
  const t1Mem = queueHandler._memory.tickets[tenant].find((t) => t.id === t1.id);
  assert.ok(t1Mem.service_completed_at, 'service_completed_at recorded');
  assert.ok(t1Mem.service_duration_seconds >= 10, 'service_duration_seconds recorded');
  assert.ok(
    (queueHandler._memory.serviceLogs[tenant] || []).some((l) => l.ticket_id === t1.id && l.counter_id === counterId),
    'Service log recorded on KDS pass for counter ticket'
  );

  // Counter moves on to t2!
  const call2 = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'call-next' },
    body: { counterId }
  });
  assert.strictEqual(call2.statusCode, 200);
  assert.strictEqual(call2.body.counter.current_ticket_id, t2.id);

  // Now undo/restore t1 while counter is BUSY with t2 -> MUST safely restore to 'waiting' (NOT in_service) & NOT touch counter
  const restore1 = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: t1.id, status: 'preparing', restore: true }
  });
  assert.strictEqual(restore1.statusCode, 200);
  assert.strictEqual(restore1.body.ticket.status, 'waiting', 'Restoring while counter is busy falls back safely to waiting');
  assert.strictEqual(restore1.body.ticket.kds_status, 'preparing');
  assert.strictEqual(counterAfterPass.current_ticket_id, t2.id, 'Busy counter must keep serving t2 untouched');

  // Now pass t2, reassign counter to otherQueueId, then undo t2 -> MUST safely restore to 'waiting'
  await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: t2.id, status: 'passed' }
  });
  counterAfterPass.assigned_queue_ids = [otherQueueId];
  const restore2 = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: t2.id, status: 'preparing', restore: true }
  });
  assert.strictEqual(restore2.statusCode, 200);
  assert.strictEqual(restore2.body.ticket.status, 'waiting', 'Restoring when counter was reassigned falls back safely to waiting');
  assert.strictEqual(restore2.body.ticket.kds_status, 'preparing');
  assert.strictEqual(counterAfterPass.current_ticket_id, null);
}

async function testPerTicketPassUndoSerializationAndIsolatedRollback() {
  kds.resetState();
  const origFetch = global.fetch;

  // Scenario A: Immediate Pass then Undo on the SAME ticket while Pass HTTP is still slow/in-flight
  const requestLog = [];
  let releaseFirstRequest = null;

  global.fetch = function (url, opts) {
    const body = JSON.parse(opts.body);
    requestLog.push({ phase: 'start', ticketId: body.ticketId, status: body.status, restore: Boolean(body.restore) });

    if (body.status === 'passed') {
      return new Promise((resolve) => {
        releaseFirstRequest = () => {
          requestLog.push({ phase: 'end', ticketId: body.ticketId, status: body.status });
          resolve({
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              transition: 'passed',
              ticket: {
                id: body.ticketId,
                ticket_number: body.ticketNumber,
                status: 'completed',
                kds_status: 'passed',
                in_prep: false,
                kds_passed_at: new Date().toISOString(),
                kds_passed_seq: 1
              }
            })
          });
        };
      });
    }

    requestLog.push({ phase: 'end', ticketId: body.ticketId, status: body.status, restore: Boolean(body.restore) });
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        transition: 'restored',
        ticket: {
          id: body.ticketId,
          ticket_number: body.ticketNumber,
          status: 'waiting',
          kds_status: 'preparing',
          in_prep: true,
          kds_passed_at: null,
          kds_passed_seq: 0
        }
      })
    });
  };

  try {
    kds.seedStateForTests({
      staffAuthenticated: true,
      activeOrders: [makeOrder(1), makeOrder(2)],
      passedOrders: []
    });

    const passPromise = kds.passOrder('ord-1', 'F-01', '', '1');
    // Immediately click Undo BEFORE Pass finishes on server
    const undoPromise = kds.restoreOrderToPrep('ord-1', 'F-01');

    // Wait a tick -> Undo HTTP MUST NOT have started yet because Pass is still in-flight!
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(requestLog.length, 1, 'Undo request must wait in per-ticket queue until Pass settles');
    assert.strictEqual(requestLog[0].status, 'passed');

    // Now let Pass settle -> Undo runs strictly AFTER Pass finishes
    releaseFirstRequest();
    const [passRes, undoRes] = await Promise.all([passPromise, undoPromise]);
    assert.strictEqual(passRes.ok, true);
    assert.strictEqual(undoRes.ok, true);

    assert.deepStrictEqual(
      requestLog.map((e) => e.phase + ':' + e.status),
      ['start:passed', 'end:passed', 'start:preparing', 'end:preparing'],
      'Pass and Undo requests must execute strictly serially on the server'
    );
    assert.ok(
      kds.getActiveOrders().some((o) => o.id === 'ord-1' && o.in_prep === true),
      'Final state keeps ord-1 active & preparing (not clobbered by earlier Pass response)'
    );
    assert.ok(
      !kds.getPassedOrders().some((o) => o.id === 'ord-1'),
      'ord-1 is not left in passedOrders'
    );

    // Scenario B: Isolated per-ticket rollback — ord-1 Pass fails while ord-2 Pass succeeds concurrently!
    kds.resetState();
    kds.seedStateForTests({
      staffAuthenticated: true,
      activeOrders: [makeOrder(1), makeOrder(2), makeOrder(3)],
      passedOrders: []
    });

    let failOrd1 = null;
    global.fetch = function (url, opts) {
      const body = JSON.parse(opts.body);
      if (body.ticketId === 'ord-1') {
        return new Promise((resolve) => {
          failOrd1 = () => resolve({
            ok: false,
            status: 500,
            json: async () => ({ ok: false, error: 'فشل مؤقت' })
          });
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transition: 'passed',
          ticket: {
            id: body.ticketId,
            ticket_number: body.ticketNumber,
            status: 'completed',
            kds_status: 'passed',
            in_prep: false,
            kds_passed_at: new Date().toISOString(),
            kds_passed_seq: 10
          }
        })
      });
    };

    const pFail = kds.passOrder('ord-1', 'F-01');
    const pOk = kds.passOrder('ord-2', 'F-02');
    const okRes = await pOk;
    assert.strictEqual(okRes.ok, true);

    // Now ord-1 fails AFTER ord-2 already succeeded -> MUST roll back ONLY ord-1, keeping ord-2 passed!
    failOrd1();
    const failRes = await pFail;
    assert.strictEqual(failRes.ok, false);

    assert.ok(kds.getActiveOrders().some((o) => o.id === 'ord-1'), 'Failed ord-1 rolled back to active');
    assert.ok(!kds.getActiveOrders().some((o) => o.id === 'ord-2'), 'Successful ord-2 must NOT be rolled back to active');
    assert.ok(kds.getPassedOrders().some((o) => o.id === 'ord-2'), 'Successful ord-2 remains in passedOrders');
    assert.ok(!kds.getPassedOrders().some((o) => o.id === 'ord-1'), 'Failed ord-1 removed from passedOrders');
  } finally {
    global.fetch = origFetch;
    kds.resetState();
  }
}

async function testServerSideWhatsAppNotificationForCounterAgent() {
  const tenant = 'kdswa' + Date.now().toString(36);
  const host = tenant + '.mken.live';
  const adminHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(tenant),
    'x-forwarded-for': '198.51.100.81'
  };

  // Create kitchen queue & ticket with customer phone
  const qRes = await callQueue({
    method: 'POST',
    headers: adminHeaders,
    query: { action: 'create-queue' },
    body: { name: 'المطبخ', code: 'F', prefix: 'F', target_service_minutes: 8 }
  });
  const foodQueueId = qRes.body.queue.id;

  const tRes = await callQueue({
    method: 'POST',
    headers: adminHeaders,
    query: { action: 'join-queue' },
    body: {
      queueId: foodQueueId,
      customerName: 'فهد',
      customerPhone: '0559998877',
      table_number: '5',
      items: [{ name: 'شاورما', qty: 1, category: 'food' }]
    }
  });
  const ticket = tRes.body.ticket;

  // Create a counter_agent staff member & sign their queue token
  const agentUser = {
    id: 'usr_kds_agent_' + Date.now(),
    tenant_slug: tenant,
    full_name: 'شيف المطبخ',
    role: 'counter_agent',
    counter_id: null,
    is_active: true,
    session_epoch: 1
  };
  queueHandler._memory.users[tenant] = (queueHandler._memory.users[tenant] || []).concat([agentUser]);
  const agentToken = queueGuard.signStaffToken({
    id: agentUser.id,
    tenant_slug: tenant,
    role: 'counter_agent',
    name: agentUser.full_name,
    sv: 1,
    aud: 'queue',
    exp: Date.now() + 3600000
  });
  const agentHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: 'mkn_queue_staff=' + agentToken,
    'x-forwarded-for': '198.51.100.82'
  };

  // Verify counter_agent CANNOT call notify-whatsapp directly (403)
  const directWa = await callQueue({
    method: 'POST',
    headers: agentHeaders,
    query: { action: 'notify-whatsapp' },
    body: { customer_phone: '0559998877', eventType: 'order_ready', ticket_number: ticket.ticket_number }
  });
  assert.strictEqual(directWa.statusCode, 403, 'counter_agent gets 403 on direct notify-whatsapp');

  // Spy on server-side notifyWhatsapp.sendQueueWhatsAppNotification
  const waCalls = [];
  const origSendWa = notifyWhatsapp.sendQueueWhatsAppNotification;
  notifyWhatsapp.sendQueueWhatsAppNotification = async function (slug, phone, eventType, payload) {
    waCalls.push({ slug, phone, eventType, payload });
    return { ok: true, simulated: true };
  };

  try {
    const passRes = await callQueue({
      method: 'POST',
      headers: agentHeaders,
      query: { action: 'kds-update-status' },
      body: { ticketId: ticket.id, status: 'passed' }
    });
    assert.strictEqual(passRes.statusCode, 200, 'counter_agent can pass ticket via kds-update-status');
    assert.strictEqual(passRes.body.whatsapp_notified, true);

    // Wait a tick for non-blocking Promise in afterCommit
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(waCalls.length, 1, 'Server-side WhatsApp ready notification triggered automatically');
    assert.strictEqual(waCalls[0].slug, tenant);
    assert.strictEqual(waCalls[0].phone, '0559998877');
    assert.strictEqual(waCalls[0].eventType, 'order_ready');
    assert.strictEqual(waCalls[0].payload.ticket_number, ticket.ticket_number);
    assert.strictEqual(waCalls[0].payload.table_number, '5');

    // Even if WhatsApp dispatch rejects, kds-update-status MUST NOT fail
    const t2 = (await callQueue({
      method: 'POST',
      headers: adminHeaders,
      query: { action: 'join-queue' },
      body: { queueId: foodQueueId, customerPhone: '0550001122', items: [{ name: 'فلافل', qty: 2 }] }
    })).body.ticket;

    notifyWhatsapp.sendQueueWhatsAppNotification = async function () {
      throw new Error('Simulated WhatsApp upstream failure');
    };
    const passRes2 = await callQueue({
      method: 'POST',
      headers: agentHeaders,
      query: { action: 'kds-update-status' },
      body: { ticketId: t2.id, status: 'passed' }
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(passRes2.statusCode, 200, 'WhatsApp failure must never fail kds-update-status');
    assert.strictEqual(passRes2.body.transition, 'passed');
  } finally {
    notifyWhatsapp.sendQueueWhatsAppNotification = origSendWa;
  }
}

async function testScopedTicketLookupAndPublicEventRedaction() {
  const tenant = 'kdsscp' + Date.now().toString(36);
  const host = tenant + '.mken.live';
  const authHeaders = {
    host: host,
    origin: 'https://' + host,
    cookie: staffCookie(tenant),
    'x-forwarded-for': '198.51.100.83'
  };

  // Create two zones & two kitchen queues
  const zA = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'upsert-zone' },
    body: { name: 'صالة أ', code: 'ZA' }
  })).body.zone;
  if (queueHandler._memory.entitlements && queueHandler._memory.entitlements[tenant]) {
    queueHandler._memory.entitlements[tenant].extra_zones_purchased = 2;
  }
  const zB = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'upsert-zone' },
    body: { name: 'صالة ب', code: 'ZB' }
  })).body.zone;

  const qA = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'مطبخ أ', code: 'F', prefix: 'F', zone_id: zA.id }
  })).body.queue;
  const qB = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'create-queue' },
    body: { name: 'مطبخ ب', code: 'F', prefix: 'F', zone_id: zB.id }
  })).body.queue;

  // Inject an OLDER DAY ticket F-12 into memory
  const oldTicket = {
    id: 'tkt_old_day_f12',
    tenant_slug: tenant,
    branch_id: 'default',
    zone_id: zA.id,
    queue_id: qA.id,
    ticket_number: 'F-12',
    status: 'completed',
    kds_status: 'passed',
    service_date: '2020-01-01',
    first_arrived_at: '2020-01-01T10:00:00.000Z',
    kds_passed_at: '2020-01-01T10:05:00.000Z'
  };
  queueHandler._memory.tickets[tenant].push(oldTicket);

  // 1. Lookup by ticketNumber 'F-12' MUST NOT match old day's ticket -> 404
  const missOld = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketNumber: 'F-12', status: 'preparing', restore: true, zoneId: zA.id }
  });
  assert.strictEqual(missOld.statusCode, 404, 'Must NOT mutate an older day ticket when falling back to ticketNumber');
  assert.strictEqual(oldTicket.status, 'completed');

  // 2. Create today's F-12 in Zone A and today's F-12 in Zone B
  const todayA = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'join-queue' },
    body: {
      queueId: qA.id,
      zoneId: zA.id,
      customerName: 'سري أ',
      customerPhone: '0551231231',
      table_number: 'Table-Secret-A',
      notes: 'ملاحظة حساسة جداً',
      items: [{ name: 'طلب خاص سري', qty: 2, category: 'food' }]
    }
  })).body.ticket;
  const memTodayA = queueHandler._memory.tickets[tenant].find((t) => t.id === todayA.id);
  memTodayA.ticket_number = 'F-12';

  const todayB = (await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'join-queue' },
    body: {
      queueId: qB.id,
      zoneId: zB.id,
      customerName: 'سري ب',
      table_number: 'Table-Secret-B',
      notes: 'ملاحظة ب',
      items: [{ name: 'طلب ب', qty: 1, category: 'food' }]
    }
  })).body.ticket;
  const memTodayB = queueHandler._memory.tickets[tenant].find((t) => t.id === todayB.id);
  memTodayB.ticket_number = 'F-12';

  // Non-existent ticketId MUST NOT fall back to ticketNumber and mutate another ticket
  const badId = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: 'tkt_does_not_exist', ticketNumber: 'F-12', status: 'passed', zoneId: zA.id }
  });
  assert.strictEqual(badId.statusCode, 404, 'Explicit unknown ticketId must NOT fall back to ticketNumber');

  // Scoped ticketNumber lookup for zone B mutates ONLY todayB (not todayA, not oldTicket)
  const scopedB = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketNumber: 'F-12', status: 'preparing', zoneId: zB.id }
  });
  assert.strictEqual(scopedB.statusCode, 200);
  assert.strictEqual(scopedB.body.ticket.id, todayB.id, 'Scoped zone lookup matched todayB only');
  assert.strictEqual(memTodayA.in_prep, false, 'Zone A ticket untouched');
  assert.strictEqual(oldTicket.status, 'completed', 'Older day ticket untouched');

  // 3. Public SSE broadcast kds_status_updated MUST strip notes, items, order_summary, table_number, PII
  const ssePair = createMockReqRes({
    method: 'GET',
    staff: false,
    query: { tenant: tenant, action: 'events' }
  });
  await queueHandler(ssePair.req, ssePair.res);

  const passA = await callQueue({
    method: 'POST',
    headers: authHeaders,
    query: { action: 'kds-update-status' },
    body: { ticketId: todayA.id, status: 'passed' }
  });
  assert.strictEqual(passA.statusCode, 200);

  const sseOutput = ssePair.res.chunks.join('');
  assert.ok(sseOutput.includes('event: kds_status_updated'), 'SSE kds_status_updated emitted');
  assert.ok(sseOutput.includes('F-12'), 'Public event includes ticket_number');
  assert.ok(!sseOutput.includes('ملاحظة حساسة جداً'), 'SSE must strip notes');
  assert.ok(!sseOutput.includes('طلب خاص سري'), 'SSE must strip items');
  assert.ok(!sseOutput.includes('Table-Secret-A'), 'SSE must strip table_number');
  assert.ok(!sseOutput.includes('سري أ'), 'SSE must strip customer_name');
  assert.ok(!sseOutput.includes('0551231231'), 'SSE must strip customer_phone');
  assert.ok(!sseOutput.includes('"items"'), 'SSE payload must not contain items key');
  assert.ok(!sseOutput.includes('"notes"'), 'SSE payload must not contain notes key');
  assert.ok(!sseOutput.includes('"table_number"'), 'SSE payload must not contain table_number key');

  // Clean up mock SSE client
  queueHandler._memory.sseClients[tenant] = [];
}

async function testSequentialPollingGuardsTimeoutStaleAnd403() {
  kds.resetState();
  const origFetch = global.fetch;
  let activeRequests = 0;
  let maxConcurrent = 0;
  let totalCalls = 0;
  let completedCalls = 0;

  global.fetch = function () {
    activeRequests += 1;
    totalCalls += 1;
    if (activeRequests > maxConcurrent) maxConcurrent = activeRequests;
    return new Promise((resolve) => {
      setTimeout(() => {
        activeRequests -= 1;
        completedCalls += 1;
        resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, tenant: 'saj', queues: [], passedTickets: [] })
        });
      }, 90);
    });
  };

  try {
    // 1. Concurrent direct calls coalesce to a single in-flight fetch & capture authenticated session tenant
    const p1 = kds.fetchActiveKitchenOrders('', 'default');
    assert.strictEqual(kds.isPollInFlight(), true);
    const p2 = kds.fetchActiveKitchenOrders('', 'default');
    const p3 = kds.fetchActiveKitchenOrders('', 'default');
    assert.strictEqual(p1, p2, 'In-flight guard must return same promise');
    assert.strictEqual(p2, p3);
    const res1 = await p1;
    await Promise.all([p2, p3]);
    assert.strictEqual(totalCalls, 1, 'Only 1 HTTP request fired for 3 overlapping calls');
    assert.strictEqual(res1.tenant, 'saj', 'Authenticated tenant slug captured from server response');
    assert.strictEqual(kds.getTenantSlug(), 'saj');
    assert.strictEqual(kds.isPollInFlight(), false);

    // 2. Manual triggerNow() while poll is in-flight must NOT spawn duplicate timers
    totalCalls = 0;
    completedCalls = 0;
    maxConcurrent = 0;
    let updateCount = 0;
    const poller = kds.startSequentialPolling({
      intervalMs: 250,
      slug: 'saj',
      branch: 'default',
      onUpdate: () => { updateCount += 1; }
    });
    // Spam manual Refresh 4 times while first request is still in-flight!
    poller.triggerNow();
    poller.triggerNow();
    poller.triggerNow();
    poller.triggerNow();
    await new Promise((r) => setTimeout(r, 420));
    poller.stop();
    assert.strictEqual(maxConcurrent, 1, 'Sequential poller must never overlap in-flight requests');
    assert.ok(totalCalls >= 1 && totalCalls <= 2, 'Manual refresh spam must not duplicate polling timers; got ' + totalCalls);
    assert.strictEqual(updateCount, completedCalls, 'onUpdate must fire once per completed poll (no duplicate handlers)');

    // 3. AbortController timeout aborts a hung request
    kds.resetState();
    let sawAbortSignal = false;
    global.fetch = function (url, opts) {
      return new Promise((resolve, reject) => {
        if (opts && opts.signal) {
          opts.signal.addEventListener('abort', () => {
            sawAbortSignal = true;
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          });
        }
      });
    };
    const timeoutRes = await kds.fetchActiveKitchenOrders('saj', 'default', 40);
    assert.strictEqual(sawAbortSignal, true, 'AbortController signal must abort hung poll');
    assert.strictEqual(timeoutRes.ok, false);
    assert.strictEqual(timeoutRes.code, 'TIMEOUT');

    // 4. Stale poll response started BEFORE a local mutation must be ignored!
    kds.resetState();
    kds.seedStateForTests({
      staffAuthenticated: true,
      activeOrders: [makeOrder(1)],
      passedOrders: []
    });
    let resolveStalePoll = null;
    global.fetch = function (url) {
      if (url.includes('action=kds-board')) {
        return new Promise((resolve) => {
          resolveStalePoll = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              tenant: 'saj',
              queues: [{ id: 'q-food-test', prefix: 'F', waitingTickets: [makeOrder(1)] }],
              passedTickets: []
            })
          });
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transition: 'passed',
          ticket: Object.assign(makeOrder(1), {
            status: 'completed',
            kds_status: 'passed',
            kds_passed_at: new Date().toISOString(),
            kds_passed_seq: 1
          })
        })
      });
    };

    const stalePollPromise = kds.fetchActiveKitchenOrders('saj', 'default');
    // Pass ord-1 locally & on server WHILE stalePollPromise is still in-flight!
    await kds.passOrder('ord-1', 'F-01');
    assert.strictEqual(kds.getActiveOrders().length, 0);
    assert.strictEqual(kds.getPassedOrders().length, 1);

    // Now the stale poll resolves with ord-1 still waiting -> MUST be ignored!
    resolveStalePoll();
    const stalePollResult = await stalePollPromise;
    assert.strictEqual(stalePollResult.stale, true, 'Poll started before local mutation must be flagged stale');
    assert.strictEqual(kds.getActiveOrders().length, 0, 'Stale poll must NOT resurrect passed order into activeOrders');
    assert.strictEqual(kds.getPassedOrders().length, 1);

    // 5. TENANT_REQUIRED and 403 FORBIDDEN stop polling automatically
    kds.resetState();
    global.fetch = async function () {
      return {
        ok: false,
        status: 400,
        json: async () => ({ ok: false, code: 'TENANT_REQUIRED', error: 'تعذر تحديد المنشأة' })
      };
    };
    let capturedErr = null;
    const apexPoller = kds.startSequentialPolling({
      intervalMs: 250,
      onError: (err) => { capturedErr = err; }
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(capturedErr && capturedErr.code === 'TENANT_REQUIRED');
    assert.strictEqual(apexPoller.isRunning(), false, 'Poller must stop cleanly on TENANT_REQUIRED');

    kds.resetState();
    global.fetch = async function () {
      return {
        ok: false,
        status: 403,
        json: async () => ({ ok: false, code: 'FORBIDDEN', error: 'لا تملك صلاحية هذا الإجراء.' })
      };
    };
    let captured403 = null;
    const forbiddenPoller = kds.startSequentialPolling({
      intervalMs: 250,
      onError: (err) => { captured403 = err; }
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(captured403 && captured403.status === 403 && captured403.code === 'FORBIDDEN');
    assert.strictEqual(forbiddenPoller.isRunning(), false, 'Poller must stop cleanly on 403 FORBIDDEN');
  } finally {
    kds.resetState();
    global.fetch = origFetch;
  }
}

function testApexAndMissingTenantGracefulHandling() {
  const reserved = loadReservedSlugs();
  assert.strictEqual(
    reserved.isReservedSlug('kitchen-display'),
    true,
    'kitchen-display must be in PLATFORM_SYSTEM_SLUGS so www.mken.live/kitchen-display is not rewritten to /subscriber/kitchen-display'
  );

  const apexCtx = kds.resolveTenantContext({ hostname: 'www.mken.live', search: '' });
  assert.strictEqual(apexCtx.isApex, true);
  assert.strictEqual(apexCtx.slug, null);

  // Untrusted ?tenant=x on www.mken.live MUST NOT become trusted slug
  const apexWithQuery = kds.resolveTenantContext({ hostname: 'www.mken.live', search: '?tenant=untrusted-evil' });
  assert.strictEqual(apexWithQuery.isApex, true);
  assert.strictEqual(apexWithQuery.slug, null, 'Untrusted ?tenant= query param on apex must NOT populate slug');

  const bareApex = kds.resolveTenantContext({ hostname: 'mken.live', search: '' });
  assert.strictEqual(bareApex.isApex, true);
  assert.strictEqual(bareApex.slug, null);

  const subCtx = kds.resolveTenantContext({ hostname: 'saj.mken.live', search: '' });
  assert.strictEqual(subCtx.isApex, false);
  assert.strictEqual(subCtx.slug, 'saj');

  const rewaCtx = kds.resolveTenantContext({ hostname: 'www.rewa.care', search: '' });
  assert.strictEqual(rewaCtx.isApex, false);
  assert.strictEqual(rewaCtx.slug, 'rewa');

  assert.strictEqual(
    kds.buildTenantKdsUrl('Saj', { hostname: 'www.mken.live', protocol: 'https:', port: '' }),
    'https://saj.mken.live/kitchen-display'
  );
  assert.strictEqual(
    kds.buildTenantKdsUrl('saj', { hostname: 'localhost', protocol: 'http:', port: '3000' }),
    'http://saj.localhost:3000/kitchen-display'
  );
  assert.strictEqual(kds.buildTenantKdsUrl('---', { hostname: 'www.mken.live' }), null);
}

function testHtmlRedesignAndNoFlickerGuards() {
  const html = fs.readFileSync(path.join(ROOT, 'mkn-theme/public/kitchen-display.html'), 'utf8');

  // Required redesigned RTL UI elements
  assert.ok(html.includes('dir="rtl"'), 'HTML must be RTL');
  assert.ok(html.includes('id="orderNumberStrip"'), 'Must include top order-number strip');
  assert.ok(html.includes('id="stripActiveChips"'), 'Must include active strip chips container');
  assert.ok(html.includes('id="stripPassedChips"'), 'Must include gray passed strip chips container');
  assert.ok(html.includes('chip-gray'), 'Must style passed orders in gray');
  assert.ok(html.includes('id="passedOrderModal"'), 'Must include passed order review modal');
  assert.ok(html.includes('إرجاع للتحضير (تراجع)'), 'Must include exact Arabic undo/restore button label');
  assert.ok(html.includes('id="kdsUndoToast"'), 'Must include instant undo toast banner');
  assert.ok(html.includes('id="kdsTenantPrompt"'), 'Must include graceful missing-tenant / apex UI');
  assert.ok(html.includes('id="kdsAuthPrompt"'), 'Must include staff PIN login UI');

  // 403 permission handling & authenticated tenant header
  assert.ok(html.includes('صلاحية غير كافية'), 'HTML must display clear permission message on 403');
  assert.ok(html.includes('result.tenant'), 'HTML must update tenant header from authenticated server response');
  assert.ok(html.includes('!tenantCtx.isApex && tenantCtx.slug'), 'HTML must not display untrusted query param tenant on apex');

  // Eliminated audited anti-patterns
  assert.ok(!html.includes('setInterval(renderOrders'), 'Must NOT have 5s full innerHTML renderOrders interval');
  assert.ok(!html.includes('setInterval(poll'), 'Must NOT have overlapping setInterval(poll) polling');
  assert.ok(!html.includes('grid.innerHTML'), 'Must NOT wipe grid.innerHTML (use incremental DOM reconciliation)');
  assert.ok(html.includes('startSequentialPolling'), 'Must use in-flight guarded sequential poller');
  assert.ok(html.includes('reconcileBoard'), 'Must use incremental board reconciliation');
}

async function main() {
  console.log('================================================================');
  console.log('🧪 Running Mken KDS Order-Preparer v2 Test Suite');
  console.log('================================================================');

  await testRollingThreeGrayCapAndUndoState();
  console.log('✅ 1. Rolling 3-order gray cap (4th pass evicts oldest) & undo/restore state passed');

  testStripColorCodingAndItemCheckPersistence();
  console.log('✅ 2. Top strip color coding, checked-item persistence & restaurant prefix compatibility passed');

  await testPublicJoinFieldStrippingAndValidationLimits();
  console.log('✅ 3. Public join-queue KDS field stripping + staff/kiosk validation limits passed');

  await testBackendQueuePayloadAndPersistenceRoundtrip();
  console.log('✅ 4. Backend KDS payload, Zero-PII, pass/restore & no 4th-gray resurrection passed');

  await testCounterCleanupOnKdsPassAndSafeRestore();
  console.log('✅ 5. Counter cleanup on KDS pass & safe restore when counter is busy/reassigned passed');

  await testPerTicketPassUndoSerializationAndIsolatedRollback();
  console.log('✅ 6. Per-ticket Pass/Undo serialization & isolated per-ticket failure rollback passed');

  await testServerSideWhatsAppNotificationForCounterAgent();
  console.log('✅ 7. Server-side WhatsApp order_ready notification for counter_agent passed');

  await testScopedTicketLookupAndPublicEventRedaction();
  console.log('✅ 8. Scoped ticket lookup (day/zone/id) & public SSE event redaction passed');

  await testSequentialPollingGuardsTimeoutStaleAnd403();
  console.log('✅ 9. Sequential polling AbortController timeout, stale-poll guard, refresh dedupe & 403 passed');

  testApexAndMissingTenantGracefulHandling();
  console.log('✅ 10. Apex www.mken.live/kitchen-display routing & untrusted query-tenant protection passed');

  testHtmlRedesignAndNoFlickerGuards();
  console.log('✅ 11. Arabic RTL KDS HTML redesign, 403 permission UI & zero-flicker guards passed');

  console.log('\n🎉 All KDS v2 tests passed!');
}

main().catch((err) => {
  console.error('❌ KDS v2 test failed:', err);
  process.exit(1);
});
