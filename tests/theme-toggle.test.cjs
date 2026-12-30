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

const colorSchemeMod = loadTs('mkn-theme/src/lib/mken/color-scheme.ts');
const themeMod = loadTs('mkn-theme/src/lib/mken/theme.ts');
const tenantRoutingMod = loadTs('mkn-theme/src/lib/mken/tenant-routing.ts');
const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');

const DOB_THEME = {
  mode: 'dark',
  primaryColor: '#8ed12f',
  secondaryColor: '#e03575',
  accentColor: '#ffc928',
  backgroundColor: '#101114',
  surfaceColor: '#181a1f',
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
 * Minimal deterministic React hook runtime for testing ColorSchemeProvider +
 * useStorefrontColorSchemeSync + ColorSchemeToggle across SSR, hydration,
 * toggle clicks, reloads, and surface unmount/navigation.
 */
function createInteractiveColorSchemeHarness({
  env,
  initialDefaultScheme = 'light',
  initialDarkEnabled = true,
  locale = 'en',
}) {
  const stateSlots = [];
  const memoSlots = [];
  const callbackSlots = [];
  const layoutEffects = [];
  const passiveEffects = [];
  const cleanups = new Map();
  let stateCursor = 0;
  let memoCursor = 0;
  let cbCursor = 0;
  let effectCursor = 0;
  let idCounter = 0;
  let contextValue = undefined;
  let pendingUpdates = false;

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
    useId: () => `id-${++idCounter}`,
    useState: (initial) => {
      const idx = stateCursor++;
      if (idx >= stateSlots.length) {
        stateSlots.push(typeof initial === 'function' ? initial() : initial);
      }
      const setState = (next) => {
        const val = typeof next === 'function' ? next(stateSlots[idx]) : next;
        if (!Object.is(val, stateSlots[idx])) {
          stateSlots[idx] = val;
          pendingUpdates = true;
        }
      };
      return [stateSlots[idx], setState];
    },
    useMemo: (factory, deps) => {
      const idx = memoCursor++;
      const prev = memoSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const val = factory();
        memoSlots[idx] = { val, deps };
        return val;
      }
      return prev.val;
    },
    useCallback: (fn, deps) => {
      const idx = cbCursor++;
      const prev = callbackSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbackSlots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useLayoutEffect: (cb, deps) => {
      const idx = effectCursor++;
      layoutEffects.push({ idx, cb, deps });
    },
    useEffect: (cb, deps) => {
      const idx = effectCursor++;
      passiveEffects.push({ idx, cb, deps });
    },
  };

  const cache = new Map();
  const translator = i18n.createTranslator(locale);
  const ctxMod = loadTs(
    'mkn-theme/src/context/ColorSchemeContext.tsx',
    { react: reactShim },
    cache
  );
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

  const effectDeps = new Map();

  function renderTree(surfaceConfig) {
    stateCursor = 0;
    memoCursor = 0;
    cbCursor = 0;
    effectCursor = 0;
    idCounter = 0;
    layoutEffects.length = 0;
    passiveEffects.length = 0;
    pendingUpdates = false;

    let effectiveFromHook = null;
    let toggleEl = null;

    const providerEl = ctxMod.ColorSchemeProvider({
      initialDefaultScheme,
      initialDarkEnabled,
      children: () => {
        if (surfaceConfig) {
          effectiveFromHook = ctxMod.useStorefrontColorSchemeSync(surfaceConfig);
        }
        toggleEl = toggleMod.ColorSchemeToggle({});
        return toggleEl;
      },
    });
    // Trigger Provider execution
    const out = providerEl.type(providerEl.props);
    const html = out ? ReactDOMServer.renderToStaticMarkup(out) : '';
    return {
      html,
      ctx: contextValue,
      effectiveFromHook,
      toggleProps: toggleEl ? toggleEl.props : null,
    };
  }

  function flushEffects() {
    for (const queue of [layoutEffects, passiveEffects]) {
      for (const eff of queue.splice(0)) {
        const prevDeps = effectDeps.get(eff.idx);
        if (!effectDeps.has(eff.idx) || depsChanged(prevDeps, eff.deps)) {
          const prevCleanup = cleanups.get(eff.idx);
          if (typeof prevCleanup === 'function') prevCleanup();
          effectDeps.set(eff.idx, eff.deps);
          const cleanup = eff.cb();
          if (typeof cleanup === 'function') cleanups.set(eff.idx, cleanup);
          else cleanups.delete(eff.idx);
        }
      }
    }
  }

  function renderAndSettle(surfaceConfig) {
    return withDomEnv(env, () => {
      let result = renderTree(surfaceConfig);
      for (let pass = 0; pass < 6; pass += 1) {
        flushEffects();
        if (!pendingUpdates) break;
        result = renderTree(surfaceConfig);
      }
      return result;
    });
  }

  function renderInitialPassOnly(surfaceConfig) {
    return withDomEnv(env, () => renderTree(surfaceConfig));
  }

  function cleanupAll() {
    withDomEnv(env, () => {
      for (const cleanup of cleanups.values()) {
        if (typeof cleanup === 'function') cleanup();
      }
      cleanups.clear();
      effectDeps.clear();
    });
  }

  return { renderAndSettle, renderInitialPassOnly, cleanupAll };
}

