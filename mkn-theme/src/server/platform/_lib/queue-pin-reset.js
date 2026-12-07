'use strict';

/**
 * Self-service reset for queue staff PINs.
 * The one-time code is hashed, expires in 10 minutes, and allows 5 checks.
 * Delivery uses the email or phone already stored on the staff row.
 * Requests are counted with the same login limiter, per typed identity and per IP.
 * If queue_pin_resets is missing, codes stay in this process and a warning is printed once.
 */

const crypto = require('crypto');
const queuePin = require('./queue-pin');
const queueAuthLimit = require('./queue-auth-limit');

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const ACCEPTED_MESSAGE = 'إذا وُجد حساب مطابق، أرسلنا رمز التحقق إلى وسيلة التواصل المسجّلة. الرمز صالح لمدة 10 دقائق.';
const EMAIL_UNCONFIGURED_MESSAGE = 'إرسال البريد غير متاح حالياً. لم يُضبط مفتاح البريد على الخادم.';
const WHATSAPP_UNCONFIGURED_MESSAGE = 'إرسال واتساب غير متاح حالياً. لم تُضبط بيانات واتساب على الخادم.';
const BAD_CODE_MESSAGE = 'رمز التحقق غير صحيح أو انتهت صلاحيته.';
const CHANNEL_REQUIRED_MESSAGE = 'اختر قناة الإرسال: البريد أو واتساب.';
const USERNAME_MESSAGE = 'اسم المستخدم يجب أن يبدأ بحرف أو رقم، ومن حروف إنجليزية وأرقام ونقطة أو شرطة، حتى 64 خانة.';
const EMAIL_MESSAGE = 'البريد الإلكتروني غير صحيح.';
const PHONE_MESSAGE = 'رقم الجوال يجب أن يكون جوالاً سعودياً بصيغة +9665xxxxxxxx.';
const USERNAME_TAKEN = 'اسم المستخدم مستخدم لموظف آخر.';
const EMAIL_TAKEN = 'البريد مستخدم لموظف آخر.';
const PHONE_TAKEN = 'رقم الجوال مستخدم لموظف آخر.';

const memory = new Map();
let nowFn = function () { return new Date(); };
let warnedMissing = false;
let memoryOnly = false;
let queryOverride = null;
let pool = null;
let emailSender = null;
let whatsappSender = null;

function setNowForTests(fn) {
  nowFn = typeof fn === 'function' ? fn : function () { return new Date(); };
}

function setQueryForTests(fn) {
  queryOverride = typeof fn === 'function' ? fn : null;
}

function useMemoryForTests(enabled) {
  memoryOnly = enabled !== false;
}

function setSendersForTests(senders) {
  emailSender = senders && senders.email ? senders.email : null;
  whatsappSender = senders && senders.whatsapp ? senders.whatsapp : null;
}

function resetForTests() {
  memory.clear();
  warnedMissing = false;
  memoryOnly = false;
  queryOverride = null;
  emailSender = null;
  whatsappSender = null;
  nowFn = function () { return new Date(); };
}

function clock(now) {
  const value = now || nowFn();
  return value instanceof Date ? value : new Date(value);
}

function warnOnce() {
  if (warnedMissing) return;
  warnedMissing = true;
  console.warn(
    '[queue-auth] queue_pin_resets is missing; using the in-memory PIN reset store until migration 2026-12-07-queue-pin-resets.sql is applied.'
  );
}

function isMissingRelation(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || err.details || err.hint || err);
  if (code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205') {
    return /queue_pin_reset/i.test(msg) || code === '42P01' || code === '42883';
  }
  return /queue_pin_reset/i.test(msg) && /does not exist|schema cache|Could not find/i.test(msg);
}

function hasPg() {
  return Boolean(String(process.env.QUEUE_DATABASE_URL || '').trim());
}

function hasSupabase() {
  try {
    return require('./supabase-env').hasSupabaseServerConfig();
  } catch (err) {
    return false;
  }
}

