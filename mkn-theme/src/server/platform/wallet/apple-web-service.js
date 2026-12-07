'use strict';

const http2 = require('http2');
const store = require('./store');
const apple = require('./apple');

const APNS_HOST = 'https://api.push.apple.com';

function sendApnsPush(params) {
  const pushToken = String((params && params.pushToken) || '').trim();
  const passTypeId = String((params && params.passTypeId) || '').trim();
  if (!pushToken || !passTypeId) {
    return Promise.resolve({ ok: false, status: 400, reason: 'missing_token_or_topic' });
  }

  const cfg = apple.loadAppleConfig(params && params.config);
  apple.assertAppleConfig(cfg, true);

  const h2 = (params && params.http2Impl) || http2;
  const host = (params && params.apnsHost) || APNS_HOST;

  return new Promise(function (resolve) {
    let client;
    let settled = false;
    function done(result) {
      if (settled) return;
      settled = true;
      try { if (client && typeof client.close === 'function') client.close(); } catch (_e) {}
      resolve(result);
    }

    try {
      const tlsOpts = {
        cert: cfg.signerCert,
        key: cfg.signerKey
      };
      if (cfg.signerKeyPassphrase) tlsOpts.passphrase = cfg.signerKeyPassphrase;
      client = h2.connect(host, tlsOpts);
    } catch (err) {
      return done({ ok: false, status: 0, error: err.message });
    }

    client.on('error', function (err) {
      done({ ok: false, status: 0, error: err.message });
    });

    const req = client.request({
      ':method': 'POST',
      ':path': '/3/device/' + encodeURIComponent(pushToken),
      'apns-topic': passTypeId,
      'apns-push-type': 'background',
      'content-type': 'application/json'
    });

    let statusCode = 0;
    const chunks = [];
    req.setEncoding('utf8');
    req.on('response', function (headers) {
      statusCode = Number(headers[':status'] || 0);
    });
    req.on('data', function (chunk) {
      chunks.push(chunk);
    });
    req.on('end', function () {
      const body = chunks.join('');
      done({
        ok: statusCode >= 200 && statusCode < 300,
        status: statusCode,
        body: body
      });
    });
    req.on('error', function (err) {
      done({ ok: false, status: statusCode || 0, error: err.message });
    });

    req.end('{}');
  });
}

async function notifyAppleDevicesForTicket(tenantSlug, serial, passTypeId, opts) {
  const options = opts || {};
  const cfg = apple.loadAppleConfig(options.config);
  const resolvedPassTypeId = passTypeId || cfg.passTypeId;
  if (!resolvedPassTypeId) return { ok: true, sent: 0, removed: 0, skipped: 'missing_pass_type' };

  const regs = await store.listRegistrationsForSerial(serial, resolvedPassTypeId);
  if (!regs.length) return { ok: true, sent: 0, removed: 0 };

  let sent = 0;
  let removed = 0;
  for (let i = 0; i < regs.length; i++) {
    const reg = regs[i];
    try {
      const res = await sendApnsPush({
        pushToken: reg.push_token,
        passTypeId: reg.pass_type_id || resolvedPassTypeId,
        config: cfg,
        http2Impl: options.http2Impl,
        apnsHost: options.apnsHost
      });
      if (res.ok) {
        sent += 1;
      } else if (res.status === 410 || res.status === 400) {
        await store.deleteRegistration({
          deviceLibraryId: reg.device_library_id,
          passTypeId: reg.pass_type_id || resolvedPassTypeId,
          passSerial: serial,
          pushToken: reg.push_token
        });
        removed += 1;
      }
    } catch (err) {
      console.warn('[wallet/apns] push warning:', err.message);
    }
  }
  return { ok: true, sent: sent, removed: removed };
}

function headerValue(headers, key) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(key) || '';
  return headers[key] || headers[key.toLowerCase()] || '';
}

/**
 * Handles Apple Wallet PassKit Web Service paths under /api/v1/wallet/apple/v1/...
 * Returns { status, headers, body, isBinary }.
 */
