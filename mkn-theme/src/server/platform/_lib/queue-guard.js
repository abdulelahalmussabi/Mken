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
  'pin_code',
  'pin_hash',
  'push_subscription',
  'session_token',
  'national_id',
  'national_id_hash',
  'device_id',
  'token_hash',
  'kiosk_token'
]);
const SECRET_KEYS = new Set([
  'pin_code',
  'pin_hash',
  'push_subscription',
  'session_token',
  'token_hash',
  'national_id_hash',
  'device_id',
  'kiosk_token',
  'hardware_fingerprint'
]);
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const QUEUE_STAFF_COOKIE = 'mkn_queue_staff';
const QUEUE_STAFF_TTL_SECONDS = 60 * 60 * 12;
const QUEUE_ROLES = new Set(['admin', 'receptionist', 'counter_agent']);
const COUNTER_OR_HIGHER = ['counter_agent', 'receptionist', 'admin'];
const RECEPTION_OR_ADMIN = ['receptionist', 'admin'];
const ADMIN_ONLY = ['admin'];

const COUNTER_SCOPED_ACTIONS = new Set([
  'call-next',
  'start-service',
  'complete-service',
  'hold-ticket',
  'recall-ticket',
  'snooze-no-show',
  'counter-status',
  'start-break',
  'end-break',
  'transfer-ticket',
  'hot-swap-authenticate'
]);

const ACTION_ROLES = Object.freeze({
  'list-queues': 'public',
  'get-config': 'public',
  'join-queue': 'public',
  'intake-status': 'public',
  'get-ticket-status': 'public',
  'events': 'public',
  'public-gate': 'public',
  'get-prayer-status': 'public',
  'list-zones': 'public',
  'appointment-checkin': 'public',
  'staff-login': 'public',

  'staff-config': COUNTER_OR_HIGHER,
  'staff-board': COUNTER_OR_HIGHER,
  'list-tickets': COUNTER_OR_HIGHER,
  'call-next': COUNTER_OR_HIGHER,
  'start-service': COUNTER_OR_HIGHER,
  'complete-service': COUNTER_OR_HIGHER,
  'hold-ticket': COUNTER_OR_HIGHER,
  'recall-ticket': COUNTER_OR_HIGHER,
  'snooze-no-show': COUNTER_OR_HIGHER,
  'counter-status': COUNTER_OR_HIGHER,
  'start-break': COUNTER_OR_HIGHER,
  'end-break': COUNTER_OR_HIGHER,
  'transfer-ticket': COUNTER_OR_HIGHER,
  'hot-swap-authenticate': COUNTER_OR_HIGHER,
  'check-long-transactions': COUNTER_OR_HIGHER,
  'check-labor-compliance': COUNTER_OR_HIGHER,
  'get-override-state': COUNTER_OR_HIGHER,
  'get-pos-ticket-details': COUNTER_OR_HIGHER,
  'pos-ticket-details': COUNTER_OR_HIGHER,

  'manual-ticket': RECEPTION_OR_ADMIN,
  'search-tickets': RECEPTION_OR_ADMIN,
  'dispatch-call': RECEPTION_OR_ADMIN,
  'broadcast-notice': RECEPTION_OR_ADMIN,
  'restore-ticket': RECEPTION_OR_ADMIN,
  'reception-shift-summary': RECEPTION_OR_ADMIN,
  'reception-handover': RECEPTION_OR_ADMIN,
  'supervisor-force-signout': RECEPTION_OR_ADMIN,
  'supervisor-reassign-counter': RECEPTION_OR_ADMIN,
  'cleanup-ghost-counters': RECEPTION_OR_ADMIN,
  'get-hall-policy': RECEPTION_OR_ADMIN,
  'save-hall-policy': RECEPTION_OR_ADMIN,
  'preview-display': RECEPTION_OR_ADMIN,
  'bind-place': RECEPTION_OR_ADMIN,
  'notify-whatsapp': RECEPTION_OR_ADMIN,
  'create-order-with-ticket': RECEPTION_OR_ADMIN,
  'pos-ticket': RECEPTION_OR_ADMIN,
  'create-pos-order': RECEPTION_OR_ADMIN,
  'pos-complete-service': RECEPTION_OR_ADMIN,
  'complete-pos-order': RECEPTION_OR_ADMIN,
  'finalize-pos-invoice': RECEPTION_OR_ADMIN,
  'loyalty': RECEPTION_OR_ADMIN,
  'loyalty-balance': RECEPTION_OR_ADMIN,
  'loyalty-redeem': RECEPTION_OR_ADMIN,
  'loyalty-earn': RECEPTION_OR_ADMIN,
  'loyalty-adjust': RECEPTION_OR_ADMIN,
  'his-appointment-sync': RECEPTION_OR_ADMIN,

  'save-config': ADMIN_ONLY,
  'save-onboarding-compliance': ADMIN_ONLY,
  'create-queue': ADMIN_ONLY,
  'update-queue': ADMIN_ONLY,
  'delete-queue': ADMIN_ONLY,
  'add-counter': ADMIN_ONLY,
  'update-counter': ADMIN_ONLY,
  'delete-counter': ADMIN_ONLY,
  'upsert-zone': ADMIN_ONLY,
  'delete-zone': ADMIN_ONLY,
  'list-kiosks': ADMIN_ONLY,
  'upsert-kiosk': ADMIN_ONLY,
  'rotate-kiosk-token': ADMIN_ONLY,
  'billing-summary': ADMIN_ONLY,
  'purchase-extra-zones': ADMIN_ONLY,
  'enable-on-premise-addon': ADMIN_ONLY,
  'manual-override': ADMIN_ONLY,
  'pdpl-anonymize': ADMIN_ONLY,
  'pdpl-audit': ADMIN_ONLY
});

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

