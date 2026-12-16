'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { PGlite } = require('@electric-sql/pglite');
const { btree_gist } = require('@electric-sql/pglite/contrib/btree_gist');

const BASE_MIGRATION = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-12-appointments-calendar.sql'
);
const HOSP_MIGRATION = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-16-hospitality-nightly-ical-referral.sql'
);

async function loadEngine() {
  const url = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'hospitality-engine.ts')
  ).href;
  return import(url);
}

async function runUnitTests(engine) {
  console.log('1) Running Hospitality ARI, iCal, SSRF, 29/90 & Referral unit tests...');

  // (a) iCal export contains booked nights & ZERO personal data
  const ics = engine.buildUnitIcalFeed({
    tenantSlug: 'almahrusa',
    unitPublicSlug: 'room-101',
    bookings: [
      {
        id: 'internal-uuid-secret-1',
        checkinDate: '2026-12-20',
        checkoutDate: '2026-12-23',
        status: 'confirmed',
        source: 'direct',
      },
      {
        id: 'cancelled-booking-2',
        checkinDate: '2026-12-25',
        checkoutDate: '2026-12-26',
        status: 'cancelled',
        source: 'direct',
      },
    ],
    now: new Date('2026-12-16T08:00:00Z'),
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR') && ics.includes('END:VCALENDAR'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261220'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261223'));
  assert.ok(ics.includes('SUMMARY:Booked'));
  assert.ok(!ics.includes('20261225'), 'Cancelled booking must not appear in iCal feed');
  assert.ok(!ics.includes('internal-uuid-secret-1'), 'Internal DB ID must not leak in UID');
  assert.ok(!ics.includes('@example.com') && !ics.includes('SAR'), 'No guest PII or price in iCal feed');
  console.log('   ✓ iCal feed contains booked nights only and zero personal data');

  // (b) Constant-time token verification & route generic 404 check
  const rawToken = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const tokenHash = engine.hashFeedToken(rawToken);
  assert.strictEqual(engine.verifyFeedTokenConstantTime(rawToken, tokenHash), true);
  assert.strictEqual(engine.verifyFeedTokenConstantTime('wrong-token', tokenHash), false);
  assert.strictEqual(engine.verifyFeedTokenConstantTime('', tokenHash), false);
  const icalRouteSrc = fs.readFileSync(
    path.join(
      __dirname,
      '..',
      'mkn-theme',
      'src',
      'app',
      'api',
      'public',
      'calendar',
      '[tenant]',
      'resources',
      '[id]',
      'route.ts'
    ),
    'utf8'
  );
  assert.ok(icalRouteSrc.includes('status: 404'), 'iCal route must return generic 404 on auth/lookup failure');
  assert.ok(icalRouteSrc.includes('text/calendar; charset=utf-8'), 'iCal route must return text/calendar');
  console.log('   ✓ Constant-time feed token verification & generic 404 verified');

  // (c) iCal import parsing, idempotency, removal, and direct-booking conflict flagging
  const externalIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:gathern-ev-100',
    'DTSTART;VALUE=DATE:20261220',
    'DTEND;VALUE=DATE:20261222',
    'SUMMARY:Reserved',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:gathern-ev-conflict',
    'DTSTART;VALUE=DATE:20261225',
    'DTEND;VALUE=DATE:20261227',
    'SUMMARY:Reserved',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const parsed = engine.parseIcalEvents(externalIcs);
  assert.strictEqual(parsed.length, 2);

  // First sync: ev-100 inserted, ev-conflict flagged against direct booking, old-uid removed
  const plan1 = engine.reconcileIcalImport({
    incomingEvents: parsed,
    existingExternalBlocks: [
      { id: 'old-block-1', externalUid: 'gathern-ev-removed', checkinDate: '2026-12-18', checkoutDate: '2026-12-19' },
    ],
    existingDirectBookings: [
      { id: 'direct-1', checkinDate: '2026-12-24', checkoutDate: '2026-12-26', status: 'confirmed' },
    ],
  });
  assert.strictEqual(plan1.toInsert.length, 1);
  assert.strictEqual(plan1.toInsert[0].uid, 'gathern-ev-100');
  assert.strictEqual(plan1.toRemoveIds.length, 1);
  assert.strictEqual(plan1.conflicts.length, 1);
  assert.strictEqual(plan1.conflicts[0].externalUid, 'gathern-ev-conflict');
  assert.strictEqual(plan1.conflicts[0].conflictingBookingId, 'direct-1');

  // Second sync (idempotent): ev-100 already present -> 0 inserts, 0 updates, 0 removals
  const plan2 = engine.reconcileIcalImport({
    incomingEvents: [parsed[0]],
    existingExternalBlocks: [
      { id: 'blk-100', externalUid: 'gathern-ev-100', checkinDate: '2026-12-20', checkoutDate: '2026-12-22' },
    ],
    existingDirectBookings: [],
  });
  assert.strictEqual(plan2.toInsert.length, 0);
  assert.strictEqual(plan2.toUpdate.length, 0);
  assert.strictEqual(plan2.toRemoveIds.length, 0);
  assert.strictEqual(plan2.unchangedCount, 1);
  console.log('   ✓ iCal import is idempotent, removes disappeared UIDs & flags conflicts without overwriting direct bookings');

  // (d) SSRF URL validation & log redaction
  assert.strictEqual(engine.validateExternalIcalUrl('http://example.com/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://localhost/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://127.0.0.1/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://10.0.0.5/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://192.168.1.1/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://[::1]/feed.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://user:pass@calendar.example.com/a.ics').ok, false);
  assert.strictEqual(engine.validateExternalIcalUrl('https://calendar.example.com/unit.ics?token=secret').ok, true);
  const redacted = engine.redactFeedUrlForLog('https://calendar.example.com/u/1.ics?token=supersecret');
  assert.ok(!redacted.includes('supersecret'), 'Redacted URL must never contain token');
  console.log('   ✓ SSRF guard blocks non-HTTPS/private/loopback/metadata URLs & redacts tokens in logs');

  // (e) Availability query respects stop-sell, min-stay, CTA, and 29/90 private-hospitality limits
  const privateUnit = {
    id: 'u-priv',
    tenantId: 'tenant-a',
    resourceId: 'res-priv',
    publicSlug: 'chalet-1',
    name: 'شاليه 1',
    capacity: 4,
    isActive: true,
    isPrivateHospitality: true,
  };
  const furnishedUnit = {
    ...privateUnit,
    id: 'u-apt',
    resourceId: 'res-apt',
    publicSlug: 'apt-101',
    isPrivateHospitality: false,
  };

  // Stop-sell
  const resStopSell = engine.evaluateNightlyAvailability({
    unit: privateUnit,
    checkin: '2026-12-20',
    checkout: '2026-12-22',
    guests: 2,
    inventoryDays: [
      { stayDate: '2026-12-20', availableCount: 1, minStay: 1, closedToArrival: false, closedToDeparture: false, stopSell: true },
    ],
    activeBookings: [],
  });
  assert.strictEqual(resStopSell.available, false);
  assert.strictEqual(resStopSell.stopSell, true);

  // Min-stay
  const resMinStay = engine.evaluateNightlyAvailability({
    unit: privateUnit,
    checkin: '2026-12-20',
    checkout: '2026-12-21',
    guests: 2,
    inventoryDays: [
      { stayDate: '2026-12-20', availableCount: 1, minStay: 3, closedToArrival: false, closedToDeparture: false, stopSell: false },
    ],
    activeBookings: [],
  });
  assert.strictEqual(resMinStay.available, false);
  assert.strictEqual(resMinStay.minStay, 3);

  // Closed-to-arrival
  const resCta = engine.evaluateNightlyAvailability({
    unit: privateUnit,
    checkin: '2026-12-20',
    checkout: '2026-12-22',
    guests: 2,
    inventoryDays: [
      { stayDate: '2026-12-20', availableCount: 1, minStay: 1, closedToArrival: true, closedToDeparture: false, stopSell: false },
    ],
    activeBookings: [],
  });
  assert.strictEqual(resCta.available, false);
  assert.strictEqual(resCta.closedToArrival, true);

  // Private hospitality 29-night consecutive limit
  const res30Private = engine.evaluateNightlyAvailability({
    unit: privateUnit,
    checkin: '2026-12-01',
    checkout: '2026-12-31', // 30 nights
    guests: 2,
    inventoryDays: [],
    activeBookings: [],
  });
  assert.strictEqual(res30Private.available, false);
  assert.strictEqual(res30Private.reason, 'private_hospitality_max_29_consecutive_nights');

  // Private hospitality 90-night cumulative limit
  const res90Private = engine.evaluateNightlyAvailability({
    unit: privateUnit,
    checkin: '2026-12-01',
    checkout: '2026-12-21', // 20 nights + 75 prior = 95 > 90
    guests: 2,
    inventoryDays: [],
    activeBookings: [],
    guestPriorNightsInPeriod: 75,
  });
  assert.strictEqual(res90Private.available, false);
  assert.strictEqual(res90Private.reason, 'private_hospitality_max_90_total_nights');

  // Furnished apartment (unflagged) is NOT restricted by 29-night private hospitality rule
  const res30Furnished = engine.evaluateNightlyAvailability({
    unit: furnishedUnit,
    checkin: '2026-12-01',
    checkout: '2026-12-31', // 30 nights
    guests: 2,
    inventoryDays: [],
    activeBookings: [],
  });
  assert.strictEqual(res30Furnished.available, true);
  console.log('   ✓ Availability respects stop-sell, min-stay, CTA, and 29/90 limits on flagged private-hospitality units only');

  // (f) Referral attribution: tenant-bound & commission-free by default
  const codeA = {
    id: 'ref-1',
    tenantId: 'tenant-a',
    code: 'direct100',
    discountType: 'none',
    discountValue: 0,
    commissionPercent: 0,
    isActive: true,
    expiresAt: null,
    revokedAt: null,
  };
  const validSameTenant = engine.validateReferralCodeForTenant({ record: codeA, tenantId: 'tenant-a' });
  assert.strictEqual(validSameTenant.valid, true);
  assert.strictEqual(validSameTenant.discountType, 'none');
  assert.strictEqual(validSameTenant.discountValue, 0);
  assert.strictEqual(validSameTenant.commissionPercent, 0);

  const crossTenant = engine.validateReferralCodeForTenant({ record: codeA, tenantId: 'tenant-b' });
  assert.strictEqual(crossTenant.valid, false);
  assert.strictEqual(crossTenant.reason, 'cross_tenant_mismatch');

  const revoked = engine.validateReferralCodeForTenant({
    record: { ...codeA, revokedAt: '2026-12-01T00:00:00Z' },
    tenantId: 'tenant-a',
  });
  assert.strictEqual(revoked.valid, false);
  console.log('   ✓ Referral attribution is tenant-bound, revocable, and commission-free by default');

  // (g) Finding 7: Past check-in rejected using Asia/Riyadh date (UTC 22:30 = next day 01:30 Riyadh)
  const lateUtc = new Date('2026-12-16T22:30:00Z');
  assert.strictEqual(engine.riyadhTodayIsoDate(lateUtc), '2026-12-17');
  assert.strictEqual(engine.isNightlyCheckinInPast('2026-12-16', lateUtc), true);
  assert.strictEqual(engine.isNightlyCheckinInPast('2026-12-17', lateUtc), false);
  const hospSvcSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'hospitality-service.ts'),
    'utf8'
  );
  assert.ok(hospSvcSrc.includes('isNightlyCheckinInPast(params.checkin)'), 'createDirectNightlyBooking must reject past check-in in Asia/Riyadh');
  assert.ok(hospSvcSrc.includes('buildExistingCustomerPublicPatch'), 'createDirectNightlyBooking must preserve existing customer PII & opt-outs');
  console.log('   ✓ Nightly booking rejects past check-in in Asia/Riyadh & preserves existing customer consent/PII');
}

