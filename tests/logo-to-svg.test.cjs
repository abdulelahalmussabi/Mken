'use strict';

const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

// Minimal valid 1x1 red PNG (68 bytes)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function makeMultipartRequest(fileBuffer, filename, contentType) {
  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: contentType });
  form.append('file', blob, filename);
  return new Request('http://localhost/api/admin/logo-to-svg', {
    method: 'POST',
    body: form,
  });
}

function makePutRequest(payload) {
  return new Request('http://localhost/api/admin/logo-to-svg', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function run() {
  const coreUrl = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'mken', 'logo-to-svg-core.mjs')
  ).href;
  const core = await import(coreUrl);

  const {
    LOGO_STORAGE_BUCKET,
    MAX_LOGO_SVG_INPUT_BYTES,
    canAccessPlatformLogoAdmin,
    isValidClientSlug,
    sanitizeLogoSvg,
    hasUnsafeSvgContent,
    handleLogoToSvgPost,
    handleLogoToSvgPut,
  } = core;

  // 1. Sanitizer strips <script>, <style>, onload/on*, <foreignObject>, external hrefs,
  //    and external url(...) / @import in style, fill, and stroke attributes
  const maliciousSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" onload="alert(1)">',
    '  <defs><linearGradient id="grad1"><stop offset="0%" stop-color="#fff"/></linearGradient></defs>',
    '  <style>@import url("https://evil.example/a.css"); rect { fill: url(https://evil.example/b.svg#x); }</style>',
    '  <script>alert("xss")</script>',
    '  <foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml">bad</div></foreignObject>',
    '  <a href="https://evil.example/phish"><rect width="10" height="10" onclick="steal()" fill="url(#grad1)"/></a>',
    '  <rect width="10" height="10" style="background:url(https://evil.example/track.png); @import url(https://evil.example/x.css)"/>',
    '  <rect width="10" height="10" fill="url(https://evil.example/fill.svg#p)" stroke="url(http://evil.example/stroke.svg#s)"/>',
    '  <image xlink:href="javascript:alert(2)" width="10" height="10"/>',
    '  <path d="M0 0 L50 50 L0 50 Z" fill="#f59e0b"/>',
    '</svg>',
  ].join('\n');

  const cleaned = sanitizeLogoSvg(maliciousSvg);
  assert.ok(cleaned.includes('<svg'), 'sanitized output must remain a valid <svg>');
  assert.ok(cleaned.includes('<path'), 'sanitized output must keep safe vector paths');
  assert.ok(cleaned.includes('url(#grad1)'), 'sanitized output must preserve safe internal #fragment fill');
  assert.ok(!/<script\b/i.test(cleaned), 'sanitizer must remove <script>');
  assert.ok(!/<style\b/i.test(cleaned), 'sanitizer must remove <style>');
  assert.ok(!/<foreignObject\b/i.test(cleaned), 'sanitizer must remove <foreignObject>');
  assert.ok(!/\bonload\s*=/i.test(cleaned), 'sanitizer must remove onload attribute');
  assert.ok(!/\bonclick\s*=/i.test(cleaned), 'sanitizer must remove onclick attribute');
  assert.ok(!/evil\.example/i.test(cleaned), 'sanitizer must remove external href and external url(...)');
  assert.ok(!/@import/i.test(cleaned), 'sanitizer must remove @import');
  assert.ok(!/javascript:/i.test(cleaned), 'sanitizer must remove javascript: href');
  assert.strictEqual(hasUnsafeSvgContent(cleaned), false, 'cleaned SVG must pass safety check');

  // 2. RBAC guard rejects non-platform-admins
  assert.strictEqual(canAccessPlatformLogoAdmin(null), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'client', clientSlug: 'rewa' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', queueRole: 'counter_agent' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', queueRole: 'receptionist' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', access: 'sales' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super' }), true);

  // 3. Slug validation (/^[a-z0-9-]{1,63}$/)
  assert.strictEqual(isValidClientSlug('rewa-salon-1'), true);
  assert.strictEqual(isValidClientSlug('a'.repeat(63)), true);
  assert.strictEqual(isValidClientSlug(''), false);
  assert.strictEqual(isValidClientSlug('a'.repeat(64)), false);
  assert.strictEqual(isValidClientSlug('../etc'), false);
  assert.strictEqual(isValidClientSlug('Bad_Slug'), false);
  assert.strictEqual(isValidClientSlug('has space'), false);

  // 4. POST rejects unauthenticated callers (401)
  const unauthRes = await handleLogoToSvgPost(
    makeMultipartRequest(TINY_PNG, 'logo.png', 'image/png'),
    { readSession: async () => null }
  );
  assert.strictEqual(unauthRes.status, 401, 'unauthenticated request must return 401');

  // 5. POST rejects tenant users, queue staff, and sales staff (403)
  const rejectedSessions = [
    { role: 'client', email: 'tenant@example.com', clientSlug: 'rewa' },
    { role: 'super', email: 'counter@example.com', queueRole: 'counter_agent' },
    { role: 'super', email: 'reception@example.com', queueRole: 'receptionist' },
    { role: 'super', email: 'cashier@example.com', access: 'sales' },
  ];
  for (const session of rejectedSessions) {
    const res = await handleLogoToSvgPost(
      makeMultipartRequest(TINY_PNG, 'logo.png', 'image/png'),
      { readSession: async () => session }
    );
    assert.strictEqual(
      res.status,
      403,
      `non-platform-admin session (${JSON.stringify(session)}) must return 403`
    );
  }

  // 6. POST rejects files larger than 2 MB (413)
  const oversized = Buffer.alloc(MAX_LOGO_SVG_INPUT_BYTES + 1, 0);
  TINY_PNG.copy(oversized, 0);
  const bigRes = await handleLogoToSvgPost(
    makeMultipartRequest(oversized, 'huge.png', 'image/png'),
    { readSession: async () => ({ role: 'super', email: 'admin@mken.live' }) }
  );
  assert.strictEqual(bigRes.status, 413, 'files over 2 MB must return 413');

  // 7. POST rejects unsupported MIME / magic bytes (400)
  const textRes = await handleLogoToSvgPost(
    makeMultipartRequest(Buffer.from('not an image'), 'fake.png', 'image/png'),
    { readSession: async () => ({ role: 'super', email: 'admin@mken.live' }) }
  );
  assert.strictEqual(textRes.status, 400, 'spoofed non-image payload must return 400');

  const gifRes = await handleLogoToSvgPost(
    makeMultipartRequest(Buffer.from('GIF89a000000000000'), 'anim.gif', 'image/gif'),
    { readSession: async () => ({ role: 'super', email: 'admin@mken.live' }) }
  );
  assert.strictEqual(gifRes.status, 400, 'GIF must be rejected with 400');

  // 8. POST succeeds for platform admin with a valid PNG and returns sanitized SVG
  const okRes = await handleLogoToSvgPost(
    makeMultipartRequest(TINY_PNG, 'logo.png', 'image/png'),
    { readSession: async () => ({ role: 'super', email: 'admin@mken.live' }) }
  );
  assert.strictEqual(okRes.status, 200, 'platform admin with valid PNG must return 200');
  assert.strictEqual(okRes.body.success, true);
  assert.ok(
    typeof okRes.body.svg === 'string' && okRes.body.svg.includes('<svg'),
    'response must contain sanitized SVG'
  );
  assert.strictEqual(hasUnsafeSvgContent(okRes.body.svg), false);

  // 9. PUT validates clientSlug with /^[a-z0-9-]{1,63}$/ (400) and returns 404 when tenant is missing
  const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>';
  const superSession = async () => ({ role: 'super', email: 'admin@mken.live' });

  const badSlugRes = await handleLogoToSvgPut(
    makePutRequest({ svg: safeSvg, target: 'client', clientSlug: '../escape' }),
    { readSession: superSession, isPlatformSlug: () => false }
  );
  assert.strictEqual(badSlugRes.status, 400, 'invalid clientSlug must return 400');

  const missingTenantRes = await handleLogoToSvgPut(
    makePutRequest({ svg: safeSvg, target: 'client', clientSlug: 'nonexistent-tenant' }),
    {
      readSession: superSession,
      isPlatformSlug: () => false,
      fetchTenantRow: async () => null,
    }
  );
  assert.strictEqual(missingTenantRes.status, 404, 'missing tenant row must return 404');

  // 10. PUT always uploads to LOGO_STORAGE_BUCKET with upsert: false and never calls updateBucket
  const storageCalls = { buckets: [], uploadOpts: null, updateBucketCalled: false };
  const mockDb = {
    storage: {
      getBucket: async (name) => {
        storageCalls.buckets.push(name);
        return { data: { id: name, public: true } };
      },
      updateBucket: async () => {
        storageCalls.updateBucketCalled = true;
        return { data: null, error: null };
      },
      createBucket: async () => ({ data: null, error: null }),
      from: (bucket) => {
        storageCalls.buckets.push(bucket);
        return {
          upload: async (filePath, _bytes, opts) => {
            storageCalls.uploadOpts = { filePath, opts };
            return { data: { path: filePath }, error: null };
          },
          getPublicUrl: (filePath) => ({
            data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${filePath}` },
          }),
        };
      },
    },
  };

  let persistedLogo = null;
  const saveRes = await handleLogoToSvgPut(
    makePutRequest({ svg: safeSvg, target: 'client', clientSlug: 'rewa' }),
    {
      readSession: superSession,
      isPlatformSlug: () => false,
      fetchTenantRow: async (slug) => ({ tenant_slug: slug, config_data: {} }),
      getStorageDb: () => mockDb,
      updateTenantLogo: async (_slug, logo) => {
        persistedLogo = logo;
        return { client: { slug: 'rewa', logo } };
      },
    }
  );
  assert.strictEqual(saveRes.status, 200, 'valid client PUT must return 200');
  assert.strictEqual(saveRes.body.success, true);
  assert.ok(storageCalls.buckets.every((b) => b === LOGO_STORAGE_BUCKET), 'must always use LOGO_STORAGE_BUCKET');
  assert.strictEqual(storageCalls.updateBucketCalled, false, 'must never call updateBucket');
  assert.strictEqual(storageCalls.uploadOpts.opts.upsert, false, 'must upload with upsert: false');
  assert.strictEqual(storageCalls.uploadOpts.opts.contentType, 'image/svg+xml');
  assert.strictEqual(persistedLogo, saveRes.body.logo);

  console.log('PASS: logo-to-svg sanitizer, RBAC, slug/404, storage, and file-size tests');
}

run().catch((err) => {
  console.error('FAIL: logo-to-svg tests:', err);
  process.exit(1);
});
