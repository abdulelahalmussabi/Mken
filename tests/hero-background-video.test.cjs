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
      const candidates = [base, base + '.ts', base + '.tsx', base + '.js', base + '.json'];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error('missing module ' + id);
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

function loadHeroMedia() {
  return loadTs('mkn-theme/src/components/storefront/HeroMedia.tsx', {
    'next/image': {
      __esModule: true,
      default: function MockNextImage(props) {
        const { priority: _p, fetchPriority: _fp, ...rest } = props;
        return React.createElement('img', rest);
      },
    },
    'lucide-react': {
      ImageOff: () => React.createElement('span', { 'data-icon': 'image-off' }),
    },
  });
}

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
      'lucide-react': {
        ImageOff: () => React.createElement('span', { 'data-icon': 'image-off' }),
      },
    }
  );

  stateIdx = 0;
  snapIdx = 0;
  refIdx = 0;
  effects.length = 0;
  subscriptions.length = 0;
  let tree = MountedHeroMedia(props);
  const initialHtml = tree ? ReactDOMServer.renderToStaticMarkup(tree) : '';

  for (const effect of effects.splice(0)) {
    effect();
  }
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
    effects.length = 0;
    subscriptions.length = 0;
    tree = MountedHeroMedia(props);
  }
  const mountedHtml = tree ? ReactDOMServer.renderToStaticMarkup(tree) : '';
  return { initialHtml, mountedHtml };
}

