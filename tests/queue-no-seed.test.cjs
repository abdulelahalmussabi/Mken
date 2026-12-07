'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const { tenantHeaders } = require('./queue-http.cjs');

const DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5432/queue_test';
const OPERATIONAL_KINDS = ['queue', 'counter', 'user', 'session'];
const DEFAULT_KINDS = OPERATIONAL_KINDS.concat(['settings', 'override', 'entitlement', 'idempotency']);

function mock(options) {
  const req = {
    method: options.method || 'GET',
    url: '/api/v1/queue',
    query: options.query || {},
    body: options.body || {},
    headers: tenantHeaders(options),
    on: function () {}
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; }
  };
  return { req: req, res: res };
}

async function firstVisit(slug) {
  const call = mock({
    staff: false,
    query: { tenant: slug, action: 'list-queues' }
  });
  await queueHandler(call.req, call.res);
  assert.strictEqual(call.res.statusCode, 200, slug + ' ' + JSON.stringify(call.res.body));
  return call.res.body;
}

function counts(slug) {
  const db = queueHandler._memory;
  return {
    queues: (db.queues[slug] || []).length,
    counters: (db.counters[slug] || []).length,
    users: (db.users[slug] || []).length,
    sessions: (db.counterSessions[slug] || []).length,
    setup: db.settings[slug] ? db.settings[slug].setup_completed : null
  };
}

async function memoryMode() {
  const fresh = 'noseed' + Date.now();
  const body = await firstVisit(fresh);
  assert.deepStrictEqual(body.queues, []);
  const freshCounts = counts(fresh);
  assert.deepStrictEqual(freshCounts, {
    queues: 0,
    counters: 0,
    users: 0,
    sessions: 0,
    setup: false
  });
  await firstVisit(fresh);
  assert.deepStrictEqual(counts(fresh), freshCounts);

  const demo = await firstVisit('demo');
  const demoCounts = counts('demo');
  assert.ok(demo.queues.length >= 3, 'demo board lost its queues');
  assert.ok(demoCounts.queues >= 3);
  assert.ok(demoCounts.counters >= 3);
  assert.ok(demoCounts.users >= 1);
  assert.ok(demoCounts.sessions >= 1);
  assert.strictEqual(demoCounts.setup, true);
  const codes = demo.queues.map(function (queue) { return queue.code; }).sort();
  assert.deepStrictEqual(codes, ['A', 'B', 'C']);
}

function runWorker(action, tenant, extra) {
  return new Promise(function (resolve, reject) {
    const child = spawn(process.execPath, [
      path.join(__dirname, 'queue-instance-worker.cjs'),
      action,
      tenant,
      JSON.stringify(extra || {})
    ], {
      env: Object.assign({}, process.env, { QUEUE_DATABASE_URL: DATABASE_URL }),
      cwd: path.join(__dirname, '..')
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', function (chunk) { stdout += chunk; });
    child.stderr.on('data', function (chunk) { stderr += chunk; });
    child.on('close', function (code) {
      if (code !== 0) {
        reject(new Error('worker ' + action + ' exited ' + code + '\n' + stderr + '\n' + stdout));
        return;
      }
      const line = stdout.split('\n').filter(function (item) { return item.indexOf('RESULT ') === 0; }).pop();
      if (!line) {
        reject(new Error('worker produced no result\n' + stderr + '\n' + stdout));
        return;
      }
      resolve(JSON.parse(line.slice('RESULT '.length)));
    });
  });
}

async function kindCounts(client, slug, kinds) {
  const result = await client.query(
    'SELECT kind, count(*)::int AS n FROM public.queue_runtime_records WHERE tenant_slug = $1 AND kind = ANY($2::text[]) GROUP BY kind',
    [slug, kinds]
  );
  const map = {};
  result.rows.forEach(function (row) { map[row.kind] = row.n; });
  return map;
}

async function ensureDatabase(Client) {
  const admin = new Client({ connectionString: DATABASE_URL.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  const dbName = 'queue_test';
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await admin.query('CREATE DATABASE ' + dbName);
  await admin.end();
}

async function postgresMode() {
  let Client;
  try {
    Client = require('pg').Client;
  } catch (err) {
    console.log('[SKIP] postgres no-seed check: pg module missing');
    return;
  }
  try {
    await ensureDatabase(Client);
  } catch (err) {
    if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
      console.log('[SKIP] postgres no-seed check: ' + err.message);
      return;
    }
    throw err;
  }
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    const fresh = 'noseedpg' + Date.now();
    const visited = await runWorker('list-queues', fresh, { method: 'GET', staff: false, noFixture: true });
    assert.strictEqual(visited.status, 200, JSON.stringify(visited.body));
    assert.deepStrictEqual(visited.body.queues, []);
    const stored = await kindCounts(client, fresh, DEFAULT_KINDS);
    assert.deepStrictEqual(stored, {}, 'first request stored default rows: ' + JSON.stringify(stored));

    const demoVisit = await runWorker('list-queues', 'demo', { method: 'GET', staff: false, noFixture: true });
    assert.strictEqual(demoVisit.status, 200, JSON.stringify(demoVisit.body));
    assert.ok(demoVisit.body.queues && demoVisit.body.queues.length >= 3);
    const demoStored = await kindCounts(client, 'demo', OPERATIONAL_KINDS);
    OPERATIONAL_KINDS.forEach(function (kind) {
      assert.ok(demoStored[kind] >= 1, 'demo is missing stored ' + kind);
    });
  } finally {
    await client.end();
  }
}

async function main() {
  await memoryMode();
  await postgresMode();
  console.log('new tenants stay empty; demo keeps its queues, counters, staff, and sessions');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