function getPool() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.QUEUE_DATABASE_URL,
      max: 4,
      allowExitOnIdle: true
    });
  }
  return pool;
}

function memoryKey(tenant, userId) {
  return String(tenant || '') + '\0' + String(userId || '');
}

function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function hashCode(code) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.createHash('sha256').update(salt).update(String(code)).digest();
  return 'sha256$' + salt.toString('base64') + '$' + hash.toString('base64');
}

function verifyCodeHash(code, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[1], 'base64');
    expected = Buffer.from(parts[2], 'base64');
  } catch (err) {
    return false;
  }
  if (!salt.length || expected.length !== 32) return false;
  const actual = crypto.createHash('sha256').update(salt).update(String(code)).digest();
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function normalizeUsername(raw) {
  const value = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!value) return '';
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(value)) return null;
  return value;
}

function normalizeEmail(raw) {
  const value = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!value) return '';
  if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return null;
  return value;
}

function normalizeSaudiMobile(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '';
  let value = text.replace(/[\s\-().]/g, '');
  if (value.startsWith('00')) value = '+' + value.slice(2);
  let digits = value.startsWith('+') ? value.slice(1).replace(/\D/g, '') : value.replace(/\D/g, '');
  if (digits.startsWith('966')) digits = digits.slice(3);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^5\d{8}$/.test(digits)) return null;
  return '+966' + digits;
}

function userMatchesIdentifier(user, raw) {
  if (!user || user.is_active === false) return false;
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return false;
  if (user.username && String(user.username).toLowerCase() === value) return true;
  if (user.email && String(user.email).toLowerCase() === value) return true;
  const phone = normalizeSaudiMobile(raw);
  return Boolean(phone && user.phone && user.phone === phone);
}

function findUser(users, identifier) {
  const matches = (users || []).filter(function (user) {
    return userMatchesIdentifier(user, identifier);
  });
  if (matches.length !== 1) return null;
  return matches[0];
}

function destinationFor(user, channel) {
  if (!user) return '';
  if (channel === 'email') return user.email ? String(user.email) : '';
  if (channel === 'whatsapp') return user.phone ? String(user.phone) : '';
  return '';
}

function emailReady() {
  return Boolean(String(process.env.RESEND_API_KEY || '').trim());
}

function whatsappReady() {
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_TOKEN || '').trim();
  return Boolean(phoneId && token);
}

function channelFlags() {
  return { email: emailReady(), whatsapp: whatsappReady() };
}

function publicStaff(user) {
  return {
    id: user.id,
    full_name: user.full_name || '',
    role: user.role || '',
    is_active: user.is_active !== false,
    username: user.username || '',
    email: user.email || '',
    phone: user.phone || '',
    has_pin: Boolean(user.pin_hash || user.pin_code)
  };
}

function assignContacts(users, userId, fields) {
  const list = users || [];
  const user = list.find(function (item) { return item && item.id === userId; });
  if (!user) return { ok: false, status: 404, error: 'الموظف غير موجود.' };
  const next = {
    username: Object.prototype.hasOwnProperty.call(fields, 'username') ? normalizeUsername(fields.username) : (user.username || ''),
    email: Object.prototype.hasOwnProperty.call(fields, 'email') ? normalizeEmail(fields.email) : (user.email || ''),
    phone: Object.prototype.hasOwnProperty.call(fields, 'phone') ? normalizeSaudiMobile(fields.phone) : (user.phone || '')
  };
  if (Object.prototype.hasOwnProperty.call(fields, 'username') && next.username === null) {
    return { ok: false, status: 400, error: USERNAME_MESSAGE };
  }
  if (Object.prototype.hasOwnProperty.call(fields, 'email') && next.email === null) {
    return { ok: false, status: 400, error: EMAIL_MESSAGE };
  }
  if (Object.prototype.hasOwnProperty.call(fields, 'phone') && next.phone === null) {
    return { ok: false, status: 400, error: PHONE_MESSAGE };
  }
  for (let i = 0; i < list.length; i++) {
    const other = list[i];
    if (!other || other.id === user.id) continue;
    if (next.username && other.username && String(other.username).toLowerCase() === next.username) {
      return { ok: false, status: 400, error: USERNAME_TAKEN };
    }
    if (next.email && other.email && String(other.email).toLowerCase() === next.email) {
      return { ok: false, status: 400, error: EMAIL_TAKEN };
    }
    if (next.phone && other.phone && other.phone === next.phone) {
      return { ok: false, status: 400, error: PHONE_TAKEN };
    }
  }
  if (next.username) user.username = next.username;
  else delete user.username;
  if (next.email) user.email = next.email;
  else delete user.email;
  if (next.phone) user.phone = next.phone;
  else delete user.phone;
  return { ok: true, status: 200, user: publicStaff(user) };
}

