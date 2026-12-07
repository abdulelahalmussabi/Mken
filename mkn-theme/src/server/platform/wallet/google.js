'use strict';

const jwt = require('jsonwebtoken');
const { GoogleAuth } = require('google-auth-library');
const store = require('./store');

const GOOGLE_WALLET_SCOPE = 'https://www.googleapis.com/auth/wallet_object.issuer';
const GOOGLE_WALLET_API_BASE = 'https://walletobjects.googleapis.com/walletobjects/v1';

const ensuredClasses = new Set();

function sanitizeIdPart(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
}

function loadGoogleConfig(overrides) {
  const src = overrides || {};
  const issuerId = String(src.issuerId || process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
  const saEmail = String(src.saEmail || process.env.GOOGLE_WALLET_SA_EMAIL || '').trim();
  const rawKey = String(src.privateKey || process.env.GOOGLE_WALLET_SA_PRIVATE_KEY || '').trim();
  const privateKey = rawKey ? rawKey.replace(/\\n/g, '\n') : '';
  const baseUrl = src.baseUrl || store.getWalletBaseUrl();
  return {
    issuerId: issuerId,
    saEmail: saEmail,
    privateKey: privateKey,
    baseUrl: baseUrl
  };
}

function assertGoogleConfig(cfg) {
  if (!cfg.issuerId || !cfg.saEmail || !cfg.privateKey) {
    throw new Error('Missing Google Wallet credentials (GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SA_EMAIL, GOOGLE_WALLET_SA_PRIVATE_KEY)');
  }
}

function classIdForTenant(issuerId, tenantSlug) {
  return sanitizeIdPart(issuerId) + '.mken_queue_' + sanitizeIdPart(tenantSlug || 'default');
}

function objectIdForTicket(issuerId, tenantSlug, ticketId) {
  return sanitizeIdPart(issuerId) + '.' + sanitizeIdPart(tenantSlug || 'default') + '_' + sanitizeIdPart(ticketId);
}

function buildGenericClassPayload(issuerId, tenantSlug, brandName) {
  const classId = classIdForTenant(issuerId, tenantSlug);
  return {
    id: classId,
    classTemplateInfo: {
      cardTemplateOverride: {
        cardRowTemplateInfos: [
          {
            twoItems: {
              startItem: {
                firstValue: {
                  fields: [{ fieldPath: "object.textModulesData['status']" }]
                }
              },
              endItem: {
                firstValue: {
                  fields: [{ fieldPath: "object.textModulesData['position']" }]
                }
              }
            }
          },
          {
            twoItems: {
              startItem: {
                firstValue: {
                  fields: [{ fieldPath: "object.textModulesData['etw']" }]
                }
              },
              endItem: {
                firstValue: {
                  fields: [{ fieldPath: "object.textModulesData['counter']" }]
                }
              }
            }
          }
        ]
      }
    },
    multipleDevicesAndHoldersAllowedStatus: 'MULTIPLE_HOLDERS',
    issuerName: String(brandName || 'مكّن'),
    reviewStatus: 'UNDER_REVIEW'
  };
}

function buildGenericObjectPayload(issuerId, ticketSnapshot) {
  const tenantSlug = ticketSnapshot.tenant_slug || 'default';
  const classId = classIdForTenant(issuerId, tenantSlug);
  const objectId = objectIdForTicket(issuerId, tenantSlug, ticketSnapshot.id);
  const statusAr = store.statusLabelAr(ticketSnapshot.status);
  const closed = store.isClosedStatus(ticketSnapshot.status);

  let positionText = '--';
  if (ticketSnapshot.status === 'called' || ticketSnapshot.status === 'in_service') {
    positionText = 'دورك الآن';
  } else if (!closed) {
    positionText = String(Math.max(1, Number(ticketSnapshot.position) || 1));
  } else {
    positionText = 'منتهية';
  }

  let etwText = '--';
  if (ticketSnapshot.status === 'called' || ticketSnapshot.status === 'in_service') {
    etwText = 'الآن';
  } else if (!closed) {
    etwText = '~' + Math.max(1, Number(ticketSnapshot.etw_minutes) || 1) + ' د';
  }

  const counterText = ticketSnapshot.called_counter_number != null
    ? 'كاونتر ' + ticketSnapshot.called_counter_number
    : '--';

  const textModulesData = [
    { id: 'ticket_number', header: 'رقم التذكرة', body: String(ticketSnapshot.ticket_number || '') },
    { id: 'queue_name', header: 'الطابور', body: String(ticketSnapshot.queue_name || 'الخدمة') },
    { id: 'status', header: 'الحالة', body: statusAr },
    { id: 'position', header: 'الترتيب', body: positionText },
    { id: 'etw', header: 'الانتظار التقريبي', body: etwText },
    { id: 'counter', header: 'الكاونتر', body: counterText }
  ];

  const payload = {
    id: objectId,
    classId: classId,
    state: store.googlePassState(ticketSnapshot.status),
    hexBackgroundColor: '#0f172a',
    cardTitle: {
      defaultValue: { language: 'ar', value: String(ticketSnapshot.brand_name || 'مكّن') }
    },
    subheader: {
      defaultValue: { language: 'ar', value: String(ticketSnapshot.queue_name || 'الطابور') }
    },
    header: {
      defaultValue: { language: 'ar', value: String(ticketSnapshot.ticket_number || '') }
    },
    barcode: {
      type: 'QR_CODE',
      value: String(ticketSnapshot.ticket_number || ticketSnapshot.id),
      alternateText: String(ticketSnapshot.ticket_number || '')
    },
    textModulesData: textModulesData
  };

  if (ticketSnapshot.booked_at) {
    payload.validTimeInterval = {
      start: { date: ticketSnapshot.booked_at }
    };
    if (closed && ticketSnapshot.closed_at) {
      payload.validTimeInterval.end = { date: ticketSnapshot.closed_at };
    }
  }

  return payload;
}

function signSaveJwt(params) {
  const cfg = loadGoogleConfig(params && params.config);
  assertGoogleConfig(cfg);
  const claims = {
    iss: cfg.saEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    payload: {
      genericObjects: [params.objectPayload]
    }
  };
  if (params.classPayload) {
    claims.payload.genericClasses = [params.classPayload];
  }
  if (cfg.baseUrl) {
    try {
      claims.origins = [new URL(cfg.baseUrl).origin];
    } catch (_err) {
      /* ignore invalid optional origin */
    }
  }
  return jwt.sign(claims, cfg.privateKey, { algorithm: 'RS256' });
}

function buildSaveUrl(token) {
  return 'https://pay.google.com/gp/v/save/' + token;
}

async function getAccessToken(cfg, authClient) {
  if (authClient && typeof authClient.getAccessToken === 'function') {
    const tokenRes = await authClient.getAccessToken();
    return typeof tokenRes === 'string' ? tokenRes : (tokenRes && tokenRes.token) || '';
  }
  const auth = new GoogleAuth({
    credentials: {
      client_email: cfg.saEmail,
      private_key: cfg.privateKey
    },
    scopes: [GOOGLE_WALLET_SCOPE]
  });
  const client = await auth.getClient();
  const res = await client.getAccessToken();
  return typeof res === 'string' ? res : (res && res.token) || '';
}

async function ensureGenericClass(tenantSlug, brandName, opts) {
  const options = opts || {};
  const cfg = loadGoogleConfig(options.config);
  assertGoogleConfig(cfg);
  const classPayload = buildGenericClassPayload(cfg.issuerId, tenantSlug, brandName);
  if (ensuredClasses.has(classPayload.id) && !options.force) {
    return { ok: true, classId: classPayload.id, cached: true };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available');
  }
  const token = await getAccessToken(cfg, options.authClient);
  const getRes = await fetchImpl(GOOGLE_WALLET_API_BASE + '/genericClass/' + encodeURIComponent(classPayload.id), {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token }
  });
  if (getRes.ok) {
    ensuredClasses.add(classPayload.id);
    return { ok: true, classId: classPayload.id, existed: true };
  }
  if (getRes.status !== 404) {
    const errText = await getRes.text().catch(function () { return ''; });
    throw new Error('Google Wallet class lookup failed (' + getRes.status + '): ' + errText);
  }

  const createRes = await fetchImpl(GOOGLE_WALLET_API_BASE + '/genericClass', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(classPayload)
  });
  if (!createRes.ok && createRes.status !== 409) {
    const errText = await createRes.text().catch(function () { return ''; });
    throw new Error('Google Wallet class creation failed (' + createRes.status + '): ' + errText);
  }
  ensuredClasses.add(classPayload.id);
  return { ok: true, classId: classPayload.id, created: true };
}

