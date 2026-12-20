'use strict';

/**
 * منصة مكّن (mken.live) — نظام إشعارات واتساب لطابور الانتظار والطلبات
 * POST /api/v1/queue/notify-whatsapp
 */

const { createClient } = require('@supabase/supabase-js');
const sbEnv = require('../_lib/supabase-env');
const { handleCors } = require('../_lib/cors');
const queueGuard = require('../_lib/queue-guard');
const { decryptTenantSecret } = require('../_lib/tenant-secrets');

const ACTIVE_TICKET_STATUSES = new Set([
  'waiting',
  'called',
  'in_service',
  'bumped',
  'on_hold',
  'sync_watch'
]);
const WHATSAPP_TICKET_CAP = 3;

/**
 * Build localized WhatsApp message text for queue events (Arabic default, English supported).
 */
function buildMessageContent(eventType, data) {
  data = data || {};
  const isEn = String(data.locale || data.lang || '').trim().toLowerCase().startsWith('en');
  const ticketNumber = data.ticket_number || data.ticketNumber || 'A-001';
  const queueName = data.queue_name || data.queueName || (isEn ? 'Service' : 'الخدمة');
  const customerName = data.customer_name || data.customerName || (isEn ? 'Valued Customer' : 'عميلنا العزيز');
  const total = data.total
    ? isEn
      ? `SAR ${Number(data.total).toFixed(2)}`
      : `${Number(data.total).toFixed(2)} ر.س`
    : '';
  const etaMinutes = data.eta_minutes || data.eta || '5';
  const counterName =
    data.counter_name ||
    data.counterName ||
    (data.counter_number
      ? isEn
        ? `Counter ${data.counter_number}`
        : `كاونتر ${data.counter_number}`
      : isEn
        ? 'Service Counter'
        : 'كاونتر الخدمة');
  const sessionUrl = data.session_url || `https://mken.live/q/${ticketNumber}`;

  let title = '';
  let body = '';

  if (isEn) {
    switch (eventType) {
      case 'ticket_issued':
        title = `🎟️ Your ticket is ready: *${ticketNumber}*`;
        body =
          `Hello ${customerName},\nYour queue ticket has been confirmed!\n\n` +
          `• *Ticket:* ${ticketNumber}\n` +
          `• *Queue:* ${queueName}\n` +
          (total ? `• *Total:* ${total}\n` : '') +
          `• *Estimated wait:* ~${etaMinutes} min\n\n` +
          (data.items_summary ? `📋 *Order details:*\n${data.items_summary}\n\n` : '') +
          `📲 *Track your live queue status:*\n${sessionUrl}`;
        break;
      case 'almost_called': {
        const ahead = data.ahead_count != null ? data.ahead_count : 1;
        title = `⚡ You're up next: *${ticketNumber}*`;
        body =
          `Heads up: you are next in (*${queueName}*) with only ${ahead} ticket(s) ahead.\n` +
          `Please stay near the pickup area or display screen.\n` +
          `Ticket: *${ticketNumber}*`;
        break;
      }
      case 'called':
        title = `🔔 It's your turn! — *${ticketNumber}*`;
        body =
          `Please proceed to: *${counterName}*\n` +
          `• *Ticket:* ${ticketNumber}\n` +
          (data.table_number ? `• *Table:* ${data.table_number}\n` : '') +
          `We're ready to serve you!`;
        break;
      case 'order_ready':
        title = `✅ Your order is ready! — *${ticketNumber}*`;
        body =
          `Hello ${customerName},\nYour order *${ticketNumber}* is ready! ` +
          (data.table_number
            ? `Being served to table ${data.table_number}.`
            : `Please collect it from ${counterName}.`);
        break;
      case 'prayer_pause': {
        const prayerName = data.prayer_name || 'Prayer';
        const resumeMinutes = data.resume_minutes || 20;
        title = `🕌 Prayer Break — Your spot is saved`;
        body =
          `Brief pause for ${prayerName}.\n` +
          `Your place in line is saved and service resumes in ~${resumeMinutes} minutes.\n` +
          `Ticket: *${ticketNumber}*`;
        break;
      }
      default:
        title = `📢 Queue Notification — ${ticketNumber}`;
        body = data.message || `Update regarding ticket ${ticketNumber}`;
        break;
    }
    return { title, body, fullText: `${title}\n\n${body}` };
  }

  switch (eventType) {
    case 'ticket_issued':
      title = `🎟️ تم إصدار رقمك: *${ticketNumber}*`;
      body = `مرحباً ${customerName}،\nتم تأكيد طلبك وإصدار رقم الطابور بنجاح!\n\n` +
        `• *الرقم:* ${ticketNumber}\n` +
        `• *القسم:* ${queueName}\n` +
        (total ? `• *إجمالي الحساب:* ${total}\n` : '') +
        `• *وقت الانتظار التقريبي:* ~${etaMinutes} دقيقة\n\n` +
        (data.items_summary ? `📋 *تفاصيل الطلب:*\n${data.items_summary}\n\n` : '') +
        `📲 *تابع موقعك الحي في الطابور:*\n${sessionUrl}`;
      break;

    case 'almost_called':
      const ahead = data.ahead_count != null ? data.ahead_count : 1;
      title = `⚡ اقترب دورك: *${ticketNumber}*`;
      body = `تنبيه: أنت الآن التالي في الطابور لمسار (*${queueName}*)، تفصلك ${ahead} تذكرة فقط.\n` +
        `يرجى التواجد بالقرب من منطقة الاستلام أو شاشة العرض.\n` +
        `رقمك: *${ticketNumber}*`;
      break;

    case 'called':
      title = `🔔 حان دورك الآن! — *${ticketNumber}*`;
      body = `تفضل الآن إلى: *${counterName}*\n` +
        `• *رقم التذكرة:* ${ticketNumber}\n` +
        (data.table_number ? `• *طاولة:* ${data.table_number}\n` : '') +
        `طلبك قيد التحضير والتجهيز، يسعدنا خدمتك!`;
      break;

    case 'order_ready':
      title = `✅ طلبك جاهز للاستلام! — *${ticketNumber}*`;
      body = `عزيزي ${customerName}،\nطلبك للرقم *${ticketNumber}* أصبح جاهزاً بالكامل الآن! ` +
        (data.table_number ? `جارٍ تقديمه لطاولة ${data.table_number}.` : `تفضل باستلامه من ${counterName}.`) +
        `\nصحة وعافية ☕`;
      break;

    case 'prayer_pause':
      const prayerName = data.prayer_name || 'الصلاة';
      const resumeMinutes = data.resume_minutes || 20;
      title = `🕌 استراحة صلاة — تذكرتك محفوظة`;
      body = `تقبل الله طاعتكم، استراحة ${prayerName}.\n` +
        `دورك محفوظ بالكامل وسنستأنف خدمتكم فور انتهاء وقت الصلاة (خلال ~${resumeMinutes} دقيقة بإذن الله).\n` +
        `رقمك: *${ticketNumber}*`;
      break;

    default:
      title = `📢 إشعار الطابور — ${ticketNumber}`;
      body = data.message || `إشعار بخصوص التذكرة رقم ${ticketNumber}`;
      break;
  }

  return { title, body, fullText: `${title}\n\n${body}` };
}

