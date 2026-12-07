'use strict';

const store = require('./store');
const google = require('./google');
const appleWebService = require('./apple-web-service');

let transportOverridesForTests = null;

function setTransportOverridesForTests(overrides) {
  transportOverridesForTests = overrides && typeof overrides === 'object' ? overrides : null;
}

function runWithWaitUntil(promise) {
  if (!promise || typeof promise.then !== 'function') return;
  const safePromise = promise.catch(function (err) {
    console.warn('[wallet/notify] background update error:', err && err.message ? err.message : err);
  });
  try {
    const { waitUntil } = require('@vercel/functions');
    if (typeof waitUntil === 'function') {
      waitUntil(safePromise);
    }
  } catch (_err) {
    /* Outside Vercel runtime context */
  }
}

async function updateWalletPassesForTicket(ticket, opts) {
  const options = opts || {};
  if (!ticket || !ticket.id || !ticket.tenant_slug) {
    return { ok: true, skipped: 'invalid_ticket' };
  }
  if (!store.isWalletFlagEnabled()) {
    return { ok: true, skipped: 'flag_disabled' };
  }

  try {
    const tenantSlug = String(ticket.tenant_slug).trim().toLowerCase();
    const entitled = await store.isTenantEntitled(tenantSlug, options.memoryDb);
    if (!entitled) {
      return { ok: true, skipped: 'addon_not_enabled' };
    }

    const passes = await store.listPassesForTicket(tenantSlug, ticket.id);
    if (!passes.length) {
      return { ok: true, skipped: 'no_issued_passes' };
    }

    const ticketCtx = await store.findTicketForWallet({
      tenantSlug: tenantSlug,
      ticketId: ticket.id,
      requireSessionToken: false,
      memoryDb: options.memoryDb
    });
    const snapshot = ticketCtx.ok
      ? ticketCtx.ticket
      : store.sanitizeTicketForWallet(ticket, { queueName: ticket.queue_name }, ticket.tenant_slug);

    const closed = store.isClosedStatus(snapshot.status);
    const closedAt = closed ? (snapshot.closed_at || new Date().toISOString()) : null;
    const summary = { ok: true, google: null, apple: null };

    const googlePass = passes.find(function (p) { return p.platform === 'google'; });
    if (googlePass) {
      await store.touchPassUpdateTag(tenantSlug, ticket.id, 'google', closedAt);
      try {
        const effectiveFetch = options.fetchImpl || (transportOverridesForTests && transportOverridesForTests.fetchImpl);
        const effectiveAuth = options.authClient || (transportOverridesForTests && transportOverridesForTests.authClient);
        summary.google = await google.patchOrInsertGenericObject(snapshot, {
          config: options.googleConfig,
          fetchImpl: effectiveFetch,
          authClient: effectiveAuth
        });
      } catch (err) {
        console.warn('[wallet/notify] Google Wallet update warning:', err.message);
        summary.google = { ok: false, error: err.message };
      }
    }

    const applePass = passes.find(function (p) { return p.platform === 'apple'; });
    if (applePass) {
      await store.touchPassUpdateTag(tenantSlug, ticket.id, 'apple', closedAt);
      try {
        const effectiveHttp2 = options.http2Impl || (transportOverridesForTests && transportOverridesForTests.http2Impl);
        summary.apple = await appleWebService.notifyAppleDevicesForTicket(
          tenantSlug,
          applePass.serial || ticket.id,
          applePass.pass_type_id,
          {
            config: options.appleConfig,
            http2Impl: effectiveHttp2,
            apnsHost: options.apnsHost
          }
        );
      } catch (err) {
        console.warn('[wallet/notify] Apple APNs update warning:', err.message);
        summary.apple = { ok: false, error: err.message };
      }
    }

    return summary;
  } catch (err) {
    console.warn('[wallet/notify] updateWalletPassesForTicket error:', err && err.message ? err.message : err);
    return { ok: false, error: err && err.message ? err.message : 'unknown' };
  }
}

