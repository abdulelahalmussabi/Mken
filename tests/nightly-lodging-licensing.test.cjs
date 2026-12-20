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
const LICENSING_MIGRATION = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-16-nightly-lodging-licensing.sql'
);
const LICENSING_ROLLBACK = path.join(
  __dirname,
  '..',
  'db',
  'migrations',
  '2026-12-16-nightly-lodging-licensing.rollback.sql'
);

async function loadEngine() {
  const url = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'hospitality-engine.ts')
  ).href;
  return import(url);
}

async function runUnitTests(engine) {
  console.log('1) Running Saudi Tourism Lodging Licensing gate & 29/90 unit tests...');

  const todayIso = '2026-12-16';

  // (a) Rollout safety: default enforced=false keeps legacy behavior for unset/missing license,
  //     while enforced=true blocks unset and missing license. Expired license & private_hospitality always block.
  assert.strictEqual(engine.isNightlyLicenseGateEnforced({}), false);
  assert.strictEqual(engine.isNightlyLicenseGateEnforced({ NIGHTLY_LICENSE_GATE_ENFORCED: 'false' }), false);
  assert.strictEqual(engine.isNightlyLicenseGateEnforced({ NIGHTLY_LICENSE_GATE_ENFORCED: 'true' }), true);

  // Unset legacy behavior (enforced=false) -> allowed
  const unsetLegacyGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'unset',
      isPrivateHospitality: false,
      licenseNumber: null,
      licenseExpiresOn: null,
    },
    todayIso,
    enforced: false,
  });
  assert.strictEqual(unsetLegacyGate.allowed, true);
  assert.strictEqual(unsetLegacyGate.directBookingAllowed, true);
  assert.strictEqual(unsetLegacyGate.onlinePaymentAllowed, true);
  assert.strictEqual(unsetLegacyGate.reason, 'legacy_unset_allowed');

  // Legacy is_private_hospitality=true (even when lodging_type='unset' and enforced=false) -> STILL blocked
  const legacyPrivateGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'unset',
      isPrivateHospitality: true,
      licenseNumber: 'LIC-OLD',
      licenseExpiresOn: '2027-09-11',
    },
    todayIso,
    enforced: false,
  });
  assert.strictEqual(legacyPrivateGate.allowed, false);
  assert.strictEqual(legacyPrivateGate.directBookingAllowed, false);
  assert.strictEqual(legacyPrivateGate.onlinePaymentAllowed, false);
  assert.strictEqual(legacyPrivateGate.reason, 'private_hospitality_direct_booking_disabled');
  assert.strictEqual(legacyPrivateGate.message, 'الحجز متاح عبر المنصات المرخّصة');

  // Missing licensing columns error detector (ONLY matches when message mentions licensing columns)
  assert.strictEqual(
    engine.isMissingLicensingColumnError({ code: '42703', message: 'column "lodging_type" does not exist' }),
    true
  );
  assert.strictEqual(
    engine.isMissingLicensingColumnError({
      code: 'PGRST204',
      message: "Could not find the 'license_number' column of 'cal_nightly_units' in the schema cache",
    }),
    true
  );
  assert.strictEqual(
    engine.isMissingLicensingColumnError({ code: '42703', message: 'column "license_expires_on" does not exist' }),
    true
  );
  assert.strictEqual(
    engine.isMissingLicensingColumnError({ code: '42703', message: 'column "classification" does not exist' }),
    true
  );
  // Generic unrelated column / schema cache errors must NOT match
  assert.strictEqual(
    engine.isMissingLicensingColumnError({ code: '42703', message: 'column "unrelated_col" does not exist' }),
    false
  );
  assert.strictEqual(
    engine.isMissingLicensingColumnError({
      code: 'PGRST204',
      message: "Could not find the 'other_col' column of 'cal_nightly_units' in the schema cache",
    }),
    false
  );
  assert.strictEqual(
    engine.isMissingLicensingColumnError({ code: '23505', message: 'duplicate key value' }),
    false
  );

  // Enforced=true rejects unset, empty license_number, expired license
  const unsetGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'unset',
      isPrivateHospitality: false,
      licenseNumber: 'LIC-100',
      licenseExpiresOn: '2027-09-11',
    },
    todayIso,
    enforced: true,
  });
  assert.strictEqual(unsetGate.allowed, false);
  assert.strictEqual(unsetGate.directBookingAllowed, false);
  assert.strictEqual(unsetGate.onlinePaymentAllowed, false);
  assert.strictEqual(unsetGate.reason, 'lodging_type_unset');
  assert.ok(unsetGate.message && /[\u0600-\u06FF]/.test(unsetGate.message));

  const missingLicGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'hotel',
      isPrivateHospitality: false,
      licenseNumber: '   ',
      licenseExpiresOn: '2027-09-11',
    },
    todayIso,
    enforced: true,
  });
  assert.strictEqual(missingLicGate.allowed, false);
  assert.strictEqual(missingLicGate.reason, 'license_number_missing');
  assert.ok(missingLicGate.message && /[\u0600-\u06FF]/.test(missingLicGate.message));

  const expiredGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'hospitality_facility',
      isPrivateHospitality: false,
      licenseNumber: 'LIC-200',
      licenseExpiresOn: '2026-12-15',
    },
    todayIso,
    enforced: false,
  });
  assert.strictEqual(expiredGate.allowed, false);
  assert.strictEqual(expiredGate.reason, 'license_expired');
  assert.ok(expiredGate.message && /[\u0600-\u06FF]/.test(expiredGate.message));

  // (b) private_hospitality disables direct booking AND online payment even with valid license
  const privateGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'private_hospitality',
      isPrivateHospitality: true,
      licenseNumber: 'LIC-PRIV-01',
      licenseExpiresOn: '2027-09-11',
    },
    todayIso,
  });
  assert.strictEqual(privateGate.allowed, false);
  assert.strictEqual(privateGate.directBookingAllowed, false);
  assert.strictEqual(privateGate.onlinePaymentAllowed, false);
  assert.strictEqual(privateGate.reason, 'private_hospitality_direct_booking_disabled');
  assert.strictEqual(privateGate.message, 'الحجز متاح عبر المنصات المرخّصة');

  // (c) hospitality_facility & hotel allow direct booking & payment when license is valid
  const facilityGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'hospitality_facility',
      isPrivateHospitality: false,
      licenseNumber: 'LIC-FAC-01',
      licenseExpiresOn: '2026-12-16', // valid on expiry day itself
    },
    todayIso,
  });
  assert.strictEqual(facilityGate.allowed, true);
  assert.strictEqual(facilityGate.directBookingAllowed, true);
  assert.strictEqual(facilityGate.onlinePaymentAllowed, true);

  const hotelGate = engine.evaluateLodgingBookingGate({
    unit: {
      lodgingType: 'hotel',
      isPrivateHospitality: false,
      licenseNumber: 'LIC-HTL-01',
      licenseExpiresOn: '2027-12-31',
    },
    todayIso,
  });
  assert.strictEqual(hotelGate.allowed, true);
  assert.strictEqual(hotelGate.directBookingAllowed, true);
  assert.strictEqual(hotelGate.onlinePaymentAllowed, true);
  console.log('   ✓ Gate rejects unset/missing/expired/private_hospitality and allows valid hospitality_facility/hotel');

  // (d) Admin unit setup validation
  assert.strictEqual(engine.validateAdminNightlyUnitInput({ lodgingType: 'unset' }).ok, false);
  assert.strictEqual(engine.validateAdminNightlyUnitInput({ lodgingType: '' }).ok, false);
  assert.strictEqual(engine.validateAdminNightlyUnitInput({ lodgingType: 'invalid' }).ok, false);
  assert.strictEqual(
    engine.validateAdminNightlyUnitInput({
      lodgingType: 'hotel',
      licenseNumber: 'LIC-1',
      licenseExpiresOn: '2026-02-31',
    }).ok,
    false
  );
  const validAdmin = engine.validateAdminNightlyUnitInput({
    lodgingType: 'hospitality_facility',
    licenseNumber: '  MOT-555  ',
    licenseExpiresOn: '2027-09-11',
    classification: '  شقق مخدومة فئة أ  ',
  });
  assert.strictEqual(validAdmin.ok, true);
  assert.strictEqual(validAdmin.data.licenseNumber, 'MOT-555');
  assert.strictEqual(validAdmin.data.classification, 'شقق مخدومة فئة أ');
  console.log('   ✓ Admin unit setup server-side validation verified');

  // (e) Guest phone normalization
  const variants = [
    '+966 50 123 4567',
    '00966501234567',
    '0501234567',
    '501234567',
    '٠٥٠١٢٣٤٥٦٧',
    '+966-050-123-4567',
  ];
  for (const v of variants) {
    assert.strictEqual(
      engine.normalizeGuestPhone(v),
      '966501234567',
      `Expected ${v} to normalize to 966501234567`
    );
  }
  console.log('   ✓ Saudi/Arabic phone normalization verified');

  // (f) Private hospitality 29 consecutive nights & 90 license-year nights per guest (normalized phone) per unit
  const privateUnitLicensed = {
    lodgingType: 'private_hospitality',
    isPrivateHospitality: true,
    licenseExpiresOn: '2027-09-11',
  };

  // Exactly 29 consecutive nights -> allowed
  const stay29 = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitLicensed,
    checkin: '2026-10-01',
    checkout: '2026-10-30',
    guestPhone: '0501234567',
    existingUnitBookings: [],
  });
  assert.strictEqual(stay29.allowed, true);
  assert.strictEqual(stay29.requestedNights, 29);

  // Missing phone on private_hospitality stay -> rejected (400 guest_phone_required)
  const stayNoPhone = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitLicensed,
    checkin: '2026-10-01',
    checkout: '2026-10-05',
    guestPhone: null,
    existingUnitBookings: [],
  });
  assert.strictEqual(stayNoPhone.allowed, false);
  assert.strictEqual(stayNoPhone.reason, 'guest_phone_required');
  assert.strictEqual(stayNoPhone.status, 400);

  // 30 consecutive nights -> rejected
  const stay30 = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitLicensed,
    checkin: '2026-10-01',
    checkout: '2026-10-31',
    guestPhone: '0501234567',
    existingUnitBookings: [],
  });
  assert.strictEqual(stay30.allowed, false);
  assert.strictEqual(stay30.reason, 'max_29_consecutive_nights');
  assert.ok(stay30.message && stay30.message.includes('29'));

  // 90 total nights within license year [2026-09-11, 2027-09-11)
  const existingBookings = [
    // Inside license year, same guest in different phone formats -> 25 + 25 + 25 = 75 nights
    { id: 'b1', checkinDate: '2026-09-15', checkoutDate: '2026-10-10', status: 'checked_out', customerPhone: '+966 50 123 4567' },
    { id: 'b2', checkinDate: '2026-11-01', checkoutDate: '2026-11-26', status: 'checked_out', customerPhone: '0501234567' },
    { id: 'b3', checkinDate: '2026-12-01', checkoutDate: '2026-12-26', status: 'confirmed', customerPhone: '٠٥٠١٢٣٤٥٦٧' },
    // Cancelled booking for same guest -> must NOT count
    { id: 'b4', checkinDate: '2027-01-01', checkoutDate: '2027-01-20', status: 'cancelled', customerPhone: '0501234567' },
    // Different guest -> must NOT count
    { id: 'b5', checkinDate: '2027-01-01', checkoutDate: '2027-01-25', status: 'confirmed', customerPhone: '0559998888' },
    // Same guest BEFORE license year (before 2026-09-11) -> must NOT count
    { id: 'b6', checkinDate: '2026-07-01', checkoutDate: '2026-07-25', status: 'checked_out', customerPhone: '0501234567' },
  ];

  // 75 + 15 = 90 -> allowed
  const stayAt90 = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitLicensed,
    checkin: '2027-02-01',
    checkout: '2027-02-16',
    guestPhone: '501234567',
    existingUnitBookings: existingBookings,
  });
  assert.strictEqual(stayAt90.allowed, true);
  assert.strictEqual(stayAt90.priorNightsInWindow, 75);
  assert.strictEqual(stayAt90.totalNightsInWindow, 90);
  assert.strictEqual(stayAt90.windowMode, 'license_year');
  assert.strictEqual(stayAt90.windowStart, '2026-09-11');
  assert.strictEqual(stayAt90.windowEnd, '2027-09-11');

  // 75 + 16 = 91 -> rejected
  const stayAt91 = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitLicensed,
    checkin: '2027-02-01',
    checkout: '2027-02-17',
    guestPhone: '00966501234567',
    existingUnitBookings: existingBookings,
  });
  assert.strictEqual(stayAt91.allowed, false);
  assert.strictEqual(stayAt91.reason, 'max_90_total_nights');
  assert.strictEqual(stayAt91.totalNightsInWindow, 91);
  assert.ok(stayAt91.message && stayAt91.message.includes('90'));

  // Rolling 365 days fallback when licenseExpiresOn is null
  const privateUnitNoExpiry = {
    lodgingType: 'private_hospitality',
    isPrivateHospitality: true,
    licenseExpiresOn: null,
  };
  const rollingExceed = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitNoExpiry,
    checkin: '2026-12-01',
    checkout: '2026-12-21', // 20 nights
    guestPhone: '0501234567',
    existingUnitBookings: [
      { id: 'r1', checkinDate: '2026-03-01', checkoutDate: '2026-03-26', status: 'checked_out', customerPhone: '+966501234567' }, // 25
      { id: 'r2', checkinDate: '2026-06-01', checkoutDate: '2026-06-26', status: 'checked_out', customerPhone: '0501234567' }, // 25
      { id: 'r3', checkinDate: '2026-09-01', checkoutDate: '2026-09-26', status: 'checked_out', customerPhone: '0501234567' }, // 25
    ],
  });
  assert.strictEqual(rollingExceed.allowed, false);
  assert.strictEqual(rollingExceed.reason, 'max_90_total_nights');
  assert.strictEqual(rollingExceed.windowMode, 'rolling_365_days');

  const rollingOldIgnored = engine.evaluatePrivateHospitalityStayLimits({
    unit: privateUnitNoExpiry,
    checkin: '2026-12-01',
    checkout: '2026-12-21', // 20 nights
    guestPhone: '0501234567',
    existingUnitBookings: [
      // More than 365 days before 2026-12-21
      { id: 'old1', checkinDate: '2025-01-01', checkoutDate: '2025-01-26', status: 'checked_out', customerPhone: '0501234567' },
      { id: 'old2', checkinDate: '2025-02-01', checkoutDate: '2025-02-26', status: 'checked_out', customerPhone: '0501234567' },
      { id: 'old3', checkinDate: '2025-03-01', checkoutDate: '2025-03-26', status: 'checked_out', customerPhone: '0501234567' },
    ],
  });
  assert.strictEqual(rollingOldIgnored.allowed, true);
  assert.strictEqual(rollingOldIgnored.priorNightsInWindow, 0);

  // Leap year license expiry clamping (2028-02-29 minus 1 year -> 2027-02-28)
  const leapWin = engine.computeLicenseYearWindow({
    licenseExpiresOn: '2028-02-29',
    checkin: '2027-06-01',
    checkout: '2027-06-05',
  });
  assert.strictEqual(leapWin.start, '2027-02-28');
  assert.strictEqual(leapWin.end, '2028-02-29');

  // Hotel / hospitality_facility are NOT restricted by 29/90 rules (both consecutive > 29 and cumulative > 90)
  for (const lodgingType of ['hospitality_facility', 'hotel']) {
    const longStay = engine.evaluatePrivateHospitalityStayLimits({
      unit: { lodgingType, isPrivateHospitality: false, licenseExpiresOn: '2027-09-11' },
      checkin: '2026-10-01',
      checkout: '2026-11-15', // 45 consecutive nights + 75 prior = 120 total
      guestPhone: '0501234567',
      existingUnitBookings: existingBookings,
    });
    assert.strictEqual(longStay.allowed, true, `${lodgingType} must NOT be restricted by 29/90 rules`);

    const availLongStay = engine.evaluateNightlyAvailability({
      unit: {
        id: `u-${lodgingType}`,
        tenantId: 'tenant-a',
        resourceId: `res-${lodgingType}`,
        publicSlug: `${lodgingType}-1`,
        name: 'جناح فندقي',
        capacity: 4,
        isActive: true,
        isPrivateHospitality: false,
        lodgingType,
      },
      checkin: '2026-10-01',
      checkout: '2026-11-15', // 45 nights
      guests: 2,
      inventoryDays: [],
      activeBookings: [],
      guestPriorNightsInPeriod: 80, // 80 + 45 = 125 > 90
    });
    assert.strictEqual(availLongStay.available, true, `${lodgingType} availability must NOT apply 29/90 limits`);
  }
  console.log('   ✓ 29-night consecutive & 90-night license-year/rolling-365 rules verified (excluded for hospitality_facility/hotel)');

  // (f2) hospitality_facility / hotel: reject min_stay > 1 server-side (Arabic error)
  for (const lodgingType of ['hospitality_facility', 'hotel']) {
    const minStayRejected = engine.validateNightlyMinStayForLodgingType({ lodgingType, minStay: 2 });
    assert.strictEqual(minStayRejected.ok, false, `${lodgingType} must reject min_stay > 1`);
    assert.ok(minStayRejected.error && /[\u0600-\u06FF]/.test(minStayRejected.error));

    const adminMinStayRejected = engine.validateAdminNightlyUnitInput({
      lodgingType,
      licenseNumber: 'MOT-777',
      minStay: 3,
    });
    assert.strictEqual(adminMinStayRejected.ok, false);

    const minStay1Ok = engine.validateNightlyMinStayForLodgingType({ lodgingType, minStay: 1 });
    assert.strictEqual(minStay1Ok.ok, true);

    // Even if legacy inventory has minStay = 3, 1-night stay at facility/hotel is not blocked
    const oneNightAvail = engine.evaluateNightlyAvailability({
      unit: {
        id: `u-min-${lodgingType}`,
        tenantId: 'tenant-a',
        resourceId: `res-min-${lodgingType}`,
        publicSlug: `min-${lodgingType}`,
        name: 'غرفة فندقية',
        capacity: 2,
        isActive: true,
        isPrivateHospitality: false,
        lodgingType,
      },
      checkin: '2026-12-20',
      checkout: '2026-12-21', // 1 night
      guests: 1,
      inventoryDays: [
        { stayDate: '2026-12-20', availableCount: 1, minStay: 3, closedToArrival: false, closedToDeparture: false, stopSell: false },
      ],
      activeBookings: [],
    });
    assert.strictEqual(oneNightAvail.available, true);
    assert.strictEqual(oneNightAvail.minStay, 1);
  }
  // private_hospitality may still specify min_stay > 1
  assert.strictEqual(
    engine.validateNightlyMinStayForLodgingType({ lodgingType: 'private_hospitality', minStay: 2 }).ok,
    true
  );
  console.log('   ✓ hospitality_facility & hotel reject min_stay > 1 server-side with Arabic error');

  // (f3) VAT modes (inclusive / exclusive / not registered) & Bilingual (AR + EN) confirmation & neutral default policies
  // 1) Not VAT registered: no VAT line, total = price
  const vatUnreg = engine.computeNightlyVatBreakdown(1000, {
    currency: 'SAR',
    vatRegistered: false,
    pricesIncludeVat: true,
  });
  assert.strictEqual(vatUnreg.vatRegistered, false);
  assert.strictEqual(vatUnreg.vatRate, 0);
  assert.strictEqual(vatUnreg.vatPercent, 0);
  assert.strictEqual(vatUnreg.vatAmount, null);
  assert.strictEqual(vatUnreg.subtotal, 1000);
  assert.strictEqual(vatUnreg.totalInclVat, 1000);

  // 2) VAT registered + inclusive (default): vat = round(total * 15 / 115), subtotal = total - vat
  const vatInclExact = engine.computeNightlyVatBreakdown(1150, {
    currency: 'SAR',
    vatRegistered: true,
    pricesIncludeVat: true,
  });
  assert.strictEqual(vatInclExact.vatRegistered, true);
  assert.strictEqual(vatInclExact.pricesIncludeVat, true);
  assert.strictEqual(vatInclExact.totalInclVat, 1150);
  assert.strictEqual(vatInclExact.vatAmount, 150);
  assert.strictEqual(vatInclExact.subtotal, 1000);

  const vatInclRounded = engine.computeNightlyVatBreakdown(100, {
    currency: 'SAR',
    vatRegistered: true,
    pricesIncludeVat: true,
  });
  assert.strictEqual(vatInclRounded.totalInclVat, 100);
  assert.strictEqual(vatInclRounded.vatAmount, 13.04);
  assert.strictEqual(vatInclRounded.subtotal, 86.96);

  // 3) VAT registered + exclusive: vat = round(subtotal * 0.15), total = subtotal + vat
  const vatExcl = engine.computeNightlyVatBreakdown(1000, {
    currency: 'SAR',
    vatRegistered: true,
    pricesIncludeVat: false,
  });
  assert.strictEqual(vatExcl.subtotal, 1000);
  assert.strictEqual(vatExcl.vatRate, 0.15);
  assert.strictEqual(vatExcl.vatPercent, 15);
  assert.strictEqual(vatExcl.vatAmount, 150);
  assert.strictEqual(vatExcl.totalInclVat, 1150);

  // Tenant settings resolution defaults: pricesIncludeVat=true, vatRegistered=false unless VAT number exists
  const defaultSettingsNoVat = engine.resolveHospitalitySettingsFromConfig({});
  assert.strictEqual(defaultSettingsNoVat.pricesIncludeVat, true);
  assert.strictEqual(defaultSettingsNoVat.vatRegistered, false);
  // Neutral default cancellation policy (must NOT attribute to Ministry)
  assert.ok(!defaultSettingsNoVat.policies.cancellationPolicyAr.includes('وزارة السياحة'));
  assert.ok(!defaultSettingsNoVat.policies.cancellationPolicyEn.toLowerCase().includes('ministry'));

  const defaultSettingsWithZatcaVat = engine.resolveHospitalitySettingsFromConfig({
    zatcaConfig: { vatNumber: '300000000000003' },
  });
  assert.strictEqual(defaultSettingsWithZatcaVat.vatRegistered, true);
  assert.strictEqual(defaultSettingsWithZatcaVat.pricesIncludeVat, true);

  // (f4) payment-config: store orders without resource stay enabled even for tenants with nightly units;
  //      only apply gate when resource is given AND resolves to a nightly unit.
  const payStoreOrderWithNightlyTenant = engine.evaluatePaymentConfigForNightlyContext({
    baseEnabled: true,
    basePublishableKey: 'pk_test_123',
    resourceKey: '',
    hasNightlyUnits: true,
    unitGate: null,
  });
  assert.strictEqual(payStoreOrderWithNightlyTenant.enabled, true);
  assert.strictEqual(payStoreOrderWithNightlyTenant.publishableKey, 'pk_test_123');

  const payUnknownResourceKeepsBase = engine.evaluatePaymentConfigForNightlyContext({
    baseEnabled: true,
    basePublishableKey: 'pk_test_123',
    resourceKey: 'non-nightly-slug',
    hasNightlyUnits: true,
    unitGate: { found: false, onlinePaymentAllowed: false },
  });
  assert.strictEqual(payUnknownResourceKeepsBase.enabled, true);
  assert.strictEqual(payUnknownResourceKeepsBase.publishableKey, 'pk_test_123');

  const payWithResAllowed = engine.evaluatePaymentConfigForNightlyContext({
    baseEnabled: true,
    basePublishableKey: 'pk_test_123',
    resourceKey: 'suite-101',
    hasNightlyUnits: true,
    unitGate: { found: true, onlinePaymentAllowed: true },
  });
  assert.strictEqual(payWithResAllowed.enabled, true);

  const payWithResPrivate = engine.evaluatePaymentConfigForNightlyContext({
    baseEnabled: true,
    basePublishableKey: 'pk_test_123',
    resourceKey: 'chalet-1',
    hasNightlyUnits: true,
    unitGate: {
      found: true,
      onlinePaymentAllowed: false,
      reason: 'private_hospitality_direct_booking_disabled',
      message: 'الحجز متاح عبر المنصات المرخّصة',
    },
  });
  assert.strictEqual(payWithResPrivate.enabled, false);
  assert.strictEqual(payWithResPrivate.publishableKey, null);
  console.log('   ✓ VAT modes (inclusive/exclusive/not-registered), neutral policies & payment-config store-order compatibility verified');

  const policies = engine.resolveHospitalityPoliciesFromConfig({
    hospitality: {
      checkinTime: '16:00',
      checkoutTime: '12:00',
      cancellationPolicyAr: 'إلغاء مجاني قبل 48 ساعة.',
      cancellationPolicyEn: 'Free cancellation up to 48 hours before check-in.',
    },
  });
  assert.strictEqual(policies.checkinTime, '16:00');
  assert.strictEqual(policies.checkoutTime, '12:00');
  assert.ok(policies.checkinTimeAr.includes('16:00') && policies.checkinTimeEn.includes('4:00 PM'));
  assert.ok(policies.checkoutTimeAr.includes('12:00') && policies.checkoutTimeEn.includes('12:00 PM'));

  const conf = engine.buildNightlyBookingConfirmation({
    bookingId: 'bk-123',
    source: 'direct',
    referralCode: null,
    tradeNameAr: 'فندق المحروسة',
    tradeNameEn: 'Al-Mahrusa Hotel',
    unit: {
      name: 'جناح ملكي',
      lodgingType: 'hotel',
      isPrivateHospitality: false,
      licenseNumber: 'MOT-HTL-2026',
      classification: '4 نجوم / 4 Stars',
    },
    checkinDate: '2026-12-20',
    checkoutDate: '2026-12-22',
    subtotal: 1000,
    currency: 'SAR',
    vatRegistered: true,
    pricesIncludeVat: false,
    policies,
  });
  assert.strictEqual(conf.tradeNameAr, 'فندق المحروسة');
  assert.strictEqual(conf.tradeNameEn, 'Al-Mahrusa Hotel');
  assert.strictEqual(conf.licenseNumber, 'MOT-HTL-2026');
  assert.strictEqual(conf.classificationAr, '4 نجوم / 4 Stars');
  assert.strictEqual(conf.classificationEn, '4 نجوم / 4 Stars');
  assert.strictEqual(conf.checkinDate, '2026-12-20');
  assert.strictEqual(conf.checkoutDate, '2026-12-22');
  assert.strictEqual(conf.nights, 2);
  assert.strictEqual(conf.totalInclVat, 1150);
  assert.strictEqual(conf.vatAmount, 150);
  assert.strictEqual(conf.vatPercent, 15);
  assert.strictEqual(conf.policies.cancellationPolicyAr, 'إلغاء مجاني قبل 48 ساعة.');
  assert.strictEqual(conf.policies.cancellationPolicyEn, 'Free cancellation up to 48 hours before check-in.');
  console.log('   ✓ Bilingual (AR + EN) confirmation payload (trade name, license, classification, dates, 15% VAT, policies, check-in/out) verified');

  // (g) Server-side wiring & iCal non-blocking verification
  const serviceSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'calendar', 'hospitality-service.ts'),
    'utf8'
  );
  const setupSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'api', 'calendar', 'setup', 'route.ts'),
    'utf8'
  );
  const nightlyBookSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'api', 'public', 'calendar', 'nightly-book', 'route.ts'),
    'utf8'
  );
  const paymentCfgSrc = fs.readFileSync(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'api', 'public', 'payment-config', 'route.ts'),
    'utf8'
  );
  const { resolveUiSource } = require('./_i18n-source.cjs');
  const bookingPageSrc = resolveUiSource(
    fs.readFileSync(
      path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'book', '[tenant]', '[resource]', 'page.tsx'),
      'utf8'
    )
  );
  const adminCalSrc = resolveUiSource(
    fs.readFileSync(
      path.join(__dirname, '..', 'mkn-theme', 'src', 'app', 'admin', 'calendar', 'page.tsx'),
      'utf8'
    )
  );
  assert.ok(serviceSrc.includes('evaluateLodgingBookingGate'), 'hospitality-service must enforce evaluateLodgingBookingGate');
  assert.ok(serviceSrc.includes('enforcePrivateHospitalityStayLimitsServer'), 'hospitality-service must enforce 29/90 stay limits server-side');
  assert.ok(!serviceSrc.includes('allowPrivateHospitalityInternal'), 'allowPrivateHospitalityInternal bypass must be removed from createDirectNightlyBooking');
  assert.ok(serviceSrc.includes('status: 503') && serviceSrc.includes('reason: "db_error"'), '90-night check must fail closed (503) on DB errors');
  assert.ok(serviceSrc.includes('validateNightlyMinStayForLodgingType'), 'hospitality-service must reject min_stay > 1 for facility/hotel');
  assert.ok(serviceSrc.includes('buildNightlyBookingConfirmation'), 'hospitality-service must return bilingual confirmation');
  assert.ok(setupSrc.includes('validateAdminNightlyUnitInput'), 'setup route must validate nightly unit licensing server-side');
  assert.ok(setupSrc.includes('isMissingLicensingColumnError'), 'setup route must gracefully handle missing licensing columns during rollout');
  assert.ok(setupSrc.includes('validateNightlyMinStayForLodgingType'), 'setup route must reject min_stay > 1 for facility/hotel');
  assert.ok(
    setupSrc.includes('if (readErr || !storedTenantRow)') && setupSrc.includes('status: 503'),
    'hospitality_settings must fail closed with 503 when stored tenant row cannot be read (never write seed config)'
  );
  assert.ok(!setupSrc.includes('fetchTenantRow('), 'setup route must not use seed-falling-back fetchTenantRow as write base');
  assert.ok(nightlyBookSrc.includes('confirmation: res.confirmation'), 'nightly-book route must return bilingual confirmation');
  assert.ok(paymentCfgSrc.includes('evaluatePaymentConfigForNightlyContext'), 'payment-config route must enforce nightly context guard');
  assert.ok(!paymentCfgSrc.includes('tenantHasNightlyUnits'), 'payment-config must not disable store orders when resource is absent');
  assert.ok(adminCalSrc.includes('حدّد نوع الإيواء ورقم الترخيص'), 'admin calendar page must display rollout banner for unclassified/unlicensed units');
  assert.ok(bookingPageSrc.includes('PRIVATE_HOSPITALITY_BOOKING_NOTE_AR'), 'public booking page must render private hospitality Arabic note');
  assert.ok(bookingPageSrc.includes('unitInfo.licenseNumber'), 'public booking page must display license number');
  assert.ok(bookingPageSrc.includes('unitInfo.classification'), 'public booking page must display classification');
  assert.ok(bookingPageSrc.includes('Policies Before Payment'), 'public booking page must show cancellation & check-in/out policies before payment');
  assert.ok(bookingPageSrc.includes('Total incl. 15% VAT'), 'public booking page confirmation must show AR + EN total incl. 15% VAT');
  assert.ok(
    bookingPageSrc.indexOf('Policies Before Payment') < bookingPageSrc.indexOf('تأكيد الحجز المباشر'),
    'Cancellation and check-in/out policies must appear before the submit/payment button'
  );
  console.log('   ✓ Server-side gate, rollout safety, min_stay guard, payment-config guard, 503 fail-closed & bilingual UI wiring verified');
}

