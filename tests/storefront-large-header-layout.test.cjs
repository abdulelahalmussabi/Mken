'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, 'mkn-theme/node_modules', pkg),
    path.join(ROOT, '../../mkn-theme/node_modules', pkg),
    pkg,
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error(`Could not resolve ${pkg} for tests`);
}

const ts = resolveFromTheme('typescript');
const React = resolveFromTheme('react');
const ReactDOMServer = resolveFromTheme('react-dom/server');

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id === 'react') return React;
    if (id === 'react/jsx-runtime') return resolveFromTheme('react/jsx-runtime');
    if (id.startsWith('@/')) {
      const base = path.join('mkn-theme/src', id.slice(2));
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', path.join(base, 'index.ts')];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
    }
    if (id.startsWith('.')) {
      const base = path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', path.join(base, 'index.ts')];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (found) return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const hero = loadTs('mkn-theme/src/lib/mken/hero-presentation.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');

function makeLangStub(locale) {
  return {
    useLanguage: () => ({
      locale,
      allowedLocales: ['ar', 'en'],
      setLocale: () => {},
      toggleLocale: () => {},
      t: i18n.createTranslator(locale),
    }),
  };
}

describe('Large Header Tablet & Desktop Layout (PR #77 regression fix)', () => {
  it('keeps default (non-large) header helper classes completely unchanged', () => {
    assert.equal(
      hero.headerBarContainerClass(),
      'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 min-h-20 py-2 flex items-center justify-between gap-2 sm:gap-3'
    );
    assert.equal(hero.headerBarContainerClass('default'), hero.headerBarContainerClass());

    assert.equal(
      hero.headerBrandClusterClass(),
      'flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 lg:flex-initial'
    );
    assert.equal(hero.headerBrandClusterClass('default'), hero.headerBrandClusterClass());

    assert.equal(
      hero.headerBrandLinkClass(),
      'flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 sm:flex-initial'
    );
    assert.equal(hero.headerBrandLinkClass('default'), hero.headerBrandLinkClass());

    assert.equal(hero.headerBookCtaSizeClass(), 'w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2');
    assert.equal(hero.headerBookCtaSizeClass('default'), hero.headerBookCtaSizeClass());

    assert.equal(
      hero.desktopNavShellClass(false),
      'hidden lg:flex items-center gap-1 bg-white/60 dark:bg-white/[0.04] p-1.5 rounded-full border border-slate-200/80 dark:border-white/10 backdrop-blur-xl shadow-xs'
    );
    assert.equal(hero.desktopNavShellClass(false, 'default'), hero.desktopNavShellClass(false));
    assert.equal(
      hero.desktopNavShellClass(true),
      'hidden lg:flex items-center gap-1 bg-black/25 p-1.5 rounded-full border border-white/25 backdrop-blur-md shadow-none'
    );
    assert.equal(hero.desktopNavShellClass(true, 'default'), hero.desktopNavShellClass(true));

    assert.equal(
      hero.desktopNavBookLinkClass(),
      'px-3.5 py-1.5 text-xs gap-1 font-bold text-amber-950 dark:text-amber-100 bg-amber-100 dark:bg-amber-950/40 hover:bg-amber-200 border border-amber-300 dark:border-amber-700 rounded-full transition flex items-center'
    );
    assert.equal(hero.desktopNavBookLinkClass('default'), hero.desktopNavBookLinkClass());

    assert.equal(
      hero.visitorLoginClass(false),
      'hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-line text-xs font-bold text-foreground hover:border-emerald-500/50'
    );
    assert.equal(hero.visitorLoginClass(false, 'default'), hero.visitorLoginClass(false));
    assert.equal(
      hero.visitorLoginClass(true),
      'hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 border border-white/30 text-xs font-bold text-white hover:bg-white/20 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]'
    );
    assert.equal(hero.visitorLoginClass(true, 'default'), hero.visitorLoginClass(true));
  });

  it('gives the brand area uninterrupted room and separates the desktop nav onto its own row in large mode', () => {
    const brandCluster = hero.headerBrandClusterClass('large');
    assert.ok(brandCluster.includes('min-w-0'));
    assert.ok(brandCluster.includes('flex-1'));
    assert.equal(
      brandCluster.includes('lg:flex-initial'),
      false,
      'large brand cluster must keep flex-1 at lg+ so business name is not squeezed or overlapped'
    );

    const brandLink = hero.headerBrandLinkClass('large');
    assert.ok(brandLink.includes('min-w-0'));
    assert.ok(brandLink.includes('max-w-full'));
    assert.ok(brandLink.includes('gap-2'));
    assert.ok(brandLink.includes('sm:gap-3'));

    for (const overlay of [false, true]) {
      const navRow = hero.largeDesktopNavRowClass(overlay);
      assert.ok(navRow.includes('hidden lg:block'), 'large desktop nav row renders only at lg+');
      assert.ok(navRow.includes('border-t'), 'large desktop nav row visually separates from brand row');

      const navShell = hero.desktopNavShellClass(overlay, 'large');
      assert.ok(navShell.includes('inline-flex'));
      assert.ok(navShell.includes('max-w-full'));
      assert.ok(navShell.includes('overflow-x-auto'));
      assert.equal(navShell.includes('hidden lg:flex'), false);
    }

    // Preserves enlarged logo and enlarged brand typography
    assert.ok(hero.headerLogoClass('large').includes('h-[60px]'));
    assert.ok(hero.headerLogoClass('large').includes('sm:h-[64px]'));
    assert.ok(hero.headerLogoClass('large').includes('lg:h-[68px]'));
    assert.ok(hero.brandTitleClass(false, 'large').includes('text-sm sm:text-base lg:text-lg'));
    assert.ok(hero.brandTitleClass(true, 'large').includes('text-sm sm:text-base lg:text-lg'));
  });

  it('prevents wrapping on every large-header nav label and header action button', () => {
    for (const overlay of [false, true]) {
      for (const active of [false, true]) {
        const navLink = hero.desktopNavLinkClass(overlay, active, 'large');
        assert.ok(navLink.includes('whitespace-nowrap'), 'large desktop nav link must stay on one line');
        assert.ok(navLink.includes('shrink-0'), 'large desktop nav link must not shrink');
        assert.ok(navLink.includes('text-[15px]'));

        const mobLink = hero.mobileNavLinkClass(overlay, active, 'large');
        assert.ok(mobLink.includes('whitespace-nowrap'), 'large mobile/tablet nav link must stay on one line');
        assert.ok(mobLink.includes('shrink-0'));
      }

      const loginBtn = hero.visitorLoginClass(overlay, 'large');
      assert.ok(loginBtn.includes('whitespace-nowrap'), 'large login button must stay on one line');
      assert.ok(loginBtn.includes('shrink-0'), 'large login button must not shrink');
      assert.ok(loginBtn.includes('w-10 h-10'), 'large login stays compact icon on tablet/lg');
      assert.ok(loginBtn.includes('xl:w-auto'), 'large login expands full label at xl');
    }

    const navBook = hero.desktopNavBookLinkClass('large');
    assert.ok(navBook.includes('whitespace-nowrap'), 'large desktop nav book pill must stay on one line');
    assert.ok(navBook.includes('shrink-0'), 'large desktop nav book pill must not shrink');
    assert.ok(navBook.includes('text-[15px]'));

    const headerBook = hero.headerBookCtaSizeClass('large');
    assert.ok(headerBook.includes('w-8 h-9'), '390px mobile tight book button preserved');
    assert.ok(headerBook.includes('sm:w-10 sm:h-10'), 'tablet book CTA stays compact so business name keeps room');
    assert.ok(headerBook.includes('lg:w-auto'), 'desktop book CTA expands full label at lg+');
    assert.ok(headerBook.includes('whitespace-nowrap'), 'large book CTA label must stay on one line');
  });

  it('keeps 390px mobile large-header geometry unchanged while centering tablet nav nicely', () => {
    const bar = hero.headerBarContainerClass('large');
    assert.ok(bar.includes('px-2.5'));
    assert.ok(bar.includes('min-h-[76px]'));
    assert.ok(bar.includes('gap-1'));

    for (const overlay of [false, true]) {
      const mobileShell = hero.mobileNavShellClass(overlay, 'large');
      assert.ok(mobileShell.includes('px-2.5'), 'mobile large nav keeps 10px horizontal padding at 390px');
      assert.ok(mobileShell.includes('justify-between'), 'mobile large nav keeps space-between at 390px');
      assert.ok(mobileShell.includes('gap-1'), 'mobile large nav keeps 4px gap at 390px');
      assert.ok(mobileShell.includes('overflow-x-auto'));
      assert.ok(mobileShell.includes('sm:justify-center'), 'tablet nav centers cleanly on sm/md');
    }

    const mobileLink = hero.mobileNavLinkClass(false, false, 'large');
    assert.ok(mobileLink.includes('px-2'));
    assert.ok(mobileLink.includes('sm:px-3.5'));
    assert.ok(mobileLink.includes('text-sm'));
    assert.ok(mobileLink.includes('whitespace-nowrap'));
    assert.ok(mobileLink.includes('shrink-0'));
  });

  it('supports RTL (Arabic) and LTR (English) cleanly across LanguageSwitcher and WhatsappCta labelFrom breakpoints', () => {
    for (const locale of ['ar', 'en']) {
      const { LanguageSwitcher } = loadTs('mkn-theme/src/components/LanguageSwitcher.tsx', {
        '@/context/LanguageContext': makeLangStub(locale),
        'lucide-react': {
          Globe: (props) => React.createElement('svg', { 'data-icon': 'globe', ...props }),
        },
      });
      const { WhatsappCta } = loadTs('mkn-theme/src/components/social/NeonSocialIcons.tsx', {
        '@/context/LanguageContext': makeLangStub(locale),
      });

      const expectedLangLabel = locale === 'ar' ? 'English' : 'العربية';
      const langHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(LanguageSwitcher, {
          variant: 'compact',
          iconOnlyOnMobile: true,
          tightMobile: true,
          labelFrom: 'md',
          className: 'whitespace-nowrap',
        })
      );
      assert.ok(langHtml.includes('w-8 h-9'), 'large LanguageSwitcher keeps 390px tightMobile size');
      assert.ok(langHtml.includes('sm:w-10 sm:h-10 md:w-auto'), 'large LanguageSwitcher expands at md');
      assert.ok(langHtml.includes(`<span class="hidden md:inline">${expectedLangLabel}</span>`));
      assert.ok(langHtml.includes('whitespace-nowrap'));

      const waHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(WhatsappCta, {
          href: 'https://wa.me/966501234567',
          size: 'sm',
          compactOnMobile: true,
          tightMobile: true,
          labelFrom: 'xl',
          className: 'whitespace-nowrap',
        })
      );
      const expectedWaLabel = i18n.t(locale, 'storefront.cta.whatsapp');
      assert.ok(waHtml.includes('w-8 h-9'), 'large WhatsappCta keeps 390px tightMobile size');
      assert.ok(waHtml.includes('sm:w-10 sm:h-10 xl:w-auto'), 'large WhatsappCta expands label at xl');
      assert.ok(waHtml.includes(`<span class="hidden xl:inline">${expectedWaLabel}</span>`));
      assert.ok(waHtml.includes('whitespace-nowrap'));
      assert.ok(waHtml.includes(`aria-label="${expectedWaLabel}"`));
      assert.ok(waHtml.includes(`title="${expectedWaLabel}"`));
    }
  });

  it('wires StorefrontFrame cleanly with dedicated large desktop nav row and direction-agnostic spacing', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('headerBrandClusterClass(headerSize)'));
    assert.ok(frameSrc.includes('headerBrandLinkClass(headerSize)'));
    assert.ok(frameSrc.includes('largeDesktopNavRowClass(headerOverlay)'));
    assert.ok(frameSrc.includes('data-large-desktop-nav-row="true"'));
    assert.ok(frameSrc.includes('desktopNavShellClass(headerOverlay, headerSize)'));
    assert.ok(frameSrc.includes('visitorLoginClass(headerOverlay, headerSize)'));
    assert.ok(frameSrc.includes('labelFrom="md"'));
    assert.ok(frameSrc.includes('labelFrom={largeHeader ? "xl" : "sm"}'));
    assert.ok(frameSrc.includes('largeHeader ? "hidden lg:inline" : "hidden sm:inline"'));

    // Extract the <header>...</header> markup and verify zero hardcoded left/right spacing classes
    const headerMatch = frameSrc.match(/<header[\s\S]*?<\/header>/);
    assert.ok(headerMatch, 'StorefrontFrame must contain <header> block');
    const headerMarkup = headerMatch[0];
    assert.equal(
      /\b(?:ml|mr|pl|pr|left|right)-/.test(headerMarkup),
      false,
      'StorefrontFrame <header> must stay direction-agnostic for RTL and LTR'
    );
  });
});
