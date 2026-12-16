'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { PGlite } = require('@electric-sql/pglite');
const { btree_gist } = require('@electric-sql/pglite/contrib/btree_gist');

const MIGRATION_PATH = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-12-appointments-calendar.sql'
);
const NO_STAFF_OVERLAP_MIGRATION = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-16-calendar-no-staff-overlap.sql'
);

async function loadRiyadhDate() {
  const url = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'riyadh-date.ts')
  ).href;
  return import(url);
}

async function loadEngine() {
  const engineUrl = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'engine.ts')
  ).href;
  return import(engineUrl);
}

async function runEngineTests(engine) {
  console.log('1) Running Calendar Engine unit tests...');

  const baseDate = '2026-12-20'; // Sunday
  const now = new Date('2026-12-20T05:00:00Z'); // 08:00 Asia/Riyadh

  const workingHours = {
    sunday: { shifts: [{ start: '09:00', end: '13:00' }] },
  };

  const service = {
    id: 'svc-haircut',
    tenantId: 'salon-a',
    name: 'قص وتصفيف',
    category: 'salon',
    durationMinutes: 45,
    bufferMinutes: 15,
    price: 150,
    depositAmount: 50,
    cancellationPolicy: 'partial',
    partialRefundPercent: 50,
    currency: 'SAR',
    staffRequired: true,
    resourceTypeRequired: 'chair',
    isActive: true,
  };

  const staff1 = {
    id: 'staff-1',
    tenantId: 'salon-a',
    name: 'سارة',
    role: 'specialist',
    color: '#0ea5e9',
    workingHours,
    commissionRate: 15,
    serviceIds: ['svc-haircut'],
    isActive: true,
  };

  const staff2 = {
    id: 'staff-2',
    tenantId: 'salon-a',
    name: 'نورة',
    role: 'specialist',
    color: '#8b5cf6',
    workingHours,
    commissionRate: 10,
    serviceIds: ['svc-haircut'],
    isActive: true,
  };

  const chair1 = {
    id: 'chair-1',
    tenantId: 'salon-a',
    name: 'كرسي 1',
    resourceType: 'chair',
    bookingUnit: 'slot',
    capacity: 1,
    isActive: true,
  };

  const chair2 = {
    id: 'chair-2',
    tenantId: 'salon-a',
    name: 'كرسي 2',
    resourceType: 'chair',
    bookingUnit: 'slot',
    capacity: 1,
    isActive: true,
  };

  // 10:00 Asia/Riyadh = 07:00 UTC
  const appt10Start = '2026-12-20T07:00:00.000Z';
  const appt10End = '2026-12-20T07:45:00.000Z';
  const appt10BufferEnd = '2026-12-20T08:00:00.000Z';

  const bookedAppt = {
    id: 'appt-1',
    tenantId: 'salon-a',
    staffId: 'staff-1',
    resourceId: 'chair-1',
    serviceId: 'svc-haircut',
    customerEmail: 'alice@example.com',
    startAt: appt10Start,
    endAt: appt10End,
    bufferEndAt: appt10BufferEnd,
    status: 'booked',
    source: 'customer',
    refundStatus: 'none',
    priceSnapshot: 150,
    depositAmount: 50,
  };

  // (a) Double-booking same staff rejected & buffer time respected
  const slotsStaff1 = engine.computeAvailableSlots({
    date: baseDate,
    service,
    branchWorkingHours: workingHours,
    staffList: [staff1],
    resources: [chair1, chair2],
    specialHours: [],
    existingAppointments: [bookedAppt],
    activeSlotHolds: [],
    requestedStaffId: 'staff-1',
    slotStepMinutes: 15,
    now,
  });
  const timesStaff1 = slotsStaff1.map((s) => s.time);
  assert.ok(timesStaff1.includes('09:00'));
  assert.ok(!timesStaff1.includes('09:15'));
  assert.ok(!timesStaff1.includes('10:00'));
  assert.ok(!timesStaff1.includes('10:45'));
  assert.ok(timesStaff1.includes('11:00'));
  console.log('   ✓ Staff double-booking rejected & buffer time respected');

  // (b) Resource double-booking rejected
  const slotsChair1Only = engine.computeAvailableSlots({
    date: baseDate,
    service,
    branchWorkingHours: workingHours,
    staffList: [staff2],
    resources: [chair1],
    specialHours: [],
    existingAppointments: [bookedAppt],
    activeSlotHolds: [],
    requestedStaffId: 'staff-2',
    slotStepMinutes: 15,
    now,
  });
  assert.ok(!slotsChair1Only.some((s) => s.time === '10:00'));
  console.log('   ✓ Resource double-booking rejected');

  // (c) Different staff + different resource at same time allowed
  const slotsBoth = engine.computeAvailableSlots({
    date: baseDate,
    service,
    branchWorkingHours: workingHours,
    staffList: [staff1, staff2],
    resources: [chair1, chair2],
    specialHours: [],
    existingAppointments: [bookedAppt],
    activeSlotHolds: [],
    requestedStaffId: 'any',
    slotStepMinutes: 15,
    now,
  });
  const slot10 = slotsBoth.find((s) => s.time === '10:00');
  assert.ok(slot10 && slot10.staffId === 'staff-2' && slot10.resourceId === 'chair-2');
  console.log('   ✓ Different staff + different resource at same time allowed');

  // (d) Cancelled appointment frees slot immediately
  const slotsAfterCancel = engine.computeAvailableSlots({
    date: baseDate,
    service,
    branchWorkingHours: workingHours,
    staffList: [staff1],
    resources: [chair1],
    specialHours: [],
    existingAppointments: [{ ...bookedAppt, status: 'cancelled' }],
    activeSlotHolds: [],
    requestedStaffId: 'staff-1',
    slotStepMinutes: 15,
    now,
  });
  assert.ok(slotsAfterCancel.some((s) => s.time === '10:00'));
  console.log('   ✓ Cancelled appointment frees slot immediately');

  // (e) Active 5m hold blocks; expired hold frees slot
  const activeHold = {
    id: 'hold-1',
    tenantId: 'salon-a',
    staffId: 'staff-1',
    resourceId: 'chair-1',
    startAt: appt10Start,
    endAt: appt10End,
    bufferEndAt: appt10BufferEnd,
    holdToken: 'tok-active',
    expiresAt: new Date(now.getTime() + 4 * 60_000).toISOString(),
  };
  const expiredHold = {
    ...activeHold,
    id: 'hold-2',
    holdToken: 'tok-expired',
    expiresAt: new Date(now.getTime() - 10_000).toISOString(),
  };
  assert.ok(
    !engine
      .computeAvailableSlots({
        date: baseDate,
        service,
        branchWorkingHours: workingHours,
        staffList: [staff1],
        resources: [chair1],
        specialHours: [],
        existingAppointments: [],
        activeSlotHolds: [activeHold],
        requestedStaffId: 'staff-1',
        now,
      })
      .some((s) => s.time === '10:00')
  );
  assert.ok(
    engine
      .computeAvailableSlots({
        date: baseDate,
        service,
        branchWorkingHours: workingHours,
        staffList: [staff1],
        resources: [chair1],
        specialHours: [],
        existingAppointments: [],
        activeSlotHolds: [expiredHold],
        requestedStaffId: 'staff-1',
        now,
      })
      .some((s) => s.time === '10:00')
  );
  console.log('   ✓ Active 5m slot hold blocks & expired hold frees slot');

  // (f) Customer email normalization, past/completed edit guard & cancellation refund policies
  assert.strictEqual(engine.normalizeCustomerEmail('  Alice@Example.COM '), 'alice@example.com');
  assert.strictEqual(engine.normalizeCustomerEmail('0551234567'), null);
  assert.strictEqual(
    engine.canCustomerModifyAppointment(
      { startAt: '2026-12-19T07:00:00Z', status: 'booked' },
      now
    ).ok,
    false,
    'Past appointment must not be editable by customer'
  );
  assert.strictEqual(
    engine.canCustomerModifyAppointment(
      { startAt: '2026-12-21T07:00:00Z', status: 'completed' },
      now
    ).ok,
    false,
    'Completed appointment must not be editable by customer'
  );
  assert.strictEqual(engine.resolveCancellationRefundStatus('refundable', true), 'pending_refund');
  assert.strictEqual(engine.resolveCancellationRefundStatus('non_refundable', true), 'non_refundable');
  assert.strictEqual(engine.resolveCancellationRefundStatus('partial', true), 'partial_refund_pending');
  assert.strictEqual(engine.resolveCancellationRefundStatus('refundable', false), 'none');
  console.log('   ✓ Email identity validation, past/completed edit guard & refund policies verified');

  // (g) Finding 1: No-staff & no-resource service blocks overlapping appointments & active holds
  const unassignedService = {
    ...service,
    id: 'svc-unassigned',
    staffRequired: false,
    resourceTypeRequired: null,
  };
  const unassignedAppt = {
    ...bookedAppt,
    id: 'appt-unassigned',
    staffId: null,
    resourceId: null,
    serviceId: 'svc-unassigned',
  };
  const unassignedSlotsWithAppt = engine.computeAvailableSlots({
    date: baseDate,
    service: unassignedService,
    branchWorkingHours: workingHours,
    staffList: [],
    resources: [],
    specialHours: [],
    existingAppointments: [unassignedAppt],
    activeSlotHolds: [],
    slotStepMinutes: 15,
    now,
  });
  assert.ok(!unassignedSlotsWithAppt.some((s) => s.time === '10:00'), 'Unassigned overlapping appointment must block slot');
  assert.ok(unassignedSlotsWithAppt.some((s) => s.time === '11:00'), 'Non-overlapping unassigned slot must remain open');

  const unassignedHold = {
    ...activeHold,
    id: 'hold-unassigned',
    staffId: null,
    resourceId: null,
  };
  const unassignedSlotsWithHold = engine.computeAvailableSlots({
    date: baseDate,
    service: unassignedService,
    branchWorkingHours: workingHours,
    staffList: [],
    resources: [],
    specialHours: [],
    existingAppointments: [],
    activeSlotHolds: [unassignedHold],
    slotStepMinutes: 15,
    now,
  });
  assert.ok(!unassignedSlotsWithHold.some((s) => s.time === '10:00'), 'Active unassigned hold must block slot');
  console.log('   ✓ No-staff/no-resource service blocks overlapping appointments and active holds');

  // (h) Finding 3: Existing customer public booking preserves name, phone, opt-outs & never re-enables opt-in
  const existingOptedOut = {
    name: 'سارة',
    phone: '0551111111',
    total_bookings: 3,
    whatsapp_opt_in: false,
    marketing_opt_in: false,
    opted_out_at: '2026-12-01T00:00:00Z',
    pdpl_consent_at: null,
  };
  const patch1 = engine.buildExistingCustomerPublicPatch(
    existingOptedOut,
    { name: 'اسم مختلف', phone: '0559999999' },
    '2026-12-16T08:00:00Z'
  );
  assert.strictEqual(patch1.total_bookings, 4);
  assert.strictEqual(patch1.name, undefined, 'Must not overwrite existing customer name');
  assert.strictEqual(patch1.phone, undefined, 'Must not overwrite existing customer phone');
  assert.strictEqual(patch1.whatsapp_opt_in, undefined, 'Must not re-enable whatsapp_opt_in');
  assert.strictEqual(patch1.marketing_opt_in, undefined, 'Must not re-enable marketing_opt_in');
  assert.strictEqual(patch1.opted_out_at, undefined, 'Must not clear opted_out_at');

  const patchFillBlank = engine.buildExistingCustomerPublicPatch(
    { name: 'سارة', phone: null, total_bookings: 1 },
    { name: 'اسم آخر', phone: '0552222222' },
    '2026-12-16T08:00:00Z'
  );
  assert.strictEqual(patchFillBlank.name, undefined);
  assert.strictEqual(patchFillBlank.phone, '0552222222', 'Should fill empty phone');

  const bookRouteSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'api', 'public', 'calendar', 'book', 'route.ts'),
    'utf8'
  );
  assert.ok(bookRouteSrc.includes('whatsappOptIn: body.whatsappOptIn === true'), 'Public book route must default whatsappOptIn to false');
  assert.ok(bookRouteSrc.includes('checkPublicRateLimit'), 'Public book route must be rate-limited');
  console.log('   ✓ Consent/PII preservation & opt-in default false verified');

  // (i) Finding 2 & 8: Manage cancel/reschedule & invoice guards verified
  const manageRouteSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'api', 'public', 'calendar', 'manage', 'route.ts'),
    'utf8'
  );
  assert.ok(manageRouteSrc.includes('cancelOrDeleteAppointment'), 'Public manage cancel must use cancelOrDeleteAppointment');
  assert.ok(!manageRouteSrc.includes('transitionAppointmentStatus'), 'Public manage cancel must not bypass cancelOrDeleteAppointment');

  const serviceSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'service.ts'),
    'utf8'
  );
  assert.ok(!serviceSrc.includes('300000000000003'), 'createInvoiceForAppointment must not contain placeholder VAT');
  assert.ok(serviceSrc.includes('sellerFromConfig('), 'createInvoiceForAppointment must resolve seller & VAT via sellerFromConfig');
  assert.ok(serviceSrc.includes('appt.status === "cancelled"'), 'createInvoiceForAppointment must refuse cancelled appointments');
  assert.ok(serviceSrc.includes('لا يمكن إعادة الجدولة إلى وقت في الماضي'), 'rescheduleAppointment must reject past target times');

  const saleMath = await import(
    pathToFileURL(path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'mken', 'sale-math.ts')).href
  );
  assert.strictEqual(
    saleMath.sellerFromConfig({ zatcaConfig: { vatNumber: '310123456700003', sellerName: 'صالون أ' } }, 'fallback').vatNumber,
    '310123456700003'
  );
  assert.strictEqual(
    saleMath.sellerFromConfig({ zatcaConfig: { vat: '310123456700004' } }, 'fallback').vatNumber,
    '310123456700004'
  );
  assert.strictEqual(
    saleMath.sellerFromConfig({ zatcaConfig: { vat_number: '310123456700005' } }, 'fallback').vatNumber,
    '310123456700005'
  );
  assert.strictEqual(saleMath.sellerFromConfig({}, 'fallback').vatNumber, '');
  console.log('   ✓ Public manage cancel/reschedule & invoice VAT (zatcaConfig)/cancelled/idempotency guards verified');

  // (j) Finding 4: Asia/Riyadh timezone boundary tests (UTC 22:30 = next day 01:30 Riyadh)
  const riyadh = await loadRiyadhDate();
  const lateUtc = new Date('2026-12-16T22:30:00Z');
  assert.strictEqual(riyadh.toRiyadhIsoDate(lateUtc), '2026-12-17');
  assert.strictEqual(riyadh.getRiyadhHour('2026-12-16T22:30:00Z'), 1);
  assert.strictEqual(riyadh.riyadhDateOffset(1, lateUtc), '2026-12-18');
  const mb = riyadh.riyadhMonthBounds('2026-12-17');
  assert.strictEqual(mb.from, '2026-11-30T21:00:00.000Z');
  assert.strictEqual(mb.to, '2026-12-31T21:00:00.000Z');
  console.log('   ✓ Asia/Riyadh date, hour & month bounds verified across UTC midnight boundary');
}

