'use strict';

const fs = require('fs');
const path = require('path');
const sbEnv = require('./supabase-env');

const MAX_USER_FAILURES = 5;
const MAX_IP_ATTEMPTS = 20;
const LOCK_SECONDS = 15 * 60;
const LOCK_MS = LOCK_SECONDS * 1000;

let pgPool = null;
let pgPoolUrl = null;
let pgSchemaReady = null;
let supabaseWarnedMissing = false;

function mode() {
  if (process.env.QUEUE_DATABASE_URL) return 'pg';
  if (sbEnv.hasSupabaseServerConfig()) return 'supabase';
  return 'memory';
}

function getPgPool() {
  const url = process.env.QUEUE_DATABASE_URL;
  if (!pgPool || pgPoolUrl !== url) {
    const { Pool } = eval('require')('pg');
    pgPool = new Pool({
      connectionString: url,
      max: 12,
      allowExitOnIdle: true
    });
    pgPoolUrl = url;
    pgSchemaReady = null;
  }
  return pgPool;
}

function getSupabaseClient() {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function isMissingLimitMigration(err) {
  const msg = String((err && (err.message || err)) || '');
  const code = err && err.code;
  return code === '42883' || code === '42P01' || code === 'PGRST202' ||
    msg.indexOf('queue_login_limit') !== -1 ||
    msg.indexOf('queue_login_record_failure') !== -1 ||
    msg.indexOf('queue_login_attempts') !== -1;
}

async function ensurePgSchema() {
  if (mode() !== 'pg') return;
  if (!pgSchemaReady) {
    pgSchemaReady = (async function () {
      const client = await getPgPool().connect();
      try {
        const exists = await client.query(
          "SELECT to_regprocedure('public.queue_login_limit_check(text,text,text,timestamptz,integer,integer)') IS NOT NULL AS ok"
        );
        if (exists.rows[0] && exists.rows[0].ok) return;
        const sqlPath = path.join(__dirname, '../../../../../db/migrations/2026-12-07-queue-login-attempts.sql');
        const sql = fs.readFileSync(sqlPath, 'utf8');
        await client.query('SELECT pg_advisory_lock(8675311)');
        try {
          const again = await client.query(
            "SELECT to_regprocedure('public.queue_login_limit_check(text,text,text,timestamptz,integer,integer)') IS NOT NULL AS ok"
          );
          if (!(again.rows[0] && again.rows[0].ok)) {
            await client.query(sql);
          }
        } finally {
          await client.query('SELECT pg_advisory_unlock(8675311)');
        }
      } catch (err) {
        pgSchemaReady = null;
        throw err;
      } finally {
        client.release();
      }
    })();
  }
  return pgSchemaReady;
}

function createMemoryStore(options) {
  const userBuckets = new Map();
  const ipBuckets = new Map();
  const maxUserFailures = (options && options.maxUserFailures) || MAX_USER_FAILURES;
  const maxIpAttempts = (options && options.maxIpAttempts) || MAX_IP_ATTEMPTS;
  const lockMs = (options && options.lockMs) || LOCK_MS;

  function userKeyFor(tenantSlug, userKey) {
    return String(tenantSlug || 'default').trim().toLowerCase() + '|' + String(userKey || 'tenant_pin').trim();
  }

  return {
    check(tenantSlug, userKey, ip, nowMs) {
      const uKey = userKeyFor(tenantSlug, userKey);
      const userRow = userBuckets.get(uKey);
      if (userRow && userRow.lockedUntil && userRow.lockedUntil > nowMs) {
        return {
          allowed: false,
          reason: 'user',
          retryAfterSec: Math.max(1, Math.ceil((userRow.lockedUntil - nowMs) / 1000))
        };
      }

      const cleanIp = String(ip || '').trim();
      if (cleanIp) {
        let ipRow = ipBuckets.get(cleanIp);
        if (ipRow && ipRow.lockedUntil && ipRow.lockedUntil > nowMs) {
          return {
            allowed: false,
            reason: 'ip',
            retryAfterSec: Math.max(1, Math.ceil((ipRow.lockedUntil - nowMs) / 1000))
          };
        }
        if (!ipRow || (ipRow.lockedUntil && ipRow.lockedUntil <= nowMs) || (nowMs - ipRow.windowStart >= lockMs)) {
          ipRow = { count: 1, windowStart: nowMs, lockedUntil: 0 };
        } else {
          ipRow.count += 1;
          if (ipRow.count > maxIpAttempts) {
            ipRow.lockedUntil = nowMs + lockMs;
          }
        }
        ipBuckets.set(cleanIp, ipRow);
        if (ipRow.lockedUntil && ipRow.lockedUntil > nowMs) {
          return {
            allowed: false,
            reason: 'ip',
            retryAfterSec: Math.max(1, Math.ceil((ipRow.lockedUntil - nowMs) / 1000))
          };
        }
      }

      return { allowed: true, reason: '', retryAfterSec: 0 };
    },
    recordFailure(tenantSlug, userKey, nowMs) {
      const uKey = userKeyFor(tenantSlug, userKey);
      let row = userBuckets.get(uKey);
      if (
        !row ||
        (row.lockedUntil && row.lockedUntil <= nowMs) ||
        (!row.lockedUntil && (nowMs - row.windowStart >= lockMs))
      ) {
        row = { failures: 1, windowStart: nowMs, lockedUntil: 0 };
      } else {
        row.failures += 1;
      }
      if (row.failures >= maxUserFailures) {
        row.lockedUntil = nowMs + lockMs;
      }
      userBuckets.set(uKey, row);
      if (row.lockedUntil && row.lockedUntil > nowMs) {
        return {
          locked: true,
          failures: row.failures,
          retryAfterSec: Math.max(1, Math.ceil((row.lockedUntil - nowMs) / 1000))
        };
      }
      return { locked: false, failures: row.failures, retryAfterSec: 0 };
    },
    clear(tenantSlug, userKey) {
      userBuckets.delete(userKeyFor(tenantSlug, userKey));
    }
  };
}

function createAuthLimiter(options) {
  const maxUserFailures = (options && options.maxUserFailures) || MAX_USER_FAILURES;
  const maxIpAttempts = (options && options.maxIpAttempts) || MAX_IP_ATTEMPTS;
  const lockSeconds = (options && options.lockSeconds) || LOCK_SECONDS;
  const nowFn = (options && options.now) || function () { return Date.now(); };
  const forceMode = options && options.mode ? options.mode : null;
  const mem = createMemoryStore({
    maxUserFailures: maxUserFailures,
    maxIpAttempts: maxIpAttempts,
    lockMs: lockSeconds * 1000
  });

  function activeMode() {
    return forceMode || mode();
  }

  return {
    async checkAttempt(args) {
      const tenantSlug = String((args && args.tenantSlug) || 'default').trim().toLowerCase();
      const userKey = String((args && args.userKey) || 'tenant_pin').trim();
      const ip = String((args && args.ip) || '').trim();
      const nowMs = args && typeof args.now === 'number' ? args.now : nowFn();
      const currentMode = activeMode();

      if (currentMode === 'pg') {
        await ensurePgSchema();
        const res = await getPgPool().query(
          'SELECT allowed, reason, retry_after_sec FROM public.queue_login_limit_check($1, $2, $3, $4, $5, $6)',
          [tenantSlug, userKey, ip, new Date(nowMs).toISOString(), lockSeconds, maxIpAttempts]
        );
        const row = res.rows[0] || { allowed: true, reason: '', retry_after_sec: 0 };
        if (!row.allowed) {
          return {
            allowed: false,
            status: 429,
            reason: row.reason || 'user',
            retryAfterSec: Number(row.retry_after_sec) || lockSeconds,
            code: row.reason === 'ip' ? 'IP_RATE_LIMITED' : 'LOGIN_LOCKED'
          };
        }
        return { allowed: true };
      }

      if (currentMode === 'supabase') {
        try {
          const { data, error } = await getSupabaseClient().rpc('queue_login_limit_check', {
            p_tenant: tenantSlug,
            p_user_key: userKey,
            p_ip: ip,
            p_now: new Date(nowMs).toISOString(),
            p_window_seconds: lockSeconds,
            p_ip_max: maxIpAttempts
          });
          if (error) throw error;
          const row = Array.isArray(data) ? data[0] : data;
          if (row && row.allowed === false) {
            return {
              allowed: false,
              status: 429,
              reason: row.reason || 'user',
              retryAfterSec: Number(row.retry_after_sec) || lockSeconds,
              code: row.reason === 'ip' ? 'IP_RATE_LIMITED' : 'LOGIN_LOCKED'
            };
          }
          return { allowed: true };
        } catch (err) {
          if (!isMissingLimitMigration(err)) throw err;
          if (!supabaseWarnedMissing) {
            supabaseWarnedMissing = true;
            console.warn('[queue-auth-limit] M1 migration (queue_login_attempts) not applied yet; using in-process fallback.');
          }
        }
      }

      const memGate = mem.check(tenantSlug, userKey, ip, nowMs);
      if (!memGate.allowed) {
        return {
          allowed: false,
          status: 429,
          reason: memGate.reason,
          retryAfterSec: memGate.retryAfterSec,
          code: memGate.reason === 'ip' ? 'IP_RATE_LIMITED' : 'LOGIN_LOCKED'
        };
      }
      return { allowed: true };
    },

    async recordFailure(args) {
      const tenantSlug = String((args && args.tenantSlug) || 'default').trim().toLowerCase();
      const userKey = String((args && args.userKey) || 'tenant_pin').trim();
      const nowMs = args && typeof args.now === 'number' ? args.now : nowFn();
      const currentMode = activeMode();

      if (currentMode === 'pg') {
        await ensurePgSchema();
        const res = await getPgPool().query(
          'SELECT locked, failures, retry_after_sec FROM public.queue_login_record_failure($1, $2, $3, $4, $5)',
          [tenantSlug, userKey, new Date(nowMs).toISOString(), maxUserFailures, lockSeconds]
        );
        const row = res.rows[0] || { locked: false, failures: 1, retry_after_sec: 0 };
        return {
          locked: Boolean(row.locked),
          failures: Number(row.failures) || 1,
          retryAfterSec: Number(row.retry_after_sec) || 0
        };
      }

      if (currentMode === 'supabase') {
        try {
          const { data, error } = await getSupabaseClient().rpc('queue_login_record_failure', {
            p_tenant: tenantSlug,
            p_user_key: userKey,
            p_now: new Date(nowMs).toISOString(),
            p_user_max: maxUserFailures,
            p_lock_seconds: lockSeconds
          });
          if (error) throw error;
          const row = Array.isArray(data) ? data[0] : data;
          return {
            locked: Boolean(row && row.locked),
            failures: Number(row && row.failures) || 1,
            retryAfterSec: Number(row && row.retry_after_sec) || 0
          };
        } catch (err) {
          if (!isMissingLimitMigration(err)) throw err;
        }
      }

      return mem.recordFailure(tenantSlug, userKey, nowMs);
    },

    async clearFailures(args) {
      const tenantSlug = String((args && args.tenantSlug) || 'default').trim().toLowerCase();
      const userKey = String((args && args.userKey) || 'tenant_pin').trim();
      const currentMode = activeMode();

      if (currentMode === 'pg') {
        await ensurePgSchema();
        await getPgPool().query('SELECT public.queue_login_clear($1, $2)', [tenantSlug, userKey]);
        return;
      }

      if (currentMode === 'supabase') {
        try {
          const { error } = await getSupabaseClient().rpc('queue_login_clear', {
            p_tenant: tenantSlug,
            p_user_key: userKey
          });
          if (error) throw error;
          return;
        } catch (err) {
          if (!isMissingLimitMigration(err)) throw err;
        }
      }

      mem.clear(tenantSlug, userKey);
    }
  };
}

const defaultLimiter = createAuthLimiter();

module.exports = {
  MAX_USER_FAILURES: MAX_USER_FAILURES,
  MAX_IP_ATTEMPTS: MAX_IP_ATTEMPTS,
  LOCK_SECONDS: LOCK_SECONDS,
  createAuthLimiter: createAuthLimiter,
  defaultLimiter: defaultLimiter,
  checkAttempt: function (args) { return defaultLimiter.checkAttempt(args); },
  recordFailure: function (args) { return defaultLimiter.recordFailure(args); },
  clearFailures: function (args) { return defaultLimiter.clearFailures(args); },
  ensurePgSchema: ensurePgSchema
};