describe('1. Effective color scheme precedence & beforeInteractive init script', () => {
  it('resolves tenant default, visitor explicit override, and darkEnabled=false precedence', () => {
    // First-time visitor (no explicit preference) gets tenant default
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: true,
        explicitPreference: null,
        defaultScheme: 'dark',
      }),
      'dark'
    );
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: true,
        explicitPreference: null,
        defaultScheme: 'light',
      }),
      'light'
    );
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: true,
        explicitPreference: null,
      }),
      'light'
    );

    // Explicit visitor choice overrides tenant default in both directions
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: true,
        explicitPreference: 'light',
        defaultScheme: 'dark',
      }),
      'light'
    );
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: true,
        explicitPreference: 'dark',
        defaultScheme: 'light',
      }),
      'dark'
    );

    // Existing setting that disables dark mode always forces light
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: false,
        explicitPreference: 'dark',
        defaultScheme: 'dark',
      }),
      'light'
    );
    assert.equal(
      colorSchemeMod.resolveEffectiveColorScheme({
        darkEnabled: false,
        explicitPreference: null,
        defaultScheme: 'dark',
      }),
      'light'
    );
  });

  it('beforeInteractive bootstrap script avoids wrong-mode flash for first visits, return visits, and dark-disabled tenants', () => {
    const script = colorSchemeMod.buildColorSchemeInitScript();
    const runInit = (env) => withDomEnv(env, () => new Function(script)());

    // 1. dob first visit (no stored choice): stays dark, does NOT mark explicit or write localStorage
    const dobFirst = createFakeDomEnv({ stored: null, defaultScheme: 'dark', darkEnabled: true });
    runInit(dobFirst);
    assert.equal(dobFirst.attrs.get('data-scheme'), 'dark');
    assert.equal(dobFirst.attrs.has(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), false);
    assert.equal(dobFirst.storage.has(colorSchemeMod.COLOR_SCHEME_KEY), false);
    assert.equal(dobFirst.style.colorScheme, 'dark');

    // 2. dob reload after visitor chose light: immediately sets light + explicit before first paint
    const dobReturnLight = createFakeDomEnv({ stored: 'light', defaultScheme: 'dark', darkEnabled: true });
    runInit(dobReturnLight);
    assert.equal(dobReturnLight.attrs.get('data-scheme'), 'light');
    assert.equal(dobReturnLight.attrs.get(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), 'true');
    assert.equal(dobReturnLight.style.colorScheme, 'light');

    // 3. asl/saj/rewaq/almahrusa first visit: light, not explicit
    const lightFirst = createFakeDomEnv({ stored: null, defaultScheme: 'light', darkEnabled: true });
    runInit(lightFirst);
    assert.equal(lightFirst.attrs.get('data-scheme'), 'light');
    assert.equal(lightFirst.attrs.has(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), false);

    // 4. asl reload after visitor chose dark: dark + explicit before first paint
    const lightReturnDark = createFakeDomEnv({ stored: 'dark', defaultScheme: 'light', darkEnabled: true });
    runInit(lightReturnDark);
    assert.equal(lightReturnDark.attrs.get('data-scheme'), 'dark');
    assert.equal(lightReturnDark.attrs.get(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), 'true');

    // 5. darkModeEnabled=false forces light even if stored=dark and default=dark
    const disabled = createFakeDomEnv({ stored: 'dark', defaultScheme: 'dark', darkEnabled: false });
    runInit(disabled);
    assert.equal(disabled.attrs.get('data-scheme'), 'light');
    assert.equal(disabled.attrs.has(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), false);

    // 6. Invalid localStorage value falls back to default without explicit flag
    const corrupted = createFakeDomEnv({ stored: 'neon', defaultScheme: 'dark', darkEnabled: true });
    runInit(corrupted);
    assert.equal(corrupted.attrs.get('data-scheme'), 'dark');
    assert.equal(corrupted.attrs.has(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), false);
  });
});

