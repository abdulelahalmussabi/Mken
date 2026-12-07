'use strict';

const crypto = require('crypto');

const SAVE_URL_PREFIX = 'https://pay.google.com/gp/v/save/';
const CLASS_REVIEW_STATUS = 'UNDER_REVIEW';

function passesEnabled() {
  const raw = String(process.env.WALLET_PASSES_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function walletError(message) {
  const err = new Error(message);
  err.code = 'WALLET_NOT_CONFIGURED';
  return err;
}

function normalizeCredentials(explicit) {
  if (explicit) {
    const issuerId = String(explicit.issuerId || '').trim();
    const clientEmail = String(explicit.clientEmail || '').trim();
    const privateKey = String(explicit.privateKey || '');
    if (!issuerId || !clientEmail || !privateKey.trim()) {
      throw walletError('Google Wallet credentials are incomplete.');
    }
    if (!/^\d+$/.test(issuerId)) {
      throw walletError('GOOGLE_WALLET_ISSUER_ID must be the numeric issuer id.');
    }
    return { issuerId: issuerId, clientEmail: clientEmail, privateKey: privateKey };
  }

  const issuerId = String(process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
  const raw = process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON;
  if (!issuerId || raw == null || !String(raw).trim()) {
    throw walletError('Google Wallet credentials are not configured.');
  }
  if (!/^\d+$/.test(issuerId)) {
    throw walletError('GOOGLE_WALLET_ISSUER_ID must be the numeric issuer id.');
  }

  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch (err) {
    throw walletError('GOOGLE_WALLET_SERVICE_ACCOUNT_JSON is not valid JSON.');
  }
  const clientEmail = String(parsed && parsed.client_email || '').trim();
  let privateKey = String(parsed && parsed.private_key || '');
  if (privateKey.indexOf('\\n') !== -1) privateKey = privateKey.replace(/\\n/g, '\n');
  if (!clientEmail || !privateKey.trim()) {
    throw walletError('Google Wallet service account is missing client_email or private_key.');
  }
  return { issuerId: issuerId, clientEmail: clientEmail, privateKey: privateKey };
}

function normalizePass(pass) {
  const source = pass || {};
  const tenantName = String(source.tenantName || '').trim();
  const ticketNumber = String(source.ticketNumber || '').trim();
  const service = String(source.service || '').trim();
  const issuedAt = String(source.issuedAt || '').trim();
  if (!tenantName || !ticketNumber || !service || !issuedAt) {
    const err = new Error('Ticket pass is missing tenant name, number, service, or issued time.');
    err.code = 'WALLET_PASS_INVALID';
    throw err;
  }
  return {
    tenantName: tenantName,
    ticketNumber: ticketNumber,
    service: service,
    issuedAt: issuedAt
  };
}

function idSuffix(value, fallback) {
  const cleaned = String(value || fallback || 'ticket').replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.slice(0, 64) || 'ticket';
}

function localized(value) {
  return {
    defaultValue: {
      language: 'ar',
      value: value
    }
  };
}

function buildGenericPassClaims(pass, credentials, options) {
  const fields = normalizePass(pass);
  const creds = normalizeCredentials(credentials);
  const opts = options || {};
  const now = opts.now != null ? opts.now : Math.floor(Date.now() / 1000);
  const classId = creds.issuerId + '.' + idSuffix('mken_queue_' + (pass.tenantSlug || 'tenant'), 'mken_queue_tenant');
  const objectId = creds.issuerId + '.' + idSuffix(
    (pass.tenantSlug || 't') + '_' + (pass.objectId || fields.ticketNumber),
    'ticket'
  );
  const claims = {
    iss: creds.clientEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: now,
    payload: {
      genericClasses: [
        {
          id: classId,
          issuerName: fields.tenantName,
          reviewStatus: CLASS_REVIEW_STATUS
        }
      ],
      genericObjects: [
        {
          id: objectId,
          classId: classId,
          genericType: 'GENERIC_TYPE_UNSPECIFIED',
          hexBackgroundColor: '#1e3a8a',
          cardTitle: localized(fields.tenantName),
          subheader: localized(fields.service),
          header: localized(fields.ticketNumber),
          textModulesData: [
            { id: 'ticket', header: 'رقم التذكرة', body: fields.ticketNumber },
            { id: 'service', header: 'الخدمة', body: fields.service },
            { id: 'issued', header: 'وقت الإصدار', body: fields.issuedAt }
          ],
          barcode: {
            type: 'QR_CODE',
            value: fields.ticketNumber,
            alternateText: fields.ticketNumber
          }
        }
      ]
    }
  };
  if (Array.isArray(opts.origins) && opts.origins.length) {
    claims.origins = opts.origins.slice();
  }
  return claims;
}

function signRs256(claims, privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = header + '.' + body;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  return signingInput + '.' + signature;
}

function buildSaveUrl(pass, options) {
  const opts = options || {};
  const creds = normalizeCredentials(opts.credentials);
  const claims = buildGenericPassClaims(pass, creds, opts);
  const jwt = signRs256(claims, creds.privateKey);
  return {
    saveUrl: SAVE_URL_PREFIX + jwt,
    claims: claims,
    jwt: jwt
  };
}

function requestToken(req) {
  const query = (req && req.query) || {};
  const body = (req && req.body) || {};
  return String(query.session_token || query.token || body.session_token || body.token || '').trim();
}

function callQueue(req) {
  const queueHandler = require('../queue');
  return new Promise(function (resolve, reject) {
    const res = {
      statusCode: 200,
      headers: {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      setHeader(key, value) {
        this.headers[key] = value;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      },
      end() {
        return this;
      }
    };
    Promise.resolve(queueHandler(req, res)).then(function () {
      resolve({ statusCode: res.statusCode, body: res.body });
    }, reject);
  });
}

function nameFromQueueSettings(slug) {
  const queueHandler = require('../queue');
  const memory = queueHandler._memory || {};
  const settings = (memory.settings && memory.settings[slug]) || {};
  return String(
    settings.business_name ||
    settings.brand_name ||
    settings.tenant_name ||
    settings.name ||
    ''
  ).trim();
}

async function clientBusinessName(slug) {
  if (!slug) return '';
  const sbEnv = require('../_lib/supabase-env');
  if (!sbEnv.hasSupabaseServerConfig()) return '';
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 1500);
  try {
    const url = sbEnv.getSupabaseUrl().replace(/\/$/, '') +
      '/rest/v1/mken_saas_clients?tenant_slug=eq.' + encodeURIComponent(slug) +
      '&select=business_name&limit=1';
    const key = sbEnv.getSupabaseServiceKey();
    const res = await fetch(url, {
      headers: {
        apikey: key,
        Authorization: 'Bearer ' + key,
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    if (!res.ok) return '';
    const rows = await res.json();
    return rows && rows[0] ? String(rows[0].business_name || '').trim() : '';
  } catch (err) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function tenantDisplayName(ticket) {
  const slug = String((ticket && ticket.tenant_slug) || '').trim();
  const fromSettings = nameFromQueueSettings(slug);
  if (fromSettings) return fromSettings;
  const fromClient = await clientBusinessName(slug);
  return fromClient || slug;
}

function originsFor(req) {
  const origins = ['https://mken.live', 'https://www.mken.live'];
  const headers = (req && req.headers) || {};
  const origin = headers.origin || headers.Origin;
  if (origin && /^https?:\/\//i.test(String(origin))) {
    origins.push(String(origin).replace(/\/$/, ''));
  }
  const host = headers['x-forwarded-host'] || headers.host;
  if (host) {
    const name = String(host).split(',')[0].trim().split(':')[0];
    if (name) origins.push('https://' + name);
  }
  return Array.from(new Set(origins));
}

function pickTicket(tickets, ticketNumber) {
  if (!ticketNumber) return tickets[0] || null;
  const wanted = String(ticketNumber).trim().toLowerCase();
  for (let i = 0; i < tickets.length; i++) {
    if (String(tickets[i].ticket_number || '').trim().toLowerCase() === wanted) return tickets[i];
  }
  return null;
}

async function handleSaveLink(req) {
  if (!passesEnabled()) {
    return { status: 404, body: { ok: false, error: 'not_found' } };
  }
  const token = requestToken(req);
  if (!token) {
    return { status: 400, body: { ok: false, error: 'يلزم رمز التذكرة.' } };
  }

  const looked = await callQueue({
    method: 'GET',
    url: '/api/v1/queue?action=get-ticket-status&session_token=' + encodeURIComponent(token),
    query: { action: 'get-ticket-status', session_token: token },
    headers: (req && req.headers) || {},
    body: {}
  });
  const tickets = looked.body && looked.body.ok && Array.isArray(looked.body.tickets) ? looked.body.tickets : [];
  const query = (req && req.query) || {};
  const ticket = pickTicket(tickets, query.ticket_number || query.ticket);
  if (!ticket) {
    const status = looked.statusCode === 400 ? 400 : 404;
    return {
      status: status,
      body: {
        ok: false,
        error: (looked.body && looked.body.error) || 'لم يتم العثور على التذكرة.'
      }
    };
  }

  const issuedAt = String(ticket.booked_at || ticket.first_arrived_at || '').trim();
  const service = String(ticket.queue_name || '').trim();
  const tenantName = await tenantDisplayName(ticket);
  if (!issuedAt || !service || !tenantName || !ticket.ticket_number) {
    return { status: 422, body: { ok: false, error: 'بيانات التذكرة غير مكتملة لبطاقة المحفظة.' } };
  }

  try {
    const link = buildSaveUrl({
      tenantName: tenantName,
      tenantSlug: ticket.tenant_slug,
      ticketNumber: String(ticket.ticket_number),
      service: service,
      issuedAt: issuedAt,
      objectId: ticket.id || ticket.ticket_number
    }, {
      origins: originsFor(req)
    });
    return { status: 200, body: { ok: true, saveUrl: link.saveUrl } };
  } catch (err) {
    if (err && (err.code === 'WALLET_NOT_CONFIGURED' || err.code === 'WALLET_PASS_INVALID')) {
      return { status: 503, body: { ok: false, error: 'Google Wallet غير مهيّأ.' } };
    }
    throw err;
  }
}

module.exports = {
  SAVE_URL_PREFIX: SAVE_URL_PREFIX,
  passesEnabled: passesEnabled,
  buildGenericPassClaims: buildGenericPassClaims,
  buildSaveUrl: buildSaveUrl,
  handleSaveLink: handleSaveLink
};
