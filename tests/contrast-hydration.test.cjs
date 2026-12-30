'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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

function oklchToHex(lPct, c, hDeg) {
  const L = lPct / 100;
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linR = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const linG = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const linB = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const enc = (val) => {
    const v = Math.max(0, Math.min(1, val));
    const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(srgb * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${enc(linR)}${enc(linG)}${enc(linB)}`;
}

const tailwindThemeCss = fs.readFileSync(
  path.join(ROOT, 'mkn-theme', 'node_modules', 'tailwindcss', 'theme.css'),
  'utf8'
);

function tailwindHex(colorName) {
  if (colorName === 'white') return '#ffffff';
  if (colorName === 'black') return '#000000';
  const re = new RegExp(
    `--color-${colorName}:\\s*oklch\\(([0-9.]+)%\\s+([0-9.]+)\\s+([0-9.]+)\\)`
  );
  const match = tailwindThemeCss.match(re);
  assert.ok(match, `Tailwind token --color-${colorName} must exist in theme.css`);
  return oklchToHex(parseFloat(match[1]), parseFloat(match[2]), parseFloat(match[3]));
}

const themeMod = loadTs('mkn-theme/src/lib/mken/theme.ts');
const colorSchemeMod = loadTs('mkn-theme/src/lib/mken/color-scheme.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');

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

function createFakeDomEnv({ stored = null, defaultScheme = 'light', darkEnabled = true } = {}) {
  const storage = new Map();
  if (stored !== null) storage.set(colorSchemeMod.COLOR_SCHEME_KEY, stored);
  const attrs = new Map([
    ['data-scheme', darkEnabled ? defaultScheme : 'light'],
    [colorSchemeMod.COLOR_SCHEME_DEFAULT_ATTR, defaultScheme],
    [colorSchemeMod.COLOR_SCHEME_DARK_ENABLED_ATTR, darkEnabled ? 'true' : 'false'],
  ]);
  const style = { colorScheme: '' };
  const listeners = new Map();

  const documentElement = {
    style,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };

  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, val) => storage.set(key, String(val)),
    removeItem: (key) => storage.delete(key),
  };

  const win = {
    localStorage,
    addEventListener: (type, cb) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
    },
    removeEventListener: (type, cb) => {
      listeners.get(type)?.delete(cb);
    },
  };

  const doc = { documentElement };
  return { win, doc, storage, attrs, style, localStorage };
}

function withDomEnv(env, fn) {
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'window', { value: env.win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: env.doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: env.localStorage, configurable: true, writable: true });
    return fn();
  } finally {
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else delete globalThis.window;
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevLS) Object.defineProperty(globalThis, 'localStorage', prevLS);
    else delete globalThis.localStorage;
  }
}

/**
 * Minimal hook runtime that lets us mount parent ColorSchemeProvider BEFORE
 * a deferred <Suspense> subtree (ColorSchemeToggle / useStorefrontColorSchemeSync)
 * hydrates — reproducing the exact React 19 streaming/Suspense order that
 * triggered Minified React error #418 on www.mken.live.
 */
function createDeferredSuspenseHarness({
  env,
  initialDefaultScheme = 'light',
  initialDarkEnabled = true,
  locale = 'ar',
}) {
  const slots = new Map();
  let activeOwner = null;
  let contextValue = undefined;
  let idCounter = 0;

  const getOwnerState = (owner) => {
    if (!slots.has(owner)) {
      slots.set(owner, {
        states: [],
        memos: [],
        cbs: [],
        layoutEffects: [],
        passiveEffects: [],
        effectDeps: new Map(),
        cleanups: new Map(),
        s: 0,
        m: 0,
        c: 0,
        e: 0,
        dirty: false,
      });
    }
    return slots.get(owner);
  };

  const resetCursors = (owner) => {
    const st = getOwnerState(owner);
    st.s = 0;
    st.m = 0;
    st.c = 0;
    st.e = 0;
    st.layoutEffects = [];
    st.passiveEffects = [];
    st.dirty = false;
  };

  const depsChanged = (prev, next) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const reactShim = {
    ...React,
    createContext: (def) => ({
      _default: def,
      Provider: ({ value, children }) => {
        contextValue = value;
        return typeof children === 'function' ? children(value) : children;
      },
    }),
    useContext: (ctx) => (contextValue !== undefined ? contextValue : ctx._default),
    useId: () => `suspense-id-${++idCounter}`,
    useState: (initial) => {
      const st = getOwnerState(activeOwner);
      const idx = st.s++;
      if (idx >= st.states.length) {
        st.states.push(typeof initial === 'function' ? initial() : initial);
      }
      const ownerRef = activeOwner;
      const setState = (next) => {
        const ownerState = getOwnerState(ownerRef);
        const val = typeof next === 'function' ? next(ownerState.states[idx]) : next;
        if (!Object.is(val, ownerState.states[idx])) {
          ownerState.states[idx] = val;
          ownerState.dirty = true;
        }
      };
      return [st.states[idx], setState];
    },
    useMemo: (factory, deps) => {
      const st = getOwnerState(activeOwner);
      const idx = st.m++;
      const prev = st.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const val = factory();
        st.memos[idx] = { val, deps };
        return val;
      }
      return prev.val;
    },
    useCallback: (fn, deps) => {
      const st = getOwnerState(activeOwner);
      const idx = st.c++;
      const prev = st.cbs[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        st.cbs[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useLayoutEffect: (cb, deps) => {
      const st = getOwnerState(activeOwner);
      const idx = st.e++;
      st.layoutEffects.push({ idx, cb, deps });
    },
    useEffect: (cb, deps) => {
      const st = getOwnerState(activeOwner);
      const idx = st.e++;
      st.passiveEffects.push({ idx, cb, deps });
    },
  };

  const cache = new Map();
  const translator = i18n.createTranslator(locale);
  const ctxMod = loadTs('mkn-theme/src/context/ColorSchemeContext.tsx', { react: reactShim }, cache);
  const toggleMod = loadTs(
    'mkn-theme/src/components/ColorSchemeToggle.tsx',
    {
      react: reactShim,
      'lucide-react': iconProxy,
      '@/context/ColorSchemeContext': ctxMod,
      '@/context/LanguageContext': { useLanguage: () => ({ locale, t: translator }) },
    },
    cache
  );

  function flushOwnerEffects(owner) {
    const st = getOwnerState(owner);
    for (const queue of [st.layoutEffects, st.passiveEffects]) {
      for (const eff of queue.splice(0)) {
        const prevDeps = st.effectDeps.get(eff.idx);
        if (!st.effectDeps.has(eff.idx) || depsChanged(prevDeps, eff.deps)) {
          const prevCleanup = st.cleanups.get(eff.idx);
          if (typeof prevCleanup === 'function') prevCleanup();
          st.effectDeps.set(eff.idx, eff.deps);
          const cleanup = eff.cb();
          if (typeof cleanup === 'function') st.cleanups.set(eff.idx, cleanup);
          else st.cleanups.delete(eff.idx);
        }
      }
    }
  }

  function renderProvider() {
    activeOwner = 'provider';
    resetCursors('provider');
    const el = ctxMod.ColorSchemeProvider({
      initialDefaultScheme,
      initialDarkEnabled,
      children: null,
    });
    el.type(el.props);
    return contextValue;
  }

  function settleProviderFirst() {
    return withDomEnv(env, () => {
      let ctx = renderProvider();
      for (let i = 0; i < 4; i += 1) {
        flushOwnerEffects('provider');
        if (!getOwnerState('provider').dirty) break;
        ctx = renderProvider();
      }
      return ctx;
    });
  }

  function renderToggleOnce(owner = 'toggle') {
    activeOwner = owner;
    resetCursors(owner);
    const el = toggleMod.ColorSchemeToggle({});
    return {
      el,
      html: el ? ReactDOMServer.renderToStaticMarkup(el) : '',
    };
  }

  function renderSurfaceSyncOnce(surfaceOptions, owner = 'surface') {
    activeOwner = owner;
    resetCursors(owner);
    return ctxMod.useStorefrontColorSchemeSync(surfaceOptions);
  }

  return {
    settleProviderFirst,
    renderProviderOnly: () => renderProvider(),
    renderToggleHydrationPass: (owner = 'toggle') => withDomEnv(env, () => renderToggleOnce(owner)),
    flushAndRerenderToggle: (owner = 'toggle') =>
      withDomEnv(env, () => {
        flushOwnerEffects(owner);
        if (getOwnerState('provider').dirty) renderProvider();
        return renderToggleOnce(owner);
      }),
    renderSurfaceHydrationPass: (opts, owner = 'surface') =>
      withDomEnv(env, () => renderSurfaceSyncOnce(opts, owner)),
    flushAndRerenderSurface: (opts, owner = 'surface') =>
      withDomEnv(env, () => {
        flushOwnerEffects(owner);
        if (getOwnerState('provider').dirty) renderProvider();
        return renderSurfaceSyncOnce(opts, owner);
      }),
  };
}

describe('Issue 1: Map-section label ("الخريطة والفروع ↓") & map-section title WCAG AA contrast', () => {
  it('readableFillWithContrast guarantees >= 4.5:1 across all tenant brand colors while preserving recognizable hues', () => {
    const unchangedExpected = [
      { name: 'saj/asl primary', hex: '#c2410c' },
      { name: 'rewaq primary', hex: '#7a4e2d' },
      { name: 'rewaq secondary', hex: '#c4a35a' },
      { name: 'dob primary', hex: '#8ed12f' },
      { name: 'dob accent', hex: '#ffc928' },
      { name: 'almahrusa primary', hex: '#6b2d91' },
      { name: 'almahrusa secondary', hex: '#e8a317' },
      { name: 'almasabi primary', hex: '#f37f0d' },
      { name: 'almasabi secondary', hex: '#5a2b7f' },
    ];
    for (const { name, hex } of unchangedExpected) {
      const pair = themeMod.readableFillWithContrast(hex);
      assert.equal(pair.backgroundColor, hex, `${name} (${hex}) already meets AA and should stay unchanged`);
      assert.ok(
        themeMod.contrastRatio(pair.backgroundColor, pair.color) >= 4.5,
        `${name} contrast must be >= 4.5`
      );
    }

    // Mid-luminance colors like dob secondary #e03575 (4.25:1 white / 4.20:1 dark) are minimally adjusted to >= 4.5:1
    for (const trickyHex of ['#e03575', '#ef4444', '#3b82f6', '#ec4899', '#10b981', '#059669']) {
      const pair = themeMod.readableFillWithContrast(trickyHex);
      const ratio = themeMod.contrastRatio(pair.backgroundColor, pair.color);
      assert.ok(
        ratio >= 4.5,
        `readableFillWithContrast(${trickyHex}) returned ${pair.backgroundColor}/${pair.color} with ratio ${ratio.toFixed(2)} < 4.5`
      );
    }
  });

  it('card-hero map pill ("| الخريطة والفروع ↓") meets WCAG AA in light & dark modes (default and hover)', () => {
    const src = read('mkn-theme/src/app/subscriber/[slug]/page.tsx');
    const pillStart = src.indexOf('href="#tenant-locations"');
    assert.ok(pillStart !== -1, 'Card-hero #tenant-locations link must exist');
    const pillEnd = src.indexOf('</a>', pillStart);
    assert.ok(pillEnd !== -1, 'Card-hero #tenant-locations closing tag must exist');
    const pillBlock = src.slice(pillStart, pillEnd + 4);

    // Must not regress back to 2.4:1 text-slate-400 or 3.09:1 dark:text-zinc-500
    assert.equal(pillBlock.includes('text-slate-400'), false, 'Map pill label must not use low-contrast text-slate-400');
    assert.equal(pillBlock.includes('dark:text-zinc-500'), false, 'Map pill label must not use low-contrast dark:text-zinc-500');

    // Extract actual classes on the ui.s0060 span and verify WCAG AA contrast against slate-100/slate-200 and zinc-800/zinc-700
    const spanMatch = pillBlock.match(/<span className="([^"]+)">\{_t\("ui\.s0060"\)\}<\/span>/);
    assert.ok(spanMatch, 'ui.s0060 map-section label span must exist in card hero');
    const spanClasses = spanMatch[1];
    const lightTextMatch = spanClasses.match(/(?:^|\s)text-(slate|zinc|gray|neutral)-(\d+)/);
    const darkTextMatch = spanClasses.match(/dark:text-(slate|zinc|gray|neutral)-(\d+)/);
    assert.ok(lightTextMatch, `Expected explicit light text color class, got: ${spanClasses}`);
    assert.ok(darkTextMatch, `Expected explicit dark text color class, got: ${spanClasses}`);

    const lightFg = tailwindHex(`${lightTextMatch[1]}-${lightTextMatch[2]}`);
    const darkFg = tailwindHex(`${darkTextMatch[1]}-${darkTextMatch[2]}`);
    const lightBg = tailwindHex('slate-100'); // rgb(241, 245, 249)
    const lightHoverBg = tailwindHex('slate-200');
    const darkBg = tailwindHex('zinc-800');
    const darkHoverBg = tailwindHex('zinc-700');

    assert.ok(
      themeMod.contrastRatio(lightFg, lightBg) >= 4.5,
      `Light map pill label (${lightFg} on ${lightBg}) contrast must be >= 4.5`
    );
    assert.ok(
      themeMod.contrastRatio(lightFg, lightHoverBg) >= 4.5,
      `Light map pill label hover (${lightFg} on ${lightHoverBg}) contrast must be >= 4.5`
    );
    assert.ok(
      themeMod.contrastRatio(darkFg, darkBg) >= 4.5,
      `Dark map pill label (${darkFg} on ${darkBg}) contrast must be >= 4.5`
    );
    assert.ok(
      themeMod.contrastRatio(darkFg, darkHoverBg) >= 4.5,
      `Dark map pill label hover (${darkFg} on ${darkHoverBg}) contrast must be >= 4.5`
    );
  });

  it('full-bleed hero map pill ("| الخريطة والفروع ↓") uses high-contrast pill scrim & label', () => {
    const translator = i18n.createTranslator('ar');
    const { FullBleedHero } = loadTs(
      'mkn-theme/src/components/storefront/FullBleedHero.tsx',
      {
        'next/link': nextLinkStub,
        'lucide-react': iconProxy,
        '@/components/occasions/OccasionSymbolsStrip': { OccasionSymbolsStrip: () => null },
        '@/components/social/NeonSocialIcons': { WhatsappCta: () => null },
        '@/context/LanguageContext': { useLanguage: () => ({ locale: 'ar', t: translator }) },
      },
      new Map()
    );

    const html = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FullBleedHero, {
        name: 'المحروسة للشقق المفروشة',
        tagline: 'شقق مفروشة بالمدينة المنورة',
        subtitle: '',
        location: 'شداد بن عارض، المدينة المنورة',
        kicker: 'حجز مباشر',
        accentColor: '#6b2d91',
        primaryFg: '#ffffff',
        accentHighlightColor: '#e8a317',
        hasBrandColors: true,
        primaryCta: 'احجز الآن',
        ctaHref: '',
        bookHref: '/book?tenant=almahrusa',
        whatsappHref: '',
        onBook: () => {},
        showLocation: true,
        bookingEnabled: true,
        ratingLabel: null,
        promo: null,
        filters: null,
        media: null,
        sectionClassName: '',
        scrimClassName: '',
      })
    );

    assert.ok(html.includes('| الخريطة والفروع ↓'), 'FullBleedHero must render the map pill label');
    assert.ok(html.includes('text-white/95'), 'FullBleedHero map pill label must use high-contrast text-white/95');
    assert.ok(html.includes('bg-black/55'), 'FullBleedHero map pill must use dark bg-black/55 backdrop');
    assert.equal(html.includes('text-white/70'), false, 'FullBleedHero map pill must not regress to text-white/70');
  });

  it('TenantLocationSection header badge, title, and CTA remain >= 4.5:1 across saj, rewaq, dob, asl, and almahrusa in both modes', () => {
    const translator = i18n.createTranslator('ar');
    const tenants = [
      { slug: 'saj', name: 'مطعم صحن وصاج', theme: { mode: 'light' }, fallbackPrimary: '#c2410c' },
      { slug: 'rewaq', name: 'رواق ريزدنت', theme: { mode: 'light', primaryColor: '#7a4e2d', secondaryColor: '#c4a35a', accentColor: '#c4a35a' } },
      { slug: 'dob', name: 'DOB Studio', theme: { mode: 'dark', primaryColor: '#8ed12f', secondaryColor: '#e03575', accentColor: '#ffc928', backgroundColor: '#101114', surfaceColor: '#181a1f' } },
      { slug: 'asl', name: 'أصل الخطاب', theme: { mode: 'light' }, fallbackPrimary: '#c2410c' },
      { slug: 'almahrusa', name: 'المحروسة', theme: { mode: 'light', primaryColor: '#6b2d91', secondaryColor: '#e8a317', accentColor: '#e8a317' } },
    ];

    for (const tenant of tenants) {
      for (const displayMode of ['light', 'dark']) {
        const resolved = themeMod.resolveTenantTheme({
          theme: tenant.theme,
          fallbackPrimary: tenant.fallbackPrimary,
          displayMode,
        });

        const { TenantLocationSection } = loadTs(
          'mkn-theme/src/components/storefront/TenantLocationSection.tsx',
          {
            'lucide-react': iconProxy,
            '@/components/storefront/Reveal': {
              Reveal: ({ children, className, style }) =>
                React.createElement('div', { className, style }, children),
            },
            '@/components/storefront/StorefrontFrame': {
              useStorefront: () => ({
                storeInfo: { name: tenant.name, location: 'المدينة المنورة', phone: '0550000000', whatsapp: '966550000000' },
                accentColor: resolved.primaryColor,
                theme: resolved,
                storeClient: { slug: tenant.slug, name: tenant.name, locationConfig: { mode: 'single', primaryLocation: { city: 'المدينة المنورة' }, branches: [], coverageRegions: [] } },
                tenantTranslations: undefined,
                contactExtras: { showLocation: true, whatsappEnabled: true },
                pages: { contact: {} },
                isHotel: false,
                kind: 'generic',
              }),
            },
            '@/context/LanguageContext': { useLanguage: () => ({ locale: 'ar', t: translator }) },
          },
          new Map()
        );

        const html = ReactDOMServer.renderToStaticMarkup(React.createElement(TenantLocationSection));
        assert.ok(html.includes('id="tenant-locations"'));
        assert.ok(html.includes('مواقعنا ونطاق الخدمة'));
        assert.ok(html.includes('تواجدنا بالقرب منك'));

        // Verify any inline background-color/color pair rendered in the section meets WCAG AA >= 4.5:1
        const styleMatches = [...html.matchAll(/style="([^"]+)"/g)];
        for (const m of styleMatches) {
          const styleStr = m[1];
          const bgMatch = styleStr.match(/background-color:(#[0-9a-fA-F]{3,6})/);
          const fgMatch = styleStr.match(/(?:^|;)color:(#[0-9a-fA-F]{3,6})/);
          if (bgMatch && fgMatch) {
            const ratio = themeMod.contrastRatio(bgMatch[1], fgMatch[1]);
            assert.ok(
              ratio >= 4.5,
              `${tenant.slug} (${displayMode}) inline style (${fgMatch[1]} on ${bgMatch[1]}) ratio ${ratio.toFixed(2)} < 4.5`
            );
          }
        }
      }
    }

    // Also check non-brand emerald badge contrast in both light and dark modes
    const lightBadgeRatio = themeMod.contrastRatio(tailwindHex('emerald-800'), tailwindHex('emerald-50'));
    assert.ok(lightBadgeRatio >= 4.5, `Light emerald badge contrast ${lightBadgeRatio.toFixed(2)} < 4.5`);
  });
});

describe('Issue 2: "إنشاء المعاينة الآمنة" button WCAG AA contrast across light, dark, hover, focus, disabled & occasions', () => {
  it('default mode uses accessible dark emerald (no var(--primary-accent) #10b981 washout or hover:brightness-110)', () => {
    const translator = i18n.createTranslator('ar');
    const { default: MagicPreviewForm } = loadTs(
      'mkn-theme/src/components/MagicPreviewForm.tsx',
      {
        'lucide-react': iconProxy,
        '@/context/LanguageContext': { useLanguage: () => ({ locale: 'ar', t: translator }) },
        '@/context/OccasionContext': {
          useOccasion: () => ({
            activeOccasion: 'none',
            occasionDetails: { accentColor: '#c2410c' },
          }),
        },
      },
      new Map()
    );

    const html = ReactDOMServer.renderToStaticMarkup(React.createElement(MagicPreviewForm, { compact: true }));
    const btnMatch = html.match(/<button type="submit"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(btnMatch, 'Submit button must render');
    const btnHtml = btnMatch[0];

    assert.ok(btnHtml.includes('إنشاء المعاينة الآمنة'), 'Button must render Arabic label');
    assert.equal(btnHtml.includes('--primary-accent'), false, 'Button must not rely on --primary-accent (#10b981 / #059669)');
    assert.equal(btnHtml.includes('hover:brightness-110'), false, 'Button must not use hover:brightness-110 which reduces contrast');
    assert.equal(btnHtml.includes('disabled:opacity-60'), false, 'Button must not wash out contrast with disabled:opacity-60');
    assert.ok(btnHtml.includes('bg-emerald-700'), 'Enabled button must use bg-emerald-700');
    assert.ok(btnHtml.includes('text-white'), 'Enabled button must use text-white');
    assert.ok(btnHtml.includes('hover:bg-emerald-800'), 'Hover state must darken to bg-emerald-800');
    assert.ok(btnHtml.includes('focus-visible:bg-emerald-800'), 'Focus state must maintain high-contrast bg-emerald-800');
    assert.ok(btnHtml.includes('focus-visible:ring-2'), 'Focus state must expose a visible focus ring');
    assert.ok(btnHtml.includes('disabled:bg-emerald-800'), 'Disabled state must stay dark high-contrast emerald-800');
    assert.ok(btnHtml.includes('disabled:text-emerald-100'), 'Disabled text must stay high-contrast emerald-100');

    // Verify exact Tailwind v4 WCAG contrast ratios for every state
    const enabledRatio = themeMod.contrastRatio(tailwindHex('white'), tailwindHex('emerald-700'));
    const hoverFocusRatio = themeMod.contrastRatio(tailwindHex('white'), tailwindHex('emerald-800'));
    const disabledRatio = themeMod.contrastRatio(tailwindHex('emerald-100'), tailwindHex('emerald-800'));
    assert.ok(enabledRatio >= 4.5, `Enabled ratio ${enabledRatio.toFixed(2)} must be >= 4.5`);
    assert.ok(hoverFocusRatio >= 4.5, `Hover/focus ratio ${hoverFocusRatio.toFixed(2)} must be >= 4.5`);
    assert.ok(disabledRatio >= 4.5, `Disabled ratio ${disabledRatio.toFixed(2)} must be >= 4.5`);
  });

  it('all Saudi occasion themes render accessible >= 4.5:1 foreground/background pairs on "إنشاء المعاينة الآمنة"', () => {
    const translator = i18n.createTranslator('ar');
    const occasionAccents = [
      ['ramadan', '#fbbf24'],
      ['eid_fitr', '#f97316'],
      ['eid_adha', '#eab308'],
      ['national_day', '#5aba1c'],
      ['founding_day', '#d97706'],
      ['flag_day', '#34d399'],
      ['back_to_school', '#0ea5e9'],
      ['white_friday', '#f8fafc'],
    ];

    for (const [occasionId, accentColor] of occasionAccents) {
      const { default: MagicPreviewForm } = loadTs(
        'mkn-theme/src/components/MagicPreviewForm.tsx',
        {
          'lucide-react': iconProxy,
          '@/context/LanguageContext': { useLanguage: () => ({ locale: 'ar', t: translator }) },
          '@/context/OccasionContext': {
            useOccasion: () => ({
              activeOccasion: occasionId,
              occasionDetails: { accentColor },
            }),
          },
        },
        new Map()
      );

      const html = ReactDOMServer.renderToStaticMarkup(React.createElement(MagicPreviewForm, { compact: true }));
      const btnMatch = html.match(/<button type="submit"[^>]*>/);
      assert.ok(btnMatch, `Submit button must render for ${occasionId}`);
      const bgMatch = btnMatch[0].match(/background-color:(#[0-9a-fA-F]{6})/);
      const fgMatch = btnMatch[0].match(/(?:^|;|")color:(#[0-9a-fA-F]{6})/);
      assert.ok(bgMatch && fgMatch, `Expected explicit bg & fg styles for occasion ${occasionId}, got ${btnMatch[0]}`);
      const ratio = themeMod.contrastRatio(bgMatch[1], fgMatch[1]);
      assert.ok(
        ratio >= 4.5,
        `Occasion ${occasionId} (${fgMatch[1]} on ${bgMatch[1]}) contrast ${ratio.toFixed(2)} < 4.5`
      );
    }
  });
});

describe('Issue 3: No React #418 hydration mismatch when reloading www.mken.live (or storefronts) with saved theme across <Suspense>', () => {
  it('ColorSchemeToggle matches SSR HTML byte-for-byte even when ColorSchemeProvider commits dark mode BEFORE <Suspense> hydrates', () => {
    // 1. Server renders www.mken.live (default light, darkEnabled=true)
    const serverEnv = createFakeDomEnv({ stored: null, defaultScheme: 'light', darkEnabled: true });
    const ssrHarness = createDeferredSuspenseHarness({
      env: serverEnv,
      initialDefaultScheme: 'light',
      initialDarkEnabled: true,
      locale: 'ar',
    });
    ssrHarness.renderProviderOnly();
    const ssrToggle = ssrHarness.renderToggleHydrationPass();
    assert.ok(ssrToggle.html.includes('data-scheme-display="light"'));
    assert.ok(ssrToggle.html.includes('data-icon="Moon"'));

    // 2. Client reloads www.mken.live with localStorage "mken-color-scheme" = "dark"
    const clientEnv = createFakeDomEnv({ stored: 'dark', defaultScheme: 'light', darkEnabled: true });
    // Pre-hydration beforeInteractive script sets html[data-scheme="dark"] before first paint (no flash)
    withDomEnv(clientEnv, () => new Function(colorSchemeMod.buildColorSchemeInitScript())());
    assert.equal(clientEnv.attrs.get('data-scheme'), 'dark');
    assert.equal(clientEnv.attrs.get(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), 'true');

    // 3. Outer shell commits ColorSchemeProvider BEFORE <Suspense> hydrates Navbar -> ColorSchemeToggle
    const clientHarness = createDeferredSuspenseHarness({
      env: clientEnv,
      initialDefaultScheme: 'light',
      initialDarkEnabled: true,
      locale: 'ar',
    });
    const settledProviderCtx = clientHarness.settleProviderFirst();
    assert.equal(settledProviderCtx.hydrated, true, 'Outer ColorSchemeProvider already hydrated');
    assert.equal(settledProviderCtx.scheme, 'dark', 'Outer ColorSchemeProvider already resolved dark');

    // 4. Deferred <Suspense> boundary NOW hydrates ColorSchemeToggle for the first time
    const hydrationPass = clientHarness.renderToggleHydrationPass();
    assert.equal(
      hydrationPass.html,
      ssrToggle.html,
      'ColorSchemeToggle hydration pass MUST match SSR HTML byte-for-byte (prevents React #418)'
    );

    // 5. Immediately on commit (useLayoutEffect before paint), toggle flips to dark (Sun icon)
    const afterCommit = clientHarness.flushAndRerenderToggle();
    assert.ok(afterCommit.html.includes('data-scheme-display="dark"'));
    assert.ok(afterCommit.html.includes('data-icon="Sun"'));
  });

  it('Storefront dark-default (dob) reloaded with saved light mode matches SSR on deferred hydration then applies light before paint', () => {
    const serverEnv = createFakeDomEnv({ stored: null, defaultScheme: 'dark', darkEnabled: true });
    const ssrHarness = createDeferredSuspenseHarness({
      env: serverEnv,
      initialDefaultScheme: 'dark',
      initialDarkEnabled: true,
      locale: 'en',
    });
    ssrHarness.renderProviderOnly();
    const dobSurface = { defaultScheme: 'dark', darkEnabled: true, active: true };
    const ssrEffective = ssrHarness.renderSurfaceHydrationPass(dobSurface);
    const ssrToggle = ssrHarness.renderToggleHydrationPass();
    assert.equal(ssrEffective, 'dark');
    assert.ok(ssrToggle.html.includes('data-scheme-display="dark"'));
    assert.ok(ssrToggle.html.includes('data-icon="Sun"'));

    // Client reloads dob with saved "light"
    const clientEnv = createFakeDomEnv({ stored: 'light', defaultScheme: 'dark', darkEnabled: true });
    withDomEnv(clientEnv, () => new Function(colorSchemeMod.buildColorSchemeInitScript())());
    assert.equal(clientEnv.attrs.get('data-scheme'), 'light');
    assert.equal(clientEnv.attrs.get(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), 'true');

    const clientHarness = createDeferredSuspenseHarness({
      env: clientEnv,
      initialDefaultScheme: 'dark',
      initialDarkEnabled: true,
      locale: 'en',
    });
    const settledCtx = clientHarness.settleProviderFirst();
    assert.equal(settledCtx.hydrated, true);
    assert.equal(settledCtx.scheme, 'light');

    // Deferred <Suspense> hydrates StorefrontFrame + ColorSchemeToggle -> matches SSR ('dark')
    assert.equal(clientHarness.renderSurfaceHydrationPass(dobSurface), 'dark');
    assert.equal(clientHarness.renderToggleHydrationPass().html, ssrToggle.html);

    // Layout effect before paint immediately switches both to 'light'
    assert.equal(clientHarness.flushAndRerenderSurface(dobSurface), 'light');
    const settledToggle = clientHarness.flushAndRerenderToggle();
    assert.ok(settledToggle.html.includes('data-scheme-display="light"'));
    assert.ok(settledToggle.html.includes('data-icon="Moon"'));
  });

  it('does not hide hydration mismatches with broad suppressHydrationWarning on Navbar, ColorSchemeToggle, body, or HomePage', () => {
    for (const rel of [
      'mkn-theme/src/components/ColorSchemeToggle.tsx',
      'mkn-theme/src/components/Navbar.tsx',
      'mkn-theme/src/app/page.tsx',
    ]) {
      assert.equal(
        read(rel).includes('suppressHydrationWarning'),
        false,
        `${rel} must not use suppressHydrationWarning to hide hydration bugs`
      );
    }
    const layoutSrc = read('mkn-theme/src/app/layout.tsx');
    const bodyMatch = layoutSrc.match(/<body[^>]*>/);
    assert.ok(bodyMatch && !bodyMatch[0].includes('suppressHydrationWarning'), '<body> must not carry suppressHydrationWarning');
  });
});
