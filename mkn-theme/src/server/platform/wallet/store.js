'use strict';

const crypto = require('crypto');
const queuePersist = require('../_lib/queue-persist');

const CLOSED_STATUSES = new Set(['expired', 'completed', 'cancelled']);
const ACTIVE_BOARD_STATUSES = new Set(['waiting', 'bumped', 'sync_watch', 'on_hold', 'snoozed']);

const memoryState = {
  passes: new Map(),         // key: `${tenant}:${ticketId}:${platform}` -> record
  registrations: new Map(),  // key: `${deviceLibraryId}:${passTypeId}:${passSerial}` -> record
  tagSeq: 0
};

function isWalletFlagEnabled() {
  return String(process.env.WALLET_PASSES_ENABLED || '').trim().toLowerCase() === 'true';
}

function normalizeBaseUrl(raw) {
  const val = String(raw || '').trim().replace(/\/+$/, '');
  if (!val) return '';
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/.*)?$/i.test(val)) return '';
  return val;
}

function getWalletBaseUrl(req) {
  const configured = normalizeBaseUrl(process.env.WALLET_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;
  if (req && req.headers) {
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (host) return normalizeBaseUrl((proto === 'http' ? 'http' : 'https') + '://' + host);
  }
  return '';
}

function getWalletAuthSecret() {
  const secret = String(process.env.WALLET_AUTH_SECRET || '').trim();
  if (!secret) {
    throw new Error('WALLET_AUTH_SECRET environment variable is required');
  }
  return secret;
}

function computeAuthToken(serial, tenantSlug) {
  const secret = getWalletAuthSecret();
  const payload = String(tenantSlug || '').trim().toLowerCase() + ':' + String(serial || '').trim();
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function hashAuthToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function safeEqual(a, b) {
  if (a == null || b == null) return false;
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function parseApplePassAuthHeader(headerVal) {
  const raw = String(headerVal || '').trim();
  if (!raw) return '';
  const match = raw.match(/^ApplePass\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function verifyApplePassToken(authHeader, passRecord) {
  const candidate = parseApplePassAuthHeader(authHeader);
  if (!candidate || !passRecord || !passRecord.auth_token_hash) return false;
  const candidateHash = hashAuthToken(candidate);
  return safeEqual(candidateHash, passRecord.auth_token_hash);
}

function nextUpdatedTag() {
  memoryState.tagSeq = (memoryState.tagSeq + 1) % 1000;
  // Monotonic ISO-like tag with micro-suffix encoded safely as ms bump if needed
  const nowMs = Date.now();
  const prevMs = memoryState.lastMs || 0;
  const effectiveMs = nowMs > prevMs ? nowMs : prevMs + 1;
  memoryState.lastMs = effectiveMs;
  return new Date(effectiveMs).toISOString();
}

function isClosedStatus(status) {
  return CLOSED_STATUSES.has(String(status || '').trim().toLowerCase());
}

function statusLabelAr(status) {
  switch (String(status || '').trim().toLowerCase()) {
    case 'waiting':
      return 'في الانتظار';
    case 'bumped':
      return 'دورك محفوظ';
    case 'sync_watch':
      return 'بانتظار المسار المتزامن';
    case 'on_hold':
      return 'معلقة مؤقتاً';
    case 'snoozed':
      return 'مؤجلة';
    case 'called':
      return 'تم النداء — تفضل للكاونتر';
    case 'in_service':
      return 'قيد الخدمة';
    case 'completed':
      return 'منتهية (تمت الخدمة)';
    case 'expired':
    case 'cancelled':
      return 'منتهية';
    default:
      return 'في الانتظار';
  }
}

function googlePassState(status) {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'completed') return 'COMPLETED';
  if (s === 'expired' || s === 'cancelled') return 'EXPIRED';
  return 'ACTIVE';
}

function calculateTicketMetrics(ticket, tickets, counters, queues, settings) {
  const q = (queues || []).find(function (item) { return item.id === ticket.queue_id; });
  const activeCounters = (counters || []).filter(function (c) {
    return c.status === 'active' && Array.isArray(c.assigned_queue_ids) && c.assigned_queue_ids.indexOf(ticket.queue_id) !== -1;
  });

  const status = String(ticket.status || 'waiting').toLowerCase();
  if (isClosedStatus(status)) {
    return {
      queueName: (q && q.name) || ticket.queue_name || 'الطابور',
      position: 0,
      etwMinutes: 0
    };
  }
  if (status === 'called' || status === 'in_service') {
    return {
      queueName: (q && q.name) || ticket.queue_name || 'الطابور',
      position: 0,
      etwMinutes: 0
    };
  }

  const ticketBookedAt = new Date(ticket.booked_at || ticket.first_arrived_at || 0).getTime();
  const waitingAhead = (tickets || []).filter(function (other) {
    if (!other || other.id === ticket.id || other.queue_id !== ticket.queue_id) return false;
    if (other.status !== 'waiting' && other.status !== 'bumped') return false;
    const otherTime = new Date(other.booked_at || other.first_arrived_at || 0).getTime();
    return otherTime < ticketBookedAt;
  });

  const position = Number.isFinite(Number(ticket.currentPosition))
    ? Number(ticket.currentPosition)
    : (waitingAhead.length ? waitingAhead.length + 1 : Math.max(1, Number(ticket.position) || 1));

  const targetMins = (q && q.target_service_minutes) || 10;
  let throughput = 0;
  if (activeCounters.length) {
    for (let i = 0; i < activeCounters.length; i++) {
      const ewmaMins = (activeCounters[i].ewma_service_seconds ? activeCounters[i].ewma_service_seconds / 60 : targetMins) || targetMins;
      throughput += 1 / Math.max(1, ewmaMins);
    }
  }
  if (!throughput) throughput = 1 / targetMins;
  const safety = (settings && Number(settings.safety_multiplier)) || 1.15;
  const liveEtw = position <= 0 ? 0 : Math.max(1, Math.ceil((position / throughput) * safety));

  return {
    queueName: (q && q.name) || ticket.queue_name || 'الطابور',
    position: position,
    etwMinutes: Number.isFinite(Number(ticket.liveETW)) ? Number(ticket.liveETW) : liveEtw
  };
}

/**
 * Strips all customer/staff PII so passes only contain ticket metadata.
 */
function sanitizeTicketForWallet(ticket, metrics, brandName) {
  if (!ticket) return null;
  const m = metrics || {};
  const status = String(ticket.status || 'waiting').trim().toLowerCase();
  const closed = isClosedStatus(status);
  return {
    id: String(ticket.id),
    tenant_slug: String(ticket.tenant_slug || '').trim().toLowerCase(),
    brand_name: String(brandName || ticket.tenant_slug || 'مكّن').trim(),
    ticket_number: String(ticket.ticket_number || ''),
    queue_id: String(ticket.queue_id || ''),
    queue_name: String(m.queueName || ticket.queue_name || 'الطابور'),
    status: status,
    position: closed || status === 'called' || status === 'in_service'
      ? 0
      : Math.max(1, Number(m.position != null ? m.position : ticket.position) || 1),
    etw_minutes: closed || status === 'called' || status === 'in_service'
      ? 0
      : Math.max(0, Number(m.etwMinutes != null ? m.etwMinutes : ticket.etw_minutes) || 0),
    called_counter_number: ticket.called_counter_number != null ? ticket.called_counter_number : null,
    booked_at: ticket.booked_at || ticket.first_arrived_at || new Date().toISOString(),
    called_at: ticket.called_at || null,
    service_completed_at: ticket.service_completed_at || null,
    closed_at: ticket.closed_at || ticket.service_completed_at || null,
    service_date: ticket.service_date || null,
    close_reason: ticket.close_reason || null
  };
}

function getMemoryDb() {
  try {
    const queueMod = require('../queue');
    return (queueMod && queueMod._memory) || null;
  } catch (_err) {
    return null;
  }
}

async function queryPg(sql, params) {
  const { Pool } = eval('require')('pg');
  if (!queryPg._pool) {
    queryPg._pool = new Pool({
      connectionString: process.env.QUEUE_DATABASE_URL,
      max: 10,
      allowExitOnIdle: true
    });
  }
  return queryPg._pool.query(sql, params);
}

function getSupabaseClient() {
  const sbEnv = require('../_lib/supabase-env');
  const url = sbEnv.getSupabaseUrl();
  const key = sbEnv.getSupabaseServiceKey();
  if (!url || !key) return null;
  const { createClient } = require('@supabase/supabase-js');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function isEntitlementActive(ent) {
  if (!ent || ent.wallet_passes_addon_enabled !== true) return false;
  if (ent.wallet_passes_addon_expires_at) {
    const exp = Date.parse(ent.wallet_passes_addon_expires_at);
    if (Number.isFinite(exp) && exp <= Date.now()) return false;
  }
  return true;
}

function isTenantEntitledSync(tenantSlug, memoryDb) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  if (!slug) return false;
  const db = memoryDb || getMemoryDb();
  const ent = db && db.entitlements && db.entitlements[slug];
  return isEntitlementActive(ent);
}

async function isTenantEntitled(tenantSlug, memoryDb) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  if (!slug) return false;
  if (isTenantEntitledSync(slug, memoryDb)) return true;

  const mode = queuePersist.mode();
  if (mode === 'memory') return false;

  try {
    if (mode === 'pg') {
      const runtimeRes = await queryPg(
        'SELECT payload FROM public.queue_runtime_records WHERE id = $1 AND tenant_slug = $2 AND kind = $3 LIMIT 1',
        [slug + ':entitlement:singleton', slug, 'entitlement']
      );
      if (runtimeRes.rows[0] && isEntitlementActive(runtimeRes.rows[0].payload)) return true;

      try {
        const entRes = await queryPg(
          'SELECT wallet_passes_addon_enabled, wallet_passes_addon_expires_at FROM public.tenant_entitlements WHERE tenant_slug = $1 LIMIT 1',
          [slug]
        );
        if (entRes.rows[0] && isEntitlementActive(entRes.rows[0])) return true;
      } catch (_tableMissing) {
        /* tenant_entitlements may not exist in test DB */
      }
      return false;
    }

    const sb = getSupabaseClient();
    if (!sb) return false;
    const { data: runtimeRow } = await sb
      .from('queue_runtime_records')
      .select('payload')
      .eq('id', slug + ':entitlement:singleton')
      .eq('tenant_slug', slug)
      .maybeSingle();
    if (runtimeRow && isEntitlementActive(runtimeRow.payload)) return true;

    const { data: entRow } = await sb
      .from('tenant_entitlements')
      .select('wallet_passes_addon_enabled, wallet_passes_addon_expires_at')
      .eq('tenant_slug', slug)
      .maybeSingle();
    return Boolean(entRow && isEntitlementActive(entRow));
  } catch (err) {
    console.warn('[wallet] entitlement lookup warning:', err.message);
    return false;
  }
}

async function isWalletEnabledForTenant(tenantSlug, memoryDb) {
  if (!isWalletFlagEnabled()) return false;
  return isTenantEntitled(tenantSlug, memoryDb);
}

function isWalletEnabledForTenantSync(tenantSlug, memoryDb) {
  if (!isWalletFlagEnabled()) return false;
  return isTenantEntitledSync(tenantSlug, memoryDb);
}

async function loadTenantRuntimeSlice(tenantSlug, memoryDb) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  const mode = queuePersist.mode();
  const db = memoryDb || (mode === 'memory' ? getMemoryDb() : null);

  if (mode === 'memory' || (memoryDb && Array.isArray(memoryDb.tickets && memoryDb.tickets[slug]))) {
    return {
      tickets: (db && db.tickets && db.tickets[slug]) || [],
      queues: (db && db.queues && db.queues[slug]) || [],
      counters: (db && db.counters && db.counters[slug]) || [],
      settings: (db && db.settings && db.settings[slug]) || {}
    };
  }

  let rows = [];
  if (mode === 'pg') {
    const res = await queryPg(
      'SELECT kind, payload FROM public.queue_runtime_records WHERE tenant_slug = $1',
      [slug]
    );
    rows = res.rows || [];
  } else {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('queue_runtime_records')
        .select('kind, payload')
        .eq('tenant_slug', slug);
      if (!error && Array.isArray(data)) rows = data;
    }
  }

  const tickets = [];
  const queues = [];
  const counters = [];
  let settings = {};
  rows.forEach(function (row) {
    if (!row || !row.payload) return;
    if (row.kind === 'ticket') tickets.push(row.payload);
    else if (row.kind === 'queue') queues.push(row.payload);
    else if (row.kind === 'counter') counters.push(row.payload);
    else if (row.kind === 'settings') settings = row.payload;
  });
  return { tickets, queues, counters, settings };
}

async function resolveTenantBrandName(tenantSlug, settings) {
  if (settings && settings.brand_name) return String(settings.brand_name);
  const slug = String(tenantSlug || '').trim().toLowerCase();
  if (queuePersist.mode() === 'supabase') {
    try {
      const sb = getSupabaseClient();
      if (sb) {
        const { data } = await sb
          .from('mken_saas_clients')
          .select('business_name')
          .eq('tenant_slug', slug)
          .maybeSingle();
        if (data && data.business_name) return String(data.business_name);
      }
    } catch (_err) {
      /* optional lookup */
    }
  }
  return slug ? ('مكّن — ' + slug) : 'مكّن';
}

async function findTicketForWallet(opts) {
  const tenantSlug = String((opts && opts.tenantSlug) || '').trim().toLowerCase();
  const ticketId = String((opts && opts.ticketId) || '').trim();
  const sessionToken = opts && opts.sessionToken != null ? String(opts.sessionToken).trim() : '';
  const requireSessionToken = !(opts && opts.requireSessionToken === false);

  if (!tenantSlug || !ticketId) {
    return { error: 'ticket_id is required', status: 400, code: 'BAD_REQUEST' };
  }
  if (requireSessionToken && !sessionToken) {
    return { error: 'session_token is required', status: 401, code: 'AUTH_REQUIRED' };
  }

  const slice = await loadTenantRuntimeSlice(tenantSlug, opts && opts.memoryDb);
  const ticket = (slice.tickets || []).find(function (t) {
    return t && t.id === ticketId && String(t.tenant_slug || '').toLowerCase() === tenantSlug;
  });
  if (!ticket) {
    return { error: 'التذكرة غير موجودة لهذه المنشأة.', status: 404, code: 'TICKET_NOT_FOUND' };
  }

  if (requireSessionToken) {
    if (!ticket.session_token || !safeEqual(sessionToken, ticket.session_token)) {
      return { error: 'رمز الجلسة غير صالح لهذه التذكرة.', status: 401, code: 'INVALID_SESSION_TOKEN' };
    }
  }

  const metrics = calculateTicketMetrics(ticket, slice.tickets, slice.counters, slice.queues, slice.settings);
  const brandName = await resolveTenantBrandName(tenantSlug, slice.settings);
  const snapshot = sanitizeTicketForWallet(ticket, metrics, brandName);
  return { ok: true, ticket: snapshot, rawTicket: ticket, slice: slice };
}

function passKey(tenantSlug, ticketId, platform) {
  return String(tenantSlug || '').toLowerCase() + ':' + String(ticketId || '') + ':' + String(platform || '');
}

function regKey(deviceLibraryId, passTypeId, passSerial) {
  return String(deviceLibraryId || '') + ':' + String(passTypeId || '') + ':' + String(passSerial || '');
}

async function upsertWalletPass(record) {
  const slug = String(record.tenant_slug || '').trim().toLowerCase();
  const ticketId = String(record.ticket_id || '').trim();
  const platform = String(record.platform || '').trim().toLowerCase();
  const serial = String(record.serial || ticketId).trim();
  const nowIso = new Date().toISOString();
  const lastUpdatedTag = record.last_updated_tag || nextUpdatedTag();

  const row = {
    ticket_id: ticketId,
    tenant_slug: slug,
    platform: platform,
    serial: serial,
    auth_token_hash: record.auth_token_hash || null,
    pass_type_id: record.pass_type_id || null,
    google_object_id: record.google_object_id || null,
    last_updated_tag: lastUpdatedTag,
    ticket_closed_at: record.ticket_closed_at || null,
    created_at: record.created_at || nowIso,
    updated_at: nowIso
  };

  const mode = queuePersist.mode();
  if (mode === 'memory') {
    const key = passKey(slug, ticketId, platform);
    const existing = memoryState.passes.get(key);
    const merged = Object.assign({}, existing || {}, row, {
      created_at: (existing && existing.created_at) || row.created_at
    });
    memoryState.passes.set(key, merged);
    return merged;
  }

  try {
    if (mode === 'pg') {
      const res = await queryPg(
        `INSERT INTO public.wallet_passes (
          ticket_id, tenant_slug, platform, serial, auth_token_hash, pass_type_id,
          google_object_id, last_updated_tag, ticket_closed_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
        ON CONFLICT (tenant_slug, ticket_id, platform) DO UPDATE SET
          auth_token_hash = COALESCE(EXCLUDED.auth_token_hash, public.wallet_passes.auth_token_hash),
          pass_type_id = COALESCE(EXCLUDED.pass_type_id, public.wallet_passes.pass_type_id),
          google_object_id = COALESCE(EXCLUDED.google_object_id, public.wallet_passes.google_object_id),
          last_updated_tag = EXCLUDED.last_updated_tag,
          ticket_closed_at = COALESCE(EXCLUDED.ticket_closed_at, public.wallet_passes.ticket_closed_at),
          updated_at = NOW()
        RETURNING *`,
        [
          row.ticket_id, row.tenant_slug, row.platform, row.serial, row.auth_token_hash,
          row.pass_type_id, row.google_object_id, row.last_updated_tag, row.ticket_closed_at
        ]
      );
      return res.rows[0] || row;
    }

    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('wallet_passes')
        .upsert(row, { onConflict: 'tenant_slug,ticket_id,platform' })
        .select('*')
        .maybeSingle();
      if (!error && data) return data;
    }
  } catch (err) {
    console.warn('[wallet] upsertWalletPass warning:', err.message);
  }
  return row;
}

