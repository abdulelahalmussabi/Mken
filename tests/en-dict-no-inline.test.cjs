#!/usr/bin/env node
"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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

describe("English dictionary is not embedded in RootLayout HTML/RSC payload", () => {
  it("removes enDictionary/initialDictionary from RootLayout and LanguageProvider, preloading only for English", () => {
    const layoutSrc = read("mkn-theme/src/app/layout.tsx");
    assert.equal(
      layoutSrc.includes("enDictionary"),
      false,
      "RootLayout must not import or pass enDictionary into client props"
    );
    assert.equal(
      layoutSrc.includes("initialDictionary"),
      false,
      "RootLayout must not pass initialDictionary to LanguageProvider"
    );
    assert.ok(
      layoutSrc.includes('import { preload } from "react-dom"'),
      "RootLayout must use ReactDOM preload for the English-only asset"
    );
    assert.ok(
      layoutSrc.includes('if (locale === "en")') &&
        layoutSrc.includes("preload(EN_DICTIONARY_SCRIPT_URL"),
      "RootLayout must preload EN_DICTIONARY_SCRIPT_URL only on English requests"
    );
    assert.ok(
      layoutSrc.includes('<script src={EN_DICTIONARY_SCRIPT_URL} />'),
      "RootLayout must emit the English dictionary script tag only when locale === \"en\""
    );
    assert.ok(
      layoutSrc.includes("<LanguageProvider initialLocale={locale}>"),
      "RootLayout must pass only initialLocale to LanguageProvider"
    );

    const langCtxSrc = read("mkn-theme/src/context/LanguageContext.tsx");
    assert.equal(
      langCtxSrc.includes("initialDictionary"),
      false,
      "Unused initialDictionary prop should be removed from LanguageProvider"
    );
    assert.equal(
      langCtxSrc.includes("dictionaries/en"),
      false,
      "LanguageProvider must never statically import the English dictionary"
    );

    const vercelConfig = JSON.parse(read("mkn-theme/vercel.json"));
    assert.deepEqual(
      vercelConfig.regions,
      ["bom1"],
      'mkn-theme/vercel.json must keep "regions": ["bom1"]'
    );
  });

  it("serves the full English dictionary from a static, immutable, content-hashed /api/i18n/en asset", async () => {
    const cache = new Map();
    const enAsset = loadTs("mkn-theme/src/lib/i18n/en-asset.ts", {}, cache);
    const routeMod = loadTs("mkn-theme/src/app/api/i18n/en/route.ts", {}, cache);
    const { enDictionary } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/index.ts", {}, cache);

    assert.equal(routeMod.dynamic, "force-static");
    assert.match(enAsset.EN_DICTIONARY_VERSION, /^[a-f0-9]{12}$/);
    assert.equal(enAsset.EN_DICTIONARY_SCRIPT_URL, `/api/i18n/en?v=${enAsset.EN_DICTIONARY_VERSION}`);

    const res = routeMod.GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/javascript; charset=utf-8");
    const cc = res.headers.get("cache-control") || "";
    assert.ok(cc.includes("public") && cc.includes("immutable") && cc.includes("max-age=31536000"), cc);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("etag"), `"${enAsset.EN_DICTIONARY_VERSION}"`);

    const body = await res.text();
    assert.equal(body.includes("<"), false, "Serialized JS asset must escape '<' characters");

    const sandbox = { window: {} };
    vm.runInNewContext(body, sandbox);
    const loaded = sandbox.window.__MKEN_EN_DICT__;
    assert.ok(loaded && typeof loaded === "object", "Script must populate window.__MKEN_EN_DICT__");
    assert.deepEqual(Object.keys(loaded).sort(), Object.keys(enDictionary).sort());
    assert.equal(loaded["brand.name"], "Mken");
    assert.equal(loaded["admin.requests.statPublished"], "Published");
  });

  it("supports synchronous English SSR and synchronous English client hydration without Arabic fallback", async () => {
    const cache = new Map();
    const i18nIndex = loadTs("mkn-theme/src/lib/i18n/index.ts", {}, cache);
    const enAsset = loadTs("mkn-theme/src/lib/i18n/en-asset.ts", {}, cache);
    const registry = loadTs("mkn-theme/src/lib/i18n/client-registry.ts", {}, cache);
    registry.registerClientDictionary("ar", i18nIndex.arDictionary);

    // 1. Server (typeof window === "undefined"): SSR reads enDictionary via SSR_EN_DICT_SYMBOL
    assert.equal(typeof globalThis.window, "undefined");
    assert.equal(registry.getRegisteredDictionary("en")?.["brand.name"], "Mken");
    const ssrEnT = registry.createClientTranslator("en");
    const ssrArT = registry.createClientTranslator("ar");
    assert.equal(ssrEnT("nav.whyMken"), i18nIndex.enDictionary["nav.whyMken"]);
    assert.equal(ssrArT("nav.whyMken"), i18nIndex.arDictionary["nav.whyMken"]);

    // 2. Client English hydration: window.__MKEN_EN_DICT__ populated by /api/i18n/en script before hydrateRoot
    const freshClientCache = new Map();
    const clientRegistry = loadTs("mkn-theme/src/lib/i18n/client-registry.ts", {}, freshClientCache);
    clientRegistry.registerClientDictionary("ar", i18nIndex.arDictionary);

    const prevWindow = globalThis.window;
    try {
      const mockWindow = {};
      vm.runInNewContext(enAsset.EN_DICTIONARY_SCRIPT_BODY, { window: mockWindow });
      globalThis.window = mockWindow;

      assert.equal(clientRegistry.getRegisteredDictionary("en")?.["brand.name"], "Mken");
      const hydratedEnT = clientRegistry.createClientTranslator("en");
      assert.equal(hydratedEnT("nav.whyMken"), i18nIndex.enDictionary["nav.whyMken"]);
      assert.equal(hydratedEnT("admin.login.title"), i18nIndex.enDictionary["admin.login.title"]);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }

    // 3. Client Arabic load -> lazy switch to English without preloaded window dict
    const lazyClientCache = new Map();
    const lazyRegistry = loadTs("mkn-theme/src/lib/i18n/client-registry.ts", {}, lazyClientCache);
    lazyRegistry.registerClientDictionary("ar", i18nIndex.arDictionary);

    const prevWin2 = globalThis.window;
    try {
      globalThis.window = {};
      assert.equal(lazyRegistry.getRegisteredDictionary("en"), undefined);
      const loadedEn = await lazyRegistry.loadClientDictionary("en");
      assert.equal(loadedEn["brand.name"], "Mken");
      assert.equal(
        lazyRegistry.createClientTranslator("en")("nav.whyMken"),
        i18nIndex.enDictionary["nav.whyMken"]
      );
    } finally {
      if (prevWin2 === undefined) delete globalThis.window;
      else globalThis.window = prevWin2;
    }
  });

  it("keeps admin routes defaulting to Arabic regardless of Accept-Language", () => {
    const resolveMod = loadTs("mkn-theme/src/lib/i18n/resolve.ts", {}, new Map());
    assert.equal(
      resolveMod.resolveLocale({
        acceptLanguage: "en-US,en;q=0.9",
        pathname: "/admin/login",
      }),
      "ar"
    );
    assert.equal(
      resolveMod.resolveLocale({
        queryLocale: "en",
        acceptLanguage: "en-US,en;q=0.9",
        pathname: "/admin/login",
      }),
      "en"
    );
  });
});
