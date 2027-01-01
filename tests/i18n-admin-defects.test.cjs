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
      jsx: ts.JsxEmit.React,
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
        path.join(base, "index.tsx"),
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

const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", commonStubs, new Map());
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", commonStubs, new Map());
const { publicAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/public.ts", commonStubs, new Map());
const { publicEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/public.ts", commonStubs, new Map());

function makeMockNextResponse() {
  return {
    json(body, init = {}) {
      const setCookies = [];
      const headersMap = new Map();
      const cookieBag = [];
      return {
        status: init.status || 200,
        headers: {
          set(k, v) {
            headersMap.set(k.toLowerCase(), v);
          },
          get(k) {
            return headersMap.get(k.toLowerCase()) ?? null;
          },
          append(k, v) {
            if (k.toLowerCase() === "set-cookie") setCookies.push(v);
          },
          getSetCookie() {
            return [...setCookies];
          },
        },
        cookies: {
          set(name, value, opts) {
            cookieBag.push({ name, value, opts });
          },
          getAll() {
            return [...cookieBag];
          },
        },
        json: async () => body,
      };
    },
  };
}

describe("Defect 1: /admin/interface/pages translates UI descriptions and labels merchant menu names", () => {
  const PAGE_IDS = ["home", "about", "services", "work", "contact"];
  const ARABIC_RE = /[\u0600-\u06FF]/;

  it("provides Arabic and English dictionary labels and descriptions for all five pages", () => {
    for (const id of PAGE_IDS) {
      const labelKey = `admin.pages.meta.${id}.label`;
      const descKey = `admin.pages.meta.${id}.desc`;
      assert.ok(adminAr[labelKey] && adminAr[labelKey].trim().length > 0, `Missing AR ${labelKey}`);
      assert.ok(adminEn[labelKey] && adminEn[labelKey].trim().length > 0, `Missing EN ${labelKey}`);
      assert.ok(adminAr[descKey] && adminAr[descKey].trim().length > 0, `Missing AR ${descKey}`);
      assert.ok(adminEn[descKey] && adminEn[descKey].trim().length > 0, `Missing EN ${descKey}`);
      assert.equal(ARABIC_RE.test(adminEn[labelKey]), false, `EN ${labelKey} must not contain Arabic`);
      assert.equal(ARABIC_RE.test(adminEn[descKey]), false, `EN ${descKey} must not contain Arabic`);
    }
    assert.ok(adminAr["admin.pages.merchantContentBadge"]);
    assert.ok(adminEn["admin.pages.merchantContentBadge"]);
    assert.equal(ARABIC_RE.test(adminEn["admin.pages.merchantContentBadge"]), false);
    assert.ok(adminAr["admin.pages.menuNameLabel"].includes("{page}"));
    assert.ok(adminEn["admin.pages.menuNameLabel"].includes("{page}"));
  });

  it("renders dictionary-translated descriptions and explicit merchant-content labels in pages/page.tsx", () => {
    const src = read("mkn-theme/src/app/admin/interface/pages/page.tsx");
    assert.ok(src.includes("PAGE_DESC_KEYS"), "pages/page.tsx must map page IDs to description keys");
    assert.ok(src.includes("PAGE_LABEL_KEYS"), "pages/page.tsx must map page IDs to label keys");
    assert.equal(
      src.includes("{meta.description}"),
      false,
      "pages/page.tsx must not render hardcoded Arabic meta.description"
    );
    assert.ok(src.includes('admin.pages.merchantContentBadge'));
    assert.ok(src.includes('admin.pages.menuNameLabel'));
    assert.ok(src.includes('admin.pages.menuNameAria'));
    // Merchant-entered menu name values stay untouched as content
    assert.ok(src.includes("value={labelDrafts[id]}"));
  });
});

describe("Defect 2: Admin tab title follows active language without mixed Arabic/English", () => {
  async function loadAdminMetadataWith({ cookieLocale = null, acceptLanguage = "en-US,en;q=0.9", queryLocale = null }) {
    const i18nIndex = loadTs("mkn-theme/src/lib/i18n/index.ts", commonStubs, new Map());
    const serverStub = {
      getServerI18n: async (opts = {}) => {
        const locale = i18nIndex.resolveLocale({
          queryLocale,
          cookieLocale,
          acceptLanguage,
          pathname: opts.pathname ?? "/admin",
          ignoreAcceptLanguage: opts.ignoreAcceptLanguage,
        });
        return {
          locale,
          dir: i18nIndex.localeDir(locale),
          t: i18nIndex.createTranslator(locale),
        };
      },
    };
    const layoutMod = loadTs(
      "mkn-theme/src/app/admin/layout.tsx",
      {
        ...commonStubs,
        "@/components/AdminLayout": { default: () => null },
        "@/lib/mken/seo": { noIndexRobots: { index: false, follow: false } },
        "@/lib/i18n/server": serverStub,
      },
      new Map()
    );
    return layoutMod.generateMetadata();
  }

  it("defaults admin tab title to pure Arabic even when Accept-Language is English", async () => {
    const meta = await loadAdminMetadataWith({ acceptLanguage: "en-US,en;q=0.9" });
    assert.equal(meta.title.absolute, "لوحة الإدارة | مكّن");
  });

  it("renders pure English admin tab title on explicit English choice (never mixed)", async () => {
    const fromCookie = await loadAdminMetadataWith({ cookieLocale: "en", acceptLanguage: "ar-SA" });
    assert.equal(fromCookie.title.absolute, "Admin Panel | Mken");

    const fromQuery = await loadAdminMetadataWith({ queryLocale: "en", acceptLanguage: "ar-SA" });
    assert.equal(fromQuery.title.absolute, "Admin Panel | Mken");

    const fromArCookie = await loadAdminMetadataWith({ cookieLocale: "ar", acceptLanguage: "en-US" });
    assert.equal(fromArCookie.title.absolute, "لوحة الإدارة | مكّن");
  });

  it("keeps client document.title synchronized in AdminLayout on language switches", () => {
    const layoutSrc = read("mkn-theme/src/components/AdminLayout.tsx");
    assert.ok(layoutSrc.includes('document.title = `${t("admin.title")} | ${t("brand.name")}`'));
    assert.ok(layoutSrc.includes("dir={dir}"));
  });
});

describe("Defect 3: Request filter counts use Bidi isolation so parentheses render as (0)", () => {
  it("isolates source filter counts with <bdi dir=\"ltr\"> and sets dir={dir} on the filter bar", () => {
    const src = read("mkn-theme/src/app/admin/requests/page.tsx");
    assert.ok(src.includes("const { locale, dir, t } = useLanguage();"));
    assert.ok(src.includes('<div dir={dir} className="space-y-6 text-start">'));
    assert.ok(src.includes('<div dir={dir} className="flex flex-wrap gap-2">'));
    assert.ok(
      src.includes('<bdi dir="ltr" className="tabular-nums">\n                  ({summary.total})') ||
        src.includes('<bdi dir="ltr" className="tabular-nums">\r\n                  ({summary.total})'),
      "All Sources count must be bidi-isolated inside <bdi dir=\"ltr\">"
    );
    assert.ok(
      src.includes('<bdi dir="ltr" className="tabular-nums">\n                    ({summary.bySource[src]})') ||
        src.includes('<bdi dir="ltr" className="tabular-nums">\r\n                    ({summary.bySource[src]})'),
      "Per-source counts must be bidi-isolated inside <bdi dir=\"ltr\">"
    );
    assert.equal(
      src.includes('{t("admin.requests.allSources")} {summary ? `(${summary.total})` : ""}'),
      false,
      "Unisolated inline count template must be removed"
    );
  });
});

describe("Defect 4: /admin/interface/identity business dropdown loading, operator scope, and empty/error UX", () => {
  function loadClientsRoute({ session, boundTenant = null, dbRows = [], dbThrows = false }) {
    const tenantMod = loadTs("mkn-theme/src/lib/mken/tenant.ts", commonStubs, new Map());
    const mockDb = {
      from() {
        return {
          select() {
            if (dbThrows) throw new Error("Simulated DB outage");
            return Promise.resolve({ data: dbRows, error: null });
          },
        };
      },
    };
    const patchedTenantMod = loadTs(
      "mkn-theme/src/lib/mken/tenant.ts",
      {
        ...commonStubs,
        "@supabase/supabase-js": { createClient: () => mockDb },
      },
      new Map()
    );
    // Ensure getServiceRoleDb returns mockDb by temporarily setting env vars during call
    const routeMod = loadTs(
      "mkn-theme/src/app/api/clients/route.ts",
      {
        ...commonStubs,
        "next/server": { NextResponse: makeMockNextResponse() },
        "@/lib/auth/session": {
          readAdminSession: async () => session,
          sha256Hex: async (v) => v,
        },
        "@/lib/mken/bound-host": {
          resolveBoundTenant: async () => boundTenant,
        },
        "@/lib/mken/tenant": {
          ...tenantMod,
          fetchTenants: async () => {
            if (dbThrows) {
              const prevUrl = process.env.SUPABASE_URL;
              const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
              process.env.SUPABASE_URL = "https://example.supabase.co";
              process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
              try {
                return await patchedTenantMod.fetchTenants();
              } finally {
                if (prevUrl === undefined) delete process.env.SUPABASE_URL;
                else process.env.SUPABASE_URL = prevUrl;
                if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
                else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
              }
            }
            const prevUrl = process.env.SUPABASE_URL;
            const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
            process.env.SUPABASE_URL = "https://example.supabase.co";
            process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
            try {
              return await patchedTenantMod.fetchTenants();
            } finally {
              if (prevUrl === undefined) delete process.env.SUPABASE_URL;
              else process.env.SUPABASE_URL = prevUrl;
              if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
              else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
            }
          },
        },
      },
      new Map()
    );
    return routeMod;
  }

  it("loads businesses for operator on platform host, survives malformed rows, and strips huge data-URI logos", async () => {
    const hugeLogo = `data:image/png;base64,${"A".repeat(250_000)}`;
    const route = loadClientsRoute({
      session: { email: "muse@mken.live", role: "operator" },
      dbRows: [
        {
          tenant_slug: "saj",
          config_data: {
            brand: { name: "مطعم صاج", logo: hugeLogo },
            heroImage: hugeLogo,
            adminPasswordHash: "secret-hash-must-not-leak",
          },
        },
        {
          tenant_slug: "malformed-row",
          config_data: {
            brand: { name: 12345 },
            locationConfig: { primaryLocation: null, branches: [null, "bad-branch"] },
          },
        },
        {
          tenant_slug: "_mken_platform",
          config_data: { brand: { name: "Platform" } },
        },
      ],
    });

    const res = await route.GET(new Request("https://www.mken.live/api/clients"));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.clients) && data.clients.length >= 2);
    const saj = data.clients.find((c) => c.slug === "saj");
    assert.ok(saj, "Operator must receive valid businesses");
    assert.equal(saj.name, "مطعم صاج");
    assert.equal(saj.logo, "", "Inline data: URI logo must be stripped from list payload");
    assert.equal(saj.heroImage, "", "Inline data: URI heroImage must be stripped from list payload");
    assert.equal("adminPassword" in saj, false);
    assert.equal(
      data.clients.some((c) => c.slug === "_mken_platform"),
      false,
      "Platform internal row must never appear"
    );
    const rewa = data.clients.find((c) => c.slug === "rewa");
    assert.ok(rewa && rewa.logo.includes("/brand/rewa.png"), "Non-data URL logos stay intact");
  });

  it("enforces strict tenant isolation for client admins and fails closed for operators on bound hosts", async () => {
    const unauth = loadClientsRoute({ session: null });
    assert.equal((await unauth.GET(new Request("https://www.mken.live/api/clients"))).status, 401);

    const operatorOnBound = loadClientsRoute({
      session: { email: "muse@mken.live", role: "operator" },
      boundTenant: "rewa",
    });
    assert.equal(
      (await operatorOnBound.GET(new Request("https://rewa.mken.live/api/clients"))).status,
      403
    );

    const merchant = loadClientsRoute({
      session: { email: "rewa@mken.live", role: "client", clientSlug: "rewa" },
      dbRows: [
        { tenant_slug: "rewa", config_data: { brand: { name: "رواء" } } },
        { tenant_slug: "other-biz", config_data: { brand: { name: "أخرى" } } },
      ],
    });
    const merchantRes = await merchant.GET(new Request("https://www.mken.live/api/clients"));
    assert.equal(merchantRes.status, 200);
    const merchantData = await merchantRes.json();
    assert.deepEqual(
      merchantData.clients.map((c) => c.slug),
      ["rewa"],
      "Client admin must only ever see its own business"
    );
  });

  it("releases Effect 2 fetch lock on cancel, tracks clientsError, and shows explicit empty/error states", () => {
    const adminCtxSrc = read("mkn-theme/src/context/AdminContext.tsx");
    assert.ok(adminCtxSrc.includes("clientsError: string | null"));
    assert.ok(adminCtxSrc.includes("clientsRetryTick"));
    assert.ok(adminCtxSrc.includes("if (!completed && clientsStartedForGen.current === gen)"));

    const tabsSrc = read("mkn-theme/src/components/AdminPageTabs.tsx");
    assert.ok(tabsSrc.includes('data-testid="admin-clients-error"'));
    assert.ok(tabsSrc.includes('data-testid="admin-clients-empty"'));
    assert.ok(tabsSrc.includes('admin.clients.loadError'));
    assert.ok(tabsSrc.includes('admin.clients.emptyOperatorHint'));
    assert.ok(tabsSrc.includes('refreshClients()'));

    const identitySrc = read("mkn-theme/src/app/admin/interface/identity/page.tsx");
    assert.ok(identitySrc.includes("clientsError"));
    assert.ok(identitySrc.includes("clientsLoading"));
    assert.ok(identitySrc.includes('admin.clients.emptyOperatorHint'));
  });
});

