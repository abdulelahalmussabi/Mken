#!/usr/bin/env node
"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "mkn-theme");

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(THEME, "node_modules", pkg),
    path.join(ROOT, "../../mkn-theme/node_modules", pkg),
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

const ts = resolveFromTheme("typescript");
const React = resolveFromTheme("react");
const ReactDOMServer = resolveFromTheme("react-dom/server");

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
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
  cache.set(rel, mod.exports);

  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(stubs, spec)) return stubs[spec];
    if (spec === "react") return React;
    if (spec === "react/jsx-runtime") return resolveFromTheme("react/jsx-runtime");
    if (spec.startsWith("@/")) {
      const base = path.join("mkn-theme/src", spec.slice(2));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        path.join(base, "index.ts"),
      ];
      const found = candidates.find((c) => {
        const p = path.join(ROOT, c);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`Missing module ${spec}`);
      return loadTs(found, stubs, cache);
    }
    if (spec.startsWith(".")) {
      const base = path.relative(ROOT, path.resolve(path.dirname(fullPath), spec));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        path.join(base, "index.ts"),
      ];
      const found = candidates.find((c) => {
        const p = path.join(ROOT, c);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (found) return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(spec);
  };

  const fn = new Function("require", "module", "exports", "__filename", "__dirname", outputText);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

const tenantContent = loadTs("mkn-theme/src/lib/i18n/tenant-content.ts");
const i18nIndex = loadTs("mkn-theme/src/lib/i18n/index.ts");

describe("PR 2 — Per-Tenant Full Translations", () => {
  describe("sanitizeTenantTranslations", () => {
    it("preserves all extended brand, banner, location, contact, gallery, about, and service fields", () => {
      const raw = {
        en: {
          name: "  Rewa Wellness Resort  ",
          tagline: "  Digital Holistic Recovery  ",
          subtitle: "  Madinah's Premier Recovery Clinic  ",
          description: "  Comprehensive physiotherapy and wellness programs.  ",
          demoNotice: "  Official Rewa page on Mken Platform  ",
          location: "  Zayd Al-Khayl St, Al-Jamawat, Madinah  ",
          district: "  Al-Jamawat  ",
          city: "  Madinah  ",
          coverageNote: "  Serving all neighborhoods of Madinah  ",
          hoursNote: "  Sat–Thu: 8:00 AM – 10:00 PM | Fri: Closed  ",
          about: {
            story: "  Founded to blend clinical rehab with modern hospitality.  ",
            vision: "  Leading recovery center in the region.  ",
            mission: "  Evidence-based physical therapy for every guest.  ",
            values: [
              { title: "  Care  ", desc: "  Patient-first clinical attention  " },
              { title: "  Precision  ", desc: "  Modern diagnostic equipment  " },
            ],
          },
          gallery: [
            { caption: "  Main Reception Hall  " },
            { caption: "  Hydrotherapy Suite  " },
          ],
          services: {
            "rewa-physio": {
              name: "  Physiotherapy Session  ",
              shortTitle: "  Physiotherapy  ",
              category: "  Rehabilitation  ",
              description: "  Targeted muscular and joint recovery session.  ",
              features: ["  60-minute 1:1 session  ", "", "   ", "  Certified therapist  "],
            },
          },
        },
      };

      const sanitized = tenantContent.sanitizeTenantTranslations(raw);
      assert.deepEqual(sanitized, {
        en: {
          name: "Rewa Wellness Resort",
          tagline: "Digital Holistic Recovery",
          subtitle: "Madinah's Premier Recovery Clinic",
          description: "Comprehensive physiotherapy and wellness programs.",
          demoNotice: "Official Rewa page on Mken Platform",
          location: "Zayd Al-Khayl St, Al-Jamawat, Madinah",
          district: "Al-Jamawat",
          city: "Madinah",
          coverageNote: "Serving all neighborhoods of Madinah",
          hoursNote: "Sat–Thu: 8:00 AM – 10:00 PM | Fri: Closed",
          about: {
            story: "Founded to blend clinical rehab with modern hospitality.",
            vision: "Leading recovery center in the region.",
            mission: "Evidence-based physical therapy for every guest.",
            values: [
              { title: "Care", desc: "Patient-first clinical attention" },
              { title: "Precision", desc: "Modern diagnostic equipment" },
            ],
          },
          gallery: [
            { caption: "Main Reception Hall" },
            { caption: "Hydrotherapy Suite" },
          ],
          services: {
            "rewa-physio": {
              name: "Physiotherapy Session",
              shortTitle: "Physiotherapy",
              category: "Rehabilitation",
              description: "Targeted muscular and joint recovery session.",
              features: ["60-minute 1:1 session", "Certified therapist"],
            },
          },
        },
      });
    });

    it("clips overlong values according to TRANSLATION_LIMITS", () => {
      const L = tenantContent.TRANSLATION_LIMITS;
      const longStr = (n) => "A".repeat(n + 50);

      const sanitized = tenantContent.sanitizeTenantTranslations({
        en: {
          name: longStr(L.name),
          tagline: longStr(L.tagline),
          subtitle: longStr(L.subtitle),
          description: longStr(L.description),
          demoNotice: longStr(L.demoNotice),
          location: longStr(L.location),
          district: longStr(L.district),
          city: longStr(L.city),
          coverageNote: longStr(L.coverageNote),
          hoursNote: longStr(L.hoursNote),
          about: {
            story: longStr(L.aboutStory),
            vision: longStr(L.aboutVision),
            mission: longStr(L.aboutMission),
            values: Array.from({ length: L.aboutValuesMax + 5 }, () => ({
              title: longStr(L.aboutValueTitle),
              desc: longStr(L.aboutValueDesc),
            })),
          },
          gallery: Array.from({ length: L.galleryMax + 5 }, () => ({
            caption: longStr(L.galleryCaption),
          })),
          services: {
            "svc-1": {
              name: longStr(L.serviceName),
              shortTitle: longStr(L.serviceShortTitle),
              category: longStr(L.serviceCategory),
              description: longStr(L.serviceDescription),
              features: Array.from({ length: L.serviceFeaturesMax + 5 }, () =>
                longStr(L.serviceFeatureItem)
              ),
            },
          },
        },
      });

      assert.equal(sanitized.en.name.length, L.name);
      assert.equal(sanitized.en.tagline.length, L.tagline);
      assert.equal(sanitized.en.subtitle.length, L.subtitle);
      assert.equal(sanitized.en.description.length, L.description);
      assert.equal(sanitized.en.demoNotice.length, L.demoNotice);
      assert.equal(sanitized.en.location.length, L.location);
      assert.equal(sanitized.en.district.length, L.district);
      assert.equal(sanitized.en.city.length, L.city);
      assert.equal(sanitized.en.coverageNote.length, L.coverageNote);
      assert.equal(sanitized.en.hoursNote.length, L.hoursNote);
      assert.equal(sanitized.en.about.story.length, L.aboutStory);
      assert.equal(sanitized.en.about.vision.length, L.aboutVision);
      assert.equal(sanitized.en.about.mission.length, L.aboutMission);
      assert.equal(sanitized.en.about.values.length, L.aboutValuesMax);
      assert.equal(sanitized.en.about.values[0].title.length, L.aboutValueTitle);
      assert.equal(sanitized.en.about.values[0].desc.length, L.aboutValueDesc);
      assert.equal(sanitized.en.gallery.length, L.galleryMax);
      assert.equal(sanitized.en.gallery[0].caption.length, L.galleryCaption);
      assert.equal(sanitized.en.services["svc-1"].name.length, L.serviceName);
      assert.equal(sanitized.en.services["svc-1"].shortTitle.length, L.serviceShortTitle);
      assert.equal(sanitized.en.services["svc-1"].category.length, L.serviceCategory);
      assert.equal(sanitized.en.services["svc-1"].description.length, L.serviceDescription);
      assert.equal(sanitized.en.services["svc-1"].features.length, L.serviceFeaturesMax);
      assert.equal(sanitized.en.services["svc-1"].features[0].length, L.serviceFeatureItem);
    });

    it("strips empty values and returns undefined when nothing non-empty remains", () => {
      assert.equal(tenantContent.sanitizeTenantTranslations(null), undefined);
      assert.equal(tenantContent.sanitizeTenantTranslations([]), undefined);
      assert.equal(tenantContent.sanitizeTenantTranslations({}), undefined);
      assert.equal(
        tenantContent.sanitizeTenantTranslations({
          en: {
            name: "   ",
            demoNotice: "",
            location: "  ",
            about: { story: " ", vision: "", values: [{ title: "  ", desc: "" }] },
            gallery: [{ caption: "" }, { caption: "   " }],
            services: {
              "svc-empty": { name: "", shortTitle: " ", category: "", description: "", features: [" ", ""] },
            },
          },
        }),
        undefined
      );
    });

    it("preserves sparse gallery index alignment while trimming trailing empty items", () => {
      const sanitized = tenantContent.sanitizeTenantTranslations({
        en: {
          gallery: [{ caption: "" }, { caption: "Second Photo" }, { caption: "   " }],
        },
      });
      assert.deepEqual(sanitized, {
        en: {
          gallery: [{}, { caption: "Second Photo" }],
        },
      });
    });
  });

  describe("resolveMerchantText, resolveMerchantService, resolveGalleryCaption, resolveAboutTranslations", () => {
    const sampleTranslations = {
      en: {
        name: "Al-Mahrusa Suites",
        demoNotice: "Al-Mahrusa Suites on Mken Platform",
        gallery: [{ caption: "" }, { caption: "Executive Suite" }],
        about: {
          story: "Boutique hospitality in Madinah.",
          vision: "Unmatched guest comfort.",
          values: [{ title: "Hospitality", desc: "Warm welcome" }, { title: "" }],
        },
        services: {
          "suite-room": {
            name: "Royal Suite",
            shortTitle: "Suite",
            category: "Luxury Stays",
            description: "Spacious two-room suite with city view.",
            features: ["King Bed", "High-Speed Wi-Fi"],
          },
          "partial-room": {
            name: "Standard Room",
          },
        },
      },
    };

    it("resolves merchant text with Arabic verbatim fallback when override is missing or locale is ar", () => {
      assert.equal(tenantContent.resolveMerchantText("أجنحة المحروسة", "en", ""), "أجنحة المحروسة");
      assert.equal(tenantContent.resolveMerchantText("أجنحة المحروسة", "en", undefined), "أجنحة المحروسة");
      assert.equal(
        tenantContent.resolveMerchantText("أجنحة المحروسة", "en", sampleTranslations.en.name),
        "Al-Mahrusa Suites"
      );
      assert.equal(
        tenantContent.resolveMerchantText("أجنحة المحروسة", "ar", sampleTranslations.en.name),
        "أجنحة المحروسة"
      );
    });

    it("resolves full service fields in English and falls back field-by-field to Arabic", () => {
      const fullPrimary = {
        id: "suite-room",
        name: "جناح ملكي",
        badge: "جناح 🛏️",
        shortTitle: "جناح",
        category: "إقامة فاخرة",
        description: "جناح واسع من غرفتين بإطلالة.",
        features: ["سرير كينج", "واي فاي سريع"],
      };

      const enFull = tenantContent.resolveMerchantService(fullPrimary, "en", sampleTranslations);
      assert.deepEqual(enFull, {
        name: "Royal Suite",
        shortTitle: "Suite",
        badge: "Suite",
        category: "Luxury Stays",
        description: "Spacious two-room suite with city view.",
        features: ["King Bed", "High-Speed Wi-Fi"],
      });

      const arFull = tenantContent.resolveMerchantService(fullPrimary, "ar", sampleTranslations);
      assert.deepEqual(arFull, {
        name: "جناح ملكي",
        shortTitle: "جناح",
        badge: "جناح 🛏️",
        category: "إقامة فاخرة",
        description: "جناح واسع من غرفتين بإطلالة.",
        features: ["سرير كينج", "واي فاي سريع"],
      });

      const partialPrimary = {
        id: "partial-room",
        name: "غرفة قياسية",
        badge: "غرفة",
        category: "غرف",
        description: "وصف الغرفة القياسية",
        features: ["إفطار مجاني"],
      };
      const enPartial = tenantContent.resolveMerchantService(partialPrimary, "en", sampleTranslations);
      assert.equal(enPartial.name, "Standard Room");
      assert.equal(enPartial.badge, "غرفة");
      assert.equal(enPartial.category, "غرف");
      assert.equal(enPartial.description, "وصف الغرفة القياسية");
      assert.deepEqual(enPartial.features, ["إفطار مجاني"]);
    });

    it("resolves gallery captions by index with fallback to Arabic primary caption", () => {
      assert.equal(
        tenantContent.resolveGalleryCaption("صورة الاستقبال", 0, "en", sampleTranslations),
        "صورة الاستقبال"
      );
      assert.equal(
        tenantContent.resolveGalleryCaption("جناح تنفيذي", 1, "en", sampleTranslations),
        "Executive Suite"
      );
      assert.equal(
        tenantContent.resolveGalleryCaption("جناح تنفيذي", 1, "ar", sampleTranslations),
        "جناح تنفيذي"
      );
    });

    it("resolves about story, vision, mission, and values with Arabic fallback", () => {
      const arAbout = {
        story: "قصتنا بالعربية",
        vision: "رؤيتنا بالعربية",
        mission: "رسالتنا بالعربية",
        values: [
          { title: "الضيافة", text: "ترحيب حار" },
          { title: "الجودة", text: "معايير عالية" },
        ],
      };

      const enResolved = tenantContent.resolveAboutTranslations(arAbout, "en", sampleTranslations);
      assert.equal(enResolved.story, "Boutique hospitality in Madinah.");
      assert.equal(enResolved.vision, "Unmatched guest comfort.");
      assert.equal(enResolved.mission, "رسالتنا بالعربية");
      assert.deepEqual(enResolved.values, [
        { title: "Hospitality", text: "Warm welcome" },
        { title: "الجودة", text: "معايير عالية" },
      ]);

      const arResolved = tenantContent.resolveAboutTranslations(arAbout, "ar", sampleTranslations);
      assert.equal(arResolved.story, "قصتنا بالعربية");
      assert.equal(arResolved.values[0].title, "الضيافة");
    });
  });

  describe("resolveEmailTypeLabel", () => {
    it("localizes known email type IDs and Arabic labels in en and preserves Arabic in ar", () => {
      assert.equal(tenantContent.resolveEmailTypeLabel("الاستفسارات", "en"), "Inquiries");
      assert.equal(tenantContent.resolveEmailTypeLabel("الاستفسارات", "ar"), "الاستفسارات");
      assert.equal(tenantContent.resolveEmailTypeLabel("inquiries", "en", "الاستفسارات"), "Inquiries");
      assert.equal(tenantContent.resolveEmailTypeLabel("inquiries", "ar", "الاستفسارات"), "الاستفسارات");
      assert.equal(tenantContent.resolveEmailTypeLabel("sales", "en", "المبيعات"), "Sales");
      assert.equal(tenantContent.resolveEmailTypeLabel("sales", "ar", "المبيعات"), "المبيعات");
      assert.equal(tenantContent.resolveEmailTypeLabel("support", "en", "خدمة العملاء"), "Support");
      assert.equal(tenantContent.resolveEmailTypeLabel("support", "ar", "خدمة العملاء"), "خدمة العملاء");
      assert.equal(tenantContent.resolveEmailTypeLabel("bookings", "en", "الحجوزات"), "Bookings");
      assert.equal(tenantContent.resolveEmailTypeLabel("الحجوزات", "en"), "Bookings");
      assert.equal(tenantContent.resolveEmailTypeLabel("custom", "en", "Partnerships"), "Partnerships");
    });
  });

  describe("English Dictionary Brand & Label Hygiene", () => {
    it('contains zero occurrences of "Makkan" across all user-facing English dictionary strings', () => {
      const offenders = [];
      for (const [key, value] of Object.entries(i18nIndex.enDictionary)) {
        if (/makkan/i.test(value)) {
          offenders.push(`${key}: ${value}`);
        }
      }
      assert.deepEqual(
        offenders,
        [],
        `Found user-facing "Makkan" strings in enDictionary:\n${offenders.join("\n")}`
      );
    });

    it("uses Mken brand name and preserves العربية toggle label in English mode", () => {
      assert.equal(i18nIndex.t("en", "brand.name"), "Mken");
      assert.equal(i18nIndex.t("en", "footer.poweredBy"), "Powered by Mken");
      assert.equal(i18nIndex.t("en", "storefront.demoNotice", { name: "Rewa" }), "Rewa page on Mken Platform");
      assert.equal(i18nIndex.t("en", "lang.switchTo"), "العربية");
      assert.equal(i18nIndex.t("en", "storefront.services.generalService"), "General Service");
      assert.equal(i18nIndex.t("ar", "storefront.services.generalService"), "خدمة عامة");
    });
  });

  describe("Storefront Component & Wiring Verification", () => {
    it("renders translated English gallery captions in HomeGalleryPreview", () => {
      const makeLangStub = (locale) => ({
        useLanguage: () => ({
          locale,
          allowedLocales: ["ar", "en"],
          setLocale: () => {},
          toggleLocale: () => {},
          t: i18nIndex.createTranslator(locale),
        }),
      });
      const nextLinkMock = {
        __esModule: true,
        default: function MockNextLink({ href, children, ...rest }) {
          return React.createElement("a", { href, ...rest }, children);
        },
      };

      const loadGallery = (locale) =>
        loadTs("mkn-theme/src/components/storefront/HomeGalleryPreview.tsx", {
          "next/link": nextLinkMock,
          "@/context/LanguageContext": makeLangStub(locale),
          "@/components/storefront/Reveal": {
            Reveal: ({ children, className }) => React.createElement("div", { className }, children),
          },
          "lucide-react": {
            ArrowRight: () => React.createElement("svg"),
            Images: () => React.createElement("svg"),
          },
        });

      const pages = {
        enabled: { home: true, about: true, services: true, work: true, contact: true },
        work: {
          gallery: [
            { image: "https://cdn.example.com/1.jpg", caption: "الاستقبال" },
            { image: "https://cdn.example.com/2.jpg", caption: "المسبح" },
          ],
          cases: [],
          testimonials: [],
        },
      };
      const translations = {
        en: {
          gallery: [{ caption: "Grand Lobby" }],
        },
      };

      const enMod = loadGallery("en");
      const enHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(enMod.HomeGalleryPreview, {
          pages,
          workHref: "/work",
          storeName: "Rewa",
          translations,
        })
      );
      assert.ok(enHtml.includes("Grand Lobby"), "Expected translated caption for index 0");
      assert.ok(enHtml.includes("المسبح"), "Expected Arabic fallback caption for untranslated index 1");

      const arMod = loadGallery("ar");
      const arHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(arMod.HomeGalleryPreview, {
          pages,
          workHref: "/work",
          storeName: "رواء",
          translations,
        })
      );
      assert.ok(arHtml.includes("الاستقبال"), "Expected Arabic caption in ar mode");
      assert.ok(!arHtml.includes("Grand Lobby"), "Must not use English override in ar mode");
    });

    it("wires StorefrontFrame without hardcoded خدمة عامة fallback", () => {
      const frameSrc = fs.readFileSync(
        path.join(THEME, "src/components/storefront/StorefrontFrame.tsx"),
        "utf8"
      );
      assert.ok(frameSrc.includes("tenantTranslations?: TenantTranslations"));
      assert.ok(frameSrc.includes("resolveMerchantService"));
      assert.ok(frameSrc.includes('t("storefront.services.generalService")'));
      assert.equal(frameSrc.includes('"خدمة عامة"'), false);
    });

    it("renders full comma-separated English address in FullBleedHero without truncating to plus code", () => {
      const iconStub = () => React.createElement("svg");
      const { FullBleedHero } = loadTs("mkn-theme/src/components/storefront/FullBleedHero.tsx", {
        "next/link": {
          __esModule: true,
          default: function MockNextLink({ href, children, ...rest }) {
            return React.createElement("a", { href, ...rest }, children);
          },
        },
        "lucide-react": {
          CalendarCheck: iconStub,
          Clock: iconStub,
          MapPin: iconStub,
          Sparkles: iconStub,
          Star: iconStub,
        },
        "@/components/occasions/OccasionSymbolsStrip": {
          OccasionSymbolsStrip: () => null,
        },
        "@/components/social/NeonSocialIcons": {
          WhatsappCta: () => null,
        },
        "@/context/LanguageContext": {
          useLanguage: () => ({
            locale: "en",
            allowedLocales: ["ar", "en"],
            setLocale: () => {},
            toggleLocale: () => {},
            t: i18nIndex.createTranslator("en"),
          }),
        },
      });

      const fullAddress = "FJ9V+JM3, Dawood Al-Basri St, Al-Iskan, Madinah 42317";
      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(FullBleedHero, {
          name: "Al-Mahrusa Suites",
          tagline: "Boutique Suites in Madinah",
          subtitle: "",
          location: `  ${fullAddress}  `,
          kicker: "Madinah Hospitality",
          accentColor: "#10B981",
          primaryCta: "Book Stay",
          ctaHref: "",
          bookHref: "/book?tenant=almahrusa",
          whatsappHref: "",
          onBook: () => {},
          ratingLabel: null,
          promo: null,
          filters: null,
          media: null,
          sectionClassName: "",
          scrimClassName: "",
        })
      );

      assert.ok(
        html.includes(fullAddress),
        `Expected FullBleedHero address pill to render full address "${fullAddress}", got: ${html}`
      );
      const heroSrc = fs.readFileSync(
        path.join(THEME, "src/components/storefront/FullBleedHero.tsx"),
        "utf8"
      );
      assert.equal(heroSrc.includes("location.split("), false);

      const fallbackHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(FullBleedHero, {
          name: "Al-Mahrusa Suites",
          tagline: "Boutique Suites in Madinah",
          subtitle: "",
          location: "   ",
          kicker: "Madinah Hospitality",
          accentColor: "#10B981",
          primaryCta: "Book Stay",
          ctaHref: "",
          bookHref: "/book?tenant=almahrusa",
          whatsappHref: "",
          onBook: () => {},
          ratingLabel: null,
          promo: null,
          filters: null,
          media: null,
          sectionClassName: "",
          scrimClassName: "",
        })
      );
      const expectedFallback = i18nIndex
        .t("en", "storefront.location.ourLocations")
        .replace(/&/g, "&amp;");
      assert.ok(
        fallbackHtml.includes(expectedFallback),
        `Expected empty location to fall back to "${expectedFallback}", got: ${fallbackHtml}`
      );
    });
  });
});