async function getWalletPassByTicket(tenantSlug, ticketId, platform) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    return memoryState.passes.get(passKey(slug, ticketId, platform)) || null;
  }
  try {
    if (mode === 'pg') {
      const res = await queryPg(
        'SELECT * FROM public.wallet_passes WHERE tenant_slug = $1 AND ticket_id = $2 AND platform = $3 LIMIT 1',
        [slug, ticketId, platform]
      );
      return res.rows[0] || null;
    }
    const sb = getSupabaseClient();
    if (!sb) return null;
    const { data } = await sb
      .from('wallet_passes')
      .select('*')
      .eq('tenant_slug', slug)
      .eq('ticket_id', ticketId)
      .eq('platform', platform)
      .maybeSingle();
    return data || null;
  } catch (err) {
    console.warn('[wallet] getWalletPassByTicket warning:', err.message);
    return null;
  }
}

async function getWalletPassBySerial(platform, serial, passTypeId) {
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    for (const item of memoryState.passes.values()) {
      if (item.platform === platform && item.serial === serial) {
        if (passTypeId && item.pass_type_id && item.pass_type_id !== passTypeId) continue;
        return item;
      }
    }
    return null;
  }
  try {
    if (mode === 'pg') {
      const params = [platform, serial];
      let sql = 'SELECT * FROM public.wallet_passes WHERE platform = $1 AND serial = $2';
      if (passTypeId) {
        sql += ' AND (pass_type_id IS NULL OR pass_type_id = $3)';
        params.push(passTypeId);
      }
      sql += ' LIMIT 1';
      const res = await queryPg(sql, params);
      return res.rows[0] || null;
    }
    const sb = getSupabaseClient();
    if (!sb) return null;
    let query = sb
      .from('wallet_passes')
      .select('*')
      .eq('platform', platform)
      .eq('serial', serial);
    if (passTypeId) {
      query = query.or('pass_type_id.is.null,pass_type_id.eq.' + passTypeId);
    }
    const { data } = await query.maybeSingle();
    return data || null;
  } catch (err) {
    console.warn('[wallet] getWalletPassBySerial warning:', err.message);
    return null;
  }
}

