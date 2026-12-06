/**
 * لوحة إدارة المنصة — كل المحتوى قابل للتعديل
 */
(function () {
  'use strict';

  var store = window.MkenServicesStore;
  var contentAdmin = window.MkenAdminContent;
  var socialCatalog = (window.MkenSocialCatalog && window.MkenSocialCatalog.PLATFORMS) || [];

  var loginView = document.getElementById('loginView');
  var adminView = document.getElementById('adminView');
  var loginForm = document.getElementById('loginForm');
  var pinInput = document.getElementById('pinInput');
  var loginError = document.getElementById('loginError');
  var activitiesList = document.getElementById('activitiesList');
  var saveBtn = document.getElementById('saveBtn');
  var exportBtn = document.getElementById('exportBtn');
  var logoutBtn = document.getElementById('logoutBtn');
  var toast = document.getElementById('toast');
  var enabledCount = document.getElementById('enabledCount');
  var brandNameInput = document.getElementById('brandNameInput');
  var brandTaglineInput = document.getElementById('brandTaglineInput');
  var phoneInput = document.getElementById('phoneInput');
  var socialList = document.getElementById('socialList');
  var emailsList = document.getElementById('emailsList');
  var emailsPreview = document.getElementById('emailsPreview');
  var emailsCatalog = (window.MkenEmailsCatalog && window.MkenEmailsCatalog.TYPES) || [];
  var themesGrid = document.getElementById('themesGrid');
  var serviceOrderList = document.getElementById('serviceOrderList');
  var featuredActivitySelect = document.getElementById('featuredActivitySelect');
  var brandLogoFile = document.getElementById('brandLogoFile');
  var brandLogoBtn = document.getElementById('brandLogoBtn');
  var brandLogoResetBtn = document.getElementById('brandLogoResetBtn');
  var brandLogoPreviewMount = document.getElementById('brandLogoPreviewMount');
  var pendingBrandLogo = null;
  var pendingBrandLogoTouched = false;
  var selectedTheme = 'slate';
  var activeTab = 'reports';
  var _dragServiceId = null;

  // Payment settings elements
  var paymentEnabled = document.getElementById('paymentEnabled');
  var paymentProvider = document.getElementById('paymentProvider');
  var paymentPublishableKey = document.getElementById('paymentPublishableKey');
  var paymentRequire = document.getElementById('paymentRequire');
  var paymentSandbox = document.getElementById('paymentSandbox');
  var paymentCurrency = document.getElementById('paymentCurrency');

  if (contentAdmin) contentAdmin.init(store);

  var SUPER_ADMIN_EMAILS = ['admin@mken.live', 'admin@mkem.live'];

  function isSuperAdminEmail(addr) {
    return SUPER_ADMIN_EMAILS.indexOf(String(addr || '').trim().toLowerCase()) !== -1;
  }

  window.MkenAdminAuth = {
    isSuperAdmin: function () {
      try {
        if (sessionStorage.getItem('mken_super_admin') === '1') return true;
      } catch (e) { /* ignore */ }
      var slug = '';
      try {
        if (store && typeof store.getCurrentTenantSlug === 'function') {
          slug = (store.getCurrentTenantSlug() || '').toLowerCase();
        }
      } catch (e2) { /* ignore */ }
      return slug === 'admin' || slug === 'mken';
    },
    isSuperAdminEmail: isSuperAdminEmail,
  };

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, type) {
    if (!toast) return;
    toast.textContent = msg;
    toast.className = 'toast toast--' + (type || 'success');
    toast.hidden = false;
    setTimeout(function () { toast.hidden = true; }, 4000);
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      throw new Error('Clipboard API unavailable');
    } catch (e) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    }
  }

  window.MkenAdminToast = showToast;

  // =========================================================================
  // إدارة القوائم المتكيفة ديناميكياً حسب اشتراك التاجر (Adaptive Dynamic Navigation)
  // =========================================================================
  function resolveFeatureEntitlements(config) {
    var cfg = config || (store && typeof store.loadConfig === 'function' ? store.loadConfig() : null) || {};
    var tier = (cfg.subscription && cfg.subscription.tier) || 'basic';
    var custom = (cfg.subscription && cfg.subscription.customFeatures) || cfg.customFeatures || {};

    var plan = (window.MkenServicesStore && typeof window.MkenServicesStore.getSaaSPlan === 'function')
      ? window.MkenServicesStore.getSaaSPlan(tier)
      : { hasWhatsApp: false, hasCommerce: false, hasInvoices: false };

    var isSuper = window.MkenAdminAuth && typeof window.MkenAdminAuth.isSuperAdmin === 'function' && window.MkenAdminAuth.isSuperAdmin();
    if (isSuper) {
      return {
        hasBooking: true,
        hasCommerce: true,
        hasWhatsApp: true,
        hasInvoices: true,
        hasQueue: true,
        hasInventory: true,
        has3plFleet: true,
        hasPurchases: true,
        isSuperAdmin: true
      };
    }

    // Default entitlement calculation based on tier and custom feature flags
    var hasCommerce = custom.hasCommerce !== undefined ? !!custom.hasCommerce : !!plan.hasCommerce;
    var hasInvoices = custom.hasInvoices !== undefined ? !!custom.hasInvoices : !!plan.hasInvoices;
    var hasWhatsApp = custom.hasWhatsApp !== undefined ? !!custom.hasWhatsApp : !!plan.hasWhatsApp;
    var hasQueue = custom.hasQueue !== undefined ? !!custom.hasQueue : false;
    var hasBooking = custom.hasBooking !== undefined ? !!custom.hasBooking : true;
    var hasInventory = custom.hasInventory !== undefined ? !!custom.hasInventory : hasCommerce;
    var has3plFleet = custom.has3plFleet !== undefined ? !!custom.has3plFleet : hasCommerce;
    var hasPurchases = custom.hasPurchases !== undefined ? !!custom.hasPurchases : (hasCommerce || hasInvoices);

    return {
      hasBooking: hasBooking,
      hasCommerce: hasCommerce,
      hasWhatsApp: hasWhatsApp,
      hasInvoices: hasInvoices,
      hasQueue: hasQueue,
      hasInventory: hasInventory,
      has3plFleet: has3plFleet,
      hasPurchases: hasPurchases,
      isSuperAdmin: false
    };
  }

  function applyDynamicFeatureTabs(config) {
    var entitlements = resolveFeatureEntitlements(config);

    var tabRules = [
      { tab: 'invoices', allowed: entitlements.hasInvoices },
      { tab: 'zatca', allowed: entitlements.hasInvoices },
      { tab: 'queue', allowed: entitlements.hasQueue },
      { tab: 'appointments', allowed: entitlements.hasBooking },
      { tab: 'orders', allowed: entitlements.hasCommerce },
      { tab: 'inventory', allowed: entitlements.hasInventory },
      { tab: '3pl-fleet', allowed: entitlements.has3plFleet },
      { tab: 'purchases', allowed: entitlements.hasPurchases },
      { tab: 'whatsapp-logs', allowed: entitlements.hasWhatsApp }
    ];

    var hiddenTabs = [];
    tabRules.forEach(function (rule) {
      var tabBtn = document.querySelector('.admin-tab[data-tab="' + rule.tab + '"]');
      var tabPanel = document.querySelector('.admin-tab-panel[data-panel="' + rule.tab + '"]');
      if (tabBtn) {
        if (rule.allowed) {
          tabBtn.style.display = '';
          tabBtn.removeAttribute('data-feature-hidden');
        } else {
          tabBtn.style.display = 'none';
          tabBtn.setAttribute('data-feature-hidden', 'true');
          hiddenTabs.push(rule.tab);
          if (tabPanel) tabPanel.hidden = true;
        }
      }
    });

    // If current tab is now disabled by subscription, switch to 'reports'
    if (hiddenTabs.indexOf(activeTab) !== -1) {
      switchTab('reports');
    }

    return { entitlements: entitlements, hiddenTabs: hiddenTabs };
  }

  window.MkenAdminNavigation = {
    resolveFeatureEntitlements: resolveFeatureEntitlements,
    applyDynamicFeatureTabs: applyDynamicFeatureTabs
  };

  function showAdmin() {
    loginView.style.display = 'none';
    adminView.style.display = '';
    loginView.hidden = true;
    adminView.hidden = false;

    // Show/hide clients tab for Platform/Super Admin only
    var tabClients = document.getElementById('tabClients');
    if (tabClients) {
      tabClients.style.display = canManageFullActivityCatalog() ? '' : 'none';
    }

    // Apply adaptive dynamic tab visibility based on merchant subscription
    applyDynamicFeatureTabs();

    renderPanel();
    switchTab(activeTab);
  }

  function showLogin() {
    loginView.style.display = '';
    adminView.style.display = 'none';
    loginView.hidden = false;
    adminView.hidden = true;
  }

  function switchTab(tabId) {
    // If attempting to switch to a hidden/unsubscribed tab, fallback to 'reports'
    var targetBtn = document.querySelector('.admin-tab[data-tab="' + tabId + '"]');
    if (targetBtn && targetBtn.getAttribute('data-feature-hidden') === 'true') {
      console.warn('[Admin Navigation] Tab not permitted for current subscription tier:', tabId);
      tabId = 'reports';
    }

    activeTab = tabId;

    var adminHeader = document.querySelector('.admin-header');
    if (adminHeader) {
      var isSetupTab = ['activities', 'content', 'brand', 'supabase', 'saas', 'developer', 'clients', 'zatca'].indexOf(tabId) !== -1;
      adminHeader.classList.toggle('admin-header--setup-only', !isSetupTab);
    }

    document.querySelectorAll('.admin-tab').forEach(function (btn) {
      btn.classList.toggle('admin-tab--active', btn.getAttribute('data-tab') === tabId);
    });
    document.querySelectorAll('.admin-tab-panel').forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-panel') !== tabId;
    });
    if (tabId === 'content') {
      var cfg = store.loadConfig();
      var actId = (contentAdmin && contentAdmin.getCurrentActivityId()) || cfg.featuredActivity || cfg.enabledActivities[0];
      if (contentAdmin) contentAdmin.renderEditor(actId);
    }
    if (tabId === 'queue' && window.MkenAdminQueue) {
      window.MkenAdminQueue.refresh();
    }
    if (tabId === 'appointments' && window.MkenAdminBooking) {
      window.MkenAdminBooking.refresh();
    }
    if (tabId === 'orders' && window.MkenAdminOrders) {
      window.MkenAdminOrders.refresh();
    }
    if (tabId === 'staff' && window.MkenAdminStaff) {
      window.MkenAdminStaff.refresh();
    }
    if (tabId === 'whatsapp-logs' && window.MkenAdminWhatsappLogs) {
      window.MkenAdminWhatsappLogs.refresh();
    }
    if (tabId === 'developer' && window.MkenAdminDeveloper) {
      window.MkenAdminDeveloper.refresh();
    }
    if (tabId === 'saas' && window.MkenAdminDeveloper) {
      window.MkenAdminDeveloper.refresh();
    }
    if (tabId === 'clients' && window.MkenAdminClients) {
      window.MkenAdminClients.refresh();
    }
    if (tabId === 'zatca' && window.MkenAdminZatca) {
      window.MkenAdminZatca.refresh();
    }
    if (tabId === 'inventory' && window.MkenAdminInventory) {
      window.MkenAdminInventory.refresh();
    }
    if (tabId === 'invoices' && window.MkenAdminInvoices) {
      window.MkenAdminInvoices.refresh();
    }
    if (tabId === 'customers' && window.MkenAdminCustomers) {
      window.MkenAdminCustomers.refresh();
    }
    if (tabId === 'purchases' && window.MkenAdminPurchases) {
      window.MkenAdminPurchases.refresh();
    }
    if (tabId === 'reports' && window.MkenAdminReports) {
      window.MkenAdminReports.refresh();
    }
  }

  function getEnabledActivityIds() {
    if (!activitiesList) return [];
    var ids = [];
    activitiesList.querySelectorAll('.admin-activity__check:checked').forEach(function (cb) {
      ids.push(cb.value);
    });
    return ids;
  }

  function getEnabledServiceIds() {
    if (!activitiesList) return [];
    var ids = [];
    activitiesList.querySelectorAll('.admin-service__check:checked').forEach(function (cb) {
      ids.push(cb.value);
    });
    return ids;
  }

  function getServiceOrderFromDom() {
    if (!serviceOrderList) return [];
    var ids = [];
    serviceOrderList.querySelectorAll('[data-service-id]').forEach(function (el) {
      ids.push(el.getAttribute('data-service-id'));
    });
    return ids;
  }

  /** Merge checkbox-enabled IDs with current DnD order (new services append at end). */
  function getOrderedEnabledServiceIds() {
    var checked = getEnabledServiceIds();
    var checkedSet = {};
    checked.forEach(function (id) { checkedSet[id] = true; });

    var ordered = [];
    getServiceOrderFromDom().forEach(function (id) {
      if (checkedSet[id]) {
        ordered.push(id);
        delete checkedSet[id];
      }
    });
    checked.forEach(function (id) {
      if (checkedSet[id]) ordered.push(id);
    });
    return ordered;
  }

  function moveServiceOrderItem(serviceId, direction) {
    var ids = getServiceOrderFromDom();
    var idx = ids.indexOf(serviceId);
    if (idx < 0) return;
    var swap = idx + direction;
    if (swap < 0 || swap >= ids.length) return;
    var tmp = ids[idx];
    ids[idx] = ids[swap];
    ids[swap] = tmp;
    renderServiceOrderList(ids);
  }

  function bindServiceOrderDrag() {
    if (!serviceOrderList) return;
    var items = serviceOrderList.querySelectorAll('.admin-service-order__item');

    items.forEach(function (item) {
      item.addEventListener('dragstart', function (e) {
        _dragServiceId = item.getAttribute('data-service-id');
        item.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', _dragServiceId);
        }
      });

      item.addEventListener('dragend', function () {
        item.classList.remove('is-dragging');
        serviceOrderList.querySelectorAll('.is-drag-over').forEach(function (el) {
          el.classList.remove('is-drag-over');
        });
        _dragServiceId = null;
      });

      item.addEventListener('dragover', function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        var targetId = item.getAttribute('data-service-id');
        if (!_dragServiceId || _dragServiceId === targetId) return;
        serviceOrderList.querySelectorAll('.is-drag-over').forEach(function (el) {
          el.classList.remove('is-drag-over');
        });
        item.classList.add('is-drag-over');
      });

      item.addEventListener('dragleave', function () {
        item.classList.remove('is-drag-over');
      });

      item.addEventListener('drop', function (e) {
        e.preventDefault();
        item.classList.remove('is-drag-over');
        var targetId = item.getAttribute('data-service-id');
        var fromId = _dragServiceId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
        if (!fromId || fromId === targetId) return;

        var ids = getServiceOrderFromDom();
        var fromIdx = ids.indexOf(fromId);
        var toIdx = ids.indexOf(targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, fromId);
        renderServiceOrderList(ids);
      });

      var upBtn = item.querySelector('[data-order-move="up"]');
      var downBtn = item.querySelector('[data-order-move="down"]');
      if (upBtn) {
        upBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          moveServiceOrderItem(item.getAttribute('data-service-id'), -1);
        });
      }
      if (downBtn) {
        downBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          moveServiceOrderItem(item.getAttribute('data-service-id'), 1);
        });
      }
    });
  }

  function renderServiceOrderList(orderedIds) {
    if (!serviceOrderList) return;
    var config = store.loadConfig();
    var ids = orderedIds || getOrderedEnabledServiceIds();

    if (!ids.length) {
      serviceOrderList.innerHTML = '<div class="admin-hint" style="padding:12px;text-align:center;">فعّل خدمة واحدة على الأقل أعلاه، ثم رتّبها هنا بالسحب.</div>';
      return;
    }

    serviceOrderList.innerHTML = ids.map(function (id, index) {
      var svc = store.getResolvedService(id, config);
      if (!svc) return '';
      var featuredClass = index === 0 ? ' admin-service-order__item--featured' : '';
      var badge = index === 0 ? '<small class="admin-service-order__badge">بارزة — أول ظهور</small>' : '';
      return (
        '<div class="admin-service-order__item' + featuredClass + '" draggable="true" data-service-id="' + id + '">' +
        '<span class="admin-service-order__handle" aria-hidden="true">⋮⋮</span>' +
        '<span class="admin-service-order__rank">' + (index + 1) + '</span>' +
        '<span class="admin-service-order__icon">' + (svc.icon || '🔧') + '</span>' +
        '<span class="admin-service-order__info"><strong>' + esc(svc.title) + '</strong>' + badge + '</span>' +
        '<span class="admin-service-order__moves">' +
        '<button type="button" data-order-move="up" aria-label="تحريك لأعلى"' + (index === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button type="button" data-order-move="down" aria-label="تحريك لأسفل"' + (index === ids.length - 1 ? ' disabled' : '') + '>▼</button>' +
        '</span></div>'
      );
    }).join('');

    bindServiceOrderDrag();
  }

  function updateCount() {
    var actCount = getEnabledActivityIds().length;
    var svcCount = getEnabledServiceIds().length;
    if (enabledCount) {
      enabledCount.textContent = actCount + ' نشاط و ' + svcCount + ' خدمة مفعّلة';
    }
  }

  function updateSelects() {
    var enabledActs = getEnabledActivityIds();
    var prevFeaturedAct = featuredActivitySelect ? featuredActivitySelect.value : '';

    if (featuredActivitySelect) {
      featuredActivitySelect.innerHTML = enabledActs.map(function (id) {
        var act = store.getResolvedActivity(id);
        return act ? '<option value="' + id + '">' + esc(act.title) + '</option>' : '';
      }).join('') || '<option value="">—</option>';
      if (prevFeaturedAct && enabledActs.indexOf(prevFeaturedAct) !== -1) {
        featuredActivitySelect.value = prevFeaturedAct;
      }
    }

    renderServiceOrderList(getOrderedEnabledServiceIds());
  }

  function renderSocial(config) {
    if (!socialList) return;
    var social = config.social || {};
    socialList.innerHTML = socialCatalog.map(function (platform) {
      var entry = social[platform.id] || { enabled: false, value: '' };
      var checked = entry.enabled ? ' checked' : '';
      var onClass = entry.enabled ? ' admin-social--on' : '';
      return (
        '<div class="admin-social' + onClass + '" data-platform="' + platform.id + '">' +
        '<label class="admin-social__toggle-row">' +
        '<input type="checkbox" class="admin-social__check" data-platform="' + platform.id + '"' + checked + '>' +
        '<span class="admin-social__icon">' + platform.icon + '</span>' +
        '<span class="admin-social__name">' + platform.name + '</span>' +
        '<span class="admin-service__toggle" aria-hidden="true"></span></label>' +
        '<div class="admin-social__field"' + (entry.enabled ? '' : ' hidden') + '>' +
        '<input type="text" class="admin-input admin-social__value" data-platform="' + platform.id + '"' +
        ' placeholder="' + esc(platform.placeholder) + '" value="' + esc(entry.value || '') + '" dir="ltr"></div></div>'
      );
    }).join('');

    socialList.querySelectorAll('.admin-social__check').forEach(function (input) {
      input.addEventListener('change', function () {
        var row = input.closest('.admin-social');
        var field = row.querySelector('.admin-social__field');
        row.classList.toggle('admin-social--on', input.checked);
        if (field) field.hidden = !input.checked;
      });
    });
  }

  function getSocialValues() {
    var social = {};
    socialCatalog.forEach(function (platform) {
      var row = socialList && socialList.querySelector('[data-platform="' + platform.id + '"]');
      if (!row) return;
      var check = row.querySelector('.admin-social__check');
      var valueInput = row.querySelector('.admin-social__value');
      social[platform.id] = {
        enabled: !!(check && check.checked),
        value: valueInput ? valueInput.value.trim() : '',
      };
    });
    return social;
  }

  function updateEmailsPreview(emails) {
    if (!emailsPreview) return;
    var currentEmails = emails || getEmailValues();
    var enabled = store.getEnabledEmails(currentEmails);
    if (!enabled.length) {
      emailsPreview.innerHTML = '<div class="admin-hint" style="padding:10px;text-align:center;">لم يتم تفعيل أي بريد إلكتروني للتواصل.</div>';
      return;
    }
    emailsPreview.innerHTML = enabled.map(function (item) {
      return (
        '<a href="' + item.mailto + '" class="admin-email-preview">' +
        '<span class="admin-email-preview__icon">' + item.icon + '</span>' +
        '<span class="admin-email-preview__info">' +
        '<strong>' + esc(item.name) + '</strong>' +
        '<small dir="ltr">' + esc(item.value) + '</small>' +
        '</span></a>'
      );
    }).join('');
  }

  function renderEmails(config) {
    if (!emailsList) return;
    var emails = store.normalizeEmails(config.emails);

    emailsList.innerHTML = emailsCatalog.map(function (type) {
      var entry = emails[type.id] || { enabled: false, value: '' };
      var checked = entry.enabled ? ' checked' : '';
      var onClass = entry.enabled ? ' admin-email--on' : '';
      var fieldHidden = entry.enabled ? '' : ' hidden';

      return (
        '<div class="admin-email' + onClass + '" data-email="' + type.id + '">' +
        '<label class="admin-email__toggle-row">' +
        '<input type="checkbox" class="admin-email__check" data-email="' + type.id + '"' + checked + '>' +
        '<span class="admin-email__icon">' + type.icon + '</span>' +
        '<span class="admin-email__name">' + type.name + '</span>' +
        '<span class="admin-service__toggle" aria-hidden="true"></span>' +
        '</label>' +
        '<div class="admin-email__field"' + (fieldHidden ? ' hidden' : '') + '>' +
        '<input type="email" class="admin-input admin-email__value" data-email="' + type.id + '"' +
        ' placeholder="' + esc(type.placeholder) + '" value="' + esc(entry.value || '') + '" dir="ltr" inputmode="email">' +
        '<small class="admin-field__hint">' + type.hint + '</small>' +
        '</div></div>'
      );
    }).join('');

    emailsList.querySelectorAll('.admin-email__check').forEach(function (input) {
      input.addEventListener('change', function () {
        var row = input.closest('.admin-email');
        var field = row.querySelector('.admin-email__field');
        row.classList.toggle('admin-email--on', input.checked);
        if (field) field.hidden = !input.checked;
        updateEmailsPreview();
      });
    });

    emailsList.querySelectorAll('.admin-email__value').forEach(function (input) {
      input.addEventListener('input', function () {
        updateEmailsPreview();
      });
    });

    updateEmailsPreview(emails);
  }

  function getEmailValues() {
    var emails = {};
    if (!emailsList) return store.normalizeEmails(null);

    emailsCatalog.forEach(function (type) {
      var row = emailsList.querySelector('[data-email="' + type.id + '"]');
      if (!row) return;
      var check = row.querySelector('.admin-email__check');
      var valueInput = row.querySelector('.admin-email__value');
      emails[type.id] = {
        enabled: !!(check && check.checked),
        value: valueInput ? valueInput.value.trim() : '',
      };
    });

    return store.normalizeEmails(emails);
  }

  function updateBrandPreview(config) {
    var brand = store.normalizeBrand({
      name: brandNameInput ? brandNameInput.value.trim() : config.brand.name,
      tagline: brandTaglineInput ? brandTaglineInput.value.trim() : config.brand.tagline,
      logo: pendingBrandLogoTouched ? (pendingBrandLogo || '') : config.brand.logo,
    });
    if (window.MkenBrandLogo) window.MkenBrandLogo.apply(brand);
  }

  function renderBrand(config) {
    pendingBrandLogo = config.brand.logo || '';
    pendingBrandLogoTouched = false;
    if (brandNameInput) brandNameInput.value = config.brand.name;
    if (brandTaglineInput) brandTaglineInput.value = config.brand.tagline;
    updateBrandPreview(config);
  }

  function canManageFullActivityCatalog() {
    var slug = '';
    try {
      slug = (store.getCurrentTenantSlug() || '').toLowerCase();
    } catch (e) {}
    if (!slug || slug === 'default' || slug === 'admin' || slug === 'mken') return true;
    try {
      if (window.MkenAdminAuth && typeof window.MkenAdminAuth.isSuperAdmin === 'function') {
        return !!window.MkenAdminAuth.isSuperAdmin();
      }
    } catch (e2) {}
    return false;
  }

  function renderActivities(config) {
    var enabledActs = config.enabledActivities || [];
    var enabledSvcs = config.enabled || [];
    var catalog = store.getActivitiesCatalog();

    var isSuperAdmin = canManageFullActivityCatalog();
    // Tenant admins only see licensed activities — but if the list is empty
    // (broken/migrated config), show the full catalog so they can re-enable.
    if (!isSuperAdmin && enabledActs.length > 0) {
      catalog = catalog.filter(function (act) {
        return enabledActs.indexOf(act.id) !== -1;
      });
    }
    
    var tier = (config.subscription && config.subscription.tier) || 'basic';
    if (!config.subscription) {
      tier = 'unlimited';
    }
    var hasCommerce = true;
    if (tier === 'custom') {
      var customFeatures = config.subscription && config.subscription.customFeatures;
      hasCommerce = customFeatures ? !!customFeatures.hasCommerce : true;
    } else if (store.SAAS_TIERS) {
      var plan = store.getSaaSPlan(tier);
      hasCommerce = plan.hasCommerce !== false;
    }

    activitiesList.innerHTML = catalog.map(function (act) {
      var resolved = store.getResolvedActivity(act.id, config);
      var actOn = enabledActs.indexOf(act.id) !== -1;
      
      var isCommerce = act.id === 'commerce';
      var commerceLocked = isCommerce && !hasCommerce;
      
      var disabledAttr = commerceLocked ? ' disabled' : '';
      var lockBadge = commerceLocked ? ' <span style="font-size:0.75rem; color:#ff4d4f; background:rgba(255,77,79,0.1); padding:2px 8px; border-radius:4px; font-weight:bold; margin-right:8px;">🔒 يتطلب الباقة المتقدمة 🌟</span>' : '';

      var services = store.getServicesForActivity(act.id);
      var servicesHtml = services.map(function (svc) {
        var resolvedSvc = store.getResolvedService(svc.id, config);
        var svcOn = enabledSvcs.indexOf(svc.id) !== -1;
        var disabled = (actOn && !commerceLocked) ? '' : ' disabled';
        var editHtml = contentAdmin ? contentAdmin.renderServiceEditor(svc.id) : '';
        return (
          '<div class="admin-service-wrap">' +
          '<label class="admin-service' + (svcOn && actOn && !commerceLocked ? ' admin-service--on' : '') + '">' +
          '<input type="checkbox" class="admin-service__check" value="' + svc.id + '"' +
          (svcOn && actOn && !commerceLocked ? ' checked' : '') + disabled + '>' +
          '<span class="admin-service__icon">' + resolvedSvc.icon + '</span>' +
          '<span class="admin-service__info"><strong>' + esc(resolvedSvc.title) + '</strong>' +
          '<small>' + esc(resolvedSvc.category) + '</small></span>' +
          '<span class="admin-service__toggle" aria-hidden="true"></span></label>' +
          '<details class="admin-service-details"><summary>تعديل المحتوى</summary>' + editHtml + '</details></div>'
        );
      }).join('');

      var portalUrl = store.getActivityBookingPortalUrl(act.id, store.loadConfig());
      var portalHint = portalUrl
        ? '<p class="admin-hint admin-activity__portal"><a href="' + esc(portalUrl) + '" target="_blank" rel="noopener">' + resolved.icon + ' فتح بوابة النشاط: ' + esc(resolved.shortTitle || act.id) + '</a> — يمكن تغيير PIN المدرب من إعدادات البوابة (افتراضي: <code>1234</code>)</p>'
        : '';

      return (
        '<div class="admin-activity' + (actOn && !commerceLocked ? ' admin-activity--on' : '') + '">' +
        '<label class="admin-activity__header">' +
        '<input type="checkbox" class="admin-activity__check" value="' + act.id + '"' + (actOn && !commerceLocked ? ' checked' : '') + disabledAttr + '>' +
        '<span class="admin-activity__icon">' + resolved.icon + '</span>' +
        '<span class="admin-activity__info">' +
        '<strong>' + esc(resolved.title) + lockBadge + '</strong>' +
        '<small>' + esc(resolved.tagline) + '</small></span>' +
        '<span class="admin-service__toggle" aria-hidden="true"></span></label>' +
        portalHint +
        '<div class="admin-activity__services"' + (actOn && !commerceLocked ? '' : ' hidden') + '>' + servicesHtml + '</div></div>'
      );
    }).join('');

    activitiesList.querySelectorAll('.admin-activity__check').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var block = cb.closest('.admin-activity');
        var svcBlock = block.querySelector('.admin-activity__services');
        var on = cb.checked;
        block.classList.toggle('admin-activity--on', on);
        if (svcBlock) svcBlock.hidden = !on;
        block.querySelectorAll('.admin-service__check').forEach(function (sc) {
          sc.disabled = !on;
          if (!on) { sc.checked = false; sc.closest('.admin-service').classList.remove('admin-service--on'); }
        });
        updateSelects();
        updateCount();
      });
    });

    activitiesList.querySelectorAll('.admin-service__check').forEach(function (cb) {
      cb.addEventListener('change', function () {
        cb.closest('.admin-service').classList.toggle('admin-service--on', cb.checked);
        updateSelects();
        updateCount();
      });
    });
  }

  function renderThemes(config) {
    if (!themesGrid) return;
    var catalog = store.getThemesCatalog();
    if (!catalog.length) {
      themesGrid.innerHTML = '<p class="admin-hint">ثيم الواجهة العامة هو MKN فقط. ثيمات الألوان القديمة أُزيلت.</p>';
      return;
    }
    selectedTheme = config.theme || 'slate';
    themesGrid.innerHTML = catalog.map(function (t) {
      var active = t.id === selectedTheme ? ' theme-card--active' : '';
      var swatches = t.colors.map(function (c) {
        return '<span style="background:' + c + '"></span>';
      }).join('');
      return (
        '<button type="button" class="theme-card' + active + '" data-theme="' + t.id + '">' +
        '<div class="theme-card__swatches">' + swatches + '</div>' +
        '<strong>' + t.name + '</strong></button>'
      );
    }).join('');

    themesGrid.querySelectorAll('.theme-card').forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectedTheme = btn.getAttribute('data-theme');
        store.applyTheme(selectedTheme);
        themesGrid.querySelectorAll('.theme-card').forEach(function (b) {
          b.classList.toggle('theme-card--active', b === btn);
        });
      });
    });
  }

  function updateTenantUrlHints(slug) {
    slug = slug || store.getCurrentTenantSlug() || 'default';
    var cfg = store.loadConfig();
    var siteUrl = store.buildTenantSiteUrl(slug, cfg);
    var regPreview = document.getElementById('regTenantUrlPreview');
    var tenantHint = document.getElementById('tenantSiteUrlHint');
    if (regPreview) regPreview.textContent = siteUrl.replace(/^https?:\/\//, '');
    if (tenantHint) tenantHint.textContent = siteUrl.replace(/^https?:\/\//, '');
  }

  function renderSupabase(config) {
    var sb = config.supabase || { enabled: false, url: '', key: '' };
    var saas = config.saas || { baseDomain: '', useSubdomains: true };
    var cb = document.getElementById('supabaseEnabled');
    var urlInput = document.getElementById('supabaseUrlInput');
    var keyInput = document.getElementById('supabaseKeyInput');
    var sqlArea = document.getElementById('supabaseSqlArea');
    var saasDomainInput = document.getElementById('saasBaseDomainInput');
    var saasSubdomainsCb = document.getElementById('saasUseSubdomains');

    if (cb) cb.checked = !!sb.enabled;
    if (urlInput) urlInput.value = sb.url || '';
    if (keyInput) keyInput.value = sb.key || '';
    if (saasDomainInput) saasDomainInput.value = saas.baseDomain || '';
    if (saasSubdomainsCb) saasSubdomainsCb.checked = saas.useSubdomains !== false;
    if (sqlArea && window.MkenSupabaseDb) {
      sqlArea.value = window.MkenSupabaseDb.getInitSql();
    }
  }

  function renderWhatsapp(config) {
    var wa = config.whatsappApi || {
      enabled: false,
      provider: 'none',
      url: '',
      instanceId: '',
      token: '',
      accountSid: '',
      fromNumber: '',
      sendConfirmation: true,
      sendReminder: true
    };

    var cb = document.getElementById('whatsappApiEnabled');
    var provSelect = document.getElementById('whatsappApiProvider');
    var urlInput = document.getElementById('whatsappApiUrl');
    var instInput = document.getElementById('whatsappApiInstanceId');
    var tokInput = document.getElementById('whatsappApiToken');
    var fromInput = document.getElementById('whatsappApiFromNumber');
    var templateInput = document.getElementById('whatsappApiTemplateName');
    var languageInput = document.getElementById('whatsappApiLanguageCode');
    var confirmCb = document.getElementById('whatsappSendConfirmation');
    var remindCb = document.getElementById('whatsappSendReminder');

    if (cb) cb.checked = !!wa.enabled;
    if (provSelect) provSelect.value = wa.provider || 'none';
    if (urlInput) urlInput.value = wa.url || '';
    if (instInput) {
      if (wa.provider === 'twilio') {
        instInput.value = wa.accountSid || '';
      } else if (wa.provider === 'whatsapp_business') {
        instInput.value = wa.phoneNumberId || wa.instanceId || '';
      } else {
        instInput.value = wa.instanceId || '';
      }
    }
    if (tokInput) tokInput.value = wa.token || '';
    if (fromInput) fromInput.value = wa.fromNumber || '';
    if (templateInput) templateInput.value = wa.templateName || '';
    if (languageInput) languageInput.value = wa.languageCode || 'ar';
    if (confirmCb) confirmCb.checked = wa.sendConfirmation !== false;
    if (remindCb) remindCb.checked = wa.sendReminder !== false;

    // Load new WhatsApp settings
    var orderConfirmCb = document.getElementById('whatsappSendOrderConfirmation');
    var qrCodeCb = document.getElementById('whatsappSendQrCode');
    var ownerAlertCb = document.getElementById('whatsappSendOwnerAlert');
    var ownerPhoneInput = document.getElementById('whatsappOwnerAlertPhone');
    var tplConfirm = document.getElementById('whatsappTemplateConfirmation');
    var tplRemind = document.getElementById('whatsappTemplateReminder');
    var tplCancel = document.getElementById('whatsappTemplateCancellation');
    var tplResched = document.getElementById('whatsappTemplateReschedule');
    var tplOrderConfirm = document.getElementById('whatsappTemplateOrderConfirmation');
    var templates = wa.templates || {};

    if (orderConfirmCb) orderConfirmCb.checked = wa.sendOrderConfirmation !== false;
    if (qrCodeCb) qrCodeCb.checked = !!wa.sendQrCode;
    if (ownerAlertCb) {
      ownerAlertCb.checked = !!wa.sendOwnerAlert;
      var ownerPhoneBlock = document.getElementById('whatsappOwnerPhoneBlock');
      if (ownerPhoneBlock) {
        ownerPhoneBlock.hidden = !wa.sendOwnerAlert;
      }
    }
    if (ownerPhoneInput) ownerPhoneInput.value = wa.ownerAlertPhone || '';
    var useMetaCb = document.getElementById('whatsappUseMetaTemplateComponents');
    if (useMetaCb) useMetaCb.checked = !!wa.useMetaTemplateComponents;
    if (tplConfirm) tplConfirm.value = templates.confirmation || '';
    if (tplRemind) tplRemind.value = templates.reminder || '';
    if (tplCancel) tplCancel.value = templates.cancellation || '';
    if (tplResched) tplResched.value = templates.reschedule || '';
    if (tplOrderConfirm) tplOrderConfirm.value = templates.order_confirmation || '';

    var gw = wa.gateway || {};
    var gwProv = document.getElementById('whatsappGatewayProvider');
    var gwInst = document.getElementById('whatsappGatewayInstanceId');
    var gwTok = document.getElementById('whatsappGatewayToken');
    var gwFrom = document.getElementById('whatsappGatewayFromNumber');
    if (gwProv) gwProv.value = gw.provider || '';
    if (gwInst) {
      gwInst.value = gw.provider === 'twilio' ? (gw.accountSid || '') : (gw.instanceId || '');
    }
    if (gwTok) gwTok.value = gw.token || '';
    if (gwFrom) gwFrom.value = gw.fromNumber || '';

    toggleWhatsappFields(wa.provider);
    fillCustomWebhookPayloadSample();
    updateN8nTenantSlugHint();
  }

  function updateN8nTenantSlugHint() {
    var hint = document.getElementById('n8nTenantSlugHint');
    if (hint) {
      hint.textContent = store.getCurrentTenantSlug() || 'YOUR-SLUG';
    }
  }

  function toggleWhatsappFields(provider) {
    var urlBlock = document.getElementById('whatsappUrlBlock');
    var instBlock = document.getElementById('whatsappInstanceBlock');
    var tokBlock = document.getElementById('whatsappTokenBlock');
    var fromBlock = document.getElementById('whatsappFromBlock');
    var templateBlock = document.getElementById('whatsappTemplateBlock');
    var languageBlock = document.getElementById('whatsappLanguageBlock');
    var docsBlock = document.getElementById('whatsappCustomDocsBlock');
    var gatewayBlock = document.getElementById('whatsappGatewayBlock');
    var gwFromBlock = document.getElementById('whatsappGatewayFromBlock');
    var gwProv = document.getElementById('whatsappGatewayProvider');
    var instLabel = document.querySelector('label[for="whatsappApiInstanceId"]');
    var tokLabel = document.querySelector('label[for="whatsappApiToken"]');

    if (urlBlock) urlBlock.hidden = provider !== 'custom';
    if (gatewayBlock) gatewayBlock.hidden = provider !== 'custom';
    if (instBlock) instBlock.hidden = (provider !== 'ultramsg' && provider !== 'twilio' && provider !== 'whatsapp_business');
    if (tokBlock) tokBlock.hidden = (provider === 'none');
    if (fromBlock) fromBlock.hidden = provider !== 'twilio';
    if (templateBlock) templateBlock.hidden = provider !== 'whatsapp_business';
    if (languageBlock) languageBlock.hidden = provider !== 'whatsapp_business';
    if (docsBlock) docsBlock.hidden = provider !== 'custom';
    if (gwFromBlock) gwFromBlock.hidden = !gwProv || gwProv.value !== 'twilio';

    if (instLabel) {
      if (provider === 'twilio') {
        instLabel.textContent = 'معرف حساب Twilio (Account SID)';
      } else if (provider === 'whatsapp_business') {
        instLabel.textContent = 'معرف رقم الهاتف (Phone Number ID)';
      } else {
        instLabel.textContent = 'معرف نسخة UltraMsg (Instance ID)';
      }
    }
    if (tokLabel) {
      if (provider === 'custom') {
        tokLabel.textContent = 'مفتاح التحقق للـ Webhook (Token)';
      } else if (provider === 'whatsapp_business') {
        tokLabel.textContent = 'رمز الوصول الدائم (Permanent Access Token)';
      } else {
        tokLabel.textContent = 'رمز المرور للربط (Token / Auth Token)';
      }
    }
  }

  var CUSTOM_WEBHOOK_PAYLOAD_SAMPLE = [
    'POST {your-webhook-url}',
    'Content-Type: application/json',
    'Authorization: Bearer {your-token}',
    '',
    '{',
    '  "to": "9665xxxxxxxx",',
    '  "body": "نص الرسالة الجاهز للإرسال",',
    '  "event": "confirmation",',
    '  "appointment": {',
    '    "id": "apt_123",',
    '    "customerName": "أحمد محمد",',
    '    "phone": "9665xxxxxxxx",',
    '    "serviceId": "mens-haircut",',
    '    "activityId": "barber-salon",',
    '    "date": "2026-06-15",',
    '    "time": "14:30",',
    '    "status": "confirmed"',
    '  }',
    '}'
  ].join('\n');

  function fillCustomWebhookPayloadSample() {
    var area = document.getElementById('whatsappCustomPayloadSample');
    if (area) area.value = CUSTOM_WEBHOOK_PAYLOAD_SAMPLE;
  }

  function getWhatsappGatewayFields() {
    var gwProv = document.getElementById('whatsappGatewayProvider');
    var gwInst = document.getElementById('whatsappGatewayInstanceId');
    var gwTok = document.getElementById('whatsappGatewayToken');
    var gwFrom = document.getElementById('whatsappGatewayFromNumber');
    var provider = gwProv ? gwProv.value : '';
    var instanceVal = gwInst ? gwInst.value.trim() : '';
    return {
      gatewayProvider: provider,
      gatewayInstanceId: instanceVal,
      gatewayToken: gwTok ? gwTok.value.trim() : '',
      gatewayFromNumber: gwFrom ? gwFrom.value.trim() : '',
      gateway: provider ? {
        provider: provider,
        instanceId: provider === 'ultramsg' ? instanceVal : '',
        accountSid: provider === 'twilio' ? instanceVal : '',
        token: gwTok ? gwTok.value.trim() : '',
        fromNumber: gwFrom ? gwFrom.value.trim() : ''
      } : null
    };
  }

  function validateWhatsappApiSettings(provider, fields) {
    if (provider === 'none') {
      return 'يرجى اختيار بوابة الإرسال أولاً';
    }
    if (provider === 'custom') {
      if (!fields.url) return 'يرجى إدخال رابط الـ Webhook';
      if (!/^https?:\/\/.+/i.test(fields.url)) return 'رابط الـ Webhook يجب أن يبدأ بـ http:// أو https://';
      if (!fields.gatewayProvider) return 'يرجى اختيار بوابة الإرسال الفعلية لـ n8n';
      if (fields.gatewayProvider === 'ultramsg') {
        if (!fields.gatewayInstanceId) return 'يرجى إدخال معرف نسخة UltraMsg في بوابة الإرسال الفعلية';
        if (!fields.gatewayToken) return 'يرجى إدخال توكن UltraMsg في بوابة الإرسال الفعلية';
      }
      if (fields.gatewayProvider === 'twilio') {
        if (!fields.gatewayInstanceId) return 'يرجى إدخال Account SID في بوابة الإرسال الفعلية';
        if (!fields.gatewayToken) return 'يرجى إدخال Auth Token في بوابة الإرسال الفعلية';
        if (!fields.gatewayFromNumber) return 'يرجى إدخال رقم المرسل Twilio في بوابة الإرسال الفعلية';
      }
    }
    if (provider === 'ultramsg') {
      if (!fields.instanceId) return 'يرجى إدخال معرف نسخة UltraMsg';
      if (!fields.token) return 'يرجى إدخال توكن UltraMsg';
    }
    if (provider === 'twilio') {
      if (!fields.accountSid) return 'يرجى إدخال Account SID لـ Twilio';
      if (!fields.token) return 'يرجى إدخال Auth Token لـ Twilio';
      if (!fields.fromNumber) return 'يرجى إدخال رقم المرسل لـ Twilio';
    }
    if (provider === 'whatsapp_business') {
      if (!fields.instanceId) return 'يرجى إدخال معرف رقم الهاتف (Phone Number ID)';
      if (!fields.token) return 'يرجى إدخال رمز الوصول الدائم (Permanent Access Token)';
    }
    return '';
  }

  function renderPayment(config) {
    var pay = config.payment || {
      enabled: false,
      provider: 'moyasar',
      publishableKey: '',
      requirePayment: false,
      sandbox: true,
      currency: 'SAR',
    };
    if (paymentEnabled) paymentEnabled.checked = !!pay.enabled;
    if (paymentProvider) paymentProvider.value = pay.provider || 'moyasar';
    if (paymentPublishableKey) paymentPublishableKey.value = pay.publishableKey || '';
    if (paymentRequire) paymentRequire.checked = pay.requirePayment === true;
    if (paymentSandbox) paymentSandbox.checked = pay.sandbox !== false;
    if (paymentCurrency) paymentCurrency.value = pay.currency || 'SAR';
  }

  function renderSaas(config) {
    var subStatus = document.getElementById('saasSubStatus');
    var subEnd = document.getElementById('saasSubEnd');
    var slugInput = document.getElementById('tenantSlugInput');
    
    var mapsEnabled = document.getElementById('mapsEnabled');
    var mapsListingUrl = document.getElementById('mapsListingUrl');
    var mapsCity = document.getElementById('mapsCity');
    var mapsRadius = document.getElementById('mapsRadius');
    var mapsLat = document.getElementById('mapsLat');
    var mapsLng = document.getElementById('mapsLng');
    var mapsNote = document.getElementById('mapsNote');
    var previewContainer = document.getElementById('adminMapsPreviewContainer');

    var tenantSlug = store.getCurrentTenantSlug() || 'default';
    if (slugInput) slugInput.value = tenantSlug;
    updateTenantUrlHints(tenantSlug);
    updateN8nTenantSlugHint();

    var subTier = document.getElementById('saasSubTier');

    if (config.subscription) {
      var sub = config.subscription;
      var isExpired = sub.status === 'expired' || (sub.end && new Date(sub.end) < new Date());
      if (subStatus) {
        if (isExpired) {
          subStatus.textContent = 'منتهي الصلاحية (Expired)';
          subStatus.style.background = '#ff4d4f';
          subStatus.style.color = '#fff';
        } else {
          subStatus.textContent = 'نشط (Active)';
          subStatus.style.background = '#52c41a';
          subStatus.style.color = '#fff';
        }
      }
      if (subEnd && sub.end) {
        var endDate = new Date(sub.end);
        subEnd.value = endDate.toLocaleDateString('ar-SA') + ' - ' + endDate.toLocaleTimeString('ar-SA');
      }
      if (subTier) {
        var tierName = 'الباقة الأساسية (Basic)';
        if (sub.tier === 'growth') tierName = 'الباقة المتقدمة (Growth)';
        if (sub.tier === 'unlimited') tierName = 'الباقة الاحترافية (Unlimited)';
        if (sub.tier === 'custom') tierName = 'باقة مخصصة (Custom Flex)';
        if (sub.pricing && (sub.pricing.monthly || sub.pricing.yearly)) {
          var quoteBits = [];
          if (sub.pricing.monthly) quoteBits.push(sub.pricing.monthly + ' ر.س/شهر');
          if (sub.pricing.yearly) quoteBits.push(sub.pricing.yearly + ' ر.س/سنة');
          if (sub.customFeatures && sub.customFeatures.hasCustomDomain) {
            quoteBits.push('دومين خاص ' + (sub.pricing.customDomainYear || 0) + ' ر.س/سنة');
          }
          if (quoteBits.length) tierName += ' — ' + quoteBits.join(' · ');
        }
        subTier.textContent = tierName;
        subTier.style.color = 'var(--color-primary)';
      }
    } else {
      if (subStatus) {
        subStatus.textContent = 'وضع محلي (غير مرتبط بسحابة)';
        subStatus.style.background = '#777';
        subStatus.style.color = '#fff';
      }
      if (subEnd) subEnd.value = 'لا ينطبق (غير مرتبط بـ Supabase)';
      if (subTier) {
        subTier.textContent = 'وضع محلي / تجريبي (Unlimited)';
        subTier.style.color = '#777';
      }
    }

    var area = config.serviceArea || {};
    if (mapsEnabled) mapsEnabled.checked = !!area.enabled;
    if (mapsListingUrl) mapsListingUrl.value = area.googleMapsUrl || '';
    if (mapsCity) mapsCity.value = area.city || '';
    if (mapsRadius) mapsRadius.value = area.radiusKm || 25;
    if (mapsLat) mapsLat.value = area.center ? area.center.lat : '';
    if (mapsLng) mapsLng.value = area.center ? area.center.lng : '';
    if (mapsNote) mapsNote.value = area.coverageNote || '';

    // Render Maps Preview
    updateAdminMapPreview();
  }

  function updateAdminMapPreview() {
    var mapsRadius = document.getElementById('mapsRadius');
    var mapsLat = document.getElementById('mapsLat');
    var mapsLng = document.getElementById('mapsLng');
    var previewContainer = document.getElementById('adminMapsPreviewContainer');
    
    if (!previewContainer) return;

    var radius = mapsRadius ? parseFloat(mapsRadius.value) : 25;
    var lat = mapsLat ? parseFloat(mapsLat.value) : null;
    var lng = mapsLng ? parseFloat(mapsLng.value) : null;

    if (lat && lng && !isNaN(lat) && !isNaN(lng)) {
      var circleSize = Math.round(60 + ((radius - 5) / 75) * 160);
      var mapUrl = 'https://maps.google.com/maps?q=' + lat + ',' + lng + '&z=11&output=embed';
      previewContainer.innerHTML = 
        '<div class="service-area-map service-area-map--admin" style="margin-top: 15px;">' +
        '  <div class="service-area-map__frame">' +
        '    <iframe src="' + mapUrl + '" allowfullscreen="" loading="lazy" title="معاينة الخريطة"></iframe>' +
        '  </div>' +
        '  <div class="service-area-map__overlay">' +
        '    <div class="service-area-map__circle" style="width: ' + circleSize + 'px; height: ' + circleSize + 'px;"></div>' +
        '  </div>' +
        '</div>';
    } else {
      previewContainer.innerHTML = '<div class="admin-hint" style="padding: 20px; border: 1px dashed #ccc; text-align: center; margin-top: 10px;">أدخل الإحداثيات للمعاينة الجغرافية</div>';
    }
  }

  function updateSaaSFeatureVisibility(config) {
    var tier = (config.subscription && config.subscription.tier) || 'basic';
    if (!config.subscription) {
      tier = 'unlimited';
    }

    // The main platform tenants (admin, mken) and super-admin always get
    // every feature regardless of subscription tier — they ARE the platform.
    var slug = '';
    try {
      if (window.MkenServicesStore && typeof window.MkenServicesStore.getCurrentTenantSlug === 'function') {
        slug = (window.MkenServicesStore.getCurrentTenantSlug() || '').toLowerCase();
      }
    } catch (e) {}
    var isPlatformTenant = slug === 'admin' || slug === 'mken' || slug === 'default';
    var isSuperAdmin = false;
    try {
      if (window.MkenAdminAuth && typeof window.MkenAdminAuth.isSuperAdmin === 'function') {
        isSuperAdmin = !!window.MkenAdminAuth.isSuperAdmin();
      }
    } catch (e) {}
    if (isPlatformTenant || isSuperAdmin) {
      tier = 'unlimited';
    }

    var hasWhatsApp = tier === 'growth' || tier === 'unlimited';
    var hasCommerce = tier === 'growth' || tier === 'unlimited';
    var hasInvoices = tier === 'basic' || tier === 'growth' || tier === 'unlimited';

    if (config.subscription && tier === 'custom') {
      var customFeatures = config.subscription.customFeatures || {};
      hasWhatsApp = !!customFeatures.hasWhatsApp;
      hasCommerce = !!customFeatures.hasCommerce;
      hasInvoices = customFeatures.hasInvoices !== false;
    }

    // Tabs selection
    var tabs = document.querySelectorAll('.admin-tab');
    tabs.forEach(function (tab) {
      var tabId = tab.getAttribute('data-tab');
      if (['inventory', 'invoices', 'purchases', 'reports'].indexOf(tabId) !== -1) {
        tab.style.display = hasInvoices ? '' : 'none';
      }
      if (tabId === 'customers') {
        tab.style.display = (hasWhatsApp || hasInvoices) ? '' : 'none';
      }
      if (tabId === 'whatsapp-logs') {
        tab.style.display = hasWhatsApp ? '' : 'none';
      }
    });

    // Hide sidebar group titles when every tab inside is display:none
    document.querySelectorAll('.admin-sidebar__group').forEach(function (group) {
      var items = group.querySelectorAll('.admin-tab');
      if (!items.length) return;
      var anyVisible = false;
      items.forEach(function (tab) {
        if (tab.style.display !== 'none') anyVisible = true;
      });
      group.style.display = anyVisible ? '' : 'none';
    });

    // Check if active tab is hidden, switch to "activities"
    var activeTab = document.querySelector('.admin-tab.admin-tab--active');
    if (activeTab) {
      var activeTabId = activeTab.getAttribute('data-tab');
      if (
        (!hasInvoices && ['inventory', 'invoices', 'purchases', 'reports'].indexOf(activeTabId) !== -1) ||
        (!hasWhatsApp && !hasInvoices && activeTabId === 'customers') ||
        (!hasWhatsApp && activeTabId === 'whatsapp-logs')
      ) {
        var defaultTab = document.querySelector('[data-tab="activities"]');
        if (defaultTab) defaultTab.click();
      }
    }
  }

  function renderPanel() {
    window.MkenAdminPanelReload = renderPanel;
    var config = store.loadConfig();
    renderBrand(config);
    renderSocial(config);
    renderEmails(config);
    renderActivities(config);
    renderThemes(config);
    renderSupabase(config);
    renderWhatsapp(config);
    renderPayment(config);
    renderSaas(config);
    if (phoneInput) phoneInput.value = config.phone || '';
    updateSelects();
    if (featuredActivitySelect) featuredActivitySelect.value = config.featuredActivity || '';
    // Seed DnD list from saved enabled order (featured = first)
    renderServiceOrderList((config.enabled || []).slice());
    updateCount();
    updateSaaSFeatureVisibility(config);
    if (contentAdmin) {
      var actId = contentAdmin.getCurrentActivityId() || config.featuredActivity || (config.enabledActivities && config.enabledActivities[0]);
      if (actId) contentAdmin.renderEditor(actId);
    }
  }

  function collectConfig() {
    var current = store.loadConfig();
    var activities = Object.assign({}, current.activities || {});
    var services = Object.assign({}, current.services || {}, contentAdmin ? contentAdmin.collectAllServiceOverrides() : {});

    if (contentAdmin) {
      var actOv = contentAdmin.collectActivityOverride();
      if (actOv) {
        activities[actOv.id] = Object.assign({}, activities[actOv.id] || {}, actOv.data);
      }
    }

    var sbEnabled = document.getElementById('supabaseEnabled');
    var sbUrl = document.getElementById('supabaseUrlInput');
    var sbKey = document.getElementById('supabaseKeyInput');
    var saasDomainInput = document.getElementById('saasBaseDomainInput');
    var saasSubdomainsCb = document.getElementById('saasUseSubdomains');

    var waEnabled = document.getElementById('whatsappApiEnabled');
    var waProvider = document.getElementById('whatsappApiProvider');
    var waUrl = document.getElementById('whatsappApiUrl');
    var waInst = document.getElementById('whatsappApiInstanceId');
    var waToken = document.getElementById('whatsappApiToken');
    var waFrom = document.getElementById('whatsappApiFromNumber');
    var waConfirm = document.getElementById('whatsappSendConfirmation');
    var waRemind = document.getElementById('whatsappSendReminder');

    var providerVal = waProvider ? waProvider.value : (current.whatsappApi && current.whatsappApi.provider);

    var pay = {
      enabled: paymentEnabled ? paymentEnabled.checked : (current.payment && current.payment.enabled),
      provider: paymentProvider ? paymentProvider.value : (current.payment && current.payment.provider),
      publishableKey: paymentPublishableKey ? paymentPublishableKey.value.trim() : (current.payment && current.payment.publishableKey),
      requirePayment: paymentRequire ? paymentRequire.checked : (current.payment && current.payment.requirePayment),
      sandbox: paymentSandbox ? paymentSandbox.checked : (current.payment && current.payment.sandbox),
      currency: paymentCurrency ? paymentCurrency.value : (current.payment && current.payment.currency),
    };

    var mapsEnabled = document.getElementById('mapsEnabled');
    var mapsListingUrl = document.getElementById('mapsListingUrl');
    var mapsCity = document.getElementById('mapsCity');
    var mapsRadius = document.getElementById('mapsRadius');
    var mapsLat = document.getElementById('mapsLat');
    var mapsLng = document.getElementById('mapsLng');
    var mapsNote = document.getElementById('mapsNote');

    var radiusVal = mapsRadius ? parseFloat(mapsRadius.value) : 25;
    var latVal = mapsLat ? parseFloat(mapsLat.value) : 21.485811;
    var lngVal = mapsLng ? parseFloat(mapsLng.value) : 39.192505;

    var collectedServiceArea = {
      enabled: mapsEnabled ? mapsEnabled.checked : (current.serviceArea && current.serviceArea.enabled),
      displayOnHomepage: true,
      googleMapsUrl: mapsListingUrl ? mapsListingUrl.value.trim() : (current.serviceArea && current.serviceArea.googleMapsUrl || ''),
      city: mapsCity ? mapsCity.value.trim() : (current.serviceArea && current.serviceArea.city || ''),
      radiusKm: isNaN(radiusVal) ? 25 : radiusVal,
      center: {
        lat: isNaN(latVal) ? 21.485811 : latVal,
        lng: isNaN(lngVal) ? 39.192505 : lngVal,
      },
      coverageNote: mapsNote ? mapsNote.value.trim() : (current.serviceArea && current.serviceArea.coverageNote || ''),
      showAsFullCity: true
    };

    var orderedEnabled = getOrderedEnabledServiceIds();
    var featuredServiceId = orderedEnabled[0] || '';

    return store.normalizeConfig({
      enabledActivities: getEnabledActivityIds(),
      enabled: orderedEnabled,
      featuredActivity: featuredActivitySelect ? featuredActivitySelect.value : current.featuredActivity,
      featured: featuredServiceId,
      heroFocus: featuredServiceId,
      theme: selectedTheme,
      phone: phoneInput ? phoneInput.value : current.phone,
      brand: {
        name: brandNameInput ? brandNameInput.value.trim() : current.brand.name,
        tagline: brandTaglineInput ? brandTaglineInput.value.trim() : current.brand.tagline,
        logo: pendingBrandLogoTouched ? (pendingBrandLogo || '') : current.brand.logo,
      },
      social: getSocialValues(),
      emails: getEmailValues(),
      activities: activities,
      services: services,
      heroImage: current.heroImage,
      booking: current.booking,
      serviceArea: collectedServiceArea,
      push: current.push,
      supabase: {
        enabled: sbEnabled ? sbEnabled.checked : (current.supabase && current.supabase.enabled),
        url: sbUrl ? sbUrl.value.trim() : (current.supabase && current.supabase.url),
        key: sbKey ? sbKey.value.trim() : (current.supabase && current.supabase.key),
      },
      saas: {
        baseDomain: saasDomainInput ? saasDomainInput.value.trim().replace(/^\.|\.$/g, '') : ((current.saas && current.saas.baseDomain) || ''),
        useSubdomains: saasSubdomainsCb ? saasSubdomainsCb.checked : (current.saas && current.saas.useSubdomains !== false),
      },
      whatsappApi: {
        enabled: waEnabled ? waEnabled.checked : (current.whatsappApi && current.whatsappApi.enabled),
        provider: providerVal,
        url: waUrl ? waUrl.value.trim() : (current.whatsappApi && current.whatsappApi.url),
        instanceId: providerVal === 'ultramsg' && waInst
          ? waInst.value.trim()
          : (providerVal === 'whatsapp_business' && waInst
            ? waInst.value.trim()
            : (current.whatsappApi && current.whatsappApi.instanceId)),
        accountSid: providerVal === 'twilio' && waInst ? waInst.value.trim() : (current.whatsappApi && current.whatsappApi.accountSid),
        phoneNumberId: providerVal === 'whatsapp_business' && waInst ? waInst.value.trim() : (current.whatsappApi && current.whatsappApi.phoneNumberId),
        token: waToken ? waToken.value.trim() : (current.whatsappApi && current.whatsappApi.token),
        fromNumber: waFrom ? waFrom.value.trim() : (current.whatsappApi && current.whatsappApi.fromNumber),
        templateName: document.getElementById('whatsappApiTemplateName') ? document.getElementById('whatsappApiTemplateName').value.trim() : (current.whatsappApi && current.whatsappApi.templateName),
        languageCode: document.getElementById('whatsappApiLanguageCode') ? document.getElementById('whatsappApiLanguageCode').value.trim() : (current.whatsappApi && current.whatsappApi.languageCode),
        sendConfirmation: waConfirm ? waConfirm.checked : (current.whatsappApi && current.whatsappApi.sendConfirmation),
        sendReminder: waRemind ? waRemind.checked : (current.whatsappApi && current.whatsappApi.sendReminder),
        sendOrderConfirmation: document.getElementById('whatsappSendOrderConfirmation') ? document.getElementById('whatsappSendOrderConfirmation').checked : (current.whatsappApi && current.whatsappApi.sendOrderConfirmation),
        sendQrCode: document.getElementById('whatsappSendQrCode') ? document.getElementById('whatsappSendQrCode').checked : (current.whatsappApi && current.whatsappApi.sendQrCode),
        sendOwnerAlert: document.getElementById('whatsappSendOwnerAlert') ? document.getElementById('whatsappSendOwnerAlert').checked : (current.whatsappApi && current.whatsappApi.sendOwnerAlert),
        ownerAlertPhone: document.getElementById('whatsappOwnerAlertPhone') ? document.getElementById('whatsappOwnerAlertPhone').value.trim() : (current.whatsappApi && current.whatsappApi.ownerAlertPhone),
        useMetaTemplateComponents: document.getElementById('whatsappUseMetaTemplateComponents') ? document.getElementById('whatsappUseMetaTemplateComponents').checked : (current.whatsappApi && current.whatsappApi.useMetaTemplateComponents),
        templates: {
          confirmation: document.getElementById('whatsappTemplateConfirmation') ? document.getElementById('whatsappTemplateConfirmation').value.trim() : (current.whatsappApi && current.whatsappApi.templates && current.whatsappApi.templates.confirmation),
          reminder: document.getElementById('whatsappTemplateReminder') ? document.getElementById('whatsappTemplateReminder').value.trim() : (current.whatsappApi && current.whatsappApi.templates && current.whatsappApi.templates.reminder),
          cancellation: document.getElementById('whatsappTemplateCancellation') ? document.getElementById('whatsappTemplateCancellation').value.trim() : (current.whatsappApi && current.whatsappApi.templates && current.whatsappApi.templates.cancellation),
          reschedule: document.getElementById('whatsappTemplateReschedule') ? document.getElementById('whatsappTemplateReschedule').value.trim() : (current.whatsappApi && current.whatsappApi.templates && current.whatsappApi.templates.reschedule),
          order_confirmation: document.getElementById('whatsappTemplateOrderConfirmation') ? document.getElementById('whatsappTemplateOrderConfirmation').value.trim() : (current.whatsappApi && current.whatsappApi.templates && current.whatsappApi.templates.order_confirmation)
        },
        gateway: (function () {
          var gwFields = getWhatsappGatewayFields();
          if (providerVal === 'custom' && gwFields.gateway) return gwFields.gateway;
          return current.whatsappApi && current.whatsappApi.gateway ? current.whatsappApi.gateway : undefined;
        })()
      },
      payment: pay
    });
  }

  document.querySelectorAll('.admin-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  // Mobile Sidebar Toggle
  var adminSidebar = document.getElementById('adminSidebar');
  var adminSidebarOverlay = document.getElementById('adminSidebarOverlay');
  var adminMobileToggle = document.getElementById('adminMobileToggle');

  if (adminMobileToggle && adminSidebar && adminSidebarOverlay) {
    adminMobileToggle.addEventListener('click', function () {
      adminSidebar.classList.toggle('admin-sidebar--open');
      adminSidebarOverlay.classList.toggle('admin-sidebar-overlay--visible');
    });

    adminSidebarOverlay.addEventListener('click', function () {
      adminSidebar.classList.remove('admin-sidebar--open');
      adminSidebarOverlay.classList.remove('admin-sidebar-overlay--visible');
    });

    // Close sidebar on mobile when a tab is clicked
    document.querySelectorAll('.admin-sidebar .admin-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        adminSidebar.classList.remove('admin-sidebar--open');
        adminSidebarOverlay.classList.remove('admin-sidebar-overlay--visible');
      });
    });
  }

  // Tab Navigation between Login & Register
  var tabToLogin = document.getElementById('tabToLogin');
  var tabToRegister = document.getElementById('tabToRegister');
  var registerForm = document.getElementById('registerForm');
  var loginCardTitle = document.getElementById('loginCardTitle');
  var loginCardDesc = document.getElementById('loginCardDesc');

  if (tabToLogin && tabToRegister) {
    tabToLogin.addEventListener('click', function () {
      tabToLogin.className = 'btn btn--primary btn--sm';
      tabToRegister.className = 'btn btn--outline btn--sm';
      loginForm.hidden = false;
      registerForm.hidden = true;
      if (loginCardTitle) loginCardTitle.textContent = 'تسجيل الدخول';
      if (loginCardDesc) loginCardDesc.textContent = 'تحكم كامل بكل محتوى الواجهة والخدمات';
    });

    tabToRegister.addEventListener('click', function () {
      tabToRegister.className = 'btn btn--primary btn--sm';
      tabToLogin.className = 'btn btn--outline btn--sm';
      loginForm.hidden = true;
      registerForm.hidden = false;
      if (loginCardTitle) loginCardTitle.textContent = 'إنشاء حساب مستأجر جديد';
      if (loginCardDesc) loginCardDesc.textContent = 'ابدأ منصتك السحابية وأطلق نشاطك الرقمي فوراً';
    });
  }

  // Auth Type Selection Handler
  var loginAuthType = document.getElementById('loginAuthType');
  var loginEmailBlock = document.getElementById('loginEmailBlock');
  var loginPasswordBlock = document.getElementById('loginPasswordBlock');
  var loginPinBlock = document.getElementById('loginPinBlock');
  var loginEmailInput = document.getElementById('loginEmailInput');
  var loginPasswordInput = document.getElementById('loginPasswordInput');
  var pinInput = document.getElementById('pinInput');

  if (loginAuthType) {
    loginAuthType.addEventListener('change', function () {
      var val = this.value;
      if (val === 'saas') {
        loginEmailBlock.hidden = false;
        loginPasswordBlock.hidden = false;
        loginPinBlock.hidden = true;
        loginEmailInput.required = true;
        loginPasswordInput.required = true;
        if (pinInput) pinInput.required = false;
      } else {
        loginEmailBlock.hidden = true;
        loginPasswordBlock.hidden = true;
        loginPinBlock.hidden = false;
        loginEmailInput.required = false;
        loginPasswordInput.required = false;
        if (pinInput) pinInput.required = true;
      }
    });
  }

  if (loginForm) {
    loginForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var authType = loginAuthType ? loginAuthType.value : 'local';

      if (authType === 'local') {
        var enteredPin = pinInput ? pinInput.value.trim() : '';
        var submitBtn = document.getElementById('loginSubmitBtn');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'جاري التحقق...';
        }
        if (loginError) loginError.hidden = true;

        fetch('/api/v1/auth/admin-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: enteredPin })
        })
        .then(function (res) {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'دخول';
          }
          if (!res.ok) {
            throw new Error('Server returned ' + res.status);
          }
          return res.json();
        })
        .then(function (data) {
          if (data && data.success) {
            store.setAdminLoggedIn(true);
            sessionStorage.setItem('mken_admin_pin', enteredPin);
            if (window.MkenSession && typeof window.MkenSession.setStaffAuth === 'function') {
              var activeSlug = (store && typeof store.getCurrentTenantSlug === 'function' && store.getCurrentTenantSlug()) || 'default';
              window.MkenSession.setStaffAuth(activeSlug, {
                pin: enteredPin,
                role: 'admin',
                isSuperAdmin: false
              });
            }
            showAdmin();
          } else {
            if (loginError) {
              loginError.textContent = 'رمز الدخول PIN غير صحيح';
              loginError.hidden = false;
            }
          }
        })
        .catch(function (err) {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'دخول';
          }
          if (loginError) {
            loginError.textContent = 'رمز الدخول PIN غير صحيح أو الخادم غير متصل';
            loginError.hidden = false;
          }
        });
      } else {
        // SAAS Login via Supabase Auth
        var email = loginEmailInput ? loginEmailInput.value.trim() : '';
        var password = loginPasswordInput ? loginPasswordInput.value : '';
        var db = window.MkenSupabaseDb;
        var SUPER_ADMIN_EMAILS = ['admin@mken.live', 'admin@mkem.live'];

        function isSuperAdminEmail(addr) {
          return SUPER_ADMIN_EMAILS.indexOf(String(addr || '').trim().toLowerCase()) !== -1;
        }

        function finishSaasLogin(tenantSlug, userEmail) {
          store.setAdminLoggedIn(true);
          try {
            if (isSuperAdminEmail(userEmail)) {
              sessionStorage.setItem('mken_super_admin', '1');
            } else {
              sessionStorage.removeItem('mken_super_admin');
            }
          } catch (e) { /* private mode */ }

          window.MkenAdminAuth = window.MkenAdminAuth || {};
          window.MkenAdminAuth.isSuperAdmin = function () {
            try {
              if (sessionStorage.getItem('mken_super_admin') === '1') return true;
            } catch (e2) { /* ignore */ }
            return isSuperAdminEmail(userEmail);
          };

          if (window.MkenSession && typeof window.MkenSession.setStaffAuth === 'function') {
            window.MkenSession.setStaffAuth(tenantSlug || 'default', {
              email: userEmail,
              role: isSuperAdminEmail(userEmail) ? 'super_admin' : 'admin',
              isSuperAdmin: isSuperAdminEmail(userEmail)
            });
          }

          showToast('تم تسجيل الدخول بنجاح! 🚀');
          var slug = tenantSlug || (isSuperAdminEmail(userEmail) ? 'admin' : 'default');
          var newUrl = window.location.protocol + '//' + window.location.host + window.location.pathname + '?tenant=' + encodeURIComponent(slug);
          window.location.href = newUrl;
        }
        
        if (!db || !db.isConfigured()) {
          showToast('يرجى تهيئة وتفعيل المزامنة السحابية (Supabase) أولاً في تبويب الإعدادات.', 'error');
          return;
        }
        var client = db.getClient();
        if (!client) {
          showToast('فشل الاتصال بقاعدة البيانات.', 'error');
          return;
        }

        var submitBtn = document.getElementById('loginSubmitBtn');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'جاري التحقق...';
        }
        if (loginError) loginError.hidden = true;

        client.auth.signInWithPassword({ email: email, password: password })
          .then(function (authRes) {
            if (authRes.error) throw authRes.error;

            var user = authRes.data.user;
            var userEmail = (user && user.email) ? String(user.email).trim().toLowerCase() : email.toLowerCase();

            // Super admin: لا يشترط ربط owner_id بمستأجر
            if (isSuperAdminEmail(userEmail)) {
              return client
                .from('mken_saas_clients')
                .select('tenant_slug')
                .eq('tenant_slug', 'admin')
                .maybeSingle()
                .then(function (adminTenantRes) {
                  var slug = (adminTenantRes.data && adminTenantRes.data.tenant_slug) || 'admin';
                  finishSaasLogin(slug, userEmail);
                });
            }

            // Tenant owner: ابحث بـ owner_id ثم بالبريد كاحتياط
            return client
              .from('mken_saas_clients')
              .select('tenant_slug')
              .eq('owner_id', user.id)
              .limit(1)
              .maybeSingle()
              .then(function (tenantRes) {
                if (tenantRes.error) throw tenantRes.error;
                if (tenantRes.data && tenantRes.data.tenant_slug) {
                  finishSaasLogin(tenantRes.data.tenant_slug, userEmail);
                  return null;
                }
                return client
                  .from('mken_saas_clients')
                  .select('tenant_slug, id')
                  .eq('email', userEmail)
                  .limit(1)
                  .maybeSingle()
                  .then(function (byEmail) {
                    if (byEmail.error) throw byEmail.error;
                    if (!byEmail.data) {
                      client.auth.signOut();
                      throw new Error('لا يوجد نشاط تجاري مرتبط بهذا البريد الإلكتروني.');
                    }
                    // اربط owner_id تلقائياً إن كان فارغاً (إصلاح بيانات قديمة)
                    return client
                      .from('mken_saas_clients')
                      .update({ owner_id: user.id })
                      .eq('id', byEmail.data.id)
                      .then(function () {
                        finishSaasLogin(byEmail.data.tenant_slug, userEmail);
                      });
                  });
              });
          })
          .catch(function (err) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'دخول';
            }
            if (loginError) {
              var msg = err.message || 'فشل تسجيل الدخول.';
              if (/invalid login credentials/i.test(msg)) {
                msg = 'البريد أو كلمة المرور غير صحيحة. استخدم «نسيت كلمة المرور» إن لزم.';
              }
              loginError.textContent = msg;
              loginError.hidden = false;
            }
          });
      }
    });
  }

  // Register Form Submission Handler (Sign Up)
  if (registerForm) {
    registerForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var slug = document.getElementById('regTenantSlug').value.trim().toLowerCase();
      var name = document.getElementById('regBusinessName').value.trim();
      var email = document.getElementById('regEmail').value.trim();
      var password = document.getElementById('regPassword').value;
      var phone = document.getElementById('regPhone').value.trim();

      var db = window.MkenSupabaseDb;
      if (!db || !db.isConfigured()) {
        showToast('يرجى ربط قاعدة بيانات Supabase أولاً للتمكن من تسجيل مستأجر جديد سحابياً.', 'error');
        return;
      }
      var client = db.getClient();
      if (!client) {
        showToast('فشل الاتصال بقاعدة البيانات.', 'error');
        return;
      }

      var regError = document.getElementById('registerError');
      var regBtn = document.getElementById('registerSubmitBtn');
      if (regError) regError.hidden = true;
      if (regBtn) {
        regBtn.disabled = true;
        regBtn.textContent = 'جاري تسجيل المستخدم...';
      }

      // Check if tenant slug is already taken
      client
        .from('mken_saas_clients')
        .select('id')
        .eq('tenant_slug', slug)
        .maybeSingle()
        .then(function (checkRes) {
          if (checkRes.error) throw checkRes.error;
          if (checkRes.data) throw new Error('معرّف الرابط (Tenant Slug) محجوز لعميل آخر، اختر اسماً آخر.');
          
          return client.auth.signUp({ email: email, password: password });
        })
        .then(function (signUpRes) {
          if (signUpRes.error) throw signUpRes.error;
          var user = signUpRes.data.user;
          if (!user) throw new Error('فشل تسجيل حساب المستخدم.');

          if (regBtn) regBtn.textContent = 'جاري تفعيل إعدادات النشاط...';

          var oneYear = new Date();
          oneYear.setFullYear(oneYear.getFullYear() + 1);

          var defaultTenantConfig = Object.assign({}, store.DEFAULT_CONFIG, {
            phone: phone,
            brand: {
              name: name,
              tagline: 'مرحباً بك في موقعك الجديد',
              logo: ''
            }
          });

          return client
            .from('mken_saas_clients')
            .insert({
              tenant_slug: slug,
              owner_id: user.id,
              business_name: name,
              email: email,
              phone: phone,
              subscription_end: oneYear.toISOString(),
              config_data: defaultTenantConfig,
              subscription_status: 'active'
            })
            .then(function (insertRes) {
              if (insertRes.error) throw insertRes.error;
              
              showToast('تم تسجيل حسابك بنجاح! رابط موقعك: ' + store.buildTenantSiteUrl(slug).replace(/^https?:\/\//, ''));
              if (regBtn) {
                regBtn.disabled = false;
                regBtn.textContent = 'إنشاء الحساب وتفعيل الموقع';
              }
              if (tabToLogin) tabToLogin.click();
            });
        })
        .catch(function (err) {
          if (regBtn) {
            regBtn.disabled = false;
            regBtn.textContent = 'إنشاء الحساب وتفعيل الموقع';
          }
          if (regError) {
            regError.textContent = err.message || 'فشل التسجيل.';
            regError.hidden = false;
          }
        });
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      var db = window.MkenSupabaseDb;
      if (db && db.isConfigured()) {
        var client = db.getClient();
        if (client) {
          client.auth.signOut();
        }
      }
      if (window.MkenSession && typeof window.MkenSession.clearStaffAuth === 'function') {
        var activeSlug = (store && typeof store.getCurrentTenantSlug === 'function' && store.getCurrentTenantSlug()) || 'default';
        window.MkenSession.clearStaffAuth(activeSlug);
      }
      store.setAdminLoggedIn(false);
      showLogin();
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', function () {
      var cfg = collectConfig();
      if (!cfg.brand.name) {
        showToast('أدخل اسم المنشأة', 'error');
        return;
      }
      var emails = getEmailValues();
      var missingEmail = emailsCatalog.filter(function (type) {
        return emails[type.id] && emails[type.id].enabled && !emails[type.id].value;
      });
      if (missingEmail.length) {
        showToast('يرجى كتابة عنوان البريد لـ ' + missingEmail[0].name, 'error');
        return;
      }
      var invalidEmail = emailsCatalog.filter(function (type) {
        var entry = emails[type.id];
        return entry && entry.enabled && entry.value && !store.isValidEmail(entry.value);
      });
      if (invalidEmail.length) {
        showToast('عنوان البريد غير صحيح لـ ' + invalidEmail[0].name, 'error');
        return;
      }
      saveBtn.disabled = true;
      store.saveConfig(cfg)
        .then(function () {
          showToast('تم الحفظ');
          renderPanel();
        })
        .catch(function (err) {
          showToast('فشل الحفظ: ' + (err && err.message ? err.message : 'تحقق من الاتصال'), 'error');
        })
        .finally(function () {
          saveBtn.disabled = false;
        });
    });
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', function () {
      store.downloadConfigFile();
      showToast('تم تنزيل config.json');
    });
  }

  if (brandLogoBtn && brandLogoFile) {
    brandLogoBtn.addEventListener('click', function () { brandLogoFile.click(); });
    brandLogoFile.addEventListener('change', function () {
      var file = brandLogoFile.files[0];
      if (!file || file.size > 800000) return;
      var reader = new FileReader();
      reader.onload = function () {
        pendingBrandLogo = reader.result;
        pendingBrandLogoTouched = true;
        updateBrandPreview(store.loadConfig());
      };
      reader.readAsDataURL(file);
    });
  }

  if (brandLogoResetBtn) {
    brandLogoResetBtn.addEventListener('click', function () {
      pendingBrandLogo = '';
      pendingBrandLogoTouched = true;
      updateBrandPreview(store.loadConfig());
    });
  }

  if (brandNameInput) brandNameInput.addEventListener('input', function () {
    updateBrandPreview(store.loadConfig());
  });
  if (brandTaglineInput) brandTaglineInput.addEventListener('input', function () {
    updateBrandPreview(store.loadConfig());
  });

  // Change listener for WhatsApp provider
  var provSelect = document.getElementById('whatsappApiProvider');
  if (provSelect) {
    provSelect.addEventListener('change', function () {
      toggleWhatsappFields(this.value);
      fillCustomWebhookPayloadSample();
    });
  }

  var gwProvSelect = document.getElementById('whatsappGatewayProvider');
  if (gwProvSelect) {
    gwProvSelect.addEventListener('change', function () {
      toggleWhatsappFields(provSelect ? provSelect.value : 'custom');
    });
  }

  var ownerAlertCb = document.getElementById('whatsappSendOwnerAlert');
  if (ownerAlertCb) {
    ownerAlertCb.addEventListener('change', function () {
      var phoneBlock = document.getElementById('whatsappOwnerPhoneBlock');
      if (phoneBlock) {
        phoneBlock.hidden = !this.checked;
      }
    });
  }

  var whatsappCopyPayloadBtn = document.getElementById('whatsappCopyPayloadBtn');
  if (whatsappCopyPayloadBtn) {
    whatsappCopyPayloadBtn.addEventListener('click', function () {
      fillCustomWebhookPayloadSample();
      var area = document.getElementById('whatsappCustomPayloadSample');
      if (area) {
        copyToClipboard(area.value).then(function() {
          showToast('تم نسخ مثال الطلب إلى الحافظة');
        });
      }
    });
  }

  // Supabase Event Listeners
  var supabaseSaveSettingsBtn = document.getElementById('supabaseSaveSettingsBtn');
  var supabaseTestBtn = document.getElementById('supabaseTestBtn');
  var supabaseCopySqlBtn = document.getElementById('supabaseCopySqlBtn');

  if (supabaseSaveSettingsBtn) {
    supabaseSaveSettingsBtn.addEventListener('click', function () {
      var cfg = collectConfig();
      store.saveConfig(cfg);
      
      if (window.MkenSupabaseDb) {
        window.MkenSupabaseDb.reinit(cfg.supabase.url, cfg.supabase.key, cfg.supabase.enabled);
      }
      
      showToast('تم حفظ إعدادات الربط السحابي ومزامنتها');
      renderPanel();
    });
  }

  if (supabaseTestBtn) {
    supabaseTestBtn.addEventListener('click', function () {
      var urlInput = document.getElementById('supabaseUrlInput');
      var keyInput = document.getElementById('supabaseKeyInput');
      var url = urlInput ? urlInput.value.trim() : '';
      var key = keyInput ? keyInput.value.trim() : '';
      
      if (!url || !key) {
        showToast('يرجى إدخال الرابط والمفتاح أولاً', 'error');
        return;
      }
      
      supabaseTestBtn.disabled = true;
      supabaseTestBtn.textContent = 'جاري الفحص...';
      
      if (window.MkenSupabaseDb) {
        window.MkenSupabaseDb.testConnection(url, key)
          .then(function (res) {
            supabaseTestBtn.disabled = false;
            supabaseTestBtn.textContent = 'اختبار الاتصال';
            if (res.schemaMissing) {
              showToast('اتصال ناجح! ولكن الجداول غير مهيأة بعد. يرجى تشغيل سكريبت SQL.', 'warning');
            } else {
              showToast('اتصال ناجح! الجداول مهيأة وجاهزة للعمل.', 'success');
            }
          })
          .catch(function (err) {
            supabaseTestBtn.disabled = false;
            supabaseTestBtn.textContent = 'اختبار الاتصال';
            console.error(err);
            var detail = (err && (err.message || err.details || err.code)) || 'خطأ غير معروف في الشبكة';
            showToast('فشل الاتصال: ' + detail, 'error');
          });
      } else {
        supabaseTestBtn.disabled = false;
        supabaseTestBtn.textContent = 'اختبار الاتصال';
        showToast('مكتبة الاتصال غير متوفرة.', 'error');
      }
    });
  }

  if (supabaseCopySqlBtn) {
    supabaseCopySqlBtn.addEventListener('click', function () {
      var sqlArea = document.getElementById('supabaseSqlArea');
      if (sqlArea) {
        copyToClipboard(sqlArea.value).then(function() {
          showToast('تم نسخ سكريبت SQL إلى الحافظة بنجاح!');
        });
      }
    });
  }

  // WhatsApp Event Listeners
  var whatsappSaveSettingsBtn = document.getElementById('whatsappSaveSettingsBtn');
  var whatsappTestBtn = document.getElementById('whatsappTestBtn');

  if (whatsappSaveSettingsBtn) {
    whatsappSaveSettingsBtn.addEventListener('click', function () {
      var waProvider = document.getElementById('whatsappApiProvider');
      var waUrl = document.getElementById('whatsappApiUrl');
      var waInst = document.getElementById('whatsappApiInstanceId');
      var waToken = document.getElementById('whatsappApiToken');
      var waFrom = document.getElementById('whatsappApiFromNumber');
      var waEnabled = document.getElementById('whatsappApiEnabled');
      var provider = waProvider ? waProvider.value : 'none';
      var gwFields = getWhatsappGatewayFields();
      var validationError = validateWhatsappApiSettings(provider, {
        url: waUrl ? waUrl.value.trim() : '',
        instanceId: waInst ? waInst.value.trim() : '',
        accountSid: waInst ? waInst.value.trim() : '',
        token: waToken ? waToken.value.trim() : '',
        fromNumber: waFrom ? waFrom.value.trim() : '',
        gatewayProvider: gwFields.gatewayProvider,
        gatewayInstanceId: gwFields.gatewayInstanceId,
        gatewayToken: gwFields.gatewayToken,
        gatewayFromNumber: gwFields.gatewayFromNumber
      });
      if (waEnabled && waEnabled.checked && validationError) {
        showToast(validationError, 'error');
        return;
      }
      var cfg = collectConfig();
      store.saveConfig(cfg);
      showToast('تم حفظ إعدادات أتمتة الواتساب ومزامنتها');
      renderPanel();
    });
  }

  // Payment Event Listeners
  var paymentSaveSettingsBtn = document.getElementById('paymentSaveSettingsBtn');
  var supabaseCopyUpgradeSqlBtn = document.getElementById('supabaseCopyUpgradeSqlBtn');

  if (paymentSaveSettingsBtn) {
    paymentSaveSettingsBtn.addEventListener('click', function () {
      var cfg = collectConfig();
      store.saveConfig(cfg);
      showToast('تم حفظ إعدادات الدفع الإلكتروني ومزامنتها');
      renderPanel();
    });
  }

  if (supabaseCopyUpgradeSqlBtn) {
    supabaseCopyUpgradeSqlBtn.addEventListener('click', function () {
      var area = document.getElementById('supabaseUpgradeSqlArea');
      if (area) {
        copyToClipboard(area.value).then(function() {
          showToast('تم نسخ سكريبت ترقية الدفع إلى الحافظة بنجاح!');
        });
      }
    });
  }

  if (whatsappTestBtn) {
    whatsappTestBtn.addEventListener('click', function () {
      var urlInput = document.getElementById('whatsappApiUrl');
      var instInput = document.getElementById('whatsappApiInstanceId');
      var tokInput = document.getElementById('whatsappApiToken');
      var fromInput = document.getElementById('whatsappApiFromNumber');
      var provSelect = document.getElementById('whatsappApiProvider');
      
      var provider = provSelect ? provSelect.value : 'none';
      var gwFields = getWhatsappGatewayFields();
      var validationError = validateWhatsappApiSettings(provider, {
        url: urlInput ? urlInput.value.trim() : '',
        instanceId: instInput ? instInput.value.trim() : '',
        accountSid: instInput ? instInput.value.trim() : '',
        token: tokInput ? tokInput.value.trim() : '',
        fromNumber: fromInput ? fromInput.value.trim() : '',
        gatewayProvider: gwFields.gatewayProvider,
        gatewayInstanceId: gwFields.gatewayInstanceId,
        gatewayToken: gwFields.gatewayToken,
        gatewayFromNumber: gwFields.gatewayFromNumber
      });
      if (validationError) {
        showToast(validationError, 'error');
        return;
      }

      var ownerPhone = store.loadConfig().phone;
      if (!ownerPhone) {
        showToast('يرجى حفظ رقم الجوال الرئيسي للمنشأة أولاً في تبويب العلامة والتواصل', 'error');
        return;
      }

      whatsappTestBtn.disabled = true;
      whatsappTestBtn.textContent = 'جاري إرسال الرسالة...';

      var testConfig = {
        whatsappApi: {
          enabled: true,
          provider: provider,
          url: urlInput ? urlInput.value.trim() : '',
          instanceId: provider === 'ultramsg' && instInput ? instInput.value.trim() : '',
          accountSid: provider === 'twilio' && instInput ? instInput.value.trim() : '',
          phoneNumberId: provider === 'whatsapp_business' && instInput ? instInput.value.trim() : '',
          token: tokInput ? tokInput.value.trim() : '',
          fromNumber: fromInput ? fromInput.value.trim() : '',
          templateName: document.getElementById('whatsappApiTemplateName') ? document.getElementById('whatsappApiTemplateName').value.trim() : '',
          languageCode: document.getElementById('whatsappApiLanguageCode') ? document.getElementById('whatsappApiLanguageCode').value.trim() : 'ar'
        }
      };

      var testMsg = 'رسالة تجريبية من منصة مكِّن — تم ربط أتمتة الواتساب بنجاح! 🚀';
      
      if (window.MkenWhatsappAutomation) {
        window.MkenWhatsappAutomation.sendMessage(ownerPhone, testMsg, 'test', null, testConfig)
          .then(function (res) {
            whatsappTestBtn.disabled = false;
            whatsappTestBtn.textContent = 'اختبار الإرسال التجريبي';
            showToast('تم إرسال الرسالة التجريبية بنجاح إلى جوالك: ' + ownerPhone, 'success');
          })
          .catch(function (err) {
            whatsappTestBtn.disabled = false;
            whatsappTestBtn.textContent = 'اختبار الإرسال التجريبي';
            console.error(err);
            var detail = (err && (err.message || String(err))) || 'خطأ غير معروف';
            showToast('فشل الإرسال: ' + detail, 'error');
          });
      } else {
        whatsappTestBtn.disabled = false;
        whatsappTestBtn.textContent = 'اختبار الإرسال التجريبي';
        showToast('مكتبة الأتمتة غير محملة.', 'error');
      }
    });
  }

  function startWhatsappAutomationPolling() {
    setInterval(function () {
      if (document.hidden) return;
      var config = store.loadConfig();
      if (config.whatsappApi && config.whatsappApi.enabled && config.whatsappApi.sendReminder) {
        if (window.MkenWhatsappAutomation) {
          window.MkenWhatsappAutomation.processQueue(config);
        }
      }
    }, 60000);
  }

  // Maps live preview listeners
  var previewTriggerIds = ['mapsRadius', 'mapsLat', 'mapsLng'];
  previewTriggerIds.forEach(function (id) {
    var el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', updateAdminMapPreview);
    }
  });
  window.updateAdminMapPreview = updateAdminMapPreview;

  // Renew Subscription Listener
  var renewSubBtn = document.getElementById('renewSubBtn');
  if (renewSubBtn) {
    renewSubBtn.addEventListener('click', function () {
      var select = document.getElementById('renewMonthsSelect');
      var months = select ? parseInt(select.value, 10) : 12;
      var tenantSlug = store.getCurrentTenantSlug();
      if (!tenantSlug) {
        showToast('عذراً، يجب تسجيل الدخول كمستأجر سحابي أولاً للتجديد.', 'error');
        return;
      }
      renewSubBtn.disabled = true;
      renewSubBtn.textContent = 'جاري التجديد...';
      
      store.renewSubscription(tenantSlug, months)
        .then(function () {
          renewSubBtn.disabled = false;
          renewSubBtn.textContent = 'تجديد الآن';
          showToast('تم تجديد الاشتراك بنجاح واسترجاع الإعدادات! 🎉');
          renderPanel();
        })
        .catch(function (err) {
          renewSubBtn.disabled = false;
          renewSubBtn.textContent = 'تجديد الآن';
          console.error(err);
          showToast('فشل التجديد: ' + (err.message || String(err)), 'error');
        });
    });
  }

  var regTenantSlugInput = document.getElementById('regTenantSlug');
  if (regTenantSlugInput) {
    regTenantSlugInput.addEventListener('input', function () {
      updateTenantUrlHints(regTenantSlugInput.value.trim().toLowerCase() || 'your-slug');
    });
  }

  var saasBaseDomainInput = document.getElementById('saasBaseDomainInput');
  var saasUseSubdomainsCb = document.getElementById('saasUseSubdomains');
  [saasBaseDomainInput, saasUseSubdomainsCb].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', function () {
      updateTenantUrlHints(store.getCurrentTenantSlug() || (regTenantSlugInput && regTenantSlugInput.value.trim().toLowerCase()) || 'default');
    });
    el.addEventListener('change', function () {
      updateTenantUrlHints(store.getCurrentTenantSlug() || (regTenantSlugInput && regTenantSlugInput.value.trim().toLowerCase()) || 'default');
    });
  });

  function updateSyncIndicator() {
    var indicator = document.getElementById('syncIndicator');
    var countEl = document.getElementById('syncPendingCount');
    if (!indicator || !countEl) return;
    
    if (window.MkenSupabaseDb && typeof window.MkenSupabaseDb.getPendingSyncCount === 'function') {
      var count = window.MkenSupabaseDb.getPendingSyncCount();
      if (count > 0) {
        countEl.textContent = count;
        indicator.style.display = 'flex';
      } else {
        indicator.style.display = 'none';
      }
    } else {
      indicator.style.display = 'none';
    }
  }

  function checkRecoveryMode() {
    var hash = window.location.hash || '';
    var params = new URLSearchParams(window.location.search);
    var isRecovery = hash.indexOf('type=recovery') !== -1 || params.get('mode') === 'reset-password' || sessionStorage.getItem('mken_reset_password_mode') === '1';
    
    if (isRecovery) {
      sessionStorage.removeItem('mken_reset_password_mode');
      if (loginForm) loginForm.hidden = true;
      var resetForm = document.getElementById('resetPasswordForm');
      if (resetForm) {
        resetForm.hidden = false;
        resetForm.scrollIntoView({ behavior: 'smooth' });
      }
      var loginCardTitle = document.getElementById('loginCardTitle');
      var loginCardDesc = document.getElementById('loginCardDesc');
      if (loginCardTitle) loginCardTitle.textContent = 'تعيين كلمة المرور الجديدة';
      if (loginCardDesc) loginCardDesc.textContent = 'أدخل كلمة مرور قوية لتأمين حسابك';
      return true;
    }
    return false;
  }

  function initPasswordRecovery() {
    var linkForgotPassword = document.getElementById('linkForgotPassword');
    var linkBackToLogin = document.getElementById('linkBackToLogin');
    var forgotForm = document.getElementById('forgotPasswordForm');
    var resetForm = document.getElementById('resetPasswordForm');
    
    var loginCardTitle = document.getElementById('loginCardTitle');
    var loginCardDesc = document.getElementById('loginCardDesc');
    
    if (linkForgotPassword) {
      linkForgotPassword.addEventListener('click', function (e) {
        e.preventDefault();
        if (loginForm) loginForm.hidden = true;
        if (forgotForm) forgotForm.hidden = false;
        if (loginCardTitle) loginCardTitle.textContent = 'استعادة كلمة المرور';
        if (loginCardDesc) loginCardDesc.textContent = 'أدخل بريدك الإلكتروني لإرسال رابط الاستعادة';
      });
    }
    
    if (linkBackToLogin) {
      linkBackToLogin.addEventListener('click', function (e) {
        e.preventDefault();
        if (forgotForm) forgotForm.hidden = true;
        if (loginForm) loginForm.hidden = false;
        if (loginCardTitle) loginCardTitle.textContent = 'لوحة الإدارة';
        if (loginCardDesc) loginCardDesc.textContent = 'تحكم كامل بكل محتوى الواجهة والخدمات';
      });
    }
    
    if (forgotForm) {
      forgotForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var email = document.getElementById('forgotEmailInput').value.trim();
        var errorEl = document.getElementById('forgotError');
        var successEl = document.getElementById('forgotSuccess');
        var submitBtn = document.getElementById('forgotSubmitBtn');
        
        if (errorEl) errorEl.hidden = true;
        if (successEl) successEl.hidden = true;
        
        var db = window.MkenSupabaseDb;
        if (!db || !db.isConfigured()) {
          if (errorEl) {
            errorEl.textContent = 'يرجى تهيئة السحاب (Supabase) أولاً.';
            errorEl.hidden = false;
          }
          return;
        }
        
        var client = db.getClient();
        if (!client) {
          if (errorEl) {
            errorEl.textContent = 'فشل الاتصال بقاعدة البيانات.';
            errorEl.hidden = false;
          }
          return;
        }
        
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'جاري الإرسال...';
        }
        
        var redirectTo = window.location.origin + window.location.pathname + '?mode=reset-password';
        var authProvider = client.auth.resetPasswordForEmail ? client.auth : (client.auth.api || client.auth);
        
        authProvider.resetPasswordForEmail(email, { redirectTo: redirectTo })
          .then(function (res) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'إرسال رابط الاستعادة';
            }
            if (res && res.error) throw res.error;
            if (successEl) {
              successEl.textContent = 'تم إرسال رابط استعادة كلمة المرور بنجاح إلى بريدك الإلكتروني.';
              successEl.hidden = false;
            }
          })
          .catch(function (err) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'إرسال رابط الاستعادة';
            }
            if (errorEl) {
              errorEl.textContent = err.message || 'فشل إرسال الرابط، يرجى المحاولة لاحقاً.';
              errorEl.hidden = false;
            }
          });
      });
    }
    
    if (resetForm) {
      resetForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var password = document.getElementById('resetPasswordInput').value;
        var confirmPassword = document.getElementById('resetConfirmPasswordInput').value;
        var errorEl = document.getElementById('resetError');
        var successEl = document.getElementById('resetSuccess');
        var submitBtn = document.getElementById('resetSubmitBtn');
        
        if (errorEl) errorEl.hidden = true;
        if (successEl) successEl.hidden = true;
        
        if (password !== confirmPassword) {
          if (errorEl) {
            errorEl.textContent = 'كلمات المرور غير متطابقة.';
            errorEl.hidden = false;
          }
          return;
        }
        
        var db = window.MkenSupabaseDb;
        if (!db || !db.isConfigured()) {
          if (errorEl) {
            errorEl.textContent = 'يرجى تهيئة السحاب (Supabase) أولاً.';
            errorEl.hidden = false;
          }
          return;
        }
        
        var client = db.getClient();
        if (!client) {
          if (errorEl) {
            errorEl.textContent = 'فشل الاتصال بقاعدة البيانات.';
            errorEl.hidden = false;
          }
          return;
        }
        
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'جاري التحديث...';
        }
        
        var updateFn = client.auth.updateUser ? client.auth.updateUser.bind(client.auth) : (client.auth.update ? client.auth.update.bind(client.auth) : null);
        if (!updateFn) {
          if (errorEl) {
            errorEl.textContent = 'ميزة التحديث غير متوفرة في إصدار مكتبة الدخول.';
            errorEl.hidden = false;
          }
          return;
        }
        
        updateFn({ password: password })
          .then(function (res) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'تعيين كلمة المرور الجديدة';
            }
            if (res && res.error) throw res.error;
            if (successEl) {
              successEl.textContent = 'تم تحديث كلمة المرور بنجاح! سيتم تحويلك لتسجيل الدخول.';
              successEl.hidden = false;
            }
            setTimeout(function () {
              window.location.href = window.location.origin + window.location.pathname;
            }, 3000);
          })
          .catch(function (err) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'تعيين كلمة المرور الجديدة';
            }
            if (errorEl) {
              errorEl.textContent = err.message || 'فشل تحديث كلمة المرور.';
              errorEl.hidden = false;
            }
          });
      });
    }
  }

  window.addEventListener('mken_sync_queue_changed', updateSyncIndicator);

  if (store && typeof store.init === 'function') {
    store.init().then(function () {
      updateSyncIndicator();
      initPasswordRecovery();
      
      // Check if Supabase database is connected for SaaS features
      var db = window.MkenSupabaseDb;
      var regError = document.getElementById('registerError');
      if (regError && (!db || !db.isConfigured())) {
        regError.innerHTML = '⚠️ قاعدة بيانات Supabase غير متصلة.<br>أضف في Vercel → Environment Variables:<br><code>SUPABASE_URL</code> · <code>SUPABASE_KEY</code> · <code>SUPABASE_SERVICE_ROLE_KEY</code><br>ثم أعد النشر. (يدعم أيضاً مفاتيح <code>sb_publishable_*</code> و <code>sb_secret_*</code>)';
        regError.style.color = '#e74c3c';
        regError.style.display = 'block';
        regError.style.fontSize = '14px';
        regError.style.lineHeight = '1.5';
        regError.hidden = false;
        
        var regBtn = document.getElementById('registerSubmitBtn');
        if (regBtn) regBtn.disabled = true;
      }

      function handleInitialTab() {
        var params = new URLSearchParams(window.location.search);
        var hash = (window.location.hash || '').replace('#', '');
        var tab = params.get('tab') || hash;
        if (tab && document.querySelector('.admin-tab[data-tab="' + tab + '"]')) {
          switchTab(tab);
        }
      }

      if (checkRecoveryMode()) {
        // Keep recovery visible
      } else if (store.isAdminLoggedIn()) {
        showAdmin();
        startWhatsappAutomationPolling();
        handleInitialTab();
        if (new URLSearchParams(window.location.search).get('welcome') === 'trial') {
          showToast('مرحباً! تجربتك المجانية 14 يوماً — ابدأ بربط الزكاة وتفعيل واتساب CRM', 'success');
          if (window.history && window.history.replaceState) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }
      } else {
        var db = window.MkenSupabaseDb;
        var client = db && db.isConfigured() ? db.getClient() : null;
        if (client && client.auth && typeof client.auth.getSession === 'function') {
          client.auth.getSession().then(function (sessionRes) {
            if (sessionRes && sessionRes.data && sessionRes.data.session) {
              var user = sessionRes.data.session.user;
              var userEmail = (user && user.email) ? String(user.email).trim().toLowerCase() : '';
              var SUPER_ADMIN_EMAILS = ['admin@mken.live', 'admin@mkem.live'];
              var isSuper = SUPER_ADMIN_EMAILS.indexOf(userEmail) !== -1;
              store.setAdminLoggedIn(true);
              if (isSuper) {
                try { sessionStorage.setItem('mken_super_admin', '1'); } catch (e) {}
              }
              if (window.MkenSession && typeof window.MkenSession.setStaffAuth === 'function') {
                window.MkenSession.setStaffAuth(store.getCurrentTenantSlug() || 'default', {
                  email: userEmail,
                  role: isSuper ? 'super_admin' : 'admin',
                  isSuperAdmin: isSuper
                });
              }
              showAdmin();
              startWhatsappAutomationPolling();
              handleInitialTab();
              return;
            }
            showLogin();
            updateTenantUrlHints('your-slug');
          }).catch(function () {
            showLogin();
            updateTenantUrlHints('your-slug');
          });
        } else {
          showLogin();
          updateTenantUrlHints('your-slug');
        }
        if (new URLSearchParams(window.location.search).get('welcome') === 'trial' && loginCardDesc) {
          loginCardDesc.textContent = 'تم إنشاء حسابك! سجّل الدخول ببريدك وكلمة المرور لبدء التجربة المجانية (14 يوماً).';
        }
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      resolveFeatureEntitlements: resolveFeatureEntitlements,
      applyDynamicFeatureTabs: applyDynamicFeatureTabs
    };
  }
})();
