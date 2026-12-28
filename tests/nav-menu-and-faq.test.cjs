#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "mkn-theme");
const SRC = path.join(THEME, "src");

function resolveFromTheme(pkg) {
  return require(path.join(THEME, "node_modules", pkg));
}

const ts = resolveFromTheme("typescript");
const React = resolveFromTheme("react");
const ReactDOMServer = resolveFromTheme("react-dom/server");
const lucideReact = resolveFromTheme("lucide-react");

function loadTs(filePath, stubs = {}, cache = new Map()) {
  const fullPath = path.isAbsolute(filePath) ? filePath : path.join(ROOT, filePath);
  if (cache.has(fullPath)) return cache.get(fullPath);

  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  cache.set(fullPath, mod.exports);

  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(stubs, spec)) return stubs[spec];
    if (spec === "react") return React;
    if (spec === "react/jsx-runtime") return resolveFromTheme("react/jsx-runtime");
    if (spec === "lucide-react") return lucideReact;
    if (spec.startsWith("@/")) {
      const base = path.join(SRC, spec.slice(2));
      const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
      const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (!found) throw new Error(`Missing module ${spec}`);
      return loadTs(found, stubs, cache);
    }
    if (spec.startsWith(".")) {
      const base = path.resolve(path.dirname(fullPath), spec);
      const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
      const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (found) return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(spec);
  };

  const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(fullPath, mod.exports);
  return mod.exports;
}

const LinkMock = ({ href, children, ...rest }) =>
  React.createElement("a", { href: typeof href === "string" ? href : String(href), ...rest }, children);

const i18n = loadTs(path.join(SRC, "lib", "i18n", "index.ts"));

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

console.log("=== Mobile Navigation Menu & Homepage FAQ Accordion Tests ===");

function renderNavbar(locale, { user = null, pathname = "/" } = {}) {
  const translator = i18n.createTranslator(locale);
  const dir = i18n.localeDir(locale);
  const navbarMod = loadTs(path.join(SRC, "components", "Navbar.tsx"), {
    "next/link": { __esModule: true, default: LinkMock },
    "next/navigation": { usePathname: () => pathname },
    "@/context/AppContext": {
      useApp: () => ({ user, logout: () => {}, ownedTenants: [] }),
    },
    "@/context/AdminContext": {
      useAdmin: () => ({ isAdmin: false }),
    },
    "@/context/OccasionContext": {
      useOccasion: () => ({
        activeOccasion: "none",
        occasionDetails: { accentColor: "#10B981", slogan: "Local visibility" },
      }),
    },
    "@/context/LanguageContext": {
      useLanguage: () => ({ locale, dir, isRtl: dir === "rtl", t: translator }),
    },
    "@/components/occasions/OccasionThemeSelector": {
      OccasionThemeSelector: () => React.createElement("div", { "data-testid": "occasion-selector" }),
    },
    "@/components/PlatformMark": {
      PlatformMark: () => React.createElement("span", { "data-testid": "platform-mark" }, "M"),
    },
    "@/components/ColorSchemeToggle": {
      ColorSchemeToggle: () =>
        React.createElement("button", { type: "button", "data-testid": "color-scheme-toggle" }, "theme"),
    },
    "@/components/LanguageSwitcher": {
      LanguageSwitcher: () =>
        React.createElement("button", { type: "button", "data-testid": "language-switcher" }, "lang"),
    },
  });

  return ReactDOMServer.renderToStaticMarkup(React.createElement(navbarMod.default));
}

test("Navbar mobile toggle exposes aria-expanded, aria-controls, and localized accessible label (AR & EN)", () => {
  const arHtml = renderNavbar("ar");
  assert.match(
    arHtml,
    /<button[^>]*aria-expanded="false"[^>]*aria-controls="mobile-nav-panel"[^>]*aria-label="القائمة"/,
    "AR mobile toggle must expose aria-expanded, aria-controls=mobile-nav-panel, and aria-label=القائمة"
  );
  assert.ok(arHtml.includes('id="mobile-nav-panel"'), "mobile-nav-panel target id must exist in DOM");

  const enHtml = renderNavbar("en");
  assert.match(
    enHtml,
    /<button[^>]*aria-expanded="false"[^>]*aria-controls="mobile-nav-panel"[^>]*aria-label="Menu"/,
    "EN mobile toggle must expose aria-expanded, aria-controls=mobile-nav-panel, and aria-label=Menu"
  );
  assert.ok(enHtml.includes('id="mobile-nav-panel"'), "mobile-nav-panel target id must exist in EN DOM");
});

