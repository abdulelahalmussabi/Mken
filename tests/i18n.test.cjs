#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "mkn-theme");
const I18N_DIR = path.join(THEME, "src", "lib", "i18n");

const ts = require(path.join(THEME, "node_modules", "typescript"));
const tsCache = new Map();

function loadTs(filePath) {
  const resolved = filePath.endsWith(".ts") ? filePath : `${filePath}.ts`;
  if (tsCache.has(resolved)) return tsCache.get(resolved).exports;
  const src = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolved,
  });
  const mod = { exports: {} };
  tsCache.set(resolved, mod);
  const localRequire = (spec) => {
    if (spec.startsWith(".")) {
      const target = path.resolve(path.dirname(resolved), spec);
      if (fs.existsSync(`${target}.ts`)) return loadTs(`${target}.ts`);
      if (fs.existsSync(path.join(target, "index.ts"))) return loadTs(path.join(target, "index.ts"));
    }
    return require(spec);
  };
  const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
  fn(localRequire, mod, mod.exports, resolved, path.dirname(resolved));
  return mod.exports;
}

const config = loadTs(path.join(I18N_DIR, "config.ts"));
const resolveMod = loadTs(path.join(I18N_DIR, "resolve.ts"));
const formatMod = loadTs(path.join(I18N_DIR, "format.ts"));
const tenantContent = loadTs(path.join(I18N_DIR, "tenant-content.ts"));
const i18nIndex = loadTs(path.join(I18N_DIR, "index.ts"));
const notifyWa = require(path.join(THEME, "src", "server", "platform", "queue", "notify-whatsapp.js"));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✕ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("=== Makkan i18n Test Suite ===");

// 1. Language Resolution Order
test("resolution order: query > account > cookie > merchantDefault > Accept-Language > ar fallback", () => {
  assert.equal(
    resolveMod.resolveLocale({
      queryLocale: "en",
      accountLocale: "ar",
      cookieLocale: "ar",
      merchantDefaultLocale: "ar",
      acceptLanguage: "ar-SA,ar;q=0.9",
    }),
    "en"
  );
  assert.equal(
    resolveMod.resolveLocale({
      accountLocale: "en",
      cookieLocale: "ar",
      merchantDefaultLocale: "ar",
      acceptLanguage: "ar-SA",
    }),
    "en"
  );
  assert.equal(
    resolveMod.resolveLocale({
      cookieLocale: "en",
      merchantDefaultLocale: "ar",
      acceptLanguage: "ar-SA",
    }),
    "en"
  );
  assert.equal(
    resolveMod.resolveLocale({
      merchantDefaultLocale: "en",
      acceptLanguage: "ar-SA",
    }),
    "en"
  );
  assert.equal(
    resolveMod.resolveLocale({
      acceptLanguage: "fr-FR,fr;q=0.9,en-US;q=0.8,ar;q=0.5",
    }),
    "en"
  );
  assert.equal(
    resolveMod.resolveLocale({
      acceptLanguage: "de-DE,fr-FR;q=0.8",
    }),
    "ar"
  );
});

test("resolution order respects tenant enabledLocales restriction", () => {
  const cfg = resolveMod.normalizeTenantI18n({ defaultLocale: "en", enabledLocales: ["en"] });
  assert.deepEqual(cfg, { defaultLocale: "en", enabledLocales: ["en"] });
  assert.equal(
    resolveMod.resolveLocale({
      cookieLocale: "ar",
      merchantDefaultLocale: cfg.defaultLocale,
      enabledLocales: cfg.enabledLocales,
    }),
    "en"
  );
});

// 2. Cookie Domain & Subdomain Persistence
test("cookie domain shares across *.mken.live subdomains and stays host-scoped on custom domains", () => {
  assert.equal(config.cookieDomainForHost("mken.live"), ".mken.live");
  assert.equal(config.cookieDomainForHost("www.mken.live"), ".mken.live");
  assert.equal(config.cookieDomainForHost("rewa.mken.live"), ".mken.live");
  assert.equal(config.cookieDomainForHost("license.mken.live:443"), ".mken.live");
  assert.equal(config.cookieDomainForHost("rewa.care"), undefined);
  assert.equal(config.cookieDomainForHost("localhost:3000"), undefined);
});

