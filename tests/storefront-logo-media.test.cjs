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

function run() {
  console.log('====================================================');
  console.log('🧪 Storefront Logo, Mobile Header, Hero Poster & Gallery Tests');
  console.log('====================================================\n');

  const i18n = loadTs('mkn-theme/src/lib/i18n/index.ts');
  const nextImageMock = {
    __esModule: true,
    default: function MockNextImage(props) {
      const { priority: _p, fetchPriority: _fp, fill: _f, ...rest } = props;
      return React.createElement('img', rest);
    },
  };
  const nextLinkMock = {
    __esModule: true,
    default: function MockNextLink({ href, children, ...rest }) {
      return React.createElement('a', { href, ...rest }, children);
    },
  };
  const makeLangStub = (locale) => ({
    useLanguage: () => ({
      locale,
      allowedLocales: ['ar', 'en'],
      setLocale: () => {},
      toggleLocale: () => {},
      t: i18n.createTranslator(locale),
    }),
  });

  // 1. Header logo sizing, flex-shrink: 0, and aspect-ratio preservation
  const { BrandCutout } = loadTs('mkn-theme/src/components/PlatformMark.tsx', {
    'next/image': nextImageMock,
    '@/context/AdminContext': { useAdmin: () => ({ platformLogo: '' }) },
    '@/context/LanguageContext': makeLangStub('ar'),
  });

  const tenantLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/api/brand-icon/asl',
      alt: 'أصل',
      className: 'h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0',
    })
  );
  assert.ok(tenantLogoHtml.includes('shrink-0'), 'BrandCutout wrapper must not shrink');
  assert.ok(tenantLogoHtml.includes('h-10'), 'Tenant logo must keep 40px height on mobile');
  assert.ok(tenantLogoHtml.includes('object-contain'), 'Tenant logo img must keep aspect ratio via object-contain');
  assert.ok(tenantLogoHtml.includes('h-full w-auto'), 'Tenant logo img must scale proportionally to wrapper height');

  const brandAssetLogoHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(BrandCutout, {
      src: '/brand/rewaq.png',
      alt: 'رواق',
    })
  );
  assert.ok(brandAssetLogoHtml.includes('h-10 sm:h-11'), 'Default BrandCutout height must be 40-44px');
  assert.ok(brandAssetLogoHtml.includes('object-contain'), 'Brand asset logo must preserve aspect ratio');
  assert.ok(brandAssetLogoHtml.includes('shrink-0'), 'Brand asset logo must not shrink');

  const frameSrc = read('mkn-theme/src/components/storefront/StorefrontFrame.tsx');
  assert.ok(
    frameSrc.includes('className={`h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0'),
    'StorefrontFrame header must pass non-shrinking 40-44px sizing directly to BrandCutout'
  );
  console.log('✅ 1. Tenant header logo keeps 40-44px height, shrink-0, and object-contain');

  // 2. Mobile header buttons: icon-only on mobile, accessible labels & >= 40x40px tap targets
  for (const locale of ['ar', 'en']) {
    const { LanguageSwitcher } = loadTs('mkn-theme/src/components/LanguageSwitcher.tsx', {
      '@/context/LanguageContext': makeLangStub(locale),
      'lucide-react': {
        Globe: (props) => React.createElement('svg', { 'data-icon': 'globe', ...props }),
      },
    });
    const expectedAria = i18n.t(locale, 'lang.switchAria');
    const expectedLabel = locale === 'ar' ? 'English' : 'العربية';

    for (const variant of ['compact', 'pill', 'overlay']) {
      const mobileLangHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(LanguageSwitcher, { variant, iconOnlyOnMobile: true })
      );
      assert.ok(mobileLangHtml.includes('w-10 h-10'), `LanguageSwitcher(${variant}) must have 40x40 tap target on mobile`);
      assert.ok(mobileLangHtml.includes('shrink-0'), `LanguageSwitcher(${variant}) must not shrink`);
      assert.ok(mobileLangHtml.includes(`aria-label="${expectedAria}"`), 'LanguageSwitcher must preserve localized aria-label');
      assert.ok(mobileLangHtml.includes(`title="${expectedAria}"`), 'LanguageSwitcher must preserve localized title');
      assert.ok(
        mobileLangHtml.includes(`<span class="hidden sm:inline">${expectedLabel}</span>`),
        `LanguageSwitcher(${variant}, ${locale}) must hide label on mobile and keep it on sm+`
      );
      if (variant === 'overlay') {
        assert.ok(
          mobileLangHtml.includes('bg-slate-950/55') && mobileLangHtml.includes('border-white/30'),
          'LanguageSwitcher(overlay) must use high-contrast overlay pill surface'
        );
      }
    }

    const defaultLangHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(LanguageSwitcher, { variant: 'compact' })
    );
    assert.ok(
      defaultLangHtml.includes(`<span>${expectedLabel}</span>`),
      'LanguageSwitcher without iconOnlyOnMobile keeps visible text on all screens'
    );
  }

  const { WhatsappCta } = loadTs('mkn-theme/src/components/social/NeonSocialIcons.tsx', {
    '@/context/LanguageContext': makeLangStub('ar'),
  });
  const waMobileHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(WhatsappCta, {
      href: 'https://wa.me/966500000000',
      size: 'sm',
      compactOnMobile: true,
    })
  );
  assert.ok(waMobileHtml.includes('w-10 h-10'), 'Compact mobile WhatsApp button must have 40x40 tap target');
  assert.ok(waMobileHtml.includes('class="hidden sm:inline"'), 'Compact mobile WhatsApp button must hide label on mobile');
  assert.ok(waMobileHtml.includes('aria-label="واتساب"') && waMobileHtml.includes('title="واتساب"'));

  assert.ok(frameSrc.includes('iconOnlyOnMobile'), 'StorefrontFrame must enable iconOnlyOnMobile on LanguageSwitcher');
  assert.ok(
    frameSrc.includes('aria-label={_t("ui.s0333")}') && frameSrc.includes('title={_t("ui.s0333")}'),
    'StorefrontFrame booking link must set localized aria-label and title'
  );
  assert.ok(
    frameSrc.includes('w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2'),
    'StorefrontFrame booking link must be 40x40 on mobile and expand on sm+'
  );
  assert.strictEqual(
    frameSrc.includes('<span className="sm:hidden">{_t("ui.s0328")}</span>'),
    false,
    'StorefrontFrame booking link must not show visible mobile text'
  );
  console.log('✅ 2. Mobile header language & booking buttons are icon-only with 40x40 tap targets and accessible names');

  // 3. Card hero falls back to heroPosterUrl when heroImage and heroVideoUrl are absent
  const { HeroMedia } = loadTs('mkn-theme/src/components/storefront/HeroMedia.tsx', {
    'next/image': nextImageMock,
    'lucide-react': {
      ImageOff: () => React.createElement('span', { 'data-icon': 'image-off' }),
    },
  });

  const cardPosterFallbackHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'card',
      heroVideoUrl: '',
      heroImage: '',
      heroPosterUrl: 'https://cdn.example.com/asl-poster.jpg',
      alt: 'أصل',
    })
  );
  assert.ok(
    cardPosterFallbackHtml.includes('<img') &&
      cardPosterFallbackHtml.includes('src="https://cdn.example.com/asl-poster.jpg"'),
    'Card hero must render heroPosterUrl when heroImage and heroVideoUrl are absent'
  );
  assert.ok(cardPosterFallbackHtml.includes('aspect-[16/10]'));
  assert.ok(cardPosterFallbackHtml.includes('w-full h-64 object-cover rounded-2xl'));
  assert.strictEqual(cardPosterFallbackHtml.includes('<video'), false);

  const cardHeroImagePrecedenceHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'card',
      heroVideoUrl: '',
      heroImage: 'https://cdn.example.com/asl-hero.jpg',
      heroPosterUrl: 'https://cdn.example.com/asl-poster.jpg',
      alt: 'أصل',
    })
  );
  assert.ok(
    cardHeroImagePrecedenceHtml.includes('src="https://cdn.example.com/asl-hero.jpg"') &&
      !cardHeroImagePrecedenceHtml.includes('asl-poster.jpg'),
    'Card hero must keep heroImage precedence over heroPosterUrl'
  );

  const cardUnsafePosterHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(HeroMedia, {
      variant: 'card',
      heroVideoUrl: '',
      heroImage: '',
      heroPosterUrl: 'javascript:alert(1)',
      alt: 'أصل',
    })
  );
  assert.strictEqual(
    cardUnsafePosterHtml.includes('javascript:'),
    false,
    'Unsafe heroPosterUrl must never be rendered'
  );
  console.log('✅ 3. Card hero heroPosterUrl fallback works without breaking heroImage/video/fullbleed');

  // 4. Homepage gallery preview condition & rendering
  const loadGallery = (locale) =>
    loadTs('mkn-theme/src/components/storefront/HomeGalleryPreview.tsx', {
      'next/link': nextLinkMock,
      '@/context/LanguageContext': makeLangStub(locale),
      '@/components/storefront/Reveal': {
        Reveal: ({ children, className }) => React.createElement('div', { className }, children),
      },
      'lucide-react': {
        ArrowRight: (props) => React.createElement('svg', { 'data-icon': 'arrow-right', ...props }),
        Images: (props) => React.createElement('svg', { 'data-icon': 'images', ...props }),
      },
    });

  const galleryAr = loadGallery('ar');
  const galleryEn = loadGallery('en');

  const eightImages = Array.from({ length: 8 }, (_, idx) => ({
    image: `https://cdn.example.com/work-${idx + 1}.jpg`,
    caption: `عمل ${idx + 1}`,
  }));

  assert.deepStrictEqual(
    galleryAr.selectHomeGalleryPreview({
      enabled: { home: true, about: true, services: true, work: false, contact: true },
      work: { gallery: eightImages, cases: [], testimonials: [] },
    }),
    [],
    'Gallery preview must be empty when work page is disabled'
  );
  assert.deepStrictEqual(
    galleryAr.selectHomeGalleryPreview({
      enabled: { home: true, about: true, services: true, work: true, contact: true },
      work: { gallery: [{ image: '   ', caption: 'empty' }], cases: [], testimonials: [] },
    }),
    [],
    'Gallery preview must ignore blank gallery entries'
  );
  const selected = galleryAr.selectHomeGalleryPreview({
    enabled: { home: true, about: true, services: true, work: true, contact: true },
    work: { gallery: eightImages, cases: [], testimonials: [] },
  });
  assert.strictEqual(selected.length, galleryAr.HOME_GALLERY_PREVIEW_MAX, 'Gallery preview must cap thumbnails at 6');

  const hiddenWhenDisabledHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(galleryAr.HomeGalleryPreview, {
      pages: {
        enabled: { home: true, about: true, services: true, work: false, contact: true },
        work: { gallery: eightImages, cases: [], testimonials: [] },
      },
      workHref: '/work',
      storeName: 'أصل',
    })
  );
  assert.strictEqual(hiddenWhenDisabledHtml, '', 'HomeGalleryPreview must return null when work page is disabled');

  const hiddenWhenEmptyHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(galleryAr.HomeGalleryPreview, {
      pages: {
        enabled: { home: true, about: true, services: true, work: true, contact: true },
        work: { gallery: [], cases: [], testimonials: [] },
      },
      workHref: '/work',
      storeName: 'أصل',
    })
  );
  assert.strictEqual(hiddenWhenEmptyHtml, '', 'HomeGalleryPreview must return null when gallery is empty');

  const visibleArHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(galleryAr.HomeGalleryPreview, {
      pages: {
        enabled: { home: true, about: true, services: true, work: true, contact: true },
        work: { gallery: eightImages, cases: [], testimonials: [] },
      },
      workHref: '/work',
      storeName: 'أصل',
      accentColor: '#10B981',
    })
  );
  assert.ok(visibleArHtml.includes('data-testid="home-gallery-preview"'));
  assert.ok(visibleArHtml.includes('href="/work"'), 'Gallery preview must link to /work');
  assert.ok(visibleArHtml.includes(i18n.t('ar', 'storefront.gallery.previewTitle')));
  assert.ok(visibleArHtml.includes(i18n.t('ar', 'storefront.gallery.viewAll')));
  assert.strictEqual((visibleArHtml.match(/<img /g) || []).length, 6, 'Gallery preview must render at most 6 thumbnails');

  const visibleEnHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(galleryEn.HomeGalleryPreview, {
      pages: {
        enabled: { home: true, about: true, services: true, work: true, contact: true },
        work: { gallery: eightImages.slice(0, 3), cases: [], testimonials: [] },
      },
      workHref: '/subscriber/asl/work',
      storeName: 'Asl',
    })
  );
  assert.ok(visibleEnHtml.includes('href="/subscriber/asl/work"'));
  assert.ok(visibleEnHtml.includes(i18n.t('en', 'storefront.gallery.previewTitle')));
  assert.ok(visibleEnHtml.includes(i18n.t('en', 'storefront.gallery.viewAll')));
  assert.strictEqual((visibleEnHtml.match(/<img /g) || []).length, 3, 'Gallery preview must render all 3 thumbnails when 3 exist');

  const homeSrc = read('mkn-theme/src/app/subscriber/[slug]/page.tsx');
  assert.strictEqual(
    (homeSrc.match(/<HomeGalleryPreview\b/g) || []).length,
    1,
    'Homepage must render HomeGalleryPreview exactly once'
  );
  assert.ok(homeSrc.includes('workHref={href("work")}'), 'Homepage must pass href("work") to HomeGalleryPreview');
  console.log('✅ 4. Homepage gallery preview renders only when work is enabled and gallery has images (AR & EN)');

  console.log('\n🎉 All storefront logo, mobile header, hero poster & gallery preview tests passed!');
}

run();
