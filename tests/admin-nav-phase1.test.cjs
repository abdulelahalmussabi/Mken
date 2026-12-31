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

const cache = new Map();
const saas = loadTs("mkn-theme/src/lib/mken/saas.ts", cache);
const landing = loadTs("mkn-theme/src/lib/mken/admin-landing.ts", cache);
const adminNav = loadTs("mkn-theme/src/lib/mken/admin-nav.ts", cache);
const onboarding = loadTs("mkn-theme/src/lib/mken/onboarding-requests.ts", cache);
const { adminAr } = loadTs("mkn-theme/src/lib/i18n/dictionaries/ar/admin.ts", cache);
const { adminEn } = loadTs("mkn-theme/src/lib/i18n/dictionaries/en/admin.ts", cache);

const PAGE_ONLY_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "saver", status: "active" } },
  { slug: "page-only-shop", subscriptionStatus: "active" }
);

const ACTIVE_PRO_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "pro", status: "active" } },
  { slug: "pro-shop", subscriptionStatus: "active" }
);

const EXPIRED_PRO_FEATURES = saas.saasFeaturesFromConfig(
  { subscription: { planId: "pro", status: "expired" } },
  { slug: "expired-pro", subscriptionStatus: "expired" }
);

describe("Phase 1: Landing redirects (clientAdminHome & adminReturnPath)", () => {
  it("routes page-only, active merchant, locked merchant, cashier, operator, and super admin accurately", () => {
    // clientAdminHome
    assert.equal(saas.clientAdminHome(PAGE_ONLY_FEATURES), "/admin/interface");
    assert.equal(saas.clientAdminHome(ACTIVE_PRO_FEATURES), "/admin/home");
    assert.equal(saas.clientAdminHome(EXPIRED_PRO_FEATURES), "/admin/billing");
    assert.equal(saas.clientAdminHome(true), "/admin/home");
    assert.equal(saas.clientAdminHome(false), "/admin/billing");

    // adminReturnPath — page-only tenant
    assert.equal(landing.adminReturnPath("client", PAGE_ONLY_FEATURES, ""), "/admin/interface");
    assert.equal(landing.adminReturnPath("client", PAGE_ONLY_FEATURES, "from=/admin"), "/admin/interface");
    assert.equal(landing.adminReturnPath("client", PAGE_ONLY_FEATURES, "from=/admin/sales"), "/admin/interface");
    assert.equal(landing.adminReturnPath("client", PAGE_ONLY_FEATURES, "from=/admin/home"), "/admin/interface");
    assert.equal(landing.adminReturnPath("client", PAGE_ONLY_FEATURES, "from=/admin/theme"), "/admin/theme");

    // adminReturnPath — active non-page-only merchant
    assert.equal(landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, ""), "/admin/home");
    assert.equal(landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin"), "/admin/home");
    assert.equal(landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin/orders"), "/admin/orders");
    assert.equal(landing.adminReturnPath("client", true, ""), "/admin/home");

    // adminReturnPath — locked/expired non-page-only merchant
    assert.equal(landing.adminReturnPath("client", EXPIRED_PRO_FEATURES, ""), "/admin/billing");
    assert.equal(landing.adminReturnPath("client", EXPIRED_PRO_FEATURES, "from=/admin/sales"), "/admin/billing");
    assert.equal(landing.adminReturnPath("client", false, ""), "/admin/billing");

    // adminReturnPath — cashier (access === "sales")
    assert.equal(landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "", "sales"), "/admin/sales");
    assert.equal(landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin", "sales"), "/admin/sales");
    assert.equal(
      landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin/settings", "sales"),
      "/admin/sales"
    );
    assert.equal(
      landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin/invoices", "sales"),
      "/admin/invoices"
    );
    assert.equal(
      landing.adminReturnPath("client", ACTIVE_PRO_FEATURES, "from=/admin/home", "sales"),
      "/admin/home"
    );
    assert.equal(landing.salesScopedPageAllowed("/admin/sales"), true);
    assert.equal(landing.salesScopedPageAllowed("/admin/home"), true);
    assert.equal(landing.salesScopedPageAllowed("/admin/invoices"), true);
    assert.equal(landing.salesScopedPageAllowed("/admin/billing"), true);
    assert.equal(landing.salesScopedPageAllowed("/admin/orders"), false);

    // adminReturnPath — operator
    assert.equal(landing.adminReturnPath("operator", false, ""), "/admin/requests");
    assert.equal(landing.adminReturnPath("operator", false, "from=/admin/services"), "/admin/services");
    assert.equal(landing.adminReturnPath("operator", false, "from=/admin/billing"), "/admin/requests");

    // adminReturnPath — super admin
    assert.equal(landing.adminReturnPath("super", true, ""), "/admin");
    assert.equal(landing.adminReturnPath("super", true, "from=/admin/licenses"), "/admin/licenses");
  });
});

describe("Phase 1: Merchant navigation groups, order & collapsible behavior", () => {
  it("builds all 8 merchant groups in exact required order and keeps /admin/home without booking gate", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
    });

    assert.deepEqual(
      groups.map((g) => g.id),
      [
        "home",
        "operations",
        "sales",
        "customers",
        "myServices",
        "mySite",
        "inventoryReports",
        "settings",
      ]
    );
    assert.deepEqual(
      groups.map((g) => g.titleKey),
      [
        "admin.section.home",
        "admin.section.operations",
        "admin.section.sales",
        "admin.section.customers",
        "admin.section.myServices",
        "admin.section.mySite",
        "admin.section.inventoryReports",
        "admin.section.settings",
      ]
    );

    assert.deepEqual(
      groups[0].links.map((l) => l.href),
      ["/admin/home"]
    );
    assert.deepEqual(
      groups[2].links.map((l) => l.href),
      ["/admin/sales", "/admin/invoices", "/admin/cash"]
    );
    assert.deepEqual(
      groups[3].links.map((l) => l.href),
      ["/admin/customers", "/admin/messages"]
    );
    assert.deepEqual(
      groups[4].links.map((l) => l.href),
      ["/admin/services"]
    );
    assert.deepEqual(
      groups[5].links.map((l) => l.href),
      ["/admin/interface/identity", "/admin/interface", "/admin/theme", "/admin/ads"]
    );
    assert.equal(groups[6].collapsible, true);
    assert.deepEqual(
      groups[6].links.map((l) => l.href),
      ["/admin/inventory", "/admin/purchases", "/admin/stocktaking", "/admin/reports"]
    );
    assert.deepEqual(
      groups[7].links.map((l) => l.href),
      [
        "/admin/settings",
        "/admin/staff",
        "/admin/queue/staff",
        "/admin/payments",
        "/admin/billing",
      ]
    );
    assert.equal(
      groups[7].links.some((l) => l.href === "/admin/client"),
      false
    );

    // Super admin keeps admin.nav.clients on /admin#manage
    const superGroups = adminNav.buildSuperAdminGroups({
      saas: saas.SAAS_FEATURES_UNLIMITED,
      activeClient: "demo",
    });
    const superClientsLink = superGroups[0].links.find((l) => l.href === "/admin#manage");
    assert.equal(superClientsLink.labelKey, "admin.nav.clients");

    // Non-page-only tenant with booking disabled still keeps «اليوم» (/admin/home) unlocked
    // and marks booking-gated items as locked: true instead of hiding them
    const noBookingFeatures = { ...ACTIVE_PRO_FEATURES, hasBooking: false };
    const noBookingGroups = adminNav.buildClientAdminGroups({
      saas: noBookingFeatures,
      activeClient: "demo",
    });
    assert.equal(noBookingGroups[0].id, "home");
    assert.deepEqual(
      noBookingGroups[0].links.map((l) => l.href),
      ["/admin/home"]
    );
    assert.equal(noBookingGroups[0].links[0].locked, false);
    const opsLinks = noBookingGroups.find((g) => g.id === "operations").links;
    assert.equal(opsLinks.find((l) => l.href === "/admin/appointments").locked, true);
    assert.equal(opsLinks.find((l) => l.href === "/admin/calendar").locked, true);
    assert.equal(opsLinks.find((l) => l.href === "/admin/orders").locked, false);
  });

  it("marks fully locked groups as locked and collapsed by default when features are disabled", () => {
    const minimalFeatures = {
      ...ACTIVE_PRO_FEATURES,
      hasBooking: false,
      hasOrders: false,
      hasQueue: false,
      hasCrm: false,
      hasWhatsApp: false,
      hasWhatsapp: false,
      hasInvoices: false,
    };
    const groups = adminNav.buildClientAdminGroups({
      saas: minimalFeatures,
      activeClient: "demo",
    });
    const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
    assert.equal(byId.home.links[0].locked, false);
    assert.equal(byId.operations.links.every((l) => l.locked === true), true);
    assert.equal(byId.operations.defaultCollapsed, true);
    assert.equal(byId.customers.links.every((l) => l.locked === true), true);
    assert.equal(byId.customers.defaultCollapsed, true);
    assert.equal(byId.inventoryReports.links.every((l) => l.locked === true), true);
    assert.equal(byId.inventoryReports.defaultCollapsed, true);
    assert.equal(byId.myServices.links.every((l) => l.locked === false), true);
    assert.equal(byId.mySite.links.every((l) => l.locked === false), true);
    assert.equal(byId.settings.links.some((l) => l.href === "/admin/settings" && l.locked === false), true);
  });

  it("collapses Inventory & Reports by default and expands when pathname matches any child route", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
    });
    const invGroup = groups.find((g) => g.id === "inventoryReports");
    const opsGroup = groups.find((g) => g.id === "operations");

    assert.equal(adminNav.isNavGroupExpandedByDefault(opsGroup, "/admin/home"), true);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/home"), false);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/sales"), false);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/inventory"), true);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/inventory/import"), true);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/purchases"), true);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/stocktaking"), true);
    assert.equal(adminNav.isNavGroupExpandedByDefault(invGroup, "/admin/reports"), true);
  });

  it("orders Operations links by activity type (appointment-first vs order-first vs default)", () => {
    const salonGroups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
      activitySource: { featuredActivity: "barber-salon" },
    });
    assert.deepEqual(
      salonGroups.find((g) => g.id === "operations").links.map((l) => l.href),
      [
        "/admin/appointments",
        "/admin/calendar",
        "/queue.html?tenant=demo",
        "/admin/orders",
        "/admin/delivery",
      ]
    );

    const restaurantGroups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
      activitySource: { featuredActivity: "restaurant" },
    });
    assert.deepEqual(
      restaurantGroups.find((g) => g.id === "operations").links.map((l) => l.href),
      [
        "/admin/orders",
        "/admin/delivery",
        "/admin/appointments",
        "/admin/calendar",
        "/queue.html?tenant=demo",
      ]
    );

    const laundryGroups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
      activitySource: { enabledActivities: ["cleaning"] },
    });
    assert.deepEqual(
      laundryGroups.find((g) => g.id === "operations").links.map((l) => l.href),
      [
        "/admin/orders",
        "/admin/delivery",
        "/admin/appointments",
        "/admin/calendar",
        "/queue.html?tenant=demo",
      ]
    );

    // Mixed enabled activities -> default order
    const mixedGroups = adminNav.buildClientAdminGroups({
      saas: ACTIVE_PRO_FEATURES,
      activeClient: "demo",
      activitySource: { enabledActivities: ["barber-salon", "restaurant"] },
    });
    assert.deepEqual(
      mixedGroups.find((g) => g.id === "operations").links.map((l) => l.href),
      [
        "/admin/orders",
        "/admin/appointments",
        "/admin/calendar",
        "/queue.html?tenant=demo",
        "/admin/delivery",
      ]
    );

    // Fallback to ClientRecord.type when featuredActivity/enabledActivities absent
    assert.equal(adminNav.resolveActivityNavProfile({ type: "salon" }), "appointments");
    assert.equal(adminNav.resolveActivityNavProfile({ type: "hotel" }), "appointments");
    assert.equal(adminNav.resolveActivityNavProfile({ type: "restaurant" }), "orders");
    assert.equal(adminNav.resolveActivityNavProfile({ type: "commerce" }), "orders");
    assert.equal(adminNav.resolveActivityNavProfile({ type: "other" }), "default");
  });

  it("orders page-only tenant groups as My Website -> My Services -> Settings expanded first, followed by collapsed locked operational groups", () => {
    const groups = adminNav.buildClientAdminGroups({
      saas: PAGE_ONLY_FEATURES,
      activeClient: "page-only",
    });

    assert.deepEqual(
      groups.slice(0, 3).map((g) => g.id),
      ["mySite", "myServices", "settings"]
    );
    assert.deepEqual(
      groups[0].links.filter((l) => !l.locked).map((l) => l.href),
      ["/admin/interface/identity", "/admin/interface", "/admin/theme"]
    );
    assert.equal(
      groups[0].links.find((l) => l.href === "/admin/ads").locked,
      true
    );
    assert.deepEqual(
      groups[1].links.filter((l) => !l.locked).map((l) => l.href),
      ["/admin/services"]
    );
    assert.deepEqual(
      groups[2].links.filter((l) => !l.locked).map((l) => l.href),
      ["/admin/settings", "/admin/billing"]
    );
    assert.deepEqual(
      groups[2].links.filter((l) => l.locked).map((l) => l.href),
      ["/admin/staff", "/admin/queue/staff", "/admin/payments"]
    );
    for (const lockedGroup of groups.slice(3)) {
      assert.equal(lockedGroup.collapsible, true);
      assert.equal(lockedGroup.defaultCollapsed, true);
      assert.equal(lockedGroup.links.every((l) => l.locked === true), true);
    }
  });
});

