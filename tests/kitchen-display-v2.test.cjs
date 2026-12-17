'use strict';

/**
 * Automated Unit & API Integration Tests for Mken KDS Order-Preparer v2
 * Covers:
 * - Top color-coded order-number strip & rolling 3-order gray cap (4th pass evicts oldest gray)
 * - Undo / restore flow ("إرجاع للتحضير (تراجع)") with backend persistence
 * - Queue payload items, table/service type, and notes (while keeping list-queues Zero-PII)
 * - In-flight guarded sequential polling (zero overlapping slow requests)
 * - Graceful apex / missing-tenant handling (www.mken.live/kitchen-display)
 * - Flicker-free incremental DOM structure checks on kitchen-display.html
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const kds = require('../mkn-theme/public/js/kitchen-display.js');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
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
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; },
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

  global.fetch = async function (url, opts) {
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    calls.push({ url, body });
    if (url.includes('action=kds-update-status')) {
      const isPass = body.status === 'passed';
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          transition: isPass ? 'passed' : 'restored',
          ticket: {
            id: body.ticketId,
            ticket_number: body.ticketNumber,
            queue_id: 'q-food-test',
            queue_prefix: 'F',
            status: isPass ? 'completed' : 'waiting',
            kds_status: isPass ? 'passed' : 'preparing',
            in_prep: !isPass,
            kds_passed_at: isPass ? new Date().toISOString() : null,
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

    // Pass orders 1, 2, 3 -> all 3 visible in gray
    await kds.passOrder('ord-1', 'F-01', '', '1');
    await kds.passOrder('ord-2', 'F-02', '', '2');
    await kds.passOrder('ord-3', 'F-03', '', '3');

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
  kds.resetState();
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

  // 2. Create 4 kitchen tickets with items, table_number, service_type, and notes
  const createdTickets = [];
  for (let i = 1; i <= 4; i++) {
    const joined = await callQueue({
      method: 'POST',
      staff: false,
      query: { tenant: tenant, action: 'join-queue' },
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

  // 5. Authenticated kds-board includes items, table_number, service_type, notes
  let board = await callQueue({
    method: 'GET',
    headers: authHeaders,
    query: { action: 'kds-board' }
  });
  assert.strictEqual(board.statusCode, 200);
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

  // 7. Pass all 4 tickets -> next poll never reverts them & KDS caps gray strip to 3 newest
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
  assert.strictEqual(board.body.passedTickets.length, 4, 'Backend tracks recently passed tickets');

  kds.resetState();
  kds.applyBoardPayload(board.body);
  const stripAfter4 = kds.getTopStripItems();
  assert.strictEqual(stripAfter4.active.length, 0);
  assert.strictEqual(stripAfter4.passed.length, 3, 'Client gray strip caps to 3 most recently passed orders');
  assert.deepStrictEqual(
    stripAfter4.passed.map((c) => c.id),
    [createdTickets[3].id, createdTickets[2].id, createdTickets[1].id],
    'Oldest passed order (ticket 1) dropped automatically after 4th pass'
  );

  // 8. Undo / restore ticket 3 back to preparing -> next poll keeps it active & in_prep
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
  assert.ok(
    !board.body.passedTickets.some((t) => t.id === createdTickets[2].id),
    'Restored ticket is removed from passedTickets'
  );
  kds.resetState();
}

async function testSequentialPollingInFlightGuard() {
  kds.resetState();
  const origFetch = global.fetch;
  let activeRequests = 0;
  let maxConcurrent = 0;
  let totalCalls = 0;

  global.fetch = function () {
    activeRequests += 1;
    totalCalls += 1;
    if (activeRequests > maxConcurrent) maxConcurrent = activeRequests;
    return new Promise((resolve) => {
      setTimeout(() => {
        activeRequests -= 1;
        resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, queues: [], passedTickets: [] })
        });
      }, 90);
    });
  };

  try {
    // 1. Concurrent direct calls coalesce to a single in-flight fetch
    const p1 = kds.fetchActiveKitchenOrders('demo', 'default');
    assert.strictEqual(kds.isPollInFlight(), true);
    const p2 = kds.fetchActiveKitchenOrders('demo', 'default');
    const p3 = kds.fetchActiveKitchenOrders('demo', 'default');
    assert.strictEqual(p1, p2, 'In-flight guard must return same promise');
    assert.strictEqual(p2, p3);
    await Promise.all([p1, p2, p3]);
    assert.strictEqual(totalCalls, 1, 'Only 1 HTTP request fired for 3 overlapping calls');
    assert.strictEqual(kds.isPollInFlight(), false);

    // 2. Sequential poller waits for slow response before scheduling next tick
    totalCalls = 0;
    maxConcurrent = 0;
    const poller = kds.startSequentialPolling({
      intervalMs: 250,
      slug: 'demo',
      branch: 'default'
    });
    await new Promise((r) => setTimeout(r, 420));
    poller.stop();
    assert.strictEqual(maxConcurrent, 1, 'Sequential poller must never overlap in-flight requests');
    assert.ok(totalCalls >= 1 && totalCalls <= 2, 'Expected 1-2 sequential cycles, got ' + totalCalls);

    // 3. TENANT_REQUIRED stops polling automatically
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
  console.log('✅ 2. Top strip color coding & checked-item persistence across polls passed');

  await testBackendQueuePayloadAndPersistenceRoundtrip();
  console.log('✅ 3. Backend KDS payload (items/table/type/notes), Zero-PII, pass & restore persistence passed');

  await testSequentialPollingInFlightGuard();
  console.log('✅ 4. In-flight guarded sequential polling & auto-stop on TENANT_REQUIRED passed');

  testApexAndMissingTenantGracefulHandling();
  console.log('✅ 5. Apex www.mken.live/kitchen-display routing & missing-tenant context handling passed');

  testHtmlRedesignAndNoFlickerGuards();
  console.log('✅ 6. Arabic RTL KDS HTML redesign & zero-flicker incremental DOM guards passed');

  console.log('\n🎉 All KDS v2 tests passed!');
}

main().catch((err) => {
  console.error('❌ KDS v2 test failed:', err);
  process.exit(1);
});