/**
 * Merchant isolation invariant: queue notifications to a merchant's end-customers
 * MUST use only that merchant's own WhatsApp configuration. Never fall back to
 * Makkan's platform env number or another merchant's credentials.
 */
function pickWhatsAppConfig(tenantConfig) {
  if (tenantConfig && tenantConfig.phoneNumberId && tenantConfig.token) return tenantConfig;
  return null;
}

/** Platform B2B/staff-only helper (used exclusively by sendEnvWhatsAppText, never for merchant end-customers). */
function envWhatsAppConfig() {
  const envPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const envToken = process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_TOKEN;
  if (envPhoneId && envToken) {
    return { phoneNumberId: envPhoneId, token: envToken, provider: 'whatsapp_business' };
  }
  return null;
}

function decryptSafe(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return '';
  try {
    return decryptTenantSecret(rawToken).trim();
  } catch {
    return '';
  }
}

function configFromTenantRecord(conf) {
  if (!conf || typeof conf !== 'object') return null;

  const waApi = conf.whatsappApi;
  if (waApi && typeof waApi === 'object' && waApi.enabled === true && waApi.provider === 'whatsapp_business') {
    const phoneNumberId = String(waApi.phoneNumberId || waApi.instanceId || '').trim();
    const token = decryptSafe(waApi.token);
    if (phoneNumberId && token && waApi.connectionState !== 'disconnected') {
      return {
        phoneNumberId,
        token,
        provider: 'whatsapp_business'
      };
    }
  }

  const wa = (conf.whatsapp && typeof conf.whatsapp === 'object') ? conf.whatsapp : null;
  if (wa && wa.phone_number_id && (wa.access_token || wa.token)) {
    const token = decryptSafe(wa.access_token || wa.token);
    if (token) {
      return {
        phoneNumberId: String(wa.phone_number_id).trim(),
        token,
        provider: 'whatsapp_business'
      };
    }
  }
  return null;
}

