'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, 'mkn-theme', 'node_modules', pkg),
    path.join(ROOT, '..', '..', 'mkn-theme', 'node_modules', pkg),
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
  const fullPath = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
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
    if (id.startsWith('@/') || id.startsWith('./') || id.startsWith('../')) {
      const base = id.startsWith('@/')
        ? path.join('mkn-theme', 'src', id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.json`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`missing module ${id} (from ${rel})`);
      if (found.endsWith('.json')) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), 'utf8'));
      }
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

const iconProxy = new Proxy(
  {},
  {
    get: (_, name) => (props) =>
      React.createElement('svg', { 'data-icon': String(name), ...props }),
  }
);

const nextLinkStub = {
  __esModule: true,
  default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
};

const themeMod = loadTs('mkn-theme/src/lib/mken/theme.ts');
const heroPresentation = loadTs('mkn-theme/src/lib/mken/hero-presentation.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
const tenantMod = loadTs('mkn-theme/src/lib/mken/tenant.ts', {
  '@supabase/supabase-js': { createClient: () => null },
});

function renderHeroAfterMount(props) {
  const states = [];
  const snapshots = [];
  const refs = [];
  const effects = [];
  const subscriptions = [];
  let stateIdx = 0;
  let snapIdx = 0;
  let refIdx = 0;
  let changed = false;

  const reactShim = {
    ...React,
    useState(initial) {
      const idx = stateIdx++;
      if (idx >= states.length) {
        states.push(typeof initial === 'function' ? initial() : initial);
      }
      const setState = (next) => {
        const val = typeof next === 'function' ? next(states[idx]) : next;
        if (!Object.is(val, states[idx])) {
          states[idx] = val;
          changed = true;
        }
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (idx >= refs.length) refs.push({ current: initial });
      return refs[idx];
    },
    useEffect(cb) {
      effects.push(cb);
    },
    useSyncExternalStore(_subscribe, getSnapshot, getServerSnapshot) {
      const idx = snapIdx++;
      if (idx >= snapshots.length) {
        snapshots.push(typeof getServerSnapshot === 'function' ? getServerSnapshot() : getSnapshot());
      }
      subscriptions.push({ getSnapshot, idx });
      return snapshots[idx];
    },
  };

  const { HeroMedia: MountedHeroMedia } = loadTs(
    'mkn-theme/src/components/storefront/HeroMedia.tsx',
    {
      react: reactShim,
      'next/image': {
        __esModule: true,
        default: function MockNextImage(p) {
          const { priority: _p, fetchPriority: _fp, ...rest } = p;
          return React.createElement('img', rest);
        },
      },
      'lucide-react': iconProxy,
    },
    new Map()
  );

  stateIdx = 0;
  snapIdx = 0;
  refIdx = 0;
  effects.length = 0;
  subscriptions.length = 0;
  let tree = MountedHeroMedia(props);
  const initialHtml = tree ? ReactDOMServer.renderToStaticMarkup(tree) : '';

  for (const effect of effects.splice(0)) effect();
  for (const sub of subscriptions.splice(0)) {
    const next = sub.getSnapshot();
    if (!Object.is(next, snapshots[sub.idx])) {
      snapshots[sub.idx] = next;
      changed = true;
    }
  }

  if (changed) {
    stateIdx = 0;
    snapIdx = 0;
    refIdx = 0;
    changed = false;
    tree = MountedHeroMedia(props);
  }
  const mountedHtml = tree ? ReactDOMServer.renderToStaticMarkup(tree) : '';
  return { initialHtml, mountedHtml };
}

function withMockBrowserEnv({ matchMedia, connection }, fn) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'window', {
      value: { matchMedia },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { connection },
      configurable: true,
      writable: true,
    });
    return fn();
  } finally {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete globalThis.window;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
}

describe('1. Brand color normalization, WCAG contrast, precedence & CSS vars', () => {
  it('sanitizes #RGB and #RRGGBB hex colors and ignores invalid or legacy values', () => {
    assert.equal(themeMod.sanitizeHexColor('#8ed12f'), '#8ed12f');
    assert.equal(themeMod.sanitizeHexColor('  #6B2D91  '), '#6b2d91');
    assert.equal(themeMod.sanitizeHexColor('#f0a'), '#ff00aa');
    assert.equal(themeMod.sanitizeHexColor('#FFF'), '#ffffff');

    for (const bad of ['', '   ', 'red', '8ed12f', '#12', '#1234', '#12345', '#1234567', '#gggggg', 'javascript:alert(1)', null, undefined, 123, {}]) {
      assert.equal(themeMod.sanitizeHexColor(bad), undefined, `must ignore invalid hex ${JSON.stringify(bad)}`);
    }

    // Legacy string theme values (e.g. "ocean") normalize safely to default light mode
    assert.deepEqual(themeMod.normalizeTenantTheme('ocean'), { mode: 'light' });
    assert.deepEqual(themeMod.normalizeTenantTheme(null), { mode: 'light' });
    assert.deepEqual(
      themeMod.normalizeTenantTheme({
        mode: 'dark',
        primaryColor: '#8ed12f',
        secondaryColor: 'not-a-hex',
        accentColor: '#fc0',
        backgroundColor: '#101114',
        surfaceColor: '#181a1f',
      }),
      {
        mode: 'dark',
        primaryColor: '#8ed12f',
        accentColor: '#ffcc00',
        backgroundColor: '#101114',
        surfaceColor: '#181a1f',
      }
    );
  });

  it('computes WCAG-accessible contrast foreground text color for bright and dark brand colors', () => {
    // Bright brand colors must get dark #0f172a foreground
    assert.equal(themeMod.getContrastTextColor('#8ed12f'), '#0f172a');
    assert.equal(themeMod.getContrastTextColor('#ffc928'), '#0f172a');

    // Darker brand colors must get white #ffffff foreground
    assert.equal(themeMod.getContrastTextColor('#e03575'), '#ffffff');
    assert.equal(themeMod.getContrastTextColor('#6B2D91'), '#ffffff');
    assert.equal(themeMod.getContrastTextColor('#101114'), '#ffffff');

    // Verify computed contrast ratio is always higher than the alternative
    for (const hex of ['#8ed12f', '#e03575', '#ffc928', '#6B2D91', '#101114']) {
      const chosen = themeMod.getContrastTextColor(hex);
      const other = chosen === '#ffffff' ? '#0f172a' : '#ffffff';
      assert.ok(
        themeMod.contrastRatio(hex, chosen) >= themeMod.contrastRatio(hex, other),
        `${hex}: chosen ${chosen} must have >= contrast than ${other}`
      );
    }
  });

  it('enforces precedence: config_data.theme > active customThemes matching forceId > fallback default', () => {
    const customThemes = [
      { id: 'custom-almasabi', name: 'Almasabi', accentColor: '#f37f0d', badgeBg: '#5a2b7f', bgGradient: '#f6f1fb' },
      { id: 'custom-almahrusa', name: 'Almahrusa', accentColor: '#6B2D91', badgeBg: '#c4a35a', bgGradient: '#1a0b2e' },
    ];

    // (a) Explicit config_data.theme wins over active customTheme
    const explicitWins = themeMod.resolveTenantThemeFromConfig({
      theme: {
        mode: 'dark',
        primaryColor: '#8ed12f',
        secondaryColor: '#e03575',
        accentColor: '#ffc928',
      },
      customThemes,
      occasionPack: { forceId: 'custom-almahrusa' },
    });
    assert.equal(explicitWins.hasBrandColors, true);
    assert.equal(explicitWins.primaryColor, '#8ed12f');
    assert.equal(explicitWins.primaryFg, '#0f172a');
    assert.equal(explicitWins.secondaryColor, '#e03575');
    assert.equal(explicitWins.secondaryFg, '#ffffff');
    assert.equal(explicitWins.accentColor, '#ffc928');
    assert.equal(explicitWins.accentFg, '#0f172a');

    // (a+b) Partial explicit theme falls back per slot to active customTheme
    const partialOverride = themeMod.resolveTenantThemeFromConfig({
      theme: { primaryColor: '#8ed12f' },
      customThemes,
      occasionPack: { forceId: 'custom-almasabi' },
    });
    assert.equal(partialOverride.primaryColor, '#8ed12f');
    assert.equal(partialOverride.secondaryColor, '#5a2b7f');

    // (b) Active customTheme applies when config_data.theme has no colors
    const customOnly = themeMod.resolveTenantThemeFromConfig({
      customThemes,
      occasionPack: { forceId: 'custom-almahrusa' },
    });
    assert.equal(customOnly.hasBrandColors, true);
    assert.equal(customOnly.primaryColor, '#6b2d91');
    assert.equal(customOnly.primaryFg, '#ffffff');
    assert.equal(customOnly.secondaryColor, '#c4a35a');
    assert.equal(customOnly.secondaryFg, '#0f172a');

    // (c) No explicit theme & no matching customTheme falls back to default/occasion colors cleanly
    const fallback = themeMod.resolveTenantThemeFromConfig(
      { customThemes, occasionPack: { forceId: 'none' } },
      { fallbackPrimary: '#c2410c' }
    );
    assert.equal(fallback.hasBrandColors, false);
    assert.equal(fallback.isDark, false);
    assert.equal(fallback.mode, 'light');
    assert.equal(fallback.primaryColor, '#c2410c');
  });

  it('produces all 11 CSS custom properties and applies dark/light surface defaults cleanly', () => {
    const darkResolved = themeMod.resolveTenantTheme({
      theme: {
        mode: 'dark',
        primaryColor: '#8ed12f',
        secondaryColor: '#e03575',
        accentColor: '#ffc928',
      },
    });
    assert.equal(darkResolved.mode, 'dark');
    assert.equal(darkResolved.isDark, true);
    assert.equal(darkResolved.backgroundColor, '#101114');
    assert.equal(darkResolved.surfaceColor, '#181a1f');
    assert.equal(darkResolved.textColor, '#f8fafc');
    assert.equal(darkResolved.mutedColor, '#94a3b8');
    assert.equal(darkResolved.borderColor, 'rgba(255,255,255,0.1)');

    const cssVars = themeMod.tenantThemeCssVars(darkResolved);
    assert.deepEqual(cssVars, {
      '--tenant-primary': '#8ed12f',
      '--tenant-primary-fg': '#0f172a',
      '--tenant-secondary': '#e03575',
      '--tenant-secondary-fg': '#ffffff',
      '--tenant-accent': '#ffc928',
      '--tenant-accent-fg': '#0f172a',
      '--tenant-bg': '#101114',
      '--tenant-surface': '#181a1f',
      '--tenant-text': '#f8fafc',
      '--tenant-muted': '#94a3b8',
      '--tenant-border': 'rgba(255,255,255,0.1)',
    });

    // Custom dark bg & surface overrides
    const customDark = themeMod.resolveTenantTheme({
      theme: { mode: 'dark', backgroundColor: '#0a0b0e', surfaceColor: '#151821' },
    });
    assert.equal(customDark.hasCustomBackground, true);
    assert.equal(customDark.hasCustomSurface, true);
    assert.equal(customDark.backgroundColor, '#0a0b0e');
    assert.equal(customDark.surfaceColor, '#151821');

    // Light mode defaults preserved
    const lightDefault = themeMod.resolveTenantTheme({});
    assert.equal(lightDefault.mode, 'light');
    assert.equal(lightDefault.isDark, false);
    assert.equal(lightDefault.hasBrandColors, false);
    assert.equal(lightDefault.backgroundColor, '#f8fafc');
    assert.equal(lightDefault.surfaceColor, '#ffffff');
    assert.equal(lightDefault.textColor, '#09090b');
    assert.equal(lightDefault.mutedColor, '#475569');
    assert.equal(lightDefault.borderColor, 'rgba(0,0,0,0.12)');
  });
});

describe('2. Settings, appearance, SSR, and admin editor persistence for config_data.theme', () => {
  it('validates, merges, persists, and resets config_data.theme via settings helpers without dropping sibling keys', async () => {
    const dbStore = {
      doom: {
        tenant_slug: 'doom',
        type: 'other',
        config_data: {
          brand: { name: 'DOOM Studio', tagline: 'Dark studio', logo: '/doom/logo.png' },
          phone: '0551234567',
          customKeepKey: 'keep-me',
        },
      },
    };

    const settingsMod = loadTs(
      'mkn-theme/src/lib/mken/settings.ts',
      {
        '@/lib/mken/tenant': {
          ensureTenantRow: async (slug) => ({ row: dbStore[slug] }),
          writeTenantConfig: async (slug, cfg) => {
            dbStore[slug] = { ...dbStore[slug], config_data: cfg };
            return { row: dbStore[slug] };
          },
          mergeIntoConfig: tenantMod.mergeIntoConfig,
        },
      },
      new Map()
    );

    // Validation catches invalid hex & invalid mode
    assert.equal(typeof settingsMod.validateSettings({ theme: { mode: 'neon' } }), 'string');
    assert.equal(typeof settingsMod.validateSettings({ theme: { primaryColor: 'lime' } }), 'string');
    assert.equal(settingsMod.validateSettings({ theme: { mode: 'dark', primaryColor: '#8ed12f' } }), null);
    assert.equal(settingsMod.validateSettings({ theme: { primaryColor: '' } }), null);
    assert.equal(settingsMod.validateSettings({ theme: null }), null);

    // Initial default is light mode
    const init = await settingsMod.fetchTenantSettings('doom');
    assert.deepEqual(init.settings.theme, { mode: 'light' });

    // Save dark mode + full palette
    const saved = await settingsMod.updateTenantSettings('doom', {
      theme: {
        mode: 'dark',
        primaryColor: '#8ED12F',
        secondaryColor: '#e03575',
        accentColor: '#ffc928',
        backgroundColor: '#101114',
        surfaceColor: '#181a1f',
      },
    });
    assert.deepEqual(saved.settings.theme, {
      mode: 'dark',
      primaryColor: '#8ed12f',
      secondaryColor: '#e03575',
      accentColor: '#ffc928',
      backgroundColor: '#101114',
      surfaceColor: '#181a1f',
    });
    assert.equal(dbStore.doom.config_data.customKeepKey, 'keep-me');

    // Partial update (as from /admin/interface LivePreviewEditor) preserves mode, accent, bg, surface
    const partial = await settingsMod.updateTenantSettings('doom', {
      theme: { primaryColor: '#6B2D91', secondaryColor: '#f59e0b' },
    });
    assert.equal(partial.settings.theme.mode, 'dark');
    assert.equal(partial.settings.theme.primaryColor, '#6b2d91');
    assert.equal(partial.settings.theme.secondaryColor, '#f59e0b');
    assert.equal(partial.settings.theme.accentColor, '#ffc928');
    assert.equal(partial.settings.theme.backgroundColor, '#101114');
    assert.equal(partial.settings.theme.surfaceColor, '#181a1f');

    // Clearing a single color with "" removes only that key
    const clearedOne = await settingsMod.updateTenantSettings('doom', {
      theme: { accentColor: '' },
    });
    assert.equal(clearedOne.settings.theme.accentColor, undefined);
    assert.equal(clearedOne.settings.theme.primaryColor, '#6b2d91');

    // Resetting theme with null restores defaults cleanly
    const reset = await settingsMod.updateTenantSettings('doom', { theme: null });
    assert.deepEqual(reset.settings.theme, { mode: 'light' });
    assert.equal(dbStore.doom.config_data.theme, undefined);
  });

  it('exposes theme in appearanceFromConfig, storefront-ssr, /api/settings PATCH, /api/clients/[slug], and /admin/interface', () => {
    const appearanceMod = loadTs(
      'mkn-theme/src/lib/mken/appearance.ts',
      {
        '@/lib/mken/tenant': {
          ensureTenantRow: async () => ({ row: null }),
          isOccasionTheme: () => false,
          writeTenantConfig: async () => ({ row: null }),
        },
        '@/lib/mken/tenant-host': { isolateTenantHref: (h) => h },
        '@/lib/mken/almahrusa-content': { applyAlmahrusaDefaults: (c) => c },
        '@/lib/mken/rewaq-content': { applyRewaqDefaults: (c) => c },
        '@/lib/mken/rewa-content': { applyRewaDefaults: (c) => c },
      },
      new Map()
    );
    const app = appearanceMod.appearanceFromConfig({
      theme: { mode: 'dark', primaryColor: '#8ed12f' },
    });
    assert.deepEqual(app.theme, { mode: 'dark', primaryColor: '#8ed12f' });

    const ssrMod = loadTs('mkn-theme/src/lib/mken/storefront-ssr.ts');
    const resolvedTheme = themeMod.resolveTenantTheme({ theme: { mode: 'dark', primaryColor: '#8ed12f' } });
    const summary = ssrMod.buildStorefrontSsrSummary({
      client: { slug: 'doom', name: 'DOOM', tagline: 'Dark', subtitle: '', location: '', phone: '' },
      catalog: { services: [] },
      pages: { about: { story: '' }, contact: { hoursNote: '' } },
      contactExtras: { showLocation: false },
      theme: { mode: 'dark', primaryColor: '#8ed12f' },
      resolvedTheme,
    });
    assert.equal(summary.theme.mode, 'dark');
    assert.equal(summary.resolvedTheme.backgroundColor, '#101114');

    const settingsRouteSrc = read('mkn-theme/src/app/api/settings/route.ts');
    assert.ok(settingsRouteSrc.includes('export async function PATCH'));
    assert.ok(settingsRouteSrc.includes('body.theme'));

    const clientsRouteSrc = read('mkn-theme/src/app/api/clients/[slug]/route.ts');
    assert.ok(clientsRouteSrc.includes('theme: payload.theme'));
    assert.ok(clientsRouteSrc.includes('resolvedTheme: payload.resolvedTheme'));

    const interfacePageSrc = read('mkn-theme/src/app/admin/interface/page.tsx');
    assert.ok(interfacePageSrc.includes('/api/settings'));
    assert.ok(interfacePageSrc.includes('primaryColor: data.accentColor'));
    assert.ok(interfacePageSrc.includes('secondaryColor: data.secondaryColor'));
    assert.ok(interfacePageSrc.includes('initialAccentColor'));
    assert.ok(interfacePageSrc.includes('initialSecondaryColor'));

    const identityPageSrc = read('mkn-theme/src/app/admin/interface/identity/page.tsx');
    assert.ok(identityPageSrc.includes('StorefrontThemeSettingsCard'));
  });

  it('renders StorefrontThemeSettingsCard with mode selector, all 5 color fields, and reset button in AR & EN', () => {
    for (const locale of ['ar', 'en']) {
      const translator = i18n.createTranslator(locale);
      const { StorefrontThemeSettingsCard } = loadTs(
        'mkn-theme/src/components/admin/StorefrontThemeSettingsCard.tsx',
        {
          'lucide-react': iconProxy,
          '@/context/LanguageContext': {
            useLanguage: () => ({ locale, t: translator }),
          },
        },
        new Map()
      );
      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(StorefrontThemeSettingsCard, {
          value: { mode: 'dark', primaryColor: '#8ed12f', secondaryColor: '#e03575' },
          onChange: () => {},
          onReset: () => {},
        })
      );
      const decodedHtml = html.replace(/&amp;/g, '&');
      assert.ok(decodedHtml.includes(translator('admin.settings.themeSection')));
      assert.ok(decodedHtml.includes(translator('admin.settings.themeModeLight')));
      assert.ok(decodedHtml.includes(translator('admin.settings.themeModeDark')));
      assert.ok(decodedHtml.includes(translator('admin.settings.themeResetDefaults')));
      assert.ok(decodedHtml.includes('settings-theme-primaryColor'));
      assert.ok(decodedHtml.includes('settings-theme-secondaryColor'));
      assert.ok(decodedHtml.includes('settings-theme-accentColor'));
      assert.ok(decodedHtml.includes('settings-theme-backgroundColor'));
      assert.ok(decodedHtml.includes('settings-theme-surfaceColor'));
      assert.ok(decodedHtml.includes('#101114'));
      assert.ok(decodedHtml.includes('#181a1f'));
    }
  });
});

describe('3. Storefront components apply tenant brand colors & dark mode cleanly', () => {
  it('renders FullBleedHero primary CTA with accessible contrast text color', () => {
    const translator = i18n.createTranslator('en');
    const { FullBleedHero } = loadTs(
      'mkn-theme/src/components/storefront/FullBleedHero.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/components/occasions/OccasionSymbolsStrip': { OccasionSymbolsStrip: () => null },
        '@/components/social/NeonSocialIcons': { WhatsappCta: () => null },
        '@/context/LanguageContext': { useLanguage: () => ({ locale: 'en', t: translator }) },
      },
      new Map()
    );

    const limeHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: 'DOOM',
        tagline: 'Creative',
        subtitle: '',
        location: '',
        kicker: 'Welcome',
        accentColor: '#8ed12f',
        primaryFg: '#0f172a',
        hasBrandColors: true,
        primaryCta: 'Start Now',
        ctaHref: '',
        bookHref: '/book?tenant=doom',
        whatsappHref: '',
        onBook: () => {},
        showLocation: false,
        bookingEnabled: true,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: 'hero',
        scrimClassName: 'scrim',
      })
    );
    assert.ok(limeHtml.includes('background-color:var(--tenant-primary)'));
    assert.ok(limeHtml.includes('color:#0f172a'));
  });

  it('wires dark storefront theme attributes, dark header surface, and CSS rules in StorefrontFrame & globals.css', () => {
    const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
    assert.ok(frameSrc.includes('data-storefront-theme={resolvedTheme.mode}'));
    assert.ok(frameSrc.includes('tenantThemeCssVars(resolvedTheme)'));
    assert.ok(frameSrc.includes('darkHeaderStyle'));
    assert.ok(frameSrc.includes('--tenant-primary-fg'));
    assert.ok(frameSrc.includes('--tenant-secondary-fg'));

    const css = read('mkn-theme/src/app/globals.css');
    assert.ok(css.includes('[data-storefront-theme="dark"]'));
    assert.ok(css.includes('var(--tenant-bg, #101114)'));
    assert.ok(css.includes('var(--tenant-surface, #181a1f)'));
    assert.ok(css.includes('var(--tenant-text, #f8fafc)'));
    assert.ok(css.includes('var(--tenant-muted, #94a3b8)'));
  });
});

describe('4. Background hero video defaults to full-bleed while keeping non-video tenants unchanged', () => {
  it('defaults tenants with heroVideoUrl or heroVideoMobileUrl to full-bleed even when heroStyle is card or unset', () => {
    // dob shape: heroVideoUrl + heroPosterUrl + heroStyle: "card" -> fullbleed!
    assert.equal(
      heroPresentation.resolveHeroStyle({
        heroStyle: 'card',
        heroVideoUrl: 'https://cdn.example.com/dob/hero.mp4',
      }),
      'fullbleed'
    );
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: true,
        heroStyle: 'card',
        heroVideoUrl: 'https://cdn.example.com/dob/hero.mp4',
        heroPosterUrl: 'https://cdn.example.com/dob/hero-poster.webp',
      }),
      true
    );

    // Unset heroStyle + heroVideoMobileUrl only -> fullbleed!
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: true,
        heroStyle: undefined,
        heroVideoMobileUrl: '/dob/hero-mobile.mp4',
      }),
      true
    );

    // Explicit opt-out keeps card hero
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: true,
        heroStyle: 'card',
        heroVideoAsBackground: false,
        heroVideoUrl: '/dob/hero.mp4',
      }),
      false
    );

    // Existing tenants WITHOUT hero video stay completely unchanged (card unless heroStyle === "fullbleed")
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: true,
        heroStyle: 'card',
        heroVideoUrl: '',
        heroVideoMobileUrl: '',
        heroImage: '/shop/hero.jpg',
      }),
      false
    );
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: true,
        heroStyle: 'fullbleed',
        heroImage: '/almahrusa/hero.web.jpg',
      }),
      true
    );

    // Inner pages never use full-bleed hero even when home has video
    assert.equal(
      heroPresentation.isFullBleedHero({
        isHome: false,
        heroStyle: 'card',
        heroVideoUrl: '/dob/hero.mp4',
      }),
      false
    );
  });

  it('HeroMedia plays mobile-only video, avoids video fetch when no video URL, and respects reduced-motion & Save-Data without hydration mismatch', () => {
    const { HeroMedia } = loadTs(
      'mkn-theme/src/components/storefront/HeroMedia.tsx',
      {
        'next/image': {
          __esModule: true,
          default: function MockNextImage(p) {
            const { priority: _p, fetchPriority: _fp, ...rest } = p;
            return React.createElement('img', rest);
          },
        },
        'lucide-react': iconProxy,
      },
      new Map()
    );

    // Mobile-only video renders <video> cleanly
    const mobileOnlyHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(HeroMedia, {
        variant: 'fullbleed',
        heroVideoUrl: '',
        heroVideoMobileUrl: '/dob/mobile.mp4',
        heroPosterUrl: '/dob/poster.webp',
        alt: 'DOB',
      })
    );
    assert.ok(mobileOnlyHtml.includes('<video'));
    assert.ok(mobileOnlyHtml.includes('src="/dob/mobile.mp4"'));
    assert.ok(mobileOnlyHtml.includes('poster="/dob/poster.webp"'));

    // Tenant with heroImage and NO video URL renders NO <video> element (zero video fetch)
    const noVideoHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(HeroMedia, {
        variant: 'card',
        heroVideoUrl: '',
        heroVideoMobileUrl: '',
        heroImage: '/rewa/hero.jpg',
        alt: 'Rewa',
      })
    );
    assert.equal(noVideoHtml.includes('<video'), false);
    assert.ok(noVideoHtml.includes('<img'));

    // Reduced-motion & Save-Data: deterministic SSR <video>, then poster fallback on mount
    const reduced = withMockBrowserEnv(
      {
        matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }),
        connection: { saveData: false },
      },
      () =>
        renderHeroAfterMount({
          variant: 'fullbleed',
          heroVideoUrl: '/dob/hero.mp4',
          heroPosterUrl: '/dob/poster.webp',
          alt: 'DOB',
        })
    );
    assert.equal(reduced.initialHtml.includes('<video'), true);
    assert.equal(reduced.mountedHtml.includes('<video'), false);
    assert.ok(reduced.mountedHtml.includes('src="/dob/poster.webp"'));

    const saveData = withMockBrowserEnv(
      {
        matchMedia: () => ({ matches: false }),
        connection: { saveData: true },
      },
      () =>
        renderHeroAfterMount({
          variant: 'fullbleed',
          heroVideoUrl: '/dob/hero.mp4',
          heroPosterUrl: '',
          heroImage: '/dob/fallback.jpg',
          alt: 'DOB',
        })
    );
    assert.equal(saveData.initialHtml.includes('<video'), true);
    assert.equal(saveData.mountedHtml.includes('<video'), false);
    assert.ok(saveData.mountedHtml.includes('src="/dob/fallback.jpg"'));
  });
});

describe('5. scripts/prepare-hero-video.mjs arg parsing, filtergraphs & README docs', () => {
  it('parses CLI arguments, defaults, and rejects invalid inputs', async () => {
    const prep = await import(pathToFileURL(path.join(ROOT, 'scripts', 'prepare-hero-video.mjs')).href);

    const defaults = prep.parseArgs(['--input', 'raw.mp4', '--output', 'out/hero.mp4']);
    assert.equal(defaults.input, 'raw.mp4');
    assert.equal(defaults.output, 'out/hero.mp4');
    assert.equal(defaults.poster, 'out/hero-poster.webp');
    assert.equal(defaults.mode, 'boomerang');
    assert.equal(defaults.fade, 0.7);
    assert.equal(defaults.maxSizeMb, 1.0);
    assert.equal(defaults.width, 1280);
    assert.equal(defaults.fps, 24);
    assert.equal(defaults.keepAudio, false);
    assert.equal(defaults.help, false);

    const custom = prep.parseArgs([
      '--input=clip.mov',
      '--output=dist/bg.mp4',
      '--poster=dist/bg.webp',
      '--mode=crossfade',
      '--fade=0.9',
      '--max-size-mb=1.5',
      '--width=960',
      '--fps=30',
      '--keep-audio',
    ]);
    assert.equal(custom.mode, 'crossfade');
    assert.equal(custom.fade, 0.9);
    assert.equal(custom.maxSizeMb, 1.5);
    assert.equal(custom.width, 960);
    assert.equal(custom.fps, 30);
    assert.equal(custom.keepAudio, true);
    assert.equal(custom.poster, 'dist/bg.webp');

    const help = prep.parseArgs(['--help']);
    assert.equal(help.help, true);

    assert.throws(() => prep.parseArgs([]), /--input/);
    assert.throws(() => prep.parseArgs(['--input', 'a.mp4']), /--output/);
    assert.throws(() => prep.parseArgs(['--input', 'a.mp4', '--output', 'b.mp4', '--mode', 'loop']), /Invalid --mode/);
    assert.throws(() => prep.parseArgs(['--input', 'a.mp4', '--output', 'b.mp4', '--fade', '-1']), /--fade/);
    assert.throws(() => prep.parseArgs(['--input', 'a.mp4', '--output', 'b.mp4', '--width', '100']), /--width/);
    assert.throws(() => prep.parseArgs(['--input', 'a.mp4', '--output', 'b.mp4', '--unknown', '1']), /Unknown option/);
  });

  it('builds stutter-free boomerang and xfade crossfade filtergraphs and H.264/WebP FFmpeg args', async () => {
    const prep = await import(pathToFileURL(path.join(ROOT, 'scripts', 'prepare-hero-video.mjs')).href);

    const boom = prep.buildBoomerangFilter({ width: 1280, fps: 24 });
    assert.ok(boom.includes('fps=24'));
    assert.ok(boom.includes('min(1280'));
    assert.ok(boom.includes('split=2[fwd][rev_in]'));
    assert.ok(boom.includes('reverse'));
    // Must trim boundary frames twice (once before reverse for loop seam frame 0, once after reverse for turn-around frame N-1)
    assert.equal((boom.match(/trim=start_frame=1/g) || []).length, 2);
    assert.ok(boom.includes('concat=n=2:v=1:a=0'));
    assert.ok(boom.includes('format=yuv420p[vout]'));

    const xfade = prep.buildCrossfadeFilter({ width: 1280, fps: 24, durationSec: 5.0, fadeSec: 0.7 });
    assert.ok(xfade.includes('xfade=transition=fade:duration=0.700:offset=3.600'));
    assert.ok(xfade.includes('trim=start=0.700:end=5.000,setpts=PTS-STARTPTS,fps=24,settb=AVTB[body]'));
    assert.ok(xfade.includes('trim=start=0:end=0.700,setpts=PTS-STARTPTS,fps=24,settb=AVTB[head]'));
    assert.ok(xfade.includes('format=yuv420p[vout]'));

    // Short clip clamps fade cleanly so offset stays >= 0 and preserves custom fps/timebase before xfade
    const shortXfade = prep.buildCrossfadeFilter({ width: 960, fps: 30, durationSec: 1.0, fadeSec: 0.9 });
    assert.ok(shortXfade.includes('setpts=PTS-STARTPTS,fps=30,settb=AVTB[body]'));
    assert.ok(shortXfade.includes('setpts=PTS-STARTPTS,fps=30,settb=AVTB[head]'));
    assert.ok(shortXfade.includes('xfade=transition=fade:duration=0.450:offset=0.100'));

    assert.throws(() => prep.buildCrossfadeFilter({ durationSec: 0.2, fadeSec: 0.5 }), /duration/);

    // Encoding ladder steps CRF and falls back to 960px width
    const attempts = prep.buildEncodeAttempts({ width: 1280 });
    assert.ok(attempts.some((a) => a.width === 1280 && a.crf === 24));
    assert.ok(attempts.some((a) => a.width === 1280 && a.crf === 33));
    assert.ok(attempts.some((a) => a.width === 960));

    // FFmpeg args include libx264, yuv420p, +faststart, and -an by default
    const mutedArgs = prep.buildFfmpegArgs({ input: 'in.mp4', output: 'out.mp4', filterComplex: boom, crf: 27, keepAudio: false });
    assert.ok(mutedArgs.includes('libx264'));
    assert.ok(mutedArgs.includes('yuv420p'));
    assert.ok(mutedArgs.includes('+faststart'));
    assert.ok(mutedArgs.includes('-an'));

    const audioArgs = prep.buildFfmpegArgs({ input: 'in.mp4', output: 'out.mp4', filterComplex: boom, crf: 27, keepAudio: true });
    assert.equal(audioArgs.includes('-an'), false);
    assert.ok(audioArgs.includes('aac'));

    const posterArgs = prep.buildPosterFfmpegArgs({ input: 'out.mp4', poster: 'out-poster.webp' });
    assert.ok(posterArgs.includes('-frames:v') && posterArgs.includes('1'));
    assert.ok(posterArgs.includes('libwebp'));

    // README documents the script and uses Mken brand name
    const readme = read('README.md');
    assert.ok(readme.includes('scripts/prepare-hero-video.mjs'));
    assert.ok(readme.includes('boomerang'));
    assert.ok(readme.includes('crossfade'));
    assert.equal(/makkan/i.test(readme), false);
  });
});