async function listOpenWalletPasses(tenantSlug) {
  const mode = queuePersist.mode();
  const slug = tenantSlug ? String(tenantSlug).trim().toLowerCase() : null;
  if (mode === 'memory') {
    const out = [];
    for (const item of memoryState.passes.values()) {
      if (item.ticket_closed_at) continue;
      if (slug && item.tenant_slug !== slug) continue;
      out.push(item);
    }
    return out;
  }
  try {
    if (mode === 'pg') {
      const params = [];
      let sql = 'SELECT * FROM public.wallet_passes WHERE ticket_closed_at IS NULL';
      if (slug) {
        params.push(slug);
        sql += ' AND tenant_slug = $1';
      }
      sql += ' LIMIT 500';
      const res = await queryPg(sql, params);
      return res.rows || [];
    }
    const sb = getSupabaseClient();
    if (!sb) return [];
    let q = sb.from('wallet_passes').select('*').is('ticket_closed_at', null).limit(500);
    if (slug) q = q.eq('tenant_slug', slug);
    const { data } = await q;
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[wallet] listOpenWalletPasses warning:', err.message);
    return [];
  }
}

async function listPassesForTicket(tenantSlug, ticketId) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    const out = [];
    ['google', 'apple'].forEach(function (plat) {
      const found = memoryState.passes.get(passKey(slug, ticketId, plat));
      if (found) out.push(found);
    });
    return out;
  }
  try {
    if (mode === 'pg') {
      const res = await queryPg(
        'SELECT * FROM public.wallet_passes WHERE tenant_slug = $1 AND ticket_id = $2',
        [slug, ticketId]
      );
      return res.rows || [];
    }
    const sb = getSupabaseClient();
    if (!sb) return [];
    const { data } = await sb
      .from('wallet_passes')
      .select('*')
      .eq('tenant_slug', slug)
      .eq('ticket_id', ticketId);
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[wallet] listPassesForTicket warning:', err.message);
    return [];
  }
}

