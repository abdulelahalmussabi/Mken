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
const activityStatus = loadTs("mkn-theme/src/lib/mken/activity-status.ts", cache);
const merchantDashboard = loadTs("mkn-theme/src/lib/mken/merchant-dashboard.ts", cache);
const featuredPicker = loadTs("mkn-theme/src/lib/mken/featured-services-picker.ts", cache);
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", cache);
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", cache);

describe("Phase 2.1: Activity status detection & approval links", () => {
  it("finds tenants with empty/missing activities and excludes platform slugs", () => {
    const clients = [
      { slug: "beststore", name: "BestStore", enabledActivities: [] },
      { slug: "fresh-shop", name: "Fresh Shop" }, // undefined enabledActivities
      { slug: "blank-only", name: "Blank Only", enabledActivities: ["  ", ""] },
      { slug: "null-acts", name: "Null Acts", enabledActivities: null },
      { slug: "rewa", name: "Rewa", enabledActivities: ["healthcare"] },
      { slug: "almahrusa", name: "Almahrusa", enabledActivities: ["hotels"] },
      // Platform slugs must be excluded even when enabledActivities is empty
      { slug: "admin", name: "Admin", enabledActivities: [] },
      { slug: "MKEN", name: "Mken Platform", enabledActivities: [] },
      { slug: "default", name: "Default", enabledActivities: [] },
      { slug: "_mken_platform", name: "Internal Platform", enabledActivities: [] },
      // Duplicate slug (case-insensitive) should only appear once
      { slug: "BestStore", name: "BestStore Duplicate", enabledActivities: [] },
    ];

    const pending = activityStatus.findTenantsWithoutApprovedActivities(clients);
    assert.deepEqual(
      pending.map((c) => c.slug),
      ["beststore", "fresh-shop", "blank-only", "null-acts"]
    );
    assert.equal(activityStatus.countTenantsWithoutApprovedActivities(clients), 4);
    assert.equal(activityStatus.countApprovedActivities(["hotels", "  ", "salon"]), 2);
    assert.equal(activityStatus.countApprovedActivities([]), 0);
    assert.equal(activityStatus.countApprovedActivities(undefined), 0);
    assert.equal(activityStatus.hasApprovedActivities({ enabledActivities: ["commerce"] }), true);
    assert.equal(activityStatus.hasApprovedActivities({ enabledActivities: [] }), false);
  });

  it("handles null/empty client lists and builds encoded approval links", () => {
    assert.deepEqual(activityStatus.findTenantsWithoutApprovedActivities([]), []);
    assert.deepEqual(activityStatus.findTenantsWithoutApprovedActivities(null), []);
    assert.deepEqual(activityStatus.findTenantsWithoutApprovedActivities(undefined), []);

    assert.equal(
      activityStatus.buildActivityApprovalHref("beststore"),
      "/admin/services?client=beststore"
    );
    assert.equal(
      activityStatus.buildActivityApprovalHref("  my-shop  "),
      "/admin/services?client=my-shop"
    );
    assert.equal(activityStatus.buildActivityApprovalHref(""), "/admin/services");
  });
});

