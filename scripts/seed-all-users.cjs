'use strict';

/**
 * Seed / Reset All Platform Admin Users in Supabase
 * - admin@mken.live (tenant: admin) -> MKEN_ADMIN_PASSWORD
 * - almahrusa@mken.live (tenant: almahrusa) -> MAHROUSA_ADMIN_PASSWORD
 * - almasabi@mken.live (tenant: almasabi) -> ALMASABI_ADMIN_PASSWORD or ADMIN_SEED_PASSWORDS
 * - demo@mken.live (tenant: demo) -> DEMO_ADMIN_PASSWORD or ADMIN_SEED_PASSWORDS
 *
 * Requires env variables — no hardcoded fallback passwords.
 */

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

async function seedAllUsers() {
  console.log('📡 Reading Supabase credentials and admin passwords from environment...');
  let supabaseUrl = process.env.SUPABASE_URL;
  let serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const envParsed = {};

  const envFiles = [
    '.env.production.local',
    '.env.local',
    '.env.vercel.production.new.pull',
    '.env.vercel.production.pull',
    '.env'
  ];
  for (const file of envFiles) {
    const fullPath = path.join(process.cwd(), file);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          const k = trimmed.slice(0, eq).trim();
          const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
          if (!envParsed[k] && v) envParsed[k] = v;
          if (!supabaseUrl && k === 'SUPABASE_URL') supabaseUrl = v;
          if (!serviceKey && k === 'SUPABASE_SERVICE_ROLE_KEY') serviceKey = v;
        }
      }
    }
  }

  if (!supabaseUrl || !serviceKey) {
    console.error('❌ Could not find SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment.');
    process.exit(1);
  }

  let seedMap = {};
  try {
    seedMap = JSON.parse(process.env.ADMIN_SEED_PASSWORDS || envParsed.ADMIN_SEED_PASSWORDS || '{}');
  } catch (e) {
    seedMap = {};
  }

  const targetUsers = [
    { email: 'admin@mken.live', slug: 'admin', name: 'الإدارة العامة (Super Admin)', envVar: 'MKEN_ADMIN_PASSWORD' },
    { email: 'almahrusa@mken.live', slug: 'almahrusa', name: 'مجموعة المحروسة', envVar: 'MAHROUSA_ADMIN_PASSWORD' },
    { email: 'almasabi@mken.live', slug: 'almasabi', name: 'مؤسسة المصعبي للتجارة', envVar: 'ALMASABI_ADMIN_PASSWORD' },
    { email: 'demo@mken.live', slug: 'demo', name: 'صالون النخبة', envVar: 'DEMO_ADMIN_PASSWORD' }
  ];

  function resolveUserPassword(u) {
    return (
      (process.env[u.envVar] || envParsed[u.envVar] || '').trim() ||
      (typeof seedMap[u.slug] === 'string' ? seedMap[u.slug].trim() : '')
    );
  }

  const missing = targetUsers.filter((u) => !resolveUserPassword(u)).map((u) => `${u.slug} (${u.envVar})`);
  if (missing.length > 0) {
    console.error(`❌ متغيرات كلمات المرور ناقصة في البيئة: ${missing.join(', ')} (أو ADMIN_SEED_PASSWORDS).`);
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  console.log('\n======================================================');
  console.log('⏳ بدء تهيئة كافة حسابات المديرين في Supabase...');
  console.log('======================================================\n');

  for (const userConfig of targetUsers) {
    const userPassword = resolveUserPassword(userConfig);
    console.log(`\n🔹 معالجة الحساب: ${userConfig.email} (${userConfig.slug})...`);
    
    // 1. Find or create user in Supabase Auth
    let userId = null;
    const { data: usersData, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
    if (listErr) {
      console.error(`❌ فشل استعلام المستخدمين في Auth:`, listErr.message);
      continue;
    }

    const existingUser = (usersData.users || []).find(u => 
      (u.email || '').toLowerCase() === userConfig.email.toLowerCase()
    );

    if (existingUser) {
      userId = existingUser.id;
      console.log(`  ℹ️ المستخدم موجود في Auth (UUID: ${userId})، جاري تحديث كلمة المرور والتأكيد...`);
      const { error: updErr } = await supabase.auth.admin.updateUserById(userId, {
        password: userPassword,
        email_confirm: true
      });
      if (updErr) {
        console.error(`  ❌ فشل تحديث كلمة المرور:`, updErr.message);
      } else {
        console.log(`  ✅ تم تحديث كلمة المرور بنجاح من ${userConfig.envVar}.`);
      }
    } else {
      console.log(`  ⏳ إنشاء مستخدم جديد في Auth...`);
      const { data: newAuth, error: createErr } = await supabase.auth.admin.createUser({
        email: userConfig.email,
        password: userPassword,
        email_confirm: true
      });
      if (createErr) {
        console.error(`  ❌ فشل إنشاء المستخدم:`, createErr.message);
        continue;
      }
      userId = newAuth.user.id;
      console.log(`  ✅ تم إنشاء المستخدم بنجاح (UUID: ${userId}).`);
    }

    // 2. Ensure record in mken_saas_clients
    const { data: existingClient, error: clientErr } = await supabase
      .from('mken_saas_clients')
      .select('id')
      .eq('tenant_slug', userConfig.slug)
      .maybeSingle();

    if (clientErr) {
      console.error(`  ❌ فشل فحص جدول mken_saas_clients:`, clientErr.message);
      continue;
    }

    const oneYear = new Date();
    oneYear.setFullYear(oneYear.getFullYear() + 10);

    if (existingClient) {
      const { error: updClientErr } = await supabase
        .from('mken_saas_clients')
        .update({
          owner_id: userId,
          email: userConfig.email,
          business_name: userConfig.name,
          updated_at: new Date().toISOString()
        })
        .eq('tenant_slug', userConfig.slug);

      if (updClientErr) {
        console.error(`  ❌ فشل تحديث سجل mken_saas_clients:`, updClientErr.message);
      } else {
        console.log(`  ✅ تم ربط سجل المستأجر "${userConfig.slug}" بمعرّف المستخدم ${userId}.`);
      }
    } else {
      const insertObj = {
        tenant_slug: userConfig.slug,
        owner_id: userId,
        business_name: userConfig.name,
        email: userConfig.email,
        phone: '966543530333',
        subscription_end: oneYear.toISOString(),
        config_data: { brand: { name: userConfig.name } },
        subscription_status: 'active'
      };
      const { error: insClientErr } = await supabase
        .from('mken_saas_clients')
        .insert(insertObj);

      if (insClientErr) {
        console.error(`  ❌ فشل إنشاء سجل mken_saas_clients:`, insClientErr.message);
      } else {
        console.log(`  ✅ تم إدراج سجل المستأجر "${userConfig.slug}" بنجاح.`);
      }
    }
  }

  console.log('\n======================================================');
  console.log('🎉 اكتملت تهيئة كافة الحسابات بنجاح!');
  console.log('======================================================\n');
  return true;
}

seedAllUsers().catch(console.error);