function signQueueStaffSession(session) {
  const secret = sessionSecret();
  if (!secret) {
    throw new Error('ADMIN_SESSION_SECRET environment variable must be at least 16 characters.');
  }
  const role = session && QUEUE_ROLES.has(session.queueRole) ? session.queueRole : null;
  if (!role) {
    throw new Error('Invalid queue staff role.');
  }
  const slug = validSlug(session && (session.tenantSlug || session.tenant_slug || session.clientSlug));
  if (!slug) {
    throw new Error('Valid tenant slug is required for queue staff session.');
  }
  const userId = String((session && (session.userId || session.id)) || '').trim();
  if (!userId) {
    throw new Error('User ID is required for queue staff session.');
  }
  const payload = {
    kind: 'queue_staff',
    userId: userId,
    name: String((session && (session.name || session.full_name)) || '').trim(),
    tenantSlug: slug,
    queueRole: role,
    counterId: session && session.counterId ? String(session.counterId).trim() : null,
    exp: Math.floor(Date.now() / 1000) + QUEUE_STAFF_TTL_SECONDS
  };
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64url(crypto.createHmac('sha256', secret).update(body).digest());
  return body + '.' + sig;
}

function verifyQueueStaffSession(token) {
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
    if (!payload || payload.kind !== 'queue_staff') return null;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (!QUEUE_ROLES.has(payload.queueRole)) return null;
    const slug = validSlug(payload.tenantSlug);
    const userId = String(payload.userId || '').trim();
    if (!slug || !userId) return null;
    return {
      kind: 'queue_staff',
      role: 'queue_staff',
      userId: userId,
      id: userId,
      name: String(payload.name || '').trim(),
      tenantSlug: slug,
      clientSlug: slug,
      queueRole: payload.queueRole,
      counterId: payload.counterId ? String(payload.counterId).trim() : null
    };
  } catch (err) {
    return null;
  }
}

function readQueueStaffSession(req) {
  const cookie = readCookie(req, QUEUE_STAFF_COOKIE);
  if (cookie) {
    const fromCookie = verifyQueueStaffSession(cookie);
    if (fromCookie) return fromCookie;
  }
  const auth = headerValue(req, 'authorization');
  if (auth.toLowerCase().indexOf('bearer ') === 0) {
    const fromBearer = verifyQueueStaffSession(auth.slice(7).trim());
    if (fromBearer) return fromBearer;
  }
  return null;
}

function appendSetCookie(res, cookieValue) {
  if (!res || typeof res.setHeader !== 'function') return;
  const existing = typeof res.getHeader === 'function'
    ? res.getHeader('Set-Cookie')
    : (res.headers && (res.headers['Set-Cookie'] || res.headers['set-cookie']));
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', existing.concat(cookieValue));
  } else if (existing) {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  } else {
    res.setHeader('Set-Cookie', cookieValue);
  }
}

