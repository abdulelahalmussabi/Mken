#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "mkn-theme");
const SRC = path.join(THEME, "src");

const ts = require(path.join(THEME, "node_modules", "typescript"));
const React = require(path.join(THEME, "node_modules", "react"));
const ReactDOMServer = require(path.join(THEME, "node_modules", "react-dom", "server"));

function loadTs(filePath, mocks = {}) {
  const resolved = filePath.endsWith(".ts") || filePath.endsWith(".tsx") ? filePath : `${filePath}.ts`;
  const src = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: resolved,
  });
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) {
      return mocks[spec];
    }
    if (spec.startsWith("@/")) {
      const target = path.join(SRC, spec.slice(2));
      if (fs.existsSync(`${target}.ts`)) return loadTs(`${target}.ts`, mocks);
      if (fs.existsSync(`${target}.tsx`)) return loadTs(`${target}.tsx`, mocks);
      if (fs.existsSync(path.join(target, "index.ts"))) return loadTs(path.join(target, "index.ts"), mocks);
    }
    if (spec.startsWith(".")) {
      const target = path.resolve(path.dirname(resolved), spec);
      if (fs.existsSync(`${target}.ts`)) return loadTs(`${target}.ts`, mocks);
      if (fs.existsSync(`${target}.tsx`)) return loadTs(`${target}.tsx`, mocks);
      if (fs.existsSync(path.join(target, "index.ts"))) return loadTs(path.join(target, "index.ts"), mocks);
    }
    if (spec === "react" || spec === "react/jsx-runtime" || spec === "lucide-react") {
      return require(path.join(THEME, "node_modules", spec));
    }
    return require(spec);
  };
  const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
  fn(localRequire, mod, mod.exports, resolved, path.dirname(resolved));
  return mod.exports;
}

const LinkMock = ({ href, children, ...rest }) =>
  React.createElement("a", { href: String(href), ...rest }, children);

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

console.log("=== Legal Pages (/refund, /privacy, /terms) Compliance Tests ===");

test('"refund" is in PLATFORM_SYSTEM_SLUGS and recognized as a reserved slug', () => {
  const reserved = loadTs(path.join(SRC, "lib", "mken", "reserved-slugs.ts"));
  assert.ok(reserved.PLATFORM_SYSTEM_SLUGS.has("refund"), 'PLATFORM_SYSTEM_SLUGS must include "refund"');
  assert.equal(reserved.isReservedSlug("refund"), true);
  assert.equal(reserved.isReservedSlug("REFUND"), true);
});

test("/refund page exists, handles ?lang= metadata, and renders LegalPageShell with refundHtml", () => {
  const pagePath = path.join(SRC, "app", "refund", "page.tsx");
  assert.ok(fs.existsSync(pagePath), "mkn-theme/src/app/refund/page.tsx must exist");
  const src = fs.readFileSync(pagePath, "utf8");
  assert.ok(src.includes("LegalPageShell"), "refund/page.tsx must use LegalPageShell");
  assert.ok(src.includes("refundHtml"), "refund/page.tsx must pass refundHtml");
  assert.ok(src.includes("<LegalPageShell html={refundHtml} />"), "refund/page.tsx must render <LegalPageShell html={refundHtml} />");
  assert.ok(src.includes("searchParams"), "refund/page.tsx must accept searchParams for ?lang=");
  assert.ok(src.includes('"/refund"'), "refund/page.tsx metadata must target /refund");
  assert.ok(src.includes("public.refund.title"), "refund/page.tsx must use public.refund.title key");
});

test("nav.refund and public.refund.* i18n keys exist in both ar and en dictionaries", () => {
  const { commonAr } = loadTs(path.join(SRC, "lib", "i18n", "dictionaries", "ar", "common.ts"));
  const { commonEn } = loadTs(path.join(SRC, "lib", "i18n", "dictionaries", "en", "common.ts"));
  const { publicAr } = loadTs(path.join(SRC, "lib", "i18n", "dictionaries", "ar", "public.ts"));
  const { publicEn } = loadTs(path.join(SRC, "lib", "i18n", "dictionaries", "en", "public.ts"));

  assert.equal(commonAr["nav.refund"], "سياسة الاسترجاع");
  assert.equal(commonEn["nav.refund"], "Refund Policy");
  assert.ok(publicAr["public.refund.title"] && publicAr["public.refund.legalNotice"]);
  assert.ok(publicEn["public.refund.title"] && publicEn["public.refund.legalNotice"]);
});

