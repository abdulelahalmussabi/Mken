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

function flattenLinks(groups) {
  return groups.flatMap((group) => group.links);
}

const cache = new Map();
const saas = loadTs("mkn-theme/src/lib/mken/saas.ts", cache);
const adminNav = loadTs("mkn-theme/src/lib/mken/admin-nav.ts", cache);
const adminLanding = loadTs("mkn-theme/src/lib/mken/admin-landing.ts", cache);
const operatorScope = loadTs("mkn-theme/src/lib/auth/operator-scope.ts", cache);
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", cache);
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", cache);

const ACTIVE_PRO_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "pro", status: "active" } },
  { slug: "pro-shop", subscriptionStatus: "active" }
);

const PAGE_ONLY_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "saver", status: "active" } },
  { slug: "webpage-shop", subscriptionStatus: "active" }
);

const EXPIRED_PRO_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "pro", status: "expired" } },
  { slug: "expired-pro", subscriptionStatus: "expired" }
);

describe("Phase 4.1: Pro plan keeps all existing access rules intact (zero regressions)", () => {
  it("keeps inventory, purchases, cash, stocktaking, and reports unlocked (locked: false) on Pro", () => {
    assert.equal(ACTIVE_PRO_FEATURES.hasInvoices, true);
    assert.equal(ACTIVE_PRO_FEATURES.pageOnly, false);

    const groups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "pro-shop",
    });
    const allLinks = flattenLinks(groups);
    const byId = Object.fromEntries(allLinks.map((link) => [link.id, link]));

    for (const id of [
      "sales",
      "invoices",
      "cash",
      "inventory",
      "purchases",
      "stocktaking",
      "reports",
    ]) {
      assert.ok(byId[id], `Expected Pro nav link ${id}`);
      assert.equal(byId[id].locked, false, `Pro link ${id} must remain unlocked (locked: false)`);
      assert.equal(byId[id].lockReasonKey, undefined, `Unlocked link ${id} should have no lockReasonKey`);
    }

    // All operational and always-unlocked items on active Pro must remain locked: false
    for (const link of allLinks) {
      assert.equal(link.locked, false, `Expected active Pro link ${link.id} to be unlocked`);
    }
  });
});

describe("Phase 4.2: Page-only (Web Page / صفحة ويب) locked nav discoverability & group layout", () => {
  it("places unlocked My Website, My Services & Settings expanded first and locked operational groups collapsed below", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: PAGE_ONLY_FEATURES,
      activeClient: "webpage-shop",
    });

    assert.deepEqual(
      groups.map((g) => g.id),
      [
        "mySite",
        "myServices",
        "settings",
        "home",
        "operations",
        "sales",
        "customers",
        "inventoryReports",
      ]
    );

    // Top 3 groups are expanded by default
    for (const topGroup of groups.slice(0, 3)) {
      assert.equal(topGroup.defaultCollapsed, false, `Top group ${topGroup.id} must not be defaultCollapsed`);
      assert.equal(
        adminNav.isNavGroupExpandedByDefault(topGroup, "/admin/interface"),
        true,
        `Top group ${topGroup.id} must be expanded by default`
      );
    }

    // Bottom 5 operational groups are collapsible and collapsed by default
    for (const lockedGroup of groups.slice(3)) {
      assert.equal(lockedGroup.collapsible, true, `Locked group ${lockedGroup.id} must be collapsible`);
      assert.equal(lockedGroup.defaultCollapsed, true, `Locked group ${lockedGroup.id} must have defaultCollapsed: true`);
      assert.equal(
        adminNav.isNavGroupExpandedByDefault(lockedGroup, "/admin/interface"),
        false,
        `Locked group ${lockedGroup.id} must start collapsed`
      );
      assert.ok(lockedGroup.links.length > 0, `Locked group ${lockedGroup.id} must contain discoverable items`);
    }

    const allLinks = flattenLinks(groups);
    const byHref = Object.fromEntries(allLinks.map((link) => [link.href, link]));

    const alwaysUnlockedHrefs = [
      "/admin/interface/identity",
      "/admin/interface",
      "/admin/theme",
      "/admin/services",
      "/admin/settings",
      "/admin/billing",
    ];
    for (const href of alwaysUnlockedHrefs) {
      assert.ok(byHref[href], `Missing always-unlocked route ${href}`);
      assert.equal(byHref[href].locked, false, `Route ${href} must remain unlocked on Web Page plan`);
    }

    const expectedLockedHrefs = [
      "/admin/home",
      "/admin/orders",
      "/admin/appointments",
      "/admin/calendar",
      "/queue.html?tenant=webpage-shop",
      "/admin/delivery",
      "/admin/sales",
      "/admin/invoices",
      "/admin/cash",
      "/admin/customers",
      "/admin/messages",
      "/admin/ads",
      "/admin/inventory",
      "/admin/purchases",
      "/admin/stocktaking",
      "/admin/reports",
      "/admin/staff",
      "/admin/queue/staff",
      "/admin/payments",
    ];
    for (const href of expectedLockedHrefs) {
      const link = byHref[href];
      assert.ok(link, `Missing discoverable locked route ${href} on Web Page plan`);
      assert.equal(link.locked, true, `Route ${href} must be locked: true on Web Page plan`);
      assert.ok(
        typeof link.lockReasonKey === "string" && link.lockReasonKey.length > 0,
        `Locked route ${href} must have a non-empty lockReasonKey`
      );
      assert.ok(
        typeof adminAr[link.lockReasonKey] === "string" && adminAr[link.lockReasonKey].trim().length > 0,
        `Missing AR text for ${link.lockReasonKey}`
      );
      assert.ok(
        typeof adminEn[link.lockReasonKey] === "string" && adminEn[link.lockReasonKey].trim().length > 0,
        `Missing EN text for ${link.lockReasonKey}`
      );
      assert.equal(
        link.upgradeHref,
        "/admin/billing",
        `Locked route ${href} must point upgradeHref to /admin/billing`
      );
    }
  });
});