// 3. Dictionary Completeness & Placeholder Parity
test("dictionary key completeness, non-empty values, and placeholder parity between ar and en", () => {
  const arKeys = Object.keys(i18nIndex.arDictionary).sort();
  const enKeys = Object.keys(i18nIndex.enDictionary).sort();
  assert.deepEqual(enKeys, arKeys, "English and Arabic dictionary keys must match 1:1");

  const placeholderRe = /\{[a-zA-Z0-9_]+\}/g;
  for (const key of arKeys) {
    const arVal = i18nIndex.arDictionary[key];
    const enVal = i18nIndex.enDictionary[key];
    assert.ok(typeof arVal === "string" && arVal.trim().length > 0, `Empty ar value for ${key}`);
    assert.ok(typeof enVal === "string" && enVal.trim().length > 0, `Empty en value for ${key}`);
    const arPh = (arVal.match(placeholderRe) || []).sort();
    const enPh = (enVal.match(placeholderRe) || []).sort();
    assert.deepEqual(enPh, arPh, `Placeholder mismatch for key ${key}`);
  }
});

test("dictionaries do not hardcode unapproved draft pricing figures", () => {
  for (const [loc, dict] of Object.entries(i18nIndex.DICTIONARIES)) {
    for (const [key, val] of Object.entries(dict)) {
      if (key.startsWith("public.pricing.")) {
        assert.equal(
          /\b(?:99|149|199|299|499|599|999|1499|1999|2499|2999|4999)\b/.test(val),
          false,
          `Hardcoded price number found in ${loc}.${key}: ${val}`
        );
      }
    }
  }
});

// 4. Date, Time, Number, Currency, Pluralization & Metric Provenance Formatting
test("number and currency formatting uses Western/Latin digits (0-9) for ar-SA and en-SA", () => {
  const arNum = formatMod.formatNumber(12345.5, "ar");
  const enNum = formatMod.formatNumber(12345.5, "en");
  assert.match(arNum, /^[0-9,.]+$/, `Expected Latin digits in ar-SA: ${arNum}`);
  assert.match(enNum, /^[0-9,.]+$/, `Expected Latin digits in en-SA: ${enNum}`);
  assert.equal(/[\u0660-\u0669]/.test(arNum), false, "Must not use Eastern Arabic digits");

  const arCur = formatMod.formatCurrency(250, "ar");
  const enCur = formatMod.formatCurrency(250, "en");
  assert.equal(arCur, "250 ر.س");
  assert.equal(enCur, "SAR 250");
});

test("date, time, pluralization, and metric provenance formatting per locale", () => {
  const sample = "2026-12-19T12:30:00Z";
  const arDate = formatMod.formatDate(sample, "ar");
  const enDate = formatMod.formatDate(sample, "en");
  assert.ok(arDate.length > 0 && !/[\u0660-\u0669]/.test(arDate), `ar date should use Latin digits: ${arDate}`);
  assert.ok(enDate.includes("2026"), `en date should contain year: ${enDate}`);

  const formsAr = { zero: "لا أجهزة", one: "جهاز واحد", two: "جهازان", few: "{count} أجهزة", many: "{count} جهازاً", other: "{count} جهاز" };
  const formsEn = { one: "{count} device", other: "{count} devices" };
  assert.equal(formatMod.formatPlural(1, formsAr, "ar"), "جهاز واحد");
  assert.equal(formatMod.formatPlural(3, formsAr, "ar"), "3 أجهزة");
  assert.equal(formatMod.formatPlural(1, formsEn, "en"), "1 device");
  assert.equal(formatMod.formatPlural(3, formsEn, "en"), "3 devices");

  const provAr = formatMod.formatMetricProvenance({ source: "Google Business Profile", period: "30d", lastSyncedAt: sample }, "ar");
  const provEn = formatMod.formatMetricProvenance({ source: "Google Business Profile", period: "30d", lastSyncedAt: sample }, "en");
  assert.ok(provAr.includes("المصدر:") && provAr.includes("الفترة:") && provAr.includes("آخر مزامنة:"));
  assert.ok(provEn.includes("Source:") && provEn.includes("Period:") && provEn.includes("Last sync:"));
});

