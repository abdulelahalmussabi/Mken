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

function loadTs(rel, cache = new Map()) {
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
      return loadTs(found, cache);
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

const cache = new Map();
const operatorScope = loadTs("mkn-theme/src/lib/auth/operator-scope.ts", cache);
const adminLanding = loadTs("mkn-theme/src/lib/mken/admin-landing.ts", cache);
const adminNav = loadTs("mkn-theme/src/lib/mken/admin-nav.ts", cache);
const saas = loadTs("mkn-theme/src/lib/mken/saas.ts", cache);
const merchantDashboard = loadTs("mkn-theme/src/lib/mken/merchant-dashboard.ts", cache);
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", cache);
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", cache);

const ACTIVE_PRO_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "pro", status: "active" } },
  { slug: "pro-shop", subscriptionStatus: "active" }
);

const PAGE_ONLY_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "saver", status: "active" } },
  { slug: "saver-shop", subscriptionStatus: "active" }
);

describe("Phase 3.1: Unified /admin/interface/identity page & operator allowlist", () => {
  it("exists and hosts BrandLogoUploader, StorefrontThemeSettingsCard, WorkingHoursEditor, StorefrontLanguageSettingsCard, and offers/coupons", () => {
    const identityPath = path.join(ROOT, "mkn-theme/src/app/admin/interface/identity/page.tsx");
    assert.equal(fs.existsSync(identityPath), true, "identity/page.tsx must exist");

    const src = read("mkn-theme/src/app/admin/interface/identity/page.tsx");
    assert.ok(src.includes("BrandLogoUploader"), "identity page must host BrandLogoUploader");
    assert.ok(
      src.includes("StorefrontThemeSettingsCard"),
      "identity page must host StorefrontThemeSettingsCard"
    );
    assert.ok(src.includes("WorkingHoursEditor"), "identity page must host WorkingHoursEditor");
    assert.ok(
      src.includes("StorefrontLanguageSettingsCard"),
      "identity page must host StorefrontLanguageSettingsCard"
    );
    // Saves via existing /api/settings (PUT) and /api/clients/[slug] (updateClient)
    assert.ok(src.includes("/api/settings"), "identity page must save via /api/settings");
    assert.ok(src.includes("updateClient("), "identity page must save client/offers fields via updateClient");
    assert.ok(src.includes("commercialRegistryName"));
    assert.ok(src.includes("commercialRegistryNumber"));
    assert.ok(src.includes("couponCode"));
    assert.ok(src.includes("discountText"));
    assert.ok(src.includes("promoTitle"));
    assert.ok(src.includes("discountEnabled"));
  });

  it("allows /admin/interface/identity for operators while keeping cashier & forbidden operator paths blocked", () => {
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/interface/identity"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/interface/identity/"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/billing"), false);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/licenses"), false);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin"), false);

    // Cashier allowlist stays strictly scoped to sales/home/invoices/billing
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/interface/identity"), false);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/sales"), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/home"), true);
  });

  it("places /admin/interface/identity as the first tab in /admin/interface/layout.tsx and updates navigation + checklist", () => {
    const layoutSrc = read("mkn-theme/src/app/admin/interface/layout.tsx");
    const identityIdx = layoutSrc.indexOf('"/admin/interface/identity"');
    const titlesIdx = layoutSrc.indexOf('"/admin/interface"');
    assert.ok(identityIdx > -1, "interface layout must include /admin/interface/identity tab");
    assert.ok(titlesIdx > identityIdx, "/admin/interface/identity must be the first tab");

    // Merchant nav: identity under mySite, redundant /admin/client removed from settings
    const merchantGroups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
    });
    const mySiteHrefs = merchantGroups.find((g) => g.id === "mySite").links.map((l) => l.href);
    assert.equal(mySiteHrefs[0], "/admin/interface/identity");
    const settingsHrefs = merchantGroups.find((g) => g.id === "settings").links.map((l) => l.href);
    assert.equal(settingsHrefs.includes("/admin/client"), false);
    assert.equal(settingsHrefs.includes("/admin/settings"), true);

    // Page-only nav: identity under mySite, /admin/client removed from settings
    const pageOnlyGroups = adminNav.buildClientAdminGroups({
      saas: PAGE_ONLY_FEATURES,
      activeClient: "saver",
    });
    assert.equal(
      pageOnlyGroups.find((g) => g.id === "mySite").links[0].href,
      "/admin/interface/identity"
    );
    assert.equal(
      pageOnlyGroups
        .find((g) => g.id === "settings")
        .links.some((l) => l.href === "/admin/client"),
      false
    );

    // Operator active-tenant shortcuts include /admin/interface/identity
    const opGroups = adminNav.buildOperatorAdminGroups("saj");
    const opSiteHrefs = opGroups.find((g) => g.id === "mySite").links.map((l) => l.href);
    assert.equal(opSiteHrefs.includes("/admin/interface/identity"), true);

    // Active-link matching avoids double-highlighting /admin/interface on /admin/interface/identity
    assert.equal(
      adminNav.isNavLinkActive("/admin/interface/identity", "/admin/interface/identity"),
      true
    );
    assert.equal(
      adminNav.isNavLinkActive("/admin/interface/identity", "/admin/interface"),
      false
    );
    assert.equal(
      adminNav.isNavLinkActive("/admin/interface/pages", "/admin/interface"),
      true
    );

    // Merchant dashboard checklist logo step points to /admin/interface/identity
    const checklist = merchantDashboard.checklistFromSignals({
      servicesAdded: false,
      staffAdded: false,
      logoAdded: false,
      vatAdded: false,
      invoiceAdded: false,
      bookingAdded: false,
      googleConnected: false,
      bookingLinkShared: false,
      dismissed: false,
    });
    assert.equal(
      checklist.steps.find((s) => s.id === "logo").href,
      "/admin/interface/identity"
    );
  });
});

