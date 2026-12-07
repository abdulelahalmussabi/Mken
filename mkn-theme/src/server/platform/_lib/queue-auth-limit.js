'use strict';

/**
 * Login attempts for queue staff.
 * Five failures lock one (tenant, user) for 15 minutes.
 * Twenty attempts from one IP in 15 minutes return 429.
 * Attempts are stored in queue_login_attempts when that table exists so the
 * limit is shared across Vercel instances. If the migration has not been
 * applied yet, this falls back to an in-process limiter and warns once.
 */

const WINDOW_MS = 15 * 60 * 1000;
const WINDOW_SECONDS = 15 * 60;
const USER_FAILURES = 5;
const IP_ATTEMPTS = 20;
const IP_TENANT = '*';

const memory = new Map();
let nowFn = function () { return new Date(); };
let warnedMissing = false;
let memoryOnly = false;
let queryOverride = null;
let pool = null;

function setNowForTests(fn) {
  nowFn = typeof fn === 'function' ? fn : function () { return new Date(); };
}

function setQueryForTests(fn) {
  queryOverride = typeof fn === 'function' ? fn : null;
}

function useMemoryForTests(enabled) {
  memoryOnly = enabled !== false;
}

function resetForTests() {
  memory.clear();
  warnedMissing = false;
  memoryOnly = false;
  queryOverride = null;
  nowFn = function () { return new Date(); };
}

function clock(now) {
  const value = now || nowFn();
  return value instanceof Date ? value : new Date(value);
}

function warnOnce() {
  if (warnedMissing) return;
  warnedMissing = true;
  console.warn(
    '[queue-auth] queue_login_attempts is missing; using the in-memory login limiter until migration M1 is applied.'
  );
}

function isMissingRelation(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || err.details || err.hint || err);
  if (code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205') {
    return /queue_login_attempt/i.test(msg) || code === '42P01' || code === '42883';
  }
  return /queue_login_attempt/i.test(msg) && /does not exist|schema cache|Could not find/i.test(msg);
}

function hasPg() {
  return Boolean(String(process.env.QUEUE_DATABASE_URL || '').trim());
}

function hasSupabase() {
  try {
    return require('./supabase-env').hasSupabaseServerConfig();
  } catch (err) {
    return false;
  }
}

function getPool() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.QUEUE_DATABASE_URL,
      max: 8,
      allowExitOnIdle: true
    });
  }
  return pool;
}

function asTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRow(row, now) {
  const source = row || {};
  const lockedUntil = asTime(source.locked_until);
  const blocked = source.blocked === true || source.blocked === 't' || source.blocked === 'true';
  return {
    failure_count: Number(source.failure_count || 0),
    attempt_count: Number(source.attempt_count || 0),
    locked_until: lockedUntil,
    blocked: blocked || (lockedUntil != null && lockedUntil > now.getTime())
  };
}

function retrySeconds(row, now) {
  if (row.locked_until && row.locked_until > now.getTime()) {
    return Math.max(1, Math.ceil((row.locked_until - now.getTime()) / 1000));
  }
  return WINDOW_SECONDS;
}

function lockedBody(row, now) {
  const retryAfterSeconds = retrySeconds(row, now);
  return {
    ok: false,
    error: 'تم إيقاف محاولات الدخول مؤقتاً لمدة 15 دقيقة.',
    code: 'LOGIN_LOCKED',
    retry_after_seconds: retryAfterSeconds
  };
}

function memoryBump(args) {
  const now = args.now;
  const id = args.kind + '\0' + args.tenant + '\0' + args.key;
  let row = memory.get(id);
  if (!row) {
    row = {
      failure_count: 0,
      attempt_count: 0,
      window_started_at: now.getTime(),
      locked_until: null
    };
    memory.set(id, row);
  }
  if (row.window_started_at == null || row.window_started_at <= now.getTime() - WINDOW_MS) {
    if (row.locked_until == null || row.locked_until <= now.getTime()) {
      row.failure_count = 0;
      row.attempt_count = 0;
      row.locked_until = null;
      row.window_started_at = now.getTime();
    }
  }
  let blocked = false;
  if (args.op === 'read') {
    blocked = row.locked_until != null && row.locked_until > now.getTime();
  } else if (args.op === 'success') {
    row.failure_count = 0;
    row.locked_until = null;
  } else if (args.op === 'failure') {
    if (row.locked_until != null && row.locked_until > now.getTime()) {
      blocked = true;
    } else {
      row.failure_count += 1;
      if (row.failure_count >= args.threshold) {
        row.locked_until = now.getTime() + WINDOW_MS;
        blocked = true;
      }
    }
  } else if (args.op === 'attempt') {
    if ((row.locked_until != null && row.locked_until > now.getTime()) || row.attempt_count >= args.threshold) {
      blocked = true;
    } else {
      row.attempt_count += 1;
    }
  }
  return {
    failure_count: row.failure_count,
    attempt_count: row.attempt_count,
    locked_until: row.locked_until,
    blocked: blocked
  };
}