/**
 * إعدادات واتساب الخاصة بالمنشأة فقط — لا يُسمح بالرجوع لرقم منصة مكّن إطلاقاً.
 */
async function loadTenantWhatsApp(tenantSlug) {
  const supabaseUrl = sbEnv.getSupabaseUrl();
  const serviceKey = sbEnv.getSupabaseServiceKey();
  if (!supabaseUrl || !serviceKey || !tenantSlug || tenantSlug === 'default') return null;
  try {
    const sb = createClient(supabaseUrl, serviceKey);
    const { data } = await sb
      .from('mken_saas_clients')
      .select('config_data')
      .eq('tenant_slug', tenantSlug)
      .maybeSingle();
    return configFromTenantRecord(data && data.config_data);
  } catch (e) {
    console.warn('[WhatsApp Config Resolve Warning]', e.message);
    return null;
  }
}

async function resolveWhatsAppConfig(tenantSlug) {
  const fromTenant = await loadTenantWhatsApp(tenantSlug);
  return pickWhatsAppConfig(fromTenant, null);
}

function phoneDigits(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('966') && digits.length > 9) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function ticketPhone(ticket) {
  if (!ticket) return '';
  const payload = ticket.payload || {};
  return ticket.customer_phone || ticket.phone || payload.phone || payload.customer_phone || '';
}

function queueTickets(slug) {
  const queue = require('../queue');
  const db = queue && queue._memory;
  if (!db || !db.tickets) return [];
  return db.tickets[slug] || [];
}

function findActiveTicket(slug, phone, ticketRef) {
  const want = phoneDigits(phone);
  if (!want) return null;
  const matches = queueTickets(slug).filter(function (ticket) {
    if (!ticket || !ACTIVE_TICKET_STATUSES.has(ticket.status)) return false;
    if (ticket.tenant_slug && ticket.tenant_slug !== slug) return false;
    return phoneDigits(ticketPhone(ticket)) === want;
  });
  if (!matches.length) return null;
  if (ticketRef) {
    const ref = String(ticketRef);
    return matches.find(function (ticket) {
      return ticket.id === ref || ticket.ticket_number === ref;
    }) || null;
  }
  return matches[matches.length - 1];
}

/**
 * إرسال إشعار واتساب فعلي أو محاكاة في بيئة الاختبار
 */