async function touchPassUpdateTag(tenantSlug, ticketId, platform, closedAt) {
  const slug = String(tenantSlug || '').trim().toLowerCase();
  const tag = nextUpdatedTag();
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    const key = passKey(slug, ticketId, platform);
    const existing = memoryState.passes.get(key);
    if (!existing) return null;
    existing.last_updated_tag = tag;
    existing.updated_at = new Date().toISOString();
    if (closedAt) existing.ticket_closed_at = closedAt;
    else if (closedAt === null) existing.ticket_closed_at = null;
    return existing;
  }
  try {
    if (mode === 'pg') {
      const res = await queryPg(
        `UPDATE public.wallet_passes
         SET last_updated_tag = $1,
             ticket_closed_at = CASE WHEN $5::boolean THEN $4::timestamptz ELSE ticket_closed_at END,
             updated_at = NOW()
         WHERE tenant_slug = $2 AND ticket_id = $3 AND platform = $6
         RETURNING *`,
        [tag, slug, ticketId, closedAt || null, closedAt !== undefined, platform]
      );
      return res.rows[0] || null;
    }
    const sb = getSupabaseClient();
    if (!sb) return null;
    const patch = { last_updated_tag: tag, updated_at: new Date().toISOString() };
    if (closedAt !== undefined) patch.ticket_closed_at = closedAt;
    const { data } = await sb
      .from('wallet_passes')
      .update(patch)
      .eq('tenant_slug', slug)
      .eq('ticket_id', ticketId)
      .eq('platform', platform)
      .select('*')
      .maybeSingle();
    return data || null;
  } catch (err) {
    console.warn('[wallet] touchPassUpdateTag warning:', err.message);
    return null;
  }
}

