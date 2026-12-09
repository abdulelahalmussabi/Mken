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

async function run() {
  const coreUrl = pathToFileURL(
    path.join(__dirname, '..', 'mkn-theme', 'src', 'lib', 'mken', 'logo-to-svg-core.mjs')
  ).href;
  const core = await import(coreUrl);

  const {
    MAX_LOGO_SVG_INPUT_BYTES,
    canAccessPlatformLogoAdmin,
    sanitizeLogoSvg,
    hasUnsafeSvgContent,
    handleLogoToSvgPost,
  } = core;

  // 1. Sanitizer strips <script>, onload / on* attributes, <foreignObject>, and external hrefs
  const maliciousSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" onload="alert(1)">',
    '  <defs><linearGradient id="grad1"><stop offset="0%" stop-color="#fff"/></linearGradient></defs>',
    '  <script>alert("xss")</script>',
    '  <foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml">bad</div></foreignObject>',
    '  <a href="https://evil.example/phish"><rect width="10" height="10" onclick="steal()" fill="url(#grad1)"/></a>',
    '  <image xlink:href="javascript:alert(2)" width="10" height="10"/>',
    '  <path d="M0 0 L50 50 L0 50 Z" fill="#f59e0b"/>',
    '</svg>',
  ].join('\n');

  const cleaned = sanitizeLogoSvg(maliciousSvg);
  assert.ok(cleaned.includes('<svg'), 'sanitized output must remain a valid <svg>');
  assert.ok(cleaned.includes('<path'), 'sanitized output must keep safe vector paths');
  assert.ok(!/<script\b/i.test(cleaned), 'sanitizer must remove <script>');
  assert.ok(!/<foreignObject\b/i.test(cleaned), 'sanitizer must remove <foreignObject>');
  assert.ok(!/\bonload\s*=/i.test(cleaned), 'sanitizer must remove onload attribute');
  assert.ok(!/\bonclick\s*=/i.test(cleaned), 'sanitizer must remove onclick attribute');
  assert.ok(!/evil\.example/i.test(cleaned), 'sanitizer must remove external href');
  assert.ok(!/javascript:/i.test(cleaned), 'sanitizer must remove javascript: href');
  assert.strictEqual(hasUnsafeSvgContent(cleaned), false, 'cleaned SVG must pass safety check');

  // 2. RBAC guard rejects non-platform-admins
  assert.strictEqual(canAccessPlatformLogoAdmin(null), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'client', clientSlug: 'rewa' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', queueRole: 'counter_agent' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', queueRole: 'receptionist' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super', access: 'sales' }), false);
  assert.strictEqual(canAccessPlatformLogoAdmin({ role: 'super' }), true);

  // 3. Route rejects unauthenticated callers (401)
  const unauthRes = await handleLogoToSvgPost(
    makeMultipartRequest(TINY_PNG, 'logo.png', 'image/png'),
    { readSession: async () => null }
  );
  assert.strictEqual(unauthRes.status, 401, 'unauthenticated request must return 401');

  // 4. Route rejects tenant users, queue staff, and sales staff (403)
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

  // 5. Route rejects files larger than 2 MB (413)
  const oversized = Buffer.alloc(MAX_LOGO_SVG_INPUT_BYTES + 1, 0);
  TINY_PNG.copy(oversized, 0);
  const bigRes = await handleLogoToSvgPost(
    makeMultipartRequest(oversized, 'huge.png', 'image/png'),
    { readSession: async () => ({ role: 'super', email: 'admin@mken.live' }) }
  );
  assert.strictEqual(bigRes.status, 413, 'files over 2 MB must return 413');

  // 6. Route rejects unsupported MIME / magic bytes (400)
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

  // 7. Route succeeds for platform admin with a valid PNG and returns sanitized SVG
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

  console.log('PASS: logo-to-svg sanitizer, RBAC, and file-size tests');
}

run().catch((err) => {
  console.error('FAIL: logo-to-svg tests:', err);
  process.exit(1);
});
