'use strict';

/**
 * Brand-name and contract-identifier regression guard for Mken (mken.live).
 *
 * Verifies:
 *  1. User-visible English brand text is "Mken" (never "Makkan") across:
 *     - Next.js i18n dictionaries (ar/* and en/*)
 *     - Static/generated i18n assets (mkn-i18n-dict.json, mkn-i18n.js)
 *     - SEO metadata (marketingPageMeta, platformHomeJsonLd, tenantPageMetadata,
 *       RootLayout keywords, login/register/forgot-password layouts)
 *     - ZATCA QR fallback seller name and exported iCal PRODID
 *     - All user-visible UI, legal, email/notification, and public surfaces
 *       (excluding explicitly allowlisted non-display Ronaq contract identifiers)
 *  2. Ronaq delivery contract identifiers remain strictly intact:
 *     - Outbound HTTP headers: X-Makkan-Timestamp, X-Makkan-Signature, X-Makkan-Merchant-Ref
 *     - Enum values & fields: makkan_ops, makkan_api, makkan_commission_rate_bps,
 *       makkan_commission_sar, makkanCommissionRateBps, makkanCommissionSar
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, 'mkn-theme', 'node_modules', pkg),
    path.join(ROOT, '..', '..', 'mkn-theme', 'node_modules', pkg),
    pkg,
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error(`Could not resolve ${pkg}`);
}

const ts = resolveFromTheme('typescript');

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(
    src.replace(/\bimport\.meta\.url\b/g, 'require("node:url").pathToFileURL(__filename).href'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: fullPath,
    }
  ).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith('@/') || id.startsWith('./') || id.startsWith('../')) {
      const base = id.startsWith('@/')
        ? path.join('mkn-theme', 'src', id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.json`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
      ];
      const found = candidates.find((c) => {
        const p = path.join(ROOT, c);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`missing module ${id} (from ${rel})`);
      if (found.endsWith('.json')) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      }
      return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.next' ||
      entry.name === '.git' ||
      entry.name === '.vercel' ||
      entry.name === 'dist'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|cjs|mjs|json|html|webmanifest|svg)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripAllowedTokens(line, allowedTokens) {
  let cleaned = line;
  const sorted = [...allowedTokens].sort((a, b) => b.length - a.length);
  for (const token of sorted) {
    cleaned = cleaned.split(token).join('');
  }
  return cleaned;
}

async function run() {
  console.log('=== Mken Brand-Name & Contract Identifiers Guard ===');

  // -------------------------------------------------------------------------
  // 1. i18n dictionaries (en & ar) use "Mken", never "Makkan"
  // -------------------------------------------------------------------------
  const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
  assert.equal(i18n.t('en', 'brand.name'), 'Mken');
  assert.equal(i18n.t('en', 'footer.poweredBy'), 'Powered by Mken');
  assert.ok(i18n.t('en', 'brand.platformTitle').startsWith('Mken'));
  for (const [loc, dict] of Object.entries(i18n.DICTIONARIES)) {
    for (const [key, val] of Object.entries(dict)) {
      assert.equal(
        /makkan/i.test(String(val)),
        false,
        `Forbidden "Makkan" found in dictionary ${loc}.${key}: ${val}`
      );
    }
  }
  console.log('  ✓ Next.js i18n dictionaries (en/ar) use "Mken" and contain zero "Makkan"');

  // -------------------------------------------------------------------------
  // 2. Static/generated i18n runtime & JSON dictionary
  // -------------------------------------------------------------------------
  const staticDictPath = path.join(ROOT, 'mkn-theme/public/js/mkn-i18n-dict.json');
  const staticDictRaw = fs.readFileSync(staticDictPath, 'utf8');
  assert.equal(/makkan/i.test(staticDictRaw), false, 'mkn-i18n-dict.json must contain zero "Makkan"');
  const staticDict = JSON.parse(staticDictRaw);
  assert.equal(staticDict['مكّن'], 'Mken');
  assert.equal(staticDict['منصة مكّن'], 'Mken Platform');
  assert.equal(staticDict['منصة مَكِّن'], 'Mken Platform');
  assert.equal(staticDict['لوحة التحكم المركزية — منصة مكّن'], 'Central Dashboard — Mken Platform');
  assert.equal(staticDict['تسجيل الدخول إلى منصة مكّن'], 'Sign In to Mken');

  const staticRuntimeSrc = fs.readFileSync(path.join(ROOT, 'mkn-theme/public/js/mkn-i18n.js'), 'utf8');
  assert.equal(/makkan/i.test(staticRuntimeSrc), false, 'mkn-i18n.js must contain zero "Makkan"');
  assert.ok(staticRuntimeSrc.includes('"مكّن": "Mken"'));
  assert.ok(staticRuntimeSrc.includes('"منصة مكّن": "Mken Platform"'));
  console.log('  ✓ Public static i18n runtime and mkn-i18n-dict.json use "Mken"');

  // -------------------------------------------------------------------------
  // 3. SEO metadata, Open Graph, JSON-LD, and auth/root layout metadata
  // -------------------------------------------------------------------------
  const seoMod = loadTs(
    'mkn-theme/src/lib/mken/seo.ts',
    {
      '@supabase/supabase-js': { createClient: () => null },
      '@/lib/mken/tenant': {
        fetchTenantRow: async () => null,
        isPlatformSlug: () => false,
        toClientRecord: (r) => r,
      },
      '@/lib/mken/custom-domain': {
        tenantWebsiteUrl: async (slug) => `https://${slug}.mken.live/`,
        normalizeHostname: () => null,
      },
    },
    new Map()
  );

  const enMarketingMeta = seoMod.marketingPageMeta('/login', 'Sign In', 'Sign in to Mken', 'en');
  assert.equal(enMarketingMeta.openGraph.siteName, 'Mken');
  assert.equal(/makkan/i.test(JSON.stringify(enMarketingMeta)), false);

  const enTenantMeta = seoMod.tenantPageMetadata(
    {
      slug: 'demo-shop',
      name: 'Demo Shop',
      type: 'commerce',
      heroImage: '/brand/mken.png',
      logo: '/brand/mken.png',
      location: 'Riyadh',
      subtitle: 'Online store',
    },
    'https://demo-shop.mken.live',
    'storefront',
    'en'
  );
  assert.equal(enTenantMeta.title.absolute, 'Demo Shop | Mken');
  assert.equal(enTenantMeta.openGraph.siteName, 'Mken');
  assert.equal(/makkan/i.test(JSON.stringify(enTenantMeta)), false);

  const homeLdEn = seoMod.platformHomeJsonLd('en');
  const homeLdAr = seoMod.platformHomeJsonLd('ar');
  const orgEn = homeLdEn['@graph'].find((n) => n['@type'] === 'Organization');
  const swEn = homeLdEn['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
  assert.equal(orgEn.name, 'Mken');
  assert.equal(swEn.name, 'Mken Platform');
  assert.equal(/makkan/i.test(JSON.stringify(homeLdEn)), false, 'EN JSON-LD must not contain Makkan');
  assert.equal(/makkan/i.test(JSON.stringify(homeLdAr)), false, 'AR JSON-LD must not contain Makkan');

  for (const rel of [
    'mkn-theme/src/app/layout.tsx',
    'mkn-theme/src/app/login/layout.tsx',
    'mkn-theme/src/app/register/layout.tsx',
    'mkn-theme/src/app/forgot-password/layout.tsx',
    'mkn-theme/src/lib/mken/seo.ts',
    'mkn-theme/public/manifest.webmanifest',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/makkan/i.test(src), false, `${rel} must not contain "Makkan"`);
  }
  console.log('  ✓ SEO metadata, OG siteName, JSON-LD, root & auth layouts use "Mken"');

  // -------------------------------------------------------------------------
  // 4. Calendar ZATCA QR fallback seller name & iCal PRODID
  // -------------------------------------------------------------------------
  const calEngine = loadTs('mkn-theme/src/lib/calendar/engine.ts');
  const qrB64 = calEngine.buildZatcaQrTlv({
    sellerName: '',
    vatNumber: '300000000000003',
    timestampIso: '2026-12-30T10:00:00Z',
    totalWithVat: 115,
    vatAmount: 15,
  });
  const qrBuf = Buffer.from(qrB64, 'base64');
  assert.equal(qrBuf[0], 1);
  const sellerLen = qrBuf[1];
  const decodedSeller = qrBuf.subarray(2, 2 + sellerLen).toString('utf8');
  assert.equal(decodedSeller, 'Mken Merchant');

  const hospEngine = loadTs('mkn-theme/src/lib/calendar/hospitality-engine.ts');
  const ics = hospEngine.buildUnitIcalFeed({
    tenantSlug: 'rewaq',
    unitPublicSlug: 'suite-1',
    bookings: [],
    now: new Date('2026-12-30T10:00:00Z'),
  });
  assert.ok(ics.includes('PRODID:-//Mken//Hospitality Calendar Feed//EN'));
  assert.equal(/makkan/i.test(ics), false);
  console.log('  ✓ ZATCA QR fallback seller name and iCal PRODID use "Mken"');

  // -------------------------------------------------------------------------
  // 5. User-visible surfaces scan (allowlisting ONLY non-display Ronaq contract fields)
  // -------------------------------------------------------------------------
  const NON_DISPLAY_ALLOWLIST = {
    'mkn-theme/src/app/admin/delivery/page.tsx': [
      'setMakkanCommissionRateBps',
      'makkanCommissionRateBps',
      'makkanCommissionSar',
    ],
    'mkn-theme/src/app/api/admin/delivery/settings/route.ts': [
      'makkanCommissionRateBps',
    ],
  };

  const uiScanRoots = [
    'mkn-theme/src/app',
    'mkn-theme/src/components',
    'mkn-theme/src/content',
    'mkn-theme/src/lib/i18n',
    'mkn-theme/public',
  ];
  const violations = [];
  for (const scanRoot of uiScanRoots) {
    for (const abs of walkFiles(path.join(ROOT, scanRoot))) {
      const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
      const allowed = NON_DISPLAY_ALLOWLIST[rel] || [];
      const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (!/makkan/i.test(line)) return;
        const stripped = stripAllowedTokens(line, allowed);
        if (/makkan/i.test(stripped)) {
          violations.push(`${rel}:${idx + 1}: ${line.trim().slice(0, 140)}`);
        }
      });
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Found unexpected "Makkan" in user-visible/public surfaces:\n${violations.join('\n')}`
  );
  console.log('  ✓ All user-visible app, component, content, i18n, and public files are clean');

  // -------------------------------------------------------------------------
  // 6. Ronaq contract identifiers MUST remain intact (X-Makkan-* & makkan_*)
  // -------------------------------------------------------------------------
  const ronaqClient = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-client.ts');
  const capturedCreateHeaders = [];
  const createRes = await ronaqClient.createRonaqDeliveryTask(
    {
      apiBaseUrl: 'https://sandbox.ronaq.test/v1',
      apiKey: 'test_key',
      webhookSecret: 'test_secret',
      merchantExternalId: 'merchant-ext-1',
      fetchImpl: async (_url, init) => {
        capturedCreateHeaders.push(init.headers);
        return {
          ok: true,
          status: 201,
          text: async () => JSON.stringify({ task_id: 'rnq_1', status: 'created' }),
        };
      },
    },
    {
      idempotency_key: 'mken:demo:ord1',
      external_order_ref: 'demo:ord1',
      merchant_ref: 'merchant-ext-1',
      pickup: { contact_name: 'Shop', phone: '0550000000', city: 'Madinah', district: 'A', address: 'St 1' },
      dropoff: { contact_name: 'Cust', phone: '0551111111', city: 'Madinah', district: 'B', address: 'St 2' },
      parcel: { description: 'Order', weight_kg: 1, declared_value_sar: 100, insured: false, liability_cap_sar: 0 },
      payment: { cod_amount_sar: 0, currency: 'SAR' },
      callback_url: 'https://www.mken.live/api/webhooks/ronaq/demo',
    }
  );
  assert.equal(createRes.ok, true);
  assert.equal(capturedCreateHeaders.length, 1);
  assert.ok(capturedCreateHeaders[0]['X-Makkan-Timestamp'], 'X-Makkan-Timestamp header must be sent');
  assert.ok(
    String(capturedCreateHeaders[0]['X-Makkan-Signature']).startsWith('sha256='),
    'X-Makkan-Signature header must be sent'
  );
  assert.equal(
    capturedCreateHeaders[0]['X-Makkan-Merchant-Ref'],
    'merchant-ext-1',
    'X-Makkan-Merchant-Ref header must be sent'
  );

  let capturedCancelHeaders = null;
  let capturedCancelBody = null;
  const cancelRes = await ronaqClient.cancelRonaqDeliveryTask(
    {
      apiBaseUrl: 'https://sandbox.ronaq.test/v1',
      apiKey: 'test_key',
      webhookSecret: 'test_secret',
      merchantExternalId: 'merchant-ext-1',
      fetchImpl: async (_url, init) => {
        capturedCancelHeaders = init.headers;
        capturedCancelBody = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => '{}' };
      },
    },
    'rnq_1',
    'ops_cancel',
    'makkan_ops'
  );
  assert.equal(cancelRes.ok, true);
  assert.ok(capturedCancelHeaders['X-Makkan-Timestamp']);
  assert.ok(capturedCancelHeaders['X-Makkan-Signature']);
  assert.equal(capturedCancelHeaders['X-Makkan-Merchant-Ref'], 'merchant-ext-1');
  assert.equal(capturedCancelBody.requested_by, 'makkan_ops');

  const ronaqTypes = loadTs('mkn-theme/src/lib/mken/ronaq-delivery-types.ts');
  const ledger = ronaqTypes.calculateDeliveryLedger({
    feePayer: 'customer',
    deliveryFeeSar: 20,
    makkanCommissionRateBps: 1000,
    ronaqShareMode: 'fixed',
    ronaqShareValue: 15,
    insuranceFeeSar: 0,
    codAmountSar: 0,
  });
  assert.equal(ledger.makkanCommissionRateBps, 1000);
  assert.equal(ledger.makkanCommissionSar, 2);

  const contractChecks = [
    ['mkn-theme/src/lib/mken/ronaq-delivery-service.ts', ['makkan_api', 'makkan_commission_rate_bps', 'makkan_commission_sar']],
    ['mkn-theme/src/lib/mken/ronaq-delivery-settings.ts', ['makkanCommissionRateBps']],
    ['mkn-theme/src/lib/mken/ronaq-delivery-types.ts', ['makkan_api', 'makkanCommissionRateBps', 'makkanCommissionSar']],
    ['mkn-theme/src/app/api/admin/delivery/settings/route.ts', ['makkanCommissionRateBps']],
    ['mkn-theme/src/app/admin/delivery/page.tsx', ['makkanCommissionRateBps', 'makkanCommissionSar']],
    ['supabase/migrations/20261220000000_ronaq_delivery_integration.sql', ['makkan_api', 'makkan_commission_rate_bps', 'makkan_commission_sar']],
  ];
  for (const [rel, tokens] of contractChecks) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const token of tokens) {
      assert.ok(src.includes(token), `Contract identifier "${token}" missing from ${rel}`);
    }
  }
  console.log('  ✓ Ronaq contract headers (X-Makkan-*) and identifiers (makkan_*, makkanCommission*) verified intact');
  console.log('\n✅ All Mken brand-name & Ronaq contract guard tests passed!');
}

run().catch((err) => {
  console.error('❌ Brand-name guard failed:', err);
  process.exit(1);
});
