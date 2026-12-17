'use strict';

const crypto = require('crypto');

/**
 * Queue access guard.
 * Tenant comes from the request host or a verified staff session.
 * The `tenant` query/body field is ignored on purpose.
 */

const SKIP_SUBDOMAINS = new Set(['www', 'admin', 'mken', 'license', 'licenses', 'api']);
const PLATFORM_HOSTS = new Set(['mken.live', 'www.mken.live', 'localhost', '127.0.0.1', '']);
const IDENTITY_KEYS = new Set([
  'customer_name',
  'customer_phone',
  'phone_number',
  'pin',
  'pin_code',
  'pin_hash',
  'incomingPin',
  'incoming_pin',
  'push_subscription',
  'session_token',
  'national_id',
  'national_id_hash',
  'device_id',
  'token_hash',
  'kiosk_token'
]);
const SECRET_KEYS = new Set([
  'pin',
  'pin_code',
  'pin_hash',
  'incomingPin',
  'incoming_pin',
  'push_subscription',
  'session_token',
  'token_hash',
  'national_id_hash',
  'device_id',
  'kiosk_token',
  'hardware_fingerprint'
]);
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

function sessionSecret() {
  const secret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  return secret.length >= 16 ? secret : null;
}

function b64url(value) {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function signStaffSession(session) {
  const secret = sessionSecret();
  if (!secret) {
    throw new Error('ADMIN_SESSION_SECRET environment variable must be at least 16 characters.');
  }
  const payload = {
    email: session.email,
    role: session.role,
    clientSlug: session.clientSlug,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 8
  };
  if (session.access === 'sales') {
    payload.access = 'sales';
  }
  if (session.queueRole === 'admin' || session.queueRole === 'receptionist' || session.queueRole === 'counter_agent') {
    payload.queueRole = session.queueRole;
  }
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64url(crypto.createHmac('sha256', secret).update(body).digest());
  return body + '.' + sig;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function verifyStaffSession(token) {
  const secret = sessionSecret();
  if (!secret) return null;
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const body = parts[0];
  const signature = parts[1];
  const expected = b64url(crypto.createHmac('sha256', secret).update(body).digest());
  if (!safeEqual(signature, expected)) return null;
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!payload || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.role !== 'super' && payload.role !== 'client') return null;
    if (!payload.email) return null;
    const queueRoles = { admin: 1, receptionist: 1, counter_agent: 1 };
    return {
      email: payload.email,
      role: payload.role,
      clientSlug: payload.clientSlug ? String(payload.clientSlug).toLowerCase() : null,
      access: payload.access === 'sales' ? 'sales' : null,
      queueRole: queueRoles[payload.queueRole] ? payload.queueRole : null
    };
  } catch (err) {
    return null;
  }
}

function headerValue(req, name) {
  const headers = (req && req.headers) || {};
  const direct = headers[name] || headers[name.toLowerCase()] || '';
  return Array.isArray(direct) ? direct[0] : String(direct || '');
}