function normalizeStaffList(list) {
  const seenUser = new Set();
  const seenEmail = new Set();
  const seenPhone = new Set();
  for (let i = 0; i < (list || []).length; i++) {
    const user = list[i];
    if (!user || typeof user !== 'object') continue;
    if (user.username != null && user.username !== '') {
      const username = normalizeUsername(user.username);
      if (username === null) return { ok: false, error: USERNAME_MESSAGE };
      if (seenUser.has(username)) return { ok: false, error: USERNAME_TAKEN };
      seenUser.add(username);
      user.username = username;
    } else if (user.username === '') delete user.username;
    if (user.email != null && user.email !== '') {
      const email = normalizeEmail(user.email);
      if (email === null) return { ok: false, error: EMAIL_MESSAGE };
      if (seenEmail.has(email)) return { ok: false, error: EMAIL_TAKEN };
      seenEmail.add(email);
      user.email = email;
    } else if (user.email === '') delete user.email;
    if (user.phone != null && user.phone !== '') {
      const phone = normalizeSaudiMobile(user.phone);
      if (phone === null) return { ok: false, error: PHONE_MESSAGE };
      if (seenPhone.has(phone)) return { ok: false, error: PHONE_TAKEN };
      seenPhone.add(phone);
      user.phone = phone;
    } else if (user.phone === '') delete user.phone;
  }
  return { ok: true };
}

function sessionIsStale(users, actor) {
  if (!actor || actor.source !== 'queue' || !actor.userId) return false;
  const user = (users || []).find(function (item) { return item && item.id === actor.userId; });
  if (!user) return false;
  const epoch = Number(user.session_epoch) || 0;
  const tokenEpoch = Number(actor.sessionEpoch) || 0;
  return tokenEpoch !== epoch;
}

function rowFromMemory(row, now, op) {
  if (!row) return { code_hash: null, expires_at: null, attempt_count: 0, consumed: false, allowed: false };
  const consumed = Boolean(row.consumed);
  const expired = !row.expires_at || row.expires_at <= now.getTime();
  const allowed = !consumed && !expired && row.attempt_count < MAX_ATTEMPTS;
  if (op === 'fail' && allowed) row.attempt_count += 1;
  if (op === 'consume' && allowed) row.consumed = true;
  return {
    code_hash: op === 'read' && allowed ? row.code_hash : null,
    expires_at: row.expires_at,
    attempt_count: row.attempt_count,
    consumed: op === 'consume' ? Boolean(row.consumed) : consumed,
    allowed: allowed
  };
}

function memoryBump(args) {
  const key = memoryKey(args.tenant, args.userId);
  if (args.op === 'save') {
    memory.set(key, {
      code_hash: args.hash,
      expires_at: args.expires,
      attempt_count: 0,
      consumed: false
    });
    return { code_hash: args.hash, expires_at: args.expires, attempt_count: 0, consumed: false, allowed: true };
  }
  return rowFromMemory(memory.get(key), args.now, args.op);
}

function asTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeDbRow(row) {
  const source = row || {};
  const allowed = source.allowed === true || source.allowed === 't' || source.allowed === 'true';
  const consumed = source.consumed === true || source.consumed === 't' || source.consumed === 'true';
  return {
    code_hash: source.code_hash || null,
    expires_at: asTime(source.expires_at),
    attempt_count: Number(source.attempt_count || 0),
    consumed: consumed,
    allowed: allowed
  };
}