test("Navbar does not duplicate LanguageSwitcher or ColorSchemeToggle inside the mobile menu", () => {
  const arHtml = renderNavbar("ar");
  const langMatches = arHtml.match(/data-testid="language-switcher"/g) || [];
  const themeMatches = arHtml.match(/data-testid="color-scheme-toggle"/g) || [];
  assert.equal(langMatches.length, 1, "LanguageSwitcher must appear only once (in header, not duplicated in mobile menu)");
  assert.equal(themeMatches.length, 1, "ColorSchemeToggle must appear only once (in header, not duplicated in mobile menu)");

  const panelIdx = arHtml.indexOf('id="mobile-nav-panel"');
  assert.ok(panelIdx > 0);
  const panelSlice = arHtml.slice(panelIdx);
  assert.equal(panelSlice.includes('data-testid="language-switcher"'), false, "Mobile menu panel must not contain LanguageSwitcher");
  assert.equal(panelSlice.includes('data-testid="color-scheme-toggle"'), false, "Mobile menu panel must not contain ColorSchemeToggle");
});

test("Navbar mobile menu items include icons, non-truncated wrapping descriptions, full-width trial CTA, and RTL/LTR hover/active/focus states", () => {
  assert.equal(i18n.arDictionary["nav.register"], "ابدأ التجربة المجانية");
  assert.equal(i18n.enDictionary["nav.register"], "Start Free Trial");

  for (const locale of ["ar", "en"]) {
    const html = renderNavbar(locale);
    const panelStart = html.indexOf('id="mobile-nav-panel"');
    const backdropStart = html.indexOf('data-testid="mobile-nav-backdrop"');
    assert.ok(panelStart > 0 && backdropStart > panelStart, "Panel and dimmed backdrop must both render");

    const panelHtml = html.slice(panelStart, backdropStart);
    const t = i18n.createTranslator(locale);

    // Every nav item has title + concise wrapping description (no single-line truncate clipping)
    for (const key of ["nav.homeDesc", "nav.servicesDesc", "nav.whyMkenDesc", "nav.contactDesc"]) {
      const desc = t(key);
      assert.ok(panelHtml.includes(desc), `Mobile menu (${locale}) must render description ${key}`);
      assert.ok(desc.length <= 48, `Mobile menu description ${key} (${locale}) should stay concise for narrow screens`);
    }
    const navStart = panelHtml.indexOf("<nav");
    const navEnd = panelHtml.indexOf("</nav>");
    assert.ok(navStart >= 0 && navEnd > navStart, "Mobile nav element must exist inside panel");
    const mobileNavHtml = panelHtml.slice(navStart, navEnd);
    assert.equal(/\btruncate\b/.test(mobileNavHtml), false, `Mobile nav (${locale}) must not clip descriptions with truncate`);
    assert.ok(
      mobileNavHtml.includes("leading-snug whitespace-normal"),
      `Mobile nav (${locale}) descriptions must allow clean wrapping with leading-snug whitespace-normal`
    );

    // Crisp SVG icons & directional chevron
    const svgCount = (panelHtml.match(/<svg\b/g) || []).length;
    assert.ok(svgCount >= 9, `Mobile menu (${locale}) should render icons + chevrons + CTA arrow (found ${svgCount})`);
    assert.ok(panelHtml.includes("ltr:rotate-180"), "Directional indicators must flip cleanly in LTR");
    assert.ok(panelHtml.includes("rtl:group-hover:-translate-x-1") && panelHtml.includes("ltr:group-hover:translate-x-1"));

    // Visible hover, active, and focus-visible states
    assert.ok(panelHtml.includes("hover:bg-slate-100") && panelHtml.includes("dark:hover:bg-white/[0.07]"));
    assert.ok(panelHtml.includes("active:scale-[0.99]"));
    assert.ok(panelHtml.includes("focus-visible:ring-2"));

    // Full-width prominent free-trial CTA with localized label
    const expectedCta = locale === "ar" ? "ابدأ التجربة المجانية" : "Start Free Trial";
    assert.match(
      panelHtml,
      new RegExp(`<a[^>]*href="/preview"[^>]*class="[^"]*w-full[^"]*from-emerald-600[^>]*>[\\s\\S]*?${expectedCta}`),
      `Free-trial CTA (${locale}) must be a full-width prominent button with label "${expectedCta}"`
    );

    // Theme-matched elevated surface (dark + light) and reduced-motion classes
    assert.ok(panelHtml.includes("dark:bg-[#141418]/98"), "Dark mode mobile panel must use dark elevated surface");
    assert.ok(panelHtml.includes("bg-white/98"), "Light mode mobile panel must use matching light elevated surface");
    assert.ok(panelHtml.includes("motion-reduce:transition-none"), "Panel transition must respect prefers-reduced-motion");

    // Backdrop dims background content and respects reduced motion
    const backdropHtml = html.slice(backdropStart);
    assert.ok(backdropHtml.includes("backdrop-blur-sm") && backdropHtml.includes("dark:bg-black/70"));
    assert.ok(backdropHtml.includes("motion-reduce:transition-none"));
  }
});