describe("Defect 5: Public homepage English persists across full reload and syncs with panel", () => {
  it("applyLocaleCookie clears host-only duplicates on *.mken.live and sets domain cookie", () => {
    const cookieHelper = loadTs("mkn-theme/src/lib/i18n/cookie-response.ts", commonStubs, new Map());
    const NextResponse = makeMockNextResponse();

    const prodRes = NextResponse.json({ ok: true });
    cookieHelper.applyLocaleCookie(
      prodRes,
      "en",
      new Request("https://www.mken.live/", {
        headers: { "x-forwarded-host": "www.mken.live", "x-forwarded-proto": "https" },
      })
    );
    const setCookies = prodRes.headers.getSetCookie();
    assert.equal(setCookies.length, 2, "Must expire host-only shadow cookie and set .mken.live cookie");
    assert.ok(setCookies[0].includes("mkn_lang=; Path=/; Max-Age=0"));
    assert.ok(!setCookies[0].includes("Domain="));
    assert.ok(setCookies[1].includes("mkn_lang=en; Path=/; Max-Age=31536000; SameSite=Lax; Domain=.mken.live; Secure"));

    const localRes = NextResponse.json({ ok: true });
    cookieHelper.applyLocaleCookie(
      localRes,
      "en",
      new Request("http://localhost:3000/", { headers: { host: "localhost:3000" } })
    );
    assert.equal(localRes.cookies.getAll().length, 1);
    assert.equal(localRes.cookies.getAll()[0].name, "mkn_lang");
    assert.equal(localRes.cookies.getAll()[0].value, "en");
    assert.equal(localRes.cookies.getAll()[0].opts.domain, undefined);
  });

  it("POST /api/locale persists cookie for visitors and syncs authenticated admin/staff preference", async () => {
    const savedCalls = [];
    let currentAdminSession = { email: "muse@mken.live", role: "operator" };
    const route = loadTs(
      "mkn-theme/src/app/api/locale/route.ts",
      {
        ...commonStubs,
        "next/server": { NextResponse: makeMockNextResponse() },
        "@/lib/auth/session": {
          readAdminSession: async () => currentAdminSession,
          readStaffSession: async () => null,
        },
        "@/lib/i18n/user-locale-store": {
          saveUserLocalePreference: async (subjectType, subjectKey, locale, tenantSlug) => {
            savedCalls.push({ subjectType, subjectKey, locale, tenantSlug });
            return { persisted: true, fallbackCookieOnly: false };
          },
        },
      },
      new Map()
    );

    const badRes = await route.POST(
      new Request("https://www.mken.live/api/locale", {
        method: "POST",
        headers: { "content-type": "application/json", host: "www.mken.live" },
        body: JSON.stringify({ locale: "fr" }),
      })
    );
    assert.equal(badRes.status, 400);

    const opRes = await route.POST(
      new Request("https://www.mken.live/api/locale", {
        method: "POST",
        headers: { "content-type": "application/json", host: "www.mken.live" },
        body: JSON.stringify({ locale: "en" }),
      })
    );
    assert.equal(opRes.status, 200);
    const opData = await opRes.json();
    assert.equal(opData.success, true);
    assert.equal(opData.locale, "en");
    assert.equal(opData.syncedAdmin, true);
    assert.equal(savedCalls.length, 1);
    assert.deepEqual(savedCalls[0], {
      subjectType: "admin",
      subjectKey: "muse@mken.live",
      locale: "en",
      tenantSlug: undefined,
    });
    assert.ok(
      opRes.headers.getSetCookie().some((c) => c.includes("mkn_lang=en") && c.includes("Domain=.mken.live"))
    );

    currentAdminSession = null;
    const anonRes = await route.POST(
      new Request("https://www.mken.live/api/locale", {
        method: "POST",
        headers: { "content-type": "application/json", host: "www.mken.live" },
        body: JSON.stringify({ locale: "en" }),
      })
    );
    assert.equal(anonRes.status, 200);
    const anonData = await anonRes.json();
    assert.equal(anonData.syncedAdmin, false);
    assert.equal(savedCalls.length, 1);
  });

  it("prevents stale account metadata from reverting explicit homepage choices and preserves Arabic admin default", () => {
    const langCtxSrc = read("mkn-theme/src/context/LanguageContext.tsx");
    assert.ok(langCtxSrc.includes("export function hasExplicitClientLocaleChoice()"));
    assert.ok(langCtxSrc.includes('fetch("/api/locale"'));
    assert.ok(langCtxSrc.includes("keepalive: true"));
    assert.ok(langCtxSrc.includes("Max-Age=0"));

    const adminCtxSrc = read("mkn-theme/src/context/AdminContext.tsx");
    assert.ok(adminCtxSrc.includes("!hasExplicitClientLocaleChoice()"));

    const appCtxSrc = read("mkn-theme/src/context/AppContext.tsx");
    assert.ok(appCtxSrc.includes("!hasExplicitClientLocaleChoice()"));
    assert.ok(appCtxSrc.includes("LOCALE_CHANGED_EVENT"));

    const resolveMod = loadTs("mkn-theme/src/lib/i18n/resolve.ts", commonStubs, new Map());
    assert.equal(
      resolveMod.resolveLocale({ pathname: "/admin/requests", acceptLanguage: "en-US,en;q=0.9" }),
      "ar"
    );
    assert.equal(
      resolveMod.resolveLocale({
        pathname: "/admin/requests",
        cookieLocale: "en",
        acceptLanguage: "ar-SA",
      }),
      "en"
    );
    assert.equal(
      resolveMod.resolveLocale({
        pathname: "/",
        cookieLocale: "en",
        acceptLanguage: "ar-SA",
      }),
      "en"
    );
  });
});