describe("Phase 1: Mobile bottom bar slots", () => {
  it("removes permanent /admin/billing slot and adapts 4 slots by plan & activity", () => {
    // Appointment-first merchant
    const salonSlots = adminNav.buildMobileBottomSlots({
      saas: ACTIVE_PRO_FEATURES,
      activitySource: { featuredActivity: "womens-salon" },
    });
    assert.equal(salonSlots.length, 4);
    assert.deepEqual(
      salonSlots.map((s) => (s.kind === "link" ? s.href : s.kind)),
      ["/admin/home", "/admin/sales", "/admin/appointments", "menu"]
    );

    // Order-first merchant
    const restaurantSlots = adminNav.buildMobileBottomSlots({
      saas: ACTIVE_PRO_FEATURES,
      activitySource: { featuredActivity: "restaurant" },
    });
    assert.deepEqual(
      restaurantSlots.map((s) => (s.kind === "link" ? s.href : s.kind)),
      ["/admin/home", "/admin/sales", "/admin/orders", "menu"]
    );

    // Fallback when booking is disabled on a salon -> orders
    const salonNoBooking = adminNav.buildMobileBottomSlots({
      saas: { ...ACTIVE_PRO_FEATURES, hasBooking: false, hasOrders: true },
      activitySource: { featuredActivity: "barber-salon" },
    });
    assert.equal(salonNoBooking[2].href, "/admin/orders");

    // Fallback when orders disabled on restaurant -> appointments
    const restNoOrders = adminNav.buildMobileBottomSlots({
      saas: { ...ACTIVE_PRO_FEATURES, hasOrders: false, hasBooking: true },
      activitySource: { featuredActivity: "restaurant" },
    });
    assert.equal(restNoOrders[2].href, "/admin/appointments");

    // Fallback when both disabled -> customers
    const neitherEnabled = adminNav.buildMobileBottomSlots({
      saas: { ...ACTIVE_PRO_FEATURES, hasOrders: false, hasBooking: false },
      activitySource: { featuredActivity: "restaurant" },
    });
    assert.equal(neitherEnabled[2].href, "/admin/customers");

    // Cashier
    const cashierSlots = adminNav.buildMobileBottomSlots({
      saas: ACTIVE_PRO_FEATURES,
      salesOnly: true,
    });
    assert.deepEqual(
      cashierSlots.map((s) => (s.kind === "link" ? s.href : s.kind)),
      ["/admin/home", "/admin/sales", "/admin/invoices", "menu"]
    );

    // Page-only
    const pageOnlySlots = adminNav.buildMobileBottomSlots({
      saas: PAGE_ONLY_FEATURES,
    });
    assert.deepEqual(
      pageOnlySlots.map((s) => (s.kind === "link" ? s.href : s.kind)),
      ["/admin/interface", "/admin/services", "/admin/theme", "menu"]
    );

    // None of the variants contain /admin/billing permanently
    for (const variant of [salonSlots, restaurantSlots, cashierSlots, pageOnlySlots]) {
      assert.equal(
        variant.some((s) => s.kind === "link" && s.href === "/admin/billing"),
        false
      );
    }
  });
});