describe('2. Mode-aware tenant theme resolution, custom bg/surface preservation & WCAG contrast', () => {
  it('adapts dob dark custom bg/surface to readable light mode and restores exact dark custom appearance on switch back', () => {
    const dobDark = themeMod.resolveTenantTheme({ theme: DOB_THEME });
    assert.equal(dobDark.defaultMode, 'dark');
    assert.equal(dobDark.mode, 'dark');
    assert.equal(dobDark.isDark, true);
    assert.equal(dobDark.hasCustomBackground, true);
    assert.equal(dobDark.hasCustomSurface, true);
    assert.equal(dobDark.backgroundColor, '#101114');
    assert.equal(dobDark.surfaceColor, '#181a1f');
    assert.equal(dobDark.primaryColor, '#8ed12f');
    assert.equal(dobDark.secondaryColor, '#e03575');
    assert.equal(dobDark.accentColor, '#ffc928');

    // Switch to opposite mode (light) via resolveTenantTheme displayMode AND adaptResolvedTenantTheme
    const dobLightDirect = themeMod.resolveTenantTheme({ theme: DOB_THEME, displayMode: 'light' });
    const dobLightAdapted = themeMod.adaptResolvedTenantTheme(dobDark, 'light');

    for (const dobLight of [dobLightDirect, dobLightAdapted]) {
      assert.equal(dobLight.mode, 'light');
      assert.equal(dobLight.defaultMode, 'dark');
      assert.equal(dobLight.isDark, false);
      assert.equal(dobLight.hasCustomBackground, false);
      assert.equal(dobLight.hasCustomSurface, false);
      assert.equal(dobLight.backgroundColor, '#f8fafc');
      assert.equal(dobLight.surfaceColor, '#ffffff');
      assert.equal(dobLight.textColor, '#09090b');
      assert.equal(dobLight.mutedColor, '#475569');
      assert.equal(dobLight.borderColor, 'rgba(0,0,0,0.12)');
      // Brand colors remain recognizable with accessible contrast foregrounds
      assert.equal(dobLight.primaryColor, '#8ed12f');
      assert.equal(dobLight.primaryFg, '#0f172a');
      assert.equal(dobLight.secondaryColor, '#e03575');
      assert.equal(dobLight.secondaryFg, '#ffffff');
      assert.equal(dobLight.accentColor, '#ffc928');
      assert.equal(dobLight.accentFg, '#0f172a');

      const lightVars = themeMod.tenantThemeCssVars(dobLight);
      assert.equal(lightVars['--tenant-bg'], '#f8fafc');
      assert.equal(lightVars['--tenant-surface'], '#ffffff');
      assert.equal(lightVars['--tenant-text'], '#09090b');
      assert.equal(lightVars['--tenant-primary'], '#8ed12f');
    }

    // Switching back to dark restores dob's exact custom background & surface
    const dobRestored = themeMod.adaptResolvedTenantTheme(dobLightAdapted, 'dark');
    assert.deepEqual(dobRestored, dobDark);
    assert.deepEqual(themeMod.tenantThemeCssVars(dobRestored), themeMod.tenantThemeCssVars(dobDark));
  });

  it('uses custom light bg/surface in light mode, switches to readable dark surfaces in dark mode, and restores exact light values', () => {
    const warmLightConfig = {
      mode: 'light',
      primaryColor: '#6b2d91',
      secondaryColor: '#c4a35a',
      backgroundColor: '#faf6f0',
      surfaceColor: '#fffdf9',
    };
    const lightDefault = themeMod.resolveTenantTheme({ theme: warmLightConfig });
    assert.equal(lightDefault.hasCustomBackground, true);
    assert.equal(lightDefault.hasCustomSurface, true);
    assert.equal(lightDefault.backgroundColor, '#faf6f0');
    assert.equal(lightDefault.surfaceColor, '#fffdf9');

    const darkSwitched = themeMod.adaptResolvedTenantTheme(lightDefault, 'dark');
    assert.equal(darkSwitched.mode, 'dark');
    assert.equal(darkSwitched.isDark, true);
    assert.equal(darkSwitched.hasCustomBackground, false);
    assert.equal(darkSwitched.hasCustomSurface, false);
    assert.equal(darkSwitched.backgroundColor, '#101114');
    assert.equal(darkSwitched.surfaceColor, '#181a1f');
    assert.equal(darkSwitched.textColor, '#f8fafc');
    assert.equal(darkSwitched.primaryColor, '#6b2d91');

    const lightRestored = themeMod.adaptResolvedTenantTheme(darkSwitched, 'light');
    assert.deepEqual(lightRestored, lightDefault);
  });

  it('updates inline --tenant-bg, --tenant-surface and --tenant-text for light-default tenants (asl/saj/rewaq/almahrusa) when switched to dark', () => {
    const almahrusa = themeMod.resolveTenantThemeFromConfig(
      {
        customThemes: [
          { id: 'custom-almahrusa', accentColor: '#6b2d91', badgeBg: '#c4a35a' },
        ],
        occasionPack: { forceId: 'custom-almahrusa' },
      },
      { displayMode: 'dark' }
    );
    const vars = themeMod.tenantThemeCssVars(almahrusa);
    assert.equal(almahrusa.mode, 'dark');
    assert.equal(almahrusa.isDark, true);
    assert.equal(vars['--tenant-bg'], '#101114');
    assert.equal(vars['--tenant-surface'], '#181a1f');
    assert.equal(vars['--tenant-text'], '#f8fafc');
    assert.equal(vars['--tenant-muted'], '#94a3b8');
    assert.equal(vars['--tenant-border'], 'rgba(255,255,255,0.1)');
    assert.equal(vars['--tenant-primary'], '#6b2d91');
    assert.equal(vars['--tenant-secondary'], '#c4a35a');
  });

  it('ensures WCAG AA readable accents and text contrast in both light and dark modes', () => {
    for (const hex of ['#8ed12f', '#e03575', '#ffc928', '#6b2d91', '#c4a35a', '#f37f0d']) {
      const onWhite = themeMod.readableAccentOnSurface(hex, '#ffffff');
      const onLightBg = themeMod.readableAccentOnSurface(hex, '#f8fafc');
      const onDarkSurface = themeMod.readableAccentOnSurface(hex, '#181a1f');
      const onDarkBg = themeMod.readableAccentOnSurface(hex, '#101114');

      assert.ok(themeMod.contrastRatio(onWhite, '#ffffff') >= 4.5, `${hex} on white: ${onWhite}`);
      assert.ok(themeMod.contrastRatio(onLightBg, '#f8fafc') >= 4.5, `${hex} on light bg: ${onLightBg}`);
      assert.ok(themeMod.contrastRatio(onDarkSurface, '#181a1f') >= 4.5, `${hex} on dark surface: ${onDarkSurface}`);
      assert.ok(themeMod.contrastRatio(onDarkBg, '#101114') >= 4.5, `${hex} on dark bg: ${onDarkBg}`);
    }

    const dobDark = themeMod.resolveTenantTheme({ theme: DOB_THEME, displayMode: 'dark' });
    const dobLight = themeMod.resolveTenantTheme({ theme: DOB_THEME, displayMode: 'light' });
    assert.ok(themeMod.contrastRatio(dobDark.textColor, dobDark.backgroundColor) >= 15);
    assert.ok(themeMod.contrastRatio(dobDark.textColor, dobDark.surfaceColor) >= 15);
    assert.ok(themeMod.contrastRatio(dobLight.textColor, dobLight.backgroundColor) >= 15);
    assert.ok(themeMod.contrastRatio(dobLight.textColor, dobLight.surfaceColor) >= 15);
  });
});