describe("Phase 2.2: Merchant dashboard alert for zero approved activities", () => {
  const baseFacts = {
    period: "today",
    view: "owner",
    now: new Date("2026-12-06T08:00:00.000Z"),
    todayYmd: "2026-12-06",
    chartDays: ["2026-12-06"],
    sales: { current: 0, previous: 0, state: "ok" },
    invoices: { current: 0, previous: 0, state: "ok" },
    bookings: { count: 0, pending: 0, state: "ok" },
    customers: { current: 0, previous: 0, state: "ok" },
    agenda: [],
    agendaState: "ok",
    chartTotals: [{ ymd: "2026-12-06", total: 0 }],
    chartState: "ok",
    itemRows: [],
    itemsState: "ok",
    payments: {},
    paymentsState: "ok",
    lowStock: [],
    lowStockTotal: 0,
    lowStockState: "ok",
    unpaidCount: 0,
    unpaidOldestAt: null,
    pendingBookings: 0,
    cancelRequests: 0,
    storeOrders: 0,
    whatsappFailures: 0,
    contactsError: null,
    subscription: null,
    checklist: null,
  };

  it("emits a high-visibility amber DashboardAlert linking to /admin/services when approvedActivitiesCount === 0", () => {
    const dash = merchantDashboard.composeDashboard({
      ...baseFacts,
      approvedActivitiesCount: 0,
    });
    const alert = dash.alerts.find((a) => a.id === "no-approved-activities");
    assert.ok(alert, "expected no-approved-activities alert when approvedActivitiesCount === 0");
    assert.equal(alert.tone, "amber");
    assert.equal(alert.href, "/admin/services");
    assert.equal(alert.title, "لا يوجد نشاط معتمد لمنشأتك بعد");
    assert.ok(alert.detail.length > 10);
    // Placed first for maximum visibility
    assert.equal(dash.alerts[0].id, "no-approved-activities");
  });

  it("omits the alert when approvedActivitiesCount > 0, undefined/null, or in sales/cashier view", () => {
    const withOne = merchantDashboard.composeDashboard({
      ...baseFacts,
      approvedActivitiesCount: 1,
    });
    assert.equal(
      withOne.alerts.some((a) => a.id === "no-approved-activities"),
      false
    );

    const withMultiple = merchantDashboard.composeDashboard({
      ...baseFacts,
      approvedActivitiesCount: 3,
    });
    assert.equal(
      withMultiple.alerts.some((a) => a.id === "no-approved-activities"),
      false
    );

    const withoutField = merchantDashboard.composeDashboard({ ...baseFacts });
    assert.equal(
      withoutField.alerts.some((a) => a.id === "no-approved-activities"),
      false
    );

    const salesView = merchantDashboard.composeDashboard({
      ...baseFacts,
      view: "sales",
      approvedActivitiesCount: 0,
    });
    assert.equal(
      salesView.alerts.some((a) => a.id === "no-approved-activities"),
      false,
      "cashier view should not receive an owner-only /admin/services alert"
    );
  });
});