async function pgBump(args) {
  const result = await getPool().query(
    'SELECT code_hash, expires_at, attempt_count, consumed, allowed FROM public.queue_pin_reset_bump($1, $2, $3, $4, $5, $6)',
    [args.tenant, args.userId, args.op, args.hash, args.expiresIso, args.now.toISOString()]
  );
  return result.rows[0] || {};
}

async function supabaseBump(args) {
  const sbEnv = require('./supabase-env');
  const { createClient } = require('@supabase/supabase-js');
  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await supabase.rpc('queue_pin_reset_bump', {
    p_tenant: args.tenant,
    p_user: args.userId,
    p_op: args.op,
    p_hash: args.hash,
    p_expires: args.expiresIso,
    p_now: args.now.toISOString()
  });
  if (error) throw error;
  if (Array.isArray(data)) return data[0] || {};
  return data || {};
}

async function bump(args) {
  const now = clock(args.now);
  const call = {
    tenant: String(args.tenant || ''),
    userId: String(args.userId || ''),
    op: args.op,
    hash: args.hash || null,
    expires: args.expires || null,
    expiresIso: args.expires ? new Date(args.expires).toISOString() : null,
    now: now
  };
  if (!memoryOnly) {
    try {
      if (queryOverride) return normalizeDbRow(await queryOverride(call));
      if (hasPg()) return normalizeDbRow(await pgBump(call));
      if (hasSupabase()) return normalizeDbRow(await supabaseBump(call));
    } catch (err) {
      if (isMissingRelation(err)) warnOnce();
      else if (queryOverride || hasPg() || hasSupabase()) throw err;
    }
  }
  return memoryBump(call);
}

async function limitResetRequest(tenant, subject, ip) {
  const started = await queueAuthLimit.beginAttempt({
    tenant: tenant,
    userId: subject,
    ip: ip || 'unknown'
  });
  if (!started.ok) return started;
  const failed = await queueAuthLimit.recordFailure({
    tenant: tenant,
    userId: subject,
    ip: ip || 'unknown'
  });
  if (!failed.locked) return { ok: true };
  return {
    ok: false,
    status: 429,
    retryAfterSeconds: failed.retryAfterSeconds,
    body: failed.body
  };
}

function messageText(code) {
  return 'رمز التحقق لإعادة تعيين الرقم السري في مكّن هو ' + code + ' وصالح لمدة 10 دقائق. إن لم تطلب ذلك فتجاهل هذه الرسالة.';
}

async function defaultSendEmail(to, code) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return { ok: false, code: 'EMAIL_UNCONFIGURED', error: EMAIL_UNCONFIGURED_MESSAGE };
  const from = String(process.env.MKEN_EMAIL_FROM || '').trim() || 'منصة مكّن <noreply@mken.live>';
  const text = messageText(code);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: from,
        to: [to],
        subject: 'رمز إعادة تعيين الرقم السري — مكّن',
        text: text,
        html: '<div dir="rtl" lang="ar"><p>' + text + '</p></div>'
      })
    });
    if (!res.ok) return { ok: false, code: 'EMAIL_FAILED', error: 'تعذّر إرسال البريد. حاول لاحقاً.' };
    return { ok: true };
  } catch (err) {
    return { ok: false, code: 'EMAIL_FAILED', error: 'تعذّر إرسال البريد. حاول لاحقاً.' };
  }
}

async function defaultSendWhatsApp(to, code) {
  try {
    return await require('../queue/notify-whatsapp').sendEnvWhatsAppText(to, messageText(code));
  } catch (err) {
    return { ok: false, code: 'WHATSAPP_FAILED', error: 'تعذّر إرسال رسالة واتساب.' };
  }
}

