'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('../mkn-theme/node_modules/typescript');

const ROOT = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function loadTs(rel, mocks = {}) {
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
  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.startsWith('@/')) {
      const base = path.join(ROOT, 'mkn-theme/src', id.slice(2));
      if (base.endsWith('.json')) return require(base);
      const found = [base + '.ts', base + '.tsx', base + '.js'].find((p) => fs.existsSync(p));
      if (!found) throw new Error('missing module ' + id);
      return loadTs(path.relative(ROOT, found), mocks);
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

async function run() {
  // 1) womens-salon in activities.json + services.json + trial-subscription.js
  const activities = JSON.parse(read('mkn-theme/src/data/catalog/activities.json'));
  const services = JSON.parse(read('mkn-theme/src/data/catalog/services.json'));
  const womensSalon = activities.find((a) => a.id === 'womens-salon');
  assert.ok(womensSalon, 'womens-salon must exist in activities.json');
  assert.ok(womensSalon.title.includes('مشغل نسائي'), 'womens-salon title must mention مشغل نسائي');
  assert.ok(Array.isArray(womensSalon.serviceIds) && womensSalon.serviceIds.length >= 4);
  for (const sid of ['womens-haircut', 'hair-dye', 'manicure', 'facial']) {
    assert.ok(womensSalon.serviceIds.includes(sid), `womens-salon must include ${sid}`);
    assert.ok(services.some((s) => s.id === sid), `services.json must define ${sid}`);
  }
  for (const mensId of ['mens-haircut', 'beard-grooming', 'facial-mens', 'home-barber']) {
    assert.ok(!womensSalon.serviceIds.includes(mensId), `womens-salon must NOT include ${mensId}`);
  }

  const trialSub = require('../mkn-theme/src/server/platform/_lib/trial-subscription.js');
  const preset = trialSub.getActivityPreset('womens-salon');
  assert.deepStrictEqual(preset.activities, ['womens-salon']);
  assert.deepStrictEqual(preset.services, ['womens-haircut', 'hair-dye', 'manicure', 'facial']);
  assert.ok(!preset.services.includes('mens-haircut'));
  assert.ok(!preset.services.includes('beard-grooming'));

  const cfg = trialSub.buildTrialTenantConfig({
    businessName: 'مشغل سارة',
    phone: '0551234567',
    activityId: 'womens-salon',
  });
  assert.deepStrictEqual(cfg.enabledActivities, ['womens-salon']);
  assert.deepStrictEqual(cfg.enabled, ['womens-haircut', 'hair-dye', 'manicure', 'facial']);
  assert.strictEqual(cfg.featuredActivity, 'womens-salon');
  assert.strictEqual(cfg.onboarding.activityId, 'womens-salon');

  // 2) "other" option and searchable activity list
  const signupActivities = loadTs('mkn-theme/src/lib/mken/signup-activities.ts');
  assert.ok(signupActivities.SIGNUP_ACTIVITIES.some((a) => a.id === 'womens-salon'));
  assert.ok(signupActivities.SIGNUP_ACTIVITIES.some((a) => a.id === 'other'));
  const salonSearch = signupActivities.filterSignupActivities('مشغل نسائي');
  assert.ok(salonSearch.some((a) => a.id === 'womens-salon'));
  const noMatchSearch = signupActivities.filterSignupActivities('نشاط غير موجود اطلاقا 12345');
  assert.deepStrictEqual(
    noMatchSearch.map((a) => a.id),
    ['other']
  );

  // 3) & 4) & 5) register, auth, dashboard, startTrialRequest, password min 8
  const registerSrc = read('mkn-theme/src/app/register/page.tsx');
  const authSrc = read('mkn-theme/src/app/auth/page.tsx');
  const dashSrc = read('mkn-theme/src/app/dashboard/page.tsx');

  assert.ok(registerSrc.includes('ActivitySelect'), '/register must use searchable ActivitySelect');
  assert.ok(dashSrc.includes('ActivitySelect'), '/dashboard must use searchable ActivitySelect');
  assert.ok(authSrc.includes('ActivitySelect'), '/auth register tab must use searchable ActivitySelect');
  assert.ok(authSrc.includes('activityId: data.activity_id'), '/auth must pass activityId to signUpMerchant');
  assert.ok(registerSrc.includes('startTrialRequest'), '/register must auto-call start-trial after signup');
  assert.ok(authSrc.includes('startTrialRequest'), '/auth must auto-call start-trial after signup');
  assert.ok(
    registerSrc.includes('.min(8,'),
    '/register schema must require min 8 chars password'
  );
  assert.ok(
    authSrc.includes('.min(8,'),
    '/auth register schema must require min 8 chars password'
  );

  // Test startTrialRequest client helper
  const trialClient = loadTs('mkn-theme/src/lib/mken/start-trial-client.ts');
  let capturedCall = null;
  const trialRes = await trialClient.startTrialRequest({
    activityId: 'womens-salon',
    accessToken: 'tok_123',
    fetchImpl: async (url, init) => {
      capturedCall = { url, init };
      return {
        ok: true,
        json: async () => ({ success: true, redirect: '/admin/sales', message: 'بدأت تجربتك' }),
      };
    },
  });
  assert.strictEqual(trialRes.ok, true);
  assert.strictEqual(trialRes.redirect, '/admin/sales');
  assert.strictEqual(capturedCall.url, '/api/merchant/start-trial');
  assert.strictEqual(capturedCall.init.method, 'POST');
  assert.strictEqual(capturedCall.init.headers.Authorization, 'Bearer tok_123');
  assert.deepStrictEqual(JSON.parse(capturedCall.init.body), { activityId: 'womens-salon' });

  // 6) Home page CTA and proxy redirects
  const homeSrc = read('mkn-theme/src/app/page.tsx');
  assert.ok(homeSrc.includes('ابدأ التجربة المجانية'), 'home page must have ابدأ التجربة المجانية CTA');
  assert.ok(homeSrc.includes('href="/register"'), 'home page CTA must link to /register');

  const proxySrc = read('mkn-theme/src/proxy.ts');
  assert.ok(proxySrc.includes('"/trial"'), 'proxy.ts must redirect /trial to /register');
  assert.ok(proxySrc.includes('"/start"'), 'proxy.ts must redirect /start to /register');

  const reserved = loadTs('mkn-theme/src/lib/mken/reserved-slugs.ts');
  assert.strictEqual(reserved.isReservedSlug('trial'), true);
  assert.strictEqual(reserved.isReservedSlug('start'), true);

  console.log('trial-signup-salon.test.cjs passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