async function upsertRegistration(input) {
  const row = {
    tenant_slug: String(input.tenantSlug || '').trim().toLowerCase(),
    device_library_id: String(input.deviceLibraryId || '').trim(),
    push_token: String(input.pushToken || '').trim(),
    pass_serial: String(input.passSerial || '').trim(),
    pass_type_id: String(input.passTypeId || '').trim(),
    updated_at: new Date().toISOString()
  };
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    const key = regKey(row.device_library_id, row.pass_type_id, row.pass_serial);
    const existed = memoryState.registrations.has(key);
    const prev = memoryState.registrations.get(key);
    const stored = Object.assign({ created_at: new Date().toISOString() }, prev || {}, row);
    memoryState.registrations.set(key, stored);
    return { created: !existed, registration: stored };
  }
  try {
    if (mode === 'pg') {
      const existing = await queryPg(
        'SELECT id FROM public.wallet_registrations WHERE device_library_id = $1 AND pass_type_id = $2 AND pass_serial = $3 LIMIT 1',
        [row.device_library_id, row.pass_type_id, row.pass_serial]
      );
      const res = await queryPg(
        `INSERT INTO public.wallet_registrations (
          tenant_slug, device_library_id, push_token, pass_serial, pass_type_id, updated_at
        ) VALUES ($1,$2,$3,$4,$5,NOW())
        ON CONFLICT (device_library_id, pass_type_id, pass_serial) DO UPDATE SET
          push_token = EXCLUDED.push_token,
          tenant_slug = EXCLUDED.tenant_slug,
          updated_at = NOW()
        RETURNING *`,
        [row.tenant_slug, row.device_library_id, row.push_token, row.pass_serial, row.pass_type_id]
      );
      return { created: existing.rows.length === 0, registration: res.rows[0] || row };
    }
    const sb = getSupabaseClient();
    if (!sb) return { created: true, registration: row };
    const { data: existing } = await sb
      .from('wallet_registrations')
      .select('id')
      .eq('device_library_id', row.device_library_id)
      .eq('pass_type_id', row.pass_type_id)
      .eq('pass_serial', row.pass_serial)
      .maybeSingle();
    const { data } = await sb
      .from('wallet_registrations')
      .upsert(row, { onConflict: 'device_library_id,pass_type_id,pass_serial' })
      .select('*')
      .maybeSingle();
    return { created: !existing, registration: data || row };
  } catch (err) {
    console.warn('[wallet] upsertRegistration warning:', err.message);
    return { created: false, registration: row };
  }
}