describe("Phase 2.3: Visual Featured Services Picker helpers", () => {
  it("toggles (star/unstar) featured services and enforces max capacity", () => {
    const initial = ["svc-a", "svc-b"];

    // Star new item appends to end without mutating input
    const added = featuredPicker.toggleFeaturedService(initial, "svc-c");
    assert.deepEqual(added, ["svc-a", "svc-b", "svc-c"]);
    assert.deepEqual(initial, ["svc-a", "svc-b"]);

    // Unstar removes item and keeps relative order
    const removed = featuredPicker.toggleFeaturedService(added, "svc-b");
    assert.deepEqual(removed, ["svc-a", "svc-c"]);

    // Custom max capacity blocks adding beyond limit, while unstarring still works
    const atCap = ["s1", "s2", "s3"];
    assert.deepEqual(featuredPicker.toggleFeaturedService(atCap, "s4", 3), ["s1", "s2", "s3"]);
    assert.deepEqual(featuredPicker.toggleFeaturedService(atCap, "s2", 3), ["s1", "s3"]);

    // Default max capacity is 50
    assert.equal(featuredPicker.MAX_FEATURED_PICKER_SERVICES, 50);
    const fifty = Array.from({ length: 50 }, (_, i) => `svc-${i + 1}`);
    assert.equal(featuredPicker.toggleFeaturedService(fifty, "svc-51").length, 50);
    assert.equal(featuredPicker.toggleFeaturedService(fifty, "svc-1").length, 49);
  });

  it("moves featured services up/down and clamps at bounds without mutation", () => {
    const ids = ["svc-1", "svc-2", "svc-3"];

    // Move up from middle
    assert.deepEqual(
      featuredPicker.moveFeaturedService(ids, "svc-2", "up"),
      ["svc-2", "svc-1", "svc-3"]
    );
    // Move down from middle
    assert.deepEqual(
      featuredPicker.moveFeaturedService(ids, "svc-2", "down"),
      ["svc-1", "svc-3", "svc-2"]
    );
    // Boundary bounds: first item up -> unchanged; last item down -> unchanged
    assert.deepEqual(
      featuredPicker.moveFeaturedService(ids, "svc-1", "up"),
      ["svc-1", "svc-2", "svc-3"]
    );
    assert.deepEqual(
      featuredPicker.moveFeaturedService(ids, "svc-3", "down"),
      ["svc-1", "svc-2", "svc-3"]
    );
    // Unknown ID -> unchanged
    assert.deepEqual(
      featuredPicker.moveFeaturedService(ids, "missing", "up"),
      ["svc-1", "svc-2", "svc-3"]
    );
    // Input array was not mutated
    assert.deepEqual(ids, ["svc-1", "svc-2", "svc-3"]);
  });

  it("reconciles saved selection while preserving ALL legacy/unlisted IDs in exact saved order", () => {
    const catalog = [
      {
        id: "svc-haircut",
        title: "قص شعر",
        icon: "✂️",
        price: "50 ر.س",
        activityId: "barber-salon",
        enabled: true,
        available: true,
        overrides: { title: "قص شعر ملكي", price: "75 ر.س" },
      },
      {
        id: "svc-beard",
        title: "تحديد لحية",
        icon: "🪒",
        price: "30 ر.س",
        activityId: "barber-salon",
        enabled: true,
        available: true,
        overrides: {},
      },
      {
        id: "svc-disabled",
        title: "خدمة متوقفة",
        activityId: "barber-salon",
        enabled: false,
        available: true,
        overrides: {},
      },
    ];

    const saved = [
      "legacy-custom-01",
      "svc-beard",
      "svc-disabled",
      "svc-haircut",
      "legacy-old-02",
      "svc-beard", // duplicate should dedupe preserving first-seen
    ];

    const reconciled = featuredPicker.reconcileFeaturedSelection(saved, catalog);

    // Every unique saved ID is preserved in exact saved order (zero data loss)
    assert.deepEqual(reconciled.orderedIds, [
      "legacy-custom-01",
      "svc-beard",
      "svc-disabled",
      "svc-haircut",
      "legacy-old-02",
    ]);
    assert.deepEqual(reconciled.legacyIds, ["legacy-custom-01", "legacy-old-02"]);

    // Selected items reflect overrides, disabled status, and legacy flags
    assert.equal(reconciled.selectedItems[0].id, "legacy-custom-01");
    assert.equal(reconciled.selectedItems[0].isLegacy, true);
    assert.equal(reconciled.selectedItems[0].inCatalog, false);

    assert.equal(reconciled.selectedItems[2].id, "svc-disabled");
    assert.equal(reconciled.selectedItems[2].isLegacy, false);
    assert.equal(reconciled.selectedItems[2].enabled, false);

    assert.equal(reconciled.selectedItems[3].id, "svc-haircut");
    assert.equal(reconciled.selectedItems[3].title, "قص شعر ملكي");
    assert.equal(reconciled.selectedItems[3].price, "75 ر.س");
    assert.equal(reconciled.selectedItems[3].enabled, true);

    // Available services (Section B) includes only enabled & available catalog services
    assert.deepEqual(
      reconciled.availableServices.map((s) => ({
        id: s.id,
        selected: s.selected,
        orderIndex: s.orderIndex,
      })),
      [
        { id: "svc-haircut", selected: true, orderIndex: 3 },
        { id: "svc-beard", selected: true, orderIndex: 1 },
      ]
    );
  });
});