function readCookie(req, name) {
  const raw = headerValue(req, 'cookie');
  const bits = raw.split(';');
  for (let i = 0; i < bits.length; i++) {
    const piece = bits[i].trim();
    const eq = piece.indexOf('=');
    if (eq === -1) continue;
    if (piece.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(piece.slice(eq + 1).trim());
      } catch (err) {
        return piece.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

function readStaffSession(req) {
  const cookie = readCookie(req, 'mkn_admin_session');
  if (cookie) {
    const fromCookie = verifyStaffSession(cookie);
    if (fromCookie) return fromCookie;
  }
  const auth = headerValue(req, 'authorization');
  if (auth.toLowerCase().indexOf('bearer ') === 0) {
    return verifyStaffSession(auth.slice(7).trim());
  }
  return null;
}

function hostnameOf(req) {
  const forwarded = headerValue(req, 'x-forwarded-host') || headerValue(req, 'host');
  return forwarded.split(',')[0].trim().split(':')[0].toLowerCase();
}

function validSlug(value) {
  const slug = String(value || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return null;
  if (SKIP_SUBDOMAINS.has(slug)) return null;
  return slug;
}

function tenantSlugFromHost(hostname) {
  const host = String(hostname || '').split(',')[0].trim().split(':')[0].toLowerCase();
  if (!host || PLATFORM_HOSTS.has(host) || host.endsWith('.vercel.app')) return null;
  if (host === 'rewa.care' || host === 'www.rewa.care') return 'rewa';
  if (host.endsWith('.localhost')) {
    const head = host.slice(0, -'.localhost'.length).split('.').filter(Boolean).pop();
    return validSlug(head);
  }
  if (host.endsWith('.mken.live')) {
    const parts = host.slice(0, -'.mken.live'.length).split('.').filter(Boolean);
    let head = parts[0] || '';
    if (head === 'www' && parts.length > 1) head = parts[1];
    return validSlug(head);
  }
  return null;
}

function queueRoleFromSession(session) {
  if (!session) return null;
  if (session.access === 'sales') return null;
  // A counter-scoped hint on the owner cookie stays counter. Every other
  // mkn_admin_session for this tenant is the owner and counts as manager.
  if (session.queueRole === 'counter_agent') return 'counter_agent';
  if (session.role === 'super' || session.role === 'client') return 'admin';
  if (session.queueRole === 'admin') return 'admin';
  if (session.queueRole === 'receptionist') return 'receptionist';
  return null;
}

function isStaffForTenant(session, slug) {
  if (!session || !slug) return false;
  if (session.role === 'super') return true;
  return session.role === 'client' && session.clientSlug === slug;
}

function resolveQueueTenant(req) {
  const session = readStaffSession(req);
  const hostSlug = tenantSlugFromHost(hostnameOf(req));

  if (hostSlug) {
    const sessionMatches = !session || session.role === 'super' || session.clientSlug === hostSlug;
    const boundSession = sessionMatches ? session : null;
    return {
      slug: hostSlug,
      session: boundSession,
      staff: isStaffForTenant(boundSession, hostSlug)
    };
  }

  if (session && session.role === 'client' && session.clientSlug) {
    return {
      slug: session.clientSlug,
      session: session,
      staff: true
    };
  }

  return {
    error: 'تعذر تحديد المنشأة من نطاق الطلب. افتح شاشة الطابور من النطاق الفرعي للمنشأة.',
    status: 400,
    code: 'TENANT_REQUIRED'
  };
}

function clientIp(req) {
  const forwarded = headerValue(req, 'x-forwarded-for') || headerValue(req, 'x-real-ip');
  const ip = forwarded.split(',')[0].trim();
  return ip || '';
}

function redact(value, keys, keepSessionToken) {
  if (Array.isArray(value)) {
    return value.map(function (item) {
      return redact(item, keys, false);
    });
  }
  if (!value || typeof value !== 'object') return value;
  const out = {};
  const names = Object.keys(value);
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    if (keepSessionToken && key === 'sessionToken') {
      out[key] = value[key];
      continue;
    }
    if (key === '_bootstrap' || keys.has(key)) continue;
    out[key] = redact(value[key], keys, false);
  }
  return out;
}

function redactIdentity(value) {
  return redact(value, IDENTITY_KEYS, true);
}

function redactSecrets(value) {
  return redact(value, SECRET_KEYS, true);
}

function publicCounter(counter) {
  return {
    id: counter.id,
    tenant_slug: counter.tenant_slug,
    counter_number: counter.counter_number,
    name: counter.name,
    status: counter.status,
    zone_id: counter.zone_id || null,
    assigned_queue_ids: counter.assigned_queue_ids,
    current_ticket_id: counter.current_ticket_id,
    current_ticket_number: counter.current_ticket_number || null,
    ewma_service_seconds: counter.ewma_service_seconds,
    completed_today_count: counter.completed_today_count
  };
}

function publicSession(session) {
  return {
    id: session.id,
    counter_id: session.counter_id,
    session_status: session.session_status,
    started_at: session.started_at,
    ended_at: session.ended_at,
    total_served_tickets: session.total_served_tickets
  };
}

function publicSettings(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const copy = Object.assign({}, settings);
  delete copy._bootstrap;
  return copy;
}

function shapeConfig(data, staff) {
  if (!data || data.ok !== true) return redactSecrets(data);
  const counters = Array.isArray(data.counters) ? data.counters : [];
  const sessions = Array.isArray(data.counterSessions) ? data.counterSessions : [];
  const body = {
    ok: true,
    settings: publicSettings(data.settings),
    queues: data.queues,
    counters: staff ? counters.map(function (counter) {
      const copy = Object.assign({}, counter);
      return copy;
    }) : counters.map(publicCounter),
    counterSessions: staff ? sessions.map(function (session) {
      return Object.assign({}, session);
    }) : sessions.map(publicSession)
  };
  if (data.hallPolicy) body.hallPolicy = data.hallPolicy;
  if (data.zone) body.zone = data.zone;
  if (data.zones) body.zones = data.zones;
  if (staff) {
    body.users = (data.users || []).map(function (user) {
      const copy = Object.assign({}, user);
      delete copy.pin;
      delete copy.pin_code;
      delete copy.pin_hash;
      delete copy.incomingPin;
      delete copy.email;
      delete copy.phone;
      return copy;
    });
    body.agentBreaks = data.agentBreaks || [];
    body.receptionHandovers = data.receptionHandovers || [];
  }
  return body;
}

const PUBLIC_EVENT_KEYS = new Set([
  'customer_name',
  'customer_phone',
  'phone_number',
  'pin',
  'pin_code',
  'pin_hash',
  'incomingPin',
  'push_subscription',
  'session_token',
  'operator_name',
  'incomingOperatorName',
  'outgoingOperatorName',
  'performed_by',
  'performed_by_name',
  'full_name',
  'incoming_name',
  'email',
  'transfer_notes',
  'adminName',
  'handoverNotes',
  'handover_notes',
  'national_id',
  'national_id_hash',
  'device_id',
  'token_hash',
  'kiosk_token',
  'notes',
  'items',
  'order_summary',
  'table_number',
  'kds_updated_by',
  'kds_restored_by'
]);

function redactPublicEvent(value) {
  return redact(value, PUBLIC_EVENT_KEYS, false);
}

function publicQueueBoard(data) {
  if (!data || data.ok !== true) return redactPublicEvent(data);
  const override = data.override;
  return {
    ok: true,
    queues: (data.queues || []).map(function (queue) {
      return {
        id: queue.id,
        tenant_slug: queue.tenant_slug,
        name: queue.name,
        code: queue.code,
        prefix: queue.prefix,
        target_service_minutes: queue.target_service_minutes,
        zone_id: queue.zone_id || null,
        is_active: queue.is_active,
        activeCountersCount: queue.activeCountersCount,
        waitingCount: queue.waitingCount,
        estimatedWaitMinutes: queue.estimatedWaitMinutes,
        waitingTickets: (queue.waitingTickets || []).map(function (ticket) {
          return {
            ticket_number: ticket.ticket_number,
            status: ticket.status,
            counter: ticket.counter || ticket.called_counter_number || null
          };
        })
      };
    }),
    settings: publicSettings(data.settings),
    override: override ? {
      state_revision: override.state_revision,
      capacity_override_delta: override.capacity_override_delta,
      extended_closing_minutes: override.extended_closing_minutes,
      paused_until: override.paused_until,
      is_force_locked_today: override.is_force_locked_today,
      lock_reason: override.lock_reason,
      pause_reason: override.pause_reason,
      updated_at: override.updated_at
    } : override,
    state_revision: data.state_revision,
    zone: data.zone || null,
    zones: data.zones || []
  };
}

function present(data, ctx) {
  const action = ctx && ctx.action;
  const staff = Boolean(ctx && ctx.staff);
  if (!data || typeof data !== 'object') return data;
  if (action === 'intake-status') return data;
  if (action === 'list-queues' || action === 'get-config') {
    if (action === 'get-config') return shapeConfig(data, false);
    return publicQueueBoard(data);
  }
  if (action === 'staff-config') return shapeConfig(data, staff);
  if (action === 'staff-board' || action === 'kds-board') return staff ? redactSecrets(data) : publicQueueBoard(data);
  const customerStatus = action === 'get-ticket-status' && !(ctx.byTicketId && staff && !ctx.byToken);
  if (staff && !customerStatus) return redactSecrets(data);
  return redactIdentity(data);
}

function minimalTicket(ticket) {
  return {
    ticket_number: ticket.ticket_number,
    status: ticket.status,
    counter: ticket.called_counter_number || null
  };
}

function staffSecret() {
  const secret = String(process.env.QUEUE_STAFF_SECRET || '').trim();
  return secret || null;
}

const QUEUE_STAFF_TTL_MS = 12 * 60 * 60 * 1000;
const QUEUE_STAFF_TTL_SECONDS = 12 * 60 * 60;

function queueSigningSecrets() {
  const secrets = [];
  const admin = sessionSecret();
  if (admin) secrets.push(admin);
  const legacy = staffSecret();
  if (legacy && secrets.indexOf(legacy) === -1) secrets.push(legacy);
  return secrets;
}

function signStaffToken(payload) {
  const secret = sessionSecret();
  if (!secret) {
    throw new Error('ADMIN_SESSION_SECRET environment variable must be at least 16 characters.');
  }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + sig;
}

function verifyQueueToken(raw) {
  const secrets = queueSigningSecrets();
  if (!secrets.length || !raw || String(raw).indexOf('.') === -1) return null;
  const parts = String(raw).split('.');
  if (parts.length !== 2) return null;
  for (let i = 0; i < secrets.length; i++) {
    const expect = crypto.createHmac('sha256', secrets[i]).update(parts[0]).digest('base64url');
    if (!safeEqual(parts[1], expect)) continue;
    try {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      if (payload.exp && Date.now() > payload.exp) return null;
      if (payload.aud && payload.aud !== 'queue') return null;
      return payload;
    } catch (err) {
      return null;
    }
  }
  return null;
}

function readStaffToken(req) {
  const cookie = readCookie(req, 'mkn_queue_staff');
  const headers = (req && req.headers) || {};
  const bearer = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
  const headerToken = String(headers['x-queue-staff-token'] || bearer || '').trim();
  const raw = cookie || headerToken;
  const payload = verifyQueueToken(raw);
  if (!payload || !normalizeRole(payload.role)) return null;
  return payload;
}

function queueStaffSetCookie(token) {
  return 'mkn_queue_staff=' + token
    + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + QUEUE_STAFF_TTL_SECONDS;
}

function queueStaffClearCookie() {
  return 'mkn_queue_staff=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}

/**
 * Staff gate for queue/POS actions.
 * Tenant comes from the host or the signed staff session, never from body or query.
 * A client session or staff token for a different tenant is rejected.
 */
function staffTenantDecision(req) {
  const resolved = resolveQueueTenant(req);
  if (resolved.error) {
    return {
      ok: false,
      status: resolved.status || 400,
      body: {
        ok: false,
        error: resolved.error,
        code: resolved.code || 'TENANT_REQUIRED'
      }
    };
  }

  const rawSession = readStaffSession(req);
  if (rawSession && rawSession.role === 'client' && rawSession.clientSlug && rawSession.clientSlug !== resolved.slug) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'جلسة الموظف لا تطابق منشأة هذا الطلب.',
        code: 'TENANT_MISMATCH'
      }
    };
  }

  const token = readStaffToken(req);
  const tokenOk = Boolean(token && (!token.tenant_slug || token.tenant_slug === resolved.slug));
  if (!resolved.staff && token && token.tenant_slug && token.tenant_slug !== resolved.slug) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'رمز الموظف لا يطابق منشأة هذا الطلب.',
        code: 'TENANT_MISMATCH'
      }
    };
  }

  if (!resolved.staff && !tokenOk) {
    return {
      ok: false,
      status: 401,
      body: {
        ok: false,
        error: 'يلزم تسجيل دخول موظف هذه المنشأة.',
        code: 'AUTH_REQUIRED'
      }
    };
  }

  return {
    ok: true,
    slug: resolved.slug,
    session: resolved.session || null
  };
}

