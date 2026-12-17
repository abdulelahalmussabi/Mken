/**
 * منصة مكّن (mken.live) — وحدة التحكم بشاشة إعداد وتجهيز الطلبات (Kitchen Display System - KDS v2)
 * - شريط علوي ملوّن لأرقام الطلبات مع سقف متحرك (Rolling Cap) لآخر 3 طلبات ممرَّرة باللون الرمادي
 * - حفظ فوري لحالات التحضير والتمرير والتراجع على الخادم دون ارتداد عند التحديث التالي
 * - استطلاع متسلسل محمي (In-Flight Guarded Sequential Polling) يمنع تكدّس الطلبات
 * - معالجة لطيفة لغياب المنشأة أو النطاق الرئيسي (www.mken.live/kitchen-display)
 */
(function (root, factory) {
  'use strict';
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MkenKitchenDisplay = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_GRAY_PASSED_ORDERS = 3;
  var DEFAULT_POLL_INTERVAL_MS = 4000;
  var DEFAULT_POLL_TIMEOUT_MS = 10000;

  // إعدادات التنبيه اللوني الزمني للمطبخ (بالدقائق)
  var ALERT_THRESHOLDS = {
    WARNING_MINUTES: 7,   // أصفر
    URGENT_MINUTES: 15    // أحمر وميض
  };

  var activeOrders = [];
  var passedOrders = [];
  var checkedItemsMap = {};
  var pendingMutations = {};
  var ticketMutationQueues = {};
  var mutationSeqCounter = 0;
  var previousActiveKeySet = {};
  var hasCompletedFirstSync = false;

  var tenantSlug = '';
  var branchId = 'default';
  var soundEnabled = true;
  var staffAuthenticated = false;
  var connectionError = null;

  var pollInFlightPromise = null;
  var pollAbortController = null;
  var pollTimerId = null;
  var pollRunning = false;
  var pollGeneration = 0;

  function getFetchFn() {
    if (typeof fetch === 'function') return fetch;
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') return globalThis.fetch;
    return null;
  }

  function orderKey(orderOrId) {
    if (!orderOrId) return '';
    if (typeof orderOrId === 'string' || typeof orderOrId === 'number') return String(orderOrId);
    return String(orderOrId.id || orderOrId.ticket_number || '');
  }

  function deriveSectionCode(ticket, queueMeta) {
    var candidates = [
      ticket && ticket.queue_prefix,
      queueMeta && queueMeta.prefix,
      queueMeta && queueMeta.code,
      ticket && ticket.queue_id,
      queueMeta && queueMeta.id
    ];
    for (var i = 0; i < candidates.length; i++) {
      var val = String(candidates[i] || '').trim().toUpperCase();
      if (val === 'F' || val === 'T' || val === 'D' || val === 'K') return val;
    }
    var tNum = String((ticket && ticket.ticket_number) || '').trim().toUpperCase();
    var m = /^([A-Z])-/.exec(tNum);
    if (m && (m[1] === 'F' || m[1] === 'T' || m[1] === 'D' || m[1] === 'K')) return m[1];
    if (ticket && (ticket.table_number || (ticket.payload && ticket.payload.table_number))) return 'T';
    var svc = String((ticket && (ticket.service_type || (ticket.payload && ticket.payload.service_type))) || '').toLowerCase();
    if (svc === 'delivery' || svc === 'delivery_pickup') return 'D';
    return 'F';
  }

  function normalizeItems(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    var out = [];
    for (var i = 0; i < rawItems.length; i++) {
      var it = rawItems[i];
      if (!it || typeof it !== 'object') continue;
      var qty = parseInt(it.qty != null ? it.qty : it.quantity, 10);
      if (!Number.isFinite(qty) || qty < 1) qty = 1;
      out.push({
        name: String(it.name || it.title || 'صنف').trim() || 'صنف',
        qty: qty,
        category: String(it.category || it.type || '').trim(),
        notes: it.notes ? String(it.notes).trim() : ''
      });
    }
    return out;
  }

  function normalizeOrder(t, queueMeta) {
    var payload = (t && t.payload && typeof t.payload === 'object') ? t.payload : {};
    var items = normalizeItems((t && (t.items || t.order_summary)) || payload.items || []);
    var tableNumber = (t && t.table_number != null && t.table_number !== '')
      ? String(t.table_number)
      : (payload.table_number != null && payload.table_number !== '' ? String(payload.table_number) : '');
    var serviceType = String(
      (t && t.service_type) || payload.service_type || (tableNumber ? 'dine_in' : 'takeaway')
    ).toLowerCase();
    var notes = String((t && t.notes != null ? t.notes : payload.notes) || '').trim();
    if (notes === 'المسار الأساسي النشط' || notes === 'تذكرة يدوية صادرة من الاستقبال') notes = '';
    var isPassed = Boolean(
      t && (t.status === 'completed' || t.kds_status === 'passed' || t.kds_status === 'ready')
    );
    var inPrep = !isPassed && Boolean(t && (t.in_prep || payload.in_prep || t.kds_status === 'preparing'));
    var section = deriveSectionCode(t, queueMeta);
    var passedAt = isPassed
      ? ((t && (t.kds_passed_at || t.passed_at || t.service_completed_at)) || new Date().toISOString())
      : null;

    return {
      id: (t && t.id) || (t && t.ticket_number) || '',
      ticket_number: (t && t.ticket_number) || '',
      queue_id: (t && t.queue_id) || (queueMeta && queueMeta.id) || section,
      queue_prefix: (t && t.queue_prefix) || (queueMeta && (queueMeta.prefix || queueMeta.code)) || section,
      queue_name: (t && t.queue_name) || (queueMeta && queueMeta.name) || '',
      section: section,
      customer_name: (t && t.customer_name) || '',
      phone: (t && (t.customer_phone || t.phone)) || '',
      first_arrived_at: (t && (t.first_arrived_at || t.booked_at)) || new Date().toISOString(),
      status: isPassed ? 'completed' : ((t && t.status) || 'waiting'),
      kds_status: isPassed ? 'passed' : (inPrep ? 'preparing' : 'new'),
      in_prep: inPrep,
      kds_prep_started_at: (t && t.kds_prep_started_at) || null,
      kds_passed_at: passedAt,
      passed_at: passedAt,
      passed_seq: Number(t && (t.passed_seq || t.kds_passed_seq)) || 0,
      table_number: tableNumber || null,
      service_type: serviceType,
      notes: notes,
      items: items
    };
  }

  /**
   * تشغيل نغمة تنبيه المطبخ عند دخول طلب جديد
   */
  function playKitchenChime() {
    if (!soundEnabled || typeof window === 'undefined') return;
    try {
      var AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      var ctx = new AudioContext();
      var now = ctx.currentTime;

      var osc = ctx.createOscillator();
      var gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.15);

      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.6);
    } catch (e) {
      // Audio not permitted without user interaction
    }
  }

  /**
   * حساب الدقائق المنقضية منذ إنشاء الطلب
   */
  function calculateElapsedMinutes(arrivedAtIso, nowMs) {
    if (!arrivedAtIso) return 0;
    var arrivedMs = new Date(arrivedAtIso).getTime();
    if (!Number.isFinite(arrivedMs)) return 0;
    var refNow = typeof nowMs === 'number' ? nowMs : Date.now();
    return Math.max(0, Math.floor((refNow - arrivedMs) / 60000));
  }

  /**
   * تنسيق العداد الزمني (دقائق:ثواني للطلبات السريعة أو دقائق)
   */
  function formatElapsedTimer(arrivedAtIso, nowMs) {
    if (!arrivedAtIso) return '00:00';
    var arrivedMs = new Date(arrivedAtIso).getTime();
    if (!Number.isFinite(arrivedMs)) return '00:00';
    var refNow = typeof nowMs === 'number' ? nowMs : Date.now();
    var totalSec = Math.max(0, Math.floor((refNow - arrivedMs) / 1000));
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    if (mins >= 60) {
      var hrs = Math.floor(mins / 60);
      var remMins = mins % 60;
      return String(hrs) + ':' + String(remMins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    }
    return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
  }

  /**
   * تحديد الحالة اللونية للطلب بناءً على وقت الانتظار
   */
  function getUrgencyLevel(elapsedMinutes) {
    if (elapsedMinutes >= ALERT_THRESHOLDS.URGENT_MINUTES) {
      return 'urgent';
    }
    if (elapsedMinutes >= ALERT_THRESHOLDS.WARNING_MINUTES) {
      return 'warning';
    }
    return 'normal';
  }

  /**
   * تحديد فئة اللون لرقاقة رقم الطلب في الشريط العلوي
   * - الطلبات الممرَّرة/المكتملة: رمادي (gray)
   * - الطلبات النشطة: ألوان مميزة حسب الاستعجال وحالة التحضير (new / preparing / warning / urgent)
   */
  function getStripChipColor(order, nowMs) {
    if (!order) return 'new';
    if (order.status === 'completed' || order.kds_status === 'passed' || order.kds_status === 'ready') {
      return 'gray';
    }
    var elapsed = calculateElapsedMinutes(order.first_arrived_at, nowMs);
    var urgency = getUrgencyLevel(elapsed);
    if (urgency === 'urgent') return 'urgent';
    if (urgency === 'warning') return 'warning';
    if (order.in_prep || order.kds_status === 'preparing') return 'preparing';
    return 'new';
  }

  /**
   * فلترة التذاكر الخاصة بالمطبخ (تُظهر طلبات المطاعم بأي بادئة ما لم تُستبعد صراحةً أو كانت مشروبات بحتة)
   */
  var FOOD_CATEGORIES = ['food', 'meal', 'kitchen', 'sandwich', 'grill', 'bakery', 'dessert', 'main', 'appetizer', 'طعام', 'وجبات', 'مطبخ', 'مشويات', 'مخبوزات', 'ساندوتش', 'فطائر', 'صاج'];
  var DRINK_ONLY_CATEGORIES = ['drink', 'drinks', 'beverage', 'beverages', 'coffee', 'tea', 'juice', 'barista', 'مشروب', 'مشروبات', 'قهوة', 'عصير'];

  function isKitchenOrder(ticket, queueMeta) {
    if (!ticket) return false;
    if (ticket.kds_excluded === true || ticket.show_on_kds === false) return false;
    if (queueMeta && (queueMeta.kds_excluded === true || queueMeta.show_on_kds === false)) return false;

    var q = String(ticket.queue_id || (queueMeta && queueMeta.id) || '').trim().toUpperCase();
    var prefix = String(ticket.queue_prefix || ticket.queue_code || (queueMeta && (queueMeta.prefix || queueMeta.code)) || '').trim().toUpperCase();
    if (['F', 'T', 'D', 'K'].indexOf(q) !== -1 || ['F', 'T', 'D', 'K'].indexOf(prefix) !== -1) return true;
    if (queueMeta && (queueMeta.is_kitchen === true || queueMeta.show_on_kds === true)) return true;

    var tNum = String(ticket.ticket_number || '').trim().toUpperCase();
    if (/^[FTDK]-\d+/.test(tNum)) return true;

    if (ticket.table_number || (ticket.payload && ticket.payload.table_number)) return true;
    if (ticket.kds_status === 'preparing' || ticket.kds_status === 'passed') return true;

    // فحص بنود الطلب: إن وُجد أي صنف طعام أو صنف غير مصنّف كمشروب بحت يُعرض على شاشة المطبخ
    var items = ticket.order_summary || (ticket.payload && ticket.payload.items) || ticket.items || [];
    if (Array.isArray(items) && items.length > 0) {
      var hasFoodItem = false;
      var allDrinkOnly = true;
      for (var i = 0; i < items.length; i++) {
        var cat = String((items[i] && (items[i].category || items[i].type)) || '').trim().toLowerCase();
        if (FOOD_CATEGORIES.indexOf(cat) !== -1) {
          hasFoodItem = true;
        }
        if (!cat || DRINK_ONLY_CATEGORIES.indexOf(cat) === -1) {
          allDrinkOnly = false;
        }
      }
      if (hasFoodItem) return true;
      if (allDrinkOnly) return false;
      return true;
    }

    // طابور قهوة/بار بحت بدون أصناف طعام لا يُعرض افتراضياً على شاشة المطبخ
    if (q === 'C' || prefix === 'C' || q === 'BAR' || prefix === 'BAR') {
      return false;
    }

    // باقي مسارات المطاعم (مثل A أو S في ساج) تُعرض على شاشة المطبخ ما لم تُستبعد
    return true;
  }

  /**
   * تطبيق السقف المتحرك (Rolling 3-Order Gray Cap) للطلبات الممرَّرة في الشريط العلوي
   * يُبقي فقط أحدث 3 طلبات تم تمريرها باللون الرمادي؛ وعند تمرير الطلب الرابع يختفي أقدمها تلقائياً.
   */
  function applyPassedOrdersCap(list, maxCount) {
    var limit = typeof maxCount === 'number' && maxCount >= 0 ? maxCount : MAX_GRAY_PASSED_ORDERS;
    if (!Array.isArray(list) || limit === 0) return [];

    var byKey = {};
    var unique = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item) continue;
      var k = orderKey(item);
      if (!k) continue;
      var existing = byKey[k];
      if (!existing) {
        byKey[k] = item;
        unique.push(item);
      } else {
        var existingMs = Date.parse(existing.passed_at || existing.kds_passed_at || '') || 0;
        var itemMs = Date.parse(item.passed_at || item.kds_passed_at || '') || 0;
        var existingSeq = Number(existing.passed_seq) || 0;
        var itemSeq = Number(item.passed_seq) || 0;
        if (itemMs > existingMs || (itemMs === existingMs && itemSeq > existingSeq)) {
          byKey[k] = item;
          var idx = unique.indexOf(existing);
          if (idx !== -1) unique[idx] = item;
        }
      }
    }

    unique.sort(function (a, b) {
      var msA = Date.parse(a.passed_at || a.kds_passed_at || '') || 0;
      var msB = Date.parse(b.passed_at || b.kds_passed_at || '') || 0;
      if (msB !== msA) return msB - msA;
      return (Number(b.passed_seq) || 0) - (Number(a.passed_seq) || 0);
    });

    return unique.slice(0, limit);
  }

  /**
   * استخلاص سياق المنشأة من رابط الصفحة للتعامل السليم مع النطاق الرئيسي (www.mken.live/kitchen-display)
   */
  function resolveTenantContext(locationObj) {
    var loc = locationObj || (typeof window !== 'undefined' ? window.location : null);
    if (!loc) {
      return { slug: tenantSlug || null, isApex: !tenantSlug, source: tenantSlug ? 'explicit' : 'missing' };
    }
    var host = String(loc.hostname || '').trim().toLowerCase();
    var search = String(loc.search || '');
    var queryTenant = '';
    try {
      var sp = new URLSearchParams(search);
      queryTenant = String(sp.get('tenant') || '').trim().toLowerCase();
      if (queryTenant === 'default') queryTenant = '';
    } catch (e) {}

    var skip = { www: 1, admin: 1, mken: 1, license: 1, licenses: 1, api: 1 };
    if (host === 'rewa.care' || host === 'www.rewa.care') {
      return { slug: 'rewa', isApex: false, source: 'custom_domain', host: host };
    }
    if (host.endsWith('.mken.live')) {
      var parts = host.slice(0, -'.mken.live'.length).split('.').filter(Boolean);
      var head = parts[0] === 'www' && parts.length > 1 ? parts[1] : parts[0];
      if (head && !skip[head]) {
        return { slug: head, isApex: false, source: 'subdomain', host: host };
      }
    }
    if (host.endsWith('.localhost')) {
      var localParts = host.slice(0, -'.localhost'.length).split('.').filter(Boolean);
      var localHead = localParts[localParts.length - 1] || '';
      if (localHead && !skip[localHead]) {
        return { slug: localHead, isApex: false, source: 'subdomain', host: host };
      }
    }

    var isApexHost = (
      !host ||
      host === 'mken.live' ||
      host === 'www.mken.live' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.vercel.app')
    );

    if (!isApexHost) {
      return { slug: null, isApex: false, source: 'custom_host', queryHint: queryTenant || null, host: host };
    }

    // Never trust ?tenant= query parameter as authoritative tenant identity on apex hosts;
    // the authenticated server session (returned in kds-board.tenant) is the source of truth.
    return {
      slug: null,
      isApex: true,
      source: 'apex',
      queryHint: queryTenant || null,
      host: host
    };
  }

  function buildTenantKdsUrl(rawSlug, locationObj) {
    var clean = String(rawSlug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(clean)) return null;
    var loc = locationObj || (typeof window !== 'undefined' ? window.location : null);
    var host = loc ? String(loc.hostname || '').toLowerCase() : '';
    var port = loc && loc.port ? ':' + loc.port : '';
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')) {
      var proto = (loc && loc.protocol) || 'http:';
      return proto + '//' + clean + '.localhost' + port + '/kitchen-display';
    }
    return 'https://' + clean + '.mken.live/kitchen-display';
  }

  /**
   * جلسة موظف ظاهرة للصفحة أو مصدّقة من الخادم عبر الكوكي HttpOnly.
   */
  function readStaffNotifyHeaders() {
    var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    var hasAuth = Boolean(staffAuthenticated);
    try {
      if (typeof window !== 'undefined' && window.MkenSession && typeof window.MkenSession.getAuthHeaders === 'function') {
        var authH = window.MkenSession.getAuthHeaders(tenantSlug) || {};
        if (authH.Authorization) {
          headers.Authorization = authH.Authorization;
          hasAuth = true;
        }
      }
    } catch (e) {}
    try {
      var store = typeof sessionStorage !== 'undefined' ? sessionStorage : null;
      var staffTok = store ? store.getItem('mkn_queue_staff_token') : '';
      if (staffTok) {
        headers['x-queue-staff-token'] = staffTok;
        hasAuth = true;
      }
    } catch (e2) {}
    try {
      if (typeof document !== 'undefined' && document.cookie && document.cookie.indexOf('mkn_admin_session=') !== -1) {
        hasAuth = true;
      }
    } catch (e3) {}
    return hasAuth ? headers : null;
  }

  function buildRequestHeaders() {
    var authHeaders = readStaffNotifyHeaders();
    if (authHeaders) return authHeaders;
    return { 'Content-Type': 'application/json', 'Accept': 'application/json' };
  }

  /**
   * دمج استجابة الخادم في حالة الشاشة مع حماية الطفرات الجارية (pendingMutations)
   * وتطبيق السقف المتحرك لآخر 3 طلبات رمادية.
   */
  function applyBoardPayload(data) {
    if (!data || !data.ok || !Array.isArray(data.queues)) {
      return { activeOrders: activeOrders.slice(), passedOrders: passedOrders.slice(), hasNewOrders: false };
    }

    var gatheredActive = [];
    var gatheredPassed = [];
    var activeSeen = {};

    data.queues.forEach(function (q) {
      if (Array.isArray(q.waitingTickets)) {
        q.waitingTickets.forEach(function (t) {
          var enriched = Object.assign({ queue_prefix: q.prefix || q.code || '', queue_name: q.name || '' }, t);
          if (isKitchenOrder(enriched, q)) {
            var norm = normalizeOrder(enriched, q);
            var k = orderKey(norm);
            if (k && !activeSeen[k]) {
              activeSeen[k] = true;
              gatheredActive.push(norm);
            }
          }
        });
      }
      if (Array.isArray(q.passedTickets)) {
        q.passedTickets.forEach(function (t) {
          var enriched = Object.assign({ queue_prefix: q.prefix || q.code || '', queue_name: q.name || '' }, t);
          if (isKitchenOrder(enriched, q)) {
            gatheredPassed.push(normalizeOrder(enriched, q));
          }
        });
      }
    });

    if (Array.isArray(data.passedTickets)) {
      data.passedTickets.forEach(function (t) {
        if (isKitchenOrder(t, null)) {
          gatheredPassed.push(normalizeOrder(t, null));
        }
      });
    }

    // حماية الطلبات التي لها عملية تمرير أو إرجاع قيد التنفيذ الآن حتى لا يعكس الاستطلاع حالتها مؤقتاً
    var finalActive = gatheredActive.filter(function (o) {
      var pend = pendingMutations[orderKey(o)];
      if (pend && pend.target === 'passed') return false;
      return true;
    });

    var finalActiveKeys = {};
    finalActive.forEach(function (o) { finalActiveKeys[orderKey(o)] = o; });

    Object.keys(pendingMutations).forEach(function (k) {
      var pend = pendingMutations[k];
      if (!pend) return;
      if (pend.target === 'preparing' && pend.snapshot && !finalActiveKeys[k]) {
        finalActive.push(pend.snapshot);
        finalActiveKeys[k] = pend.snapshot;
      } else if (pend.target === 'in_prep' && finalActiveKeys[k]) {
        finalActiveKeys[k].in_prep = true;
        finalActiveKeys[k].kds_status = 'preparing';
      }
    });

    var finalPassed = gatheredPassed.filter(function (o) {
      var k = orderKey(o);
      if (finalActiveKeys[k]) return false;
      var pend = pendingMutations[k];
      if (pend && pend.target === 'preparing') return false;
      return true;
    });

    Object.keys(pendingMutations).forEach(function (k) {
      var pend = pendingMutations[k];
      if (pend && pend.target === 'passed' && pend.snapshot) {
        finalPassed.push(pend.snapshot);
      }
    });

    // ترتيب النشطة من الأقدم إلى الأحدث (FIFO) لسهولة قراءة المطبخ
    finalActive.sort(function (a, b) {
      return (Date.parse(a.first_arrived_at || '') || 0) - (Date.parse(b.first_arrived_at || '') || 0);
    });

    var cappedPassed = applyPassedOrdersCap(finalPassed, MAX_GRAY_PASSED_ORDERS);

    // رصد دخول طلبات جديدة فعلياً لتشغيل التنبيه الصوتي
    var hasNewOrders = false;
    var nextKeySet = {};
    for (var i = 0; i < finalActive.length; i++) {
      var key = orderKey(finalActive[i]);
      nextKeySet[key] = true;
      if (hasCompletedFirstSync && !previousActiveKeySet[key]) {
        var wasRestored = pendingMutations[key] && pendingMutations[key].target === 'preparing';
        if (!wasRestored) hasNewOrders = true;
      }
    }

    if (hasNewOrders) {
      playKitchenChime();
    }

    activeOrders = finalActive;
    passedOrders = cappedPassed;
    previousActiveKeySet = nextKeySet;
    hasCompletedFirstSync = true;

    // تنظيف خريطة البنود المنجزة للطلبات التي لم تعد معروضة
    var liveKeys = {};
    activeOrders.forEach(function (o) { liveKeys[orderKey(o)] = true; });
    passedOrders.forEach(function (o) { liveKeys[orderKey(o)] = true; });
    Object.keys(checkedItemsMap).forEach(function (k) {
      if (!liveKeys[k]) delete checkedItemsMap[k];
    });

    return {
      activeOrders: activeOrders.slice(),
      passedOrders: passedOrders.slice(),
      hasNewOrders: hasNewOrders
    };
  }

  /**
   * جلب الطلبات النشطة والممرَّرة للمطبخ من الخادم مع حماية التداخل ومهلة AbortController وتجاهل الردود المتأخرة
   */
  function fetchActiveKitchenOrders(slug, branch, timeoutMs) {
    if (slug) tenantSlug = slug;
    if (branch) branchId = branch;

    if (pollInFlightPromise) {
      return pollInFlightPromise;
    }

    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({
        ok: false,
        code: 'NO_FETCH',
        activeOrders: activeOrders.slice(),
        passedOrders: passedOrders.slice()
      });
    }

    var url = '/api/v1/queue?action=kds-board';
    if (branchId && branchId !== 'default') {
      url += '&branchId=' + encodeURIComponent(branchId);
    }

    var pollStartMutationSeq = mutationSeqCounter;
    var effectiveTimeoutMs = typeof timeoutMs === 'number' && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_POLL_TIMEOUT_MS;
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timeoutId = null;
    var timedOut = false;

    if (controller) {
      pollAbortController = controller;
      timeoutId = setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (e) {}
      }, effectiveTimeoutMs);
    }

    function clearPollTimeout() {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (pollAbortController === controller) {
        pollAbortController = null;
      }
    }

    var currentPromise = Promise.resolve()
      .then(function () {
        var fetchOpts = {
          method: 'GET',
          credentials: 'same-origin',
          headers: buildRequestHeaders()
        };
        if (controller) fetchOpts.signal = controller.signal;
        return fetchFn(url, fetchOpts);
      })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          return { status: r.status, ok: r.ok, data: data || {} };
        });
      })
      .then(function (res) {
        clearPollTimeout();
        if (!res.ok) {
          var code = (res.data && res.data.code) || (
            res.status === 401 ? 'AUTH_REQUIRED' :
            (res.status === 403 ? 'FORBIDDEN' :
            (res.status === 400 ? 'TENANT_REQUIRED' : 'HTTP_ERROR'))
          );
          var msg = (res.data && res.data.error) || (res.status === 403 ? 'لا تملك صلاحية عرض شاشة المطبخ.' : 'تعذر الاتصال بشاشة المطبخ.');
          if (res.status === 401 || code === 'AUTH_REQUIRED' || code === 'SESSION_STALE') {
            staffAuthenticated = false;
          }
          connectionError = { code: code, status: res.status, message: msg };
          return {
            ok: false,
            code: code,
            status: res.status,
            error: msg,
            stopPolling: code === 'TENANT_REQUIRED' || code === 'AUTH_REQUIRED' || code === 'SESSION_STALE' || code === 'FORBIDDEN' || code === 'TENANT_MISMATCH' || res.status === 401 || res.status === 403,
            activeOrders: activeOrders.slice(),
            passedOrders: passedOrders.slice()
          };
        }

        staffAuthenticated = true;
        connectionError = null;
        if (res.data && typeof res.data.tenant === 'string' && res.data.tenant.trim()) {
          tenantSlug = res.data.tenant.trim().toLowerCase();
        }

        // Ignore stale poll payloads that started before a newer local mutation
        if (pollStartMutationSeq !== mutationSeqCounter) {
          return {
            ok: true,
            stale: true,
            tenant: tenantSlug || null,
            activeOrders: activeOrders.slice(),
            passedOrders: passedOrders.slice(),
            hasNewOrders: false,
            settings: res.data.settings || null
          };
        }

        var applied = applyBoardPayload(res.data);
        return {
          ok: true,
          tenant: tenantSlug || null,
          activeOrders: applied.activeOrders,
          passedOrders: applied.passedOrders,
          hasNewOrders: applied.hasNewOrders,
          settings: res.data.settings || null
        };
      })
      .catch(function (err) {
        clearPollTimeout();
        var isAbort = timedOut || (err && err.name === 'AbortError');
        var code = isAbort ? 'TIMEOUT' : 'NETWORK_ERROR';
        var message = isAbort
          ? 'انتهت مهلة الاتصال بشاشة المطبخ.'
          : ((err && err.message) || 'تعذر الاتصال بالخادم');
        connectionError = { code: code, status: 0, message: message };
        console.warn('[KDS Fetch Warning]', message);
        return {
          ok: false,
          code: code,
          error: message,
          stopPolling: false,
          activeOrders: activeOrders.slice(),
          passedOrders: passedOrders.slice()
        };
      })
      .finally(function () {
        clearPollTimeout();
        if (pollInFlightPromise === currentPromise) {
          pollInFlightPromise = null;
        }
      });

    pollInFlightPromise = currentPromise;
    return currentPromise;
  }

  /**
   * بدء الاستطلاع المتسلسل المحمي (لا يجدول الطلب التالي إلا بعد اكتمال الطلب الحالي، ويمنع تعدد المؤقتات)
   */
  function startSequentialPolling(options) {
    stopSequentialPolling();
    var opts = options || {};
    var intervalMs = typeof opts.intervalMs === 'number' && opts.intervalMs >= 250
      ? opts.intervalMs
      : DEFAULT_POLL_INTERVAL_MS;
    var timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_POLL_TIMEOUT_MS;
    var onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : null;
    var onError = typeof opts.onError === 'function' ? opts.onError : null;
    var gen = ++pollGeneration;
    var activeCyclePromise = null;
    var cycleSeq = 0;
    pollRunning = true;

    function clearPendingTimer() {
      if (pollTimerId) {
        clearTimeout(pollTimerId);
        pollTimerId = null;
      }
    }

    function runCycle() {
      if (!pollRunning || gen !== pollGeneration) return Promise.resolve(null);
      if (activeCyclePromise) return activeCyclePromise;
      clearPendingTimer();
      var myCycleSeq = ++cycleSeq;
      var p = fetchActiveKitchenOrders(opts.slug, opts.branch, timeoutMs).then(function (result) {
        if (activeCyclePromise === p) activeCyclePromise = null;
        if (!pollRunning || gen !== pollGeneration || myCycleSeq !== cycleSeq) return result;
        if (result && result.ok) {
          if (onUpdate) onUpdate(result);
        } else if (onError) {
          onError(result);
        }
        if (result && result.stopPolling) {
          pollRunning = false;
          clearPendingTimer();
          return result;
        }
        clearPendingTimer();
        pollTimerId = setTimeout(function () {
          pollTimerId = null;
          runCycle();
        }, intervalMs);
        return result;
      }, function (err) {
        if (activeCyclePromise === p) activeCyclePromise = null;
        throw err;
      });
      activeCyclePromise = p;
      return p;
    }

    runCycle();

    return {
      stop: function () {
        activeCyclePromise = null;
        stopSequentialPolling();
      },
      triggerNow: function () {
        if (activeCyclePromise) {
          return activeCyclePromise;
        }
        clearPendingTimer();
        if (!pollRunning) {
          pollRunning = true;
          gen = ++pollGeneration;
        }
        return runCycle();
      },
      isRunning: function () { return pollRunning; },
      isInFlight: function () { return Boolean(pollInFlightPromise); }
    };
  }

  function stopSequentialPolling() {
    pollRunning = false;
    pollGeneration += 1;
    if (pollTimerId) {
      clearTimeout(pollTimerId);
      pollTimerId = null;
    }
    if (pollAbortController) {
      try { pollAbortController.abort(); } catch (e) {}
      pollAbortController = null;
    }
  }

  /**
   * تسجيل دخول موظف المطبخ بالرمز السري PIN (يُنشئ كوكي HttpOnly آمن)
   */
  function staffLogin(pin, identifier) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, error: 'Fetch unavailable' });
    }
    var payload = { pin: String(pin || '').trim() };
    if (identifier) payload.identifier = String(identifier).trim();
    return fetchFn('/api/v1/queue?action=staff-login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (!r.ok || !data.ok) {
            return {
              ok: false,
              status: r.status,
              code: data.code || 'LOGIN_FAILED',
              error: data.error || 'رمز الدخول غير صحيح.'
            };
          }
          staffAuthenticated = true;
          connectionError = null;
          return { ok: true, user: data.user || null };
        });
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || 'تعذر تسجيل الدخول.' };
      });
  }

  /**
   * استدعاء نقطة حفظ حالة KDS على الخادم (تحضير / تمرير / إرجاع)
   */
  function persistKdsStatus(body, headers) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, code: 'NO_FETCH', error: 'Fetch unavailable' });
    }
    return fetchFn('/api/v1/queue?action=kds-update-status', {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: JSON.stringify(body)
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (!r.ok || !data.ok) {
            if (r.status === 401) staffAuthenticated = false;
            return {
              ok: false,
              status: r.status,
              code: (data && data.code) || (r.status === 401 ? 'AUTH_REQUIRED' : 'UPDATE_FAILED'),
              error: (data && data.error) || 'تعذر حفظ حالة الطلب على الخادم.'
            };
          }
          return {
            ok: true,
            transition: data.transition,
            ticket: data.ticket || null,
            whatsappNotified: Boolean(data.whatsapp_notified)
          };
        });
      })
      .catch(function (err) {
        return { ok: false, code: 'NETWORK_ERROR', error: (err && err.message) || 'خطأ في الاتصال بالخادم.' };
      });
  }

  function sortActiveOrdersInPlace() {
    activeOrders.sort(function (a, b) {
      return (Date.parse(a.first_arrived_at || '') || 0) - (Date.parse(b.first_arrived_at || '') || 0);
    });
  }

  /**
   * تسلسل الطفرات لكل تذكرة على حدة لمنع سباقات Pass/Undo ووصول الطلبات بترتيب معكوس للخادم
   */
  function enqueueTicketMutation(key, taskFn) {
    var prev = ticketMutationQueues[key] || Promise.resolve();
    var next = prev.catch(function () {}).then(taskFn);
    ticketMutationQueues[key] = next;
    next.finally(function () {
      if (ticketMutationQueues[key] === next) {
        delete ticketMutationQueues[key];
      }
    });
    return next;
  }

  function isTicketMutating(ticketIdOrNum) {
    var k = orderKey(ticketIdOrNum);
    return Boolean(k && (ticketMutationQueues[k] || pendingMutations[k]));
  }

  /**
   * تمييز الطلب بأنه قيد التحضير (In Preparation) وحفظه على الخادم
   */
  function markOrderInPrep(ticketIdOrNum) {
    var order = activeOrders.find(function (o) {
      return o.id === ticketIdOrNum || o.ticket_number === ticketIdOrNum;
    });
    if (!order) {
      return Promise.resolve({ ok: false, error: 'الطلب غير موجود.' });
    }
    var prevTicketState = {
      in_prep: Boolean(order.in_prep),
      kds_status: order.kds_status,
      kds_prep_started_at: order.kds_prep_started_at || null
    };
    order.in_prep = true;
    order.kds_status = 'preparing';
    order.kds_prep_started_at = order.kds_prep_started_at || new Date().toISOString();

    var headers = readStaffNotifyHeaders();
    if (!headers) {
      return Promise.resolve({ ok: true, localOnly: true, order: order });
    }

    var key = orderKey(order);
    var mutId = ++mutationSeqCounter;
    var reqBody = {
      ticketId: order.id,
      ticketNumber: order.ticket_number,
      status: 'preparing'
    };
    pendingMutations[key] = { id: mutId, target: 'in_prep', snapshot: Object.assign({}, order) };

    return enqueueTicketMutation(key, function () {
      return persistKdsStatus(reqBody, headers).then(function (res) {
        var isCurrent = Boolean(pendingMutations[key] && pendingMutations[key].id === mutId);
        if (!isCurrent) {
          return res.ok ? { ok: true, superseded: true, order: order } : res;
        }
        delete pendingMutations[key];
        var liveOrder = activeOrders.find(function (o) { return orderKey(o) === key; });
        if (!res.ok) {
          if (liveOrder) {
            liveOrder.in_prep = prevTicketState.in_prep;
            liveOrder.kds_status = prevTicketState.kds_status;
            liveOrder.kds_prep_started_at = prevTicketState.kds_prep_started_at;
          }
          return res;
        }
        if (res.ticket && liveOrder) {
          var norm = normalizeOrder(res.ticket, null);
          Object.assign(liveOrder, norm);
        }
        return { ok: true, order: liveOrder || order };
      });
    });
  }

  /**
   * تمرير الطلب / تمييزه كجاهز للتسليم مع الحفظ على الخادم وإدارة سقف الـ 3 طلبات الرمادية.
   * إشعار واتساب يُرسل من الخادم مباشرةً داخل kds-update-status دون استدعاء client-side.
   * بدون جلسة موظف يُرجع AUTH_REQUIRED ولا يرسل طلباً غير مصرح به.
   */
  function markOrderReady(ticketId, ticketNumber, phone, tableNumber) {
    var headers = readStaffNotifyHeaders();
    if (!headers) {
      console.warn('[KDS] Pass order skipped: staff session required');
      return Promise.resolve({
        ok: false,
        skipped: true,
        code: 'AUTH_REQUIRED',
        error: 'تمرير الطلب يتطلب جلسة موظف. لم يُرسل الطلب.'
      });
    }

    var existingIndex = activeOrders.findIndex(function (o) {
      return (ticketId && o.id === ticketId) || (ticketNumber && o.ticket_number === ticketNumber);
    });
    var existingOrder = existingIndex !== -1 ? Object.assign({}, activeOrders[existingIndex]) : null;
    var prevPassedKeys = passedOrders.map(orderKey);

    var maxExistingPassedMs = passedOrders.reduce(function (m, o) {
      var t = Date.parse((o && (o.passed_at || o.kds_passed_at)) || '') || 0;
      return t > m ? t : m;
    }, 0);
    var nowIso = new Date(Math.max(Date.now(), maxExistingPassedMs + 1)).toISOString();
    var passedSnapshot = Object.assign(
      existingOrder ? Object.assign({}, existingOrder) : {
        id: ticketId || ticketNumber,
        ticket_number: ticketNumber || ticketId,
        queue_id: 'F',
        section: 'F',
        customer_name: '',
        phone: phone || '',
        table_number: tableNumber || null,
        service_type: tableNumber ? 'dine_in' : 'takeaway',
        first_arrived_at: nowIso,
        items: [],
        notes: ''
      },
      {
        status: 'completed',
        kds_status: 'passed',
        in_prep: false,
        kds_passed_at: nowIso,
        passed_at: nowIso,
        passed_seq: 0
      }
    );

    var key = orderKey(passedSnapshot);
    var beforePassedByKey = {};
    passedOrders.forEach(function (o) { beforePassedByKey[orderKey(o)] = o; });

    activeOrders = activeOrders.filter(function (o) {
      return orderKey(o) !== key && o.id !== passedSnapshot.id && o.ticket_number !== passedSnapshot.ticket_number;
    });
    passedOrders = applyPassedOrdersCap([passedSnapshot].concat(passedOrders), MAX_GRAY_PASSED_ORDERS);

    // Track single order evicted by this optimistic pass so per-ticket rollback can restore it if needed
    var nextPassedKeySet = {};
    passedOrders.forEach(function (o) { nextPassedKeySet[orderKey(o)] = true; });
    var evictedByThisPass = null;
    for (var pIdx = 0; pIdx < prevPassedKeys.length; pIdx++) {
      var pk = prevPassedKeys[pIdx];
      if (pk !== key && !nextPassedKeySet[pk] && beforePassedByKey[pk]) {
        evictedByThisPass = Object.assign({}, beforePassedByKey[pk]);
        break;
      }
    }

    var mutId = ++mutationSeqCounter;
    pendingMutations[key] = { id: mutId, target: 'passed', snapshot: passedSnapshot };

    return enqueueTicketMutation(key, function () {
      return persistKdsStatus({
        ticketId: passedSnapshot.id,
        ticketNumber: passedSnapshot.ticket_number,
        status: 'passed'
      }, headers).then(function (persistRes) {
        var isCurrent = Boolean(pendingMutations[key] && pendingMutations[key].id === mutId);
        if (!isCurrent) {
          // A newer mutation for this ticket (e.g. Undo) has superseded this Pass response
          return persistRes.ok
            ? {
              ok: true,
              superseded: true,
              order: passedSnapshot,
              passedOrders: passedOrders.slice(),
              activeOrders: activeOrders.slice(),
              whatsappNotified: Boolean(persistRes.whatsappNotified)
            }
            : persistRes;
        }

        delete pendingMutations[key];
        if (!persistRes.ok) {
          // Per-ticket rollback ONLY — never clobber other tickets' successful mutations
          passedOrders = passedOrders.filter(function (o) { return orderKey(o) !== key; });
          if (existingOrder && !activeOrders.some(function (o) { return orderKey(o) === key; })) {
            activeOrders.push(existingOrder);
            sortActiveOrdersInPlace();
          }
          if (evictedByThisPass) {
            var evKey = orderKey(evictedByThisPass);
            if (
              !pendingMutations[evKey] &&
              !activeOrders.some(function (o) { return orderKey(o) === evKey; }) &&
              !passedOrders.some(function (o) { return orderKey(o) === evKey; })
            ) {
              passedOrders = applyPassedOrdersCap(passedOrders.concat([evictedByThisPass]), MAX_GRAY_PASSED_ORDERS);
            }
          }
          return persistRes;
        }

        if (persistRes.ticket) {
          var serverPassed = normalizeOrder(persistRes.ticket, null);
          passedSnapshot = serverPassed;
          passedOrders = applyPassedOrdersCap(
            [serverPassed].concat(passedOrders.filter(function (o) { return orderKey(o) !== key; })),
            MAX_GRAY_PASSED_ORDERS
          );
        }

        return {
          ok: true,
          order: passedSnapshot,
          passedOrders: passedOrders.slice(),
          activeOrders: activeOrders.slice(),
          whatsappNotified: Boolean(persistRes.whatsappNotified)
        };
      });
    });
  }

  /**
   * إرجاع طلب ممرَّر (رمادي) إلى التحضير مع حفظ التراجع على الخادم بتسلسل آمن لكل تذكرة
   */
  function restoreOrderToPrep(ticketId, ticketNumber) {
    var headers = readStaffNotifyHeaders();
    if (!headers) {
      return Promise.resolve({
        ok: false,
        skipped: true,
        code: 'AUTH_REQUIRED',
        error: 'إرجاع الطلب يتطلب جلسة موظف.'
      });
    }

    var target = passedOrders.find(function (o) {
      return (ticketId && o.id === ticketId) || (ticketNumber && o.ticket_number === ticketNumber);
    });
    if (!target) {
      return Promise.resolve({ ok: false, code: 'NOT_FOUND', error: 'الطلب غير موجود في قائمة الطلبات الممرَّرة.' });
    }

    var prevPassedOrder = Object.assign({}, target);
    var restored = Object.assign({}, target, {
      status: 'waiting',
      kds_status: 'preparing',
      in_prep: true,
      kds_passed_at: null,
      passed_at: null,
      passed_seq: 0,
      kds_prep_started_at: target.kds_prep_started_at || new Date().toISOString()
    });

    var key = orderKey(restored);
    passedOrders = passedOrders.filter(function (o) { return orderKey(o) !== key; });
    activeOrders = activeOrders.filter(function (o) { return orderKey(o) !== key; }).concat([restored]);
    sortActiveOrdersInPlace();

    var mutId = ++mutationSeqCounter;
    pendingMutations[key] = { id: mutId, target: 'preparing', snapshot: restored };

    return enqueueTicketMutation(key, function () {
      return persistKdsStatus({
        ticketId: restored.id,
        ticketNumber: restored.ticket_number,
        status: 'preparing',
        restore: true
      }, headers).then(function (res) {
        var isCurrent = Boolean(pendingMutations[key] && pendingMutations[key].id === mutId);
        if (!isCurrent) {
          return res.ok
            ? {
              ok: true,
              superseded: true,
              order: restored,
              activeOrders: activeOrders.slice(),
              passedOrders: passedOrders.slice()
            }
            : res;
        }

        delete pendingMutations[key];
        if (!res.ok) {
          // Per-ticket rollback ONLY — never restore a stale whole-board snapshot
          activeOrders = activeOrders.filter(function (o) { return orderKey(o) !== key; });
          if (!passedOrders.some(function (o) { return orderKey(o) === key; })) {
            passedOrders = applyPassedOrdersCap([prevPassedOrder].concat(passedOrders), MAX_GRAY_PASSED_ORDERS);
          }
          return res;
        }
        if (res.ticket) {
          var serverRestored = normalizeOrder(res.ticket, null);
          activeOrders = activeOrders.map(function (o) {
            return orderKey(o) === key ? serverRestored : o;
          });
          restored = serverRestored;
        }
        return {
          ok: true,
          order: restored,
          activeOrders: activeOrders.slice(),
          passedOrders: passedOrders.slice()
        };
      });
    });
  }

  /**
   * إرجاع بيانات الشريط العلوي: الطلبات النشطة الملوّنة + آخر 3 طلبات ممرَّرة رمادية فقط
   */
  function getTopStripItems(nowMs) {
    var activeChips = activeOrders.map(function (order) {
      return {
        key: orderKey(order),
        id: order.id,
        ticket_number: order.ticket_number,
        section: order.section,
        color: getStripChipColor(order, nowMs),
        isPassed: false,
        in_prep: Boolean(order.in_prep),
        elapsedMinutes: calculateElapsedMinutes(order.first_arrived_at, nowMs),
        order: order
      };
    });

    var grayChips = applyPassedOrdersCap(passedOrders, MAX_GRAY_PASSED_ORDERS).map(function (order) {
      return {
        key: orderKey(order),
        id: order.id,
        ticket_number: order.ticket_number,
        section: order.section,
        color: 'gray',
        isPassed: true,
        passed_at: order.passed_at || order.kds_passed_at,
        order: order
      };
    });

    return {
      active: activeChips,
      passed: grayChips
    };
  }

  function toggleItemDone(orderIdOrNum, itemIdx) {
    var k = String(orderIdOrNum || '');
    if (!k) return false;
    if (!checkedItemsMap[k]) checkedItemsMap[k] = {};
    var next = !checkedItemsMap[k][itemIdx];
    if (next) checkedItemsMap[k][itemIdx] = true;
    else delete checkedItemsMap[k][itemIdx];
    return next;
  }

  function isItemDone(orderIdOrNum, itemIdx) {
    var k = String(orderIdOrNum || '');
    return Boolean(checkedItemsMap[k] && checkedItemsMap[k][itemIdx]);
  }

  function findPassedOrder(orderIdOrNum) {
    var k = String(orderIdOrNum || '');
    return passedOrders.find(function (o) {
      return orderKey(o) === k || o.id === k || o.ticket_number === k;
    }) || null;
  }

  function resetState() {
    stopSequentialPolling();
    activeOrders = [];
    passedOrders = [];
    checkedItemsMap = {};
    pendingMutations = {};
    ticketMutationQueues = {};
    mutationSeqCounter = 0;
    previousActiveKeySet = {};
    hasCompletedFirstSync = false;
    tenantSlug = '';
    staffAuthenticated = false;
    connectionError = null;
    pollInFlightPromise = null;
    pollAbortController = null;
  }

  function seedStateForTests(state) {
    var s = state || {};
    if (Array.isArray(s.activeOrders)) {
      activeOrders = s.activeOrders.map(function (o) { return normalizeOrder(o, null); });
      previousActiveKeySet = {};
      activeOrders.forEach(function (o) { previousActiveKeySet[orderKey(o)] = true; });
    }
    if (Array.isArray(s.passedOrders)) {
      passedOrders = applyPassedOrdersCap(
        s.passedOrders.map(function (o) {
          return normalizeOrder(Object.assign({ status: 'completed', kds_status: 'passed' }, o), null);
        }),
        MAX_GRAY_PASSED_ORDERS
      );
    }
    if (typeof s.staffAuthenticated === 'boolean') {
      staffAuthenticated = s.staffAuthenticated;
    }
    hasCompletedFirstSync = true;
  }

  return {
    fetchActiveKitchenOrders: fetchActiveKitchenOrders,
    startSequentialPolling: startSequentialPolling,
    stopSequentialPolling: stopSequentialPolling,
    isPollInFlight: function () { return Boolean(pollInFlightPromise); },
    isTicketMutating: isTicketMutating,
    staffLogin: staffLogin,
    calculateElapsedMinutes: calculateElapsedMinutes,
    formatElapsedTimer: formatElapsedTimer,
    getUrgencyLevel: getUrgencyLevel,
    getStripChipColor: getStripChipColor,
    isKitchenOrder: isKitchenOrder,
    applyPassedOrdersCap: applyPassedOrdersCap,
    applyBoardPayload: applyBoardPayload,
    getTopStripItems: getTopStripItems,
    markOrderInPrep: markOrderInPrep,
    markOrderReady: markOrderReady,
    passOrder: markOrderReady,
    restoreOrderToPrep: restoreOrderToPrep,
    findPassedOrder: findPassedOrder,
    toggleItemDone: toggleItemDone,
    isItemDone: isItemDone,
    resolveTenantContext: resolveTenantContext,
    buildTenantKdsUrl: buildTenantKdsUrl,
    getTenantSlug: function () { return tenantSlug; },
    playKitchenChime: playKitchenChime,
    setSoundEnabled: function (val) { soundEnabled = !!val; },
    isSoundEnabled: function () { return soundEnabled; },
    setStaffAuthenticated: function (val) { staffAuthenticated = !!val; },
    isStaffAuthenticated: function () { return staffAuthenticated; },
    getConnectionError: function () { return connectionError; },
    getActiveOrders: function () { return activeOrders.slice(); },
    getPassedOrders: function () { return passedOrders.slice(); },
    orderKey: orderKey,
    normalizeOrder: normalizeOrder,
    resetState: resetState,
    seedStateForTests: seedStateForTests,
    ALERT_THRESHOLDS: ALERT_THRESHOLDS,
    MAX_GRAY_PASSED_ORDERS: MAX_GRAY_PASSED_ORDERS,
    DEFAULT_POLL_INTERVAL_MS: DEFAULT_POLL_INTERVAL_MS,
    DEFAULT_POLL_TIMEOUT_MS: DEFAULT_POLL_TIMEOUT_MS
  };
});