test("Navbar wires Escape close, outside-click/backdrop close, and focus restoration to toggle button", () => {
  const navbarSrc = fs.readFileSync(path.join(SRC, "components", "Navbar.tsx"), "utf8");
  assert.ok(navbarSrc.includes('event.key === "Escape"'), "Navbar must close mobile menu on Escape");
  assert.ok(navbarSrc.includes("closeMobileMenu(true)"), "Escape and outside/backdrop close must restore focus");
  assert.ok(navbarSrc.includes("mobileMenuButtonRef.current?.focus()"), "Focus must return to the menu toggle button");
  assert.ok(navbarSrc.includes('"pointerdown"'), "Navbar must listen for outside pointerdown clicks/taps");
  assert.ok(navbarSrc.includes("onClick={() => closeMobileMenu(true)}"), "Backdrop click/tap must close and return focus");

  // Color scheme default matches layout.tsx dark default so dark pages never flash/clash with a white panel
  const colorSchemeMod = loadTs(path.join(SRC, "lib", "mken", "color-scheme.ts"));
  assert.equal(colorSchemeMod.readStoredColorScheme(), "dark", "Default scheme without storage must match dark layout");
});

test("English nav labels and descriptions use brand name Mken (never Makkan)", () => {
  for (const key of ["nav.whyMken", "nav.homeDesc", "nav.servicesDesc", "nav.whyMkenDesc", "nav.contactDesc"]) {
    const val = i18n.enDictionary[key];
    assert.equal(/\bMakkan\b/i.test(val), false, `EN key ${key} must not contain 'Makkan': ${val}`);
  }
  assert.ok(i18n.enDictionary["nav.whyMken"].includes("Mken"));
});

