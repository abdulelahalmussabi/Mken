/* Mken (mken.live) shared i18n runtime for reachable static HTML surfaces.
 * Keeps cookie (mkn_lang on .mken.live), localStorage, <html lang dir>,
 * and header language switcher synchronized with the Next.js app.
 */
(function () {
  "use strict";

  var COOKIE_KEY = "mkn_lang";
  var STORAGE_KEY = "mkn_lang";
  var SUPPORTED = ["ar", "en"];

  // Core UI phrase map for operational static HTML surfaces (queue, order, track, KDS, kiosk, prints, portals)
  var AR_TO_EN = {
    "مكّن": "Mken",
    "منصة مكّن": "Mken Platform",
    "الرئيسية": "Home",
    "الطلبات": "Orders",
    "تتبع الطلب": "Track Order",
    "تتبع طلبك": "Track Your Order",
    "حالة الطلب": "Order Status",
    "رقم الطلب": "Order Number",
    "اطلب الآن": "Order Now",
    "إتمام الطلب": "Checkout",
    "تأكيد الطلب": "Confirm Order",
    "السلة": "Cart",
    "السلة فارغة": "Your cart is empty",
    "المجموع الفرعي": "Subtotal",
    "الإجمالي": "Total",
    "الإجمالي النهائي": "Grand Total",
    "ضريبة القيمة المضافة": "VAT",
    "ر.س": "SAR",
    "نظام الطابور": "Queue System",
    "احجز دورك": "Take a Ticket",
    "رقم التذكرة": "Ticket Number",
    "يُخدم الآن": "Now Serving",
    "في الانتظار": "Waiting",
    "الكاونتر": "Counter",
    "الوقت المتوقع للانتظار": "Estimated Wait",
    "شاشة المطبخ": "Kitchen Display",
    "طلبات جديدة": "New Orders",
    "قيد التحضير": "Preparing",
    "جاهز للاستلام": "Ready for Pickup",
    "مكتمل": "Completed",
    "ملغي": "Cancelled",
    "طباعة": "Print",
    "طباعة التذكرة": "Print Ticket",
    "طباعة الفاتورة": "Print Invoice",
    "فاتورة ضريبية مبسطة": "Simplified Tax Invoice",
    "إدارة الطاولات": "Table Management",
    "جهاز الخدمة الذاتية": "Self-Service Kiosk",
    "تسجيل الدخول": "Sign In",
    "تسجيل الخروج": "Sign Out",
    "حفظ": "Save",
    "إلغاء": "Cancel",
    "تحديث": "Refresh",
    "رجوع": "Back",
    "إغلاق": "Close",
    "بحث": "Search",
    "الاسم": "Name",
    "رقم الجوال": "Mobile Number",
    "البريد الإلكتروني": "Email",
    "ملاحظات": "Notes",
    "العقد الإلكتروني": "Electronic Contract",
    "بوابة التدريب": "Coaching Portal",
    "تدريب كرة القدم": "Football Coaching",
    "البوابة القانونية": "Legal Portal",
  };

  function normalize(val) {
    if (!val) return null;
    var s = String(val).trim().toLowerCase().split(/[-_]/)[0];
    return SUPPORTED.indexOf(s) !== -1 ? s : null;
  }

  function readCookie() {
    var m = document.cookie.match(/(?:^|;\s*)mkn_lang=([^;]+)/);
    return m ? normalize(decodeURIComponent(m[1])) : null;
  }

  function readStorage() {
    try {
      return normalize(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  function cookieDomain() {
    var host = (window.location.hostname || "").toLowerCase();
    if (host === "mken.live" || host.endsWith(".mken.live")) return "; Domain=.mken.live";
    return "";
  }

  function persist(locale) {
    var secure = window.location.protocol === "https:" ? "; Secure" : "";
    var domainAttr = cookieDomain();
    if (domainAttr) {
      document.cookie = COOKIE_KEY + "=; Path=/; Max-Age=0; SameSite=Lax" + secure;
    }
    document.cookie = COOKIE_KEY + "=" + locale + "; Path=/; Max-Age=31536000; SameSite=Lax" + domainAttr + secure;
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // ignore
    }
  }

  function resolveInitialLocale() {
    var params = new URLSearchParams(window.location.search);
    var q = normalize(params.get("lang"));
    if (q) {
      persist(q);
      return q;
    }
    var c = readCookie() || readStorage();
    if (c) return c;
    var nav = normalize(navigator.language || (navigator.languages && navigator.languages[0]));
    return nav || "ar";
  }

  var currentLocale = resolveInitialLocale();
  var originalTextMap = new WeakMap();
  var originalAttrMap = new WeakMap();
  var dictLoaded = false;

  function loadFullDictionary() {
    if (dictLoaded) return Promise.resolve();
    dictLoaded = true;
    return fetch("/js/mkn-i18n-dict.json", { cache: "force-cache" })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (data) {
        if (data && typeof data === "object") {
          Object.assign(AR_TO_EN, data);
        }
      })
      .catch(function () {
        // Keep core fallback map if fetch fails offline
      });
  }

  function applyDirection(locale) {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "en" ? "ltr" : "rtl";
  }

  function translateTextNodes(locale) {
    if (!document.body) return;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement) continue;
      var tag = node.parentElement.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || node.parentElement.closest("[data-mkn-lang-switcher]")) {
        continue;
      }
      if (!originalTextMap.has(node)) {
        originalTextMap.set(node, node.nodeValue);
      }
      var orig = originalTextMap.get(node);
      if (locale === "ar") {
        if (node.nodeValue !== orig) node.nodeValue = orig;
      } else {
        var trimmed = (orig || "").trim().replace(/\s+/g, " ");
        if (trimmed && AR_TO_EN[trimmed]) {
          node.nodeValue = orig.replace((orig || "").trim(), AR_TO_EN[trimmed]);
        }
      }
    }

    var els = document.body.querySelectorAll("[placeholder],[title],[aria-label]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest("[data-mkn-lang-switcher]")) continue;
      var attrs = ["placeholder", "title", "aria-label"];
      var saved = originalAttrMap.get(el) || {};
      for (var j = 0; j < attrs.length; j++) {
        var attr = attrs[j];
        if (!el.hasAttribute(attr)) continue;
        if (!(attr in saved)) saved[attr] = el.getAttribute(attr);
        var origVal = saved[attr];
        if (locale === "ar") {
          el.setAttribute(attr, origVal);
        } else {
          var key = String(origVal || "").trim().replace(/\s+/g, " ");
          if (key && AR_TO_EN[key]) el.setAttribute(attr, AR_TO_EN[key]);
        }
      }
      originalAttrMap.set(el, saved);
    }
  }

  function updateSwitcherButton(btn, locale) {
    if (!btn) return;
    btn.textContent = locale === "ar" ? "🌐 English" : "🌐 العربية";
    btn.setAttribute("aria-label", locale === "ar" ? "Switch language to English" : "تغيير اللغة إلى العربية");
  }

  function setLocale(next) {
    var loc = normalize(next) || "ar";
    currentLocale = loc;
    persist(loc);
    applyDirection(loc);
    loadFullDictionary().then(function () {
      translateTextNodes(loc);
    });
    var btn = document.querySelector("[data-testid='language-switcher']");
    updateSwitcherButton(btn, loc);
    window.dispatchEvent(new CustomEvent("mkn:locale-change", { detail: { locale: loc } }));
  }

  function mountSwitcher() {
    if (document.querySelector("[data-testid='language-switcher']")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-testid", "language-switcher");
    btn.setAttribute("data-mkn-lang-switcher", "true");
    btn.style.cssText =
      "display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:9999px;" +
      "border:1px solid rgba(148,163,184,0.35);background:rgba(15,23,42,0.85);color:#f8fafc;" +
      "font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;z-index:9999;";
    updateSwitcherButton(btn, currentLocale);
    btn.addEventListener("click", function () {
      setLocale(currentLocale === "ar" ? "en" : "ar");
    });

    var header = document.querySelector("header, .header, .topbar, nav");
    if (header) {
      header.appendChild(btn);
    } else if (document.body) {
      btn.style.position = "fixed";
      btn.style.top = "12px";
      btn.style.insetInlineEnd = "12px";
      document.body.appendChild(btn);
    }
  }

  applyDirection(currentLocale);

  function init() {
    mountSwitcher();
    if (currentLocale !== "ar") {
      loadFullDictionary().then(function () {
        translateTextNodes(currentLocale);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.MknI18n = {
    getLocale: function () { return currentLocale; },
    setLocale: setLocale,
  };
})();
