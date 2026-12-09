const PLUS_CODE_RE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/i;
const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670]/g;
const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const LATIN_SCRIPT_RE = /[A-Za-z]/;

function normalizePhoneDigits(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.indexOf('00966') === 0) digits = digits.slice(2);
  if (digits.indexOf('966') === 0) return digits;
  if (digits.indexOf('0') === 0) return '966' + digits.slice(1);
  if (digits.length === 9) return '966' + digits;
  return digits;
}

function formatPhoneDisplay(digits) {
  const d = normalizePhoneDigits(digits);
  if (!d) return '';
  if (d.indexOf('966') === 0 && d.length >= 12) {
    const local = d.slice(3);
    return '+966 ' + local.slice(0, 2) + ' ' + local.slice(2, 5) + ' ' + local.slice(5);
  }
  return '+' + d;
}

function normalizeUrl(url) {
  if (!url) return '';
  let u = String(url).trim().toLowerCase();
  u = u.replace(/^https?:\/\//, '').replace(/^www\./, '');
  if (u.endsWith('/')) u = u.slice(0, -1);
  return u;
}

function normalizeText(value) {
  return String(value || '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function splitNameSegments(value) {
  return String(value || '')
    .split(/[|/\-–—()]+/)
    .map(function (part) { return normalizeText(part); })
    .filter(function (part) { return part.length >= 2; });
}

function hasBothScripts(value) {
  const str = String(value || '');
  return ARABIC_SCRIPT_RE.test(str) && LATIN_SCRIPT_RE.test(str);
}

/**
 * Compares business names, supporting Arabic/English bilingual variants
 * (e.g. "مقهى رواء" matching "مقهى رواء | Rewa Cafe" or site.nameEn matching English GBP title).
 */
function namesMatch(siteName, gbpName, altNames) {
  const na = normalizeText(siteName);
  const nb = normalizeText(gbpName);
  if (!na || !nb) return false;
  if (na === nb) return true;

  const altList = Array.isArray(altNames)
    ? altNames.map(normalizeText).filter(Boolean)
    : [];
  if (altList.indexOf(nb) !== -1) return true;

  const gbpSegments = splitNameSegments(gbpName);
  const siteSegments = splitNameSegments(siteName).concat(altList);

  if (hasBothScripts(gbpName) || hasBothScripts(siteName) || altList.length > 0) {
    for (let i = 0; i < siteSegments.length; i++) {
      if (gbpSegments.indexOf(siteSegments[i]) !== -1 || siteSegments[i] === nb) {
        return true;
      }
    }
    for (let j = 0; j < gbpSegments.length; j++) {
      if (gbpSegments[j] === na) return true;
    }
  }

  return false;
}

/**
 * Detects Plus Code-only addresses such as "9MX7+7MG" or "9MX7+7MG، الرياض، السعودية".
 */
function isPlusCodeAddress(address) {
  const trimmed = String(address || '').trim();
  if (!trimmed || !PLUS_CODE_RE.test(trimmed)) return false;

  const segments = trimmed
    .split(/[,،\-\n—]+/)
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  if (!segments.length) return false;

  const firstWithoutCode = segments[0].replace(PLUS_CODE_RE, '').trim();
  if (!firstWithoutCode) {
    const rest = segments.slice(1).join(' ').trim();
    if (!rest) return true;
    const strippedRest = rest
      .replace(/\b\d{4,6}\b/g, '')
      .replace(/(?:السعودية|المملكة العربية السعودية|saudi arabia|ksa)/gi, '')
      .replace(
        /(?:الرياض|جدة|مكة|مكة المكرمة|المدينة|المدينة المنورة|الدمام|الخبر|الظهران|الطائف|أبها|تبوك|بريدة|حائل|نجران|جازان|ينبع|الجبيل|riyadh|jeddah|makkah|mecca|madinah|medina|dammam|khobar|dhahran|taif|abha|tabuk)/gi,
        ''
      )
      .replace(/[\s,،.\-—]/g, '');
    return strippedRest.length === 0;
  }

  return false;
}

function normalizeAddressLine(value) {
  return normalizeText(value)
    .replace(/[,،.\-—/]+/g, ' ')
    .replace(/\b(?:شارع|طريق|حي|ش|st|street|rd|road|ave|avenue|dist|district)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function addressesMatch(siteAddress, gbpAddress) {
  if (isPlusCodeAddress(gbpAddress)) return false;
  const na = normalizeAddressLine(siteAddress);
  const nb = normalizeAddressLine(gbpAddress);
  if (!na || !nb) return false;
  if (na === nb || nb.indexOf(na) !== -1 || na.indexOf(nb) !== -1) return true;

  const tokensA = na.split(' ').filter(function (t) { return t.length >= 2; });
  const tokensB = nb.split(' ').filter(function (t) { return t.length >= 2; });
  if (!tokensA.length || !tokensB.length) return false;
  const setB = new Set(tokensB);
  const overlap = tokensA.filter(function (t) { return setB.has(t); }).length;
  return overlap / Math.min(tokensA.length, tokensB.length) >= 0.6;
}

function formatGbpAddress(storefrontAddress) {
  if (!storefrontAddress) return '';
  const parts = [];
  if (Array.isArray(storefrontAddress.addressLines) && storefrontAddress.addressLines.length) {
    parts.push(storefrontAddress.addressLines.join('، '));
  }
  if (storefrontAddress.locality) parts.push(storefrontAddress.locality);
  if (storefrontAddress.administrativeArea) parts.push(storefrontAddress.administrativeArea);
  if (storefrontAddress.postalCode) parts.push(storefrontAddress.postalCode);
  return parts.join(' — ');
}

const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAY_NAME_TO_NUM = {
  SUNDAY: 0,
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
};

function normalizeDayIndex(day) {
  if (typeof day === 'number' && day >= 0 && day <= 6) return day;
  const key = String(day || '').trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(DAY_NAME_TO_NUM, key) ? DAY_NAME_TO_NUM[key] : null;
}

function formatTimeOfDay(timeObj) {
  if (!timeObj) return '';
  const h = String(timeObj.hours != null ? timeObj.hours : 0).padStart(2, '0');
  const m = String(timeObj.minutes != null ? timeObj.minutes : 0).padStart(2, '0');
  return h + ':' + m;
}

function parseClockMinutes(value) {
  const str = String(value || '').trim();
  const match = str.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) return null;
  if (hours === 24 && minutes === 0) return 1440;
  if (hours > 23) return null;
  return hours * 60 + minutes;
}

function periodTimeMinutes(timeObj) {
  if (!timeObj || timeObj.hours == null || !Number.isFinite(Number(timeObj.hours))) return null;
  const hours = Number(timeObj.hours);
  const minutes = Number(timeObj.minutes || 0);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 59) return null;
  if (hours === 24 && minutes === 0) return 1440;
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

function isSite24Hours(site, startMin, endMin) {
  if (site && site.is24Hours === true) return true;
  if (/24\s*\/\s*7|24\s*(?:hours|ساعة|ساعه)/i.test(String(site && site.hoursStart || ''))) return true;
  if (startMin === 0 && (endMin === 1440 || endMin === 0 || endMin >= 1435)) return true;
  return false;
}

function isGbpPeriod24Hours(period) {
  if (!period) return false;
  const open = periodTimeMinutes(period.openTime);
  if (open !== 0) return false;
  if (!period.closeTime) return true;
  const close = periodTimeMinutes(period.closeTime);
  if (close === 1440 || close >= 1435) return true;
  if (close === 0) {
    const openDay = normalizeDayIndex(period.openDay);
    const closeDay = normalizeDayIndex(period.closeDay);
    return closeDay == null || closeDay === openDay || closeDay === (openDay + 1) % 7;
  }
  return false;
}

/**
 * Compares site working hours against ALL periods in GBP regularHours,
 * handling overnight wrap-around (e.g. 16:00–02:00) and 24-hour days.
 */
function checkHoursMatch(site, regularHours) {
  const periods = regularHours && Array.isArray(regularHours.periods) ? regularHours.periods : [];
  if (!periods.length) return false;

  const startMin = parseClockMinutes(site && site.hoursStart);
  const endMin = parseClockMinutes(site && site.hoursEnd);
  const site24h = isSite24Hours(site, startMin, endMin);

  if (!site24h && (startMin == null || endMin == null)) return false;

  const tol = 15;
  const siteWraps = !site24h && endMin <= startMin;
  const siteEndAdj = siteWraps ? endMin + 1440 : endMin;

  return periods.every(function (period) {
    const period24h = isGbpPeriod24Hours(period);
    if (period24h || site24h) {
      return period24h && site24h;
    }

    const open = periodTimeMinutes(period.openTime);
    const close = periodTimeMinutes(period.closeTime);
    if (open == null || close == null) return false;

    const openDay = normalizeDayIndex(period.openDay);
    const closeDay = normalizeDayIndex(period.closeDay);
    const gbpWraps = close <= open || (openDay != null && closeDay != null && closeDay !== openDay);
    const closeAdj = gbpWraps ? close + 1440 : close;

    if (!siteWraps && !gbpWraps) {
      return open + tol >= startMin && closeAdj - tol <= siteEndAdj;
    }
    if (!siteWraps && gbpWraps) {
      return false;
    }
    if (siteWraps && gbpWraps) {
      return open + tol >= startMin && closeAdj - tol <= siteEndAdj;
    }
    // siteWraps && !gbpWraps: period may lie in the evening segment or early-morning segment
    const inEvening = open + tol >= startMin && closeAdj - tol <= siteEndAdj;
    const inEarlyMorning = open + 1440 + tol >= startMin && closeAdj + 1440 - tol <= siteEndAdj;
    return inEvening || inEarlyMorning;
  });
}

function formatGbpHours(regularHours) {
  if (!regularHours || !Array.isArray(regularHours.periods) || !regularHours.periods.length) {
    return '';
  }
  const summaries = regularHours.periods.slice(0, 3).map(function (period) {
    const dayIdx = normalizeDayIndex(period.openDay);
    const day = dayIdx != null ? DAY_NAMES[dayIdx] : ('يوم ' + period.openDay);
    if (isGbpPeriod24Hours(period)) {
      return day + ' 24 ساعة';
    }
    const open = formatTimeOfDay(period.openTime);
    const close = formatTimeOfDay(period.closeTime);
    return day + ' ' + open + '–' + close;
  });
  let text = summaries.join(' | ');
  if (regularHours.periods.length > 3) {
    text += ' …(+' + (regularHours.periods.length - 3) + ' فترات)';
  }
  return text;
}

function formatSiteHours(site) {
  if (site && site.is24Hours === true) return '24 ساعة (حسب إعدادات الحجز)';
  const start = (site && site.hoursStart) || '';
  const end = (site && site.hoursEnd) || '';
  if (!start && !end) return '';
  if (start && end) return start + ' – ' + end + ' (حسب إعدادات الحجز)';
  return start || end;
}

function compareField(id, label, siteRaw, gbpRaw, compareFn, hint) {
  const siteValue = siteRaw != null ? String(siteRaw).trim() : '';
  const gbpValue = gbpRaw != null ? String(gbpRaw).trim() : '';

  let status;
  if (!siteValue && !gbpValue) {
    status = 'missing_both';
  } else if (!siteValue) {
    status = 'missing_site';
  } else if (!gbpValue) {
    status = 'missing_gbp';
  } else if (compareFn(siteValue, gbpValue)) {
    status = 'match';
  } else {
    status = 'mismatch';
  }

  return {
    id: id,
    label: label,
    siteValue: siteValue || '—',
    gbpValue: gbpValue || '—',
    status: status,
    hint: hint || '',
  };
}

function buildNapAuditReport(site, gbpLocation) {
  const safeSite = site || {};
  const gbp = gbpLocation || {};
  const siteName = safeSite.name || '';
  const siteAltNames = [safeSite.nameEn, safeSite.altName].filter(Boolean);
  const sitePhone = formatPhoneDisplay(safeSite.phone || '');
  const siteWebsite = safeSite.website || '';
  const siteCity = safeSite.city || '';
  const siteAddress = safeSite.address || safeSite.addressLine || '';
  const siteHours = formatSiteHours(safeSite);

  const gbpName = gbp.title || '';
  const gbpPhone = formatPhoneDisplay(
    (gbp.phoneNumbers && (gbp.phoneNumbers.primaryPhone || gbp.phoneNumbers.primary_phone)) || ''
  );
  const gbpWebsite = gbp.websiteUri || '';
  const gbpAddress = formatGbpAddress(gbp.storefrontAddress);
  const gbpAddressLines =
    gbp.storefrontAddress && Array.isArray(gbp.storefrontAddress.addressLines)
      ? gbp.storefrontAddress.addressLines.join('، ')
      : '';
  const gbpCity = (gbp.storefrontAddress && gbp.storefrontAddress.locality) || gbpAddress;
  const gbpHours = formatGbpHours(gbp.regularHours);
  const gbpCategory =
    (gbp.primaryCategory && (gbp.primaryCategory.displayName || gbp.primaryCategory.name)) || '';

  const plusCodeFlagged = isPlusCodeAddress(gbpAddressLines || gbpAddress);

  const hoursStatus = !siteHours && !gbpHours
    ? 'missing_both'
    : !siteHours
      ? 'missing_site'
      : !gbpHours
        ? 'missing_gbp'
        : checkHoursMatch(safeSite, gbp.regularHours)
          ? 'match'
          : 'mismatch';

  const addressItem = compareField(
    'address',
    'سطر العنوان (Address Line)',
    siteAddress,
    gbpAddressLines || gbpAddress,
    function (a, b) { return addressesMatch(a, b); },
    plusCodeFlagged
      ? 'تحذير: العنوان على جوجل يعتمد على رمز Plus Code فقط — أضف اسم الشارع والحي بوضوح.'
      : 'طابق اسم الشارع والحي بين مكّن وجوجل بيزنس.'
  );
  if (plusCodeFlagged) {
    addressItem.plusCodeWarning = true;
    if (addressItem.status === 'match') {
      addressItem.status = 'mismatch';
    }
  }

  const items = [
    compareField(
      'name',
      'اسم المنشأة (Name)',
      siteName,
      gbpName,
      function (a, b) { return namesMatch(a, b, siteAltNames); },
      'تأكد أن اسم العلامة في مكّن يطابق الاسم الرسمي على جوجل.'
    ),
    compareField(
      'phone',
      'الهاتف (Phone)',
      sitePhone,
      gbpPhone,
      function (a, b) { return normalizePhoneDigits(a) === normalizePhoneDigits(b); },
      'حدّث رقم الجوال في تبويب «العلامة والتواصل» أو على جوجل بيزنس.'
    ),
    compareField(
      'website',
      'الموقع الإلكتروني (Website)',
      siteWebsite,
      gbpWebsite,
      function (a, b) { return normalizeUrl(a) === normalizeUrl(b); },
      'استخدم زر «تحديث رابط الموقع» لمزامنة رابط mken تلقائياً.'
    ),
    compareField(
      'city',
      'المدينة / النطاق (City)',
      siteCity,
      gbpCity,
      function (a, b) {
        const na = normalizeText(a);
        const nb = normalizeText(b);
        return na === nb || (na && nb.indexOf(na) !== -1) || (nb && na.indexOf(nb) !== -1);
      },
      'راجع المدينة في «خرائط جوجل ونطاق الخدمة» ومطابقة العنوان على GBP.'
    ),
    addressItem,
    {
      id: 'hours',
      label: 'ساعات العمل (Hours)',
      siteValue: siteHours || '—',
      gbpValue: gbpHours || '—',
      status: hoursStatus,
      hint:
        hoursStatus === 'match'
          ? 'ساعات الحجز في مكّن متوافقة مع جميع فترات الدوام على جوجل.'
          : 'توجد فترة دوام على جوجل لا تطابق ساعات الحجز في مكّن (بما في ذلك الدوام الليلي أو 24 ساعة).',
    },
  ];

  if (gbpCategory) {
    items.push({
      id: 'category',
      label: 'التصنيف الأساسي (Category)',
      siteValue: '—',
      gbpValue: gbpCategory,
      status: 'info',
      hint: 'للمراجعة فقط — لا يُقارن مع mken.',
    });
  }

  const scored = items.filter(function (item) {
    return item.status !== 'info' && item.status !== 'missing_both';
  });
  const matched = scored.filter(function (item) { return item.status === 'match'; }).length;
  const mismatches = scored.filter(function (item) { return item.status === 'mismatch'; }).length;
  const missing = scored.filter(function (item) {
    return item.status === 'missing_site' || item.status === 'missing_gbp';
  }).length;

  return {
    items: items,
    summary: {
      total: scored.length,
      matched: matched,
      mismatches: mismatches,
      missing: missing,
      scorePercent: scored.length ? Math.round((matched / scored.length) * 100) : 0,
      overall:
        mismatches === 0 && missing === 0 && matched === scored.length
          ? 'excellent'
          : mismatches === 0
            ? 'good'
            : mismatches <= 1
              ? 'fair'
              : 'poor',
    },
    gbpAddressFull: gbpAddress,
    plusCodeWarning: plusCodeFlagged,
  };
}

function formatPhoneForGbp(phone) {
  const d = normalizePhoneDigits(phone);
  return d ? '+' + d : '';
}

function planNapSync(site, gbpLocation, options) {
  const report = buildNapAuditReport(site, gbpLocation);
  const patchBody = {};
  const updated = [];
  const skipped = [];
  const includeName = Boolean(options && options.includeName);
  const fieldLabels = {
    website: 'الموقع الإلكتروني',
    phone: 'الهاتف',
    name: 'اسم المنشأة',
    city: 'المدينة / العنوان',
    address: 'سطر العنوان',
    hours: 'ساعات العمل',
  };

  function itemById(id) {
    return report.items.find(function (i) { return i.id === id; });
  }

  function trySync(id, applyFn) {
    const item = itemById(id);
    if (!item) return;
    if (item.status === 'match') {
      skipped.push({ field: id, label: fieldLabels[id], reason: 'already_match' });
      return;
    }
    if (item.status === 'missing_site') {
      skipped.push({ field: id, label: fieldLabels[id], reason: 'missing_on_site' });
      return;
    }
    applyFn(item);
  }

  trySync('website', function () {
    if (!site.website) return;
    patchBody.websiteUri = String(site.website).trim();
    updated.push({ field: 'website', label: fieldLabels.website, value: patchBody.websiteUri });
  });

  trySync('phone', function () {
    const formatted = formatPhoneForGbp(site.phone);
    if (!formatted) return;
    patchBody.phoneNumbers = { primaryPhone: formatted };
    updated.push({ field: 'phone', label: fieldLabels.phone, value: formatPhoneDisplay(site.phone) });
  });

  trySync('name', function () {
    if (!includeName) {
      skipped.push({ field: 'name', label: fieldLabels.name, reason: 'name_protected' });
      return;
    }
    if (!site.name) return;
    patchBody.title = String(site.name).trim();
    updated.push({ field: 'name', label: fieldLabels.name, value: patchBody.title });
  });

  ['city', 'address', 'hours'].forEach(function (id) {
    const item = itemById(id);
    if (item && item.status !== 'match' && item.status !== 'missing_both') {
      skipped.push({ field: id, label: fieldLabels[id], reason: 'manual_only' });
    }
  });

  const updateMask = Object.keys(patchBody).join(',');
  return { report: report, patchBody: patchBody, updateMask: updateMask, updated: updated, skipped: skipped };
}

module.exports = {
  normalizePhoneDigits,
  normalizeUrl,
  normalizeText,
  namesMatch,
  isPlusCodeAddress,
  addressesMatch,
  checkHoursMatch,
  formatGbpAddress,
  formatGbpHours,
  formatSiteHours,
  formatPhoneForGbp,
  formatPhoneDisplay,
  buildNapAuditReport,
  planNapSync,
};
