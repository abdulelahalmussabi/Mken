'use strict';

const { handleCors } = require('../_lib/cors');
const { isRateLimited } = require('../_lib/rate-limit');
const queueGuard = require('../_lib/queue-guard');
const queuePersist = require('../_lib/queue-persist');
const store = require('./store');
const google = require('./google');
const apple = require('./apple');
const appleWebService = require('./apple-web-service');

function normalizePathname(rawUrl) {
  const clean = String(rawUrl || '/').split('?')[0];
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

function queryParamsFrom(req) {
  const query = Object.assign({}, (req && req.query) || {});
  try {
    const parsed = new URL(String((req && req.url) || '/'), 'http://localhost');
    parsed.searchParams.forEach(function (val, key) {
      if (query[key] === undefined) query[key] = val;
    });
  } catch (_err) {
    /* ignore */
  }
  return query;
}

function enforceRateLimit(req, res, prefix, tenantSlug, ipLimit) {
  const ip = queueGuard.clientIp(req);
  const key = prefix + ':' + (tenantSlug || 'global') + ':' + (ip || 'no-ip');
  const limit = ip ? ipLimit : queuePersist.MISSING_IP_LIMIT;
  const rate = isRateLimited(key, limit, 60 * 1000, true);
  if (rate.limited) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
    }
    res.status(429).json({
      ok: false,
      error: 'تم تجاوز الحد المسموح للطلبات مؤقتاً. يرجى المحاولة بعد قليل.',
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec
    });
    return true;
  }
  return false;
}

async function walletHandler(req, res, deps) {
  const corsDone = await handleCors(req, res, 'GET,POST,DELETE,OPTIONS');
  if (corsDone) return;

  if (!store.isWalletFlagEnabled()) {
    return res.status(404).json({ ok: false, error: 'not_found', code: 'WALLET_DISABLED' });
  }

  const pathname = normalizePathname(req && req.url);
  const query = queryParamsFrom(req);
  const method = String((req && req.method) || 'GET').toUpperCase();
  const injected = deps || {};

  // 1. Apple Wallet Web Service Protocol: /api/v1/wallet/apple/v1/...
  if (pathname.indexOf('/api/v1/wallet/apple/v1/') === 0) {
    if (enforceRateLimit(req, res, 'wallet-apple-ws', 'apple', 60)) return;
    const subPath = pathname.slice('/api/v1/wallet/apple'.length);
    try {
      const result = await appleWebService.handleAppleWebService({
        method: method,
        subPath: subPath,
        query: query,
        headers: (req && req.headers) || {},
        body: (req && req.body) || {},
        appleConfig: injected.appleConfig || apple.loadAppleConfig({ req: req }),
        memoryDb: injected.memoryDb
      });

      if (result.headers && typeof res.setHeader === 'function') {
        Object.keys(result.headers).forEach(function (k) {
          res.setHeader(k, result.headers[k]);
        });
      }
      if (result.status === 204 || result.status === 304) {
        return res.status(result.status).end();
      }
      if (result.isBinary) {
        return res.status(result.status).end(result.body);
      }
      return res.status(result.status).json(result.body || { ok: true });
    } catch (err) {
      console.error('[wallet/apple-ws] error:', err);
      return res.status(500).json({ ok: false, error: err.message || 'Apple Wallet service error' });
    }
  }

  // 2. Public Pass Issuance Routes require tenant resolution + entitlement + session_token
  const isGoogleSave = method === 'GET' && pathname === '/api/v1/wallet/google/save';
  const isApplePass = method === 'GET' && pathname === '/api/v1/wallet/apple/pass';

  if (!isGoogleSave && !isApplePass) {
    return res.status(404).json({ ok: false, error: 'not_found' });
  }

  const resolved = queueGuard.resolveQueueTenant(req);
  if (resolved.error) {
    return res.status(resolved.status).json({
      ok: false,
      error: resolved.error,
      code: resolved.code
    });
  }
  const tenantSlug = resolved.slug;

  if (enforceRateLimit(req, res, isGoogleSave ? 'wallet-google-save' : 'wallet-apple-pass', tenantSlug, 20)) {
    return;
  }

  const entitled = await store.isTenantEntitled(tenantSlug, injected.memoryDb);
  if (!entitled) {
    return res.status(403).json({
      ok: false,
      error: 'خدمة بطاقات المحفظة الرقمية تتطلب تفعيل الباقة الإضافية للمنشأة.',
      code: 'ADDON_REQUIRED'
    });
  }

  const ticketId = String(query.ticket_id || '').trim();
  const sessionToken = String(query.session_token || query.token || '').trim();
  const ticketCtx = await store.findTicketForWallet({
    tenantSlug: tenantSlug,
    ticketId: ticketId,
    sessionToken: sessionToken,
    requireSessionToken: true,
    memoryDb: injected.memoryDb
  });
  if (!ticketCtx.ok) {
    return res.status(ticketCtx.status || 400).json({
      ok: false,
      error: ticketCtx.error,
      code: ticketCtx.code
    });
  }

  if (isGoogleSave) {
    try {
      const result = await google.createSaveLink(ticketCtx.ticket, {
        config: injected.googleConfig || google.loadGoogleConfig({ baseUrl: store.getWalletBaseUrl(req) }),
        syncRemote: Boolean(injected.syncRemote),
        fetchImpl: injected.fetchImpl,
        authClient: injected.authClient
      });
      return res.status(200).json({
        ok: true,
        saveUrl: result.saveUrl,
        objectId: result.objectId,
        classId: result.classId
      });
    } catch (err) {
      const isMissingCfg = /Missing Google Wallet/i.test(String(err.message || ''));
      console.error('[wallet/google-save] error:', err.message);
      return res.status(isMissingCfg ? 503 : 500).json({
        ok: false,
        error: isMissingCfg ? 'بيانات Google Wallet غير مكتملة على الخادم.' : 'تعذر إنشاء رابط Google Wallet.',
        code: isMissingCfg ? 'WALLET_NOT_CONFIGURED' : 'WALLET_ERROR'
      });
    }
  }

  // isApplePass
  try {
    const passRes = await apple.issueApplePass(ticketCtx.ticket, {
      config: injected.appleConfig || apple.loadAppleConfig({ req: req })
    });
    if (typeof res.setHeader === 'function') {
      res.setHeader('Content-Type', 'application/vnd.apple.pkpass');
      res.setHeader('Content-Disposition', 'attachment; filename="' + passRes.filename + '"');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    return res.status(200).end(passRes.buffer);
  } catch (err) {
    const isMissingCfg = /Missing Apple Wallet|WALLET_AUTH_SECRET/i.test(String(err.message || ''));
    console.error('[wallet/apple-pass] error:', err.message);
    return res.status(isMissingCfg ? 503 : 500).json({
      ok: false,
      error: isMissingCfg ? 'شهادات Apple Wallet غير مكتملة على الخادم.' : 'تعذر إنشاء بطاقة Apple Wallet.',
      code: isMissingCfg ? 'WALLET_NOT_CONFIGURED' : 'WALLET_ERROR'
    });
  }
}

module.exports = walletHandler;
