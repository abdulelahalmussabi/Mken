'use strict';

const { createClient } = require('@supabase/supabase-js');

// We will fetch the configuration from the live website to get the supabase url and anon key
const siteUrl = 'https://mken.live';

async function testLiveLogin() {
  console.log(`📡 Fetching Supabase configuration from ${siteUrl}...`);
  try {
    const configRes = await fetch(`${siteUrl}/api/v1/auth/supabase-config`);
    if (!configRes.ok) {
      throw new Error(`Failed to fetch supabase-config: Status ${configRes.status}`);
    }
    const sbEnv = await configRes.json();
    console.log('✅ Configuration retrieved successfully.');
    console.log(`Supabase URL: ${sbEnv.supabaseUrl}`);
    console.log(`Supabase Enabled: ${sbEnv.enabled}`);

    if (!sbEnv.enabled || !sbEnv.supabaseUrl || !sbEnv.supabaseKey) {
      console.error('❌ Supabase is not configured on the live server.');
      return;
    }

    const supabase = createClient(sbEnv.supabaseUrl, sbEnv.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const email = process.env.MKEN_ADMIN_EMAIL || 'admin@mken.live';
    const password = (process.env.MKEN_ADMIN_PASSWORD || '').trim();
    if (!password) {
      console.error('❌ متغير البيئة MKEN_ADMIN_PASSWORD مطلوب لتشغيل الاختبار.');
      process.exit(1);
    }

    console.log(`⏳ Attempting direct Supabase sign-in for ${email}...`);
    const { data: authRes, error: authErr } = await supabase.auth.signInWithPassword({
      email: email,
      password: password
    });

    if (authErr) {
      console.error('❌ Login failed in Supabase Auth:', authErr.message);
      return;
    }

    console.log('✅ Supabase Auth sign-in successful!');
    console.log('User UUID:', authRes.user.id);

    console.log('⏳ Resolving tenant_slug via /api/v1/auth/tenant-client...');
    const sessionToken = authRes && authRes.session && authRes.session.access_token;
    if (!sessionToken) {
      console.error('❌ No session access token returned by Supabase Auth.');
      return;
    }

    const tenantApiRes = await fetch(`${siteUrl}/api/v1/auth/tenant-client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionToken}`
      },
      body: JSON.stringify({ action: 'resolve-session' })
    });
    const tenantPayload = await tenantApiRes.json().catch(() => ({}));

    if (!tenantApiRes.ok || !tenantPayload || !tenantPayload.success) {
      console.error('❌ Tenant resolution failed:', (tenantPayload && tenantPayload.error) || tenantApiRes.status);
      return;
    }

    console.log(`✅ Success! Tenant slug resolved: "${tenantPayload.tenantSlug}"`);
  } catch (err) {
    console.error('❌ Unexpected error during test:', err.message);
  }
}

testLiveLogin().catch(console.error);
