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

const tenantMod = loadTs("mkn-theme/src/lib/mken/tenant.ts", commonStubs, new Map());
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", commonStubs, new Map());
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", commonStubs, new Map());

describe("Operator published counter: /api/admin/requests & /admin/requests", () => {
  const sampleTenantRows = [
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
        enabledActivities: ["legal"],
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
    // Unclaimed / pending previews must NOT be counted as published
    {
      tenant_slug: "preview-unclaimed",
      business_name: "Unclaimed Shop",
      claim_status: "unclaimed",
      config_data: { brand: { name: "Unclaimed Shop" } },
      created_at: "2026-12-25T10:00:00Z",
    },
    {
      tenant_slug: "preview-pending",
      business_name: "Pending Preview",
      config_data: {
        brand: { name: "Pending Preview" },
        preview: { claimStatus: "pending" },
      },
      created_at: "2026-12-26T10:00:00Z",
    },
    // Platform slugs must NOT be counted as published
    { tenant_slug: "admin", business_name: "Admin", config_data: {} },
    { tenant_slug: "mken", business_name: "Mken", config_data: {} },
    { tenant_slug: "default", business_name: "Default", config_data: {} },
    { tenant_slug: "_mken_platform", business_name: "Platform", config_data: {} },
  ];

  function createRequestsRoute() {
    function mockQuery(resultData) {
      const chain = {
        select() {
          return chain;
        },
        neq() {
          return chain;
        },
        in() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return Promise.resolve({ data: resultData, error: null });
        },
      };
      return chain;
    }

    const mockDb = {
      from(table) {
        if (table === "mken_saas_clients") return mockQuery(sampleTenantRows);
        return mockQuery([]);
      },
    };

    return loadTs(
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
  }

  it("returns publishedCount equal to publishedTenants.length for every status filter", async () => {
    const routeMod = createRequestsRoute();

    const pubRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=published")
    );
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.success, true);
    assert.equal(Array.isArray(pubData.publishedTenants), true);
    assert.equal(pubData.publishedTenants.length, 3);
    assert.equal(pubData.publishedCount, pubData.publishedTenants.length);
    assert.equal(pubData.summary.publishedCount, pubData.publishedTenants.length);

    const otherUrls = [
      "https://www.mken.live/api/admin/requests",
      "https://www.mken.live/api/admin/requests?status=all",
      "https://www.mken.live/api/admin/requests?status=new",
      "https://www.mken.live/api/admin/requests?status=in_progress",
      "https://www.mken.live/api/admin/requests?status=awaiting_client_review",
      "https://www.mken.live/api/admin/requests?status=needs_changes",
      "https://www.mken.live/api/admin/requests?status=pending_activities",
      "https://www.mken.live/api/admin/requests?onboardingStatus=new",
    ];

    for (const url of otherUrls) {
      const res = await routeMod.GET(new Request(url));
      assert.equal(res.status, 200, url);
      const data = await res.json();
      assert.equal(data.success, true, url);
      assert.equal(
        data.publishedCount,
        pubData.publishedTenants.length,
        `publishedCount must match published list length on ${url}`
      );
      assert.equal(data.summary.publishedCount, pubData.publishedTenants.length, url);
    }
  });

  it("applies the same search query handling to publishedCount and publishedTenants across filters", async () => {
    const routeMod = createRequestsRoute();

    const pubSearchRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=published&q=best")
    );
    const pubSearchData = await pubSearchRes.json();
    assert.equal(pubSearchData.publishedTenants.length, 1);
    assert.equal(pubSearchData.publishedCount, 1);

    const newSearchRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=new&q=best")
    );
    const newSearchData = await newSearchRes.json();
    assert.equal(newSearchData.publishedCount, pubSearchData.publishedTenants.length);

    const noneSearchRes = await routeMod.GET(
      new Request("https://www.mken.live/api/admin/requests?status=all&q=zzz-no-match")
    );
    const noneSearchData = await noneSearchRes.json();
    assert.equal(noneSearchData.publishedCount, 0);
  });

  it("renders the published counter linking to ?status=published with Arabic & English dictionary keys", () => {
    assert.equal(adminAr["admin.requests.statPublished"], "منشورة");
    assert.equal(adminEn["admin.requests.statPublished"], "Published");

    const src = read("mkn-theme/src/app/admin/requests/page.tsx");
    assert.ok(src.includes('t("admin.requests.statPublished")'));
    assert.ok(src.includes("/admin/requests?status=published"));
    assert.ok(src.includes("publishedCount"));
    // Existing counters remain intact
    assert.ok(src.includes('t("admin.requests.statTotal")'));
    assert.ok(src.includes('t("admin.requests.statNew")'));
    assert.ok(src.includes('t("admin.requests.statInProgress")'));
    assert.ok(src.includes('t("admin.requests.statAwaitingReview")'));
    assert.ok(src.includes('t("admin.requests.statApprovedFollowup")'));
  });
});

