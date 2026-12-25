'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function loadTs(rel, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  cache.set(rel, mod.exports);
  const localRequire = (id) => {
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => fs.existsSync(path.join(ROOT, candidate)));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, cache);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function run() {
  const fmt = loadTs('mkn-theme/src/lib/mken/contact-format.ts');

  assert.equal(fmt.normalizeSaudiE164('0551234567'), '+966551234567');
  assert.equal(fmt.normalizeSaudiE164('551234567'), '+966551234567');
  assert.equal(fmt.normalizeSaudiE164('+966 55 123 4567'), '+966551234567');
  assert.equal(fmt.normalizeSaudiE164('966551234567'), '+966551234567');
  assert.equal(fmt.normalizeSaudiE164('00966551234567'), '+966551234567');
  assert.equal(fmt.normalizeSaudiE164('123'), null);
  assert.equal(fmt.normalizeSaudiE164(''), null);
  assert.equal(fmt.normalizeSaudiE164('+14155552671'), null);

  const arabic = [{
    tenantSlug: 'shop-a',
    name: 'محمد العلي',
    phone: '+966551234567',
    email: 'm@example.com',
  }];
  const vcf = fmt.toVCard(arabic);
  assert.ok(vcf.includes('BEGIN:VCARD\r\n'), 'vCard starts a card');
  assert.ok(vcf.includes('VERSION:3.0\r\n'), 'vCard 3.0');
  assert.ok(vcf.includes('FN;CHARSET=UTF-8:محمد العلي'), 'Arabic FN');
  assert.ok(vcf.includes('N;CHARSET=UTF-8:;محمد العلي;;;'), 'Arabic N');
  assert.ok(vcf.includes('TEL;TYPE=CELL:+966551234567'));
  assert.ok(vcf.includes('END:VCARD'));
  assert.ok(!vcf.replace(/\r\n/g, '').includes('\n'), 'vCard uses CRLF only');

  const csv = fmt.toGoogleContactsCsv(arabic);
  assert.equal(csv.charCodeAt(0), 0xfeff, 'UTF-8 BOM for Google Contacts');
  assert.ok(csv.includes('Name,Given Name,Family Name,Phone 1 - Type,Phone 1 - Value'));
  assert.ok(csv.includes('محمد العلي'));
  assert.ok(csv.includes('+966551234567'));
  assert.ok(csv.includes('Mobile'));
  assert.ok(csv.includes('* myContacts ::: عملاء مكّن'));
  assert.ok(csv.includes('\r\n'));

  const quoted = fmt.toGoogleContactsCsv([{
    tenantSlug: 'shop-a',
    name: 'علي، "أبو فهد"',
    phone: '+966551111111',
  }]);
  assert.ok(quoted.includes('"علي، ""أبو فهد"""'));

  const mixed = [
    { tenantSlug: 'shop-a', name: 'محمد', phone: '0551111111', createdAt: '2026-12-01T00:00:00.000Z' },
    { tenantSlug: 'shop-b', name: 'سارة', phone: '0552222222', createdAt: '2026-12-02T00:00:00.000Z' },
    { tenantSlug: 'Shop-A', name: 'خالد', phone: '0551111111', createdAt: '2026-12-03T00:00:00.000Z', resourceName: 'people/c1' },
    { tenantSlug: 'shop-a', name: 'بدون جوال', phone: '123', createdAt: '2026-12-03T00:00:00.000Z' },
  ];
  const all = fmt.contactsForExport(mixed, 'shop-a', { scope: 'all' });
  assert.equal(all.contacts.length, 1, 'one contact per phone inside the tenant');
  assert.equal(all.contacts[0].name, 'خالد', 'keep the row that already has a Google resource');
  assert.equal(all.contacts[0].phone, '+966551111111');
  assert.equal(all.skipped, 1);
  const card = fmt.toVCard(all.contacts);
  assert.ok(!card.includes('سارة'));
  assert.ok(!card.includes('0552222222'));
  assert.ok(!card.includes('shop-b'));

  const since = fmt.contactsForExport(mixed, 'shop-a', { scope: 'since', since: '2026-12-02T00:00:00.000Z' });
  assert.equal(since.contacts.length, 1);
  assert.equal(since.contacts[0].name, 'خالد');
  const none = fmt.contactsForExport(mixed, 'shop-a', { scope: 'since', since: '2026-12-04T00:00:00.000Z' });
  assert.equal(none.contacts.length, 0);
  const other = fmt.contactsForExport(mixed, 'shop-b', { scope: 'all' });
  assert.equal(other.contacts.length, 1);
  assert.equal(other.contacts[0].name, 'سارة');
  assert.deepEqual(fmt.onlyTenant(mixed, 'shop-b').map((row) => row.name), ['سارة']);

  const status = fmt.toPublicContactsStatus({
    enabled: true,
    refresh_token: 'secret-refresh-token',
    access_token: 'secret-access-token',
    sync_status: 'ok',
    last_error: null,
  }, true);
  const dumped = JSON.stringify(status);
  assert.equal(status.connected, true);
  assert.equal(status.enabled, true);
  assert.ok(!dumped.includes('secret-refresh-token'));
  assert.ok(!dumped.includes('secret-access-token'));
  const missing = fmt.toPublicContactsStatus({ refresh_token: 'secret-refresh-token' }, false);
  assert.equal(missing.migrationApplied, false);
  assert.equal(missing.connected, false);
  assert.ok(!JSON.stringify(missing).includes('secret-refresh-token'));

  assert.equal(fmt.isMissingSchemaError({ code: 'PGRST205', message: 'schema cache' }), true);
  assert.equal(fmt.isMissingSchemaError({ code: '42703', message: 'column does not exist' }), true);
  assert.equal(fmt.isMissingSchemaError(null), false);
  assert.equal(fmt.chunkList([1, 2, 3, 4, 5], 2).length, 3);
  const person = fmt.googlePersonBody({ name: 'محمد', phone: '+966551234567', email: 'a@b.c' });
  assert.ok(person.updateMask.includes('names'));
  assert.ok(!JSON.stringify(person).includes('token'));

  assert.equal(fmt.preferredCustomerName('محمد', 'سارة', true), 'محمد');
  assert.equal(fmt.preferredCustomerName('عميل', 'سارة', true), 'سارة');
  assert.equal(fmt.preferredCustomerName('', 'سارة', true), 'سارة');
  assert.equal(fmt.preferredCustomerName('محمد', 'سارة', false), 'سارة');

  const almahrusa = fmt.customersFromAppointments([
    { tenantSlug: 'almahrusa', customerName: '', phone: '0551111111', createdAt: '2026-12-06T00:00:00.000Z' },
    { tenantSlug: 'almahrusa', customerName: 'أحمد', phone: '966551111111', createdAt: '2026-12-01T00:00:00.000Z' },
    { tenantSlug: 'almahrusa', customerName: 'سارة', phone: '0551111111', createdAt: '2026-12-05T00:00:00.000Z' },
    { tenantSlug: 'almahrusa', customerName: 'نورة', phone: '0553333333', createdAt: '2026-12-04T00:00:00.000Z' },
    { tenantSlug: 'other', customerName: 'خالد', phone: '0552222222', createdAt: '2026-12-06T00:00:00.000Z' },
    { tenantSlug: 'almahrusa', customerName: '', phone: '0554444444', createdAt: '2026-12-02T00:00:00.000Z' },
    { tenantSlug: 'almahrusa', customerName: 'بدون', phone: '123', createdAt: '2026-12-06T00:00:00.000Z' },
  ], 'almahrusa');
  assert.equal(almahrusa.length, 3);
  const byPhone = Object.fromEntries(almahrusa.map((row) => [row.phone, row.name]));
  assert.equal(byPhone['+966551111111'], 'سارة');
  assert.equal(byPhone['+966553333333'], 'نورة');
  assert.equal(byPhone['+966554444444'], 'عميل');
  assert.equal(fmt.customersFromAppointments(almahrusa, 'almahrusa').length, fmt.customersFromAppointments([
    ...almahrusa.map((row) => ({ tenantSlug: 'almahrusa', customerName: row.name, phone: row.phone, createdAt: '2026-12-06T00:00:00.000Z' })),
  ], 'almahrusa').length);

  const now = Date.parse('2026-12-06T12:00:00.000Z');
  assert.equal(fmt.isRunningStale('running', '2026-12-06T11:49:00.000Z', now), true);
  assert.equal(fmt.isRunningStale('running', '2026-12-06T11:51:00.000Z', now), false);
  assert.equal(fmt.isRunningStale('running', new Date(now - 10 * 60 * 1000).toISOString(), now), true);
  assert.equal(fmt.isRunningStale('done', '2026-12-06T10:00:00.000Z', now), false);
  assert.equal(fmt.isRunningStale('running', null, now), true);
  const staleStatus = fmt.toPublicContactsStatus({
    enabled: true,
    refresh_token: 'secret-refresh-token',
    sync_status: 'running',
    updated_at: '2020-01-01T00:00:00.000Z',
  }, true);
  assert.equal(staleStatus.stale, true);
  assert.equal(staleStatus.status, 'running');
  assert.ok(!JSON.stringify(staleStatus).includes('secret-refresh-token'));
  assert.equal(fmt.backfillOutcome({ contacts: 0, failures: 0, synced: 0, timedOut: false }), 'done');
  assert.equal(fmt.backfillOutcome({ contacts: 4, failures: 0, synced: 4, timedOut: false }), 'done');
  assert.equal(fmt.backfillOutcome({ contacts: 4, failures: 1, synced: 3, timedOut: false }), 'partial');
  assert.equal(fmt.backfillOutcome({ contacts: 4, failures: 4, synced: 0, timedOut: false }), 'error');
  assert.equal(fmt.backfillOutcome({ contacts: 4, failures: 0, synced: 1, timedOut: true }), 'partial');

  const exportRoute = read('mkn-theme/src/app/api/contacts/export/route.ts');
  assert.ok(exportRoute.includes('gatedTenantScope') || exportRoute.includes('resolveTenantScope'));
  assert.ok(exportRoute.includes('.eq("tenant_slug", slug)') || exportRoute.includes('scope.slug'));
  assert.ok(exportRoute.includes('backfillCustomersFromAppointments(scope.slug)'));
  assert.ok(exportRoute.indexOf('backfillCustomersFromAppointments') < exportRoute.indexOf('listTenantCustomerRows'));
  assert.ok(exportRoute.includes('listTenantCustomerRows(scope.slug'));
  assert.ok(!exportRoute.includes('searchParams.get("tenant")'));
  assert.ok(!exportRoute.includes('refresh_token'));
  assert.ok(!exportRoute.includes('access_token'));

  const directory = read('mkn-theme/src/lib/mken/customer-directory.ts');
  assert.ok(directory.includes('.eq("tenant_slug", slug)'));
  assert.ok(directory.includes('onlyTenant'));

  const contactsRoute = read('mkn-theme/src/app/api/google-contacts/route.ts');
  assert.ok(contactsRoute.includes('gatedTenantScope') || contactsRoute.includes('resolveTenantScope'));
  assert.ok(contactsRoute.includes('export const maxDuration = 300'));
  assert.ok(contactsRoute.includes('requestContactsBackfill'));
  assert.ok(!contactsRoute.includes('refresh_token'));
  assert.ok(!contactsRoute.includes('access_token'));

  const callbackRoute = read('mkn-theme/src/app/api/google-contacts/callback/route.ts');
  assert.ok(callbackRoute.includes('export const maxDuration = 300'));

  const bookingRoute = read('mkn-theme/src/app/api/contacts/sync-booking/route.ts');
  assert.ok(bookingRoute.includes('.eq("tenant_slug", tenant)'));
  assert.ok(bookingRoute.includes('.eq("id", appointmentId)'));
  assert.ok(bookingRoute.includes('upsertCustomerFromBooking'));
  assert.ok(bookingRoute.includes('preserveExistingName: true'));
  assert.ok(!bookingRoute.includes('body.customerName'));
  assert.ok(!bookingRoute.includes('body.phone'));
  assert.ok(!bookingRoute.includes('body.name'));

  const contactsLib = read('mkn-theme/src/lib/mken/google-contacts.ts');
  assert.ok(contactsLib.includes('https://www.googleapis.com/auth/contacts'));
  assert.ok(!contactsLib.includes('business.manage'));
  assert.ok(!contactsLib.includes('google_refresh_token'));
  assert.ok(contactsLib.includes('batchCreateContacts'));
  assert.ok(contactsLib.includes('batchUpdateContacts'));
  assert.ok(contactsLib.includes('revokeGoogleOAuthToken'));
  assert.ok(!contactsLib.includes('include_granted_scopes'));
  assert.ok(contactsLib.includes('backfillCustomersFromAppointments'));
  assert.ok(contactsLib.includes('const SYNC_BUDGET_MS = 210_000'));
  assert.ok(contactsLib.includes('finally'));
  assert.ok(contactsLib.includes('finalizeBackfill'));
  assert.ok(contactsLib.includes('after(() => run())'));
  assert.ok(contactsLib.includes('isRunningStale'));
  const backfillAt = contactsLib.indexOf('backfillCustomersFromAppointments(key)');
  const prepareAt = contactsLib.indexOf('const prepared = await prepareSync(key)');
  assert.ok(backfillAt > 0 && prepareAt > backfillAt);

  const appointments = read('mkn-theme/src/lib/mken/appointments.ts');
  assert.ok(appointments.includes('upsertCustomerFromBooking'));
  assert.ok(appointments.includes('preserveExistingName: true'));

  const { resolveUiSource } = require('./_i18n-source.cjs');
  const settings = resolveUiSource(read('mkn-theme/src/components/GoogleContactsSettings.tsx'));
  assert.ok(settings.includes('customerCount'));
  assert.ok(settings.includes('syncedCount'));
  assert.ok(settings.includes('إعادة المزامنة'));
  assert.ok(settings.includes('stale'));

  const bookingTools = read('mkn-theme/src/server/platform/_lib/whatsapp-booking-tools.js');
  assert.ok(bookingTools.includes("from('mken_customers')"));
  assert.ok(bookingTools.includes('rememberBookingCustomer'));

  const gbp = read('mkn-theme/src/lib/mken/gbp.ts');
  assert.ok(gbp.includes('https://www.googleapis.com/auth/business.manage'));
  assert.ok(!gbp.includes('auth/contacts'));

  const migration = read('db/migrations/2026-12-06-google-contacts-sync.sql');
  assert.ok(migration.includes('google_contact_resource_name'));
  assert.ok(migration.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migration.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migration.includes('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_google_contacts_sync TO service_role'));
  assert.ok(migration.includes('REVOKE ALL ON TABLE public.mken_google_contacts_sync FROM PUBLIC, anon, authenticated'));
  assert.ok(!/apply_migration|supabase db push/i.test(migration));

  console.log('contact export tests passed');
}

run();