describe("Phase 4.3: Per-feature locking on non-page-only tenants", () => {
  it("locks only messages when hasWhatsApp is false while keeping enabled items unlocked", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: { ...ACTIVE_PRO_FEATURES, hasWhatsApp: false, hasWhatsapp: false },
      activeClient: "demo",
    });
    const allLinks = flattenLinks(groups);
    const messages = allLinks.find((l) => l.id === "messages");
    const customers = allLinks.find((l) => l.id === "customers");

    assert.equal(messages.locked, true);
    assert.equal(messages.lockReasonKey, "admin.nav.lockReason.whatsapp");
    assert.equal(messages.upgradeHref, "/admin/billing");
    assert.equal(customers.locked, false);

    // Every other item remains unlocked
    for (const link of allLinks) {
      if (link.id !== "messages") {
        assert.equal(link.locked, false, `Expected ${link.id} to remain unlocked when only WhatsApp is off`);
      }
    }
  });

  it("locks only appointments and calendar when hasBooking is false while keeping enabled items unlocked", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: { ...ACTIVE_PRO_FEATURES, hasBooking: false },
      activeClient: "demo",
    });
    const allLinks = flattenLinks(groups);
    const lockedIds = allLinks.filter((l) => l.locked).map((l) => l.id).sort();
    assert.deepEqual(lockedIds, ["appointments", "calendar"]);

    for (const id of lockedIds) {
      const item = allLinks.find((l) => l.id === id);
      assert.equal(item.lockReasonKey, "admin.nav.lockReason.booking");
      assert.equal(item.upgradeHref, "/admin/billing");
    }

    assert.equal(allLinks.find((l) => l.id === "orders").locked, false);
    assert.equal(allLinks.find((l) => l.id === "today").locked, false);
    assert.equal(allLinks.find((l) => l.id === "inventory").locked, false);
  });

  it("locks cash, inventory, purchases, stocktaking, and reports when hasInvoices is false on expired Pro while keeping sales/invoices accessible", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: EXPIRED_PRO_FEATURES,
      activeClient: "expired-pro",
    });
    const allLinks = flattenLinks(groups);
    const lockedIds = allLinks.filter((l) => l.locked).map((l) => l.id).sort();
    assert.deepEqual(lockedIds, ["cash", "inventory", "purchases", "reports", "stocktaking"]);
    assert.equal(allLinks.find((l) => l.id === "sales").locked, false);
    assert.equal(allLinks.find((l) => l.id === "invoices").locked, false);

    for (const id of lockedIds) {
      const item = allLinks.find((l) => l.id === id);
      assert.equal(item.lockReasonKey, "admin.nav.lockReason.invoices");
      assert.equal(item.upgradeHref, "/admin/billing");
    }
  });
});