async function deliver(channel, to, code) {
  if (channel === 'email') {
    const send = emailSender || defaultSendEmail;
    return send(to, code);
  }
  const send = whatsappSender || defaultSendWhatsApp;
  return send(to, code);
}

function channelError(channel) {
  if (channel !== 'email' && channel !== 'whatsapp') {
    return { status: 400, body: { ok: false, error: CHANNEL_REQUIRED_MESSAGE, code: 'CHANNEL_REQUIRED' } };
  }
  const flags = channelFlags();
  if (!flags[channel]) {
    const email = channel === 'email';
    return {
      status: 400,
      body: {
        ok: false,
        error: email ? EMAIL_UNCONFIGURED_MESSAGE : WHATSAPP_UNCONFIGURED_MESSAGE,
        code: email ? 'EMAIL_UNCONFIGURED' : 'WHATSAPP_UNCONFIGURED'
      }
    };
  }
  return null;
}

async function issueCode(tenant, user, channel, now) {
  const code = generateCode();
  const hashed = hashCode(code);
  const expires = clock(now).getTime() + CODE_TTL_MS;
  await bump({
    tenant: tenant,
    userId: user.id,
    op: 'save',
    hash: hashed,
    expires: expires,
    now: now
  });
  const destination = destinationFor(user, channel);
  let sent = { ok: false, code: 'NO_DESTINATION', error: 'لا توجد وسيلة مسجّلة لهذا الموظف.' };
  if (destination) {
    try {
      sent = await deliver(channel, destination, code);
    } catch (err) {
      sent = { ok: false, code: 'DELIVERY_FAILED', error: 'تعذّر إرسال رمز التحقق.' };
    }
  }
  if (!sent || !sent.ok) {
    console.warn('[queue-pin-reset] delivery failed', channel);
  }
  return sent || { ok: false };
}

async function requestReset(input) {
  const channel = String((input && input.channel) || '').trim();
  const blockedChannel = channelError(channel);
  if (blockedChannel) return blockedChannel;
  if (!String((input && input.identifier) || '').trim()) {
    return {
      status: 400,
      body: { ok: false, error: 'أدخل اسم المستخدم أو البريد أو الجوال.', code: 'IDENTIFIER_REQUIRED' }
    };
  }
  const identifier = String(input.identifier).trim().toLowerCase().slice(0, 200);
  const limited = await limitResetRequest(input.tenant, 'pinreset:' + identifier, input.ip);
  if (!limited.ok) {
    return {
      status: limited.status || 429,
      retryAfterSeconds: limited.retryAfterSeconds,
      body: limited.body
    };
  }
  const user = findUser(input.users, input.identifier);
  if (user && destinationFor(user, channel)) {
    await issueCode(input.tenant, user, channel, input.now);
  }
  return { status: 200, body: { ok: true, message: ACCEPTED_MESSAGE } };
}

function badCode() {
  return { status: 400, body: { ok: false, error: BAD_CODE_MESSAGE, code: 'RESET_CODE_INVALID' } };
}

async function confirmReset(input) {
  const ipGate = await queueAuthLimit.beginAttempt({
    tenant: input.tenant,
    userId: null,
    ip: input.ip || 'unknown'
  });
  if (!ipGate.ok) {
    return { status: ipGate.status || 429, retryAfterSeconds: ipGate.retryAfterSeconds, body: ipGate.body };
  }
  const code = String((input && input.code) || '').trim();
  const user = findUser(input.users, input.identifier);
  if (!user || !/^\d{6}$/.test(code)) {
    verifyCodeHash(code, hashCode(generateCode()));
    return badCode();
  }
  const now = clock(input.now);
  const row = await bump({ tenant: input.tenant, userId: user.id, op: 'read', now: now });
  if (!row.allowed || !row.code_hash || !verifyCodeHash(code, row.code_hash)) {
    if (row.allowed) await bump({ tenant: input.tenant, userId: user.id, op: 'fail', now: now });
    return badCode();
  }
  const verdict = queuePin.assessNewPin(input.pin);
  if (!verdict.ok) {
    return { status: 400, body: { ok: false, error: verdict.error, code: verdict.code || 'WEAK_PIN' } };
  }
  const consumed = await bump({ tenant: input.tenant, userId: user.id, op: 'consume', now: now });
  if (!consumed.allowed) return badCode();
  user.pin_hash = queuePin.hashPin(verdict.pin);
  delete user.pin_code;
  delete user.pin;
  user.session_epoch = (Number(user.session_epoch) || 0) + 1;
  await queueAuthLimit.recordSuccess({
    tenant: input.tenant,
    userId: user.id,
    ip: input.ip || ''
  });
  return {
    status: 200,
    body: { ok: true, message: 'تم تعيين الرقم السري. يمكنك الدخول الآن.' },
    userId: user.id
  };
}