const ROLE_RANK = {
  counter_agent: 1,
  receptionist: 2,
  admin: 3
};

/**
 * Minimum role for each queue action. Anything absent is denied.
 * public: no staff session. counter_agent < receptionist < admin (manager).
 */
const ACTION_ROLES = {
  events: 'public',
  'list-zones': 'public',
  'appointment-checkin': 'public',
  'his-appointment-sync': 'public',
  'get-config': 'public',
  'staff-login': 'public',
  'staff-pin-reset-channels': 'public',
  'staff-pin-reset-request': 'public',
  'staff-pin-reset-confirm': 'public',
  'public-gate': 'public',
  'join-queue': 'public',
  'intake-status': 'public',
  'get-ticket-status': 'public',
  'get-prayer-status': 'public',
  'list-queues': 'public',

  'staff-config': 'counter_agent',
  'staff-logout': 'counter_agent',
  'staff-board': 'counter_agent',
  'kds-board': 'counter_agent',
  'kds-update-status': 'counter_agent',
  'call-next': 'counter_agent',
  'dispatch-call': 'counter_agent',
  'hold-ticket': 'counter_agent',
  'recall-ticket': 'counter_agent',
  'start-service': 'counter_agent',
  'complete-service': 'counter_agent',
  'snooze-no-show': 'counter_agent',
  'counter-status': 'counter_agent',
  'start-break': 'counter_agent',
  'end-break': 'counter_agent',
  'hot-swap-authenticate': 'counter_agent',
  'get-override-state': 'counter_agent',
  'get-pos-ticket-details': 'counter_agent',
  'pos-ticket-details': 'counter_agent',
  'create-order-with-ticket': 'counter_agent',
  'pos-ticket': 'counter_agent',
  'create-pos-order': 'counter_agent',
  'pos-complete-service': 'counter_agent',
  'complete-pos-order': 'counter_agent',
  'finalize-pos-invoice': 'counter_agent',
  loyalty: 'counter_agent',
  'loyalty-balance': 'counter_agent',
  'loyalty-redeem': 'counter_agent',
  'loyalty-earn': 'counter_agent',

  'manual-ticket': 'receptionist',
  'search-tickets': 'receptionist',
  'list-tickets': 'receptionist',
  'transfer-ticket': 'receptionist',
  'notify-whatsapp': 'receptionist',
  'broadcast-notice': 'receptionist',
  'reception-shift-summary': 'receptionist',
  'reception-handover': 'receptionist',
  'check-long-transactions': 'receptionist',
  'check-labor-compliance': 'receptionist',

  'save-config': 'admin',
  'queue-staff-directory': 'admin',
  'update-queue-staff': 'admin',
  'staff-pin-reset-owner': 'admin',
  'list-queue-users': 'admin',
  'upsert-queue-user': 'admin',
  'set-queue-user-pin': 'admin',
  'disable-queue-user': 'admin',
  'add-counter': 'admin',
  'update-counter': 'admin',
  'delete-counter': 'admin',
  'create-queue': 'admin',
  'update-queue': 'admin',
  'delete-queue': 'admin',
  'delete-zone': 'admin',
  'upsert-zone': 'admin',
  'billing-summary': 'admin',
  'purchase-extra-zones': 'admin',
  'enable-on-premise-addon': 'admin',
  'list-kiosks': 'admin',
  'upsert-kiosk': 'admin',
  'rotate-kiosk-token': 'admin',
  'save-onboarding-compliance': 'admin',
  'save-hall-policy': 'admin',
  'preview-display': 'admin',
  'bind-place': 'admin',
  'get-hall-policy': 'admin',
  'manual-override': 'admin',
  'restore-ticket': 'admin',
  'supervisor-force-signout': 'admin',
  'supervisor-reassign-counter': 'admin',
  'cleanup-ghost-counters': 'admin',
  'pdpl-anonymize': 'admin',
  'pdpl-audit': 'admin'
};