describe("Phase 2.4: UI wiring & bilingual i18n integrity", () => {
  it("wires alerts, empty states, and visual picker across admin pages", () => {
    const adminPageSrc = read("mkn-theme/src/app/admin/page.tsx");
    assert.ok(adminPageSrc.includes("findTenantsWithoutApprovedActivities"));
    assert.ok(adminPageSrc.includes("buildActivityApprovalHref"));
    assert.ok(adminPageSrc.includes("admin.activitiesAlert.bannerTitle"));

    const layoutSrc = read("mkn-theme/src/components/AdminLayout.tsx");
    assert.ok(layoutSrc.includes("countTenantsWithoutApprovedActivities"));
    assert.ok(layoutSrc.includes("operatorPendingActivities"));
    assert.ok(layoutSrc.includes("pending-activities-badge"));

    const requestsSrc = read("mkn-theme/src/app/admin/requests/page.tsx");
    assert.ok(requestsSrc.includes("findTenantsWithoutApprovedActivities"));
    assert.ok(requestsSrc.includes("buildActivityApprovalHref"));
    assert.ok(requestsSrc.includes('statusFilter === "pending_activities"'));

    const servicesSrc = read("mkn-theme/src/app/admin/services/page.tsx");
    assert.ok(servicesSrc.includes("!isSuperAdmin && activities.length === 0"));
    assert.ok(servicesSrc.includes("/dashboard/requests"));
    assert.ok(servicesSrc.includes("admin.services.requestActivityApprovalCta"));
    assert.ok(servicesSrc.includes("admin.services.operatorNeedsSuperApprovalNote"));

    const dashboardDataSrc = read("mkn-theme/src/lib/mken/merchant-dashboard-data.ts");
    assert.ok(dashboardDataSrc.includes("approvedActivitiesCount"));
    assert.ok(dashboardDataSrc.includes("countApprovedActivities"));

    const homeSrc = read("mkn-theme/src/app/admin/home/page.tsx");
    assert.ok(homeSrc.includes("no-approved-activities"));
    assert.ok(homeSrc.includes("admin.home.noActivitiesAlertTitle"));

    const pagesSrc = read("mkn-theme/src/app/admin/interface/pages/page.tsx");
    assert.ok(pagesSrc.includes("reconcileFeaturedSelection"));
    assert.ok(pagesSrc.includes("toggleFeaturedService"));
    assert.ok(pagesSrc.includes("moveFeaturedService"));
    assert.ok(pagesSrc.includes("/api/services${query}"));
    assert.ok(pagesSrc.includes("featuredServiceIds: reconciledFeatured.orderedIds"));
    assert.equal(pagesSrc.includes("<textarea\n                id=\"home-featured-services\""), false);
  });

  it("defines all new AR/EN i18n keys without forbidden brand names", () => {
    const requiredKeys = [
      "admin.activitiesAlert.bannerTitle",
      "admin.activitiesAlert.bannerDesc",
      "admin.activitiesAlert.approveAction",
      "admin.activitiesAlert.navBadgeTitle",
      "admin.requests.zeroActivitiesHeading",
      "admin.requests.zeroActivitiesDesc",
      "admin.requests.zeroActivitiesOperatorNote",
      "admin.services.noApprovedActivitiesTitle",
      "admin.services.noApprovedActivitiesOperatorTitle",
      "admin.services.noApprovedActivitiesDesc",
      "admin.services.requestActivityApprovalCta",
      "admin.services.operatorNeedsSuperApprovalNote",
      "admin.home.noActivitiesAlertTitle",
      "admin.home.noActivitiesAlertDesc",
      "admin.home.noActivitiesAlertCta",
      "admin.pages.featuredPickerTitle",
      "admin.pages.featuredCountBadge",
      "admin.pages.featuredSelectedHeading",
      "admin.pages.featuredSelectedEmpty",
      "admin.pages.featuredCatalogHeading",
      "admin.pages.featuredLegacyBadge",
      "admin.pages.featuredDisabledBadge",
      "admin.pages.featuredMoveUp",
      "admin.pages.featuredMoveDown",
      "admin.pages.featuredRemove",
      "admin.pages.featuredToggleAdd",
      "admin.pages.featuredToggleRemove",
      "admin.pages.featuredMaxReached",
      "admin.pages.featuredNoEnabledServices",
      "admin.pages.featuredCatalogLoadError",
      "admin.pages.openServicesCatalog",
    ];
    for (const key of requiredKeys) {
      assert.ok(typeof adminAr[key] === "string" && adminAr[key].trim().length > 0, `missing AR key ${key}`);
      assert.ok(typeof adminEn[key] === "string" && adminEn[key].trim().length > 0, `missing EN key ${key}`);
      assert.equal(/\bmakkan\b/i.test(adminEn[key]), false, `forbidden brand in EN key ${key}`);
    }
  });
});
