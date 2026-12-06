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

  const exportRoute = read('mkn-theme/src/app/api/contacts/export/route.ts');
  assert.ok(exportRoute.includes('resolveTenantScope'));
  assert.ok(exportRoute.includes('.eq("tenant_slug", slug)') || exportRoute.includes('scope.slug'));
  assert.ok(exportRoute.includes('listTenantCustomerRows(scope.slug'));
  assert.ok(!exportRoute.includes('searchParams.get("tenant")'));
  assert.ok(!exportRoute.includes('refresh_token'));
  assert.ok(!exportRoute.includes('access_token'));

  const directory = read('mkn-theme/src/lib/mken/customer-directory.ts');
  assert.ok(directory.includes('.eq("tenant_slug", slug)'));
  assert.ok(directory.includes('onlyTenant'));

  const contactsRoute = read('mkn-theme/src/app/api/google-contacts/route.ts');
  assert.ok(contactsRoute.includes('resolveTenantScope'));
  assert.ok(!contactsRoute.includes('refresh_token'));
  assert.ok(!contactsRoute.includes('access_token'));

  const bookingRoute = read('mkn-theme/src/app/api/contacts/sync-booking/route.ts');
  assert.ok(bookingRoute.includes('.eq("tenant_slug", tenant)'));
  assert.ok(bookingRoute.includes('.eq("id", appointmentId)'));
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