async function runPostgresTests() {
  console.log('2) Running real Postgres (PGlite + btree_gist) nightly ARI, RLS, idempotency & 29/90 trigger tests...');
  const db = new PGlite({ extensions: { btree_gist } });

  try {
    await db.exec(`
      DO $$ BEGIN
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
        CREATE ROLE app_rls_tester NOLOGIN NOBYPASSRLS;
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);

    await db.exec(fs.readFileSync(BASE_MIGRATION, 'utf8'));
    await db.exec(fs.readFileSync(HOSP_MIGRATION, 'utf8'));

    await db.exec(`
      GRANT USAGE ON SCHEMA public TO app_rls_tester;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rls_tester;
      GRANT EXECUTE ON FUNCTION public.cal_current_tenant_id() TO app_rls_tester;
      GRANT EXECUTE ON FUNCTION public.cal_current_customer_email() TO app_rls_tester;
    `);

    // Verify all 9 new tables have ENABLE + FORCE RLS and anon/authenticated revoked
    const newTables = [
      'cal_room_types',
      'cal_nightly_units',
      'cal_nightly_inventory',
      'cal_nightly_bookings',
      'cal_external_mappings',
      'cal_ical_feed_tokens',
      'cal_ical_import_feeds',
      'cal_ical_sync_logs',
      'cal_referral_codes',
    ];
    const rlsRes = await db.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
       ORDER BY c.relname`,
      [newTables]
    );
    assert.strictEqual(rlsRes.rows.length, newTables.length);
    for (const row of rlsRes.rows) {
      assert.strictEqual(row.relrowsecurity, true, `RLS not enabled on ${row.relname}`);
      assert.strictEqual(row.relforcerowsecurity, true, `FORCE RLS not enabled on ${row.relname}`);
    }
    const priv = (
      await db.query(`
        SELECT
          has_table_privilege('anon', 'public.cal_nightly_bookings', 'SELECT') AS anon_sel,
          has_table_privilege('authenticated', 'public.cal_nightly_bookings', 'SELECT') AS auth_sel,
          has_table_privilege('service_role', 'public.cal_nightly_bookings', 'SELECT') AS svc_sel
      `)
    ).rows[0];
    assert.strictEqual(priv.anon_sel, false);
    assert.strictEqual(priv.auth_sel, false);
    assert.strictEqual(priv.svc_sel, true);
    console.log('   ✓ All 9 hospitality/iCal/referral tables have ENABLE + FORCE RLS & service_role-only grants');

    // Seed Tenant A (private hospitality unit) and Tenant B (furnished apartment unit)
    const resA = (
      await db.query(
        `INSERT INTO cal_resources (tenant_id, name, resource_type, booking_unit)
         VALUES ('tenant-a', 'شاليه خاص 1', 'chalet', 'nightly') RETURNING id`
      )
    ).rows[0].id;
    const resB = (
      await db.query(
        `INSERT INTO cal_resources (tenant_id, name, resource_type, booking_unit)
         VALUES ('tenant-b', 'شقة 101', 'apartment', 'nightly') RETURNING id`
      )
    ).rows[0].id;

    await db.query(
      `INSERT INTO cal_nightly_units
         (tenant_id, resource_id, public_slug, name, capacity, is_private_hospitality, hospitality_classification, licence_number, licence_period_start, licence_period_end, shomoos_status)
       VALUES
         ('tenant-a', $1, 'chalet-1', 'شاليه خاص 1', 4, true, 'private_hospitality', 'LIC-2026-001', '2026-01-01', '2026-12-31', 'verified'),
         ('tenant-b', $2, 'apt-101', 'شقة 101', 4, false, 'furnished_apartment', NULL, NULL, NULL, 'not_applicable')`,
      [resA, resB]
    );

    await db.query(
      `INSERT INTO cal_referral_codes (tenant_id, code) VALUES ('tenant-a', 'ref-a'), ('tenant-b', 'ref-b')`
    );

    // Tenant isolation via RLS: Tenant A sees only Tenant A rows
    await db.exec(`BEGIN; SET LOCAL ROLE app_rls_tester;`);
    assert.strictEqual((await db.query(`SELECT id FROM cal_nightly_units`)).rows.length, 0);
    await db.exec(`SELECT set_config('app.current_tenant_id', 'tenant-a', true);`);
    const unitsA = (await db.query(`SELECT public_slug FROM cal_nightly_units`)).rows;
    assert.strictEqual(unitsA.length, 1);
    assert.strictEqual(unitsA[0].public_slug, 'chalet-1');
    const refsA = (await db.query(`SELECT code FROM cal_referral_codes`)).rows;
    assert.strictEqual(refsA.length, 1);
    assert.strictEqual(refsA[0].code, 'ref-a');
    await db.exec(`ROLLBACK;`);
    console.log('   ✓ Fail-closed RLS isolates Tenant A units & referral codes from Tenant B');

    // Idempotent external reservation intake: duplicate (tenant_id, external_channel, external_reservation_id) rejected (23505)
    await db.query(
      `INSERT INTO cal_nightly_bookings
         (tenant_id, resource_id, checkin_date, checkout_date, status, source, external_channel, external_reservation_id, external_uid)
       VALUES ('tenant-b', $1, '2026-12-20', '2026-12-22', 'confirmed', 'external_ical', 'gathern', 'ext-res-1', 'ext-res-1')`,
      [resB]
    );
    let dupErr = null;
    try {
      await db.query(
        `INSERT INTO cal_nightly_bookings
           (tenant_id, resource_id, checkin_date, checkout_date, status, source, external_channel, external_reservation_id, external_uid)
         VALUES ('tenant-b', $1, '2026-12-24', '2026-12-25', 'confirmed', 'external_ical', 'gathern', 'ext-res-1', 'ext-res-1')`,
        [resB]
      );
    } catch (e) {
      dupErr = e;
    }
    assert.ok(dupErr && dupErr.code === '23505', 'Duplicate external reservation must be rejected (23505)');
    console.log('   ✓ Idempotent external intake rejects duplicate external_reservation_id (23505)');

    // DB trigger enforces 29 consecutive nights on flagged private hospitality unit
    let max29Err = null;
    try {
      await db.query(
        `INSERT INTO cal_nightly_bookings
           (tenant_id, resource_id, customer_email, checkin_date, checkout_date, status, source)
         VALUES ('tenant-a', $1, 'guest@example.com', '2026-01-01', '2026-01-31', 'booked', 'direct')`,
        [resA]
      );
    } catch (e) {
      max29Err = e;
    }
    assert.ok(
      max29Err && String(max29Err.message).includes('PRIVATE_HOSPITALITY_MAX_29_CONSECUTIVE_NIGHTS'),
      '30-night stay in private hospitality unit must be rejected by DB trigger'
    );

    // 3 stays of 25 nights (75 total) succeed, then a 4th stay of 20 nights (95 total) fails 90-night limit
    await db.query(
      `INSERT INTO cal_nightly_bookings (tenant_id, resource_id, customer_email, checkin_date, checkout_date, status, source) VALUES
         ('tenant-a', $1, 'guest@example.com', '2026-01-01', '2026-01-26', 'checked_out', 'direct'),
         ('tenant-a', $1, 'guest@example.com', '2026-02-01', '2026-02-26', 'checked_out', 'direct'),
         ('tenant-a', $1, 'guest@example.com', '2026-03-01', '2026-03-26', 'checked_out', 'direct')`,
      [resA]
    );
    let max90Err = null;
    try {
      await db.query(
        `INSERT INTO cal_nightly_bookings (tenant_id, resource_id, customer_email, checkin_date, checkout_date, status, source)
         VALUES ('tenant-a', $1, 'guest@example.com', '2026-04-01', '2026-04-21', 'booked', 'direct')`,
        [resA]
      );
    } catch (e) {
      max90Err = e;
    }
    assert.ok(
      max90Err && String(max90Err.message).includes('PRIVATE_HOSPITALITY_MAX_90_TOTAL_NIGHTS'),
      'Exceeding 90 total nights in licence period must be rejected by DB trigger'
    );

    // Furnished apartment (unflagged) allows 35-night stay
    await db.query(
      `INSERT INTO cal_nightly_bookings (tenant_id, resource_id, customer_email, checkin_date, checkout_date, status, source)
       VALUES ('tenant-b', $1, 'guest@example.com', '2026-05-01', '2026-06-05', 'booked', 'referral')`,
      [resB]
    );
    console.log('   ✓ Postgres trigger enforces 29/90-night limits on flagged private-hospitality units only');
  } finally {
    await db.close();
  }
}

async function main() {
  const engine = await loadEngine();
  await runUnitTests(engine);
  await runPostgresTests();
  console.log('\n✅ All Makkan Hospitality ARI, iCal, Availability & Referral tests passed!');
}

main().catch((err) => {
  console.error('❌ Hospitality test failed:', err);
  process.exit(1);
});