test("Homepage FAQ accordion renders with first item open, single-open semantics, +/× icon toggle, and AR/EN localization", () => {
  for (const locale of ["ar", "en"]) {
    const translator = i18n.createTranslator(locale);
    const dir = i18n.localeDir(locale);
    const faqMod = loadTs(path.join(SRC, "components", "home", "HomeFaqAccordion.tsx"), {
      "next/link": { __esModule: true, default: LinkMock },
      "@/context/LanguageContext": {
        useLanguage: () => ({ locale, dir, isRtl: dir === "rtl", t: translator }),
      },
    });

    // Verify single-open state transition helper
    const items = faqMod.HOME_FAQ_ITEMS;
    assert.ok(items.length >= 4, "FAQ should have multiple questions");
    assert.equal(faqMod.nextFaqOpenId(items[0].id, items[1].id), items[1].id, "Opening another item closes the previous one");
    assert.equal(faqMod.nextFaqOpenId(items[1].id, items[1].id), null, "Clicking the currently open item closes it");
    assert.equal(faqMod.nextFaqOpenId(null, items[2].id), items[2].id, "Opening an item from all-closed opens it");

    const html = ReactDOMServer.renderToStaticMarkup(React.createElement(faqMod.HomeFaqAccordion));
    assert.ok(html.includes(`dir="${dir}"`), `FAQ section must set dir=${dir}`);
    assert.ok(html.includes('id="faq"'), "FAQ section must expose #faq anchor");

    // First item open by default with × icon; others closed with + icon
    items.forEach((item, index) => {
      const expectedExpanded = index === 0 ? "true" : "false";
      const expectedIcon = index === 0 ? "close" : "plus";
      const triggerRe = new RegExp(
        `<button[^>]*id="faq-trigger-${item.id}"[^>]*aria-expanded="${expectedExpanded}"[^>]*aria-controls="faq-panel-${item.id}"`
      );
      assert.match(html, triggerRe, `FAQ trigger ${item.id} (${locale}) must expose aria-expanded=${expectedExpanded} and aria-controls`);

      const itemStart = html.indexOf(`data-faq-item="${item.id}"`);
      const nextItemStart =
        index + 1 < items.length ? html.indexOf(`data-faq-item="${items[index + 1].id}"`) : html.length;
      const itemHtml = html.slice(itemStart, nextItemStart);

      assert.ok(
        itemHtml.includes(`data-faq-icon="${expectedIcon}"`),
        `FAQ item ${item.id} (${locale}) must show ${expectedIcon} icon`
      );
      assert.ok(
        itemHtml.includes(`id="faq-panel-${item.id}"`) &&
          itemHtml.includes('role="region"') &&
          itemHtml.includes(`aria-labelledby="faq-trigger-${item.id}"`),
        `FAQ panel ${item.id} (${locale}) must have region role and aria-labelledby`
      );

      if (index === 0) {
        assert.equal(
          new RegExp(`id="faq-panel-${item.id}"[^>]*hidden`).test(itemHtml),
          false,
          `First FAQ panel (${locale}) must be visible by default`
        );
      } else {
        assert.match(
          itemHtml,
          new RegExp(`id="faq-panel-${item.id}"[^>]*hidden`),
          `Subsequent FAQ panel ${item.id} (${locale}) must be hidden by default`
        );
      }
    });
  }

  // Homepage includes HomeFaqAccordion
  const homePageSrc = fs.readFileSync(path.join(SRC, "app", "page.tsx"), "utf8");
  assert.ok(homePageSrc.includes("<HomeFaqAccordion />"), "Homepage page.tsx must render HomeFaqAccordion");
});

test("FAQ dictionary copy uses existing approved pricing and Mken brand naming", () => {
  assert.ok(i18n.arDictionary["public.faq.a2"].includes("598 ر.س / سنوياً شامل الضريبة"));
  assert.ok(i18n.arDictionary["public.faq.a2"].includes("صفحة ويب"));
  assert.ok(i18n.enDictionary["public.faq.a2"].includes("SAR 598 / year, VAT included"));
  assert.ok(i18n.enDictionary["public.faq.a2"].includes("Web Page"));

  for (const key of Object.keys(i18n.enDictionary)) {
    if (!key.startsWith("public.faq.")) continue;
    assert.equal(/\bMakkan\b/i.test(i18n.enDictionary[key]), false, `EN FAQ key ${key} must use Mken, never Makkan`);
    assert.equal(/\bSaver\b/.test(i18n.enDictionary[key]), false, `EN FAQ key ${key} must not use Saver`);
    assert.equal(i18n.arDictionary[key].includes("التوفيرية"), false, `AR FAQ key ${key} must not use التوفيرية`);
  }
});

console.log(`\nTotal nav-menu & FAQ tests passed: ${passed}`);
