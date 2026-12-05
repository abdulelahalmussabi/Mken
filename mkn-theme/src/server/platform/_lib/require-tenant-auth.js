'use strict';

const crypto = require('crypto');
const queueGuard = require('./queue-guard');

/**
 * Mandatory tenant auth for platform handlers.
 * Same session cookie/bearer as resolveTenantScope (mkn_admin_session),
 * or a tenant API key from TENANT_API_KEYS (JSON map of slug -> key).
 * The returned tenantId is the only tenant a query may use.
 */

function headerValue(req, name) {
  const headers = (req && req.headers) || {};
  const direct = headers[name] || headers[name.toLowerCase()] || '';
  return Array.isArray(direct) ? String(direct[0] || '') : String(direct || '');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function tenantFromApiKey(req) {
  const provided = headerValue(req, 'x-tenant-api-key').trim();
  if (!provided) return null;
  let map;
  try {
    map = JSON.parse(process.env.TENANT_API_KEYS || '');
  } catch (err) {
    return null;
  }
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const slugs = Object.keys(map);
  for (let i = 0; i < slugs.length; i++) {
    const slug = String(slugs[i] || '').trim().toLowerCase();
    const key = map[slugs[i]] == null ? '' : String(map[slugs[i]]).trim();
    if (!slug || !key) continue;
    if (safeEqual(provided, key)) return slug;
  }
  return null;
}

function hostSlug(req) {
  const forwarded = headerValue(req, 'x-forwarded-host') || headerValue(req, 'host');
  const host = forwarded.split(',')[0].trim().split(':')[0].toLowerCase();
  return queueGuard.tenantSlugFromHost(host);
}

function requestedSlug(req) {
  const query = req.query || {};
  const body = req.body || {};
  const raw = query.client || query.tenant_id || query.tenant_slug || query.tenant
    || body.client || body.tenant_id || body.tenant_slug || body.tenantSlug || body.tenant;
  const slug = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(slug)) return null;
  return slug;
}

function deny(res, status, error, code) {
  res.status(status).json({ success: false, ok: false, error: error, code: code });
}

function requireTenantAuth(req, res) {
  const session = queueGuard.readStaffSession(req);
  const apiTenant = tenantFromApiKey(req);
  if (!session && !apiTenant) {
    deny(res, 401, 'الجلسة منتهية، يرجى تسجيل الدخول', 'AUTH_REQUIRED');
    return null;
  }

  const boundHost = hostSlug(req);
  let tenantId = null;

  if (boundHost) {
    if (session && session.role === 'client' && session.clientSlug !== boundHost) {
      deny(res, 403, 'النطاق لا يطابق المنشأة المرتبطة بالحساب', 'TENANT_MISMATCH');
      return null;
    }
    if (!session && apiTenant && apiTenant !== boundHost) {
      deny(res, 403, 'مفتاح المنشأة لا يطابق نطاق الطلب', 'TENANT_MISMATCH');
      return null;
    }
    tenantId = boundHost;
  } else if (session && session.role === 'client' && session.clientSlug) {
    tenantId = session.clientSlug;
  } else if (apiTenant) {
    tenantId = apiTenant;
  } else if (session && session.role === 'super') {
    tenantId = requestedSlug(req);
    if (!tenantId) {
      deny(res, 400, 'اختر المنشأة أولاً', 'TENANT_REQUIRED');
      return null;
    }
  }

  if (!tenantId) {
    deny(res, 401, 'الجلسة منتهية، يرجى تسجيل الدخول', 'AUTH_REQUIRED');
    return null;
  }

  return {
    tenantId: tenantId,
    tenantSlug: tenantId,
    session: session || null
  };
}

module.exports = { requireTenantAuth: requireTenantAuth };