async function patchOrInsertGenericObject(ticketSnapshot, opts) {
  const options = opts || {};
  const cfg = loadGoogleConfig(options.config);
  assertGoogleConfig(cfg);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available');
  }
  const objectPayload = buildGenericObjectPayload(cfg.issuerId, ticketSnapshot);
  const token = await getAccessToken(cfg, options.authClient);
  const objectUrl = GOOGLE_WALLET_API_BASE + '/genericObject/' + encodeURIComponent(objectPayload.id);

  const patchRes = await fetchImpl(objectUrl, {
    method: 'PATCH',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(objectPayload)
  });

  if (patchRes.ok) {
    return { ok: true, action: 'patched', objectId: objectPayload.id };
  }
  if (patchRes.status !== 404) {
    const errText = await patchRes.text().catch(function () { return ''; });
    throw new Error('Google Wallet object PATCH failed (' + patchRes.status + '): ' + errText);
  }

  await ensureGenericClass(ticketSnapshot.tenant_slug, ticketSnapshot.brand_name, options);
  const insertRes = await fetchImpl(GOOGLE_WALLET_API_BASE + '/genericObject', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(objectPayload)
  });
  if (!insertRes.ok && insertRes.status !== 409) {
    const errText = await insertRes.text().catch(function () { return ''; });
    throw new Error('Google Wallet object INSERT failed (' + insertRes.status + '): ' + errText);
  }
  return { ok: true, action: 'inserted', objectId: objectPayload.id };
}

