'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js'];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
      return loadTs(found, stubs, cache);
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

async function run() {
  console.log('====================================================');
  console.log('🧪 Full-bleed hero + scroll reveal tests');
  console.log('====================================================\n');

  const hero = loadTs('mkn-theme/src/lib/mken/hero-presentation.ts');
  const reveal = loadTs('mkn-theme/src/lib/mken/storefront-reveal.ts');
  const pages = loadTs('mkn-theme/src/lib/mken/pages.ts', {
    '@/lib/mken/almahrusa-content': { applyAlmahrusaDefaults: (c) => c },
    '@/lib/mken/rewaq-content': { applyRewaqDefaults: (c) => c },
    '@/lib/mken/rewa-content': { applyRewaDefaults: (c) => c },
    '@/lib/mken/tenant-host': { isPlatformHostname: () => true },
    '@/lib/mken/settings': {
      EMAIL_TYPES: [],
      SOCIAL_PLATFORMS: [],
      buildSocialUrl: () => '',
      resolveSettings: () => ({ emails: {}, social: {}, serviceArea: { enabled: false, center: { lat: 0, lng: 0 }, city: '' } }),
    },
    '@/lib/mken/tenant': {
      ensureTenantRow: async () => ({ row: null }),
      writeTenantConfig: async () => ({ row: null }),
    },
  });

  const media = {
    heroVideoUrl: '/almahrusa/hero.mp4',
    heroPosterUrl: '/almahrusa/hero.web.jpg',
    heroImage: '/almahrusa/hero.web.jpg',
  };

  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'fullbleed', isHome: true, ...media }),
    true,
    'fullbleed home with media is full-bleed'
  );
  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'fullbleed', isHome: true, heroImage: '/almahrusa/hero.web.jpg' }),
    true,
    'a still hero image is enough media'
  );
  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'classic', isHome: true, ...media }),
    false,
    'classic tenants stay on the standard hero'
  );
  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'fullbleed', isHome: false, ...media }),
    false,
    'inner pages never use the overlay hero'
  );
  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'fullbleed', isHome: true, heroVideoUrl: '  ', heroImage: '' }),
    false,
    'fullbleed without media stays classic'
  );
  assert.strictEqual(
    hero.isFullBleedHero({ heroStyle: 'wide', isHome: true, ...media }),
    false,
    'unknown styles are not full-bleed'
  );
  console.log('✅ 1. isFullBleedHero gates on style, home, and media');

  assert.strictEqual(hero.headerOverlayActive(false, 0), false);
  assert.strictEqual(hero.headerOverlayActive(true, 0), true);
  assert.strictEqual(hero.headerOverlayActive(true, hero.HEADER_SOLID_AFTER_PX), true);
  assert.strictEqual(hero.headerOverlayActive(true, hero.HEADER_SOLID_AFTER_PX + 1), false);
  assert.ok(hero.storefrontHeaderClass(false, 0).includes('bg-white/85'));
  assert.ok(hero.storefrontHeaderClass(false, 0).includes('backdrop-blur-2xl'));
  assert.ok(!hero.storefrontHeaderClass(false, 0).includes('bg-transparent'));
  assert.ok(!hero.storefrontHeaderClass(false, 0).includes('bg-gradient-to-b'), 'solid header must not get overlay scrim');
  const overlay = hero.storefrontHeaderClass(true, 0);
  assert.ok(overlay.includes('bg-transparent'), 'overlay header is transparent');
  assert.ok(overlay.includes('bg-gradient-to-b'), 'overlay header adds subtle top scrim');
  assert.ok(overlay.includes('text-white'), 'overlay header uses white type');
  assert.ok(overlay.includes('backdrop-blur-none'));
  const scrolled = hero.storefrontHeaderClass(true, 80);
  assert.ok(scrolled.includes('bg-white/85'), 'scrolled header returns to frosted');
  assert.ok(scrolled.includes('backdrop-blur-2xl'));
  assert.ok(!scrolled.includes('bg-transparent'));
  assert.ok(!scrolled.includes('bg-gradient-to-b'), 'scrolled header removes overlay scrim');
  assert.ok(hero.desktopNavShellClass(true).includes('bg-slate-950/55'));
  assert.ok(hero.desktopNavShellClass(false).includes('bg-white/60'));
  assert.ok(hero.desktopNavLinkClass(true, false).includes('text-white'));
  assert.ok(hero.desktopNavLinkClass(false, false).includes('text-muted'));
  assert.ok(hero.desktopNavBookClass(true).includes('bg-amber-300') && hero.desktopNavBookClass(true).includes('text-slate-950'));
  assert.ok(hero.desktopNavBookClass(false).includes('bg-amber-100') && hero.desktopNavBookClass(false).includes('dark:bg-amber-950/40'));
  assert.ok(hero.mobileNavShellClass(true).includes('gap-1') && !hero.mobileNavShellClass(true).includes('gap-1.5'), 'overlay mobile nav restores compact gap-1 spacing');
  assert.ok(hero.mobileNavShellClass(false).includes('gap-1'));
  assert.ok(hero.mobileNavLinkClass(true, true).includes('bg-white') && hero.mobileNavLinkClass(true, true).includes('text-slate-950'));
  assert.ok(!/\bborder\b/.test(hero.mobileNavLinkClass(true, true)), 'active overlay mobile nav pill must not add extra layout border width');
  assert.ok(hero.mobileNavLinkClass(true, false).includes('bg-slate-950/55') && hero.mobileNavLinkClass(true, false).includes('text-white'));
  assert.ok(!/\bborder\b/.test(hero.mobileNavLinkClass(true, false)), 'inactive overlay mobile nav pill must use ring instead of layout-widening border');
  assert.ok(hero.mobileNavLinkClass(true, false).includes('ring-1'));
  assert.ok(hero.mobileNavLinkClass(false, true).includes('bg-surface-2') && hero.mobileNavLinkClass(false, false).includes('text-muted'));
  assert.ok(hero.visitorLoginClass(true).includes('bg-slate-950/55') && hero.visitorLoginClass(true).includes('text-white'));
  assert.ok(hero.visitorLoginClass(false).includes('bg-surface') && hero.visitorLoginClass(false).includes('text-foreground'));
  assert.ok(hero.visitorLogoutClass(true).includes('bg-slate-950/55') && hero.visitorLogoutClass(true).includes('text-white'));
  assert.ok(hero.visitorLogoutClass(false).includes('bg-surface') && hero.visitorLogoutClass(false).includes('text-muted'));
  assert.ok(hero.brandTitleClass(true).includes('drop-shadow'));
  assert.ok(hero.brandTitleClass(false).includes('text-foreground'));
  assert.ok(!hero.brandTitleClass(false).includes('drop-shadow'));
  console.log('✅ 2. Header is transparent until ~40px, then frosted, with overlay-only contrast');

  assert.ok(hero.promoBannerClass(false).includes('bg-amber-50'), 'solid promo stays amber');
  assert.ok(!hero.promoBannerClass(false).includes('backdrop-blur-md'));
  const glass = hero.promoBannerClass(true);
  assert.ok(glass.includes('text-white'), 'glassy promo is white');
  assert.ok(glass.includes('bg-black/40'));
  assert.ok(glass.includes('backdrop-blur-md'));
  assert.ok(glass.includes('border-white/25'));
  assert.ok(hero.promoCouponClass(true).includes('text-white'));
  assert.ok(hero.promoCouponClass(false).includes('bg-amber-100'));
  console.log('✅ 3. Promo is amber unless full-bleed, then a glassy white strip');

  const parsedClassic = pages.pagesFromConfig({ pages: { home: {} } });
  assert.strictEqual(parsedClassic.home.heroStyle, 'card');
  const parsedBleed = pages.pagesFromConfig({ pages: { home: { heroStyle: 'fullbleed' } } });
  assert.strictEqual(parsedBleed.home.heroStyle, 'fullbleed');
  const parsedCard = pages.pagesFromConfig({ pages: { home: { heroStyle: 'card' } } });
  assert.strictEqual(parsedCard.home.heroStyle, 'card');
  const parsedJunk = pages.pagesFromConfig({ pages: { home: { heroStyle: 'cinematic' } } });
  assert.strictEqual(parsedJunk.home.heroStyle, 'card');
  assert.strictEqual(pages.validatePages({ home: { heroStyle: 'fullbleed' } }), null);
  assert.strictEqual(pages.validatePages({ home: { heroStyle: 'card' } }), null);
  assert.strictEqual(typeof pages.validatePages({ home: { heroStyle: 'classic' } }), 'string');
  assert.strictEqual(typeof pages.validatePages({ home: { heroStyle: 'wide' } }), 'string');
  console.log('✅ 4. pagesFromConfig normalizes heroStyle and rejects unknown values');

  // 4b. Per-client overlay logo glow normalization, strict validation, and partial-save persistence
  assert.strictEqual(parsedClassic.home.logoGlowMode, 'auto', 'unset logoGlowMode defaults to auto');
  assert.strictEqual(parsedClassic.home.logoGlowColor, '', 'unset logoGlowColor defaults to empty string');
  assert.strictEqual(
    pages.pagesFromConfig({ pages: { home: { logoGlowMode: 'off' } } }).home.logoGlowMode,
    'off'
  );
  const custom3 = pages.pagesFromConfig({
    pages: { home: { logoGlowMode: 'custom', logoGlowColor: ' #Fa0 ' } },
  });
  assert.strictEqual(custom3.home.logoGlowMode, 'custom');
  assert.strictEqual(custom3.home.logoGlowColor, '#ffaa00', '3-digit hex normalizes to 6-digit lowercase');
  const custom6 = pages.pagesFromConfig({
    pages: { home: { logoGlowMode: 'custom', logoGlowColor: '#D4AF37' } },
  });
  assert.strictEqual(custom6.home.logoGlowMode, 'custom');
  assert.strictEqual(custom6.home.logoGlowColor, '#d4af37');

  for (const badMode of [undefined, null, '', 'AUTO', 'glow', 'none', 1, true, {}]) {
    assert.strictEqual(
      pages.pagesFromConfig({ pages: { home: { logoGlowMode: badMode } } }).home.logoGlowMode,
      'auto',
      `invalid logoGlowMode ${JSON.stringify(badMode)} must fall back to auto`
    );
  }
  for (const badColor of [
    '',
    '   ',
    'red',
    '#12',
    '#1234',
    '#1234567',
    '#gggggg',
    '#fff; filter: invert(1)',
    'url(javascript:alert(1))',
    'rgb(255,0,0)',
    null,
    123,
  ]) {
    const parsedBad = pages.pagesFromConfig({
      pages: { home: { logoGlowMode: 'custom', logoGlowColor: badColor } },
    });
    assert.strictEqual(
      parsedBad.home.logoGlowMode,
      'auto',
      `custom mode with invalid color ${JSON.stringify(badColor)} must fall back to auto`
    );
    assert.strictEqual(
      parsedBad.home.logoGlowColor,
      '',
      `invalid color ${JSON.stringify(badColor)} must be stripped`
    );
  }

  assert.strictEqual(pages.validatePages({ home: { logoGlowMode: 'auto', logoGlowColor: '' } }), null);
  assert.strictEqual(pages.validatePages({ home: { logoGlowMode: 'off', logoGlowColor: '' } }), null);
  assert.strictEqual(pages.validatePages({ home: { logoGlowMode: 'off', logoGlowColor: '#d4af37' } }), null);
  assert.strictEqual(pages.validatePages({ home: { logoGlowMode: 'custom', logoGlowColor: '#abc' } }), null);
  assert.strictEqual(pages.validatePages({ home: { logoGlowMode: 'custom', logoGlowColor: '#D4AF37' } }), null);
  assert.strictEqual(typeof pages.validatePages({ home: { logoGlowMode: 'neon' } }), 'string');
  assert.strictEqual(typeof pages.validatePages({ home: { logoGlowMode: 'custom', logoGlowColor: '' } }), 'string');
  assert.strictEqual(
    typeof pages.validatePages({ home: { logoGlowMode: 'custom', logoGlowColor: '#fff; background:red' } }),
    'string'
  );
  assert.strictEqual(
    typeof pages.validatePages({ home: { logoGlowMode: 'auto', logoGlowColor: 'expression(alert(1))' } }),
    'string'
  );

  // Partial save persistence: saving other pages, labels, toggles, or other home fields keeps logoGlow*
  let storedCfg = pages.mergePages(
    { pages: { home: { heroStyle: 'fullbleed', ctaLabel: 'احجز' } } },
    { home: { logoGlowMode: 'custom', logoGlowColor: '#D4AF37' } }
  );
  assert.strictEqual(storedCfg.pages.home.logoGlowMode, 'custom');
  assert.strictEqual(storedCfg.pages.home.logoGlowColor, '#d4af37');

  storedCfg = pages.mergePages(storedCfg, { about: { story: 'قصتنا' } });
  assert.strictEqual(storedCfg.pages.home.logoGlowMode, 'custom', 'saving about page preserves logoGlowMode');
  assert.strictEqual(storedCfg.pages.home.logoGlowColor, '#d4af37', 'saving about page preserves logoGlowColor');

  storedCfg = pages.mergePages(storedCfg, { enabled: { work: false }, labels: { home: 'البداية' } });
  assert.strictEqual(storedCfg.pages.home.logoGlowMode, 'custom', 'toggling pages/labels preserves logoGlowMode');
  assert.strictEqual(storedCfg.pages.home.logoGlowColor, '#d4af37', 'toggling pages/labels preserves logoGlowColor');

  storedCfg = pages.mergePages(storedCfg, { home: { ctaLabel: 'تواصل معنا', logoGlowMode: undefined } });
  assert.strictEqual(storedCfg.pages.home.logoGlowMode, 'custom', 'partial home update preserves logoGlowMode');
  assert.strictEqual(storedCfg.pages.home.logoGlowColor, '#d4af37', 'partial home update preserves logoGlowColor');
  assert.strictEqual(storedCfg.pages.home.ctaLabel, 'تواصل معنا');

  // Verify tenant defaults helpers preserve logoGlowMode and logoGlowColor
  const almahrusaMod = loadTs('mkn-theme/src/lib/mken/almahrusa-content.ts');
  const almahrusaPreserved = almahrusaMod.applyAlmahrusaDefaults({
    pages: { home: { heroStyle: 'fullbleed', logoGlowMode: 'off', logoGlowColor: '#d4af37' } },
  });
  assert.strictEqual(almahrusaPreserved.pages.home.logoGlowMode, 'off');
  assert.strictEqual(almahrusaPreserved.pages.home.logoGlowColor, '#d4af37');

  // Verify PUT /api/pages round-trip persistence and partial update preservation
  let apiTenantConfig = {
    pages: { home: { heroStyle: 'fullbleed', ctaLabel: 'احجز' } },
  };
  const pagesWithMemStore = loadTs('mkn-theme/src/lib/mken/pages.ts', {
    '@/lib/mken/almahrusa-content': { applyAlmahrusaDefaults: (c) => c },
    '@/lib/mken/rewaq-content': { applyRewaqDefaults: (c) => c },
    '@/lib/mken/rewa-content': { applyRewaDefaults: (c) => c },
    '@/lib/mken/tenant-host': { isPlatformHostname: () => true },
    '@/lib/mken/settings': {
      EMAIL_TYPES: [],
      SOCIAL_PLATFORMS: [],
      buildSocialUrl: () => '',
      resolveSettings: () => ({ emails: {}, social: {}, serviceArea: { enabled: false, center: { lat: 0, lng: 0 }, city: '' } }),
    },
    '@/lib/mken/tenant': {
      ensureTenantRow: async () => ({ row: { tenant_slug: 'asl', config_data: apiTenantConfig } }),
      writeTenantConfig: async (_slug, nextCfg) => {
        apiTenantConfig = nextCfg;
        return { row: { tenant_slug: 'asl', config_data: apiTenantConfig } };
      },
    },
  });
  const apiPagesRoute = loadTs('mkn-theme/src/app/api/pages/route.ts', {
    'next/server': {
      NextResponse: {
        json: (body, init = {}) => ({ status: init.status || 200, body }),
      },
    },
    '@/lib/auth/scope': {
      resolveTenantScope: async () => ({ slug: 'asl', session: { role: 'operator' } }),
    },
    '@/lib/mken/pages': pagesWithMemStore,
  });

  const saveCustomRes = await apiPagesRoute.PUT({
    json: async () => ({ home: { heroStyle: 'fullbleed', logoGlowMode: 'custom', logoGlowColor: '#e5c158' } }),
  });
  assert.strictEqual(saveCustomRes.status, 200);
  assert.strictEqual(saveCustomRes.body.pages.home.logoGlowMode, 'custom');
  assert.strictEqual(saveCustomRes.body.pages.home.logoGlowColor, '#e5c158');

  const saveOtherRes = await apiPagesRoute.PUT({
    json: async () => ({ contact: { hoursNote: '9-5' } }),
  });
  assert.strictEqual(saveOtherRes.status, 200);
  assert.strictEqual(saveOtherRes.body.pages.home.logoGlowMode, 'custom', 'PUT /api/pages partial save preserves logoGlowMode');
  assert.strictEqual(saveOtherRes.body.pages.home.logoGlowColor, '#e5c158', 'PUT /api/pages partial save preserves logoGlowColor');

  const badGlowRes = await apiPagesRoute.PUT({
    json: async () => ({ home: { logoGlowMode: 'custom', logoGlowColor: '#fff; filter:invert(1)' } }),
  });
  assert.strictEqual(badGlowRes.status, 400, 'PUT /api/pages rejects CSS injection in logoGlowColor');
  assert.strictEqual(apiTenantConfig.pages.home.logoGlowColor, '#e5c158', 'rejected PUT does not overwrite saved color');

  console.log('✅ 4b. Logo glow normalization, strict validation, and partial-save persistence verified');

  assert.ok(reveal.REVEAL_DURATION >= 0.95 && reveal.REVEAL_DURATION <= 1.15);
  assert.deepStrictEqual([...reveal.REVEAL_EASE], [0.22, 1, 0.36, 1]);
  assert.ok(reveal.REVEAL_RISE >= 44 && reveal.REVEAL_RISE <= 56);
  assert.strictEqual(reveal.REVEAL_VIEWPORT.once, true);
  assert.strictEqual(reveal.REVEAL_VIEWPORT.amount, 'some');
  assert.ok(reveal.REVEAL_VIEWPORT.margin.includes('-12%'));
  const reduced = reveal.revealMotion({ reduced: true, inView: false });
  assert.strictEqual(reduced.animate, false);
  assert.strictEqual(reduced.opacity, 1);
  assert.strictEqual(reduced.y, 0);
  assert.strictEqual(reduced.duration, 0);
  const unknown = reveal.revealMotion({ reduced: null, inView: false });
  assert.strictEqual(unknown.animate, false, 'unknown motion preference stays visible');
  const hidden = reveal.revealMotion({ reduced: false, inView: false });
  assert.strictEqual(hidden.opacity, 0);
  assert.strictEqual(hidden.y, reveal.REVEAL_RISE);
  const shown = reveal.revealMotion({ reduced: false, inView: true, delay: 0.12 });
  assert.strictEqual(shown.opacity, 1);
  assert.strictEqual(shown.y, 0);
  assert.strictEqual(shown.duration, reveal.REVEAL_DURATION);
  assert.strictEqual(shown.delay, 0.12);
  console.log('✅ 5. Reveal timing, viewport margin, and reduced-motion immediate visibility');

  const { Reveal } = loadTs('mkn-theme/src/components/storefront/Reveal.tsx', {
    'framer-motion': {
      motion: new Proxy({}, { get: () => 'div' }),
      useReducedMotion: () => false,
      animate: () => ({ stop: () => {} }),
    },
  });
  const ssrHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Reveal, null, React.createElement('p', null, 'ظاهر'))
  );
  assert.ok(ssrHtml.includes('ظاهر'));
  assert.ok(!/opacity:\s*0/.test(ssrHtml), 'SSR reveal HTML must not hide content');
  assert.ok(!ssrHtml.includes('translateY'), 'SSR reveal HTML must not offset content');
  console.log('✅ 6. Reveal SSR markup stays visible (no stuck opacity: 0)');

  const { HeroMedia } = loadTs('mkn-theme/src/components/storefront/HeroMedia.tsx', {
    'next/image': {
      __esModule: true,
      default: function MockNextImage(props) {
        const { priority: _p, fetchPriority: _fp, fill: _f, ...rest } = props;
        return React.createElement('img', rest);
      },
    },
    'lucide-react': {
      ImageOff: () => React.createElement('span', { 'data-icon': 'image-off' }),
    },
  });
  const cardHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, { heroImage: '/almahrusa/hero.web.jpg', alt: 'card' })
  );
  assert.ok(cardHtml.includes('h-64'), 'default hero media stays the card');
  assert.ok(cardHtml.includes('rounded-2xl'));
  const backdropHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'fullbleed',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'backdrop',
    })
  );
  assert.ok(backdropHtml.includes('absolute inset-0 w-full h-full object-cover'), 'fullbleed media fills the hero');
  assert.ok(!backdropHtml.includes('h-64'));
  assert.ok(!backdropHtml.includes('rounded-2xl'));
  console.log('✅ 7. HeroMedia backdrop fills the frame; the card layout is unchanged');

  const frame = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
  assert.ok(frame.includes('overflow-x-clip'), 'frame uses overflow-x-clip so sticky can stick');
  assert.ok(!frame.includes('overflow-x-hidden'), 'frame must not use overflow-x-hidden');
  assert.ok(frame.includes('storefrontHeaderClass'));
  assert.ok(frame.includes('headerOverlayActive'));
  assert.ok(frame.includes('MotionConfig'));
  assert.ok(frame.includes('reducedMotion="user"') || frame.includes("reducedMotion={'user'}") || frame.includes('reducedMotion="user"'));
  assert.ok(frame.includes('data-header-overlay'));
  assert.ok(frame.includes('--storefront-chrome-h'));
  assert.ok(frame.includes('surface={headerOverlay ? "overlay" : "transparent"}'));
  assert.ok(frame.includes('glowMode={pages.home.logoGlowMode}'));
  assert.ok(frame.includes('glowColor={pages.home.logoGlowColor}'));
  assert.ok(frame.includes('variant={headerOverlay ? "overlay" : "compact"}'));
  assert.ok(frame.includes('variant={headerOverlay ? "overlay" : "default"}'));
  assert.ok(frame.includes('desktopNavBookClass(headerOverlay)'));
  assert.ok(frame.includes('visitorLogoutClass(headerOverlay)'));

  const css = read('mkn-theme/src/app/globals.css');
  assert.ok(css.includes('overflow-x: clip'));
  assert.ok(!css.includes('overflow-x: hidden'));
  assert.ok(css.includes('100svh'));
  assert.ok(css.includes('100dvh'));
  assert.ok(css.includes('safe-area-inset-bottom'));
  assert.ok(css.includes('.storefront-hero-fullbleed'));
  assert.ok(css.includes('html:not(.js) .storefront-reveal'));
  assert.ok(css.includes('html [data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"] .brand-cutout'));
  assert.ok(css.includes('[data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"][data-brand-logo-tone="dual"] .brand-cutout'));
  assert.ok(css.includes('[data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"][data-brand-logo-tone="mid"] .brand-cutout'));
  assert.ok(css.includes('[data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"][data-brand-logo-tone="dark"] .brand-cutout'));
  assert.ok(css.includes('[data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"][data-brand-logo-tone="light"] .brand-cutout'));
  assert.ok(css.includes('html [data-brand-logo-surface="overlay"][data-brand-logo-glow="custom"] .brand-cutout'));
  assert.ok(!css.includes('[data-brand-logo-glow="off"] .brand-cutout'), 'off mode must not add any overlay filter rule');
  const overlayLogoCssSection = css.slice(
    css.indexOf('html [data-brand-logo-surface="overlay"][data-brand-logo-glow="auto"] .brand-cutout'),
    css.indexOf('/* Accessibility Focus Visible */')
  );
  assert.ok(overlayLogoCssSection.includes('drop-shadow('), 'overlay logo contours use silhouette drop-shadow');
  assert.ok(
    !/(invert|brightness|contrast|hue-rotate|saturate|grayscale)\s*\(/.test(overlayLogoCssSection),
    'overlay logo CSS must not recolor or distort the logo'
  );
  assert.ok(
    !overlayLogoCssSection.includes('rgb(255 255 255 / 0.96)') &&
      !overlayLogoCssSection.includes('rgb(255 255 255 / 0.82)') &&
      !overlayLogoCssSection.includes('7px rgb(255 255 255'),
    'automatic overlay CSS must not apply a heavy blooming white halo'
  );
  const midToneCss = overlayLogoCssSection.slice(
    overlayLogoCssSection.indexOf('[data-brand-logo-tone="mid"]'),
    overlayLogoCssSection.indexOf('[data-brand-logo-tone="dark"]')
  );
  assert.ok(
    !midToneCss.includes('255 255 255'),
    'gold/mid-tone logos must not receive any white halo in automatic mode'
  );
  assert.ok(
    overlayLogoCssSection.includes('var(--brand-logo-glow-rgb)'),
    'custom glow mode uses validated RGB custom property in drop-shadow'
  );
  assert.ok(css.includes('[data-header-overlay="true"] :focus-visible'));

  // 8b. Overlay ColorSchemeToggle, BrandCutout, logo tone analysis, and scrolled state switching
  const loadToggle = (scheme) =>
    loadTs('mkn-theme/src/components/ColorSchemeToggle.tsx', {
      '@/context/ColorSchemeContext': {
        useColorScheme: () => ({ scheme, darkEnabled: true, toggleScheme: () => {} }),
      },
      '@/context/LanguageContext': {
        useLanguage: () => ({ t: (k) => k }),
      },
      'lucide-react': {
        Sun: (props) => React.createElement('svg', { 'data-icon': 'sun', ...props }),
        Moon: (props) => React.createElement('svg', { 'data-icon': 'moon', ...props }),
      },
    }).ColorSchemeToggle;

  const LightToggle = loadToggle('light');
  const DarkToggle = loadToggle('dark');

  const overlayLightToggle = ReactDOMServer.renderToStaticMarkup(
    React.createElement(LightToggle, { variant: 'overlay' })
  );
  assert.ok(overlayLightToggle.includes('bg-slate-950/55'), 'overlay toggle uses dark frosted pill');
  assert.ok(overlayLightToggle.includes('border-white/30'));
  assert.ok(overlayLightToggle.includes('w-10 h-10'), 'overlay toggle keeps 40x40 tap target');
  assert.ok(overlayLightToggle.includes('data-icon="moon"'));
  assert.ok(overlayLightToggle.includes('text-white'), 'overlay light-mode moon icon must be white');
  assert.ok(!overlayLightToggle.includes('text-slate-800'), 'overlay moon icon must not be dark slate');
  assert.ok(!overlayLightToggle.includes('dark:bg-emerald-500/10'), 'overlay toggle must not collide with dark default classes');

  const overlayDarkToggle = ReactDOMServer.renderToStaticMarkup(
    React.createElement(DarkToggle, { variant: 'overlay' })
  );
  assert.ok(overlayDarkToggle.includes('bg-slate-950/55'));
  assert.ok(overlayDarkToggle.includes('data-icon="sun"'));
  assert.ok(overlayDarkToggle.includes('text-amber-300'), 'overlay dark-mode sun icon uses bright amber');
  assert.ok(!overlayDarkToggle.includes('dark:bg-emerald-500/10'));

  const defaultLightToggle = ReactDOMServer.renderToStaticMarkup(React.createElement(LightToggle));
  assert.ok(defaultLightToggle.includes('bg-white') && defaultLightToggle.includes('text-slate-800'), 'solid header toggle stays unchanged');
  assert.ok(!defaultLightToggle.includes('bg-slate-950/55'));

  const { classifyLogoTone } = loadTs('mkn-theme/src/lib/mken/logo-crop.ts');
  const makePixelBuffer = (pixels) => {
    const data = new Uint8ClampedArray(pixels.length * 4);
    pixels.forEach(([r, g, b, a], idx) => {
      data[idx * 4] = r;
      data[idx * 4 + 1] = g;
      data[idx * 4 + 2] = b;
      data[idx * 4 + 3] = a;
    });
    return { data, width: pixels.length, height: 1 };
  };
  const transparentPad = Array.from({ length: 18 }, () => [0, 0, 0, 0]);
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [17, 24, 39, 255], [17, 24, 39, 255]])),
    'dark',
    'truly dark transparent logo classifies as dark even with mostly transparent canvas'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [184, 134, 11, 255], [212, 175, 55, 255]])),
    'mid',
    'gold transparent logo (Asl) classifies as mid so it gets no white halo'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [74, 37, 89, 255], [224, 154, 52, 255]])),
    'mid',
    'purple+gold logo classifies as mid'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [255, 255, 255, 255], [248, 250, 252, 255]])),
    'light',
    'white/near-white transparent logo classifies as light so it gets a crisp dark contour'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [226, 232, 240, 255], [241, 245, 249, 255]])),
    'light',
    'light silver transparent logo classifies as light'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer([...transparentPad, [17, 24, 39, 255], [255, 255, 255, 255]])),
    'dual',
    'mixed light+dark logo classifies as dual'
  );
  assert.strictEqual(
    classifyLogoTone(makePixelBuffer(transparentPad)),
    'dual',
    'fully transparent buffer defaults to dual contour'
  );

  const { BrandCutout, sampleLogoToneFromImage } = loadTs('mkn-theme/src/components/PlatformMark.tsx', {
    'next/image': {
      __esModule: true,
      default: function MockNextImage(props) {
        const { priority: _p, fetchPriority: _fp, fill: _f, ...rest } = props;
        return React.createElement('img', rest);
      },
    },
    '@/context/AdminContext': { useAdmin: () => ({ platformLogo: '' }) },
    '@/context/LanguageContext': { useLanguage: () => ({ t: (k) => k }) },
  });

  // Verify sampleLogoToneFromImage handles cross-origin canvas SecurityError and readable pixels
  const prevDoc = global.document;
  try {
    global.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => {
            throw new Error('SecurityError: tainted canvas');
          },
        }),
      }),
    };
    assert.strictEqual(
      sampleLogoToneFromImage({ naturalWidth: 64, naturalHeight: 64 }),
      'dual',
      'cross-origin unreadable logo falls back to dual light-and-dark contour'
    );

    global.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => makePixelBuffer([[255, 255, 255, 255], [0, 0, 0, 0]]),
        }),
      }),
    };
    assert.strictEqual(
      sampleLogoToneFromImage({ naturalWidth: 64, naturalHeight: 64 }),
      'light',
      'readable white logo resolves to light tone'
    );
  } finally {
    if (prevDoc === undefined) delete global.document;
    else global.document = prevDoc;
  }

  const overlayLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      surface: 'overlay',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(overlayLogoHtml.includes('data-brand-logo-surface="overlay"'), 'overlay logo marks overlay surface');
  assert.ok(overlayLogoHtml.includes('data-brand-logo-glow="auto"'), 'overlay logo defaults to auto glow');
  assert.ok(overlayLogoHtml.includes('data-brand-logo-tone="dual"'), 'overlay logo defaults to restrained dual fallback before client pixel analysis');
  assert.ok(!overlayLogoHtml.includes('bg-slate-50'), 'overlay logo must not use almost-white solid backing that hides white logos');
  assert.ok(!overlayLogoHtml.includes('px-1.5') && !overlayLogoHtml.includes('px-2'), 'overlay logo adds no extra horizontal width on mobile');
  assert.ok(!overlayLogoHtml.includes('crossOrigin') && !overlayLogoHtml.includes('crossorigin'), 'overlay logo must not break cross-origin loading with forced CORS mode');
  assert.ok(overlayLogoHtml.includes('h-10 sm:h-11'), 'overlay logo keeps 40/44px sizing');
  assert.ok(overlayLogoHtml.includes('object-contain') && overlayLogoHtml.includes('h-full w-auto'));
  assert.ok(!/(invert|brightness-|contrast-|hue-rotate|saturate-|grayscale)/.test(overlayLogoHtml), 'overlay logo must not apply color filters');

  const overlayOffLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      surface: 'overlay',
      glowMode: 'off',
      glowColor: '#d4af37',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(overlayOffLogoHtml.includes('data-brand-logo-surface="overlay"'));
  assert.ok(overlayOffLogoHtml.includes('data-brand-logo-glow="off"'), 'off mode sets data-brand-logo-glow="off"');
  assert.ok(!overlayOffLogoHtml.includes('data-brand-logo-tone'), 'off mode omits auto tone attribute');
  assert.ok(!overlayOffLogoHtml.includes('--brand-logo-glow-'), 'off mode emits no custom glow CSS variables');

  const overlayCustomLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      surface: 'overlay',
      glowMode: 'custom',
      glowColor: '#d4af37',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(overlayCustomLogoHtml.includes('data-brand-logo-surface="overlay"'));
  assert.ok(overlayCustomLogoHtml.includes('data-brand-logo-glow="custom"'), 'custom mode sets data-brand-logo-glow="custom"');
  assert.ok(!overlayCustomLogoHtml.includes('data-brand-logo-tone'), 'custom mode omits auto tone attribute');
  assert.ok(overlayCustomLogoHtml.includes('--brand-logo-glow-color:#d4af37'), 'custom mode sets validated hex custom property');
  assert.ok(overlayCustomLogoHtml.includes('--brand-logo-glow-rgb:212 175 55'), 'custom mode sets validated RGB channels');

  const overlayInjectedLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      surface: 'overlay',
      glowMode: 'custom',
      glowColor: '#fff; filter: invert(1)',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(overlayInjectedLogoHtml.includes('data-brand-logo-glow="auto"'), 'invalid custom color falls back to auto mode at render');
  assert.ok(!overlayInjectedLogoHtml.includes('--brand-logo-glow-'), 'invalid custom color never emits inline style');
  assert.ok(!overlayInjectedLogoHtml.includes('invert('), 'invalid custom color never injects CSS');

  const solidLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      surface: 'transparent',
      glowMode: 'custom',
      glowColor: '#d4af37',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(!solidLogoHtml.includes('data-brand-logo-surface'), 'solid/scrolled/card header logo has no overlay surface');
  assert.ok(!solidLogoHtml.includes('data-brand-logo-glow'), 'solid/scrolled/card header logo ignores overlay glow setting');
  assert.ok(!solidLogoHtml.includes('data-brand-logo-tone'), 'solid/scrolled/card header logo has no overlay tone');
  assert.ok(!solidLogoHtml.includes('--brand-logo-glow-'), 'solid/scrolled/card header logo emits no custom glow CSS vars');
  assert.ok(!solidLogoHtml.includes('bg-slate-50'));

  // Verify header state switches headerOverlay to false for scrolled solid state
  assert.strictEqual(
    hero.headerOverlayActive(true, hero.HEADER_SOLID_AFTER_PX + 1),
    false,
    'headerOverlay must be false in the scrolled solid state'
  );
  assert.ok(
    frame.includes('const headerOverlay = headerOverlayActive(\n    fullBleedHome,\n    pastHeaderThreshold ? HEADER_SOLID_AFTER_PX + 1 : 0\n  );') ||
      frame.includes('const headerOverlay = headerOverlayActive(\r\n    fullBleedHome,\r\n    pastHeaderThreshold ? HEADER_SOLID_AFTER_PX + 1 : 0\r\n  );'),
    'StorefrontFrame must compute headerOverlay via headerOverlayActive so scrolled state sets headerOverlay=false'
  );

  const home = read('mkn-theme/src/app/subscriber/[slug]/page.tsx');
  assert.ok(home.includes('pages.home.heroStyle === "fullbleed"'));
  assert.ok(home.includes('variant="fullbleed"'));
  assert.ok(home.includes('min-h-[70vh]'));
  assert.ok(home.includes('md:min-h-[82vh]'));
  assert.ok(home.includes('bg-gradient-to-t from-black/75 via-black/45 to-black/30'));
  assert.ok(home.includes('lg:grid-cols-12'));
  assert.ok(home.includes('lg:col-span-5'));
  assert.ok(home.includes('data-promo={glass ? "glass" : "solid"}') || home.includes('data-promo='));
  assert.ok(home.includes('<FullBleedHero'));
  assert.ok(home.includes('pt-12 pb-20'), 'classic hero spacing remains');
  assert.ok(home.includes('<Reveal'));

  const bleed = read('mkn-theme/src/components/storefront/FullBleedHero.tsx');
  assert.ok(bleed.includes('data-hero-style="fullbleed"'));
  assert.ok(bleed.includes('storefront-hero-fullbleed__content'));
  assert.ok(!bleed.includes('Reveal'), 'hero copy is not scroll-revealed');
  assert.ok(!bleed.includes('opacity: 0'));

  const revealSrc = read('mkn-theme/src/components/storefront/Reveal.tsx');
  assert.ok(revealSrc.includes('useReducedMotion'));
  assert.ok(revealSrc.includes('REVEAL_VIEWPORT'));
  assert.ok(revealSrc.includes('IntersectionObserver'));
  assert.ok(revealSrc.includes('animate('));

  const stats = read('mkn-theme/src/components/storefront/AnimatedStatValue.tsx');
  assert.ok(stats.includes('<Reveal'));
  assert.ok(stats.includes('useReducedMotion'));
  assert.ok(!stats.includes('initial="visible"'));
  assert.ok(!stats.includes('whileInView="visible"'));

  const location = read('mkn-theme/src/components/storefront/TenantLocationSection.tsx');
  assert.ok(location.includes('<Reveal'));
  assert.ok(location.includes('REVEAL_STAGGER'));
  assert.ok(!location.includes('duration: 0.6'));
  assert.ok(!location.includes('y: 20'));
  assert.ok(!location.includes('y: 25'));

  const almahrusa = read('mkn-theme/src/lib/mken/almahrusa-content.ts');
  assert.ok(almahrusa.includes('heroStyle: "fullbleed"'));
  assert.ok(almahrusa.includes('storedHeroStyle === "card"'));
  assert.ok(almahrusa.includes('storedHeroStyle === "fullbleed"'));

  const { resolveUiSource } = require('./_i18n-source.cjs');
  const admin = resolveUiSource(read('mkn-theme/src/app/admin/interface/pages/page.tsx'));
  assert.ok(admin.includes('heroStyle'));
  assert.ok(admin.includes('بطاقة جانبية (الافتراضي)'));
  assert.ok(admin.includes('خلفية كاملة بفيديو/صورة'));
  assert.ok(admin.includes('logoGlowMode'), 'admin pages editor must bind logoGlowMode');
  assert.ok(admin.includes('logoGlowColor'), 'admin pages editor must bind logoGlowColor');
  assert.ok(admin.includes('توهج الشعار في الواجهة العريضة'));
  assert.ok(admin.includes('تلقائي') && admin.includes('بدون توهج') && admin.includes('لون مخصص'));
  assert.ok(admin.includes('logoGlowMode === "custom"') && admin.includes('type="color"'));
  const adminEnDict = read('mkn-theme/src/lib/i18n/dictionaries/en/admin.ts');
  assert.ok(adminEnDict.includes('Logo glow on full-width hero'));
  assert.ok(adminEnDict.includes('Automatic') && adminEnDict.includes('No glow') && adminEnDict.includes('Custom color'));

  console.log('✅ 8. Frame, CSS, home page, stats, locations, dashboard controls, and almahrusa wiring');
  console.log('\n🎉 Full-bleed hero and reveal tests passed');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