test("refundHtml includes complete Arabic and English refund policy terms", () => {
  const { refundHtml } = loadTs(path.join(SRC, "content", "legal-html.ts"));
  const { FREELANCE_DOCUMENT_NUMBER } = loadTs(path.join(SRC, "lib", "mken", "platform-identity.ts"));

  assert.equal(typeof refundHtml, "string");
  const [ar, en] = refundHtml.split("<hr>");
  assert.ok(ar && en, "refundHtml must have Arabic and English articles separated by <hr>");

  // Arabic assertions
  assert.ok(ar.includes('<article id="ar" lang="ar" dir="rtl">'));
  assert.ok(ar.includes("27 ديسمبر 2026"), "Arabic refundHtml must have updated date");
  assert.ok(ar.includes("7 أيام"), "Arabic refundHtml must state 7-day refund");
  assert.ok(ar.includes("عدم الاستخدام"), "Arabic refundHtml must require unused condition");
  assert.ok(ar.includes("الدومين الخاص") && ar.includes("الطلبات المخصصة"), "Arabic refundHtml must state exclusions");
  assert.ok(ar.includes("info@mken.live"), "Arabic refundHtml must include info@mken.live");
  assert.ok(ar.includes("+966 54 353 0333"), "Arabic refundHtml must include WhatsApp support number");
  assert.ok(ar.includes("3 أيام عمل"), "Arabic refundHtml must state 3 business days review");
  assert.ok(ar.includes("7") && ar.includes("14") && ar.includes("وسيلة الدفع الأصلية"), "Arabic refundHtml must state 7-14 business days to original payment method");
  assert.ok(ar.includes("التجديد التلقائي"), "Arabic refundHtml must explain annual cancellation stops auto-renewal");
  assert.ok(ar.includes("التجريبية المجانية"), "Arabic refundHtml must explain free trial billing");
  assert.ok(ar.includes(FREELANCE_DOCUMENT_NUMBER), "Arabic refundHtml must include freelance document number via constant");

  // English assertions
  assert.ok(en.includes('<article id="en" lang="en" dir="ltr">'));
  assert.ok(en.includes("27 December 2026"), "English refundHtml must have updated date");
  assert.ok(en.includes("7 days") && en.includes("if unused"), "English refundHtml must state 7-day unused refund");
  assert.ok(en.includes("activated custom domain") && en.includes("custom request"), "English refundHtml must state exclusions");
  assert.ok(en.includes("info@mken.live"), "English refundHtml must include info@mken.live");
  assert.ok(en.includes("+966 54 353 0333"), "English refundHtml must include WhatsApp support number");
  assert.ok(en.includes("3 business days"), "English refundHtml must state 3 business days review");
  assert.ok(en.includes("7–14 business days") || en.includes("7-14 business days"), "English refundHtml must state 7-14 business days");
  assert.ok(en.includes("original payment method"), "English refundHtml must state original payment method");
  assert.ok(en.includes("automatic renewal"), "English refundHtml must explain annual cancellation stops automatic renewal");
  assert.ok(en.includes("no charge during the free trial"), "English refundHtml must explain free trial billing");
  assert.ok(en.includes(FREELANCE_DOCUMENT_NUMBER), "English refundHtml must include freelance document number via constant");
});