function shouldUseSecureCookie(req) {
  if (process.env.NODE_ENV === 'production') return true;
  const proto = headerValue(req, 'x-forwarded-proto').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function applyQueueStaffCookie(req, res, token) {
  const attrs = [
    QUEUE_STAFF_COOKIE + '=' + encodeURIComponent(token),
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=' + QUEUE_STAFF_TTL_SECONDS
  ];
  if (shouldUseSecureCookie(req)) attrs.push('Secure');
  appendSetCookie(res, attrs.join('; '));
}

function clearQueueStaffCookie(req, res) {
  const attrs = [
    QUEUE_STAFF_COOKIE + '=',
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (shouldUseSecureCookie(req)) attrs.push('Secure');
  appendSetCookie(res, attrs.join('; '));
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
  if (session.kind === 'queue_staff') {
    return QUEUE_ROLES.has(session.queueRole) ? session.queueRole : null;
  }
  if (QUEUE_ROLES.has(session.queueRole)) {
    return session.queueRole;
  }
  if (session.role === 'super') return 'admin';
  if (session.role === 'client') {
    if (session.access === 'sales') return null;
    return 'admin';
  }
  return null;
}

function isStaffForTenant(session, slug) {
  if (!session || !slug) return false;
  if (session.kind === 'queue_staff') {
    return session.tenantSlug === slug && QUEUE_ROLES.has(session.queueRole);
  }
  if (session.role === 'super') return true;
  if (session.role === 'client' && session.clientSlug === slug) {
    return Boolean(queueRoleFromSession(session));
  }
  return false;
}

function resolveQueueTenant(req) {
  const queueSession = readQueueStaffSession(req);
  const adminSession = readStaffSession(req);
  const hostSlug = tenantSlugFromHost(hostnameOf(req));

  if (hostSlug) {
    let boundSession = null;
    if (isStaffForTenant(queueSession, hostSlug)) {
      boundSession = queueSession;
    } else if (isStaffForTenant(adminSession, hostSlug)) {
      boundSession = adminSession;
    }
    return {
      slug: hostSlug,
      session: boundSession,
      staff: Boolean(boundSession),
      queueSession: queueSession,
      adminSession: adminSession
    };
  }

  if (queueSession && queueSession.tenantSlug) {
    return {
      slug: queueSession.tenantSlug,
      session: queueSession,
      staff: true,
      queueSession: queueSession,
      adminSession: adminSession
    };
  }

  if (adminSession && adminSession.role === 'client' && adminSession.clientSlug && adminSession.access !== 'sales') {
    return {
      slug: adminSession.clientSlug,
      session: adminSession,
      staff: true,
      queueSession: queueSession,
      adminSession: adminSession
    };
  }

  return {
    error: 'تعذر تحديد المنشأة من نطاق الطلب. افتح شاشة الطابور من النطاق الفرعي للمنشأة.',
    status: 400,
    code: 'TENANT_REQUIRED'
  };
}

function hasValidHisWebhookKey(req) {
  const apiKey = String(
    headerValue(req, 'x-his-api-key') ||
    headerValue(req, 'x-api-key') ||
    (req && req.query && req.query.apiKey) ||
    ''
  ).trim();
  const expectedKey = String(process.env.HIS_WEBHOOK_API_KEY || '').trim();
  if (!expectedKey || !apiKey) return false;
  return safeEqual(apiKey, expectedKey);
}

function authorizeQueueAction(req, action, resolved) {
  const act = String(action || '').trim();
  const policy = Object.prototype.hasOwnProperty.call(ACTION_ROLES, act) ? ACTION_ROLES[act] : null;
  if (!policy) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'هذا الإجراء غير معرّف أو غير مسموح به.',
        code: 'FORBIDDEN_ACTION'
      }
    };
  }

  const state = resolved || resolveQueueTenant(req);
  if (state.error) {
    return {
      ok: false,
      status: state.status || 400,
      body: {
        ok: false,
        error: state.error,
        code: state.code || 'TENANT_REQUIRED'
      }
    };
  }

  const role = queueRoleFromSession(state.session);
  const counterId = state.session && state.session.counterId ? String(state.session.counterId).trim() : null;

  if (policy === 'public') {
    return { ok: true, role: role, counterId: counterId };
  }

  if (act === 'his-appointment-sync' && hasValidHisWebhookKey(req)) {
    return { ok: true, role: role || 'admin', counterId: counterId, viaApiKey: true };
  }

  const queueSession = state.queueSession || readQueueStaffSession(req);
  const adminSession = state.adminSession || readStaffSession(req);
  if (!state.staff) {
    if (queueSession && queueSession.tenantSlug && queueSession.tenantSlug !== state.slug) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: 'جلسة موظف الطابور لا تطابق منشأة هذا الطلب.',
          code: 'TENANT_MISMATCH'
        }
      };
    }
    if (adminSession && adminSession.role === 'client' && adminSession.clientSlug && adminSession.clientSlug !== state.slug) {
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

  if (!role || policy.indexOf(role) === -1) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'صلاحيات دورك لا تسمح بتنفيذ هذا الإجراء.',
        code: 'ROLE_FORBIDDEN'
      }
    };
  }

  if (role === 'counter_agent' && COUNTER_SCOPED_ACTIONS.has(act)) {
    const requestedCounterId = String(
      (req && req.body && (req.body.counterId || req.body.counter_id)) ||
      (req && req.query && (req.query.counterId || req.query.counter_id)) ||
      ''
    ).trim();
    if (!counterId || !requestedCounterId || requestedCounterId !== counterId) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: 'صلاحيتك مقيدة بالكاونتر المربوط بجلستك فقط.',
          code: 'COUNTER_FORBIDDEN'
        }
      };
    }
  }

  return { ok: true, role: role, counterId: counterId };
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
      delete copy.pin_code;
      delete copy.pin_hash;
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
  'pin_code',
  'pin_hash',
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
  'kiosk_token'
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
  if (action === 'staff-board') return staff ? redactSecrets(data) : publicQueueBoard(data);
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
  return sessionSecret();
}

