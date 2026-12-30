'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { PGlite } = require('@electric-sql/pglite');
const { btree_gist } = require('@electric-sql/pglite/contrib/btree_gist');

const MIGRATIONS = [
  '2026-12-12-appointments-calendar.sql',
  '2026-12-16-calendar-no-staff-overlap.sql',
  '2026-12-16-hospitality-nightly-ical-referral.sql',
  '2026-12-16-nightly-lodging-licensing.sql',
  '2026-12-19-booking-conflict-proof-hardening.sql',
].map((name) => path.join(__dirname, '..', 'db', 'migrations', name));

async function loadCalendarEngine() {
  return import(
    pathToFileURL(path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'engine.ts')).href
  );
}

async function loadHospitalityEngine() {
  return import(
    pathToFileURL(
      path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'hospitality-engine.ts')
    ).href
  );
}

async function createDbWithMigrations() {
  const db = new PGlite({ extensions: { btree_gist } });
  for (const file of MIGRATIONS) {
    const sql = fs.readFileSync(file, 'utf8');
    await db.exec(sql);
  }
  return db;
}

async function runAvailabilityTests(calEngine, hospEngine) {
  console.log('1) Availability engine: hours, breaks, buffers, Ramadan/seasonal, closures, nightly vs hourly...');

  const service = {
    id: 'svc-1',
    tenantId: 'salon-a',
    name: 'جلسة عناية',
    category: 'salon',
    durationMinutes: 60,
    bufferMinutes: 15,
    price: 0,
    depositAmount: 0,
    cancellationPolicy: 'refundable',
    partialRefundPercent: 50,
    currency: 'SAR',
    staffRequired: true,
    resourceTypeRequired: 'room',
    isActive: true,
  };

  const workingHoursWithBreak = {
    sunday: {
      shifts: [{ start: '09:00', end: '15:00' }],
      breaks: [{ start: '12:00', end: '13:00' }],
    },
  };

  const staff = {
    id: 'st-1',
    tenantId: 'salon-a',
    name: 'أحمد',
    role: 'specialist',
    color: '#0ea5e9',
    workingHours: workingHoursWithBreak,
    commissionRate: 0,
    serviceIds: ['svc-1'],
    isActive: true,
  };

  const roomSlot = {
    id: 'rm-1',
    tenantId: 'salon-a',
    name: 'غرفة 1',
    resourceType: 'room',
    bookingUnit: 'slot',
    capacity: 1,
    isActive: true,
  };

  const roomNightly = {
    id: 'rm-nightly',
    tenantId: 'salon-a',
    name: 'جناح ليلي',
    resourceType: 'room',
    bookingUnit: 'nightly',
    capacity: 2,
    isActive: true,
  };

  // Explicit break (12:00-13:00) must exclude 11:30 and 12:00 starts for 60-min service, and ignore nightly resource
  const slots = calEngine.computeAvailableSlots({
    date: '2026-12-20', // Sunday
    service,
    branchWorkingHours: workingHoursWithBreak,
    staffList: [staff],
    resources: [roomSlot, roomNightly],
    specialHours: [],
    existingAppointments: [],
    activeSlotHolds: [],
    slotStepMinutes: 30,
    now: new Date('2026-12-20T04:00:00Z'),
  });
  const times = slots.map((s) => s.time);
  assert.ok(times.includes('09:00') && times.includes('11:00'));
  assert.ok(!times.includes('11:30'), 'Service crossing into break must be excluded');
  assert.ok(!times.includes('12:00'), 'Break start must be excluded');
  assert.ok(!times.includes('12:30'), 'Mid-break must be excluded');
  assert.ok(times.includes('13:00'), 'Post-break slot must be available');
  assert.ok(slots.every((s) => s.resourceId === 'rm-1'), 'Nightly resource must never be picked for slot booking');

  // Seasonal / Ramadan overnight shift + break
  const ramadanSlots = calEngine.computeAvailableSlots({
    date: '2026-12-20',
    service: { ...service, durationMinutes: 60, bufferMinutes: 0 },
    branchWorkingHours: workingHoursWithBreak,
    staffList: [staff],
    resources: [roomSlot],
    specialHours: [
      {
        id: 'sh-ramadan',
        tenantId: 'salon-a',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-20',
        isClosed: false,
        shifts: [{ start: '21:00', end: '02:00' }],
        breaks: [{ start: '23:00', end: '23:30' }],
        kind: 'ramadan',
      },
    ],
    existingAppointments: [],
    activeSlotHolds: [],
    slotStepMinutes: 30,
    now: new Date('2026-12-20T04:00:00Z'),
  });
  const ramadanTimes = ramadanSlots.map((s) => s.time);
  assert.ok(ramadanTimes.includes('21:00') && ramadanTimes.includes('00:00') && ramadanTimes.includes('01:00'));
  assert.ok(!ramadanTimes.includes('22:30') && !ramadanTimes.includes('23:00'));

  // Holiday closure blocks BOTH hourly/slot AND nightly hospitality availability via shared helper
  const holidaySpecialHours = [
    {
      id: 'sh-eid',
      tenantId: 'salon-a',
      resourceId: 'rm-nightly',
      dateFrom: '2026-12-22',
      dateTo: '2026-12-23',
      isClosed: true,
      shifts: [],
      kind: 'holiday',
    },
  ];
  assert.strictEqual(
    calEngine.isDateBlockedBySpecialHours('2026-12-22', holidaySpecialHours, { resourceId: 'rm-nightly' }),
    true
  );
  assert.strictEqual(
    calEngine.isDateBlockedBySpecialHours('2026-12-24', holidaySpecialHours, { resourceId: 'rm-nightly' }),
    false
  );

  const nightlyClosed = hospEngine.evaluateNightlyAvailability({
    unit: {
      id: 'u-1',
      tenantId: 'salon-a',
      resourceId: 'rm-nightly',
      publicSlug: 'suite-1',
      name: 'جناح 1',
      capacity: 2,
      isActive: true,
      isPrivateHospitality: false,
      lodgingType: 'hotel',
    },
    checkin: '2026-12-21',
    checkout: '2026-12-24',
    guests: 2,
    inventoryDays: [],
    activeBookings: [],
    closedDates: ['2026-12-22'],
  });
  assert.strictEqual(nightlyClosed.available, false);
  assert.strictEqual(nightlyClosed.reason, 'holiday_or_closure');

  // Hold token validation
  const now = new Date('2026-12-20T06:00:00Z');
  const validHold = {
    id: 'h1',
    tenantId: 'salon-a',
    staffId: 'st-1',
    resourceId: 'rm-1',
    startAt: '2026-12-20T07:00:00.000Z',
    endAt: '2026-12-20T08:00:00.000Z',
    bufferEndAt: '2026-12-20T08:15:00.000Z',
    holdToken: 'tok-valid',
    expiresAt: '2026-12-20T06:05:00.000Z',
    releasedAt: null,
  };
  assert.strictEqual(
    calEngine.validateSlotHoldForBooking(validHold, {
      tenantId: 'salon-a',
      startAt: '2026-12-20T07:00:00.000Z',
      staffId: 'st-1',
      resourceId: 'rm-1',
    }, now).ok,
    true
  );
  assert.strictEqual(
    calEngine.validateSlotHoldForBooking({ ...validHold, expiresAt: '2026-12-20T05:59:00.000Z' }, {
      tenantId: 'salon-a',
      startAt: '2026-12-20T07:00:00.000Z',
    }, now).ok,
    false
  );
  assert.strictEqual(
    calEngine.validateSlotHoldForBooking(validHold, {
      tenantId: 'salon-b',
      startAt: '2026-12-20T07:00:00.000Z',
    }, now).ok,
    false
  );
  console.log('   ✓ Hours, breaks, buffers, Ramadan/seasonal, closures, nightly vs hourly, and hold validation passed');
}

