'use strict';

const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const sbEnv = require('./supabase-env');
const slots = require('./slots');

function getServiceRoleDb() {
  const supabaseUrl = sbEnv.getSupabaseUrl();
  const supabaseKey = sbEnv.getSupabaseServiceKey();
  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey);
}

/**
 * Expected Flow:
 * Client: I want to book tomorrow at 4 -> list_slots -> create_booking -> payment_link
 */

async function list_slots({ date, tenantSlug }) {
  const availableSlots = await slots.listOpenSlots({ tenantSlug, date });
  if (!availableSlots || availableSlots.length === 0) {
    return 'لا توجد أوقات متاحة في هذا اليوم.';
  }
  return availableSlots;
}

async function create_booking({ tenantSlug, name, phone, date, time, serviceId, serviceName, servicePrice }) {
  const db = getServiceRoleDb();
  if (!db) throw new Error('Database connection failed');

  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date || '');
  const timeOk = /^\d{2}:\d{2}$/.test((time || '').slice(0, 5));
  if (!dateOk || !timeOk) {
    throw new Error('التاريخ أو الوقت غير صالح.');
  }
  const phoneDigits = String(phone || '').replace(/\D/g, '');
  if (phoneDigits.length < 8) {
    throw new Error('رقم الجوال غير صالح.');
  }

  const normalizedTime = String(time).slice(0, 5);
  const isFree = await slots.isSlotFree({ tenantSlug, date, time: normalizedTime });
  if (!isFree) {
    throw new Error('هذا الوقت محجوز مسبقاً، يرجى اختيار وقت آخر.');
  }

  const aptId = 'apt_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
  const amount = servicePrice ? parseFloat(String(servicePrice).replace(/[^\d.]/g, '')) : null;
  const noteParts = [
    'عبر واتساب',
    serviceName ? ('الخدمة: ' + serviceName) : '',
  ].filter(Boolean);

  const insertData = {
    id: aptId,
    tenant_slug: tenantSlug,
    activity_id: 'storefront',
    customer_name: (name || 'عميل واتساب').slice(0, 80),
    phone: phoneDigits,
    date: date,
    time: normalizedTime,
    service_id: (serviceId || 'general').slice(0, 80),
    status: 'pending',
    payment_status: 'unpaid',
    payment_amount: amount && amount > 0 ? amount : null,
    notes: noteParts.join(' | '),
    stay_booking: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  const { error } = await db.from('mken_appointments').insert(insertData);
  if (error) {
    console.error('Error creating booking via whatsapp tool:', error);
    throw new Error('حدث خطأ أثناء إنشاء الحجز.');
  }

  await rememberBookingCustomer(db, tenantSlug, insertData.customer_name, insertData.phone);

  return { appointmentId: aptId, status: 'pending', payment_status: 'unpaid', payment_amount: insertData.payment_amount };
}

function fromNational(national) {
  if (/^5\d{8}$/.test(national)) return '+966' + national;
  if (/^[1-9]\d{7,8}$/.test(national)) return '+966' + national;
  return null;
}

function normalizeSaudiE164(raw) {
  if (!raw) return null;
  var value = String(raw).trim().replace(/[\s\-().]/g, '');
  if (!value) return null;
  if (value.indexOf('00') === 0) value = '+' + value.slice(2);
  var digits;
  if (value.charAt(0) === '+') {
    digits = value.slice(1).replace(/\D/g, '');
    if (digits.indexOf('966') !== 0) return null;
    return fromNational(digits.slice(3));
  }
  digits = value.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.indexOf('966') === 0) return fromNational(digits.slice(3));
  if (digits.charAt(0) === '0') return fromNational(digits.slice(1));
  return fromNational(digits);
}

function phoneLookupVariants(raw) {
  var set = {};
  var trimmed = String(raw || '').trim();
  if (trimmed) set[trimmed] = true;
  var e164 = normalizeSaudiE164(trimmed);
  if (!e164) return Object.keys(set);
  var national = e164.slice(4);
  set[e164] = true;
  set['966' + national] = true;
  set['0' + national] = true;
  set[national] = true;
  set['00' + e164.slice(1)] = true;
  return Object.keys(set);
}

async function rememberBookingCustomer(db, tenantSlug, name, phone) {
  var slug = String(tenantSlug || '').trim().toLowerCase();
  var e164 = normalizeSaudiE164(phone);
  if (!slug || !e164) return;
  var incoming = String(name || '').trim().slice(0, 120);
  var variants = phoneLookupVariants(e164);
  try {
    var found = await db.from('mken_customers').select('id, name').eq('tenant_slug', slug).in('phone', variants).limit(1);
    var row = found && found.data && found.data[0];
    if (row && !found.error) {
      var existingName = String(row.name || '').trim();
      if (existingName && existingName !== 'عميل') return;
      if (!incoming || incoming === 'عميل') return;
      await db.from('mken_customers').update({
        name: incoming,
        updated_at: new Date().toISOString()
      }).eq('tenant_slug', slug).eq('id', row.id);
      return;
    }
    await db.from('mken_customers').insert({
      id: 'cus_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex'),
      tenant_slug: slug,
      name: incoming || 'عميل',
      phone: e164,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.error('rememberBookingCustomer', err && err.message);
  }
}

function payment_link({ appointmentId, tenantSlug, siteDomain }) {
  return `https://${siteDomain}/book?apt_id=${appointmentId}`;
}

module.exports = {
  list_slots,
  create_booking,
  payment_link
};
