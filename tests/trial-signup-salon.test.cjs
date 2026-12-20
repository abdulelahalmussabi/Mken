'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');
const MENS_SERVICES = ['mens-haircut', 'beard-grooming', 'kids-haircut', 'facial-mens', 'home-barber'];
const WOMENS_SERVICES = ['womens-haircut', 'hair-dye', 'manicure', 'facial'];
const cache = new Map();

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const cached = cache.get(fullPath);
  if (cached) return cached.exports;

  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(fullPath, mod);
  const localRequire = (id) => {
    if (id === 'zod') return require(path.join(ROOT, 'mkn-theme/node_modules/zod'));
    if (id.startsWith('@/')) {
      const base = path.join(ROOT, 'mkn-theme/src', id.slice(2));
      const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.json`];
      const hit = candidates.find((candidate) => fs.existsSync(candidate));
      if (!hit) throw new Error(`Cannot resolve ${id}`);
      if (hit.endsWith('.json')) return require(hit);
      if (hit.endsWith('.ts') || hit.endsWith('.tsx')) {
        return loadTsModule(path.relative(ROOT, hit));
      }
      return require(hit);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

async function run() {
  const activities = JSON.parse(read('mkn-theme/src/data/catalog/activities.json'));
  const services = JSON.parse(read('mkn-theme/src/data/catalog/services.json'));
  const serviceIds = new Set(services.map((service) => service.id));

  const womens = activities.find((activity) => activity.id === 'womens-salon');
  assert.ok(womens, 'womens-salon activity must exist');
  assert.strictEqual(womens.title, 'مشغل نسائي');
  assert.ok(
    womens.shortTitle === 'صالون تجميل نسائي' || womens.tagline === 'صالون تجميل نسائي',
    'activity must carry the صالون تجميل نسائي label'
  );
  assert.deepStrictEqual(womens.serviceIds, WOMENS_SERVICES);
  for (const id of MENS_SERVICES) {
    assert.ok(!womens.serviceIds.includes(id), `womens-salon must not list ${id}`);
  }
  for (const id of WOMENS_SERVICES) {
    assert.ok(serviceIds.has(id), `missing catalog service ${id}`);
  }
  const facial = services.find((service) => service.id === 'facial');
  assert.strictEqual(facial.activityId, 'womens-salon');

  const trial = require('../mkn-theme/src/server/platform/_lib/trial-subscription.js');
  const preset = trial.getActivityPreset('womens-salon');
  assert.deepStrictEqual(preset.activities, ['womens-salon']);
  assert.deepStrictEqual(preset.services, WOMENS_SERVICES);
  for (const id of MENS_SERVICES) {
    assert.ok(!preset.services.includes(id), `trial preset must not seed ${id}`);
  }
  const config = trial.buildTrialTenantConfig({
    activityId: 'womens-salon',
    businessName: 'مشغل الورد',
  });
  assert.deepStrictEqual(config.enabledActivities, ['womens-salon']);
  assert.deepStrictEqual(config.enabled, WOMENS_SERVICES);
  assert.strictEqual(config.featured, 'womens-haircut');
  assert.strictEqual(config.onboarding.activityId, 'womens-salon');
  for (const id of MENS_SERVICES) {
    assert.ok(!config.enabled.includes(id));
  }

  const otherConfig = trial.buildTrialTenantConfig({ activityId: 'other', businessName: 'نشاط آخر' });
  for (const id of MENS_SERVICES) {
    assert.ok(!otherConfig.enabled.includes(id), `other trial must not seed ${id}`);
  }
  assert.ok(!otherConfig.enabledActivities.includes('barber-salon'));
  assert.strictEqual(otherConfig.onboarding.activityId, 'other');

  const signup = loadTsModule('mkn-theme/src/lib/mken/signup-activities.ts');
  const options = signup.signupActivityOptions(true);
  assert.ok(options.some((option) => option.id === 'womens-salon'));
  assert.ok(!options.some((option) => option.id === 'commerce'));
  const other = options.find((option) => option.id === 'other');
  assert.ok(other, 'other option must be offered');
  assert.strictEqual(other.title, 'نشاط آخر');
  assert.ok(signup.filterSignupActivities(options, 'مشغل').some((option) => option.id === 'womens-salon'));
  assert.ok(signup.filterSignupActivities(options, 'صالون تجميل نسائي').some((option) => option.id === 'womens-salon'));
  assert.ok(signup.filterSignupActivities(options, 'نشاط اخر').some((option) => option.id === 'other'));
  assert.strictEqual(signup.filterSignupActivities(options, 'لا-يوجد-هذا-النشاط').length, 0);

  const registerSrc = read('mkn-theme/src/app/register/page.tsx');
  const dashboardSrc = read('mkn-theme/src/app/dashboard/page.tsx');
  const authSrc = read('mkn-theme/src/app/auth/page.tsx');
  const comboSrc = read('mkn-theme/src/components/auth/ActivityCombobox.tsx');
  assert.ok(registerSrc.includes('ActivityCombobox') && registerSrc.includes('includeOther'));
  assert.ok(dashboardSrc.includes('ActivityCombobox') && dashboardSrc.includes('includeOther'));
  assert.ok(authSrc.includes('ActivityCombobox') && authSrc.includes('includeOther'));
  assert.ok(comboSrc.includes('role="combobox"'));
  assert.ok(comboSrc.includes('dir="rtl"') || comboSrc.includes('dir={dir}'));
  assert.ok(comboSrc.includes('filterSignupActivities'));

  assert.ok(authSrc.includes('activityId'));
  assert.ok(authSrc.includes('authRegisterSchema'));
  assert.ok(authSrc.includes('continueAfterMerchantSignup'));
  assert.ok(!authSrc.includes('6 أحرف أو أرقام'));
  const socialSrc = read('mkn-theme/src/components/auth/SocialAuthButtons.tsx');
  assert.ok(!socialSrc.includes('start-trial'));
  assert.ok(!socialSrc.includes('activityId'));

  const emailAuth = read('mkn-theme/src/lib/auth/email-auth.ts');
  const weak = emailAuth.match(/WEAK_PASSWORD_MESSAGE =\r?\n  "([^"]+)"/);
  assert.ok(weak, 'weak password message must stay in email-auth');
  const schema = loadTsModule('mkn-theme/src/lib/auth/register-schema.ts');
  assert.strictEqual(schema.SIGNUP_PASSWORD_MESSAGE, weak[1]);
  const shortPassword = schema.signupPasswordField.safeParse('1234567');
  assert.strictEqual(shortPassword.success, false);
  assert.strictEqual(shortPassword.error.issues[0].message, weak[1]);
  assert.strictEqual(schema.signupPasswordField.safeParse('12345678').success, true);
  const registerParsed = schema.registerSchema.safeParse({
    full_name: 'نورة السعد',
    business_name: 'مشغل الورد',
    activity_id: 'womens-salon',
    email: 'noura@example.com',
    password: '1234567',
    phone: '0551234567',
  });
  assert.strictEqual(registerParsed.success, false);
  const registerOk = schema.registerSchema.safeParse({
    full_name: 'نورة السعد',
    business_name: 'مشغل الورد',
    activity_id: 'other',
    email: 'noura@example.com',
    password: '12345678',
    phone: '0551234567',
  });
  assert.strictEqual(registerOk.success, true);
  assert.ok(registerSrc.includes('@/lib/auth/register-schema'));
  assert.ok(!registerSrc.includes('.min(6'));

  const aliases = loadTsModule('mkn-theme/src/lib/mken/platform-aliases.ts');
  assert.strictEqual(aliases.platformAliasRedirect('/trial'), '/register');
  assert.strictEqual(aliases.platformAliasRedirect('/start'), '/register');
  assert.strictEqual(aliases.platformAliasRedirect('/trial/'), '/register');
  assert.strictEqual(aliases.platformAliasRedirect('/start/'), '/register');
  assert.strictEqual(aliases.platformAliasRedirect('/signup'), '/register');
  assert.strictEqual(aliases.platformAliasRedirect('/faq'), '/help');
  assert.strictEqual(aliases.platformAliasRedirect('/subscriber/trial'), null);

  const reserved = loadTsModule('mkn-theme/src/lib/mken/reserved-slugs.ts');
  assert.strictEqual(reserved.isReservedSlug('trial'), true);
  assert.strictEqual(reserved.isReservedSlug('start'), true);
  const proxySrc = read('mkn-theme/src/proxy.ts');
  const aliasAt = proxySrc.indexOf('platformAliasRedirect');
  const rewriteAt = proxySrc.indexOf('/subscriber/${candidateSlug}');
  assert.ok(aliasAt !== -1 && rewriteAt !== -1 && aliasAt < rewriteAt);
  assert.ok(proxySrc.includes('isReservedSlug(candidateSlug)'));

  const { resolveUiSource } = require('./_i18n-source.cjs');
  const homeSrc = resolveUiSource(read('mkn-theme/src/app/page.tsx'));
  assert.ok(homeSrc.includes('ابدأ التجربة المجانية'));
  assert.ok(homeSrc.includes('href="/register"'));

  const flow = loadTsModule('mkn-theme/src/lib/auth/signup-trial.ts');
  let confirmCalls = 0;
  const confirm = await flow.continueAfterMerchantSignup({
    result: { ok: true, needsConfirmation: true, message: 'راجع بريدك' },
    activityId: 'womens-salon',
    fetchImpl: async () => {
      confirmCalls += 1;
      throw new Error('must not call start-trial without a session');
    },
  });
  assert.deepStrictEqual(confirm, { kind: 'confirm', message: 'راجع بريدك' });
  assert.strictEqual(confirmCalls, 0);

  const skipped = await flow.continueAfterMerchantSignup({
    result: { ok: true, needsConfirmation: false },
    activityId: '   ',
    fetchImpl: async () => {
      throw new Error('must not call start-trial without an activity');
    },
  });
  assert.deepStrictEqual(skipped, { kind: 'dashboard' });

  let seen = null;
  const started = await flow.continueAfterMerchantSignup({
    result: { ok: true, needsConfirmation: false },
    activityId: ' womens-salon ',
    getAccessToken: async () => 'session-token',
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, json: async () => ({ success: true, redirect: '/admin/sales' }) };
    },
  });
  assert.deepStrictEqual(started, { kind: 'redirect', url: '/admin/sales' });
  assert.strictEqual(seen.url, '/api/merchant/start-trial');
  assert.strictEqual(seen.init.method, 'POST');
  assert.strictEqual(JSON.parse(seen.init.body).activityId, 'womens-salon');
  assert.strictEqual(seen.init.headers.Authorization, 'Bearer session-token');

  const failedTrial = await flow.continueAfterMerchantSignup({
    result: { ok: true, needsConfirmation: false },
    activityId: 'other',
    fetchImpl: async () => ({ ok: false, json: async () => ({ success: false, message: 'تعذّر' }) }),
  });
  assert.deepStrictEqual(failedTrial, { kind: 'dashboard' });

  const rejected = await flow.continueAfterMerchantSignup({
    result: { ok: false, message: 'البريد مستخدم' },
    activityId: 'womens-salon',
  });
  assert.deepStrictEqual(rejected, { kind: 'error', message: 'البريد مستخدم' });

  assert.ok(registerSrc.includes('continueAfterMerchantSignup'));
  assert.ok(registerSrc.includes('window.location.assign'));
  assert.ok(authSrc.includes('window.location.assign'));

  console.log('trial signup salon tests passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