async function runPostgresConcurrencyAndIsolationTests() {
  console.log('2) Postgres (PGlite) concurrency, slot hold expiry, idempotency, edit/cancel, RLS, reminders, iCal...');
  const db = await createDbWithMigrations();

  // Seed Tenant A and Tenant B
  const setupTenant = async (tid) => {
    await db.exec(`SET app.current_tenant_id = '${tid}'; RESET app.current_customer_email;`);
    const br = await db.query(
      `INSERT INTO public.cal_branches (tenant_id, name, is_default) VALUES ($1, 'الفرع الرئيسي', true) RETURNING id`,
      [tid]
    );
    const st = await db.query(
      `INSERT INTO public.cal_staff (tenant_id, branch_id, name) VALUES ($1, $2, 'مختص 1') RETURNING id`,
      [tid, br.rows[0].id]
    );
    const rm = await db.query(
      `INSERT INTO public.cal_resources (tenant_id, branch_id, name, resource_type, booking_unit) VALUES ($1, $2, 'غرفة 1', 'room', 'slot') RETURNING id`,
      [tid, br.rows[0].id]
    );
    const nrm = await db.query(
      `INSERT INTO public.cal_resources (tenant_id, branch_id, name, resource_type, booking_unit) VALUES ($1, $2, 'وحدة ليلية 1', 'suite', 'nightly') RETURNING id`,
      [tid, br.rows[0].id]
    );
    const svc = await db.query(
      `INSERT INTO public.cal_services (tenant_id, name, duration_minutes, buffer_minutes) VALUES ($1, 'خدمة', 60, 15) RETURNING id`,
      [tid]
    );
    const c1 = await db.query(
      `INSERT INTO public.cal_customers (tenant_id, email, name, phone, whatsapp_opt_in) VALUES ($1, 'alice@example.com', 'أليس', '966501111111', true) RETURNING id`,
      [tid]
    );
    const c2 = await db.query(
      `INSERT INTO public.cal_customers (tenant_id, email, name, phone, whatsapp_opt_in) VALUES ($1, 'bob@example.com', 'بوب', '966502222222', true) RETURNING id`,
      [tid]
    );
    return {
      branchId: br.rows[0].id,
      staffId: st.rows[0].id,
      resourceId: rm.rows[0].id,
      nightlyResId: nrm.rows[0].id,
      serviceId: svc.rows[0].id,
      aliceId: c1.rows[0].id,
      bobId: c2.rows[0].id,
    };
  };

  const a = await setupTenant('tenant-a');
  const b = await setupTenant('tenant-b');

  await db.exec(`SET app.current_tenant_id = 'tenant-a'; RESET app.current_customer_email;`);

  // (a) Concurrent slot holds -> strictly 1 succeeds
  const holdAttempts = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) =>
      db.query(
        `SELECT * FROM public.cal_acquire_slot_hold($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          'tenant-a',
          a.branchId,
          a.staffId,
          a.resourceId,
          a.serviceId,
          '2026-12-22T07:00:00Z',
          '2026-12-22T08:00:00Z',
          '2026-12-22T08:15:00Z',
          `hold-tok-${i}`,
          new Date(Date.now() + 300_000).toISOString(),
        ]
      )
    )
  );
  const holdWins = holdAttempts.filter((r) => r.status === 'fulfilled');
  const holdFails = holdAttempts.filter((r) => r.status === 'rejected');
  assert.strictEqual(holdWins.length, 1, 'Exactly 1 concurrent slot hold must succeed');
  assert.strictEqual(holdFails.length, 5, 'All other concurrent slot holds must be rejected');

  // (b) Expired slot hold is automatically released and allows a new hold
  await db.query(
    `UPDATE public.cal_slot_holds SET expires_at = now() - interval '1 minute' WHERE tenant_id = 'tenant-a'`
  );
  const holdAfterExpiry = await db.query(
    `SELECT * FROM public.cal_acquire_slot_hold($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      'tenant-a',
      a.branchId,
      a.staffId,
      a.resourceId,
      a.serviceId,
      '2026-12-22T07:00:00Z',
      '2026-12-22T08:00:00Z',
      '2026-12-22T08:15:00Z',
      'hold-tok-after-expiry',
      new Date(Date.now() + 300_000).toISOString(),
    ]
  );
  assert.strictEqual(holdAfterExpiry.rows.length, 1, 'Expired hold must stop blocking new holds');
  console.log('   ✓ Concurrent slot holds (1 winner / 5 rejected) & hold expiry auto-release passed');

  // (c) Concurrent double-booking for same staff -> strictly 1 succeeds
  const staffRace = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      db.query(
        `INSERT INTO public.cal_appointments
          (tenant_id, branch_id, staff_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'booked', 'customer')
         RETURNING id`,
        [
          'tenant-a',
          a.branchId,
          a.staffId,
          a.serviceId,
          i % 2 === 0 ? a.aliceId : a.bobId,
          i % 2 === 0 ? 'alice@example.com' : 'bob@example.com',
          '2026-12-22T09:00:00Z',
          '2026-12-22T10:00:00Z',
          '2026-12-22T10:15:00Z',
        ]
      )
    )
  );
  const staffWins = staffRace.filter((r) => r.status === 'fulfilled');
  assert.strictEqual(staffWins.length, 1, 'Exactly 1 concurrent staff booking must succeed');
  const winningApptId = staffWins[0].value.rows[0].id;

  // (d) Concurrent double-booking for unassigned slot -> strictly 1 succeeds
  const unassignedRace = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      db.query(
        `INSERT INTO public.cal_appointments
          (tenant_id, branch_id, staff_id, resource_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source)
         VALUES ($1, $2, NULL, NULL, $3, $4, 'alice@example.com', $5, $6, $7, 'booked', 'customer')`,
        [
          'tenant-a',
          a.branchId,
          a.serviceId,
          a.aliceId,
          '2026-12-22T11:00:00Z',
          '2026-12-22T12:00:00Z',
          '2026-12-22T12:15:00Z',
        ]
      )
    )
  );
  assert.strictEqual(
    unassignedRace.filter((r) => r.status === 'fulfilled').length,
    1,
    'Exactly 1 concurrent unassigned booking must succeed'
  );
  console.log('   ✓ Concurrent double-booking prevention (staff + unassigned) passed');

  // (e) Idempotency key uniqueness per tenant (same key rejected in same tenant, allowed in tenant-b)
  await db.query(
    `INSERT INTO public.cal_appointments
      (tenant_id, branch_id, staff_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source, idempotency_key)
     VALUES ('tenant-a', $1, $2, $3, $4, 'alice@example.com', '2026-12-23T09:00:00Z', '2026-12-23T10:00:00Z', '2026-12-23T10:15:00Z', 'booked', 'customer', 'idem-key-0001')`,
    [a.branchId, a.staffId, a.serviceId, a.aliceId]
  );
  let dupIdemFailed = false;
  try {
    await db.query(
      `INSERT INTO public.cal_appointments
        (tenant_id, branch_id, staff_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source, idempotency_key)
       VALUES ('tenant-a', $1, $2, $3, $4, 'alice@example.com', '2026-12-23T13:00:00Z', '2026-12-23T14:00:00Z', '2026-12-23T14:15:00Z', 'booked', 'customer', 'idem-key-0001')`,
      [a.branchId, a.staffId, a.serviceId, a.aliceId]
    );
  } catch (err) {
    dupIdemFailed = err.code === '23505';
  }
  assert.strictEqual(dupIdemFailed, true, 'Duplicate idempotency_key in same tenant must fail with 23505');

  await db.exec(`SET app.current_tenant_id = 'tenant-b';`);
  await db.query(
    `INSERT INTO public.cal_appointments
      (tenant_id, branch_id, staff_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source, idempotency_key)
     VALUES ('tenant-b', $1, $2, $3, $4, 'alice@example.com', '2026-12-23T09:00:00Z', '2026-12-23T10:00:00Z', '2026-12-23T10:15:00Z', 'booked', 'customer', 'idem-key-0001')`,
    [b.branchId, b.staffId, b.serviceId, b.aliceId]
  );
  console.log('   ✓ Per-tenant idempotency key isolation passed');

  // (f) Cancel releases slot immediately & writes audit log; reschedule conflict rejected
  await db.exec(`SET app.current_tenant_id = 'tenant-a';`);
  const bobAppt = await db.query(
    `INSERT INTO public.cal_appointments
      (tenant_id, branch_id, staff_id, service_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status, source)
     VALUES ('tenant-a', $1, $2, $3, $4, 'bob@example.com', '2026-12-22T14:00:00Z', '2026-12-22T15:00:00Z', '2026-12-22T15:15:00Z', 'booked', 'customer')
     RETURNING id`,
    [a.branchId, a.staffId, a.serviceId, a.bobId]
  );

  // Attempting to reschedule bobAppt into winningApptId's buffer (10:05) must fail with 23P01
  let reschedBlocked = false;
  try {
    await db.query(
      `UPDATE public.cal_appointments
       SET start_at = '2026-12-22T10:05:00Z', end_at = '2026-12-22T11:05:00Z', buffer_end_at = '2026-12-22T11:20:00Z'
       WHERE id = $1`,
      [bobAppt.rows[0].id]
    );
  } catch (err) {
    reschedBlocked = err.code === '23P01';
  }
  assert.strictEqual(reschedBlocked, true, 'Rescheduling into occupied buffer must fail with 23P01');

  // Cancel winningApptId via transition function -> frees slot + writes audit log
  await db.query(
    `SELECT * FROM public.cal_transition_appointment_status('tenant-a', $1, 'cancelled', 'merchant', 'admin@a.com', 'طلب العميل')`,
    [winningApptId]
  );
  const auditRows = await db.query(
    `SELECT action, actor_type FROM public.cal_appointment_audit_logs WHERE appointment_id = $1`,
    [winningApptId]
  );
  assert.ok(auditRows.rows.some((r) => r.action === 'cancelled'), 'Cancellation must write audit log');

  // Now bobAppt CAN reschedule into 09:00 because cancellation released the slot immediately
  await db.query(
    `UPDATE public.cal_appointments
     SET start_at = '2026-12-22T09:00:00Z', end_at = '2026-12-22T10:00:00Z', buffer_end_at = '2026-12-22T10:15:00Z'
     WHERE id = $1`,
    [bobAppt.rows[0].id]
  );
  console.log('   ✓ Edit/reschedule conflict re-check & immediate slot release on cancel + audit log passed');

  // (g) Customer calendar RLS access control & fail-closed tenant isolation
  // Note: PGlite runs as superuser by default, so test RLS with a non-superuser role
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls_tester') THEN
        CREATE ROLE app_rls_tester NOLOGIN NOBYPASSRLS;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO app_rls_tester;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rls_tester;
  `);
  await db.exec(`SET ROLE app_rls_tester; RESET app.current_tenant_id; RESET app.current_customer_email;`);
  const unsetRows = await db.query(`SELECT id FROM public.cal_appointments`);
  assert.strictEqual(unsetRows.rows.length, 0, 'Unset tenant_id must fail closed (0 rows)');

  await db.exec(`SET app.current_tenant_id = 'tenant-a'; SET app.current_customer_email = 'alice@example.com';`);
  const aliceRows = await db.query(`SELECT customer_email, tenant_id FROM public.cal_appointments`);
  assert.ok(aliceRows.rows.length > 0);
  assert.ok(
    aliceRows.rows.every((r) => r.customer_email === 'alice@example.com' && r.tenant_id === 'tenant-a'),
    'Alice in tenant-a must see ONLY her own tenant-a bookings (never Bob or tenant-b)'
  );
  await db.exec(`RESET ROLE;`);
  console.log('   ✓ Fail-closed RLS tenant isolation & customer-email access control passed');

  // (h) Atomic reminder claiming (concurrent cron runs never double-claim)
  await db.exec(`SET app.current_tenant_id = 'tenant-a'; RESET app.current_customer_email;`);
  await db.query(
    `INSERT INTO public.cal_reminders (tenant_id, appointment_id, reminder_type, channel, scheduled_for, status)
     VALUES ('tenant-a', $1, '24h_before', 'whatsapp', now() - interval '5 minutes', 'pending')`,
    [bobAppt.rows[0].id]
  );
  const claim1 = await db.query(`SELECT * FROM public.cal_claim_due_reminders(50, now())`);
  const claim2 = await db.query(`SELECT * FROM public.cal_claim_due_reminders(50, now())`);
  assert.strictEqual(claim1.rows.length, 1, 'First cron worker claims due reminder');
  assert.strictEqual(claim2.rows.length, 0, 'Second overlapping cron worker must claim 0 duplicate reminders');
  console.log('   ✓ Atomic reminder claiming prevents concurrent cron double-sends');

  // (i) Concurrent nightly bookings & external iCal block conflicts
  await db.query(
    `INSERT INTO public.cal_nightly_bookings
      (tenant_id, resource_id, checkin_date, checkout_date, guests, status, source, external_channel, external_uid)
     VALUES ('tenant-a', $1, '2026-12-25', '2026-12-28', 1, 'confirmed', 'external_ical', 'gathern', 'ical-uid-99')`,
    [a.nightlyResId]
  );
  let directBlockedByIcal = false;
  try {
    await db.query(
      `INSERT INTO public.cal_nightly_bookings
        (tenant_id, resource_id, customer_id, customer_email, checkin_date, checkout_date, guests, status, source)
       VALUES ('tenant-a', $1, $2, 'alice@example.com', '2026-12-26', '2026-12-29', 2, 'booked', 'direct')`,
      [a.nightlyResId, a.aliceId]
    );
  } catch (err) {
    directBlockedByIcal = err.code === '23P01';
  }
  assert.strictEqual(directBlockedByIcal, true, 'External iCal block must prevent overlapping direct nightly booking');

  const nightlyRace = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      db.query(
        `INSERT INTO public.cal_nightly_bookings
          (tenant_id, resource_id, customer_id, customer_email, checkin_date, checkout_date, guests, status, source)
         VALUES ('tenant-a', $1, $2, 'alice@example.com', '2027-01-05', '2027-01-08', 2, 'booked', 'direct')`,
        [a.nightlyResId, a.aliceId]
      )
    )
  );
  assert.strictEqual(
    nightlyRace.filter((r) => r.status === 'fulfilled').length,
    1,
    'Exactly 1 concurrent nightly booking must succeed'
  );
  console.log('   ✓ iCal block conflict enforcement & concurrent nightly double-booking prevention passed');

  await db.close();
}

function runStaticHardeningAssertions() {
  console.log('3) Verifying DNC opt-out, email fallback, Moyasar deposit hook, metrics & storefront loading guards...');

  const serviceSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'service.ts'),
    'utf8'
  );
  assert.ok(serviceSrc.includes('isPhoneOnTenantDncList'), 'service.ts must check tenant-scoped DNC list');
  assert.ok(serviceSrc.includes('normalizeWaPhone'), 'DNC check must normalize phone formats');
  assert.ok(serviceSrc.includes('sendCalendarEmailFallback'), 'service.ts must wire Resend email fallback');
  assert.ok(serviceSrc.includes('cal_acquire_slot_hold'), 'createSlotHold must use atomic RPC with safe fallback');
  assert.ok(serviceSrc.includes('cal_claim_due_reminders'), 'processDueCalendarReminders must use atomic claim RPC');
  assert.ok(serviceSrc.includes('export async function getCalendarMetrics'), 'service.ts must export getCalendarMetrics');

  const moyasarSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'mken', 'moyasar-webhook-handler.ts'),
    'utf8'
  );
  assert.ok(moyasarSrc.includes('type === "cal_booking"'), 'Moyasar webhook must settle cal_payments/cal_appointments');
  assert.ok(moyasarSrc.includes('cal_appointment_audit_logs'), 'Moyasar cal_booking settlement must write audit log');

  const legacyBookPage = [
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'book', 'page.tsx'),
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'book', 'BookAppointmentClient.tsx'),
  ]
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.readFileSync(p, 'utf8'))
    .join('\n');
  assert.ok(
    legacyBookPage.includes('catalogLoading ?'),
    'Legacy /book page must gate empty-services state behind catalogLoading'
  );

  const calBookPage = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'book', 'calendar', 'page.tsx'),
    'utf8'
  );
  assert.ok(calBookPage.includes('Idempotency-Key'), '/book/calendar must send Idempotency-Key');
  assert.ok(calBookPage.includes('holdSecondsLeft'), '/book/calendar must display live hold countdown');

  const adminCalPage = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'admin', 'calendar', 'page.tsx'),
    'utf8'
  );
  assert.ok(adminCalPage.includes('/api/calendar/metrics'), 'Admin calendar must load system-calculated metrics');
  assert.ok(adminCalPage.includes('/api/calendar/ical'), 'Admin calendar must wire iCal management UI');
  assert.ok(!adminCalPage.includes('useState("150")'), 'Admin calendar must not hardcode 150 draft price');

  console.log('   ✓ Static hardening assertions passed');
}

(async () => {
  const calEngine = await loadCalendarEngine();
  const hospEngine = await loadHospitalityEngine();
  await runAvailabilityTests(calEngine, hospEngine);
  await runPostgresConcurrencyAndIsolationTests();
  runStaticHardeningAssertions();
  console.log('\nALL CONFLICT-PROOF BOOKING TESTS PASSED.');
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