describe('3. Interactive toggle flow: first click, persistence across reloads, labels, dark-disabled & hydration safety', () => {
  it('dob first visit displays dark with Sun / Enable Light Theme, switches to light on VERY FIRST CLICK, persists on reload, and toggles back to dark', () => {
    const env = createFakeDomEnv({ stored: null, defaultScheme: 'dark', darkEnabled: true });
    const dobSurface = { defaultScheme: 'dark', darkEnabled: true, active: true };

    const session1 = createInteractiveColorSchemeHarness({
      env,
      initialDefaultScheme: 'dark',
      initialDarkEnabled: true,
      locale: 'en',
    });

    // First visit: dark displayed, Sun icon, label offers Light Theme, nothing written to localStorage
    const firstVisit = session1.renderAndSettle(dobSurface);
    assert.equal(firstVisit.ctx.scheme, 'dark');
    assert.equal(firstVisit.effectiveFromHook, 'dark');
    assert.equal(env.attrs.get('data-scheme'), 'dark');
    assert.equal(env.attrs.has(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), false);
    assert.equal(env.storage.has(colorSchemeMod.COLOR_SCHEME_KEY), false);
    assert.equal(firstVisit.toggleProps['aria-label'], 'Enable Light Theme');
    assert.ok(firstVisit.html.includes('data-icon="Sun"'));

    // VERY FIRST CLICK: switches immediately to light and persists in localStorage
    withDomEnv(env, () => firstVisit.toggleProps.onClick());
    const afterClick1 = session1.renderAndSettle(dobSurface);
    assert.equal(afterClick1.ctx.scheme, 'light');
    assert.equal(afterClick1.effectiveFromHook, 'light');
    assert.equal(env.attrs.get('data-scheme'), 'light');
    assert.equal(env.attrs.get(colorSchemeMod.COLOR_SCHEME_EXPLICIT_ATTR), 'true');
    assert.equal(env.storage.get(colorSchemeMod.COLOR_SCHEME_KEY), 'light');
    assert.equal(afterClick1.toggleProps['aria-label'], 'Enable Dark Theme');
    assert.ok(afterClick1.html.includes('data-icon="Moon"'));

    // Simulate reload / navigation to another dob page with same localStorage
    const session2 = createInteractiveColorSchemeHarness({
      env,
      initialDefaultScheme: 'dark',
      initialDarkEnabled: true,
      locale: 'en',
    });
    // Hydration pass 1 matches SSR default ('dark') before layout effect -> zero hydration mismatch!
    const hydrationPass = session2.renderInitialPassOnly(dobSurface);
    assert.equal(hydrationPass.ctx.scheme, 'dark');
    assert.equal(hydrationPass.effectiveFromHook, 'dark');

    // Settled after mount layout effect: immediately reflects persisted 'light' preference
    const afterReload = session2.renderAndSettle(dobSurface);
    assert.equal(afterReload.ctx.scheme, 'light');
    assert.equal(afterReload.effectiveFromHook, 'light');
    assert.equal(env.attrs.get('data-scheme'), 'light');
    assert.equal(afterReload.toggleProps['aria-label'], 'Enable Dark Theme');
    assert.ok(afterReload.html.includes('data-icon="Moon"'));

    // Second click switches back to dark and persists 'dark'
    withDomEnv(env, () => afterReload.toggleProps.onClick());
    const afterClick2 = session2.renderAndSettle(dobSurface);
    assert.equal(afterClick2.ctx.scheme, 'dark');
    assert.equal(afterClick2.effectiveFromHook, 'dark');
    assert.equal(env.attrs.get('data-scheme'), 'dark');
    assert.equal(env.storage.get(colorSchemeMod.COLOR_SCHEME_KEY), 'dark');
    assert.equal(afterClick2.toggleProps['aria-label'], 'Enable Light Theme');
    assert.ok(afterClick2.html.includes('data-icon="Sun"'));
  });

  it('preserves darkModeEnabled=false (forces light, hides toggle, does not clobber stored preference)', () => {
    const env = createFakeDomEnv({ stored: 'dark', defaultScheme: 'dark', darkEnabled: false });
    const session = createInteractiveColorSchemeHarness({
      env,
      initialDefaultScheme: 'light',
      initialDarkEnabled: false,
      locale: 'ar',
    });

    const rendered = session.renderAndSettle({
      defaultScheme: 'dark',
      darkEnabled: false,
      active: true,
    });
    assert.equal(rendered.ctx.darkEnabled, false);
    assert.equal(rendered.ctx.scheme, 'light');
    assert.equal(rendered.effectiveFromHook, 'light');
    assert.equal(rendered.toggleProps, null);
    assert.equal(rendered.html, '');
    assert.equal(env.attrs.get('data-scheme'), 'light');
    assert.equal(env.storage.get(colorSchemeMod.COLOR_SCHEME_KEY), 'dark');
  });

  it('restores platform light default when navigating away from a dark tenant without clicking toggle', () => {
    const env = createFakeDomEnv({ stored: null, defaultScheme: 'light', darkEnabled: true });
    const session = createInteractiveColorSchemeHarness({
      env,
      initialDefaultScheme: 'light',
      initialDarkEnabled: true,
      locale: 'ar',
    });

    // Visit dob storefront without toggling
    const onDob = session.renderAndSettle({ defaultScheme: 'dark', darkEnabled: true, active: true });
    assert.equal(onDob.ctx.scheme, 'dark');
    assert.equal(env.attrs.get('data-scheme'), 'dark');
    assert.equal(env.storage.has(colorSchemeMod.COLOR_SCHEME_KEY), false);

    // Navigate back to platform page (surface unmounts / inactive)
    const onPlatform = session.renderAndSettle({ defaultScheme: 'dark', darkEnabled: true, active: false });
    assert.equal(onPlatform.ctx.scheme, 'light');
    assert.equal(env.attrs.get('data-scheme'), 'light');
  });
});

