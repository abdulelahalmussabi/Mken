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

const EXPECTED_NUMBER = "FL-981407162";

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

function walkFiles(dir) {
  let out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walkFiles(full));
    else out.push(full);
  }
  return out;
}

function renderFooterForLocale(locale) {
  const i18n = loadTs(path.join(SRC, "lib", "i18n", "index.ts"));
  const translator = i18n.createTranslator(locale);

  const LinkMock = ({ href, children, ...rest }) =>
    React.createElement("a", { href: String(href), ...rest }, children);

  const footerMod = loadTs(path.join(SRC, "components", "Footer.tsx"), {
    "next/link": { __esModule: true, default: LinkMock },
    "@/context/LanguageContext": {
      useLanguage: () => ({ locale, t: translator }),
    },
    "@/context/OccasionContext": {
      useOccasion: () => ({
        activeOccasion: "none",
        occasionDetails: {
          accentColor: "#c2410c",
          badgeBg: "bg-orange-500/15",
          slogan: locale === "en" ? "Local visibility" : "تحسين الظهور المحلي",
          shortName: locale === "en" ? "Default" : "القياسي",
          couponCode: "MKN10",
        },
        openModal: () => {},
      }),
    },
    "@/components/social/NeonSocialRow": {
      __esModule: true,
      default: () => React.createElement("div", { "data-testid": "neon-social-row" }),
    },
    "@/components/PlatformMark": {
      PlatformMark: ({ fallback }) => fallback || React.createElement("span", null, "M"),
    },
  });

  const Footer = footerMod.default;
  return ReactDOMServer.renderToStaticMarkup(React.createElement(Footer));
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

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

console.log("=== Platform Freelance Work Document Compliance Tests ===");

test("single config constant exports exact freelance document number FL-981407162", () => {
  const identity = loadTs(path.join(SRC, "lib", "mken", "platform-identity.ts"));
  assert.equal(identity.FREELANCE_DOCUMENT_NUMBER, EXPECTED_NUMBER);
});

test("no duplicate hardcoded copies of FL-981407162 anywhere in mkn-theme/src", () => {
  const matches = [];
  for (const file of walkFiles(SRC)) {
    const content = fs.readFileSync(file, "utf8");
    if (content.includes(EXPECTED_NUMBER)) {
      matches.push(path.relative(SRC, file).replace(/\\/g, "/"));
    }
  }
  assert.deepEqual(matches, ["lib/mken/platform-identity.ts"]);
});

test("platform Footer renders exact Arabic text with dir=\"ltr\" span around the number", () => {
  const html = renderFooterForLocale("ar");
  const match = html.match(/<p data-testid="platform-freelance-doc">[\s\S]*?<\/p>/);
  assert.ok(match, "Expected platform-freelance-doc element in Arabic footer");
  assert.ok(
    match[0].includes(`<span dir="ltr" class="font-mono">${EXPECTED_NUMBER}</span>`),
    `Expected LTR span wrapping ${EXPECTED_NUMBER}, got: ${match[0]}`
  );
  assert.equal(stripTags(match[0]), `وثيقة عمل حر رقم: ${EXPECTED_NUMBER}`);
});

test("platform Footer renders exact English text with dir=\"ltr\" span around the number", () => {
  const html = renderFooterForLocale("en");
  const match = html.match(/<p data-testid="platform-freelance-doc">[\s\S]*?<\/p>/);
  assert.ok(match, "Expected platform-freelance-doc element in English footer");
  assert.ok(
    match[0].includes(`<span dir="ltr" class="font-mono">${EXPECTED_NUMBER}</span>`),
    `Expected LTR span wrapping ${EXPECTED_NUMBER}, got: ${match[0]}`
  );
  assert.equal(stripTags(match[0]), `Freelance Work Document No. ${EXPECTED_NUMBER}`);
});

test("platform pages (home, pricing, terms, privacy, help, register) use platform Footer", () => {
  const directPages = [
    "app/page.tsx",
    "app/pricing/page.tsx",
    "app/help/page.tsx",
    "app/register/page.tsx",
  ];
  for (const rel of directPages) {
    const src = fs.readFileSync(path.join(SRC, rel), "utf8");
    assert.ok(src.includes('import Footer from "@/components/Footer"'), `${rel} should import Footer`);
    assert.ok(src.includes("<Footer />"), `${rel} should render <Footer />`);
  }

  const legalShell = fs.readFileSync(path.join(SRC, "components", "legal", "LegalPageShell.tsx"), "utf8");
  assert.ok(legalShell.includes('import Footer from "@/components/Footer"'));
  assert.ok(legalShell.includes("<Footer />"));

  for (const rel of ["app/terms/page.tsx", "app/privacy/page.tsx"]) {
    const src = fs.readFileSync(path.join(SRC, rel), "utf8");
    assert.ok(src.includes("LegalPageShell"), `${rel} should render LegalPageShell`);
  }
});

test("merchant tenant storefront pages do NOT render platform Footer or platform freelance number", () => {
  const tenantFiles = [
    "app/subscriber/[slug]/layout.tsx",
    "components/storefront/StorefrontFrame.tsx",
    "components/storefront/StorefrontSitePage.tsx",
  ];
  for (const rel of tenantFiles) {
    const src = fs.readFileSync(path.join(SRC, rel), "utf8");
    assert.ok(!src.includes("@/components/Footer"), `${rel} must not import platform Footer`);
    assert.ok(!src.includes("platform-identity"), `${rel} must not import platform-identity`);
    assert.ok(!src.includes("FREELANCE_DOCUMENT_NUMBER"), `${rel} must not reference FREELANCE_DOCUMENT_NUMBER`);
    assert.ok(!src.includes(EXPECTED_NUMBER), `${rel} must not contain ${EXPECTED_NUMBER}`);
  }
});

test("privacyHtml and termsHtml include FL-981407162 in both Arabic and English operator sections", () => {
  const { privacyHtml, termsHtml } = loadTs(path.join(SRC, "content", "legal-html.ts"));

  const [privacyAr, privacyEn] = privacyHtml.split("<hr>");
  assert.ok(privacyAr.includes(`وثيقة عمل حر رقم: <span dir="ltr">${EXPECTED_NUMBER}</span>`), "privacyAr missing freelance doc");
  assert.ok(privacyEn.includes(`Freelance Work Document No. <span dir="ltr">${EXPECTED_NUMBER}</span>`), "privacyEn missing freelance doc");

  const [termsAr, termsEn] = termsHtml.split("<hr>");
  assert.ok(termsAr.includes(`وثيقة عمل حر رقم: <span dir="ltr">${EXPECTED_NUMBER}</span>`), "termsAr missing freelance doc");
  assert.ok(termsEn.includes(`Freelance Work Document No. <span dir="ltr">${EXPECTED_NUMBER}</span>`), "termsEn missing freelance doc");
});

if (process.exitCode) {
  process.exit(process.exitCode);
}
console.log(`\nPASS: ${passed} platform freelance work document tests passed.`);