describe("Phase 4.4: Super Admin, Operator, and Cashier views & allowlists remain unchanged", () => {
  it("gives Super Admin zero locked items even when viewing a page-only tenant", () => {
    const superGroups = adminNav.buildSuperAdminGroups({
      saas: PAGE_ONLY_FEATURES,
      activeClient: "webpage-shop",
    });
    const allLinks = flattenLinks(superGroups);
    assert.ok(allLinks.length > 20);
    for (const link of allLinks) {
      assert.equal(link.locked, false, `Super Admin link ${link.id} must never be locked`);
    }
  });

  it("keeps Operator and Cashier nav and route allowlists unchanged with zero locked items", () => {
    const opGroups = adminNav.buildOperatorAdminGroups("saj");
    assert.equal(flattenLinks(opGroups).every((l) => l.locked === false), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/requests"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/interface/identity"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/services"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/settings"), true);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/billing"), false);
    assert.equal(operatorScope.operatorScopedPageAllowed("/admin/orders"), false);

    const salesGroups = adminNav.buildSalesAdminGroups();
    assert.deepEqual(
      flattenLinks(salesGroups).map((l) => l.href),
      ["/admin/home", "/admin/sales", "/admin/invoices", "/admin/billing"]
    );
    assert.equal(flattenLinks(salesGroups).every((l) => l.locked === false), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/sales"), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/home"), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/invoices"), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/billing"), true);
    assert.equal(adminLanding.salesScopedPageAllowed("/admin/inventory"), false);
  });
});

describe("Phase 4.5: AdminLayout lock UI, accessible upgrade modal & bilingual dictionary completeness", () => {
  it("renders muted locked items with Lock icon, lock badge, non-navigating button, and accessible Escape-closable upgrade modal", () => {
    const layoutSrc = read("mkn-theme/src/components/AdminLayout.tsx");
    assert.ok(layoutSrc.includes("Lock,"), "AdminLayout must import Lock from lucide-react");
    assert.ok(
      layoutSrc.includes("text-slate-500") && layoutSrc.includes("hover:bg-slate-800/40"),
      "Locked nav items must use muted styling"
    );
    assert.ok(layoutSrc.includes('data-locked-nav="true"'), "Locked nav button marker must exist");
    assert.ok(layoutSrc.includes('role="dialog"'), "Upgrade modal must expose role=dialog");
    assert.ok(layoutSrc.includes('aria-modal="true"'), "Upgrade modal must set aria-modal=true");
    assert.ok(layoutSrc.includes('event.key === "Escape"'), "Upgrade modal must close on Escape");
    assert.ok(layoutSrc.includes("admin.nav.upgradeModal.upgradeCta"), "Modal must render Upgrade CTA");
    assert.ok(layoutSrc.includes("admin.nav.upgradeModal.close"), "Modal must render Close button");
    assert.ok(
      layoutSrc.includes("withAdminClientHref(") && layoutSrc.includes("DEFAULT_NAV_UPGRADE_HREF"),
      "Modal CTA must link via withAdminClientHref to /admin/billing"
    );
  });

  it("defines all Phase 4 AR & EN keys cleanly without forbidden brand or legacy plan names", () => {
    const keys = [
      "admin.nav.lockedBadge",
      "admin.nav.lockedItemAria",
      "admin.nav.lockPlan.pro",
      "admin.nav.lockPlan.custom",
      "admin.nav.lockReason.pro",
      "admin.nav.lockReason.pageOnlyPro",
      "admin.nav.lockReason.booking",
      "admin.nav.lockReason.orders",
      "admin.nav.lockReason.queue",
      "admin.nav.lockReason.crm",
      "admin.nav.lockReason.whatsapp",
      "admin.nav.lockReason.staff",
      "admin.nav.lockReason.invoices",
      "admin.nav.upgradeModal.eyebrow",
      "admin.nav.upgradeModal.currentPlanLabel",
      "admin.nav.upgradeModal.requiredPlanLabel",
      "admin.nav.upgradeModal.upgradeCta",
      "admin.nav.upgradeModal.close",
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
      assert.equal(/makkan/i.test(adminEn[key]), false, `Forbidden brand name in EN key ${key}`);
      assert.equal(adminAr[key].includes("التوفيرية"), false, `Forbidden plan name in AR key ${key}`);
      assert.equal(/\bSaver\b/.test(adminEn[key]), false, `Forbidden plan name in EN key ${key}`);
    }
    assert.equal(adminAr["admin.nav.upgradeModal.upgradeCta"], "ترقية الباقة");
    assert.equal(adminEn["admin.nav.upgradeModal.upgradeCta"], "Upgrade Plan");
  });
});