describe("AdminContext & AdminLayout: eliminate session -> clients and route fetch waterfalls", () => {
  it("starts /api/clients in parallel with /api/admin/session without waiting for authLoading", () => {
    const src = read("mkn-theme/src/context/AdminContext.tsx");
    const sessionIdx = src.indexOf('fetch("/api/admin/session"');
    const clientsIdx = src.indexOf('fetch("/api/clients"');
    assert.ok(sessionIdx > -1, "AdminContext must fetch /api/admin/session");
    assert.ok(clientsIdx > -1, "AdminContext must fetch /api/clients");

    // Extract the bootstrap effect containing /api/admin/session
    const bootstrapEnd = src.indexOf("}, [needsAdminSession]);", sessionIdx);
    assert.ok(bootstrapEnd > sessionIdx, "Bootstrap effect must depend on [needsAdminSession]");
    const bootstrapBlock = src.slice(sessionIdx, bootstrapEnd);
    assert.ok(
      bootstrapBlock.includes('fetch("/api/clients"'),
      "/api/clients must be started in parallel inside the same bootstrap effect as /api/admin/session"
    );
    assert.ok(
      bootstrapBlock.includes("if (!resolvedSession)") && bootstrapBlock.includes("setClients([])"),
      "AdminContext must discard clients if session turns out to be missing"
    );
    assert.ok(
      src.includes("clearAdminPrefetchCache()") && src.includes("clearStoredAdminClient()"),
      "AdminContext must clear prefetch cache and stored client on logout"
    );
    assert.ok(
      src.includes("fetchPlatformTheme()"),
      "AdminContext must share the deduplicated /api/platform/theme fetch"
    );
  });

  it("prefetches active admin route data while authLoading is true without exposing admin UI", () => {
    const layoutSrc = read("mkn-theme/src/components/AdminLayout.tsx");
    assert.ok(layoutSrc.includes("prefetchAdminRouteData(pathname, searchParams)"));
    assert.ok(
      layoutSrc.includes("if (authLoading || !session)"),
      "AdminLayout must keep blocking admin chrome until session is verified"
    );
  });

  it("deduplicates /api/platform/theme and skips public client probes on admin routes", () => {
    const occSrc = read("mkn-theme/src/context/OccasionContext.tsx");
    assert.ok(occSrc.includes("fetchPlatformTheme()"));
    assert.ok(occSrc.includes("isAdminPathname(pathname)"));

    const bannerSrc = read("mkn-theme/src/components/occasions/OccasionBanner.tsx");
    assert.ok(bannerSrc.includes("useTenantPublicAds(isAdminRoute ? null : currentSlug)"));
  });
});