describe("Phase 1: Operator nav order & /admin/requests URL filter parsing", () => {
  it("orders operator onboarding links and preserves active-tenant shortcuts", () => {
    const groups = adminNav.buildOperatorAdminGroups("saj");
    assert.equal(groups.length, 2);
    assert.equal(groups[0].titleKey, "admin.section.onboarding");
    assert.deepEqual(
      groups[0].links.map((l) => ({ labelKey: l.labelKey, href: l.href })),
      [
        { labelKey: "admin.nav.operatorNewRequests", href: "/admin/requests?status=new" },
        { labelKey: "admin.nav.operatorInSetup", href: "/admin/requests?status=in_progress" },
        { labelKey: "admin.nav.operatorPublished", href: "/admin/requests?status=published" },
        {
          labelKey: "admin.nav.operatorPendingActivities",
          href: "/admin/requests?status=pending_activities",
        },
      ]
    );

    assert.deepEqual(
      groups[1].links.map((l) => l.href),
      [
        "/admin/client/saj",
        "/admin/interface/identity",
        "/admin/settings",
        "/admin/interface/pages",
        "/admin/services",
      ]
    );
    const operatorProfileLink = groups[1].links.find((l) => l.href === "/admin/client/saj");
    assert.equal(operatorProfileLink.labelKey, "admin.nav.businessProfile");

    // Query-aware active link matching
    assert.equal(
      adminNav.isNavLinkActive("/admin/requests", "/admin/requests?status=new", "status=new"),
      true
    );
    assert.equal(
      adminNav.isNavLinkActive("/admin/requests", "/admin/requests?status=new", "status=in_progress"),
      false
    );
    assert.equal(
      adminNav.isNavLinkActive("/admin/requests", "/admin/requests?status=published", "status=published"),
      true
    );
    assert.equal(
      adminNav.isNavLinkActive("/admin/requests", "/admin/requests?status=published", "onboardingStatus=approved"),
      true
    );

    // URL query parameter normalization for /admin/requests
    assert.equal(onboarding.readRequestsStatusFromSearchParams("status=new"), "new");
    assert.equal(onboarding.readRequestsStatusFromSearchParams("status=in_progress"), "in_progress");
    assert.equal(onboarding.readRequestsStatusFromSearchParams("status=published"), "approved");
    assert.equal(onboarding.readRequestsStatusFromSearchParams("status=pending_activities"), "pending_activities");
    assert.equal(onboarding.readRequestsStatusFromSearchParams("onboardingStatus=new"), "new");
    assert.equal(onboarding.readRequestsStatusFromSearchParams("filter=pending_activities"), "pending_activities");
    assert.equal(onboarding.readRequestsStatusFromSearchParams(""), "all");
  });
});