// 5. Merchant Content Isolation & Manual Override Fallback (No Machine Translation)
test("merchant content falls back verbatim when English override is blank and uses manual override when provided", () => {
  assert.equal(tenantContent.resolveMerchantText("منتجع رواء", "en", ""), "منتجع رواء");
  assert.equal(tenantContent.resolveMerchantText("منتجع رواء", "en", undefined), "منتجع رواء");
  assert.equal(tenantContent.resolveMerchantText("منتجع رواء", "en", "Rewa Wellness Resort"), "Rewa Wellness Resort");
  assert.equal(tenantContent.resolveMerchantText("منتجع رواء", "ar", "Rewa Wellness Resort"), "منتجع رواء");
});

// 6. RTL/LTR Direction & Switcher Presence Across All Surface Categories
test("RTL/LTR direction and LanguageSwitcher presence across all surface categories", () => {
  assert.equal(config.localeDir("ar"), "rtl");
  assert.equal(config.localeDir("en"), "ltr");

  const layoutSrc = fs.readFileSync(path.join(THEME, "src", "app", "layout.tsx"), "utf8");
  assert.ok(layoutSrc.includes("lang={locale} dir={dir}"), "RootLayout must set dynamic lang and dir");
  assert.ok(layoutSrc.includes("<LanguageProvider"), "RootLayout must wrap app in LanguageProvider");

  const switcherSurfaces = [
    "src/components/Navbar.tsx",
    "src/components/AdminLayout.tsx",
    "src/components/storefront/StorefrontFrame.tsx",
    "src/app/book/layout.tsx",
    "src/app/license/page.tsx",
    "src/app/license/success/page.tsx",
    "src/app/admin/login/page.tsx",
    "src/app/staff/page.tsx",
    "src/app/staff/login/page.tsx",
    "src/app/queue/staff/login/page.tsx",
  ];
  for (const rel of switcherSurfaces) {
    const content = fs.readFileSync(path.join(THEME, rel), "utf8");
    assert.ok(content.includes("LanguageSwitcher"), `Missing LanguageSwitcher in ${rel}`);
    assert.equal(content.includes('dir="rtl"'), false, `Hardcoded dir="rtl" found in ${rel}`);
  }

  const staticSurfaces = [
    "public/order.html",
    "public/track.html",
    "public/queue.html",
    "public/kitchen-display.html",
    "public/kiosk.html",
    "public/invoice-print.html",
    "public/ticket-print.html",
  ];
  for (const rel of staticSurfaces) {
    const content = fs.readFileSync(path.join(THEME, rel), "utf8");
    assert.ok(content.includes("/js/mkn-i18n.js"), `Missing mkn-i18n.js in ${rel}`);
  }
});

// 7. WhatsApp Template Localization
test("WhatsApp queue notifications render Arabic by default and English when locale=en", () => {
  const arMsg = notifyWa.buildMessageContent("called", { ticket_number: "A-12", counter_number: 2 });
  const enMsg = notifyWa.buildMessageContent("called", { ticket_number: "A-12", counter_number: 2, locale: "en" });
  assert.ok(arMsg.fullText.includes("حان دورك"));
  assert.ok(enMsg.fullText.includes("It's your turn"));
  assert.ok(enMsg.fullText.includes("Counter 2"));
});

// 8. Migration File Prepared (Not Applied) & Fail-Safe
test("prepared SQL migration exists with RLS enabled", () => {
  const sql = fs.readFileSync(
    path.join(ROOT, "supabase", "migrations", "20261220000000_i18n_user_locale_preferences.sql"),
    "utf8"
  );
  assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql.includes("user_locale_preferences"));
  assert.ok(sql.includes("REVOKE ALL ON public.user_locale_preferences FROM anon"));
});

console.log(`\nTotal i18n tests passed: ${passed}`);