describe("Operator-used admin pages: no authLoading gate on initial fetch, dedupe & no refetch skeletons", () => {
  const pages = [
    {
      rel: "mkn-theme/src/app/admin/requests/page.tsx",
      forbidden: ["if (authLoading || !session", "if (authLoading) return;\n    setLoading"],
      required: ["consumeAdminJson", "lastFetchedUrlRef", "hasLoadedRequests", "hasLoadedPublished"],
    },
    {
      rel: "mkn-theme/src/app/admin/settings/page.tsx",
      forbidden: ["if (authLoading) return;\n    if (!tenant)", "[tenant, query, isOperator, _t]"],
      required: ["useAdminTenant", "consumeAdminJson", "lastFetchedSettingsRef", "showInitialSkeleton"],
    },
    {
      rel: "mkn-theme/src/app/admin/services/page.tsx",
      forbidden: ["if (authLoading) return;"],
      required: ["consumeAdminJson", "lastFetchedTenantRef", "showInitialSkeleton"],
    },
    {
      rel: "mkn-theme/src/app/admin/interface/identity/page.tsx",
      forbidden: ["if (authLoading) return;"],
      required: ["consumeAdminJson", "lastFetchedTenantRef", "showInitialSkeleton"],
    },
    {
      rel: "mkn-theme/src/app/admin/interface/pages/page.tsx",
      forbidden: ["if (authLoading) return;"],
      required: ["consumeAdminJson", "lastFetchedTenantRef", "showInitialSkeleton"],
    },
    {
      rel: "mkn-theme/src/app/admin/interface/services/page.tsx",
      forbidden: ["if (authLoading) return;"],
      required: ["consumeAdminJson", "lastFetchedTenantRef", "showInitialSkeleton"],
    },
    {
      rel: "mkn-theme/src/app/admin/interface/page.tsx",
      forbidden: ["if (authLoading) return;"],
      required: ["consumeAdminJson", "lastFetchedTenantRef"],
    },
    {
      rel: "mkn-theme/src/app/admin/client/[slug]/page.tsx",
      forbidden: ["if (authLoading || !session || !normalizedSlug) return;"],
      required: ["consumeAdminJson", "lastFetchedSlugRef"],
    },
    {
      rel: "mkn-theme/src/components/AdminPageTabs.tsx",
      forbidden: ["if (authLoading) return;\n    if (!tenant)"],
      required: ["earlyTenant", "consumeAdminJson", "lastFetchedTenantRef", "fetching && loadedTenant !== tenant"],
    },
  ];

  for (const page of pages) {
    it(`${page.rel} starts initial fetch without authLoading gate, dedupes, and preserves data on refetch`, () => {
      const src = read(page.rel).replace(/\r\n/g, "\n");
      for (const bad of page.forbidden) {
        assert.equal(src.includes(bad), false, `${page.rel} must not contain "${bad}"`);
      }
      for (const good of page.required) {
        assert.ok(src.includes(good), `${page.rel} must contain "${good}"`);
      }
    });
  }

  it("buildRequestsApiUrl produces consistent URLs for prefetch and page consumption", () => {
    const prefetchMod = loadTs("mkn-theme/src/lib/mken/admin-prefetch.ts", commonStubs, new Map());
    assert.equal(prefetchMod.buildRequestsApiUrl({ status: "all" }), "/api/admin/requests");
    assert.equal(
      prefetchMod.buildRequestsApiUrl({ status: "approved" }),
      "/api/admin/requests?onboardingStatus=approved"
    );
    assert.equal(
      prefetchMod.buildRequestsApiUrl({ status: "new", source: "trial", q: "saj" }),
      "/api/admin/requests?source=trial&onboardingStatus=new&q=saj"
    );
  });
});

describe("i18n client bundle split: non-active locale loaded lazily", () => {
  it("keeps English dictionary out of RootLayout RSC props, preloads only for en, and keeps core client providers off @/lib/i18n barrel", () => {
    const layoutSrc = read("mkn-theme/src/app/layout.tsx");
    assert.equal(
      layoutSrc.includes("initialDictionary"),
      false,
      "RootLayout must not pass initialDictionary into the RSC payload"
    );
    assert.equal(
      layoutSrc.includes("enDictionary"),
      false,
      "RootLayout must not inline enDictionary into LanguageProvider props"
    );
    assert.ok(
      layoutSrc.includes("EN_DICTIONARY_SCRIPT_URL") &&
        layoutSrc.includes('locale === "en"'),
      "RootLayout must preload and load the English dictionary asset only when locale === \"en\""
    );

    const langCtxSrc = read("mkn-theme/src/context/LanguageContext.tsx");
    assert.equal(
      langCtxSrc.includes("dictionaries/en"),
      false,
      "LanguageContext must not statically import the English dictionary"
    );
    assert.equal(
      langCtxSrc.includes("initialDictionary"),
      false,
      "LanguageContext must not accept an unused initialDictionary prop"
    );
    assert.ok(langCtxSrc.includes("loadClientDictionary"));

    const registrySrc = read("mkn-theme/src/lib/i18n/client-registry.ts");
    assert.ok(registrySrc.includes('import("./dictionaries/en")'));

    for (const rel of [
      "mkn-theme/src/context/LanguageContext.tsx",
      "mkn-theme/src/context/AdminContext.tsx",
      "mkn-theme/src/context/AppContext.tsx",
      "mkn-theme/src/context/OccasionContext.tsx",
    ]) {
      const src = read(rel);
      const runtimeBarrelImport = /^import\s+(?!type\b)\{[^}]*\}\s+from\s+["']@\/lib\/i18n["'];?/m;
      assert.equal(
        runtimeBarrelImport.test(src),
        false,
        `${rel} must not import runtime symbols from the @/lib/i18n barrel`
      );
    }
  });
});