async function createSaveLink(ticketSnapshot, opts) {
  const options = opts || {};
  const cfg = loadGoogleConfig(options.config);
  assertGoogleConfig(cfg);

  const classPayload = buildGenericClassPayload(cfg.issuerId, ticketSnapshot.tenant_slug, ticketSnapshot.brand_name);
  const objectPayload = buildGenericObjectPayload(cfg.issuerId, ticketSnapshot);
  const token = signSaveJwt({
    classPayload: classPayload,
    objectPayload: objectPayload,
    config: cfg
  });
  const saveUrl = buildSaveUrl(token);

  if (options.syncRemote) {
    await ensureGenericClass(ticketSnapshot.tenant_slug, ticketSnapshot.brand_name, options);
  }

  await store.upsertWalletPass({
    ticket_id: ticketSnapshot.id,
    tenant_slug: ticketSnapshot.tenant_slug,
    platform: 'google',
    serial: ticketSnapshot.id,
    google_object_id: objectPayload.id,
    ticket_closed_at: store.isClosedStatus(ticketSnapshot.status) ? (ticketSnapshot.closed_at || new Date().toISOString()) : null
  });

  return {
    ok: true,
    saveUrl: saveUrl,
    jwt: token,
    classId: classPayload.id,
    objectId: objectPayload.id
  };
}

function _clearClassCacheForTests() {
  ensuredClasses.clear();
}

module.exports = {
  GOOGLE_WALLET_SCOPE: GOOGLE_WALLET_SCOPE,
  GOOGLE_WALLET_API_BASE: GOOGLE_WALLET_API_BASE,
  loadGoogleConfig: loadGoogleConfig,
  classIdForTenant: classIdForTenant,
  objectIdForTicket: objectIdForTicket,
  buildGenericClassPayload: buildGenericClassPayload,
  buildGenericObjectPayload: buildGenericObjectPayload,
  signSaveJwt: signSaveJwt,
  buildSaveUrl: buildSaveUrl,
  ensureGenericClass: ensureGenericClass,
  patchOrInsertGenericObject: patchOrInsertGenericObject,
  createSaveLink: createSaveLink,
  _clearClassCacheForTests: _clearClassCacheForTests
};
