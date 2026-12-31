import type { Route } from "next";
import type { AdminKey } from "@/lib/i18n/dictionaries/ar/admin";
import type { SaasFeatures } from "@/lib/mken/saas";
import type { ClientType } from "@/types/database";

export type NavIconKey =
  | "layoutDashboard"
  | "users"
  | "palette"
  | "settings"
  | "building"
  | "calendar"
  | "inbox"
  | "layoutGrid"
  | "messageCircle"
  | "receipt"
  | "shoppingCart"
  | "usersRound"
  | "package"
  | "keyRound"
  | "type"
  | "megaphone"
  | "creditCard"
  | "contact"
  | "sun"
  | "shoppingBag"
  | "wallet"
  | "clipboardCheck"
  | "barChart"
  | "bike"
  | "sparkles"
  | "clock"
  | "checkCircle"
  | "listChecks";

export type NavFeatureGate =
  | "booking"
  | "queue"
  | "orders"
  | "crm"
  | "whatsapp"
  | "invoices"
  | "staff"
  | "nonPageOnly";

export type ActivityNavProfile = "appointments" | "orders" | "default";

export const DEFAULT_NAV_UPGRADE_HREF: Route = "/admin/billing";

export interface AdminNavLink {
  id: string;
  labelKey: AdminKey;
  href: string;
  icon: NavIconKey;
  feature?: NavFeatureGate;
  external?: boolean;
  locked?: boolean;
  lockReasonKey?: AdminKey;
  requiredPlanKey?: AdminKey;
  upgradeHref?: Route;
}

export interface AdminNavGroup {
  id: string;
  titleKey: AdminKey;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  links: AdminNavLink[];
}

export type MobileNavSlot =
  | {
      kind: "link";
      id: string;
      labelKey: AdminKey;
      href: string;
    }
  | {
      kind: "menu";
      id: "menu";
      labelKey: "admin.nav.menu";
    };

export interface TenantActivitySource {
  featuredActivity?: string | null;
  enabledActivities?: readonly string[] | null;
  type?: ClientType | string | null;
}

export const APPOINTMENT_FIRST_ACTIVITIES = new Set<string>([
  "barber-salon",
  "womens-salon",
  "spa-wellness",
  "healthcare",
  "fitness",
  "veterinary",
  "legal",
  "consulting",
  "photography",
  "tutoring",
  "hotels",
  "events",
  "bodybuilding",
  "football",
  "hockey",
  "salon",
  "hotel",
]);

export const ORDER_FIRST_ACTIVITIES = new Set<string>([
  "restaurant",
  "restaurants",
  "commerce",
  "car-care",
  "cleaning",
  "tailoring",
  "military-tailoring",
  "cafe",
  "cafes",
  "laundry",
  "laundries",
]);

export function resolveActivityNavProfile(
  source?: TenantActivitySource | null
): ActivityNavProfile {
  if (!source) return "default";

  const featured = (source.featuredActivity || "").trim().toLowerCase();
  if (featured) {
    if (APPOINTMENT_FIRST_ACTIVITIES.has(featured)) return "appointments";
    if (ORDER_FIRST_ACTIVITIES.has(featured)) return "orders";
  }

  const enabled = Array.isArray(source.enabledActivities)
    ? source.enabledActivities
        .map((id) => String(id || "").trim().toLowerCase())
        .filter(Boolean)
    : [];

  if (enabled.length > 0) {
    const hasAppt = enabled.some((id) => APPOINTMENT_FIRST_ACTIVITIES.has(id));
    const hasOrder = enabled.some((id) => ORDER_FIRST_ACTIVITIES.has(id));
    if (hasAppt && !hasOrder) return "appointments";
    if (hasOrder && !hasAppt) return "orders";
    if (hasAppt && hasOrder) return "default";
  }

  const type = (source.type || "").trim().toLowerCase();
  if (type === "salon" || type === "hotel") return "appointments";
  if (type === "restaurant" || type === "cafe" || type === "commerce") return "orders";

  return "default";
}