async function pgBump(args) {
  const result = await getPool().query(
    'SELECT failure_count, attempt_count, locked_until, blocked FROM public.queue_login_attempt_bump($1, $2, $3, $4, $5, $6, $7)',
    [args.tenant, args.kind, args.key, args.now.toISOString(), args.op, args.threshold, WINDOW_SECONDS]
  );
  return result.rows[0] || {};
}

async function supabaseBump(args) {
  const sbEnv = require('./supabase-env');
  const { createClient } = require('@supabase/supabase-js');
  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await supabase.rpc('queue_login_attempt_bump', {
    p_tenant: args.tenant,
    p_kind: args.kind,
    p_key: args.key,
    p_now: args.now.toISOString(),
    p_op: args.op,
    p_threshold: args.threshold,
    p_window_seconds: WINDOW_SECONDS
  });
  if (error) throw error;
  if (Array.isArray(data)) return data[0] || {};
  return data || {};
}

async function bump(args) {
  const now = clock(args.now);
  const call = {
    tenant: String(args.tenant || ''),
    kind: args.kind,
    key: String(args.key || ''),
    op: args.op,
    threshold: args.threshold,
    now: now
  };
  if (!memoryOnly) {
    try {
      if (queryOverride) return normalizeRow(await queryOverride(call), now);
      if (hasPg()) return normalizeRow(await pgBump(call), now);
      if (hasSupabase()) return normalizeRow(await supabaseBump(call), now);
    } catch (err) {
      if (isMissingRelation(err)) {
        warnOnce();
      } else if (queryOverride || hasPg() || hasSupabase()) {
        throw err;
      }
    }
  }
  return memoryBump(call);
}

async function beginAttempt(input) {
  const now = clock(input && input.now);
  const tenant = input && input.tenant;
  const ip = (input && input.ip) || 'unknown';
  const ipRow = await bump({
    tenant: IP_TENANT,
    kind: 'ip',
    key: ip,
    op: 'attempt',
    threshold: IP_ATTEMPTS,
    now: now
  });
  if (ipRow.blocked) {
    return { ok: false, status: 429, retryAfterSeconds: retrySeconds(ipRow, now), body: lockedBody(ipRow, now) };
  }
  if (input && input.userId) {
    const userRow = await bump({
      tenant: tenant,
      kind: 'user',
      key: input.userId,
      op: 'read',
      threshold: USER_FAILURES,
      now: now
    });
    if (userRow.blocked) {
      return { ok: false, status: 429, retryAfterSeconds: retrySeconds(userRow, now), body: lockedBody(userRow, now) };
    }
  }
  return { ok: true };
}

async function recordFailure(input) {
  const now = clock(input && input.now);
  if (!input || !input.userId) return { locked: false, body: null };
  const row = await bump({
    tenant: input.tenant,
    kind: 'user',
    key: input.userId,
    op: 'failure',
    threshold: USER_FAILURES,
    now: now
  });
  if (!row.blocked) return { locked: false, body: null, failure_count: row.failure_count };
  return {
    locked: true,
    failure_count: row.failure_count,
    locked_until: row.locked_until,
    retryAfterSeconds: retrySeconds(row, now),
    body: lockedBody(row, now)
  };
}

async function recordSuccess(input) {
  if (!input || !input.userId) return { ok: true };
  await bump({
    tenant: input.tenant,
    kind: 'user',
    key: input.userId,
    op: 'success',
    threshold: USER_FAILURES,
    now: clock(input.now)
  });
  return { ok: true };
}

module.exports = {
  WINDOW_MS: WINDOW_MS,
  USER_FAILURES: USER_FAILURES,
  IP_ATTEMPTS: IP_ATTEMPTS,
  beginAttempt: beginAttempt,
  recordFailure: recordFailure,
  recordSuccess: recordSuccess,
  setNowForTests: setNowForTests,
  setQueryForTests: setQueryForTests,
  useMemoryForTests: useMemoryForTests,
  resetForTests: resetForTests
};