async function deleteRegistration(input) {
  const deviceLibraryId = input.deviceLibraryId ? String(input.deviceLibraryId).trim() : null;
  const passTypeId = String(input.passTypeId || '').trim();
  const passSerial = String(input.passSerial || '').trim();
  const pushToken = input.pushToken ? String(input.pushToken).trim() : null;
  const mode = queuePersist.mode();

  if (mode === 'memory') {
    let deleted = 0;
    for (const [key, item] of memoryState.registrations.entries()) {
      const matchSerial = item.pass_serial === passSerial && item.pass_type_id === passTypeId;
      const matchDevice = !deviceLibraryId || item.device_library_id === deviceLibraryId;
      const matchToken = !pushToken || item.push_token === pushToken;
      if (matchSerial && matchDevice && matchToken) {
        memoryState.registrations.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  try {
    if (mode === 'pg') {
      const clauses = ['pass_type_id = $1', 'pass_serial = $2'];
      const params = [passTypeId, passSerial];
      if (deviceLibraryId) {
        params.push(deviceLibraryId);
        clauses.push('device_library_id = $' + params.length);
      }
      if (pushToken) {
        params.push(pushToken);
        clauses.push('push_token = $' + params.length);
      }
      const res = await queryPg('DELETE FROM public.wallet_registrations WHERE ' + clauses.join(' AND '), params);
      return res.rowCount || 0;
    }
    const sb = getSupabaseClient();
    if (!sb) return 0;
    let query = sb
      .from('wallet_registrations')
      .delete()
      .eq('pass_type_id', passTypeId)
      .eq('pass_serial', passSerial);
    if (deviceLibraryId) query = query.eq('device_library_id', deviceLibraryId);
    if (pushToken) query = query.eq('push_token', pushToken);
    const { data } = await query.select('id');
    return Array.isArray(data) ? data.length : 0;
  } catch (err) {
    console.warn('[wallet] deleteRegistration warning:', err.message);
    return 0;
  }
}

async function listUpdatedSerials(input) {
  const deviceLibraryId = String(input.deviceLibraryId || '').trim();
  const passTypeId = String(input.passTypeId || '').trim();
  const since = input.passesUpdatedSince ? String(input.passesUpdatedSince).trim() : '';
  const mode = queuePersist.mode();

  if (mode === 'memory') {
    const serials = [];
    let maxTag = '';
    const registered = new Set();
    for (const item of memoryState.registrations.values()) {
      if (item.device_library_id === deviceLibraryId && item.pass_type_id === passTypeId) {
        registered.add(item.pass_serial);
      }
    }
    for (const pass of memoryState.passes.values()) {
      if (pass.platform !== 'apple' || !registered.has(pass.serial)) continue;
      if (pass.pass_type_id && pass.pass_type_id !== passTypeId) continue;
      const tag = String(pass.last_updated_tag || '');
      if (!since || tag > since) {
        serials.push(pass.serial);
        if (tag > maxTag) maxTag = tag;
      }
    }
    return { serialNumbers: serials, lastUpdated: maxTag };
  }

  try {
    if (mode === 'pg') {
      const params = [deviceLibraryId, passTypeId];
      let sql = `
        SELECT wp.serial, wp.last_updated_tag
        FROM public.wallet_registrations wr
        JOIN public.wallet_passes wp
          ON wp.serial = wr.pass_serial
         AND wp.platform = 'apple'
         AND (wp.pass_type_id IS NULL OR wp.pass_type_id = wr.pass_type_id)
        WHERE wr.device_library_id = $1
          AND wr.pass_type_id = $2
      `;
      if (since) {
        params.push(since);
        sql += ' AND wp.last_updated_tag > $3';
      }
      sql += ' ORDER BY wp.last_updated_tag ASC';
      const res = await queryPg(sql, params);
      const serials = [];
      let maxTag = '';
      (res.rows || []).forEach(function (r) {
        serials.push(r.serial);
        if (String(r.last_updated_tag || '') > maxTag) maxTag = String(r.last_updated_tag);
      });
      return { serialNumbers: serials, lastUpdated: maxTag };
    }

    const sb = getSupabaseClient();
    if (!sb) return { serialNumbers: [], lastUpdated: '' };
    const { data: regs } = await sb
      .from('wallet_registrations')
      .select('pass_serial')
      .eq('device_library_id', deviceLibraryId)
      .eq('pass_type_id', passTypeId);
    const serialList = (regs || []).map(function (r) { return r.pass_serial; });
    if (!serialList.length) return { serialNumbers: [], lastUpdated: '' };

    let passQuery = sb
      .from('wallet_passes')
      .select('serial, last_updated_tag, pass_type_id')
      .eq('platform', 'apple')
      .in('serial', serialList);
    if (since) passQuery = passQuery.gt('last_updated_tag', since);
    const { data: passes } = await passQuery;
    const serials = [];
    let maxTag = '';
    (passes || []).forEach(function (p) {
      if (p.pass_type_id && p.pass_type_id !== passTypeId) return;
      serials.push(p.serial);
      if (String(p.last_updated_tag || '') > maxTag) maxTag = String(p.last_updated_tag);
    });
    return { serialNumbers: serials, lastUpdated: maxTag };
  } catch (err) {
    console.warn('[wallet] listUpdatedSerials warning:', err.message);
    return { serialNumbers: [], lastUpdated: '' };
  }
}

async function listRegistrationsForSerial(passSerial, passTypeId) {
  const mode = queuePersist.mode();
  if (mode === 'memory') {
    const out = [];
    for (const item of memoryState.registrations.values()) {
      if (item.pass_serial === passSerial && (!passTypeId || item.pass_type_id === passTypeId)) {
        out.push(item);
      }
    }
    return out;
  }
  try {
    if (mode === 'pg') {
      const params = [passSerial];
      let sql = 'SELECT * FROM public.wallet_registrations WHERE pass_serial = $1';
      if (passTypeId) {
        params.push(passTypeId);
        sql += ' AND pass_type_id = $2';
      }
      const res = await queryPg(sql, params);
      return res.rows || [];
    }
    const sb = getSupabaseClient();
    if (!sb) return [];
    let q = sb.from('wallet_registrations').select('*').eq('pass_serial', passSerial);
    if (passTypeId) q = q.eq('pass_type_id', passTypeId);
    const { data } = await q;
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[wallet] listRegistrationsForSerial warning:', err.message);
    return [];
  }
}

async function purgeExpiredRegistrations(retentionDays = 7) {
  const days = Math.max(1, parseInt(retentionDays, 10) || 7);
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const mode = queuePersist.mode();

  if (mode === 'memory') {
    let deletedRegs = 0;
    let deletedPasses = 0;
    const expiredSerials = new Set();
    for (const [k, pass] of memoryState.passes.entries()) {
      const closedMs = pass.ticket_closed_at ? Date.parse(pass.ticket_closed_at) : NaN;
      if (Number.isFinite(closedMs) && closedMs < cutoffMs) {
        expiredSerials.add(pass.serial);
        memoryState.passes.delete(k);
        deletedPasses += 1;
      }
    }
    for (const [rk, reg] of memoryState.registrations.entries()) {
      const updatedMs = reg.updated_at ? Date.parse(reg.updated_at) : 0;
      if (expiredSerials.has(reg.pass_serial) || updatedMs < cutoffMs - 23 * 24 * 60 * 60 * 1000) {
        memoryState.registrations.delete(rk);
        deletedRegs += 1;
      }
    }
    return { ok: true, retention_days: days, deleted_registrations: deletedRegs, deleted_passes: deletedPasses };
  }

  try {
    if (mode === 'pg') {
      const res = await queryPg('SELECT public.purge_expired_wallet_registrations($1) AS result', [days]);
      return (res.rows[0] && res.rows[0].result) || { ok: true, retention_days: days };
    }
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb.rpc('purge_expired_wallet_registrations', { p_retention_days: days });
      if (!error && data) return data;
    }
  } catch (err) {
    console.warn('[wallet] purgeExpiredRegistrations warning:', err.message);
  }
  return { ok: false, retention_days: days, deleted_registrations: 0, deleted_passes: 0 };
}

function _resetMemoryForTests() {
  memoryState.passes.clear();
  memoryState.registrations.clear();
  memoryState.tagSeq = 0;
  memoryState.lastMs = 0;
}

module.exports = {
  CLOSED_STATUSES: CLOSED_STATUSES,
  ACTIVE_BOARD_STATUSES: ACTIVE_BOARD_STATUSES,
  isWalletFlagEnabled: isWalletFlagEnabled,
  getWalletBaseUrl: getWalletBaseUrl,
  getWalletAuthSecret: getWalletAuthSecret,
  computeAuthToken: computeAuthToken,
  hashAuthToken: hashAuthToken,
  safeEqual: safeEqual,
  parseApplePassAuthHeader: parseApplePassAuthHeader,
  verifyApplePassToken: verifyApplePassToken,
  nextUpdatedTag: nextUpdatedTag,
  isClosedStatus: isClosedStatus,
  statusLabelAr: statusLabelAr,
  googlePassState: googlePassState,
  calculateTicketMetrics: calculateTicketMetrics,
  sanitizeTicketForWallet: sanitizeTicketForWallet,
  isTenantEntitledSync: isTenantEntitledSync,
  isTenantEntitled: isTenantEntitled,
  isWalletEnabledForTenant: isWalletEnabledForTenant,
  isWalletEnabledForTenantSync: isWalletEnabledForTenantSync,
  findTicketForWallet: findTicketForWallet,
  upsertWalletPass: upsertWalletPass,
  getWalletPassByTicket: getWalletPassByTicket,
  getWalletPassBySerial: getWalletPassBySerial,
  listOpenWalletPasses: listOpenWalletPasses,
  listPassesForTicket: listPassesForTicket,
  touchPassUpdateTag: touchPassUpdateTag,
  upsertRegistration: upsertRegistration,
  deleteRegistration: deleteRegistration,
  listUpdatedSerials: listUpdatedSerials,
  listRegistrationsForSerial: listRegistrationsForSerial,
  purgeExpiredRegistrations: purgeExpiredRegistrations,
  _memoryState: memoryState,
  _resetMemoryForTests: _resetMemoryForTests
};