describe("Phase 3.2: Duplicate tenant BrandLogoUploader removed & platform/invite surfaces intact", () => {
  it("removes duplicate BrandLogoUploader and presentation cards from settings/page.tsx and links to /admin/interface/identity", () => {
    const src = read("mkn-theme/src/app/admin/settings/page.tsx");
    assert.equal(src.includes("BrandLogoUploader"), false);
    assert.equal(src.includes("StorefrontThemeSettingsCard"), false);
    assert.equal(src.includes("WorkingHoursEditor"), false);
    assert.equal(src.includes("StorefrontLanguageSettingsCard"), false);

    // Compact banner linking to /admin/interface/identity preserving ?client=
    assert.ok(src.includes("/admin/interface/identity${query}"));
    assert.ok(src.includes("admin.settings.identityMovedTitle"));

    // Focused sections stay intact: phone, social, emails, custom domain, locations & map visibility, Google Contacts
    assert.ok(src.includes("SOCIAL_PLATFORMS"));
    assert.ok(src.includes("EMAIL_TYPES"));
    assert.ok(src.includes("/api/admin/domains"));
    assert.ok(src.includes("admin.settings.showLocationLabel"));
    assert.ok(src.includes("GoogleContactsSettings"));
  });

  it("removes duplicate BrandLogoUploader & edit form from client/page.tsx while keeping route working with direct buttons", () => {
    const src = read("mkn-theme/src/app/admin/client/page.tsx");
    assert.equal(src.includes("BrandLogoUploader"), false);
    assert.equal(src.includes("handleSaveSettings"), false);
    assert.ok(src.includes("/admin/interface/identity"));
    assert.ok(src.includes("/admin/settings"));
    assert.ok(src.includes("admin.client.openIdentityBtn"));
    assert.ok(src.includes("admin.client.openSettingsBtn"));
  });

  it("removes duplicate BrandLogoUploader & edit form from client/[slug]/page.tsx while preserving TenantAdminInviteCard and theme selector", () => {
    const src = read("mkn-theme/src/app/admin/client/[slug]/page.tsx");
    assert.equal(src.includes("BrandLogoUploader"), false);
    assert.equal(src.includes("handleSaveSettings"), false);
    assert.ok(src.includes("TenantAdminInviteCard"), "TenantAdminInviteCard must remain intact");
    assert.ok(src.includes('id="theme"'), "Theme selector must remain intact");
    assert.ok(src.includes("/admin/interface/identity${clientQuery}"));
    assert.ok(src.includes("/admin/settings${clientQuery}"));
  });

  it("keeps platform BrandLogoUploader intact on super-admin /admin/page.tsx", () => {
    const src = read("mkn-theme/src/app/admin/page.tsx");
    assert.ok(src.includes("BrandLogoUploader"), "Platform logo uploader must remain on /admin/page.tsx");
    assert.ok(src.includes("setPlatformLogo"));
  });
});

describe("Phase 3.3: Bilingual AR & EN dictionary completeness", () => {
  it("defines all Phase 3 AR & EN keys without forbidden brand names", () => {
    const keys = [
      "admin.nav.identity",
      "admin.interface.tab.titles",
      "admin.interface.tab.pages",
      "admin.interface.tab.services",
      "admin.interface.tab.phrases",
      "admin.identity.badge",
      "admin.identity.title",
      "admin.identity.subtitle",
      "admin.identity.section.brand",
      "admin.identity.section.offers",
      "admin.identity.selectTenantHint",
      "admin.identity.contactShortcut",
      "admin.identity.offersHint",
      "admin.identity.saved",
      "admin.identity.saveFailed",
      "admin.identity.loadFailed",
      "admin.identity.noSettings",
      "admin.settings.identityMovedTitle",
      "admin.settings.identityMovedDesc",
      "admin.settings.openIdentityCta",
      "admin.settings.primaryContactSection",
      "admin.client.unifiedSummaryTitle",
      "admin.client.unifiedSummaryDesc",
      "admin.client.openIdentityBtn",
      "admin.client.openSettingsBtn",
      "admin.client.summaryPhone",
      "admin.client.summaryLocation",
      "admin.client.summaryCr",
      "admin.client.summaryPromo",
      "admin.client.summaryNotSet",
      "admin.client.summaryPromoActive",
      "admin.client.summaryPromoInactive",
    ];

    for (const key of keys) {
      assert.ok(
        typeof adminAr[key] === "string" && adminAr[key].trim().length > 0,
        `Missing AR key ${key}`
      );
      assert.ok(
        typeof adminEn[key] === "string" && adminEn[key].trim().length > 0,
        `Missing EN key ${key}`
      );
      assert.equal(/\bmakkan\b/i.test(adminEn[key]), false, `Forbidden brand in EN key ${key}`);
    }
    assert.equal(adminAr["admin.nav.identity"], "الهوية والمظهر");
  });
});
