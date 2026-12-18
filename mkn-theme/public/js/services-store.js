/**
 * إعدادات المنصة: data/config.json + localStorage
 * يدعم الأنشطة الرئيسية (enabledActivities) والخدمات الفرعية (enabled)
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'mken_platform_config';
  var ADMIN_KEY = 'mken_platform_admin';
  var CONFIG_URL = 'data/config.json';

  function getStorageKey() {
    return _currentTenantSlug ? (STORAGE_KEY + '_' + _currentTenantSlug) : STORAGE_KEY;
  }
  var DEFAULT_PHONE = '966543530333';

  var DEFAULT_EMAILS = {
    inquiries: { enabled: true, value: 'info@mken.live' },
    sales: { enabled: true, value: 'sales@mken.live' },
    support: { enabled: true, value: 'CS@mken.live' },
  };

  var DEFAULT_SOCIAL = {
    whatsapp: { enabled: true, value: DEFAULT_PHONE },
    instagram: { enabled: false, value: '' },
    twitter: { enabled: false, value: '' },
    facebook: { enabled: false, value: '' },
    tiktok: { enabled: false, value: '' },
    linkedin: { enabled: false, value: '' },
  };

  var DEFAULT_BRAND = {
    name: 'مكن',
    tagline: 'حلول رقمية متكاملة لنمو أعمالك',
    logo: 'assets/mken-logo.png',
  };

    var DEFAULT_QUEUE = {
    enabled: true,
    serviceMode: 'hybrid',
    targetServiceMinutes: 10,
    alertThreshold: 2,
    safetyMultiplier: 1.15,
    snoozeMinutes: 5,
    enableWebPush: true,
    enableWhatsapp: true,
    soundNotifications: true
  };

  var DEFAULT_BOOKING = {
    enabled: true,
    slotDuration: 30,
    advanceDays: 14,
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    workingHours: { start: '09:00', end: '22:00' },
    maxPerSlot: 3,
    reminders: {
      enabled: true,
      hoursBefore: [24, 2],
      windowMinutes: 60,
    },
  };

  var DEFAULT_SERVICE_AREA = {
    enabled: true,
    displayOnHomepage: true,
    city: 'جدة',
    center: { lat: 21.485811, lng: 39.192505 },
    radiusKm: 25,
    coverageNote: 'نصل إلى جميع أحياء جدة خلال ساعتين',
    showAsFullCity: true,
  };

  var DEFAULT_PUSH = {
    enabled: false,
    vapidPublicKey: '',
  };

  var DEFAULT_SUPABASE = {
    enabled: false,
    url: '',
    key: '',
  };

  var DEFAULT_WHATSAPP_API = {
    enabled: false,
    provider: 'none',
    url: '',
    instanceId: '',
    phoneNumberId: '',
    token: '',
    accountSid: '',
    fromNumber: '',
    templateName: '',
    languageCode: 'ar',
    sendConfirmation: true,
    sendReminder: true,
    sendOrderConfirmation: true,
    sendQrCode: false,
    sendOwnerAlert: false,
    ownerAlertPhone: '',
    useMetaTemplateComponents: false,
    templates: {},
  };

  var DEFAULT_PAYMENT = {
    enabled: false,
    provider: 'moyasar',
    publishableKey: '',
    requirePayment: false,
    sandbox: true,
    currency: 'SAR',
  };

  var DEFAULT_SAAS = {
    baseDomain: '',
    useSubdomains: true,
  };

  var PLATFORM_HOST_SUFFIXES = ['vercel.app', 'netlify.app', 'github.io', 'pages.dev'];

  var DEFAULT_CONFIG = {
    enabledActivities: ['tech-digital', 'it-support'],
    enabled: [
      'web-design', 'mobile-apps', 'landing-pages', 'seo',
      'whatsapp-crm', 'social-media', 'branding', 'ecommerce',
      'computer', 'laptop-repair',
    ],
    featuredActivity: 'tech-digital',
    featured: 'web-design',
    heroFocus: 'web-design',
    theme: 'slate',
    phone: DEFAULT_PHONE,
    social: DEFAULT_SOCIAL,
    emails: DEFAULT_EMAILS,
    brand: DEFAULT_BRAND,
    heroImage: 'assets/mken-hero.png',
    activities: {},
    services: {},
    booking: DEFAULT_BOOKING,
    queue: DEFAULT_QUEUE,
    serviceArea: DEFAULT_SERVICE_AREA,
    push: DEFAULT_PUSH,
    supabase: DEFAULT_SUPABASE,
    saas: { baseDomain: 'mken.live', useSubdomains: true },
    whatsappApi: DEFAULT_WHATSAPP_API,
    payment: DEFAULT_PAYMENT,
    updatedAt: null,
  };

  function resolver() {
    return window.MkenContentResolver;
  }

  var VALID_THEMES = ['terracotta', 'ocean', 'forest', 'midnight', 'desert', 'slate'];
  var _config = null;
  var _source = 'default';
  var _ready = null;
  var _currentTenantSlug = null;

  function getCurrentTenantSlug() {
    return _currentTenantSlug;
  }

  function getActivitiesCatalog() {
    return window.MkenActivitiesCatalog || [];
  }

  function getCatalog() {
    return window.MkenServicesCatalog || [];
  }

  function getActivityById(id) {
    return getActivitiesCatalog().find(function (a) { return a.id === id; });
  }

  function getServicesForActivity(activityId) {
    return getCatalog().filter(function (s) { return s.activityId === activityId; });
  }

  function normalizePhone(value) {
    var digits = (value || '').replace(/\D/g, '');
    if (!digits) return DEFAULT_PHONE;
    if (digits.indexOf('00966') === 0) digits = digits.slice(2);
    if (digits.indexOf('966') === 0) return digits;
    if (digits.indexOf('0') === 0) return '966' + digits.slice(1);
    if (digits.length === 9) return '966' + digits;
    return digits;
  }

  function formatPhoneDisplay(phone) {
    var digits = normalizePhone(phone);
    if (digits.indexOf('966') === 0 && digits.length >= 12) {
      var local = digits.slice(3);
      return '+966 ' + local.slice(0, 2) + ' ' + local.slice(2, 5) + ' ' + local.slice(5);
    }
    return '+' + digits;
  }

  function telLink(phone) { return 'tel:+' + normalizePhone(phone); }
  function waLink(phone) { return 'https://wa.me/' + normalizePhone(phone); }

  function normalizeSocial(rawSocial) {
    var social = {};
    var catalog = (window.MkenSocialCatalog && window.MkenSocialCatalog.PLATFORMS) || [];
    catalog.forEach(function (platform) {
      var incoming = (rawSocial && rawSocial[platform.id]) || {};
      var fallback = DEFAULT_SOCIAL[platform.id] || { enabled: false, value: '' };
      social[platform.id] = {
        enabled: !!incoming.enabled,
        value: typeof incoming.value === 'string' ? incoming.value.trim() : fallback.value,
      };
    });
    if (social.whatsapp && social.whatsapp.enabled && !social.whatsapp.value) {
      social.whatsapp.value = DEFAULT_PHONE;
    }
    return social;
  }

  function getSocialUrl(platformId, social) {
    var entry = social && social[platformId];
    if (!entry || !entry.enabled || !entry.value) return '';
    var catalog = window.MkenSocialCatalog;
    return catalog ? catalog.buildUrl(platformId, entry.value) : '';
  }

  function getEnabledSocial(social) {
    var catalog = (window.MkenSocialCatalog && window.MkenSocialCatalog.PLATFORMS) || [];
    return catalog.filter(function (p) {
      var e = social[p.id];
      return e && e.enabled && e.value;
    }).map(function (p) {
      return { id: p.id, name: p.name, icon: p.icon, url: getSocialUrl(p.id, social) };
    }).filter(function (i) { return !!i.url; });
  }

  function getEmailsCatalog() {
    return (window.MkenEmailsCatalog && window.MkenEmailsCatalog.TYPES) || [];
  }

  function isValidEmail(value) {
    var emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(value);
  }

  function normalizeEmails(rawEmails) {
    var emails = {};
    var catalog = getEmailsCatalog();
    var defaults = DEFAULT_EMAILS;
    catalog.forEach(function (type) {
      var incoming = (rawEmails && rawEmails[type.id]) || {};
      var fallback = defaults[type.id] || { enabled: false, value: '' };
      emails[type.id] = {
        enabled: !!incoming.enabled,
        value: typeof incoming.value === 'string' ? incoming.value.trim() : fallback.value,
      };
    });
    return emails;
  }

  function getEnabledEmails(emails) {
    return getEmailsCatalog().filter(function (type) {
      var entry = emails && emails[type.id];
      return entry && entry.enabled && entry.value && isValidEmail(entry.value);
    }).map(function (type) {
      var entry = emails[type.id];
      return { id: type.id, name: type.name, icon: type.icon, value: entry.value, mailto: 'mailto:' + entry.value };
    });
  }

  function normalizeBrand(raw) {
    var incoming = raw || {};
    return {
      name: incoming.name !== undefined ? String(incoming.name).trim() : DEFAULT_BRAND.name,
      tagline: incoming.tagline !== undefined ? String(incoming.tagline).trim() : DEFAULT_BRAND.tagline,
      logo: typeof incoming.logo === 'string' ? incoming.logo.trim() : '',
    };
  }

  function normalizeActivitiesMap(raw, cfg) {
    var map = {};
    var incoming = raw || {};
    getActivitiesCatalog().forEach(function (act) {
      var ov = incoming[act.id] || {};
      var entry = {};
      ['icon', 'title', 'shortTitle', 'tagline', 'description', 'heroImage', 'theme'].forEach(function (key) {
        if (ov[key] !== undefined && ov[key] !== '') entry[key] = ov[key];
      });
      if (ov.booking && typeof ov.booking === 'object') entry.booking = ov.booking;
      if (ov.content && typeof ov.content === 'object') entry.content = ov.content;
      if (Object.keys(entry).length) map[act.id] = entry;
    });
    return map;
  }

  function normalizeServicesMap(raw) {
    var map = {};
    var incoming = raw || {};
    getCatalog().forEach(function (svc) {
      var ov = incoming[svc.id] || {};
      var entry = {};
      ['icon', 'title', 'shortTitle', 'description', 'category', 'price', 'stayUnit'].forEach(function (key) {
        if (ov[key] !== undefined && ov[key] !== '') entry[key] = ov[key];
      });
      if (ov.roomCount != null && ov.roomCount !== '') {
        var rooms = parseInt(ov.roomCount, 10);
        if (rooms >= 1) entry.roomCount = rooms;
      }
      if (Array.isArray(ov.features) && ov.features.length) entry.features = ov.features.slice();
      if (Object.keys(entry).length) map[svc.id] = entry;
    });
    return map;
  }

  function getBrand(config) {
    return normalizeBrand((config || loadConfig()).brand);
  }

  function normalizeBooking(raw) {
    var incoming = raw || {};
    var hours = incoming.workingHours || {};
    var days = Array.isArray(incoming.workingDays) ? incoming.workingDays.slice() : DEFAULT_BOOKING.workingDays.slice();
    days = days.filter(function (d) { return d >= 0 && d <= 6; });
    if (!days.length) days = DEFAULT_BOOKING.workingDays.slice();
    return {
      enabled: incoming.enabled !== false,
      slotDuration: (function () {
        var slot = parseInt(incoming.slotDuration, 10);
        return slot >= 15 && slot <= 480 ? slot : DEFAULT_BOOKING.slotDuration;
      })(),
      advanceDays: Math.min(60, Math.max(1, parseInt(incoming.advanceDays, 10) || DEFAULT_BOOKING.advanceDays)),
      workingDays: days,
      workingHours: {
        start: /^\d{2}:\d{2}$/.test(hours.start) ? hours.start : DEFAULT_BOOKING.workingHours.start,
        end: /^\d{2}:\d{2}$/.test(hours.end) ? hours.end : DEFAULT_BOOKING.workingHours.end,
      },
      maxPerSlot: Math.max(1, parseInt(incoming.maxPerSlot, 10) || DEFAULT_BOOKING.maxPerSlot),
      reminders: (function () {
        var bookingStore = window.MkenBookingStore;
        if (bookingStore && bookingStore.getReminderSettings) {
          return bookingStore.getReminderSettings(incoming);
        }
        var rem = incoming.reminders || {};
        return {
          enabled: rem.enabled !== false,
          hoursBefore: Array.isArray(rem.hoursBefore) && rem.hoursBefore.length ? rem.hoursBefore : [24, 2],
          windowMinutes: parseInt(rem.windowMinutes, 10) || 60,
        };
      })(),
    };
  }

  function normalizeServiceArea(raw) {
    var incoming = raw || {};
    var lat = parseFloat(incoming.center && incoming.center.lat);
    var lng = parseFloat(incoming.center && incoming.center.lng);
    return {
      enabled: incoming.enabled !== false,
      displayOnHomepage: incoming.displayOnHomepage !== false,
      city: (incoming.city && String(incoming.city).trim()) || DEFAULT_SERVICE_AREA.city,
      center: {
        lat: isNaN(lat) ? DEFAULT_SERVICE_AREA.center.lat : lat,
        lng: isNaN(lng) ? DEFAULT_SERVICE_AREA.center.lng : lng,
      },
      radiusKm: Math.min(80, Math.max(5, parseFloat(incoming.radiusKm) || DEFAULT_SERVICE_AREA.radiusKm)),
      coverageNote: typeof incoming.coverageNote === 'string' ? incoming.coverageNote.trim() : DEFAULT_SERVICE_AREA.coverageNote,
      showAsFullCity: incoming.showAsFullCity !== false,
    };
  }

  function normalizePush(raw) {
    var incoming = raw || {};
    return {
      enabled: incoming.enabled === true,
      vapidPublicKey: typeof incoming.vapidPublicKey === 'string' ? incoming.vapidPublicKey.trim() : '',
    };
  }

  function normalizeActivityBooking(raw) {
    var base = normalizeBooking(raw);
    var incoming = raw || {};
    if (incoming.type) base.type = incoming.type;
    if (incoming.ctaLabel) base.ctaLabel = String(incoming.ctaLabel).trim();
    if (incoming.partySizeLabel) base.partySizeLabel = String(incoming.partySizeLabel).trim();
    if (incoming.collectPartySize === true) base.collectPartySize = true;
    if (incoming.collectNights === true) base.collectNights = true;
    if (incoming.skipTimeSelection === true) base.skipTimeSelection = true;
    if (incoming.requiresAddress === true) base.requiresAddress = true;
    if (/^\d{2}:\d{2}$/.test(incoming.checkInTime)) base.checkInTime = incoming.checkInTime;
    if (/^\d{2}:\d{2}$/.test(incoming.checkOutTime)) base.checkOutTime = incoming.checkOutTime;
    var portal = typeof incoming.portalUrl === 'string' ? incoming.portalUrl.trim() : '';
    if (portal) base.portalUrl = portal;
    if (base.type === 'stay' || base.skipTimeSelection) {
      if (!base.checkInTime) base.checkInTime = '16:00';
      if (!base.checkOutTime) base.checkOutTime = '12:00';
    }
    return base;
  }


  function normalizeQueue(raw) {
    if (!raw || typeof raw !== 'object') return Object.assign({}, DEFAULT_QUEUE);
    return {
      enabled: raw.enabled !== false,
      serviceMode: raw.serviceMode || 'hybrid',
      targetServiceMinutes: typeof raw.targetServiceMinutes === 'number' ? raw.targetServiceMinutes : 10,
      alertThreshold: typeof raw.alertThreshold === 'number' ? raw.alertThreshold : 2,
      safetyMultiplier: typeof raw.safetyMultiplier === 'number' ? raw.safetyMultiplier : 1.15,
      snoozeMinutes: typeof raw.snoozeMinutes === 'number' ? raw.snoozeMinutes : 5,
      enableWebPush: raw.enableWebPush !== false,
      enableWhatsapp: raw.enableWhatsapp !== false,
      soundNotifications: raw.soundNotifications !== false
    };
  }

  function getQueue(config) {
    return normalizeQueue((config || loadConfig()).queue);
  }

  function isQueueEnabled(config) {
    var q = getQueue(config);
    return !!q.enabled;
  }

  function getServiceMode(config) {
    var q = getQueue(config);
    return q.serviceMode || 'hybrid';
  }

  function getBooking(config) {
    return normalizeBooking((config || loadConfig()).booking);
  }

  function getBookingForActivity(activityId, config) {
    config = config || loadConfig();
    var base = getBooking(config);
    var act = getResolvedActivity(activityId, config);
    if (!act || !act.booking) return base;
    var r = resolver();
    var merged = r && r.deepMerge ? r.deepMerge(base, act.booking) : Object.assign({}, base, act.booking);
    return normalizeActivityBooking(merged);
  }

  function serviceNeedsAddress(service, activityId, config) {
    if (service && service.requiresAddress) return true;
    var act = getResolvedActivity(activityId, config);
    return !!(act && act.booking && act.booking.requiresAddress);
  }

  function getServiceDeliveryMode(service) {
    var mode = service && service.deliveryMode;
    if (mode === 'remote' || mode === 'in_person' || mode === 'hybrid') return mode;
    return 'in_person';
  }

  function serviceNeedsAddressForDelivery(service, activityId, config, selectedDelivery) {
    if (serviceNeedsAddress(service, activityId, config)) return true;
    var mode = getServiceDeliveryMode(service);
    if (mode === 'remote') return false;
    if (mode === 'hybrid') return selectedDelivery === 'in_person';
    return false;
  }

  function serviceShowsDeliveryChoice(service) {
    return getServiceDeliveryMode(service) === 'hybrid';
  }

  function serviceIsRemoteOnly(service) {
    return getServiceDeliveryMode(service) === 'remote';
  }

  function getVenueNote(config) {
    config = config || loadConfig();
    var area = normalizeServiceArea(config.serviceArea);
    var parts = [];
    if (area.city) parts.push(area.city);
    if (area.coverageNote) parts.push(area.coverageNote);
    if (area.googleMapsUrl) parts.push(area.googleMapsUrl);
    return parts.join(' — ');
  }

  function getActivityBookingPortalUrl(activityId, config) {
    var act = getResolvedActivity(activityId, config);
    var url = act && act.booking && act.booking.portalUrl;
    return typeof url === 'string' ? url.trim() : '';
  }

  function getBookableActivities() {
    return getEnabledActivities().filter(function (act) {
      if (getActivityBookingPortalUrl(act.id)) return false;
      var profile = window.MkenUiProfile && window.MkenUiProfile.get(act.uiProfile);
      if (!profile || !profile.showBooking) return false;
      return getEnabledServicesByActivity(act.id).length > 0;
    });
  }

  function getOrderableActivities() {
    return getEnabledActivities().filter(function (act) {
      if (getActivityBookingPortalUrl(act.id)) return false;
      var profile = window.MkenUiProfile && window.MkenUiProfile.get(act.uiProfile);
      return profile && profile.showOrder && getEnabledServicesByActivity(act.id).length > 0;
    });
  }

  function pruneEnabledServices(cfg, rawHasEnabled) {
    var activities = cfg.enabledActivities || [];
    var catalog = getCatalog();
    cfg.enabled = (cfg.enabled || []).filter(function (id) {
      var svc = catalog.find(function (s) { return s.id === id; });
      return svc && activities.indexOf(svc.activityId) !== -1;
    });
    if (!rawHasEnabled && !cfg.enabled.length && activities.length) {
      var first = activities[0];
      var svcs = getServicesForActivity(first);
      if (svcs.length) cfg.enabled = [svcs[0].id];
    }
  }

  function getClientDefaults(slug) {
    if (slug === 'demo') {
      return {
        brand: {
          name: 'صالون النخبة',
          tagline: 'مثال حي لمنصة مكن — فواتير ZATCA · واتساب CRM · حجز أونلاين',
          logo: '',
        },
        enabledActivities: ['barber-salon'],
        enabled: ['mens-haircut', 'beard-grooming', 'kids-haircut', 'home-barber'],
        featuredActivity: 'barber-salon',
        featured: 'mens-haircut',
        heroFocus: 'mens-haircut',
        theme: 'terracotta',
        phone: '966543530333',
        social: {
          whatsapp: { enabled: true, value: '966543530333' },
          instagram: { enabled: true, value: 'mken_live' },
          twitter: { enabled: false, value: '' },
          facebook: { enabled: false, value: '' },
          tiktok: { enabled: false, value: '' },
          linkedin: { enabled: false, value: '' },
        },
        emails: {
          inquiries: { enabled: true, value: 'demo@mken.live' },
          sales: { enabled: true, value: 'sales@mken.live' },
          support: { enabled: true, value: 'CS@mken.live' },
        },
        heroImage: 'assets/mken-hero.png',
        activities: {},
        services: {},
        booking: Object.assign({}, DEFAULT_BOOKING, {
          workingHours: { start: '10:00', end: '22:00' },
          maxPerSlot: 2,
        }),
        serviceArea: Object.assign({}, DEFAULT_SERVICE_AREA, {
          enabled: true,
          displayOnHomepage: true,
          city: 'الرياض',
          center: { lat: 24.7136, lng: 46.6753 },
          radiusKm: 20,
          coverageNote: 'نخدم أحياء الرياض — حي النخيل، العليا، الملز، واليرموك',
          showAsFullCity: false,
        }),
        push: Object.assign({}, DEFAULT_PUSH),
        supabase: Object.assign({}, DEFAULT_SUPABASE),
        saas: { baseDomain: 'mken.live', useSubdomains: true },
        whatsappApi: Object.assign({}, DEFAULT_WHATSAPP_API, { enabled: true }),
        payment: Object.assign({}, DEFAULT_PAYMENT),
        updatedAt: null,
      };
    }

    if (slug === 'almasabi') {
      return {
        brand: {
          name: 'مؤسسة المصعبي للتجارة',
          tagline: 'نحميك من الشمس… ونضيف الفخامة لمكانك',
          logo: '',
        },
        enabledActivities: ['commerce'],
        enabled: [
          'general-product', 'electronics-item', 'grocery-box',
          'custom-gift', 'wholesale-order', 'monthly-subscription',
        ],
        featuredActivity: 'commerce',
        featured: 'general-product',
        heroFocus: 'general-product',
        theme: 'terracotta',
        phone: '0543530333',
        social: {
          whatsapp: { enabled: true, value: '966543530333' },
          instagram: { enabled: false, value: '' },
          twitter: { enabled: false, value: '' },
          facebook: { enabled: false, value: '' },
          tiktok: { enabled: false, value: '' },
          linkedin: { enabled: false, value: '' },
        },
        emails: {
          inquiries: { enabled: false, value: '' },
          sales: { enabled: false, value: '' },
          support: { enabled: false, value: '' },
        },
        heroImage: '',
        activities: {},
        services: {},
        booking: Object.assign({}, DEFAULT_BOOKING),
        serviceArea: Object.assign({}, DEFAULT_SERVICE_AREA, {
          enabled: true,
          displayOnHomepage: true,
          city: 'جدة',
          coverageNote: 'نغطي جدة ومكة المكرمة والطائف والمحافظات المجاورة',
          showAsFullCity: true,
        }),
        push: Object.assign({}, DEFAULT_PUSH),
        supabase: Object.assign({}, DEFAULT_SUPABASE),
        saas: { baseDomain: 'mken.live', useSubdomains: true },
        whatsappApi: Object.assign({}, DEFAULT_WHATSAPP_API),
        payment: Object.assign({}, DEFAULT_PAYMENT),
        updatedAt: null,
      };
    }

    if (slug === 'almahrosa' || slug === 'almahrusa') {
      return {
        brand: {
          name: "مجموعة المحروسة",
          tagline: "شقق مخدومة في المدينة المنورة",
          logo: ""
        },
        enabledActivities: ['hotels'],
        enabled: ['standard-room', 'deluxe-room'],
        featuredActivity: 'hotels',
        featured: 'standard-room',
        heroFocus: 'standard-room',
        theme: 'ocean',
        phone: '966554453287',
        social: {
          whatsapp: { enabled: true, value: '966554453287' },
          instagram: { enabled: false, value: '' },
          twitter: { enabled: false, value: '' },
          facebook: { enabled: false, value: '' },
          tiktok: { enabled: false, value: '' },
          linkedin: { enabled: false, value: '' },
        },
        emails: {
          inquiries: { enabled: true, value: 'info@mken.live' },
          sales: { enabled: true, value: 'sales@mken.live' },
          support: { enabled: true, value: 'CS@mken.live' },
        },
        heroImage: '',
        activities: {},
        services: {},
        booking: Object.assign({}, DEFAULT_BOOKING),
        serviceArea: Object.assign({}, DEFAULT_SERVICE_AREA),
        push: Object.assign({}, DEFAULT_PUSH),
        supabase: Object.assign({}, DEFAULT_SUPABASE),
        saas: { baseDomain: 'mken.live', useSubdomains: true },
        whatsappApi: Object.assign({}, DEFAULT_WHATSAPP_API),
        payment: Object.assign({}, DEFAULT_PAYMENT),
        updatedAt: null,
      };
    }
    
    return {
      brand: {
        name: "موقع قيد الإعداد",
        tagline: "هذا النطاق (" + slug + ") غير مرتبط بنشاط فعال حالياً في النظام.",
        logo: ""
      },
      enabledActivities: [],
      enabled: [],
      featuredActivity: '',
      featured: '',
      heroFocus: '',
      theme: 'slate',
      phone: DEFAULT_PHONE,
      social: Object.assign({}, DEFAULT_SOCIAL),
      emails: Object.assign({}, DEFAULT_EMAILS),
      heroImage: '',
      activities: {},
      services: {},
      booking: Object.assign({}, DEFAULT_BOOKING),
      serviceArea: Object.assign({}, DEFAULT_SERVICE_AREA),
      push: Object.assign({}, DEFAULT_PUSH),
      supabase: Object.assign({}, DEFAULT_SUPABASE),
      saas: { baseDomain: 'mken.live', useSubdomains: true },
      whatsappApi: Object.assign({}, DEFAULT_WHATSAPP_API),
      payment: Object.assign({}, DEFAULT_PAYMENT),
      updatedAt: null,
    };
  }

  function normalizeConfig(raw) {
    var baseConfig = DEFAULT_CONFIG;
    if (_currentTenantSlug) {
      baseConfig = getClientDefaults(_currentTenantSlug);
    }
    
    var cfg = Object.assign({}, baseConfig, raw || {});
    var rawHasActivities = raw && Array.isArray(raw.enabledActivities);
    var rawHasEnabled = raw && Array.isArray(raw.enabled);

    if (rawHasActivities) {
      cfg.enabledActivities = raw.enabledActivities.filter(function (id) {
        return !!getActivityById(id);
      });
    } else {
      cfg.enabledActivities = baseConfig.enabledActivities.slice();
    }

    if (rawHasEnabled) {
      cfg.enabled = raw.enabled.slice();
    } else {
      cfg.enabled = baseConfig.enabled.slice();
    }

    pruneEnabledServices(cfg, rawHasEnabled);

    if (!cfg.featuredActivity || cfg.enabledActivities.indexOf(cfg.featuredActivity) === -1) {
      cfg.featuredActivity = cfg.enabledActivities[0] || '';
    }
    if (!cfg.featured || cfg.enabled.indexOf(cfg.featured) === -1) {
      cfg.featured = cfg.enabled[0] || '';
    }
    if (!cfg.heroFocus || cfg.enabled.indexOf(cfg.heroFocus) === -1) {
      cfg.heroFocus = cfg.enabled[0] || '';
    }

    var featuredAct = getActivityById(cfg.featuredActivity);
    if (featuredAct && VALID_THEMES.indexOf(cfg.theme) === -1) {
      cfg.theme = featuredAct.defaultTheme || 'slate';
    }
    if (VALID_THEMES.indexOf(cfg.theme) === -1) cfg.theme = 'slate';

    cfg.phone = normalizePhone(cfg.phone);
    cfg.social = normalizeSocial(cfg.social);
    cfg.emails = normalizeEmails(cfg.emails);
    cfg.brand = normalizeBrand(cfg.brand);
    cfg.heroImage = typeof cfg.heroImage === 'string' ? cfg.heroImage.trim() : '';
    cfg.activities = normalizeActivitiesMap(cfg.activities, cfg);
    cfg.services = normalizeServicesMap(cfg.services);
    cfg.booking = normalizeBooking(cfg.booking);
    cfg.serviceArea = normalizeServiceArea(cfg.serviceArea);
    cfg.push = normalizePush(cfg.push);
    cfg.supabase = (function (raw) {
      var incoming = raw || {};
      return {
        enabled: incoming.enabled === true,
        url: typeof incoming.url === 'string' ? incoming.url.trim() : '',
        key: typeof incoming.key === 'string' ? incoming.key.trim() : '',
      };
    })(cfg.supabase);
    cfg.whatsappApi = (function (raw) {
      var incoming = raw || {};
      var templatesIn = incoming.templates && typeof incoming.templates === 'object' ? incoming.templates : {};
      var phoneNumberId = typeof incoming.phoneNumberId === 'string' ? incoming.phoneNumberId.trim() : '';
      var instanceId = typeof incoming.instanceId === 'string' ? incoming.instanceId.trim() : '';
      // WhatsApp Cloud API stores Phone Number ID in phoneNumberId; keep a fallback for older saves.
      if (!phoneNumberId && incoming.provider === 'whatsapp_business' && instanceId) {
        phoneNumberId = instanceId;
      }
      return {
        enabled: incoming.enabled === true,
        provider: typeof incoming.provider === 'string' ? incoming.provider.trim() : 'none',
        url: typeof incoming.url === 'string' ? incoming.url.trim() : '',
        instanceId: instanceId,
        phoneNumberId: phoneNumberId,
        token: typeof incoming.token === 'string' ? incoming.token.trim() : '',
        accountSid: typeof incoming.accountSid === 'string' ? incoming.accountSid.trim() : '',
        fromNumber: typeof incoming.fromNumber === 'string' ? incoming.fromNumber.trim() : '',
        templateName: typeof incoming.templateName === 'string' ? incoming.templateName.trim() : '',
        languageCode: typeof incoming.languageCode === 'string' ? incoming.languageCode.trim() : 'ar',
        sendConfirmation: incoming.sendConfirmation !== false,
        sendReminder: incoming.sendReminder !== false,
        sendOrderConfirmation: incoming.sendOrderConfirmation !== false,
        sendQrCode: incoming.sendQrCode === true,
        sendOwnerAlert: incoming.sendOwnerAlert === true,
        ownerAlertPhone: typeof incoming.ownerAlertPhone === 'string' ? incoming.ownerAlertPhone.trim() : '',
        useMetaTemplateComponents: incoming.useMetaTemplateComponents === true,
        templates: {
          confirmation: typeof templatesIn.confirmation === 'string' ? templatesIn.confirmation : '',
          reminder: typeof templatesIn.reminder === 'string' ? templatesIn.reminder : '',
          cancellation: typeof templatesIn.cancellation === 'string' ? templatesIn.cancellation : '',
          reschedule: typeof templatesIn.reschedule === 'string' ? templatesIn.reschedule : '',
          order_confirmation: typeof templatesIn.order_confirmation === 'string' ? templatesIn.order_confirmation : ''
        },
        gateway: incoming.gateway && typeof incoming.gateway === 'object' ? incoming.gateway : undefined
      };
    })(cfg.whatsappApi);
    cfg.payment = (function (raw) {
      var incoming = raw || {};
      return {
        enabled: incoming.enabled === true,
        provider: typeof incoming.provider === 'string' ? incoming.provider.trim() : 'moyasar',
        publishableKey: typeof incoming.publishableKey === 'string' ? incoming.publishableKey.trim() : '',
        requirePayment: incoming.requirePayment === true,
        sandbox: incoming.sandbox !== false,
        currency: typeof incoming.currency === 'string' ? incoming.currency.trim() : 'SAR',
      };
    })(cfg.payment);
    cfg.saas = (function (raw) {
      var incoming = raw || {};
      return {
        baseDomain: typeof incoming.baseDomain === 'string' ? incoming.baseDomain.trim().replace(/^\.|\.$/g, '') : '',
        useSubdomains: incoming.useSubdomains !== false,
      };
    })(cfg.saas);
    return cfg;
  }

  function getResolvedActivity(id, config) {
    var r = resolver();
    config = config || loadConfig();
    if (!r) return getActivityById(id);
    return r.resolveActivity(id, config, getActivityById);
  }

  function getResolvedService(id, config) {
    var r = resolver();
    config = config || loadConfig();
    if (!r) return getServiceById(id);
    return r.resolveService(id, config, getServiceById);
  }

  function getActivityContent(activityId, config) {
    var r = resolver();
    config = config || loadConfig();
    if (!r) {
      var fn = window.MkenContentRegistry && window.MkenContentRegistry[activityId];
      return fn ? fn() : {};
    }
    return r.resolveContent(activityId, config);
  }

  function isDataUrl(value) {
    return /^data:image\//i.test(value || '');
  }

  function resolveAssetUrl(path, updatedAt) {
    if (!path || isDataUrl(path)) return path;
    if (path.indexOf('assets/') === 0 && updatedAt) {
      var stamp = Date.parse(updatedAt);
      if (!isNaN(stamp)) return path + '?v=' + stamp;
    }
    return path;
  }

  function pickAssetValue(dbVal, localVal) {
    var db = typeof dbVal === 'string' ? dbVal.trim() : '';
    if (db) return db;
    return typeof localVal === 'string' ? localVal.trim() : '';
  }

  /** احتفظ بالصور المحلية إذا لم تُرفع بعد إلى Supabase */
  function mergeLocalAssets(dbCfg, localCfg) {
    if (!dbCfg) return localCfg;
    if (!localCfg) return dbCfg;

    var merged = Object.assign({}, dbCfg);
    merged.heroImage = pickAssetValue(dbCfg.heroImage, localCfg.heroImage);
    merged.brand = Object.assign({}, dbCfg.brand, {
      logo: pickAssetValue(dbCfg.brand && dbCfg.brand.logo, localCfg.brand && localCfg.brand.logo),
    });

    var dbActs = dbCfg.activities || {};
    var localActs = localCfg.activities || {};
    var mergedActs = Object.assign({}, dbActs);
    Object.keys(localActs).forEach(function (id) {
      var dbAct = dbActs[id] || {};
      var localAct = localActs[id] || {};
      var heroImage = pickAssetValue(dbAct.heroImage, localAct.heroImage);
      if (heroImage || dbAct.heroImage || localAct.heroImage) {
        mergedActs[id] = Object.assign({}, dbAct, { heroImage: heroImage });
      }
    });
    merged.activities = mergedActs;
    return merged;
  }

  function applyTheme() {
    document.documentElement.removeAttribute('data-theme');
    return null;
  }

  function loadFromStorage() {
    try {
      var raw = localStorage.getItem(getStorageKey());
      if (raw) return normalizeConfig(JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return null;
  }

  /** ملفات tenant بديلة لتهجئة قديمة (almahrosa → almahrusa) */
  var TENANT_CONFIG_ALIASES = {
    almahrosa: 'almahrusa'
  };

  function fetchTenantConfigJson(slug) {
    return fetch('data/tenants/' + slug + '.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (res.ok) return res.json();
        var alt = TENANT_CONFIG_ALIASES[slug];
        if (!alt) throw new Error('not found');
        return fetch('data/tenants/' + alt + '.json?t=' + Date.now(), { cache: 'no-store' })
          .then(function (res2) {
            if (!res2.ok) throw new Error('not found');
            return res2.json();
          });
      });
  }

  function fetchServerConfig() {
    if (_currentTenantSlug) {
      return fetchTenantConfigJson(_currentTenantSlug).then(normalizeConfig);
    }
    return fetch(CONFIG_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('not found');
        return res.json();
      })
      .then(normalizeConfig);
  }

  function isPlatformMarketingSite(cfg) {
    if (_currentTenantSlug) return false;
    var hostname = window.location.hostname.replace(/^www\./, '');
    var base = (cfg && cfg.saas && cfg.saas.baseDomain) || 'mken.live';
    return hostname === base || hostname === 'localhost' || hostname === '127.0.0.1';
  }

  function pickConfig(serverCfg, localCfg) {
    if (serverCfg && isPlatformMarketingSite(serverCfg)) {
      _source = 'server';
      return mergeLocalAssets(serverCfg, null);
    }
    if (serverCfg && localCfg) {
      var st = serverCfg.updatedAt ? Date.parse(serverCfg.updatedAt) : 0;
      var lt = localCfg.updatedAt ? Date.parse(localCfg.updatedAt) : 0;
      _source = lt > st ? 'local' : 'server';
      var picked = lt > st ? localCfg : serverCfg;
      return mergeLocalAssets(picked, localCfg);
    }
    if (localCfg) { _source = 'local'; return localCfg; }
    if (serverCfg) { _source = 'server'; return serverCfg; }
    _source = 'default';
    return normalizeConfig(null);
  }

  function isPlatformHostname(hostname) {
    var parts = hostname.split('.');
    if (parts.length < 2) return false;
    var root = parts.slice(-2).join('.');
    return PLATFORM_HOST_SUFFIXES.indexOf(root) !== -1;
  }

  function detectTenantFromHostname() {
    var hostname = window.location.hostname;
    if (/^[0-9.]+$/.test(hostname)) return null;

    var parts = hostname.split('.');
    if (parts.length === 2 && parts[1] === 'localhost') {
      return parts[0] !== 'www' ? parts[0] : null;
    }
    if (isPlatformHostname(hostname)) return null;
    if (parts.length > 2) {
      if (parts[0] === 'www') {
        if (parts.length > 3) {
          return parts[1];
        }
        return null;
      }
      return parts[0];
    }
    return null;
  }

  function getSaasBaseDomain(cfg) {
    cfg = cfg || loadConfig();
    var saas = (cfg && cfg.saas) || DEFAULT_SAAS;
    if (saas.baseDomain) return saas.baseDomain;
    var hostname = window.location.hostname;
    if (isPlatformHostname(hostname)) return '';
    var parts = hostname.split('.');
    if (parts.length >= 3) {
      return parts.slice(1).join('.');
    }
    if (parts.length === 2 && parts[1] !== 'localhost') {
      return hostname.replace(/^www\./, '');
    }
    return '';
  }

  function buildTenantSiteUrl(slug, cfg) {
    slug = (slug || '').trim();
    if (!slug) return window.location.origin + '/';
    cfg = cfg || loadConfig();
    var saas = (cfg && cfg.saas) || DEFAULT_SAAS;
    if (saas.useSubdomains !== false) {
      var base = getSaasBaseDomain(cfg);
      if (base) {
        return window.location.protocol + '//' + slug + '.' + base + '/';
      }
    }
    return window.location.origin + '/index.html?tenant=' + encodeURIComponent(slug);
  }

  function init() {
    if (_ready) return _ready;
    
    // Subdomain wins. ?tenant=default on a tenant host must not override it.
    var urlParams = new URLSearchParams(window.location.search);
    var fromHost = detectTenantFromHostname();
    var fromQuery = urlParams.get('tenant') || urlParams.get('client');
    var tenantSlug = fromHost;
    if (!tenantSlug && fromQuery && String(fromQuery).toLowerCase() !== 'default') {
      tenantSlug = fromQuery;
    }
    _currentTenantSlug = tenantSlug || null;
    if (_currentTenantSlug) {
      _currentTenantSlug = _currentTenantSlug.trim().toLowerCase();
    }

    var localCfg = loadFromStorage();
    if (_currentTenantSlug && localCfg && localCfg.subscription && localCfg.subscription.tenantSlug !== _currentTenantSlug) {
      localCfg = null;
    }

    _ready = fetchServerConfig()
      .then(function (s) { return pickConfig(s, localCfg); })
      .catch(function () { return localCfg || normalizeConfig(null); })
      .then(function (cfg) {
        // Always check database environment parameters from the backend API
        return fetch('/api/v1/auth/supabase-config')
          .then(function (res) {
            if (!res.ok) throw new Error('Failed to fetch config');
            return res.json();
          })
          .then(function (sbEnv) {
            if (sbEnv) {
              if (sbEnv.enabled && sbEnv.supabaseUrl && sbEnv.supabaseKey) {
                if (!cfg.supabase) cfg.supabase = {};
                cfg.supabase.url = sbEnv.supabaseUrl;
                cfg.supabase.key = sbEnv.supabaseKey;
                cfg.supabase.enabled = true;
              } else if (!sbEnv.enabled) {
                // If database is not configured in server environment, disable it in frontend client
                if (cfg.supabase) {
                  cfg.supabase.enabled = false;
                  cfg.supabase.url = '';
                  cfg.supabase.key = '';
                }
              }
            }
            return cfg;
          })
          .catch(function () {
            // Graceful fallback for standalone self-hosted environments where API functions are not deployed
            return cfg;
          });
      })
      .then(function (cfg) {
        var dbEnabled = (cfg.supabase && cfg.supabase.enabled) || _currentTenantSlug;
        var dbUrl = cfg.supabase && cfg.supabase.url;
        var dbKey = cfg.supabase && cfg.supabase.key;

        if (dbUrl && dbKey && window.MkenSupabaseDb) {
          window.MkenSupabaseDb.reinit(dbUrl, dbKey, true);
        }

        if (dbEnabled && dbUrl && dbKey && window.MkenSupabaseDb && !isPlatformMarketingSite(cfg)) {
          return window.MkenSupabaseDb.fetchConfig(_currentTenantSlug)
            .then(function (dbCfg) {
              if (dbCfg) {
                _source = 'supabase';
                dbCfg.supabase = cfg.supabase; // Preserve credentials
                
                // Check subscription status
                if (dbCfg.subscription) {
                  var sub = dbCfg.subscription;
                  var isExpired = sub.status === 'expired' ||
                    ((sub.status === 'active' || sub.status === 'trial') && sub.end && new Date(sub.end) < new Date());
                  if (isExpired) {
                    // Reset to default settings in-memory
                    var expiredCfg = normalizeConfig({
                      brand: {
                        name: sub.businessName || 'مكِّن للخدمات',
                        tagline: 'عذراً، هذا الحساب منتهي الصلاحية حالياً. يرجى تجديد الاشتراك للوصول إلى الخدمات.',
                        logo: ''
                      },
                      enabledActivities: ['tech-digital'],
                      enabled: ['web-design'],
                      phone: sub.phone || DEFAULT_PHONE,
                      subscription: sub
                    });
                    return expiredCfg;
                  }
                }
                
                return normalizeConfig(mergeLocalAssets(dbCfg, localCfg));
              }
              
              // IF CUSTOM TENANT NOT FOUND IN DATABASE, DO NOT FALLBACK TO "MKEN" MARKETING CONFIG!
              if (_currentTenantSlug) {
                var customDefaults = getClientDefaults(_currentTenantSlug);
                customDefaults.supabase = cfg.supabase; // Keep credentials so admin login works
                return normalizeConfig(customDefaults);
              }
              
              return cfg;
            })
            .catch(function (err) {
              console.warn('Failed to fetch config from Supabase, falling back to local/server', err);
              
              // IF CUSTOM TENANT FETCH FAILED, DO NOT FALLBACK TO "MKEN" MARKETING CONFIG!
              if (_currentTenantSlug) {
                var customDefaults = getClientDefaults(_currentTenantSlug);
                customDefaults.supabase = cfg.supabase; // Keep credentials so admin login works
                return normalizeConfig(customDefaults);
              }
              
              return cfg;
            });
        }
        return cfg;
      })
      .then(function (cfg) {
        _config = cfg;
        applyTheme(cfg.theme);
        return cfg;
      });
    return _ready;
  }

  function reload() { _ready = null; _config = null; return init(); }
  function loadConfig() { return _config ? Object.assign({}, _config) : normalizeConfig(null); }
  function getConfigSource() { return _source; }

  function saveConfig(config) {
    _config = normalizeConfig(config);
    _config.updatedAt = new Date().toISOString();
    _source = 'local';
    localStorage.setItem(getStorageKey(), JSON.stringify(_config));
    applyTheme(_config.theme);

    var promise = Promise.resolve(_config);
    var adminPin = sessionStorage.getItem('mken_admin_pin');
    if (window.MkenSupabaseDb && (adminPin || window.MkenSupabaseDb.isConfigured())) {
      promise = window.MkenSupabaseDb.saveConfig(_config, _currentTenantSlug)
        .then(function () {
          _source = adminPin ? 'local-api' : 'supabase';
          return _config;
        })
        .catch(function (err) {
          console.error('Failed to save config', err);
          throw err;
        });
    }
    _ready = promise;
    return promise;
  }

  function renewSubscription(tenantSlug, months, paymentId) {
    var client = window.MkenSupabaseDb ? window.MkenSupabaseDb.getClient() : null;
    if (!client) return Promise.reject(new Error('Supabase not configured'));

    var slug = tenantSlug || _currentTenantSlug;
    if (!slug) return Promise.reject(new Error('No tenant selected'));

    var adminPin = sessionStorage.getItem('mken_admin_pin');
    var tokenPromise = (!adminPin && client.auth && typeof client.auth.getSession === 'function')
      ? client.auth.getSession().then(function (s) {
          return s && s.data && s.data.session && s.data.session.access_token ? s.data.session.access_token : '';
        })
      : Promise.resolve('');

    return tokenPromise
      .then(function (accessToken) {
        var headers = { 'Content-Type': 'application/json' };
        if (accessToken) headers['Authorization'] = 'Bearer ' + accessToken;
        if (adminPin) headers['X-Admin-Pin'] = adminPin;
        return fetch('/api/v1/auth/tenant-client', {
          method: 'POST',
          headers: headers,
          body: JSON.stringify({
            action: 'renew-subscription',
            tenantSlug: slug,
            months: months || 12,
            paymentId: paymentId || undefined
          })
        });
      })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data || !data.success) {
            throw new Error((data && data.error) || 'فشل تجديد الاشتراك');
          }
          return reload();
        });
      });
  }

  var SAAS_ADDON_PRICES = {
    base: 99,
    extraActivity: 29,
    booking: 49,
    queue: 79,
    commerce: 99,
    whatsapp: 149,
    invoices: 199,
    customDomainYear: 249
  };

  var SAAS_TIERS = {
    'basic': {
      id: 'basic',
      name: 'الباقة الأساسية',
      maxActivities: 99,
      priceMonth: 99,
      priceYear: 990,
      hasWhatsApp: false,
      hasCommerce: false,
      hasInvoices: true,
      features: ['صفحات الهوية والأنشطة', 'حجز المواعيد الأساسي', 'مزامنة موقع الخريطة', 'الفواتير والمخزون']
    },
    'growth': {
      id: 'growth',
      name: 'الباقة المتقدمة',
      maxActivities: 99,
      priceMonth: 299,
      priceYear: 2990,
      hasWhatsApp: true,
      hasCommerce: true,
      hasInvoices: true,
      features: ['المتجر الإلكتروني (Commerce)', 'أتمتة واتساب CRM وإرسال التذكيرات', 'إدارة المواعيد وحالة الدفع', 'الفواتير والمخزون']
    },
    'unlimited': {
      id: 'unlimited',
      name: 'الباقة الاحترافية',
      maxActivities: 99,
      priceMonth: 599,
      priceYear: 5990,
      hasWhatsApp: true,
      hasCommerce: true,
      hasInvoices: true,
      features: ['كافة ميزات النظام دون قيود', 'المتجر الإلكتروني المتكامل', 'إشعارات وحملات واتساب CRM', 'الفواتير وعروض الأسعار', 'إدارة المخازن والمستودعات', 'تقارير مالية ورسوم تفاعلية']
    }
  };

  function getSaaSPlan(tier) {
    return SAAS_TIERS[tier || 'basic'] || SAAS_TIERS['basic'];
  }

  function getEnabledActivities() {
    var config = loadConfig();
    var tier = (config.subscription && config.subscription.tier) || 'basic';
    
    // Non-SaaS clients (local mode) have unlimited tier features unlocked
    if (!config.subscription) {
      tier = 'unlimited';
    }

    var hasCommerce = true;
    if (tier === 'custom') {
      var customFeatures = config.subscription && config.subscription.customFeatures;
      hasCommerce = customFeatures ? !!customFeatures.hasCommerce : true;
    } else {
      var plan = SAAS_TIERS[tier] || SAAS_TIERS['basic'];
      hasCommerce = plan.hasCommerce !== false;
    }

    return (config.enabledActivities || []).map(function (id) {
      if (id === 'commerce' && !hasCommerce) {
        return null;
      }
      return getResolvedActivity(id, config);
    }).filter(Boolean);
  }

  /** Enabled services in display order (config.enabled array order from admin DnD). */
  function getEnabledServices() {
    var config = loadConfig();
    var enabled = config.enabled || [];
    return enabled.map(function (id) {
      return getResolvedService(id, config);
    }).filter(Boolean);
  }

  /**
   * A service belongs to an activity when that is its catalog activity, or when
   * the activity lists it and the service's own activity is not enabled.
   * Women's salon reuses haircut/dye/manicure ids that still live on barber-salon.
   */
  function serviceListedOnActivity(service, activityId) {
    if (!service) return false;
    if (service.activityId === activityId) return true;
    var config = loadConfig();
    var enabled = (config && config.enabledActivities) || [];
    if (enabled.indexOf(service.activityId) !== -1) return false;
    var act = getActivityById(activityId);
    return !!(act && Array.isArray(act.serviceIds) && act.serviceIds.indexOf(service.id) !== -1);
  }

  /** Activity services preserving global enabled order. */
  function getEnabledServicesByActivity(activityId) {
    return getEnabledServices().filter(function (s) { return serviceListedOnActivity(s, activityId); });
  }

  function getServiceById(id) {
    return getCatalog().find(function (s) { return s.id === id; });
  }

  function buildActivityFormData(activityId, config) {
    var r = resolver();
    if (!r) return {};
    return r.buildActivityOverrides(activityId, config || loadConfig());
  }

  function buildServiceFormData(serviceId, config) {
    var r = resolver();
    if (!r) return {};
    return r.buildServiceOverrides(serviceId, config || loadConfig());
  }

  function isAdminLoggedIn() {
    if (sessionStorage.getItem(ADMIN_KEY) === '1') return true;
    try {
      if (localStorage.getItem(ADMIN_KEY) === '1') {
        sessionStorage.setItem(ADMIN_KEY, '1');
        return true;
      }
      if (window.MkenSession && typeof window.MkenSession.getStaffAuth === 'function') {
        var staff = window.MkenSession.getStaffAuth();
        if (staff && (staff.role === 'admin' || staff.role === 'super_admin' || staff.isSuperAdmin || staff.token || staff.pin)) {
          sessionStorage.setItem(ADMIN_KEY, '1');
          return true;
        }
      }
    } catch (e) {}
    return false;
  }
  function setAdminLoggedIn(val) {
    if (val) {
      sessionStorage.setItem(ADMIN_KEY, '1');
      try { localStorage.setItem(ADMIN_KEY, '1'); } catch (e) {}
    } else {
      sessionStorage.removeItem(ADMIN_KEY);
      try { localStorage.removeItem(ADMIN_KEY); } catch (e) {}
    }
  }

  function exportConfig() { return JSON.stringify(loadConfig(), null, 2); }

  function importConfig(json) {
    var parsed = JSON.parse(json);
    if (!Array.isArray(parsed.enabledActivities)) throw new Error('صيغة غير صالحة');
    return saveConfig(parsed);
  }

  function downloadConfigFile() {
    var blob = new Blob([exportConfig()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'config.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function applyThemeEarly() {
    document.documentElement.removeAttribute('data-theme');
  }

  window.MkenServicesStore = {
    CONFIG_URL: CONFIG_URL,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    DEFAULT_PHONE: DEFAULT_PHONE,
    VALID_THEMES: VALID_THEMES,
    init: init,
    reload: reload,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    renewSubscription: renewSubscription,
    getCurrentTenantSlug: getCurrentTenantSlug,
    getSaasBaseDomain: getSaasBaseDomain,
    buildTenantSiteUrl: buildTenantSiteUrl,
    normalizeConfig: normalizeConfig,
    getConfigSource: getConfigSource,
    getActivitiesCatalog: getActivitiesCatalog,
    getActivityById: getActivityById,
    getResolvedActivity: getResolvedActivity,
    getResolvedService: getResolvedService,
    getActivityContent: getActivityContent,
    getEnabledActivities: getEnabledActivities,
    getCatalog: getCatalog,
    getServicesForActivity: getServicesForActivity,
    getEnabledServices: getEnabledServices,
    getEnabledServicesByActivity: getEnabledServicesByActivity,
    getServiceById: getServiceById,
    buildActivityFormData: buildActivityFormData,
    buildServiceFormData: buildServiceFormData,
    isDataUrl: isDataUrl,
    resolveAssetUrl: resolveAssetUrl,
    DEFAULT_BRAND: DEFAULT_BRAND,
    getBrand: getBrand,
    normalizeBrand: normalizeBrand,
    normalizePhone: normalizePhone,
    formatPhoneDisplay: formatPhoneDisplay,
    telLink: telLink,
    waLink: waLink,
    getSocialUrl: getSocialUrl,
    getEnabledSocial: getEnabledSocial,
    DEFAULT_EMAILS: DEFAULT_EMAILS,
    getEmailsCatalog: getEmailsCatalog,
    normalizeEmails: normalizeEmails,
    getEnabledEmails: getEnabledEmails,
    isValidEmail: isValidEmail,
    normalizeBooking: normalizeBooking,
    DEFAULT_QUEUE: DEFAULT_QUEUE,
    normalizeQueue: normalizeQueue,
    getQueue: getQueue,
    isQueueEnabled: isQueueEnabled,
    getServiceMode: getServiceMode,
    getBooking: getBooking,
    getBookingForActivity: getBookingForActivity,
    getActivityBookingPortalUrl: getActivityBookingPortalUrl,
    serviceNeedsAddress: serviceNeedsAddress,
    getServiceDeliveryMode: getServiceDeliveryMode,
    serviceNeedsAddressForDelivery: serviceNeedsAddressForDelivery,
    serviceShowsDeliveryChoice: serviceShowsDeliveryChoice,
    serviceIsRemoteOnly: serviceIsRemoteOnly,
    getVenueNote: getVenueNote,
    getBookableActivities: getBookableActivities,
    getOrderableActivities: getOrderableActivities,
    normalizeServiceArea: normalizeServiceArea,
    isAdminLoggedIn: isAdminLoggedIn,
    setAdminLoggedIn: setAdminLoggedIn,
    exportConfig: exportConfig,
    importConfig: importConfig,
    downloadConfigFile: downloadConfigFile,
    applyTheme: applyTheme,
    applyThemeEarly: applyThemeEarly,
    getThemesCatalog: function () { return window.MkenThemesCatalog || []; },
    SAAS_TIERS: SAAS_TIERS,
    SAAS_ADDON_PRICES: SAAS_ADDON_PRICES,
    getSaaSPlan: getSaaSPlan,
  };
  Object.defineProperty(window.MkenServicesStore, 'STORAGE_KEY', {
    get: getStorageKey,
    configurable: true,
    enumerable: true
  });
})();