async function ownerReset(input) {
  const channel = String((input && input.channel) || '').trim();
  const blockedChannel = channelError(channel);
  if (blockedChannel) return blockedChannel;
  const user = (input.users || []).find(function (item) { return item && item.id === input.userId; });
  if (!user || user.is_active === false) {
    return { status: 404, body: { ok: false, error: 'الموظف غير موجود.' } };
  }
  if (!destinationFor(user, channel)) {
    const which = channel === 'email' ? 'لا يوجد بريد مسجّل لهذا الموظف.' : 'لا يوجد جوال مسجّل لهذا الموظف.';
    return { status: 400, body: { ok: false, error: which, code: 'CONTACT_MISSING' } };
  }
  const limited = await limitResetRequest(input.tenant, 'pinreset-owner:' + user.id, input.ip);
  if (!limited.ok) {
    return { status: limited.status || 429, retryAfterSeconds: limited.retryAfterSeconds, body: limited.body };
  }
  const sent = await issueCode(input.tenant, user, channel, input.now);
  if (!sent || !sent.ok) {
    const error = (sent && sent.error) || 'تعذّر إرسال رمز التحقق.';
    return { status: 502, body: { ok: false, error: error, code: (sent && sent.code) || 'DELIVERY_FAILED' } };
  }
  return { status: 200, body: { ok: true, message: 'أُرسل رمز التحقق إلى الموظف على الوسيلة المسجّلة لديه.' } };
}

function inspectForTests(tenant, userId) {
  const row = memory.get(memoryKey(tenant, userId));
  if (!row) return null;
  return {
    code_hash: row.code_hash,
    attempt_count: row.attempt_count,
    expires_at: row.expires_at,
    consumed: row.consumed
  };
}

module.exports = {
  CODE_TTL_MS: CODE_TTL_MS,
  MAX_ATTEMPTS: MAX_ATTEMPTS,
  ACCEPTED_MESSAGE: ACCEPTED_MESSAGE,
  EMAIL_UNCONFIGURED_MESSAGE: EMAIL_UNCONFIGURED_MESSAGE,
  WHATSAPP_UNCONFIGURED_MESSAGE: WHATSAPP_UNCONFIGURED_MESSAGE,
  BAD_CODE_MESSAGE: BAD_CODE_MESSAGE,
  PHONE_MESSAGE: PHONE_MESSAGE,
  generateCode: generateCode,
  hashCode: hashCode,
  verifyCodeHash: verifyCodeHash,
  normalizeUsername: normalizeUsername,
  normalizeEmail: normalizeEmail,
  normalizeSaudiMobile: normalizeSaudiMobile,
  userMatchesIdentifier: userMatchesIdentifier,
  channelFlags: channelFlags,
  publicStaff: publicStaff,
  assignContacts: assignContacts,
  normalizeStaffList: normalizeStaffList,
  sessionIsStale: sessionIsStale,
  requestReset: requestReset,
  confirmReset: confirmReset,
  ownerReset: ownerReset,
  inspectForTests: inspectForTests,
  setNowForTests: setNowForTests,
  setQueryForTests: setQueryForTests,
  useMemoryForTests: useMemoryForTests,
  setSendersForTests: setSendersForTests,
  resetForTests: resetForTests
};