async function runPostgresMigrationTests() {
  console.log('2) Running Postgres (PGlite) migration idempotency, CHECK constraint, RLS & rollback tests...');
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
    const migrationSql = fs.readFileSync(LICENSING_MIGRATION, 'utf8');
    const rollbackSql = fs.readFileSync(LICENSING_ROLLBACK, 'utf8');

    // Apply migration twice to prove idempotency
    await db.exec(migrationSql);
    await db.exec(migrationSql);

    // Seed resource & unit with default lodging_type ('unset')
    const resId = (
      await db.query(
        `INSERT INTO cal_resources (tenant_id, name, resource_type, booking_unit)
         VALUES ('tenant-a', 'وحدة 1', 'suite', 'nightly') RETURNING id`
      )
    ).rows[0].id;

    const inserted = (
      await db.query(
        `INSERT INTO cal_nightly_units (tenant_id, resource_id, public_slug, name)
         VALUES ('tenant-a', $1, 'unit-1', 'وحدة 1')
         RETURNING lodging_type, license_number, license_expires_on, classification`,
        [resId]
      )
    ).rows[0];
    assert.strictEqual(inserted.lodging_type, 'unset');
    assert.strictEqual(inserted.license_number, null);
    assert.strictEqual(inserted.license_expires_on, null);
    assert.strictEqual(inserted.classification, null);

    // Update to valid lodging_type + license fields
    await db.query(
      `UPDATE cal_nightly_units
       SET lodging_type = 'private_hospitality',
           license_number = 'MOT-2026-999',
           license_expires_on = '2027-09-11',
           classification = 'إيواء خاص'
       WHERE resource_id = $1`,
      [resId]
    );

    // Invalid lodging_type must fail CHECK constraint
    let checkErr = null;
    try {
      await db.query(
        `UPDATE cal_nightly_units SET lodging_type = 'invalid_type' WHERE resource_id = $1`,
        [resId]
      );
    } catch (e) {
      checkErr = e;
    }
    assert.ok(checkErr && checkErr.code === '23514', 'Invalid lodging_type must fail CHECK constraint (23514)');

    // RLS remains enabled and forced
    const rls = (
      await db.query(
        `SELECT relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relname = 'cal_nightly_units'`
      )
    ).rows[0];
    assert.strictEqual(rls.relrowsecurity, true);
    assert.strictEqual(rls.relforcerowsecurity, true);

    // Rollback removes columns cleanly and preserves RLS, then re-apply succeeds
    await db.exec(rollbackSql);
    const colsAfterRollback = (
      await db.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'cal_nightly_units'
           AND column_name IN ('lodging_type', 'license_number', 'license_expires_on', 'classification')`
      )
    ).rows;
    assert.strictEqual(colsAfterRollback.length, 0);

    await db.exec(migrationSql);
    console.log('   ✓ Migration is idempotent, enforces CHECK constraint, preserves RLS, and rolls back cleanly');
  } finally {
    await db.close();
  }
}

async function main() {
  const engine = await loadEngine();
  await runUnitTests(engine);
  await runPostgresMigrationTests();
  console.log('\n✅ All Saudi Tourism Lodging Licensing tests passed!');
}

main().catch((err) => {
  console.error('❌ Lodging licensing test failed:', err);
  process.exit(1);
});