/**
 * Staff gate for queue/POS actions.
 * Tenant comes from the host or a verified staff session, never from body or query.
 * A client or queue staff session for a different tenant is rejected.
 */
function staffTenantDecision(req, options) {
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

  const queueSession = resolved.queueSession || readQueueStaffSession(req);
  const adminSession = resolved.adminSession || readStaffSession(req);

  if (!resolved.staff) {
    if (queueSession && queueSession.tenantSlug && queueSession.tenantSlug !== resolved.slug) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: 'جلسة موظف الطابور لا تطابق منشأة هذا الطلب.',
          code: 'TENANT_MISMATCH'
        }
      };
    }
    if (adminSession && adminSession.role === 'client' && adminSession.clientSlug && adminSession.clientSlug !== resolved.slug) {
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

  const role = queueRoleFromSession(resolved.session);
  const allowedRoles = options && Array.isArray(options.allowedRoles) ? options.allowedRoles : null;
  if (allowedRoles && (!role || allowedRoles.indexOf(role) === -1)) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'صلاحيات دورك لا تسمح بهذا الإجراء.',
        code: 'ROLE_FORBIDDEN'
      }
    };
  }

  return {
    ok: true,
    slug: resolved.slug,
    role: role,
    session: resolved.session || null
  };
}

module.exports = {
  QUEUE_STAFF_COOKIE: QUEUE_STAFF_COOKIE,
  QUEUE_STAFF_TTL_SECONDS: QUEUE_STAFF_TTL_SECONDS,
  ACTION_ROLES: ACTION_ROLES,
  COUNTER_SCOPED_ACTIONS: COUNTER_SCOPED_ACTIONS,
  signStaffSession: signStaffSession,
  verifyStaffSession: verifyStaffSession,
  readStaffSession: readStaffSession,
  signQueueStaffSession: signQueueStaffSession,
  verifyQueueStaffSession: verifyQueueStaffSession,
  readQueueStaffSession: readQueueStaffSession,
  applyQueueStaffCookie: applyQueueStaffCookie,
  clearQueueStaffCookie: clearQueueStaffCookie,
  queueRoleFromSession: queueRoleFromSession,
  authorizeQueueAction: authorizeQueueAction,
  hasValidHisWebhookKey: hasValidHisWebhookKey,
  resolveQueueTenant: resolveQueueTenant,
  tenantSlugFromHost: tenantSlugFromHost,
  clientIp: clientIp,
  redactIdentity: redactIdentity,
  redactSecrets: redactSecrets,
  present: present,
  redactPublicEvent: redactPublicEvent,
  minimalTicket: minimalTicket,
  staffSecret: staffSecret,
  staffTenantDecision: staffTenantDecision
};