test("/refund is linked from Footer.tsx (platform only), LegalPageShell.tsx, PlanPrices.tsx, sitemap.ts, and /terms section 5", () => {
  const i18n = loadTs(path.join(SRC, "lib", "i18n", "index.ts"));

  // 1. Footer.tsx (AR & EN)
  for (const locale of ["ar", "en"]) {
    const translator = i18n.createTranslator(locale);
    const footerMod = loadTs(path.join(SRC, "components", "Footer.tsx"), {
      "next/link": { __esModule: true, default: LinkMock },
      "@/context/LanguageContext": { useLanguage: () => ({ locale, t: translator }) },
      "@/context/OccasionContext": {
        useOccasion: () => ({
          activeOccasion: "none",
          occasionDetails: {
            accentColor: "#c2410c",
            badgeBg: "bg-orange-500/15",
            slogan: "Local visibility",
            shortName: "Default",
            couponCode: "MKN10",
          },
          openModal: () => {},
        }),
      },
      "@/components/social/NeonSocialRow": {
        __esModule: true,
        default: () => React.createElement("div"),
      },
      "@/components/PlatformMark": {
        PlatformMark: () => React.createElement("span", null, "M"),
      },
    });
    const html = ReactDOMServer.renderToStaticMarkup(React.createElement(footerMod.default));
    const expectedLabel = locale === "ar" ? "سياسة الاسترجاع" : "Refund Policy";
    assert.ok(html.includes('href="/refund"') && html.includes(expectedLabel), `Footer (${locale}) must link to /refund with label ${expectedLabel}`);
  }

  // Must NOT be added to tenant StorefrontFrame.tsx
  const storefrontFrame = fs.readFileSync(path.join(SRC, "components", "storefront", "StorefrontFrame.tsx"), "utf8");
  assert.ok(!storefrontFrame.includes("/refund"), "StorefrontFrame.tsx must NOT link to platform /refund");

  // 2. LegalPageShell.tsx
  const shellMod = loadTs(path.join(SRC, "components", "legal", "LegalPageShell.tsx"), {
    "next/link": { __esModule: true, default: LinkMock },
    "@/components/Navbar": { __esModule: true, default: () => React.createElement("header") },
    "@/components/Footer": { __esModule: true, default: () => React.createElement("footer") },
    "@/context/LanguageContext": { useLanguage: () => ({ locale: "ar", t: i18n.createTranslator("ar") }) },
  });
  const shellHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(shellMod.default, { html: "<p>test</p>" }));
  assert.ok(shellHtml.includes('href="/privacy"') && shellHtml.includes('href="/terms"') && shellHtml.includes('href="/refund"'), "LegalPageShell nav must link to /privacy, /terms, and /refund");

  // 3. PlanPrices.tsx
  const planPricesMod = loadTs(path.join(SRC, "components", "marketing", "PlanPrices.tsx"), {
    "next/link": { __esModule: true, default: LinkMock },
    "@/context/LanguageContext": { useLanguage: () => ({ locale: "ar", dir: "rtl", t: i18n.createTranslator("ar") }) },
  });
  const pricingHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(planPricesMod.PlanPrices));
  assert.ok(
    pricingHtml.includes('href="/refund"') && pricingHtml.includes("7 أيام"),
    "PlanPrices.tsx must link public.pricing.refundNote to /refund"
  );

  // 4. sitemap.ts (both tenantRoutes and marketingRoutes)
  const sitemapSrc = fs.readFileSync(path.join(SRC, "app", "sitemap.ts"), "utf8");
  const refundMatches = sitemapSrc.match(/path:\s*["']\/refund["']/g) || [];
  assert.equal(refundMatches.length, 2, "sitemap.ts must include /refund in BOTH tenantRoutes and marketingRoutes");

  // 5. /terms section 5 (Arabic & English)
  const { termsHtml } = loadTs(path.join(SRC, "content", "legal-html.ts"));
  const [termsAr, termsEn] = termsHtml.split("<hr>");
  const termsArSec5 = termsAr.slice(termsAr.indexOf("<h2>5."), termsAr.indexOf("<h2>6."));
  const termsEnSec5 = termsEn.slice(termsEn.indexOf("<h2>5."), termsEn.indexOf("<h2>6."));
  assert.ok(termsArSec5.includes('href="/refund"'), "Arabic /terms section 5 must link to /refund");
  assert.ok(termsEnSec5.includes('href="/refund"'), "English /terms section 5 must link to /refund");
});