function normalizeRole(role) {
  if (role === 'manager' || role === 'admin' || role === 'owner') return 'admin';
  if (role === 'receptionist' || role === 'reception') return 'receptionist';
  if (role === 'counter_agent' || role === 'counter') return 'counter_agent';
  return null;
}

function roleForAction(action) {
  const name = String(action || '');
  if (Object.prototype.hasOwnProperty.call(ACTION_ROLES, name)) return ACTION_ROLES[name];
  if (name.indexOf('loyalty-') === 0) return 'counter_agent';
  return null;
}

function requestedCounterId(req) {
  const body = (req && req.body) || {};
  const query = (req && req.query) || {};
  const value = body.counterId || body.counter_id || query.counterId || query.counter_id || '';
  const id = String(value || '').trim();
  return id || null;
}

function blankToNull(value) {
  if (value == null || value === '') return null;
  return String(value);
}

function staffDirectory(slug) {
  const queue = require('../queue');
  const users = queue && queue._memory && queue._memory.users;
  if (!users || !slug) return [];
  return users[slug] || [];
}

/**
 * Stored staff row is the source of truth. A token is stale when that row
 * is missing, inactive, or its epoch, role, or counter no longer matches.
 */
function assessQueueStaff(users, token) {
  const claims = token || {};
  const userId = claims.id || claims.sub || null;
  const user = (users || []).find(function (item) { return item && item.id === userId; });
  if (!user || user.is_active === false) return { stale: true };
  const storedRole = normalizeRole(user.role);
  const tokenRole = normalizeRole(claims.role);
  const storedCounter = blankToNull(user.counter_id != null && user.counter_id !== '' ? user.counter_id : user.counter);
  const tokenCounter = blankToNull(claims.counter != null && claims.counter !== '' ? claims.counter : claims.counter_id);
  const epoch = Number(user.session_epoch) || 0;
  const tokenEpoch = claims.sv == null || claims.sv === '' ? 0 : (Number(claims.sv) || 0);
  if (!storedRole || storedRole !== tokenRole || storedCounter !== tokenCounter || epoch !== tokenEpoch) {
    return { stale: true };
  }
  return {
    stale: false,
    actor: {
      role: storedRole,
      userId: user.id,
      counterId: storedCounter,
      name: user.full_name || claims.name || null,
      sessionEpoch: epoch,
      source: 'queue'
    }
  };
}