function scheduleTicketWalletUpdate(ticket, opts) {
  if (!ticket || !store.isWalletFlagEnabled()) return;
  runWithWaitUntil(updateWalletPassesForTicket(ticket, opts));
}

async function updateWalletPassesForTickets(tickets, opts) {
  if (!Array.isArray(tickets) || !tickets.length) return [];
  if (!store.isWalletFlagEnabled()) return [];
  const results = [];
  for (let i = 0; i < tickets.length; i++) {
    results.push(await updateWalletPassesForTicket(tickets[i], opts));
  }
  return results;
}

async function syncExpiredWalletPasses(params) {
  const opts = params || {};
  if (!store.isWalletFlagEnabled()) {
    return { ok: true, skipped: 'flag_disabled', updated: 0 };
  }

  let updated = 0;
  try {
    if (opts.tenantSlug && Array.isArray(opts.expiredIds) && opts.expiredIds.length) {
      const slug = String(opts.tenantSlug).trim().toLowerCase();
      const db = opts.memoryDb;
      const tickets = (db && db.tickets && db.tickets[slug]) || [];
      for (let i = 0; i < opts.expiredIds.length; i++) {
        const tid = opts.expiredIds[i];
        let ticket = tickets.find(function (item) { return item && item.id === tid; });
        if (!ticket) {
          const found = await store.findTicketForWallet({
            tenantSlug: slug,
            ticketId: tid,
            requireSessionToken: false,
            memoryDb: db
          });
          if (found.ok) ticket = found.rawTicket;
        }
        if (ticket) {
          const res = await updateWalletPassesForTicket(ticket, opts);
          if (res && (res.google || res.apple)) updated += 1;
        }
      }
      return { ok: true, updated: updated };
    }

    const openPasses = await store.listOpenWalletPasses(opts.allTenants ? null : opts.tenantSlug);
    if (!openPasses.length) return { ok: true, updated: 0 };

    const seen = new Set();
    for (let i = 0; i < openPasses.length; i++) {
      const pass = openPasses[i];
      const key = pass.tenant_slug + ':' + pass.ticket_id;
      if (seen.has(key)) continue;
      seen.add(key);

      const found = await store.findTicketForWallet({
        tenantSlug: pass.tenant_slug,
        ticketId: pass.ticket_id,
        requireSessionToken: false,
        memoryDb: opts.memoryDb
      });
      if (found.ok && store.isClosedStatus(found.ticket.status)) {
        const res = await updateWalletPassesForTicket(found.rawTicket, opts);
        if (res && (res.google || res.apple)) updated += 1;
      }
    }
    return { ok: true, updated: updated };
  } catch (err) {
    console.warn('[wallet/notify] syncExpiredWalletPasses warning:', err.message);
    return { ok: false, updated: updated, error: err.message };
  }
}

function scheduleExpiredTicketsUpdate(tenantSlug, expiredIds, memoryDb, opts) {
  if (!store.isWalletFlagEnabled()) return;
  if (!Array.isArray(expiredIds) || !expiredIds.length) return;
  runWithWaitUntil(syncExpiredWalletPasses(Object.assign({}, opts || {}, {
    tenantSlug: tenantSlug,
    expiredIds: expiredIds,
    memoryDb: memoryDb
  })));
}

function scheduleExpiredTicketsSync(params) {
  if (!store.isWalletFlagEnabled()) return;
  runWithWaitUntil(syncExpiredWalletPasses(params));
}

module.exports = {
  setTransportOverridesForTests: setTransportOverridesForTests,
  runWithWaitUntil: runWithWaitUntil,
  updateWalletPassesForTicket: updateWalletPassesForTicket,
  updateWalletPassesForTickets: updateWalletPassesForTickets,
  scheduleTicketWalletUpdate: scheduleTicketWalletUpdate,
  syncExpiredWalletPasses: syncExpiredWalletPasses,
  scheduleExpiredTicketsUpdate: scheduleExpiredTicketsUpdate,
  scheduleExpiredTicketsSync: scheduleExpiredTicketsSync
};