function loadPagesMod() {
  return loadTs('mkn-theme/src/lib/mken/pages.ts', {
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
}

function withMockBrowserEnv({ matchMedia, connection }, fn) {
  const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    if (matchMedia !== undefined) {
      Object.defineProperty(globalThis, 'window', {
        value: { matchMedia },
        configurable: true,
        writable: true,
      });
    }
    if (connection !== undefined) {
      Object.defineProperty(globalThis, 'navigator', {
        value: { connection },
        configurable: true,
        writable: true,
      });
    }
    return fn();
  } finally {
    if (prevWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', prevWindowDescriptor);
    } else {
      delete globalThis.window;
    }
    if (prevNavDescriptor) {
      Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
}

async function run() {
  console.log('====================================================');
  console.log('🧪 Hero Background Video & Pages Validation Tests');
  console.log('====================================================\n');

  const {
    HeroMedia,
    shouldSkipHeroVideo,
    DEFAULT_HERO_VIDEO_URL,
    DEFAULT_HERO_VIDEO_MOBILE_URL,
    DEFAULT_HERO_POSTER_URL,
    DEFAULT_HERO_POSTER_MOBILE_URL,
  } = loadHeroMedia();
  const pagesMod = loadPagesMod();

  assert.strictEqual(
    DEFAULT_HERO_VIDEO_URL,
    'https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-horizontal.mp4'
  );
  assert.strictEqual(
    DEFAULT_HERO_VIDEO_MOBILE_URL,
    'https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-vertical.mp4'
  );
  assert.strictEqual(
    DEFAULT_HERO_POSTER_URL,
    'https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-horizontal-poster.jpg'
  );
  assert.strictEqual(
    DEFAULT_HERO_POSTER_MOBILE_URL,
    'https://pub-7c4c04665a214cb6abae79133f064cdb.r2.dev/videos/default-hero-vertical-poster.jpg'
  );

  // 1. Direct mp4 video renders autoplay muted loop playsinline + poster + mobile source, no controls, fixed aspect wrapper
  const videoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: '/almahrusa/hero.mp4',
      heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(videoHtml.includes('aspect-[16/10]'), 'Wrapper must reserve space with a fixed aspect ratio');
  assert.ok(videoHtml.includes('<video'), 'Must render <video> when heroVideoUrl is a direct video');
  assert.ok(/\bautoPlay\b|autoplay=""/i.test(videoHtml), 'Video must have autoplay');
  assert.ok(/muted=""/i.test(videoHtml), 'Video must be muted');
  assert.ok(/loop=""/i.test(videoHtml), 'Video must loop');
  assert.ok(/playsinline=""/i.test(videoHtml), 'Video must have playsinline');
  assert.ok(videoHtml.includes('preload="metadata"'), 'Video must use preload="metadata"');
  assert.ok(videoHtml.includes('poster="/almahrusa/hero-poster.jpg"'), 'Video must use heroPosterUrl as poster');
  assert.ok(videoHtml.includes('aria-hidden="true"'), 'Video must have aria-hidden="true"');
  assert.ok(videoHtml.includes('w-full h-64 object-cover rounded-2xl'), 'Video must match SizedHeroImage classes');
  assert.strictEqual(/\bcontrols\b/i.test(videoHtml), false, 'Video must NOT have controls');
  assert.strictEqual(
    videoHtml.includes('src="/almahrusa/hero-mobile.mp4"'),
    false,
    'Desktop/SSR render must NOT mount the mobile <source> (prevents mobile errors from hiding desktop video)'
  );
  assert.ok(
    videoHtml.includes('src="/almahrusa/hero.mp4"') && videoHtml.includes('type="video/mp4"'),
    'Must render primary mp4 <source>'
  );
  const mobileVideoRender = withMockBrowserEnv(
    {
      matchMedia: (q) => ({ matches: q === '(max-width: 767px)' }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
        heroPosterUrl: '/almahrusa/hero-poster.jpg',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.ok(
    mobileVideoRender.mountedHtml.includes('src="/almahrusa/hero-mobile.mp4"'),
    'Mobile viewport after mount must render mobile <source>'
  );
  assert.strictEqual(
    mobileVideoRender.mountedHtml.includes('src="/almahrusa/hero.mp4"'),
    false,
    'Mobile viewport must render only one <source> (the mobile source)'
  );
  assert.strictEqual(
    videoHtml.includes(DEFAULT_HERO_VIDEO_URL) || videoHtml.includes(DEFAULT_HERO_VIDEO_MOBILE_URL),
    false,
    'Merchant video must NOT render default hero videos'
  );
  console.log('✅ 1. Direct mp4 hero video renders autoplay muted loop playsinline + poster + mobile source without controls');

  // 2. Poster falls back to storeInfo.heroImage and supports webm without empty mobile source or default video
  const webmHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: 'https://cdn.example.com/hero.webm',
      heroPosterUrl: '',
      heroVideoMobileUrl: '',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(webmHtml.includes('poster="/almahrusa/hero.web.jpg"'), 'Poster must fall back to storeInfo.heroImage');
  assert.ok(webmHtml.includes('type="video/webm"'), 'WebM source must set type="video/webm"');
  assert.strictEqual(webmHtml.includes('max-width: 767px'), false, 'Empty mobile URL must not emit a mobile <source>');
  assert.strictEqual(
    webmHtml.includes('/videos/default-hero-'),
    false,
    'Merchant video set must NOT render any default hero asset'
  );
  console.log('✅ 2. Poster fallback to heroImage and webm source passed (no default video)');

  // 3. Merchant image only -> image renders, default video does NOT
  const fallbackHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: '',
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.strictEqual(fallbackHtml.includes('<video'), false, 'Must not render <video> when merchant has heroImage and no heroVideoUrl');
  assert.strictEqual(fallbackHtml.includes('<iframe'), false, 'Must not render <iframe> when heroVideoUrl is empty');
  assert.strictEqual(
    fallbackHtml.includes('/videos/default-hero-'),
    false,
    'Merchant image only must NOT render default hero video or poster'
  );
  assert.ok(fallbackHtml.includes('<img') && fallbackHtml.includes('src="/almahrusa/hero.web.jpg"'), 'Must render heroImage fallback');
  assert.ok(fallbackHtml.includes('w-full h-64 object-cover rounded-2xl'), 'Fallback image must keep SizedHeroImage classes');
  console.log('✅ 3. Merchant image only renders image without default hero video');

  // 3b. No merchant video and no merchant image -> default horizontal + vertical videos render with media="(max-width: 767px)"
  const defaultHeroHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: '',
      heroVideoMobileUrl: '',
      heroPosterUrl: '',
      heroImage: '',
      alt: 'متجر جديد',
    })
  );
  assert.ok(defaultHeroHtml.includes('<video'), 'Must render <video> when merchant has no hero video and no hero image');
  assert.ok(defaultHeroHtml.includes('aspect-[16/10]'), 'Default video must keep fixed aspect wrapper');
  assert.ok(/\bautoPlay\b|autoplay=""/i.test(defaultHeroHtml), 'Default video must have autoplay');
  assert.ok(/muted=""/i.test(defaultHeroHtml), 'Default video must be muted');
  assert.ok(/loop=""/i.test(defaultHeroHtml), 'Default video must loop');
  assert.ok(/playsinline=""/i.test(defaultHeroHtml), 'Default video must have playsinline');
  assert.ok(defaultHeroHtml.includes('preload="metadata"'), 'Default video must use preload="metadata"');
  assert.ok(defaultHeroHtml.includes('aria-hidden="true"'), 'Default video must have aria-hidden="true"');
  assert.strictEqual(/\bcontrols\b/i.test(defaultHeroHtml), false, 'Default video must NOT have controls');
  assert.ok(
    defaultHeroHtml.includes(`src="${DEFAULT_HERO_VIDEO_URL}"`),
    'Default hero must render default horizontal video source on desktop/SSR'
  );
  assert.strictEqual(
    defaultHeroHtml.includes(`src="${DEFAULT_HERO_VIDEO_MOBILE_URL}"`),
    false,
    'Default hero on desktop/SSR must NOT mount the vertical mobile video source'
  );
  assert.ok(
    defaultHeroHtml.includes(`poster="${DEFAULT_HERO_POSTER_URL}"`),
    'Default hero must use horizontal default poster on initial SSR/desktop render'
  );

  const defaultMobilePlay = withMockBrowserEnv(
    {
      matchMedia: (q) => ({ matches: q === '(max-width: 767px)' }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        heroVideoUrl: '',
        heroVideoMobileUrl: '',
        heroPosterUrl: '',
        heroImage: '',
        alt: 'متجر جديد',
      })
  );
  assert.ok(
    defaultMobilePlay.mountedHtml.includes(`src="${DEFAULT_HERO_VIDEO_MOBILE_URL}"`),
    'Default hero on mobile viewport must render vertical video source'
  );
  assert.strictEqual(
    defaultMobilePlay.mountedHtml.includes(`src="${DEFAULT_HERO_VIDEO_URL}"`),
    false,
    'Default hero on mobile viewport must render only the vertical video source'
  );
  assert.ok(
    defaultMobilePlay.mountedHtml.includes(`poster="${DEFAULT_HERO_POSTER_MOBILE_URL}"`),
    'Default hero on mobile viewport must use vertical default poster'
  );

  // 3c. Default hero on mobile viewport + reduced-motion falls back to vertical default poster
  const defaultMobileReduced = withMockBrowserEnv(
    {
      matchMedia: (q) => ({
        matches: q === '(max-width: 767px)' || q === '(prefers-reduced-motion: reduce)',
      }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        heroVideoUrl: '',
        heroVideoMobileUrl: '',
        heroPosterUrl: '',
        heroImage: '',
        alt: 'متجر جديد',
      })
  );
  assert.strictEqual(
    defaultMobileReduced.mountedHtml.includes('<video'),
    false,
    'Default hero with reduced-motion must NOT render <video> after mount'
  );
  assert.ok(
    defaultMobileReduced.mountedHtml.includes(`src="${DEFAULT_HERO_POSTER_MOBILE_URL}"`),
    'Default hero on mobile viewport with reduced-motion must render vertical default poster'
  );
  console.log('✅ 3b. No merchant video/image renders default horizontal + vertical videos with mobile media query and matching default poster');

  // 4. YouTube URL keeps iframe behavior unchanged
  const ytHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(ytHtml.includes('<iframe'), 'YouTube URL must render <iframe>');
  assert.ok(ytHtml.includes('src="https://www.youtube.com/embed/dQw4w9WgXcQ"'), 'YouTube iframe must embed video ID');
  assert.strictEqual(ytHtml.includes('<video'), false, 'YouTube URL must not render <video>');

  const ytShortHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroVideoUrl: 'https://youtu.be/abc123XYZ',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(ytShortHtml.includes('src="https://www.youtube.com/embed/abc123XYZ"'), 'youtu.be URL must embed video ID');
  console.log('✅ 4. YouTube URLs still render iframe unchanged');

  // 5. prefers-reduced-motion: reduce -> hydration-safe initial render, then poster/image only after mount effect
  assert.strictEqual(
    shouldSkipHeroVideo({
      matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }),
      connection: { saveData: false },
    }),
    true
  );
  const reducedMotionRender = withMockBrowserEnv(
    {
      matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroPosterUrl: '/almahrusa/hero-poster.jpg',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.strictEqual(
    reducedMotionRender.initialHtml.includes('<video'),
    true,
    'initial SSR/hydration render must stay deterministic (<video>)'
  );
  assert.strictEqual(
    reducedMotionRender.mountedHtml.includes('<video'),
    false,
    'reduced-motion must NOT render <video> after mount'
  );
  assert.ok(
    reducedMotionRender.mountedHtml.includes('<img') &&
      reducedMotionRender.mountedHtml.includes('src="/almahrusa/hero-poster.jpg"'),
    'reduced-motion must render poster image after mount'
  );
  console.log('✅ 5. prefers-reduced-motion: reduce shows poster only after mount without hydration mismatch');

  // 6. Save-Data (navigator.connection.saveData === true) -> poster/image only after mount effect
  assert.strictEqual(
    shouldSkipHeroVideo({
      matchMedia: () => ({ matches: false }),
      connection: { saveData: true },
    }),
    true
  );
  const saveDataRender = withMockBrowserEnv(
    {
      matchMedia: () => ({ matches: false }),
      connection: { saveData: true },
    },
    () =>
      renderHeroAfterMount({
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroPosterUrl: '',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.strictEqual(
    saveDataRender.mountedHtml.includes('<video'),
    false,
    'Save-Data must NOT render <video> after mount'
  );
  assert.ok(
    saveDataRender.mountedHtml.includes('<img') &&
      saveDataRender.mountedHtml.includes('src="/almahrusa/hero.web.jpg"'),
    'Save-Data must render heroImage poster fallback after mount'
  );
  console.log('✅ 6. Save-Data shows poster only after mount without hydration mismatch');

  // 7. Admin validation & pagesFromConfig clipping
  assert.strictEqual(
    pagesMod.validatePages({
      home: {
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroPosterUrl: '/almahrusa/hero.web.jpg',
        heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
      },
    }),
    null,
    'Admin validation must accept same-origin /almahrusa/... paths'
  );
  assert.strictEqual(
    pagesMod.validatePages({
      home: {
        heroVideoUrl: 'https://cdn.example.com/hero.mp4',
        heroPosterUrl: 'https://cdn.example.com/poster.jpg',
        heroVideoMobileUrl: 'https://cdn.example.com/hero-mobile.mp4',
      },
    }),
    null,
    'Admin validation must accept https:// URLs'
  );
  assert.strictEqual(
    pagesMod.validatePages({
      home: {
        heroVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      },
    }),
    null,
    'Admin validation must accept https:// YouTube URLs'
  );
  assert.strictEqual(
    pagesMod.validatePages({
      home: { heroVideoUrl: '', heroPosterUrl: '', heroVideoMobileUrl: '' },
    }),
    null,
    'Admin validation must accept empty optional fields'
  );

  for (const badUrl of ['javascript:alert(1)', 'http://insecure.example/a.mp4', '//evil.example/a.mp4', 'almahrusa/hero.mp4']) {
    assert.ok(
      typeof pagesMod.validatePages({ home: { heroVideoUrl: badUrl } }) === 'string',
      `heroVideoUrl must reject ${badUrl}`
    );
    assert.ok(
      typeof pagesMod.validatePages({ home: { heroPosterUrl: badUrl } }) === 'string',
      `heroPosterUrl must reject ${badUrl}`
    );
    assert.ok(
      typeof pagesMod.validatePages({ home: { heroVideoMobileUrl: badUrl } }) === 'string',
      `heroVideoMobileUrl must reject ${badUrl}`
    );
  }

  const longPath = '/almahrusa/' + 'a'.repeat(600) + '.mp4';
  const parsed = pagesMod.pagesFromConfig({
    pages: {
      home: {
        heroVideoUrl: longPath,
        heroPosterUrl: longPath,
        heroVideoMobileUrl: longPath,
      },
    },
  });
  assert.strictEqual(parsed.home.heroVideoUrl.length, 500, 'heroVideoUrl must clip to 500 chars');
  assert.strictEqual(parsed.home.heroPosterUrl.length, 500, 'heroPosterUrl must clip to 500 chars');
  assert.strictEqual(parsed.home.heroVideoMobileUrl.length, 500, 'heroVideoMobileUrl must clip to 500 chars');
  console.log('✅ 7. Admin validation (same-origin "/" & https://) and 500-char clipping passed');

  // 8. Admin UI & Storefront wiring checks
  const adminSrc = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/app/admin/interface/pages/page.tsx'),
    'utf8'
  );
  assert.ok(adminSrc.includes('صورة غلاف الفيديو'), 'Admin form must include poster field label');
  assert.ok(adminSrc.includes('فيديو الجوال'), 'Admin form must include mobile video field label');
  assert.ok(adminSrc.includes('heroPosterUrl') && adminSrc.includes('heroVideoMobileUrl'), 'Admin form must wire heroPosterUrl and heroVideoMobileUrl');

  const storefrontSrc = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/app/subscriber/[slug]/page.tsx'),
    'utf8'
  );
  assert.ok(storefrontSrc.includes('<HeroMedia'), 'Storefront hero must render HeroMedia');
  assert.ok(storefrontSrc.includes('heroPosterUrl={pages.home.heroPosterUrl}'));
  assert.ok(storefrontSrc.includes('heroVideoMobileUrl={pages.home.heroVideoMobileUrl}'));
  console.log('✅ 8. Admin form fields and storefront HeroMedia wiring verified');

  // 9. heroStyle normalization: only the exact string "fullbleed" opts in
  assert.strictEqual(pagesMod.pagesFromConfig({}).home.heroStyle, 'card', 'missing pages defaults to card');
  assert.strictEqual(pagesMod.pagesFromConfig({ pages: {} }).home.heroStyle, 'card');
  assert.strictEqual(pagesMod.pagesFromConfig({ pages: { home: {} } }).home.heroStyle, 'card');
  assert.strictEqual(
    pagesMod.pagesFromConfig({ pages: { home: { heroStyle: 'card' } } }).home.heroStyle,
    'card'
  );
  assert.strictEqual(
    pagesMod.pagesFromConfig({ pages: { home: { heroStyle: 'fullbleed' } } }).home.heroStyle,
    'fullbleed'
  );
  for (const bad of [undefined, null, '', 'Fullbleed', 'FULLBLEED', 'bleed', ' fullbleed', 1, true, false, {}, []]) {
    assert.strictEqual(
      pagesMod.pagesFromConfig({ pages: { home: { heroStyle: bad } } }).home.heroStyle,
      'card',
      `heroStyle ${JSON.stringify(bad)} must normalize to card`
    );
  }
  const merged = pagesMod.mergePages({}, { home: { heroStyle: 'fullbleed' } });
  assert.strictEqual(merged.pages.home.heroStyle, 'fullbleed', 'mergePages must keep a valid fullbleed style');
  const mergedInvalid = pagesMod.mergePages(
    { pages: { home: { heroStyle: 'fullbleed' } } },
    { home: { heroStyle: 'nope' } }
  );
  assert.strictEqual(mergedInvalid.pages.home.heroStyle, 'card', 'invalid heroStyle must normalize back to card');
  console.log('✅ 9. heroStyle normalization defaults to card unless the value is exactly "fullbleed"');

  // 10. validatePages rejects a provided heroStyle that is not card or fullbleed
  assert.strictEqual(pagesMod.validatePages({}), null);
  assert.strictEqual(pagesMod.validatePages({ home: {} }), null);
  assert.strictEqual(pagesMod.validatePages({ home: { heroStyle: 'card' } }), null);
  assert.strictEqual(pagesMod.validatePages({ home: { heroStyle: 'fullbleed' } }), null);
  assert.strictEqual(pagesMod.validatePages({ home: { ctaLabel: 'احجز' } }), null);
  for (const bad of ['', 'Fullbleed', 'bleed', ' fullbleed', 1, true, null, undefined]) {
    assert.strictEqual(
      pagesMod.validatePages({ home: { heroStyle: bad } }),
      'نمط الواجهة غير صالح',
      `provided heroStyle ${JSON.stringify(bad)} must be rejected`
    );
  }
  console.log('✅ 10. validatePages accepts card/fullbleed and rejects any other provided heroStyle');

  // 11. full-bleed variant fills the parent; default card layout is unchanged
  const cardExplicit = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'card',
      heroVideoUrl: '/almahrusa/hero.mp4',
      heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(cardExplicit.includes('aspect-[16/10]'), 'explicit card variant keeps the fixed aspect wrapper');
  assert.ok(cardExplicit.includes('w-full h-64 object-cover rounded-2xl'), 'explicit card variant keeps card video classes');
  assert.strictEqual(cardExplicit.includes('absolute inset-0'), false, 'card variant must not use full-bleed positioning');

  const bleedVideo = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'fullbleed',
      heroVideoUrl: '/almahrusa/hero.mp4',
      heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(bleedVideo.includes('<video'), 'fullbleed direct video must render <video>');
  assert.ok(/\bautoPlay\b|autoplay=""/i.test(bleedVideo), 'fullbleed video must autoplay');
  assert.ok(/muted=""/i.test(bleedVideo) && /loop=""/i.test(bleedVideo) && /playsinline=""/i.test(bleedVideo));
  assert.ok(bleedVideo.includes('poster="/almahrusa/hero-poster.jpg"'));
  assert.ok(
    bleedVideo.includes('src="/almahrusa/hero.mp4"') && !bleedVideo.includes('src="/almahrusa/hero-mobile.mp4"'),
    'fullbleed on desktop/SSR must render only the desktop source'
  );
  const bleedMobileVideo = withMockBrowserEnv(
    {
      matchMedia: (q) => ({ matches: q === '(max-width: 767px)' }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        variant: 'fullbleed',
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroVideoMobileUrl: '/almahrusa/hero-mobile.mp4',
        heroPosterUrl: '/almahrusa/hero-poster.jpg',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.ok(
    bleedMobileVideo.mountedHtml.includes('src="/almahrusa/hero-mobile.mp4"') &&
      !bleedMobileVideo.mountedHtml.includes('src="/almahrusa/hero.mp4"'),
    'fullbleed on mobile viewport must render only the mobile source'
  );
  assert.ok(bleedVideo.includes('absolute inset-0 w-full h-full object-cover'), 'fullbleed media must fill the parent');
  assert.strictEqual(bleedVideo.includes('h-64'), false, 'fullbleed video must not use the card height');
  assert.strictEqual(bleedVideo.includes('rounded-2xl'), false, 'fullbleed video must not use the card radius');
  assert.strictEqual(bleedVideo.includes('aspect-[16/10]'), false, 'fullbleed video must not use the card aspect ratio');

  const bleedImage = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'fullbleed',
      heroImage: '/almahrusa/hero.web.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(bleedImage.includes('<img') && bleedImage.includes('src="/almahrusa/hero.web.jpg"'));
  assert.ok(bleedImage.includes('absolute inset-0 w-full h-full object-cover'));
  assert.strictEqual(bleedImage.includes('h-64'), false);
  assert.strictEqual(bleedImage.includes('rounded-2xl'), false);
  assert.strictEqual(bleedImage.includes('aspect-[16/10]'), false);

  const bleedPosterOnly = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'fullbleed',
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      alt: 'المحروسة',
    })
  );
  assert.ok(
    bleedPosterOnly.includes('<img') && bleedPosterOnly.includes('src="/almahrusa/hero-poster.jpg"'),
    'fullbleed with only a poster must paint that poster'
  );
  assert.ok(bleedPosterOnly.includes('absolute inset-0 w-full h-full object-cover'));

  const cardPosterOnly = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      heroPosterUrl: '/almahrusa/hero-poster.jpg',
      alt: 'المحروسة',
    })
  );
  assert.strictEqual(cardPosterOnly, '', 'card layout with only a poster and no hero image stays empty');

  const bleedYt = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'fullbleed',
      heroVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      alt: 'المحروسة',
    })
  );
  assert.ok(bleedYt.includes('<iframe'));
  assert.ok(bleedYt.includes('absolute inset-0 w-full h-full object-cover'));
  assert.strictEqual(bleedYt.includes('h-64'), false);
  assert.strictEqual(bleedYt.includes('rounded-2xl'), false);
  assert.strictEqual(bleedYt.includes('<video'), false);
  console.log('✅ 11. full-bleed media fills the parent and the card variant stays unchanged');

  // 12. reduced-motion and Save-Data still fall back to a poster, now full-bleed
  const reducedBleed = withMockBrowserEnv(
    {
      matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }),
      connection: { saveData: false },
    },
    () =>
      renderHeroAfterMount({
        variant: 'fullbleed',
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroPosterUrl: '/almahrusa/hero-poster.jpg',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.strictEqual(reducedBleed.initialHtml.includes('<video'), true, 'fullbleed SSR must stay a video');
  assert.ok(reducedBleed.initialHtml.includes('absolute inset-0 w-full h-full object-cover'));
  assert.strictEqual(reducedBleed.mountedHtml.includes('<video'), false, 'fullbleed reduced-motion drops the video');
  assert.ok(
    reducedBleed.mountedHtml.includes('<img') &&
      reducedBleed.mountedHtml.includes('src="/almahrusa/hero-poster.jpg"') &&
      reducedBleed.mountedHtml.includes('absolute inset-0 w-full h-full object-cover'),
    'fullbleed reduced-motion poster must fill the parent'
  );
  assert.strictEqual(reducedBleed.mountedHtml.includes('h-64'), false);
  assert.strictEqual(reducedBleed.mountedHtml.includes('rounded-2xl'), false);

  const saveDataBleed = withMockBrowserEnv(
    {
      matchMedia: () => ({ matches: false }),
      connection: { saveData: true },
    },
    () =>
      renderHeroAfterMount({
        variant: 'fullbleed',
        heroVideoUrl: '/almahrusa/hero.mp4',
        heroPosterUrl: '',
        heroImage: '/almahrusa/hero.web.jpg',
        alt: 'المحروسة',
      })
  );
  assert.strictEqual(saveDataBleed.initialHtml.includes('<video'), true, 'fullbleed Save-Data SSR stays a video');
  assert.strictEqual(saveDataBleed.mountedHtml.includes('<video'), false);
  assert.ok(
    saveDataBleed.mountedHtml.includes('<img') &&
      saveDataBleed.mountedHtml.includes('src="/almahrusa/hero.web.jpg"') &&
      saveDataBleed.mountedHtml.includes('absolute inset-0 w-full h-full object-cover'),
    'fullbleed Save-Data must show the hero image filling the parent'
  );
  assert.strictEqual(saveDataBleed.mountedHtml.includes('h-64'), false);
  console.log('✅ 12. full-bleed reduced-motion and Save-Data poster fallback passed');

  // 13. Admin select and storefront full-bleed gate
  const styleLabelAt = adminSrc.indexOf('نمط عرض الواجهة الرئيسية');
  const videoLabelAt = adminSrc.indexOf('رابط فيديو الواجهة');
  assert.ok(styleLabelAt !== -1 && styleLabelAt < videoLabelAt, 'hero style select must sit above the video URL field');
  assert.ok(adminSrc.includes('بطاقة جانبية (الافتراضي)'));
  assert.ok(adminSrc.includes('خلفية كاملة بفيديو/صورة'));
  assert.ok(adminSrc.includes('heroStyle'), 'admin save payload must include heroStyle');
  assert.ok(adminSrc.includes('data.home.heroStyle') || adminSrc.includes('home.heroStyle'), 'admin must load heroStyle');

  assert.ok(storefrontSrc.includes('pages.home.heroStyle === "fullbleed"'), 'storefront gates full-bleed on heroStyle');
  assert.ok(storefrontSrc.includes('min-h-[70vh]'));
  assert.ok(storefrontSrc.includes('md:min-h-[82vh]'));
  assert.ok(storefrontSrc.includes('bg-gradient-to-t from-black/75 via-black/45 to-black/30'));
  assert.ok(storefrontSrc.includes('variant="fullbleed"'));
  assert.ok(storefrontSrc.includes('lg:grid-cols-12'), 'default card layout grid must remain');
  assert.ok(storefrontSrc.includes('lg:col-span-5'), 'default side card column must remain');

  const heroMediaSrc = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/components/storefront/HeroMedia.tsx'),
    'utf8'
  );
  assert.ok(heroMediaSrc.includes('useSyncExternalStore'), 'skip-video preference must be an external store');
  assert.ok(heroMediaSrc.includes('return false'), 'server snapshot must stay false for deterministic hydration');
  const sizedSrc = fs.readFileSync(
    path.join(ROOT, 'mkn-theme/src/components/storefront/SizedHeroImage.tsx'),
    'utf8'
  );
  assert.ok(sizedSrc.includes('absolute inset-0 w-full h-full object-cover'), 'fullbleed image and placeholder must fill the parent');
  assert.ok(sizedSrc.includes('w-full h-64 object-cover rounded-2xl'), 'card image classes must remain');
  console.log('✅ 13. Admin hero-style select and storefront full-bleed source checks passed');

  console.log('\n🎉 All hero background video tests passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