function resolveQueueActor(req, resolved) {
  const scope = resolved && !resolved.error ? resolved : resolveQueueTenant(req);
  if (!scope || scope.error) return null;
  const slug = scope.slug;
  const token = readStaffToken(req);
  if (token && (!token.tenant_slug || token.tenant_slug === slug)) {
    const assessed = assessQueueStaff(staffDirectory(slug), token);
    if (assessed.stale) {
      return { stale: true, source: 'queue', userId: token.id || token.sub || null };
    }
    return assessed.actor;
  }
  const session = scope.session;
  if (!session) return null;
  if (session.access === 'sales') return null;
  const owner = session.role === 'super' || (session.role === 'client' && session.clientSlug === slug);
  if (!owner) return null;
  if (session.queueRole === 'counter_agent') {
    return {
      role: 'counter_agent',
      userId: session.email || null,
      counterId: null,
      name: session.email || null,
      source: 'owner'
    };
  }
  return {
    role: 'admin',
    userId: session.email || null,
    counterId: null,
    name: session.email || null,
    source: 'owner'
  };
}

function applyStaffDenial(res, access) {
  if (!res || !access || typeof res.setHeader !== 'function') return;
  if (access.clearStaffCookie || (access.body && access.body.code === 'SESSION_STALE')) {
    res.setHeader('Set-Cookie', queueStaffClearCookie());
  }
}