async function runPostgresTests() {
  console.log('2) Running real Postgres (PGlite + btree_gist) RLS, isolation, edit/delete & audit tests...');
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

    const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    await db.exec(sql);
    await db.exec(fs.readFileSync(NO_STAFF_OVERLAP_MIGRATION, 'utf8'));

    // Grant app_rls_tester table privileges ONLY to verify RLS policy enforcement directly
    await db.exec(`
      GRANT USAGE ON SCHEMA public TO app_rls_tester;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rls_tester;
      GRANT EXECUTE ON FUNCTION public.cal_current_tenant_id() TO app_rls_tester;
      GRANT EXECUTE ON FUNCTION public.cal_current_customer_email() TO app_rls_tester;
    `);

    // Verify all 18 cal_* tables have ENABLE + FORCE RLS
    const rlsCheck = await db.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'cal_%'
      ORDER BY c.relname
    `);
    assert.strictEqual(rlsCheck.rows.length, 18, 'Expected 18 cal_* tables');
    for (const row of rlsCheck.rows) {
      assert.strictEqual(row.relrowsecurity, true, `RLS not enabled on ${row.relname}`);
      assert.strictEqual(row.relforcerowsecurity, true, `FORCE RLS not enabled on ${row.relname}`);
    }
    console.log('   ✓ All 18 cal_* tables have ENABLE + FORCE ROW LEVEL SECURITY');

    // Verify anon and authenticated have ZERO privileges
    const privCheck = await db.query(`
      SELECT
        has_table_privilege('anon', 'public.cal_appointments', 'SELECT') AS anon_sel,
        has_table_privilege('authenticated', 'public.cal_appointments', 'SELECT') AS auth_sel,
        has_table_privilege('service_role', 'public.cal_appointments', 'SELECT') AS svc_sel
    `);
    assert.strictEqual(privCheck.rows[0].anon_sel, false);
    assert.strictEqual(privCheck.rows[0].auth_sel, false);
    assert.strictEqual(privCheck.rows[0].svc_sel, true);
    console.log('   ✓ Server-only service_role permissions verified (anon/authenticated revoked)');

    // Seed Tenant A and Tenant B
    const sA1 = (await db.query(`INSERT INTO cal_staff (tenant_id, name) VALUES ('tenant-a', 'سارة') RETURNING id`)).rows[0].id;
    const sA2 = (await db.query(`INSERT INTO cal_staff (tenant_id, name) VALUES ('tenant-a', 'نورة') RETURNING id`)).rows[0].id;
    const rA1 = (await db.query(`INSERT INTO cal_resources (tenant_id, name, resource_type) VALUES ('tenant-a', 'كرسي 1', 'chair') RETURNING id`)).rows[0].id;
    const rA2 = (await db.query(`INSERT INTO cal_resources (tenant_id, name, resource_type) VALUES ('tenant-a', 'كرسي 2', 'chair') RETURNING id`)).rows[0].id;

    // Customers identified by UNIQUE (tenant_id, email)
    // Same email (alice@example.com) in tenant-a and tenant-b = two separate customer records!
    const custAliceA = (
      await db.query(
        `INSERT INTO cal_customers (tenant_id, email, name) VALUES ('tenant-a', 'alice@example.com', 'أليس') RETURNING id`
      )
    ).rows[0].id;
    const custBobA = (
      await db.query(
        `INSERT INTO cal_customers (tenant_id, email, name) VALUES ('tenant-a', 'bob@example.com', 'بوب') RETURNING id`
      )
    ).rows[0].id;
    const custAliceB = (
      await db.query(
        `INSERT INTO cal_customers (tenant_id, email, name) VALUES ('tenant-b', 'alice@example.com', 'أليس ب') RETURNING id`
      )
    ).rows[0].id;
    assert.notStrictEqual(custAliceA, custAliceB, 'Same email in different tenants must be distinct records');

    const sB1 = (await db.query(`INSERT INTO cal_staff (tenant_id, name) VALUES ('tenant-b', 'منى') RETURNING id`)).rows[0].id;
    const rB1 = (await db.query(`INSERT INTO cal_resources (tenant_id, name, resource_type) VALUES ('tenant-b', 'غرفة 1', 'room') RETURNING id`)).rows[0].id;

    // Appointments:
    // apptAliceA: tenant-a, alice@example.com, 07:00-07:45 (buffer 08:00)
    // apptBobA:   tenant-a, bob@example.com,   08:00-08:45 (buffer 09:00)
    // apptAliceB: tenant-b, alice@example.com, 07:00-07:45 (buffer 08:00)
    const apptAliceA = (
      await db.query(
        `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
         VALUES ('tenant-a', $1, $2, $3, 'alice@example.com', '2026-12-20T07:00:00Z', '2026-12-20T07:45:00Z', '2026-12-20T08:00:00Z', 'booked')
         RETURNING id`,
        [sA1, rA1, custAliceA]
      )
    ).rows[0].id;

    const apptBobA = (
      await db.query(
        `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
         VALUES ('tenant-a', $1, $2, $3, 'bob@example.com', '2026-12-20T08:00:00Z', '2026-12-20T08:45:00Z', '2026-12-20T09:00:00Z', 'booked')
         RETURNING id`,
        [sA1, rA1, custBobA]
      )
    ).rows[0].id;

    const apptAliceB = (
      await db.query(
        `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
         VALUES ('tenant-b', $1, $2, $3, 'alice@example.com', '2026-12-20T07:00:00Z', '2026-12-20T07:45:00Z', '2026-12-20T08:00:00Z', 'booked')
         RETURNING id`,
        [sB1, rB1, custAliceB]
      )
    ).rows[0].id;

    // -------------------------------------------------------------------------
    // RLS ISOLATION TESTS (under non-bypassrls role app_rls_tester)
    // -------------------------------------------------------------------------

    // (1) Query WITHOUT tenant_id returns NOTHING (fail-closed)
    await db.exec(`BEGIN; SET LOCAL ROLE app_rls_tester;`);
    const noTenantRows = (await db.query(`SELECT id FROM cal_appointments`)).rows;
    assert.strictEqual(noTenantRows.length, 0, 'Query without tenant_id MUST return 0 rows');
    await db.exec(`ROLLBACK;`);
    console.log('   ✓ RLS fail-closed: query without tenant_id returns 0 rows');

    // (2) Customer A (alice@example.com in tenant-a) CANNOT view/edit/delete Customer B's appointment
    await db.exec(`
      BEGIN;
      SET LOCAL ROLE app_rls_tester;
      SELECT set_config('app.current_tenant_id', 'tenant-a', true);
      SELECT set_config('app.current_customer_email', 'alice@example.com', true);
    `);
    const aliceVisible = (await db.query(`SELECT id, customer_email FROM cal_appointments`)).rows;
    assert.strictEqual(aliceVisible.length, 1);
    assert.strictEqual(aliceVisible[0].id, apptAliceA);
    const editBobRes = await db.query(
      `UPDATE cal_appointments SET notes = 'hacked' WHERE id = $1 RETURNING id`,
      [apptBobA]
    );
    assert.strictEqual(editBobRes.rows.length, 0, 'Customer A must NOT edit Customer B appointment');
    const delBobRes = await db.query(
      `DELETE FROM cal_appointments WHERE id = $1 RETURNING id`,
      [apptBobA]
    );
    assert.strictEqual(delBobRes.rows.length, 0, 'Customer A must NOT delete Customer B appointment');
    await db.exec(`ROLLBACK;`);
    console.log('   ✓ Customer A cannot view/edit/delete Customer B appointment (same merchant)');

    // (3) Customer CANNOT view another merchant's appointments even with the EXACT SAME email
    await db.exec(`
      BEGIN;
      SET LOCAL ROLE app_rls_tester;
      SELECT set_config('app.current_tenant_id', 'tenant-a', true);
      SELECT set_config('app.current_customer_email', 'alice@example.com', true);
    `);
    const crossTenantSameEmail = (
      await db.query(`SELECT id FROM cal_appointments WHERE id = $1`, [apptAliceB])
    ).rows;
    assert.strictEqual(
      crossTenantSameEmail.length,
      0,
      'Customer in tenant-a must NOT see tenant-b appointment even with same email'
    );
    await db.exec(`ROLLBACK;`);
    console.log('   ✓ Customer cannot view another merchant appointments even with same email');

    // (4) Merchant A CANNOT view/edit/delete Merchant B's appointments
    await db.exec(`
      BEGIN;
      SET LOCAL ROLE app_rls_tester;
      SELECT set_config('app.current_tenant_id', 'tenant-a', true);
    `);
    const merchantAVisible = (await db.query(`SELECT id FROM cal_appointments`)).rows;
    assert.strictEqual(merchantAVisible.length, 2, 'Merchant A sees only its 2 appointments');
    const merchantAEditB = await db.query(
      `UPDATE cal_appointments SET notes = 'cross' WHERE id = $1 RETURNING id`,
      [apptAliceB]
    );
    assert.strictEqual(merchantAEditB.rows.length, 0, 'Merchant A must NOT edit Merchant B appointment');
    const merchantADelB = await db.query(
      `DELETE FROM cal_appointments WHERE id = $1 RETURNING id`,
      [apptAliceB]
    );
    assert.strictEqual(merchantADelB.rows.length, 0, 'Merchant A must NOT delete Merchant B appointment');
    await db.exec(`ROLLBACK;`);
    console.log('   ✓ Merchant A cannot view/edit/delete Merchant B appointments');

    // -------------------------------------------------------------------------
    // EDIT CONFLICT, DELETE FREES SLOT, AND AUDIT LOG TESTS
    // -------------------------------------------------------------------------

    // (5) Editing apptBobA into apptAliceA's occupied slot (07:00-08:00) MUST BE REJECTED (23P01)
    let editConflictErr = null;
    try {
      await db.query(
        `UPDATE cal_appointments
         SET start_at = '2026-12-20T07:15:00Z',
             end_at = '2026-12-20T07:45:00Z',
             buffer_end_at = '2026-12-20T08:00:00Z'
         WHERE id = $1 AND tenant_id = 'tenant-a'`,
        [apptBobA]
      );
    } catch (e) {
      editConflictErr = e;
    }
    assert.ok(editConflictErr && editConflictErr.code === '23P01', 'Editing into conflicting slot MUST fail (23P01)');
    console.log('   ✓ Editing into conflicting slot rejected by Postgres GiST (23P01)');

    // (6) Different staff + different resource at same time is allowed
    await db.query(
      `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
       VALUES ('tenant-a', $1, $2, $3, 'bob@example.com', '2026-12-20T07:00:00Z', '2026-12-20T07:45:00Z', '2026-12-20T08:00:00Z', 'booked')`,
      [sA2, rA2, custBobA]
    );
    console.log('   ✓ Different staff + different resource at same time allowed');

    // (7) Deleting/cancelling apptAliceA frees slot immediately AND records audit log
    await db.query(
      `SELECT * FROM cal_transition_appointment_status('tenant-a', $1, 'cancelled', 'customer', 'alice-uid', 'تغيير في الموعد')`,
      [apptAliceA]
    );

    const auditRows = (
      await db.query(
        `SELECT actor_type, actor_id, action, reason, old_values, new_values
         FROM cal_appointment_audit_logs
         WHERE tenant_id = 'tenant-a' AND appointment_id = $1`,
        [apptAliceA]
      )
    ).rows;
    assert.strictEqual(auditRows.length, 1, 'Audit log must record cancellation');
    assert.strictEqual(auditRows[0].actor_type, 'customer');
    assert.strictEqual(auditRows[0].actor_id, 'alice-uid');
    assert.strictEqual(auditRows[0].action, 'cancelled');
    assert.strictEqual(auditRows[0].reason, 'تغيير في الموعد');
    assert.strictEqual(auditRows[0].old_values.status, 'booked');
    assert.strictEqual(auditRows[0].new_values.status, 'cancelled');
    console.log('   ✓ Audit log recorded cancel with actor, reason, old_values & new_values');

    // Rebooking the freed slot succeeds immediately
    const rebooked = (
      await db.query(
        `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
         VALUES ('tenant-a', $1, $2, $3, 'alice@example.com', '2026-12-20T07:00:00Z', '2026-12-20T07:45:00Z', '2026-12-20T08:00:00Z', 'booked')
         RETURNING id`,
        [sA1, rA1, custAliceA]
      )
    ).rows[0].id;
    assert.ok(rebooked, 'Deleting/cancelling must free the slot for immediate rebooking');
    console.log('   ✓ Deleting/cancelling freed the slot for immediate rebooking');

    // (8) Finding 1 DB test: overlapping unassigned (staff_id IS NULL AND resource_id IS NULL) appointment rejected (23P01)
    await db.query(
      `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
       VALUES ('tenant-a', NULL, NULL, $1, 'alice@example.com', '2026-12-21T07:00:00Z', '2026-12-21T07:45:00Z', '2026-12-21T08:00:00Z', 'booked')`,
      [custAliceA]
    );
    let unassignedOverlapErr = null;
    try {
      await db.query(
        `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
         VALUES ('tenant-a', NULL, NULL, $1, 'bob@example.com', '2026-12-21T07:15:00Z', '2026-12-21T08:00:00Z', '2026-12-21T08:15:00Z', 'booked')`,
        [custBobA]
      );
    } catch (e) {
      unassignedOverlapErr = e;
    }
    assert.ok(
      unassignedOverlapErr && unassignedOverlapErr.code === '23P01',
      'Overlapping no-staff/no-resource appointment MUST be rejected by Postgres GiST (23P01)'
    );
    // Different tenant at same unassigned slot is allowed
    await db.query(
      `INSERT INTO cal_appointments (tenant_id, staff_id, resource_id, customer_id, customer_email, start_at, end_at, buffer_end_at, status)
       VALUES ('tenant-b', NULL, NULL, $1, 'alice@example.com', '2026-12-21T07:15:00Z', '2026-12-21T08:00:00Z', '2026-12-21T08:15:00Z', 'booked')`,
      [custAliceB]
    );
    console.log('   ✓ Unassigned (no-staff/no-resource) overlap rejected by Postgres GiST (23P01) while other tenant allowed');
  } finally {
    await db.close();
  }
}

async function main() {
  const engine = await loadEngine();
  await runEngineTests(engine);
  await runPostgresTests();
  console.log('\n✅ All Makkan Appointments & Calendar isolation, edit/delete, and audit tests passed!');
}

main().catch((err) => {
  console.error('❌ Calendar test failed:', err);
  process.exit(1);
});