describe('4. All public storefront surfaces, routing header & CSS rules', () => {
  it('extractStorefrontThemeSlug targets public storefront/booking routes only and ignores platform/admin/dashboard', () => {
    // Bound host (e.g. dob.mken.live)
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/', new URLSearchParams(), 'dob'), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/services', new URLSearchParams(), 'dob'), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/services/svc-1', new URLSearchParams(), 'dob'), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book', new URLSearchParams(), 'dob'), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/admin', new URLSearchParams(), 'dob'), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/admin/settings', new URLSearchParams(), 'dob'), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/staff', new URLSearchParams(), 'dob'), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/dashboard', new URLSearchParams(), 'dob'), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/login', new URLSearchParams(), 'dob'), null);

    // Platform / Vercel preview host (no bound tenant)
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/subscriber/dob', new URLSearchParams(), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/subscriber/dob/services/svc-1', new URLSearchParams(), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/store/dob', new URLSearchParams(), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book', new URLSearchParams('tenant=dob'), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book/dob', new URLSearchParams(), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book/calendar', new URLSearchParams('tenant=dob'), null), 'dob');
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/', new URLSearchParams(), null), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/dashboard', new URLSearchParams(), null), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/admin/settings', new URLSearchParams(), null), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/pricing', new URLSearchParams(), null), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book', new URLSearchParams(), null), null);
    assert.equal(tenantRoutingMod.extractStorefrontThemeSlug('/book/calendar', new URLSearchParams(), null), null);
  });

  it('StorefrontThemeScope, BookingUnavailableView, and ServiceDetailView adapt cleanly to both light and dark modes', () => {
    const dobDark = themeMod.resolveTenantTheme({ theme: DOB_THEME });
    const translator = i18n.createTranslator('en');

    for (const mode of ['dark', 'light']) {
      const ctxStub = {
        useStorefrontColorSchemeSync: () => mode,
      };
      const { StorefrontThemeScope } = loadTs(
        'mkn-theme/src/components/storefront/StorefrontThemeScope.tsx',
        { '@/context/ColorSchemeContext': ctxStub },
        new Map()
      );
      const scopeHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(StorefrontThemeScope, { theme: dobDark, darkModeEnabled: true, headerBar: true }, 'Header')
      );
      assert.ok(scopeHtml.includes(`data-storefront-theme="${mode}"`));
      if (mode === 'light') {
        assert.ok(scopeHtml.includes('--tenant-bg:#f8fafc'));
        assert.ok(scopeHtml.includes('--tenant-surface:#ffffff'));
        assert.equal(scopeHtml.includes('data-storefront-custom-bg="true"'), false);
        assert.equal(scopeHtml.includes('--tenant-bg:#101114'), false);
      } else {
        assert.ok(scopeHtml.includes('--tenant-bg:#101114'));
        assert.ok(scopeHtml.includes('--tenant-surface:#181a1f'));
        assert.ok(scopeHtml.includes('data-storefront-custom-bg="true"'));
      }

      const { BookingUnavailableView } = loadTs(
        'mkn-theme/src/components/storefront/BookingUnavailableView.tsx',
        {
          'next/link': nextLinkStub,
          'lucide-react': iconProxy,
          '@/components/PlatformMark': { BrandCutout: () => null },
          '@/components/social/NeonSocialIcons': { WhatsappCta: () => null },
          '@/context/LanguageContext': { useLanguage: () => ({ locale: 'en', t: translator }) },
          '@/context/ColorSchemeContext': ctxStub,
        },
        new Map()
      );
      const unavailHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(BookingUnavailableView, {
          tenantSlug: 'dob',
          tenantName: 'DOB Studio',
          tenantHome: '/subscriber/dob',
          theme: dobDark,
        })
      );
      assert.ok(unavailHtml.includes(`data-storefront-theme="${mode}"`));
      assert.ok(unavailHtml.includes(mode === 'light' ? '--tenant-bg:#f8fafc' : '--tenant-bg:#101114'));

      const { ServiceDetailView } = loadTs(
        'mkn-theme/src/components/storefront/ServiceDetailView.tsx',
        {
          'next/link': nextLinkStub,
          'lucide-react': iconProxy,
          '@/context/ColorSchemeContext': ctxStub,
        },
        new Map()
      );
      const svcHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(ServiceDetailView, {
          resolvedTheme: dobDark,
          darkModeEnabled: true,
          canonicalBase: 'https://dob.mken.live',
          bookUrl: 'https://dob.mken.live/book?service=s1',
          waInquiryUrl: '',
          bookingEnabled: true,
          showLocation: true,
          isHighQuality: true,
          clientName: 'DOB Studio',
          clientTagline: 'Creative',
          clientLocation: 'Riyadh',
          service: { name: 'Branding', price: '500 SAR', badge: 'Featured', features: ['Logo'] },
          labels: {
            services: 'Services',
            previewOnly: 'Preview',
            noImage: 'No image',
            priceLabel: 'Price',
            priceOnRequest: 'On request',
            vatNote: 'Incl. VAT',
            detailsHeading: 'Details',
            bookNow: 'Book now',
            whatsappInquiry: 'WhatsApp',
            featuresHeading: 'Features',
            providerLabel: 'Provider',
            allServices: 'All services',
            complianceNote: 'Compliant',
            rightsReserved: 'All rights reserved',
          },
        })
      );
      assert.ok(svcHtml.includes(`data-storefront-theme="${mode}"`));
      assert.ok(svcHtml.includes(mode === 'light' ? '--tenant-bg:#f8fafc' : '--tenant-bg:#101114'));
      assert.equal(svcHtml.includes('bg-slate-950'), false);
    }
  });

  it('globals.css prevents SSR dark wrapper from overriding explicit light preference before hydration', () => {
    const css = read('mkn-theme/src/app/globals.css');
    assert.ok(css.includes('html:not([data-scheme-explicit="true"][data-scheme="light"]) [data-storefront-theme="dark"]'));
    assert.ok(css.includes('html[data-scheme-explicit="true"][data-scheme="light"] [data-storefront-theme="dark"]'));
    assert.ok(css.includes('html[data-scheme-explicit="true"][data-scheme="dark"] [data-storefront-theme="light"][data-storefront-custom-bg="true"]'));
    assert.ok(css.includes('html[data-scheme-explicit="true"][data-scheme="dark"] [data-storefront-theme="light"][data-storefront-custom-surface="true"]'));
  });

  it('loading states and booking routes avoid hardcoded bg-slate-950 and wire storefront theme sync', () => {
    const semanticFiles = [
      'mkn-theme/src/app/subscriber/[slug]/loading.tsx',
      'mkn-theme/src/app/subscriber/[slug]/error.tsx',
      'mkn-theme/src/app/subscriber/[slug]/not-found.tsx',
      'mkn-theme/src/app/book/[tenant]/page.tsx',
      'mkn-theme/src/app/book/[tenant]/TenantDirectReferralClient.tsx',
      'mkn-theme/src/app/book/calendar/page.tsx',
      'mkn-theme/src/app/book/manage/page.tsx',
      'mkn-theme/src/app/book/[tenant]/calendar/page.tsx',
      'mkn-theme/src/app/book/[tenant]/[resource]/page.tsx',
      'mkn-theme/src/app/book/[tenant]/availability/[resource]/page.tsx',
    ];
    for (const rel of semanticFiles) {
      const src = read(rel);
      assert.equal(src.includes('bg-slate-950'), false, `${rel} must not hardcode bg-slate-950`);
    }

    assert.ok(read('mkn-theme/src/app/book/layout.tsx').includes('ColorSchemeToggle'));
    assert.ok(read('mkn-theme/src/app/book/layout.tsx').includes('StorefrontThemeScope'));
    assert.ok(read('mkn-theme/src/app/book/BookAppointmentClient.tsx').includes('useStorefrontColorSchemeSync'));
    assert.ok(read('mkn-theme/src/components/storefront/StorefrontFrame.tsx').includes('useStorefrontColorSchemeSync'));
    assert.ok(read('mkn-theme/src/app/layout.tsx').includes('buildColorSchemeInitScript'));
    assert.ok(read('mkn-theme/src/proxy.ts').includes('STOREFRONT_SLUG_HEADER'));
  });
});