export function isNavFeatureAllowed(
  feature: NavFeatureGate | undefined,
  href: string,
  opts: {
    isSuperAdmin: boolean;
    isPageOnly: boolean;
    saas: SaasFeatures;
  }
): boolean {
  if (opts.isSuperAdmin || !feature) return true;
  if (opts.isPageOnly) return false;
  switch (feature) {
    case "nonPageOnly":
      return true;
    case "whatsapp":
      return opts.saas.hasWhatsApp;
    case "booking":
      return opts.saas.hasBooking;
    case "queue":
      return opts.saas.hasQueue;
    case "orders":
      return opts.saas.hasOrders;
    case "crm":
      return opts.saas.hasCrm;
    case "staff":
      return opts.saas.hasStaffPortal;
    case "invoices":
      if (href === "/admin/sales" || href === "/admin/invoices") return true;
      return opts.saas.hasInvoices;
    default:
      return true;
  }
}

export function resolveNavLockInfo(
  feature: NavFeatureGate | undefined,
  opts: { isPageOnly: boolean }
): { lockReasonKey: AdminKey; requiredPlanKey: AdminKey; upgradeHref: Route } {
  if (opts.isPageOnly) {
    return {
      lockReasonKey: "admin.nav.lockReason.pageOnlyPro",
      requiredPlanKey: "admin.nav.lockPlan.pro",
      upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
    };
  }
  switch (feature) {
    case "booking":
      return {
        lockReasonKey: "admin.nav.lockReason.booking",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "orders":
      return {
        lockReasonKey: "admin.nav.lockReason.orders",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "queue":
      return {
        lockReasonKey: "admin.nav.lockReason.queue",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "crm":
      return {
        lockReasonKey: "admin.nav.lockReason.crm",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "whatsapp":
      return {
        lockReasonKey: "admin.nav.lockReason.whatsapp",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "staff":
      return {
        lockReasonKey: "admin.nav.lockReason.staff",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    case "invoices":
      return {
        lockReasonKey: "admin.nav.lockReason.invoices",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
    default:
      return {
        lockReasonKey: "admin.nav.lockReason.pro",
        requiredPlanKey: "admin.nav.lockPlan.pro",
        upgradeHref: DEFAULT_NAV_UPGRADE_HREF,
      };
  }
}

function buildOperationsLinks(
  profile: ActivityNavProfile,
  activeClient: string
): AdminNavLink[] {
  const orders: AdminNavLink = {
    id: "orders",
    labelKey: "admin.nav.orders",
    href: "/admin/orders",
    icon: "inbox",
    feature: "orders",
  };
  const appointments: AdminNavLink = {
    id: "appointments",
    labelKey: "admin.nav.appointments",
    href: "/admin/appointments",
    icon: "calendar",
    feature: "booking",
  };
  const calendar: AdminNavLink = {
    id: "calendar",
    labelKey: "admin.nav.calendar",
    href: "/admin/calendar",
    icon: "calendar",
    feature: "booking",
  };
  const queue: AdminNavLink | null = activeClient
    ? {
        id: "queue",
        labelKey: "admin.nav.queue",
        href: `/queue.html?tenant=${encodeURIComponent(activeClient)}`,
        icon: "usersRound",
        feature: "queue",
        external: true,
      }
    : null;
  const delivery: AdminNavLink = {
    id: "delivery",
    labelKey: "admin.nav.delivery",
    href: "/admin/delivery",
    icon: "bike",
    feature: "orders",
  };

  const ordered: Array<AdminNavLink | null> =
    profile === "appointments"
      ? [appointments, calendar, queue, orders, delivery]
      : profile === "orders"
        ? [orders, delivery, appointments, calendar, queue]
        : [orders, appointments, calendar, queue, delivery];

  return ordered.filter((item): item is AdminNavLink => item !== null);
}

export function buildClientAdminGroups(opts: {
  saas: SaasFeatures;
  activeClient?: string;
  isSuperAdmin?: boolean;
  activitySource?: TenantActivitySource | null;
}): AdminNavGroup[] {
  const isSuperAdmin = Boolean(opts.isSuperAdmin);
  const isPageOnly = !isSuperAdmin && opts.saas.pageOnly;
  const activeClient = (opts.activeClient || "").trim();
  const profile = resolveActivityNavProfile(opts.activitySource);

  const decorateLinks = (links: AdminNavLink[]): AdminNavLink[] =>
    links.map((link) => {
      const allowed = isNavFeatureAllowed(link.feature, link.href, {
        isSuperAdmin,
        isPageOnly,
        saas: opts.saas,
      });
      if (allowed) {
        return { ...link, locked: false };
      }
      const lockInfo = resolveNavLockInfo(link.feature, { isPageOnly });
      return {
        ...link,
        locked: true,
        lockReasonKey: lockInfo.lockReasonKey,
        requiredPlanKey: lockInfo.requiredPlanKey,
        upgradeHref: lockInfo.upgradeHref,
      };
    });

  const homeGroup: AdminNavGroup = {
    id: "home",
    titleKey: "admin.section.home",
    links: decorateLinks([
      {
        id: "today",
        labelKey: "admin.nav.today",
        href: "/admin/home",
        icon: "sun",
        feature: "nonPageOnly",
      },
    ]),
  };

  const operationsGroup: AdminNavGroup = {
    id: "operations",
    titleKey: "admin.section.operations",
    links: decorateLinks(buildOperationsLinks(profile, activeClient)),
  };

  const salesGroup: AdminNavGroup = {
    id: "sales",
    titleKey: "admin.section.sales",
    links: decorateLinks([
      { id: "sales", labelKey: "admin.nav.sales", href: "/admin/sales", icon: "shoppingCart", feature: "invoices" },
      { id: "invoices", labelKey: "admin.nav.invoices", href: "/admin/invoices", icon: "receipt", feature: "invoices" },
      { id: "cash", labelKey: "admin.nav.cash", href: "/admin/cash", icon: "wallet", feature: "invoices" },
    ]),
  };

  const customersGroup: AdminNavGroup = {
    id: "customers",
    titleKey: "admin.section.customers",
    links: decorateLinks([
      { id: "customers", labelKey: "admin.nav.customers", href: "/admin/customers", icon: "contact", feature: "crm" },
      {
        id: "messages",
        labelKey: "admin.nav.messages",
        href: "/admin/messages",
        icon: "messageCircle",
        feature: "whatsapp",
      },
    ]),
  };

  const myServicesGroup: AdminNavGroup = {
    id: "myServices",
    titleKey: "admin.section.myServices",
    links: decorateLinks([
      { id: "services", labelKey: "admin.nav.services", href: "/admin/services", icon: "layoutGrid" },
    ]),
  };

  const mySiteGroup: AdminNavGroup = {
    id: "mySite",
    titleKey: "admin.section.mySite",
    links: decorateLinks([
      { id: "identity", labelKey: "admin.nav.identity", href: "/admin/interface/identity", icon: "sparkles" },
      { id: "interface", labelKey: "admin.nav.interface", href: "/admin/interface", icon: "type" },
      { id: "theme", labelKey: "admin.nav.theme", href: "/admin/theme", icon: "palette" },
      { id: "ads", labelKey: "admin.nav.ads", href: "/admin/ads", icon: "megaphone", feature: "nonPageOnly" },
    ]),
  };

  const inventoryReportsGroup: AdminNavGroup = {
    id: "inventoryReports",
    titleKey: "admin.section.inventoryReports",
    collapsible: true,
    defaultCollapsed: true,
    links: decorateLinks([
      { id: "inventory", labelKey: "admin.nav.inventory", href: "/admin/inventory", icon: "package", feature: "invoices" },
      { id: "purchases", labelKey: "admin.nav.purchases", href: "/admin/purchases", icon: "shoppingBag", feature: "invoices" },
      {
        id: "stocktaking",
        labelKey: "admin.nav.stocktaking",
        href: "/admin/stocktaking",
        icon: "clipboardCheck",
        feature: "invoices",
      },
      { id: "reports", labelKey: "admin.nav.reports", href: "/admin/reports", icon: "barChart", feature: "invoices" },
    ]),
  };

  const rawSettingsLinks = decorateLinks([
    { id: "settings", labelKey: "admin.settings.title", href: "/admin/settings", icon: "building" },
    { id: "staff", labelKey: "admin.nav.staff", href: "/admin/staff", icon: "usersRound", feature: "staff" },
    {
      id: "queueStaff",
      labelKey: "admin.nav.queueStaff",
      href: "/admin/queue/staff",
      icon: "keyRound",
      feature: "queue",
    },
    { id: "payments", labelKey: "admin.nav.payments", href: "/admin/payments", icon: "keyRound", feature: "nonPageOnly" },
    { id: "billing", labelKey: "admin.nav.billing", href: "/admin/billing", icon: "creditCard" },
  ]);

  const settingsGroup: AdminNavGroup = {
    id: "settings",
    titleKey: "admin.section.settings",
    links: isPageOnly
      ? [
          ...rawSettingsLinks.filter((link) => !link.locked),
          ...rawSettingsLinks.filter((link) => link.locked),
        ]
      : rawSettingsLinks,
  };

  if (isPageOnly) {
    const unlockedTopGroups: AdminNavGroup[] = [
      { ...mySiteGroup, collapsible: false, defaultCollapsed: false },
      { ...myServicesGroup, collapsible: false, defaultCollapsed: false },
      { ...settingsGroup, collapsible: false, defaultCollapsed: false },
    ];
    const lockedOperationalGroups: AdminNavGroup[] = [
      homeGroup,
      operationsGroup,
      salesGroup,
      customersGroup,
      inventoryReportsGroup,
    ].map((group) => ({
      ...group,
      collapsible: true,
      defaultCollapsed: true,
    }));

    return [...unlockedTopGroups, ...lockedOperationalGroups].filter((group) => group.links.length > 0);
  }

  const rawGroups: AdminNavGroup[] = [
    homeGroup,
    operationsGroup,
    salesGroup,
    customersGroup,
    myServicesGroup,
    mySiteGroup,
    inventoryReportsGroup,
    settingsGroup,
  ];

  return rawGroups
    .filter((group) => group.links.length > 0)
    .map((group) => {
      const allLocked = group.links.every((link) => Boolean(link.locked));
      if (allLocked) {
        return {
          ...group,
          collapsible: true,
          defaultCollapsed: true,
        };
      }
      return group;
    });
}

export function buildSuperAdminGroups(opts: {
  saas: SaasFeatures;
  activeClient?: string;
  activitySource?: TenantActivitySource | null;
}): AdminNavGroup[] {
  const platformGroup: AdminNavGroup = {
    id: "superAdmin",
    titleKey: "admin.superAdmin",
    links: [
      { id: "dashboard", labelKey: "admin.title", href: "/admin", icon: "layoutDashboard", locked: false },
      { id: "requests", labelKey: "admin.nav.requests", href: "/admin/requests", icon: "inbox", locked: false },
      { id: "clientThemes", labelKey: "admin.nav.theme", href: "/admin#clients", icon: "palette", locked: false },
      { id: "clients", labelKey: "admin.nav.clients", href: "/admin#manage", icon: "users", locked: false },
      { id: "licenses", labelKey: "admin.nav.licenses", href: "/admin/licenses", icon: "keyRound", locked: false },
      { id: "deliveryOps", labelKey: "admin.nav.deliveryOps", href: "/admin/delivery/ops", icon: "bike", locked: false },
      { id: "platformSettings", labelKey: "admin.nav.settings", href: "/admin#settings", icon: "settings", locked: false },
    ],
  };

  return [
    platformGroup,
    ...buildClientAdminGroups({
      saas: opts.saas,
      activeClient: opts.activeClient,
      isSuperAdmin: true,
      activitySource: opts.activitySource,
    }),
  ];
}

export function buildOperatorAdminGroups(activeClient?: string): AdminNavGroup[] {
  const cleanClient = (activeClient || "").trim();
  return [
    {
      id: "onboarding",
      titleKey: "admin.section.onboarding",
      links: [
        {
          id: "operatorNewRequests",
          labelKey: "admin.nav.operatorNewRequests",
          href: "/admin/requests?status=new",
          icon: "sparkles",
          locked: false,
        },
        {
          id: "operatorInSetup",
          labelKey: "admin.nav.operatorInSetup",
          href: "/admin/requests?status=in_progress",
          icon: "clock",
          locked: false,
        },
        {
          id: "operatorPublished",
          labelKey: "admin.nav.operatorPublished",
          href: "/admin/requests?status=published",
          icon: "checkCircle",
          locked: false,
        },
        {
          id: "operatorPendingActivities",
          labelKey: "admin.nav.operatorPendingActivities",
          href: "/admin/requests?status=pending_activities",
          icon: "listChecks",
          locked: false,
        },
      ],
    },
    {
      id: "mySite",
      titleKey: "admin.section.mySite",
      links: [
        ...(cleanClient
          ? [
              {
                id: "businessProfile",
                labelKey: "admin.nav.businessProfile" as AdminKey,
                href: `/admin/client/${encodeURIComponent(cleanClient)}`,
                icon: "layoutDashboard" as NavIconKey,
                locked: false,
              },
            ]
          : []),
        { id: "identity", labelKey: "admin.nav.identity", href: "/admin/interface/identity", icon: "sparkles", locked: false },
        { id: "settings", labelKey: "admin.settings.title", href: "/admin/settings", icon: "building", locked: false },
        { id: "pages", labelKey: "admin.nav.pages", href: "/admin/interface/pages", icon: "type", locked: false },
        { id: "services", labelKey: "admin.nav.services", href: "/admin/services", icon: "layoutGrid", locked: false },
      ],
    },
  ];
}

export function buildSalesAdminGroups(): AdminNavGroup[] {
  return [
    {
      id: "sales",
      titleKey: "admin.section.sales",
      links: [
        { id: "today", labelKey: "admin.nav.today", href: "/admin/home", icon: "sun", locked: false },
        { id: "sales", labelKey: "admin.nav.sales", href: "/admin/sales", icon: "shoppingCart", locked: false },
        { id: "invoices", labelKey: "admin.nav.invoices", href: "/admin/invoices", icon: "receipt", locked: false },
        { id: "billing", labelKey: "admin.nav.billing", href: "/admin/billing", icon: "creditCard", locked: false },
      ],
    },
  ];
}

export function buildMobileBottomSlots(opts: {
  saas: SaasFeatures;
  isSuperAdmin?: boolean;
  salesOnly?: boolean;
  activitySource?: TenantActivitySource | null;
}): MobileNavSlot[] {
  const isSuperAdmin = Boolean(opts.isSuperAdmin);
  const isPageOnly = !isSuperAdmin && opts.saas.pageOnly;

  if (isPageOnly) {
    return [
      { kind: "link", id: "mySite", labelKey: "admin.section.mySite", href: "/admin/interface" },
      { kind: "link", id: "myServices", labelKey: "admin.section.myServices", href: "/admin/services" },
      { kind: "link", id: "theme", labelKey: "admin.nav.themeShort", href: "/admin/theme" },
      { kind: "menu", id: "menu", labelKey: "admin.nav.menu" },
    ];
  }

  if (opts.salesOnly) {
    return [
      { kind: "link", id: "home", labelKey: "admin.section.home", href: "/admin/home" },
      { kind: "link", id: "sales", labelKey: "admin.nav.sales", href: "/admin/sales" },
      { kind: "link", id: "invoices", labelKey: "admin.nav.invoices", href: "/admin/invoices" },
      { kind: "menu", id: "menu", labelKey: "admin.nav.menu" },
    ];
  }

  const profile = resolveActivityNavProfile(opts.activitySource);
  const canOrders = isSuperAdmin || opts.saas.hasOrders;
  const canBooking = isSuperAdmin || opts.saas.hasBooking;

  let thirdSlot: MobileNavSlot;
  if (profile === "appointments") {
    if (canBooking) {
      thirdSlot = {
        kind: "link",
        id: "appointments",
        labelKey: "admin.nav.appointments",
        href: "/admin/appointments",
      };
    } else if (canOrders) {
      thirdSlot = {
        kind: "link",
        id: "orders",
        labelKey: "admin.nav.orders",
        href: "/admin/orders",
      };
    } else {
      thirdSlot = {
        kind: "link",
        id: "customers",
        labelKey: "admin.nav.customers",
        href: "/admin/customers",
      };
    }
  } else {
    if (canOrders) {
      thirdSlot = {
        kind: "link",
        id: "orders",
        labelKey: "admin.nav.orders",
        href: "/admin/orders",
      };
    } else if (canBooking) {
      thirdSlot = {
        kind: "link",
        id: "appointments",
        labelKey: "admin.nav.appointments",
        href: "/admin/appointments",
      };
    } else {
      thirdSlot = {
        kind: "link",
        id: "customers",
        labelKey: "admin.nav.customers",
        href: "/admin/customers",
      };
    }
  }

  return [
    { kind: "link", id: "home", labelKey: "admin.section.home", href: "/admin/home" },
    { kind: "link", id: "sales", labelKey: "admin.nav.sales", href: "/admin/sales" },
    thirdSlot,
    { kind: "menu", id: "menu", labelKey: "admin.nav.menu" },
  ];
}

export function isNavLinkActive(
  pathname: string,
  href: string,
  searchParams?: URLSearchParams | string | null
): boolean {
  const [pathAndQuery, hash] = href.split("#");
  if (hash !== undefined) return false;
  const [itemPath, itemQuery] = (pathAndQuery || "/").split("?");

  if (itemQuery) {
    if (pathname !== itemPath) return false;
    const expected = new URLSearchParams(itemQuery);
    const actual =
      typeof searchParams === "string"
        ? new URLSearchParams(searchParams.startsWith("?") ? searchParams.slice(1) : searchParams)
        : searchParams || new URLSearchParams();

    for (const [key, val] of expected.entries()) {
      const actualVal = actual.get(key);
      if (actualVal === val) continue;
      if (key === "status") {
        const legacyVal = actual.get("onboardingStatus") || actual.get("filter");
        if (legacyVal === val) continue;
        if (val === "published" && (actualVal === "approved" || legacyVal === "approved")) continue;
      }
      return false;
    }
    return true;
  }

  if (itemPath === "/admin") return pathname === "/admin";
  if (
    itemPath === "/admin/interface" &&
    (pathname === "/admin/interface/identity" || pathname.startsWith("/admin/interface/identity/"))
  ) {
    return false;
  }
  return pathname === itemPath || (itemPath !== "/" && pathname.startsWith(`${itemPath}/`));
}

export function isNavGroupActive(
  group: AdminNavGroup,
  pathname: string,
  searchParams?: URLSearchParams | string | null
): boolean {
  return group.links.some(
    (link) => !link.locked && isNavLinkActive(pathname, link.href, searchParams)
  );
}

export function isNavGroupExpandedByDefault(
  group: AdminNavGroup,
  pathname: string,
  searchParams?: URLSearchParams | string | null
): boolean {
  if (!group.collapsible && !group.defaultCollapsed) return true;
  if (group.defaultCollapsed === false) return true;
  return isNavGroupActive(group, pathname, searchParams);
}