test("/privacy section 6 contains cross-border data transfer disclosure (AR & EN) and updated date", () => {
  const { privacyHtml } = loadTs(path.join(SRC, "content", "legal-html.ts"));
  const [ar, en] = privacyHtml.split("<hr>");

  assert.ok(ar.includes("27 ديسمبر 2026"), "Arabic /privacy must be dated 27 ديسمبر 2026");
  assert.ok(en.includes("27 December 2026"), "English /privacy must be dated 27 December 2026");

  const arSec6 = ar.slice(ar.indexOf("<h2>6."), ar.indexOf("<h2>7."));
  const enSec6 = en.slice(en.indexOf("<h2>6."), en.indexOf("<h2>7."));

  assert.ok(arSec6.includes("Supabase") && arSec6.includes("مومباي") && arSec6.includes("الهند"), "Arabic /privacy section 6 must disclose Supabase in Mumbai, India");
  assert.ok(arSec6.includes("Vercel") && arSec6.includes("الولايات المتحدة"), "Arabic /privacy section 6 must disclose Vercel in the United States");
  assert.ok(arSec6.includes("خارج المملكة العربية السعودية"), "Arabic /privacy section 6 must disclose processing outside KSA");
  assert.ok(arSec6.includes("PDPL") && arSec6.includes("SDAIA"), "Arabic /privacy section 6 must cite PDPL and SDAIA safeguards");

  assert.ok(enSec6.includes("Supabase") && enSec6.includes("Mumbai, India"), "English /privacy section 6 must disclose Supabase in Mumbai, India");
  assert.ok(enSec6.includes("Vercel") && enSec6.includes("United States"), "English /privacy section 6 must disclose Vercel in the United States");
  assert.ok(enSec6.includes("outside the Kingdom of Saudi Arabia"), "English /privacy section 6 must disclose processing outside KSA");
  assert.ok(enSec6.includes("PDPL") && enSec6.includes("SDAIA"), "English /privacy section 6 must cite PDPL and SDAIA safeguards");
});

test("/terms contains cancellation/free-trial clarification, ZATCA CSID merchant responsibility clause, approved pricing, and updated date", () => {
  const { termsHtml } = loadTs(path.join(SRC, "content", "legal-html.ts"));
  const [ar, en] = termsHtml.split("<hr>");

  assert.ok(ar.includes("27 ديسمبر 2026"), "Arabic /terms must be dated 27 ديسمبر 2026");
  assert.ok(en.includes("27 December 2026"), "English /terms must be dated 27 December 2026");

  // Section 5: approved pricing, 7-day refund, cancellation, free trial
  const arSec5 = ar.slice(ar.indexOf("<h2>5."), ar.indexOf("<h2>6."));
  const enSec5 = en.slice(en.indexOf("<h2>5."), en.indexOf("<h2>6."));

  assert.ok(arSec5.includes("598 ر.س / سنوياً شامل الضريبة"), "Arabic /terms section 5 must preserve 598 SAR/yr VAT-included price");
  assert.ok(arSec5.includes("7 أيام") && arSec5.includes("الدومين الخاص"), "Arabic /terms section 5 must preserve 7-day refund wording");
  assert.ok(arSec5.includes("التجديد التلقائي"), "Arabic /terms section 5 must clarify annual cancellation");
  assert.ok(arSec5.includes("دون أي رسوم خلال فترة التجربة"), "Arabic /terms section 5 must clarify free trial billing");

  assert.ok(enSec5.includes("SAR 598 / year, VAT included"), "English /terms section 5 must preserve SAR 598/yr VAT-included price");
  assert.ok(enSec5.includes("7 days") && enSec5.includes("activated custom domain"), "English /terms section 5 must preserve 7-day refund wording");
  assert.ok(enSec5.includes("automatic renewal"), "English /terms section 5 must clarify annual cancellation");
  assert.ok(enSec5.includes("no charge during the trial"), "English /terms section 5 must clarify free trial billing");

  // ZATCA CSID merchant responsibility clause
  assert.ok(ar.includes("CSID") && ar.includes("ZATCA") && ar.includes("المسؤولية الكاملة والمنفردة"), "Arabic /terms must include ZATCA CSID merchant responsibility clause");
  assert.ok(en.includes("CSID") && en.includes("ZATCA") && en.includes("solely responsible"), "English /terms must include ZATCA CSID merchant responsibility clause");
});

if (process.exitCode) {
  process.exit(process.exitCode);
}
console.log(`\nPASS: ${passed} legal & refund page tests passed.`);