async function handleAppleWebService(params) {
  const method = String(params.method || 'GET').toUpperCase();
  const subPath = String(params.subPath || ''); // e.g. /v1/devices/...
  const query = params.query || {};
  const headers = params.headers || {};
  const body = params.body || {};
  const appleConfig = params.appleConfig;
  const memoryDb = params.memoryDb;

  // POST /v1/log
  if (method === 'POST' && subPath === '/v1/log') {
    const logs = Array.isArray(body.logs) ? body.logs.slice(0, 20) : [];
    if (logs.length) {
      console.warn('[wallet/apple-log]', logs.map(function (entry) {
        return String(entry).slice(0, 300);
      }));
    }
    return { status: 200, body: { ok: true } };
  }

  // GET /v1/devices/{deviceId}/registrations/{passTypeId}?passesUpdatedSince=
  const listMatch = subPath.match(/^\/v1\/devices\/([^/]+)\/registrations\/([^/]+)$/);
  if (method === 'GET' && listMatch) {
    const deviceLibraryId = decodeURIComponent(listMatch[1]);
    const passTypeId = decodeURIComponent(listMatch[2]);
    const passesUpdatedSince = query.passesUpdatedSince ? String(query.passesUpdatedSince) : '';
    const updated = await store.listUpdatedSerials({
      deviceLibraryId: deviceLibraryId,
      passTypeId: passTypeId,
      passesUpdatedSince: passesUpdatedSince
    });
    if (!updated.serialNumbers.length) {
      return { status: 204, body: null };
    }
    return {
      status: 200,
      body: {
        serialNumbers: updated.serialNumbers,
        lastUpdated: updated.lastUpdated
      }
    };
  }

  // POST or DELETE /v1/devices/{deviceId}/registrations/{passTypeId}/{serial}
  const regMatch = subPath.match(/^\/v1\/devices\/([^/]+)\/registrations\/([^/]+)\/([^/]+)$/);
  if (regMatch && (method === 'POST' || method === 'DELETE')) {
    const deviceLibraryId = decodeURIComponent(regMatch[1]);
    const passTypeId = decodeURIComponent(regMatch[2]);
    const serial = decodeURIComponent(regMatch[3]);

    const passRecord = await store.getWalletPassBySerial('apple', serial, passTypeId);
    if (!passRecord) {
      return { status: 404, body: { error: 'Pass not found' } };
    }
    const authHeader = headerValue(headers, 'authorization');
    if (!store.verifyApplePassToken(authHeader, passRecord)) {
      return { status: 401, body: { error: 'Unauthorized' } };
    }

    if (method === 'POST') {
      const pushToken = String(body.pushToken || '').trim();
      if (!pushToken) {
        return { status: 400, body: { error: 'pushToken is required' } };
      }
      const res = await store.upsertRegistration({
        tenantSlug: passRecord.tenant_slug,
        deviceLibraryId: deviceLibraryId,
        pushToken: pushToken,
        passSerial: serial,
        passTypeId: passTypeId
      });
      return { status: res.created ? 201 : 200, body: { ok: true } };
    }

    await store.deleteRegistration({
      deviceLibraryId: deviceLibraryId,
      passTypeId: passTypeId,
      passSerial: serial
    });
    return { status: 200, body: { ok: true } };
  }

  // GET /v1/passes/{passTypeId}/{serial}
  const passMatch = subPath.match(/^\/v1\/passes\/([^/]+)\/([^/]+)$/);
  if (method === 'GET' && passMatch) {
    const passTypeId = decodeURIComponent(passMatch[1]);
    const serial = decodeURIComponent(passMatch[2]);

    const passRecord = await store.getWalletPassBySerial('apple', serial, passTypeId);
    if (!passRecord) {
      return { status: 404, body: { error: 'Pass not found' } };
    }
    const authHeader = headerValue(headers, 'authorization');
    if (!store.verifyApplePassToken(authHeader, passRecord)) {
      return { status: 401, body: { error: 'Unauthorized' } };
    }

    const ifModSince = headerValue(headers, 'if-modified-since');
    if (ifModSince && passRecord.last_updated_tag) {
      const sinceMs = Date.parse(ifModSince);
      const tagMs = Date.parse(passRecord.last_updated_tag);
      if (Number.isFinite(sinceMs) && Number.isFinite(tagMs) && Math.floor(tagMs / 1000) <= Math.floor(sinceMs / 1000)) {
        return { status: 304, body: null };
      }
    }

    const ticketCtx = await store.findTicketForWallet({
      tenantSlug: passRecord.tenant_slug,
      ticketId: passRecord.ticket_id,
      requireSessionToken: false,
      memoryDb: memoryDb
    });
    if (!ticketCtx.ok) {
      return { status: ticketCtx.status || 404, body: { error: ticketCtx.error } };
    }

    const generated = apple.generatePkpassBuffer(ticketCtx.ticket, { config: appleConfig });
    const lastModDate = passRecord.last_updated_tag ? new Date(passRecord.last_updated_tag) : new Date();
    return {
      status: 200,
      isBinary: true,
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'attachment; filename="' + encodeURIComponent(ticketCtx.ticket.ticket_number || serial) + '.pkpass"',
        'Last-Modified': lastModDate.toUTCString(),
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      },
      body: generated.buffer
    };
  }

  return { status: 404, body: { error: 'Not found' } };
}

module.exports = {
  APNS_HOST: APNS_HOST,
  sendApnsPush: sendApnsPush,
  notifyAppleDevicesForTicket: notifyAppleDevicesForTicket,
  handleAppleWebService: handleAppleWebService
};