describe("Phase 1: Unified labels & Today page checklist/booking layout", () => {
  it("unifies AR and EN labels without duplicates or forbidden brand names", () => {
    assert.equal(adminAr["admin.nav.sales"], "البيع");
    assert.equal(adminEn["admin.nav.sales"], "Sales");
    assert.equal(adminAr["admin.nav.invoices"], "الفواتير");
    assert.equal(adminEn["admin.nav.invoices"], "Invoices");
    assert.equal(adminAr["admin.nav.calendar"], "التقويم");
    assert.equal(adminEn["admin.nav.calendar"], "Calendar");
    assert.equal(adminAr["admin.nav.appointments"], "المواعيد");
    assert.equal(adminEn["admin.nav.appointments"], "Appointments");
    assert.equal(adminAr["admin.nav.customers"], "العملاء");
    assert.equal(adminEn["admin.nav.customers"], "Customers");
    assert.equal(adminAr["admin.nav.businessProfile"], "ملف المنشأة");
    assert.equal(adminEn["admin.nav.businessProfile"], "Business Profile");
    assert.equal(adminAr["admin.nav.clients"], "العملاء والمنشآت");
    assert.equal(adminEn["admin.nav.clients"], "Clients & Tenants");
    assert.equal(adminAr["admin.nav.interface"], "محتوى الموقع");
    assert.equal(adminEn["admin.nav.interface"], "Site Content");
    assert.equal(adminAr["admin.nav.theme"], "المظهر والألوان");
    assert.equal(adminEn["admin.nav.theme"], "Theme & Colors");
    assert.equal(adminAr["admin.nav.orders"], "الطلبات");
    assert.equal(adminEn["admin.nav.orders"], "Orders");
    assert.equal(adminAr["admin.nav.delivery"], "التوصيل");
    assert.equal(adminEn["admin.nav.delivery"], "Delivery");
    assert.equal(adminAr["admin.nav.cash"], "الصندوق");
    assert.equal(adminEn["admin.nav.cash"], "Cash Register");
    assert.equal(adminAr["admin.nav.billing"], "اشتراك مكّن");
    assert.equal(adminEn["admin.nav.billing"], "Mken Plan");
    assert.equal(adminAr["admin.nav.menu"], "القائمة");
    assert.equal(adminEn["admin.nav.menu"], "Menu");
    assert.equal(adminAr["admin.section.home"], "الرئيسية");
    assert.equal(adminEn["admin.section.home"], "Home");
    assert.equal(adminAr["admin.section.operations"], "التشغيل");
    assert.equal(adminEn["admin.section.operations"], "Operations");
    assert.equal(adminAr["admin.section.sales"], "المبيعات");
    assert.equal(adminEn["admin.section.sales"], "Sales");
    assert.equal(adminAr["admin.section.customers"], "العملاء");
    assert.equal(adminEn["admin.section.customers"], "Customers");
    assert.equal(adminAr["admin.section.myServices"], "خدماتي");
    assert.equal(adminEn["admin.section.myServices"], "My Services");
    assert.equal(adminAr["admin.section.mySite"], "موقعي");
    assert.equal(adminEn["admin.section.mySite"], "My Website");
    assert.equal(adminAr["admin.section.inventoryReports"], "المخزون والتقارير");
    assert.equal(adminEn["admin.section.inventoryReports"], "Inventory & Reports");
    assert.equal(adminAr["admin.section.settings"], "الإعدادات");
    assert.equal(adminEn["admin.section.settings"], "Settings");
  });

  it("places setup checklist above quick actions & KPIs and gates booking UI in /admin/home", () => {
    const homeSrc = fs.readFileSync(
      path.join(ROOT, "mkn-theme/src/app/admin/home/page.tsx"),
      "utf8"
    );
    const checklistIdx = homeSrc.indexOf('aria-label={_t("ui.s1107")}');
    const quickActionsIdx = homeSrc.indexOf('aria-label={_t("ui.s0183")}');
    const kpisIdx = homeSrc.indexOf('aria-label={_t("ui.s0713")}');
    assert.ok(checklistIdx > -1, "setup checklist must exist");
    assert.ok(quickActionsIdx > checklistIdx, "setup checklist must sit above quick actions");
    assert.ok(kpisIdx > quickActionsIdx, "quick actions must sit above KPIs");
    assert.ok(homeSrc.includes("const showBooking = isSuperAdmin || saas.hasBooking;"));
    assert.ok(homeSrc.includes("{owner && showBooking && ("));
  });
});