async function sendQueueWhatsAppNotification(tenantSlug, phone, eventType, data) {
  if (!phone) {
    return { ok: false, error: 'رقم الجوال غير متوفر.' };
  }

  // تنظيف رقم الهاتف بصيغة دولية (+966)
  let cleanPhone = String(phone).replace(/\D/g, '');
  if (cleanPhone.startsWith('05')) {
    cleanPhone = '966' + cleanPhone.slice(1);
  } else if (cleanPhone.startsWith('5') && cleanPhone.length === 9) {
    cleanPhone = '966' + cleanPhone;
  }

  const { title, body, fullText } = buildMessageContent(eventType, data);
  const waConfig = await resolveWhatsAppConfig(tenantSlug);

  // إذا كانت بيانات واتساب غير متوفرة (بيئة محلية أو تجريبية)، نسجل المحاكاة بنجاح
  if (!waConfig || !waConfig.phoneNumberId || !waConfig.token) {
    return {
      ok: true,
      simulated: true,
      phone: cleanPhone,
      eventType: eventType,
      title: title,
      body: body,
      sentAt: new Date().toISOString()
    };
  }

  try {
    const url = `https://graph.facebook.com/v18.0/${waConfig.phoneNumberId}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + waConfig.token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'text',
        text: { body: fullText }
      })
    });

    const resJson = await res.json();
    if (res.ok) {
      return { ok: true, messageId: resJson.messages?.[0]?.id, simulated: false };
    }
    return { ok: false, error: resJson.error?.message || 'فشل إرسال رسالة واتساب' };
  } catch (err) {
    console.warn('[WhatsApp Dispatch Error]', err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * معالج الـ Serverless Handler
 */
module.exports = async function handler(req, res) {
  if (handleCors && res.setHeader) {
    const handled = await handleCors(req, res);
    if (handled) return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة غير مقبولة. يرجى استخدام POST.' });
  }

  const gate = queueGuard.staffTenantDecision(req);
  if (!gate.ok) return res.status(gate.status).json(gate.body);

  const body = req.body || {};
  const phone = body.phone || body.customer_phone;
  const eventType = body.eventType || body.event_type || 'ticket_issued';
  const data = (body.data && typeof body.data === 'object') ? body.data : body;
  const ticketRef = body.ticket_id || body.ticketId || body.ticket_number || body.ticketNumber
    || data.ticket_id || data.ticketId || data.ticket_number || data.ticketNumber
    || null;

  const ticket = findActiveTicket(gate.slug, phone, ticketRef);
  if (!ticket) {
    return res.status(403).json({
      ok: false,
      error: 'لا يمكن إرسال واتساب إلا لرقم جوال على تذكرة نشطة لهذه المنشأة.',
      code: 'PHONE_NOT_ON_ACTIVE_TICKET'
    });
  }

  const sent = Number(ticket.whatsapp_notify_count) || 0;
  if (sent >= WHATSAPP_TICKET_CAP) {
    return res.status(429).json({
      ok: false,
      error: 'تم بلوغ الحد الأقصى لرسائل واتساب لهذه التذكرة.',
      code: 'WHATSAPP_TICKET_CAP'
    });
  }
  ticket.whatsapp_notify_count = sent + 1;

  const result = await sendQueueWhatsAppNotification(gate.slug, phone, eventType, data);
  return res.status(result.ok ? 200 : 400).json(result);
};

/**
 * نص واتساب عبر متغيرات البيئة فقط.
 * لا يُحاكى الإرسال عند غياب الإعداد، حتى لا يُحسب رمز لم يغادر الخادم كمُرسَل.
 */
async function sendEnvWhatsAppText(phone, text) {
  const config = envWhatsAppConfig();
  if (!config) {
    return {
      ok: false,
      code: 'WHATSAPP_UNCONFIGURED',
      error: 'إرسال واتساب غير متاح حالياً. لم تُضبط بيانات واتساب على الخادم.'
    };
  }
  let cleanPhone = String(phone || '').replace(/\D/g, '');
  if (cleanPhone.startsWith('00')) cleanPhone = cleanPhone.slice(2);
  if (cleanPhone.startsWith('05')) cleanPhone = '966' + cleanPhone.slice(1);
  else if (cleanPhone.startsWith('5') && cleanPhone.length === 9) cleanPhone = '966' + cleanPhone;
  if (!cleanPhone) {
    return { ok: false, code: 'PHONE_MISSING', error: 'رقم الجوال غير متوفر.' };
  }
  try {
    const url = `https://graph.facebook.com/v18.0/${config.phoneNumberId}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + config.token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'text',
        text: { body: String(text || '') }
      })
    });
    const resJson = await res.json().catch(function () { return {}; });
    if (res.ok) return { ok: true, messageId: resJson.messages && resJson.messages[0] && resJson.messages[0].id };
    return { ok: false, code: 'WHATSAPP_FAILED', error: 'تعذّر إرسال رسالة واتساب.' };
  } catch (err) {
    return { ok: false, code: 'WHATSAPP_FAILED', error: 'تعذّر إرسال رسالة واتساب.' };
  }
}

module.exports.sendQueueWhatsAppNotification = sendQueueWhatsAppNotification;
module.exports.sendEnvWhatsAppText = sendEnvWhatsAppText;
module.exports.envWhatsAppConfig = envWhatsAppConfig;
module.exports.buildMessageContent = buildMessageContent;
module.exports.pickWhatsAppConfig = pickWhatsAppConfig;
module.exports.WHATSAPP_TICKET_CAP = WHATSAPP_TICKET_CAP;
