'use strict';

const siteUrl = 'https://mken.live';

let seedMap = {};
try {
  seedMap = JSON.parse(process.env.ADMIN_SEED_PASSWORDS || '{}');
} catch {
  seedMap = {};
}

const testAccounts = [
  { email: 'admin@mken.live', envVar: 'MKEN_ADMIN_PASSWORD', slug: 'admin' },
  { email: 'almahrusa@mken.live', envVar: 'MAHROUSA_ADMIN_PASSWORD', slug: 'almahrusa' },
  { email: 'almahrosa@mken.live', envVar: 'MAHROUSA_ADMIN_PASSWORD', slug: 'almahrosa' },
  { email: 'almasabi@mken.live', envVar: 'ALMASABI_ADMIN_PASSWORD', slug: 'almasabi' },
  { email: 'demo@mken.live', envVar: 'DEMO_ADMIN_PASSWORD', slug: 'demo' }
];

function passwordForAccount(acc) {
  return (process.env[acc.envVar] || seedMap[acc.slug] || '').trim();
}

async function testNextLogin() {
  console.log(`📡 Testing Next.js login endpoint: ${siteUrl}/api/admin/login ...\n`);

  const missing = testAccounts.filter((acc) => !passwordForAccount(acc)).map((acc) => acc.envVar);
  if (missing.length > 0) {
    console.error(`❌ متغيرات كلمات المرور ناقصة في البيئة: ${[...new Set(missing)].join(', ')} (أو ADMIN_SEED_PASSWORDS).`);
    process.exit(1);
  }

  for (const acc of testAccounts) {
    const email = acc.email;
    const password = passwordForAccount(acc);
    try {
      const res = await fetch(`${siteUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const status = res.status;
      const data = await res.json();

      if (status === 200 && data.success) {
        console.log(`✅ SUCCESS for ${email}:`, data.message || 'Login OK');
      } else {
        console.error(`❌ FAILED for ${email} (Status ${status}):`, data.message || data.error || JSON.stringify(data));
      }
    } catch (err) {
      console.error(`❌ ERROR for ${email}:`, err.message);
    }
  }
}

testNextLogin().catch(console.error);
