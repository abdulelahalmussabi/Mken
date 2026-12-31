#!/usr/bin/env node
"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function resolveFromTheme(pkg) {
  const candidates = [
    path.join(ROOT, "mkn-theme", "node_modules", pkg),
    path.join(ROOT, "..", "..", "mkn-theme", "node_modules", pkg),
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

function loadTs(rel, stubs = {}, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel);
  const fullPath = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const src = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(rel, mod.exports);

  const localRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id.startsWith("@/") || id.startsWith("./") || id.startsWith("../")) {
      const base = id.startsWith("@/")
        ? path.join("mkn-theme", "src", id.slice(2))
        : path.relative(ROOT, path.resolve(path.dirname(fullPath), id));
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.json`,
        path.join(base, "index.ts"),
      ];
      const found = candidates.find((candidate) => {
        const p = path.join(ROOT, candidate);
        return fs.existsSync(p) && fs.statSync(p).isFile();
      });
      if (!found) throw new Error(`missing module ${id} (from ${rel})`);
      if (found.endsWith(".json")) {
        return JSON.parse(fs.readFileSync(path.join(ROOT, found), "utf8"));
      }
      return loadTs(found, stubs, cache);
    }
    return resolveFromTheme(id);
  };

  const fn = new Function("require", "module", "exports", "__filename", "__dirname", transpiled);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  cache.set(rel, mod.exports);
  return mod.exports;
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

const commonStubs = {
  "@supabase/supabase-js": { createClient: () => null },
};

const cache = new Map();
const onboarding = loadTs("mkn-theme/src/lib/mken/onboarding-requests.ts", commonStubs, cache);
const featuredPicker = loadTs("mkn-theme/src/lib/mken/featured-services-picker.ts", commonStubs, cache);
const mediaLabel = loadTs("mkn-theme/src/lib/mken/media-label.ts", commonStubs, cache);
const crMod = loadTs("mkn-theme/src/lib/mken/commercial-registry.ts", commonStubs, cache);
const tenantMod = loadTs("mkn-theme/src/lib/mken/tenant.ts", commonStubs, cache);
const settingsMod = loadTs("mkn-theme/src/lib/mken/settings.ts", commonStubs, cache);
const i18nResolve = loadTs("mkn-theme/src/lib/i18n/resolve.ts", commonStubs, cache);
const i18nServer = loadTs(
  "mkn-theme/src/lib/i18n/server.ts",
  {
    ...commonStubs,
    "next/headers": {
      cookies: async () => ({ get: () => undefined }),
      headers: async () => new Headers(),
    },
  },
  new Map()
);
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", commonStubs, cache);
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", commonStubs, cache);

describe("Bug 1: Operator published filter returns published tenants & excludes unclaimed/platform", () => {
  const sampleRows = [
    {
      tenant_slug: "beststore",
      business_name: "Best Store",
      subscription_status: "active",
      subscription_tier: "pro",
      claim_status: "claimed",
      config_data: {
        brand: { name: "بيست ستور" },
        enabledActivities: ["commerce"],
        subscription: { planId: "pro", status: "active" },
      },
      created_at: "2026-12-20T10:00:00Z",
    },
    {
      tenant_slug: "asl",
      business_name: "شركة أصل للمحاماة",
      subscription_status: "active",
      subscription_tier: "web_page_only",
      config_data: {
        brand: { name: "شركة أصل للمحاماة" },
        enabledActivities: ["legal", "consulting"],
        subscription: { tier: "custom", packageType: "web_page_only", status: "active" },
      },
      created_at: "2026-12-21T10:00:00Z",
    },
    {
      tenant_slug: "dob",
      business_name: "Dob Clinic",
      subscription_status: "active",
      config_data: {
        brand: { name: "عيادة دوب" },
        enabledActivities: [],
      },
      created_at: "2026-12-19T10:00:00Z",
    },
    // Unclaimed / pending previews must be excluded
    {
      tenant_slug: "preview-unclaimed",
      business_name: "Unclaimed Shop",
      claim_status: "unclaimed",
      config_data: { brand: { name: "Unclaimed Shop" } },
      created_at: "2026-12-25T10:00:00Z",
    },
    {
      tenant_slug: "preview-pending-cfg",
      business_name: "Pending Preview",
      config_data: {
        brand: { name: "Pending Preview" },
        preview: { claimStatus: "pending" },
      },
      created_at: "2026-12-26T10:00:00Z",
    },
    // Platform slugs must be excluded
    { tenant_slug: "admin", business_name: "Admin", config_data: {} },
    { tenant_slug: "mken", business_name: "Mken", config_data: {} },
    { tenant_slug: "default", business_name: "Default", config_data: {} },
    { tenant_slug: "_mken_platform", business_name: "Platform", config_data: {} },
  ];

  it("filters to claimed published tenants, includes plan & activity state, and excludes unclaimed/platform", () => {
    const published = onboarding.buildPublishedTenants(sampleRows);
    assert.deepEqual(
      published.map((t) => t.slug),
      ["asl", "beststore", "dob"]
    );

    const asl = published.find((t) => t.slug === "asl");
    assert.equal(asl.name, "شركة أصل للمحاماة");
    assert.equal(asl.planId, "saver");
    assert.equal(asl.planNameAr, "صفحة ويب");
    assert.equal(asl.planNameEn, "Web Page");
    assert.equal(asl.hasApprovedActivities, true);
    assert.equal(asl.approvedActivitiesCount, 2);

    const beststore = published.find((t) => t.slug === "beststore");
    assert.equal(beststore.planId, "pro");
    assert.equal(beststore.planNameAr, "برو");
    assert.equal(beststore.hasApprovedActivities, true);

    const dob = published.find((t) => t.slug === "dob");
    assert.equal(dob.hasApprovedActivities, false);
    assert.equal(dob.approvedActivitiesCount, 0);
    assert.equal(dob.planId, "");

    // Search filter matches by name or slug
    const bySlug = onboarding.buildPublishedTenants(sampleRows, "best");
    assert.deepEqual(bySlug.map((t) => t.slug), ["beststore"]);
  });

  it("returns publishedTenants from GET /api/admin/requests?status=published for operator role", async () => {
    function mockQuery(resultData) {
      const chain = {
        select() { return chain; },
        neq() { return chain; },
        in() { return chain; },
        order() { return chain; },
        limit() { return Promise.resolve({ data: resultData, error: null }); },
      };
      return chain;
    }

    const mockDb = {
      from(table) {
        if (table === "mken_saas_clients") return mockQuery(sampleRows);
        return mockQuery([]);
      },
    };

    const routeMod = loadTs(
      "mkn-theme/src/app/api/admin/requests/route.ts",
      {
        ...commonStubs,
        "next/server": {
          NextResponse: {
            json: (body, init = {}) => ({
              status: init.status || 200,
              json: async () => body,
            }),
          },
        },
        "@/lib/auth/session": {
          readAdminSession: async () => ({ email: "muse@mken.live", role: "operator" }),
        },
        "@/lib/mken/bound-host": {
          resolveBoundTenant: async () => null,
        },
        "@/lib/mken/tenant": {
          ...tenantMod,
          getServiceRoleDb: () => mockDb,
        },
      },
      new Map()
    );

    const pubRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=published")
    );
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.success, true);
    assert.deepEqual(
      pubData.publishedTenants.map((t) => t.slug),
      ["asl", "beststore", "dob"]
    );

    // Non-published filter keeps existing request queue behavior without publishedTenants
    const newRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=new")
    );
    const newData = await newRes.json();
    assert.equal(newData.success, true);
    assert.equal(newData.publishedTenants, undefined);
    assert.equal(
      newData.requests.some((r) => r.clientSlug === "preview-unclaimed"),
      true
    );
  });

  it("renders tenant links and published-specific empty copy in /admin/requests/page.tsx", () => {
    const src = read("mkn-theme/src/app/admin/requests/page.tsx");
    assert.ok(src.includes("publishedTenants"));
    assert.ok(src.includes("admin.requests.publishedEmpty"));
    assert.ok(src.includes("/admin/client/${encodeURIComponent(tenant.slug)}"));
    assert.ok(src.includes("/admin/settings?client=${encodeURIComponent(tenant.slug)}"));
    assert.ok(src.includes("/admin/interface/identity?client=${encodeURIComponent(tenant.slug)}"));
    assert.ok(src.includes("/subscriber/${encodeURIComponent(tenant.slug)}"));
  });
});

describe("Bug 2: Featured services ordering helpers & fallback preview", () => {
  const catalog = [
    { id: "svc-1", title: "الخدمة الأولى", enabled: true, available: true },
    { id: "svc-2", title: "الخدمة الثانية", enabled: true, available: true },
    { id: "svc-3", title: "الخدمة الثالثة", enabled: true, available: true },
    { id: "svc-4", title: "الخدمة الرابعة", enabled: true, available: true },
    { id: "svc-5", title: "الخدمة الخامسة", enabled: true, available: true },
    { id: "svc-off", title: "خدمة معطلة", enabled: false, available: true },
  ];

  it("keeps saved order including legacy IDs and moves items up/down cleanly", () => {
    const saved = ["legacy-x", "svc-3", "svc-1"];
    const reconciled = featuredPicker.reconcileFeaturedSelection(saved, catalog);
    assert.deepEqual(reconciled.orderedIds, ["legacy-x", "svc-3", "svc-1"]);

    const movedUp = featuredPicker.moveFeaturedService(reconciled.orderedIds, "svc-1", "up");
    assert.deepEqual(movedUp, ["legacy-x", "svc-1", "svc-3"]);

    const movedDown = featuredPicker.moveFeaturedService(movedUp, "legacy-x", "down");
    assert.deepEqual(movedDown, ["svc-1", "legacy-x", "svc-3"]);

    const displayed = featuredPicker.resolveDisplayedFeaturedSelection(reconciled);
    assert.equal(displayed.usingFallback, false);
    assert.deepEqual(displayed.effectiveIds, ["legacy-x", "svc-3", "svc-1"]);
  });

  it("previews storefront first-4 fallback order when saved IDs are empty without mutating orderedIds", () => {
    const reconciled = featuredPicker.reconcileFeaturedSelection([], catalog);
    assert.deepEqual(reconciled.orderedIds, []);

    const displayed = featuredPicker.resolveDisplayedFeaturedSelection(reconciled);
    assert.equal(displayed.usingFallback, true);
    assert.deepEqual(displayed.effectiveIds, ["svc-1", "svc-2", "svc-3", "svc-4"]);
    assert.deepEqual(reconciled.orderedIds, []);

    // Moving from fallback starting order yields the expected customized order
    const customized = featuredPicker.moveFeaturedService(displayed.effectiveIds, "svc-2", "up");
    assert.deepEqual(customized, ["svc-2", "svc-1", "svc-3", "svc-4"]);
  });

  it("uses >=40px labelled move buttons in pages/page.tsx and links from /admin/services", () => {
    const pagesSrc = read("mkn-theme/src/app/admin/interface/pages/page.tsx");
    assert.ok(pagesSrc.includes("resolveDisplayedFeaturedSelection"));
    assert.ok(pagesSrc.includes("min-h-[40px] min-w-[40px]"));
    assert.ok(pagesSrc.includes("admin.pages.featuredMoveUpShort"));
    assert.ok(pagesSrc.includes("admin.pages.featuredMoveDownShort"));
    assert.ok(pagesSrc.includes("featuredServiceIds: reconciledFeatured.orderedIds"));

    const servicesSrc = read("mkn-theme/src/app/admin/services/page.tsx");
    assert.ok(servicesSrc.includes("/admin/interface/pages${query}#home-featured-services"));
  });
});

describe("Bug 3: Service cards short image labels & toggleable URL input", () => {
  it("formats long/opaque image URLs cleanly while preserving clean filenames", () => {
    assert.equal(
      mediaLabel.formatMediaShortLabel(
        "https://cdn.example.com/tenants/rewa/service-massage.webp?v=123",
        "صورة مرفوعة",
        "لا توجد صورة"
      ),
      "service-massage.webp"
    );
    assert.equal(
      mediaLabel.formatMediaShortLabel(
        "https://images.unsplash.com/photo-1585747860715-2ba37e788b70?auto=format&fit=crop&w=800&q=80",
        "صورة مرفوعة",
        "لا توجد صورة"
      ),
      "صورة مرفوعة"
    );
    assert.equal(
      mediaLabel.formatMediaShortLabel(
        "https://xyz.supabase.co/storage/v1/object/public/media/550e8400-e29b-41d4-a716-446655440000.png",
        "صورة مرفوعة",
        "لا توجد صورة"
      ),
      "صورة مرفوعة"
    );
    assert.equal(
      mediaLabel.formatMediaShortLabel("", "صورة مرفوعة", "لا توجد صورة"),
      "لا توجد صورة"
    );
  });

  it("renders thumbnail with error fallback, copy button, URL toggle, and MediaUploadButton", () => {
    const src = read("mkn-theme/src/app/admin/interface/services/page.tsx");
    assert.ok(src.includes("formatMediaShortLabel"));
    assert.ok(src.includes("MediaUploadButton"));
    assert.ok(src.includes("admin.services.cardImage.editUrl"));
    assert.ok(src.includes("admin.services.cardImage.copyUrl"));
    assert.ok(src.includes("onError="));
    assert.ok(src.includes("heroImage: draft.heroImage"));
  });
});

describe("Bug 4: Shared CR reader returns identical values for identity and profile", () => {
  it("resolves canonical, legacy, numeric, and nested CR keys identically across resolveSettings and toClientRecord", () => {
    const cases = [
      {
        label: "canonical key",
        config: { commercialRegistryName: "شركة أصل", commercialRegistryNumber: "1010456789" },
        expectedName: "شركة أصل",
        expectedNumber: "1010456789",
      },
      {
        label: "legacy snake_case key",
        config: { commercial_registry_name: "مؤسسة س", commercial_registry_number: "4030112233" },
        expectedName: "مؤسسة س",
        expectedNumber: "4030112233",
      },
      {
        label: "legacy crNumber / numeric value",
        config: { crNumber: 7051816481 },
        expectedName: "",
        expectedNumber: "7051816481",
      },
      {
        label: "legacy cr_number string",
        config: { cr_number: " 7043321418 " },
        expectedName: "",
        expectedNumber: "7043321418",
      },
      {
        label: "nested brand.commercialRegistryNumber",
        config: {
          brand: {
            name: "BestStore",
            commercialRegistryName: "متجر بيست",
            commercialRegistryNumber: "2050998877",
          },
        },
        expectedName: "متجر بيست",
        expectedNumber: "2050998877",
      },
    ];

    for (const tc of cases) {
      const fromDirect = crMod.readCommercialRegistry(tc.config);
      const fromSettings = settingsMod.resolveSettings(tc.config);
      const fromProfile = tenantMod.toClientRecord({
        tenant_slug: "test-biz",
        config_data: tc.config,
        subscription_status: "active",
      });

      assert.equal(fromDirect.commercialRegistryNumber, tc.expectedNumber, tc.label);
      assert.equal(fromDirect.commercialRegistryName, tc.expectedName, tc.label);
      assert.equal(fromSettings.commercialRegistryNumber, fromProfile.commercialRegistryNumber, tc.label);
      assert.equal(fromSettings.commercialRegistryName, fromProfile.commercialRegistryName, tc.label);
    }
  });

  it("syncs AdminContext after saving identity and reads fresh settings on profile pages", () => {
    const identitySrc = read("mkn-theme/src/app/admin/interface/identity/page.tsx");
    assert.ok(identitySrc.includes("patchClientLocal("));

    const slugProfileSrc = read("mkn-theme/src/app/admin/client/[slug]/page.tsx");
    assert.ok(slugProfileSrc.includes("readCommercialRegistry"));
    assert.ok(slugProfileSrc.includes("/api/settings"));

    const clientProfileSrc = read("mkn-theme/src/app/admin/client/page.tsx");
    assert.ok(clientProfileSrc.includes("readCommercialRegistry"));
    assert.ok(clientProfileSrc.includes("/api/settings"));
  });
});

describe("Bug 5: Admin Arabic default, explicit English choice & localized placeholders", () => {
  it("defaults /admin/** (including /admin/login) to Arabic when only Accept-Language is English", () => {
    assert.equal(i18nResolve.isAdminRoutePath("/admin"), true);
    assert.equal(i18nResolve.isAdminRoutePath("/admin/login"), true);
    assert.equal(i18nResolve.isAdminRoutePath("/admin/requests"), true);
    assert.equal(i18nResolve.isAdminRoutePath("/admin/interface/identity"), true);
    assert.equal(i18nResolve.isAdminRoutePath("/subscriber/rewa"), false);
    assert.equal(i18nResolve.isAdminRoutePath("/"), false);

    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/admin/login",
        acceptLanguage: "en-US,en;q=0.9",
      }),
      "ar"
    );
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/admin/requests",
        acceptLanguage: "en-GB,en;q=0.9",
      }),
      "ar"
    );
  });

  it("respects explicit English choice on /admin/** via ?lang=, cookie, or saved account preference", () => {
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/admin/requests",
        queryLocale: "en",
        acceptLanguage: "ar-SA",
      }),
      "en"
    );
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/admin/requests",
        cookieLocale: "en",
        acceptLanguage: "ar-SA",
      }),
      "en"
    );
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/admin/requests",
        accountLocale: "en",
        acceptLanguage: "ar-SA",
      }),
      "en"
    );
  });

  it("keeps storefront visitor Accept-Language resolution unchanged and matches server/request helper", () => {
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/subscriber/rewa",
        acceptLanguage: "en-US,en;q=0.9",
      }),
      "en"
    );
    assert.equal(
      i18nResolve.resolveLocale({
        pathname: "/",
        acceptLanguage: "en-US,en;q=0.9",
      }),
      "en"
    );

    // Server Request helper agrees on admin vs explicit choice
    const adminReqEnBrowser = new Request("https://www.mken.live/admin/requests", {
      headers: { "accept-language": "en-US,en;q=0.9" },
    });
    assert.equal(i18nServer.getRequestLocale(adminReqEnBrowser), "ar");

    const adminReqCookieEn = new Request("https://www.mken.live/admin/requests", {
      headers: { "accept-language": "ar-SA", cookie: "mkn_lang=en" },
    });
    assert.equal(i18nServer.getRequestLocale(adminReqCookieEn), "en");

    const adminReqQueryEn = new Request("https://www.mken.live/admin/login?lang=en", {
      headers: { "accept-language": "ar-SA" },
    });
    assert.equal(i18nServer.getRequestLocale(adminReqQueryEn), "en");

    const storefrontReqEn = new Request("https://www.mken.live/subscriber/rewa", {
      headers: { "accept-language": "en-US,en;q=0.9" },
    });
    assert.equal(i18nServer.getRequestLocale(storefrontReqEn), "en");
  });

  it("wires pathname consistently in proxy.ts, server.ts, LanguageContext.tsx, and removes English placeholders", () => {
    const proxySrc = read("mkn-theme/src/proxy.ts");
    assert.ok(proxySrc.includes("PATHNAME_HEADER"));
    assert.ok(proxySrc.includes("pathname,"));

    const langCtxSrc = read("mkn-theme/src/context/LanguageContext.tsx");
    assert.ok(langCtxSrc.includes("pathname: currentPath"));

    const langCardSrc = read("mkn-theme/src/components/admin/StorefrontLanguageSettingsCard.tsx");
    assert.equal(langCardSrc.includes('placeholder="Subtitle in English"'), false);
    assert.equal(langCardSrc.includes('placeholder="About your business in English"'), false);
    assert.equal(langCardSrc.includes('"Business Name"'), false);

    const loginSrc = read("mkn-theme/src/app/admin/login/page.tsx");
    assert.equal(loginSrc.includes('placeholder="you@example.com"'), false);

    const arKeys = Object.keys(adminAr).sort();
    const enKeys = Object.keys(adminEn).sort();
    assert.deepEqual(enKeys, arKeys);
    for (const key of enKeys) {
      assert.equal(/\bmakkan\b/i.test(adminEn[key]), false, `Forbidden brand name in ${key}`);
    }
  });
});