function denyAction(status, code, error) {
  return {
    ok: false,
    status: status,
    body: { ok: false, error: error, code: code }
  };
}

function authorizeAction(req, action) {
  const rule = roleForAction(action);
  if (!rule) {
    return denyAction(403, 'ACTION_DENIED', 'هذا الإجراء غير مسموح.');
  }
  if (rule === 'public') return { ok: true };
  const gate = staffTenantDecision(req);
  if (!gate.ok) return { ok: false, status: gate.status, body: gate.body };
  const actor = resolveQueueActor(req);
  if (actor && actor.stale) {
    return {
      ok: false,
      status: 401,
      clearStaffCookie: true,
      body: {
        ok: false,
        error: 'انتهت جلسة الموظف. سجّل الدخول من جديد.',
        code: 'SESSION_STALE'
      }
    };
  }
  if (!actor) {
    if (gate.session && gate.session.access === 'sales') {
      return denyAction(403, 'FORBIDDEN', 'لا تملك صلاحية هذا الإجراء.');
    }
    return denyAction(401, 'AUTH_REQUIRED', 'يلزم تسجيل دخول موظف هذه المنشأة.');
  }
  if (ROLE_RANK[actor.role] < ROLE_RANK[rule]) {
    return denyAction(403, 'FORBIDDEN', 'لا تملك صلاحية هذا الإجراء.');
  }
  if (actor.role === 'counter_agent' && actor.counterId) {
    const requested = requestedCounterId(req);
    if (requested && requested !== actor.counterId) {
      return denyAction(403, 'COUNTER_SCOPE', 'موظف الكاونتر يعمل على كاونتره فقط.');
    }
  }
  return { ok: true, actor: actor };
}

module.exports = {
  signStaffSession: signStaffSession,
  verifyStaffSession: verifyStaffSession,
  readStaffSession: readStaffSession,
  queueRoleFromSession: queueRoleFromSession,
  resolveQueueTenant: resolveQueueTenant,
  resolveQueueActor: resolveQueueActor,
  tenantSlugFromHost: tenantSlugFromHost,
  clientIp: clientIp,
  redactIdentity: redactIdentity,
  redactSecrets: redactSecrets,
  present: present,
  redactPublicEvent: redactPublicEvent,
  minimalTicket: minimalTicket,
  staffSecret: staffSecret,
  signStaffToken: signStaffToken,
  readStaffToken: readStaffToken,
  queueStaffSetCookie: queueStaffSetCookie,
  queueStaffClearCookie: queueStaffClearCookie,
  staffTenantDecision: staffTenantDecision,
  ACTION_ROLES: ACTION_ROLES,
  roleForAction: roleForAction,
  normalizeRole: normalizeRole,
  authorizeAction: authorizeAction,
  assessQueueStaff: assessQueueStaff,
  applyStaffDenial: applyStaffDenial,
  QUEUE_STAFF_TTL_MS: QUEUE_STAFF_TTL_MS
};