describe("Defect 6: Ultra badge deduplication in English without altering plans or prices", () => {
  it("keeps 'Most Popular' unique to Ultra in English and distinct from Maps service badge", () => {
    assert.equal(publicAr["public.home.services.maps.badge"], "الأكثر طلباً");
    assert.equal(publicEn["public.home.services.maps.badge"], "Most Requested");
    assert.notEqual(
      publicEn["public.home.services.maps.badge"],
      publicEn["public.pricing.ultraBadge"],
      "Homepage Maps service badge must not duplicate Ultra plan's Most Popular badge"
    );
    assert.equal(publicAr["public.pricing.ultraBadge"], "الأكثر اختياراً");
    assert.equal(publicEn["public.pricing.ultraBadge"], "Most Popular");

    const planPricesSrc = read("mkn-theme/src/components/marketing/PlanPrices.tsx");
    assert.ok(planPricesSrc.includes('t("public.pricing.ultraBadge")'));

    const plansMod = loadTs("mkn-theme/src/lib/mken/plans.ts", commonStubs, new Map());
    assert.equal(plansMod.PLANS_BY_ID.saver.annualPriceSar, 898);
    assert.equal(plansMod.PLANS_BY_ID.pro.monthlyPriceSar, 169);
    assert.equal(plansMod.PLANS_BY_ID.pro.annualPriceSar, 1599);
    assert.equal(plansMod.PLANS_BY_ID.ultra.monthlyPriceSar, 219);
    assert.equal(plansMod.PLANS_BY_ID.ultra.annualPriceSar, 1999);
    assert.equal(plansMod.PLANS_BY_ID.ultimate.monthlyPriceSar, 259);
    assert.equal(plansMod.PLANS_BY_ID.ultimate.annualPriceSar, 2399);
    assert.equal(plansMod.PLANS_BY_ID.ultra.badgeAr, "الأكثر اختياراً");
  });
});
