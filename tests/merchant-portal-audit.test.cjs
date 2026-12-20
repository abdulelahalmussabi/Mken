'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function resolveTsFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
    `${basePath}.js`,
    path.join(basePath, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function loadTsModule(relPath, mocks, cache = new Map()) {
  const fullPath = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;

  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(fullPath, mod);
  const localRequire = (id) => {
    if (mocks && Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.startsWith('@/')) {
      const target = resolveTsFile(path.join(ROOT, 'mkn-theme', 'src', id.slice(2)));
      if (target) {
        if (target.endsWith('.ts') || target.endsWith('.tsx')) {
          return loadTsModule(target, mocks, cache);
        }
        return require(target);
      }
    }
    if (id.startsWith('./') || id.startsWith('../')) {
      const target = resolveTsFile(path.resolve(path.dirname(fullPath), id));
      if (target) {
        if (target.endsWith('.ts') || target.endsWith('.tsx')) {
          return loadTsModule(target, mocks, cache);
        }
        return require(target);
      }
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

async function run() {
  const login = read('mkn-theme/src/app/login/page.tsx');
  const register = read('mkn-theme/src/app/register/page.tsx');
  const auth = read('mkn-theme/src/app/auth/page.tsx');
  const context = read('mkn-theme/src/context/AppContext.tsx');
  const layout = read('mkn-theme/src/components/DashboardLayout.tsx');
  const admin = read('mkn-theme/src/context/AdminContext.tsx');
  const proxy = read('mkn-theme/src/proxy.ts');
  const forgot = read('mkn-theme/src/app/forgot-password/page.tsx');
  const reset = read('mkn-theme/src/app/reset-password/page.tsx');
  const contactRoute = read('mkn-theme/src/app/api/contact/route.ts');
  const contactLib = read('mkn-theme/src/lib/mken/contact-message.ts');
  const tenantsRoute = read('mkn-theme/src/app/api/merchant/tenants/route.ts');

  for (const src of [login, register, auth, context]) {
    assert.ok(!src.includes('loginMockUser'), 'mock login helper must be removed');
    assert.ok(!src.includes('عبدالرحمن الشمري'), 'hardcoded mock merchant must be removed');
  }
  assert.ok(login.includes('signInMerchant'));
  assert.ok(register.includes('signUpMerchant'));
  assert.ok(register.includes('business_name'));
  const signupTrial = read('mkn-theme/src/lib/auth/signup-trial.ts');
  assert.ok(
    register.includes('needsConfirmation') ||
      (register.includes('kind === "confirm"') && signupTrial.includes('needsConfirmation')),
    'register must keep the email-confirmation path'
  );
  assert.ok(context.includes('onAuthStateChange'));
  assert.ok(context.includes('supabase.auth.signOut') || context.includes('.signOut()'));
  assert.ok(context.includes("router.replace(\"/login\")") || context.includes("router.replace('/login')"));
  assert.ok(!context.includes('الأجواد'));
  assert.ok(!context.includes('السحاب'));
  assert.ok(!context.includes('المذاق التراثي'));
  assert.ok(!context.includes('admin-team'));
  assert.ok(context.includes('.from("orders")'));
  assert.ok(context.includes('.from("messages")'));
  assert.ok(!context.includes('.from("mken_saas_clients")'), 'browser AppContext must not query mken_saas_clients directly');
  assert.ok(context.includes('/api/merchant/tenants'));
  assert.ok(tenantsRoute.includes('getServiceRoleDb'));
  assert.ok(tenantsRoute.includes('owner_id'));
  assert.ok(!context.includes('admin_password'));
  assert.ok(!layout.includes('almahrusa'));
  assert.ok(layout.includes('ownedTenants'));
  assert.ok(layout.includes('router.replace("/login")') || layout.includes("router.replace('/login')"));
  assert.ok(!layout.includes('return null'));

  for (const page of [
    'mkn-theme/src/app/dashboard/page.tsx',
    'mkn-theme/src/app/dashboard/requests/page.tsx',
    'mkn-theme/src/app/dashboard/messages/page.tsx',
    'mkn-theme/src/app/dashboard/profile/page.tsx',
  ]) {
    const src = read(page);
    assert.ok(!src.includes('if (!user) return null'), page + ' must render the dashboard shell');
    assert.ok(src.includes('<DashboardLayout>'), page);
  }

  assert.ok(forgot.includes('try {'));
  assert.ok(forgot.includes('catch'));
  assert.ok(forgot.includes('finally'));
  assert.ok(forgot.includes('withTimeout'));
  assert.ok(forgot.includes('NEUTRAL_RESET_MESSAGE'));
  assert.ok(reset.includes('completeRecoverySessionFromUrl'));
  assert.ok(reset.includes('updateRecoveredPassword'));
  assert.ok(reset.includes('withTimeout'));

  assert.ok(admin.includes('needsAdminSession'));
  assert.ok(admin.includes('pathname.startsWith("/admin")'));
  assert.ok(proxy.includes('isAdminSessionRead'));
  assert.ok(proxy.includes('pathname === "/api/admin/session"'));
  assert.ok(proxy.includes('request.method === "GET"'));
  assert.ok(proxy.includes('!isAdminSessionRead'));
  assert.ok(proxy.includes('status: 401'));

  assert.ok(contactRoute.includes('contact_messages'));
  assert.ok(contactRoute.includes('RESEND_API_KEY'));
  assert.ok(contactLib.includes('info@mken.live'));
  assert.ok(contactRoute.includes('CONTACT_INBOX'));

  const portal = loadTsModule('mkn-theme/src/lib/merchant/portal-data.ts');
  assert.strictEqual(portal.ordersStorageKey('user-1'), 'mkn_orders:user-1');
  assert.notStrictEqual(portal.ordersStorageKey('user-1'), portal.ordersStorageKey('user-2'));
  assert.ok(portal.LEGACY_MERCHANT_STORAGE_KEYS.includes('mkn_orders'));
  assert.strictEqual(portal.mapOrderRow({ id: '', user_id: 'u', store_name: 'متجر', maps_url: 'https://maps.google.com' }), null);
  const order = portal.mapOrderRow({
    id: '8b3d7b1e-1c2a-4f0e-9a11-0c0d0e0f0001',
    user_id: 'user-1',
    store_name: 'متجر النخبة',
    maps_url: 'https://maps.google.com/?q=1',
    status: 'pending',
    created_at: '2026-01-01T00:00:00.000Z',
  });
  assert.strictEqual(order.user_id, 'user-1');
  assert.strictEqual(portal.senderLabel('user-1', 'user-1', 'نورة'), 'نورة');
  assert.strictEqual(portal.senderLabel('staff', 'user-1', 'نورة'), 'فريق مكّن');
  assert.strictEqual(portal.mapOwnedTenant({ tenant_slug: '../admin', business_name: 'x' }), null);
  assert.deepStrictEqual(portal.mapOwnedTenant({ tenant_slug: 'rewa', business_name: 'ريوا' }), {
    slug: 'rewa',
    name: 'ريوا',
  });

  const calls = { signUp: [], signIn: [] };
  let signUpResult = { data: { user: null, session: null }, error: null };
  let signInResult = { data: { user: null, session: null }, error: null };
  const emailAuth = loadTsModule('mkn-theme/src/lib/auth/email-auth.ts', {
    '@/lib/supabase/public-env': {
      publicSupabaseEnv: () => ({ url: 'https://wkcaakexzxqebwjyhtan.supabase.co', anon: 'anon' }),
    },
    '@/lib/supabase/client': {
      supabase: {
        auth: {
          signUp: async (args) => {
            calls.signUp.push(args);
            return signUpResult;
          },
          signInWithPassword: async (args) => {
            calls.signIn.push(args);
            return signInResult;
          },
          updateUser: async () => ({ data: { user: null }, error: { message: 'weak password' } }),
        },
      },
    },
  });

  assert.ok(emailAuth.classifyAuthError({ code: 'user_already_exists' }, 'signup').includes('مسجّل'));
  assert.ok(emailAuth.classifyAuthError({ message: 'Password should be at least 8 characters' }, 'signup').includes('ضعيفة'));
  assert.ok(emailAuth.classifyAuthError({ message: 'Failed to fetch' }, 'login').includes('الاتصال'));
  assert.ok(emailAuth.classifyAuthError({ message: 'Invalid login credentials' }, 'login').includes('غير صحيحة'));
  assert.ok(emailAuth.classifyAuthError({ code: 'email_not_confirmed' }, 'login').includes('تأكيد'));

  signUpResult = {
    data: { user: { id: 'u1', identities: [] }, session: null },
    error: null,
  };
  const exists = await emailAuth.signUpMerchant({
    email: 'Owner@Mken.Live',
    password: 'secret12',
    fullName: 'نورة',
    phone: '0550000000',
    businessName: 'متجر النخبة',
    origin: 'https://www.mken.live',
  });
  assert.strictEqual(exists.ok, false);
  assert.strictEqual(calls.signUp[0].email, 'owner@mken.live');
  assert.strictEqual(calls.signUp[0].options.data.business_name, 'متجر النخبة');
  assert.ok(calls.signUp[0].options.emailRedirectTo.includes('/auth/callback'));

  signUpResult = {
    data: { user: { id: 'u2', identities: [{ id: 'id1' }] }, session: null },
    error: null,
  };
  const confirm = await emailAuth.signUpMerchant({
    email: 'new@mken.live',
    password: 'secret12',
    fullName: 'نورة',
    phone: '0550000000',
    businessName: 'متجر النخبة',
    origin: 'https://www.mken.live',
  });
  assert.strictEqual(confirm.ok, true);
  assert.strictEqual(confirm.needsConfirmation, true);

  signInResult = {
    data: { user: { id: 'u2' }, session: { access_token: 'tok' } },
    error: null,
  };
  const signedIn = await emailAuth.signInMerchant('new@mken.live', 'secret12');
  assert.strictEqual(signedIn.ok, true);

  const contact = loadTsModule('mkn-theme/src/lib/mken/contact-message.ts');
  const bad = await contact.deliverContactMessage({ name: 'ا', email: 'a@b.com', message: 'قصير' }, {
    insert: async () => ({ error: null }),
  });
  assert.strictEqual(bad.ok, false);

  let inserted = null;
  let mailed = null;
  const stored = await contact.deliverContactMessage(
    { name: 'نورة سعد', email: 'nora@example.com', message: 'أريد تحسين ظهور المتجر على الخرائط.' },
    {
      insert: async (row) => {
        inserted = row;
        return { error: null };
      },
      sendEmail: async (row) => {
        mailed = row;
        return { sent: true };
      },
    }
  );
  assert.strictEqual(stored.ok, true);
  assert.strictEqual(stored.stored, true);
  assert.strictEqual(stored.emailed, true);
  assert.strictEqual(inserted.email, 'nora@example.com');
  assert.strictEqual(mailed.name, 'نورة سعد');
  assert.strictEqual(contact.CONTACT_INBOX, 'info@mken.live');

  const emailedOnly = await contact.deliverContactMessage(
    { name: 'نورة سعد', email: 'nora@example.com', message: 'أريد تحسين ظهور المتجر على الخرائط.' },
    {
      insert: async () => ({ error: 'rls' }),
      sendEmail: async () => ({ sent: true }),
    }
  );
  assert.strictEqual(emailedOnly.ok, true);
  assert.strictEqual(emailedOnly.stored, false);
  assert.strictEqual(emailedOnly.emailed, true);

  const failed = await contact.deliverContactMessage(
    { name: 'نورة سعد', email: 'nora@example.com', message: 'أريد تحسين ظهور المتجر على الخرائط.' },
    { insert: async () => { throw new Error('down'); } }
  );
  assert.strictEqual(failed.ok, false);

  console.log('merchant-portal-audit.test.cjs passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
