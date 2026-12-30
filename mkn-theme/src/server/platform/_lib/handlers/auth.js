const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const sbEnv = require('../supabase-env');
const { handleCors } = require('../cors');
const trialSub = require('../trial-subscription');
const { decryptTenantSecret } = require('../tenant-secrets');

// Helper to determine step for login/register
function getStep(req) {
  var url = req.url || '';
  if (url.indexOf('verify') !== -1 || req.query.step === 'verify') return 'verify';
  return 'challenge';
}

function sanitizeMoney(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1000000) {
    return fallback == null ? 0 : fallback;
  }
  return Math.round(n * 100) / 100;
}

function sanitizeSubscriptionPricing(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const addOnsIn = raw.addOns && typeof raw.addOns === 'object' ? raw.addOns : {};
  return {
    currency: 'SAR',
    tier: typeof raw.tier === 'string' ? raw.tier : undefined,
    monthly: sanitizeMoney(raw.monthly, 0),
    yearly: sanitizeMoney(raw.yearly, 0),
    customDomainYear: sanitizeMoney(raw.customDomainYear, 0),
    addOns: {
      base: sanitizeMoney(addOnsIn.base, 99),
      extraActivity: sanitizeMoney(addOnsIn.extraActivity, 29),
      booking: sanitizeMoney(addOnsIn.booking, 49),
      commerce: sanitizeMoney(addOnsIn.commerce, 99),
      whatsapp: sanitizeMoney(addOnsIn.whatsapp, 149),
      invoices: sanitizeMoney(addOnsIn.invoices, 199),
      basicMonth: sanitizeMoney(addOnsIn.basicMonth, 99),
      growthMonth: sanitizeMoney(addOnsIn.growthMonth, 299),
      unlimitedMonth: sanitizeMoney(addOnsIn.unlimitedMonth, 599)
    }
  };
}

function sanitizeCustomFeatures(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    hasBooking: !!raw.hasBooking,
    hasQueue: !!raw.hasQueue,
    hasCommerce: !!raw.hasCommerce,
    hasWhatsApp: !!raw.hasWhatsApp,
    hasInvoices: !!raw.hasInvoices,
    hasCustomDomain: !!raw.hasCustomDomain
  };
}

const SUPER_ADMIN_EMAILS = new Set(['admin@mken.live', 'admin@mkem.live']);
const COACHING_KEYS = new Set(['hockeyCoaching', 'footballCoaching', 'legalPractice']);

function isSuperAdminEmail(email) {
  return SUPER_ADMIN_EMAILS.has(String(email || '').trim().toLowerCase());
}

function coachTokenSecret() {
  const adminSecret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  if (adminSecret.length >= 16) return adminSecret;
  return sbEnv.getSupabaseServiceKey();
}

function signCoachToken(slug, coachingType) {
  const secret = coachTokenSecret();
  if (!secret) return '';
  const payload = Buffer.from(JSON.stringify({
    slug: slug,
    key: coachingType,
    exp: Date.now() + 8 * 60 * 60 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function verifyCoachToken(token, slug, coachingType) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const secret = coachTokenSecret();
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  const aBuf = Buffer.from(parts[1]);
  const bBuf = Buffer.from(expected);
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!parsed || parsed.slug !== slug || parsed.key !== coachingType) return false;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return false;
    return true;
  } catch (e) {
    return false;
  }
}

function extractBearerToken(req) {
  const auth = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(auth).trim());
  return match ? match[1].trim() : '';
}

function createServiceClient() {
  const url = sbEnv.getSupabaseUrl();
  const key = sbEnv.getSupabaseServiceKey();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

function scrubPublicConfigData(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object') return {};
  const data = JSON.parse(JSON.stringify(rawConfig));

  if (data.whatsappApi && typeof data.whatsappApi === 'object') {
    data.whatsappApi = {
      enabled: !!data.whatsappApi.enabled,
      provider: data.whatsappApi.provider || 'none',
      sendConfirmation: data.whatsappApi.sendConfirmation !== false,
      sendReminder: data.whatsappApi.sendReminder !== false
    };
  }
  if (data.payment && typeof data.payment === 'object') {
    data.payment = {
      enabled: !!data.payment.enabled,
      provider: data.payment.provider || 'moyasar',
      publishableKey: data.payment.publishableKey || '',
      requirePayment: !!data.payment.requirePayment,
      sandbox: data.payment.sandbox !== false,
      currency: data.payment.currency || 'SAR'
    };
  }
  if (data.zatcaConfig && typeof data.zatcaConfig === 'object') {
    delete data.zatcaConfig.privateKey;
    delete data.zatcaConfig.certificate;
    delete data.zatcaConfig.secret;
  }
  if (data.zatca && typeof data.zatca === 'object') {
    delete data.zatca.privateKey;
    delete data.zatca.certificate;
    delete data.zatca.secret;
    delete data.zatca.csid;
    delete data.zatca.binarySecurityToken;
  }
  COACHING_KEYS.forEach(function (k) {
    if (data[k] && typeof data[k] === 'object') {
      delete data[k].coachPin;
    }
  });
  if (data.preview && typeof data.preview === 'object') {
    delete data.preview.otpHash;
  }
  delete data.adminPasswordHash;
  delete data.adminEmail;
  delete data.passwordSetupInvite;
  delete data.passwordSetAt;
  delete data.gbp;
  delete data.adsGoogle;
  delete data.adsMeta;
  return data;
}

function mergePreservingServerSecrets(existingConfig, incomingConfig) {
  const existing = (existingConfig && typeof existingConfig === 'object') ? existingConfig : {};
  const next = JSON.parse(JSON.stringify((incomingConfig && typeof incomingConfig === 'object') ? incomingConfig : {}));

  if (existing.whatsappApi && typeof existing.whatsappApi === 'object') {
    next.whatsappApi = next.whatsappApi && typeof next.whatsappApi === 'object' ? next.whatsappApi : {};
    ['token', 'whatsappToken', 'apiKey', 'apiToken', 'secret', 'instanceId', 'accountSid', 'phoneNumberId', 'url', 'webhookSecret', 'customWebhookUrl'].forEach(function (field) {
      if (!next.whatsappApi[field] && existing.whatsappApi[field]) {
        next.whatsappApi[field] = existing.whatsappApi[field];
      }
    });
    if (!next.whatsappApi.gateway && existing.whatsappApi.gateway) {
      next.whatsappApi.gateway = existing.whatsappApi.gateway;
    }
  }
  if (existing.payment && typeof existing.payment === 'object') {
    next.payment = next.payment && typeof next.payment === 'object' ? next.payment : {};
    ['secretKey', 'secret_key', 'secret'].forEach(function (field) {
      if (!next.payment[field] && existing.payment[field]) {
        next.payment[field] = existing.payment[field];
      }
    });
  }
  if (existing.zatcaConfig && !next.zatcaConfig) {
    next.zatcaConfig = existing.zatcaConfig;
  }
  if (existing.zatca && !next.zatca) {
    next.zatca = existing.zatca;
  }
  ['adminPasswordHash', 'adminEmail', 'passwordSetupInvite', 'passwordSetAt', 'gbp', 'adsGoogle', 'adsMeta', 'preview'].forEach(function (key) {
    if (existing[key] !== undefined && next[key] === undefined) {
      next[key] = existing[key];
    }
  });
  COACHING_KEYS.forEach(function (key) {
    if (existing[key] && typeof existing[key] === 'object' && next[key] && typeof next[key] === 'object') {
      if (!next[key].coachPin && existing[key].coachPin) {
        next[key].coachPin = existing[key].coachPin;
      }
    }
  });
  return next;
}

async function resolveBearerUser(req, supabase) {
  const token = extractBearerToken(req);
  if (!token || !supabase) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data || !data.user) return null;
  return data.user;
}

function isValidAdminPin(pin) {
  const expectedPin = process.env.ADMIN_PIN;
  if (!expectedPin || typeof pin !== 'string' || !pin.trim()) return false;
  const aHash = crypto.createHash('sha256').update(pin.trim()).digest();
  const bHash = crypto.createHash('sha256').update(String(expectedPin).trim()).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

// ─── LOGIN HANDLERS ───
async function handleLoginChallenge(req, res) {
  const { tenantSlug, phone } = req.body || {};
  if (!tenantSlug || !phone) {
    return res.status(400).json({ error: 'Missing tenant or phone number' });
  }

  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey());
  const { data: staff, error: staffErr } = await supabase
    .from('mken_staff')
    .select('*')
    .eq('tenant_slug', tenantSlug)
    .eq('phone', phone)
    .eq('status', 'active')
    .maybeSingle();

  if (staffErr) throw staffErr;
  if (!staff) {
    return res.status(404).json({ error: 'Staff member not found or inactive' });
  }

  const { data: devices, error: devErr } = await supabase
    .from('mken_staff_devices')
    .select('credential_id')
    .eq('staff_id', staff.id);

  if (devErr) throw devErr;
  if (!devices || !devices.length) {
    return res.status(400).json({ error: 'No biometric credentials registered for this staff member' });
  }

  const challenge = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const secret = sbEnv.getSupabaseServiceKey();
  if (!secret) {
    return res.status(500).json({ error: 'Database service key is not configured' });
  }
  const hmac = crypto.createHmac('sha256', secret)
    .update(challenge + ':' + expiresAt + ':' + staff.id)
    .digest('hex');

  return res.status(200).json({
    challenge: challenge,
    expiresAt: expiresAt,
    challengeSignature: hmac,
    allowCredentials: devices.map(function (d) {
      return { type: 'public-key', id: d.credential_id };
    }),
  });
}

async function handleLoginVerify(req, res) {
  const {
    tenantSlug,
    phone,
    credentialId,
    clientDataJSON,
    authenticatorData,
    signature,
    challenge,
    expiresAt,
    challengeSignature,
  } = req.body || {};

  if (!tenantSlug || !phone || !credentialId || !clientDataJSON || !authenticatorData || !signature || !challenge || !expiresAt || !challengeSignature) {
    return res.status(400).json({ error: 'Missing verification fields' });
  }

  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey());
  const { data: staff, error: staffErr } = await supabase
    .from('mken_staff')
    .select('*')
    .eq('tenant_slug', tenantSlug)
    .eq('phone', phone)
    .eq('status', 'active')
    .maybeSingle();

  if (staffErr) throw staffErr;
  if (!staff) {
    return res.status(404).json({ error: 'Staff member not found or inactive' });
  }

  const secret = sbEnv.getSupabaseServiceKey();
  if (!secret) {
    return res.status(500).json({ error: 'Database service key is not configured' });
  }
  const expectedHmac = crypto.createHmac('sha256', secret)
    .update(challenge + ':' + expiresAt + ':' + staff.id)
    .digest('hex');

  if (challengeSignature !== expectedHmac) {
    return res.status(400).json({ error: 'Invalid challenge signature' });
  }

  if (Date.now() > expiresAt) {
    return res.status(400).json({ error: 'Challenge expired' });
  }

  const { data: device, error: devErr } = await supabase
    .from('mken_staff_devices')
    .select('*')
    .eq('staff_id', staff.id)
    .eq('credential_id', credentialId)
    .maybeSingle();

  if (devErr) throw devErr;
  if (!device) {
    return res.status(400).json({ error: 'Credential not found for this staff member' });
  }

  const clientDataHash = crypto.createHash('sha256')
    .update(Buffer.from(clientDataJSON, 'base64'))
    .digest();

  const verifyData = Buffer.concat([
    Buffer.from(authenticatorData, 'base64'),
    clientDataHash,
  ]);

  const pem = '-----BEGIN PUBLIC KEY-----\n' + device.public_key + '\n-----END PUBLIC KEY-----';
  const verify = crypto.createVerify('SHA256');
  verify.update(verifyData);
  const isValid = verify.verify(pem, Buffer.from(signature, 'base64'));

  if (!isValid) {
    return res.status(400).json({ error: 'Biometric verification failed (invalid signature)' });
  }

  return res.status(200).json({
    success: true,
    staff: {
      id: staff.id,
      name: staff.name,
      role: staff.role,
      phone: staff.phone,
      tenantSlug: staff.tenant_slug,
    },
  });
}

// ─── REGISTER HANDLERS ───
async function handleRegisterChallenge(req, res) {
  const { staffId, staffPhone } = req.body || {};
  if (!staffId || !staffPhone) {
    return res.status(400).json({ error: 'Missing staff credentials' });
  }

  const challenge = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const secret = sbEnv.getSupabaseServiceKey();
  if (!secret) {
    return res.status(500).json({ error: 'Database service key is not configured' });
  }
  const hmac = crypto.createHmac('sha256', secret)
    .update(challenge + ':' + expiresAt + ':' + staffId)
    .digest('hex');

  return res.status(200).json({
    challenge: challenge,
    expiresAt: expiresAt,
    challengeSignature: hmac,
    rp: {
      name: 'منصة مكِّن (mken)',
      id: req.headers.host.split(':')[0],
    },
    user: {
      id: Buffer.from(staffId).toString('base64url'),
      name: staffPhone,
      displayName: staffPhone,
    },
  });
}

async function handleRegisterVerify(req, res) {
  const {
    staffId,
    deviceName,
    credentialId,
    publicKeyDer,
    challenge,
    expiresAt,
    challengeSignature,
  } = req.body || {};

  if (!staffId || !deviceName || !credentialId || !publicKeyDer || !challenge || !expiresAt || !challengeSignature) {
    return res.status(400).json({ error: 'Missing verification fields' });
  }

  const secret = sbEnv.getSupabaseServiceKey();
  if (!secret) {
    return res.status(500).json({ error: 'Database service key is not configured' });
  }
  const expectedHmac = crypto.createHmac('sha256', secret)
    .update(challenge + ':' + expiresAt + ':' + staffId)
    .digest('hex');

  if (challengeSignature !== expectedHmac) {
    return res.status(400).json({ error: 'Invalid challenge signature' });
  }

  if (Date.now() > expiresAt) {
    return res.status(400).json({ error: 'Challenge expired' });
  }

  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey());
  const deviceId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const { error } = await supabase
    .from('mken_staff_devices')
    .insert({
      id: deviceId,
      staff_id: staffId,
      device_name: deviceName,
      credential_id: credentialId,
      public_key: publicKeyDer,
    });

  if (error) throw error;
  return res.status(200).json({ success: true, deviceId: deviceId });
}

async function handleAdminOperations(req, res) {
  const crypto = require('crypto');
  const body = req.body || {};
  const action = (req.body && req.body.action) || req.query.action || 'login';
  const pin = (req.body && req.body.pin) || req.query.pin || req.headers['x-admin-pin'];

  // Email/password login on this legacy endpoint is permanently disabled; use /api/admin/login.
  if (action === 'login' && !pin && (typeof body.email === 'string' || typeof body.password === 'string')) {
    return res.status(410).json({
      success: false,
      error: 'تم إيقاف مسار تسجيل الدخول القديم؛ استخدم /api/admin/login.'
    });
  }

  if (action === 'verify-coach-pin') {
    const coachBody = req.body || req.query || {};
    const tenantSlug = coachBody.tenantSlug;
    const coachPin = coachBody.pin;
    const coachingType = String(coachBody.coachingType || '').trim();
    if (!tenantSlug || !coachPin || !COACHING_KEYS.has(coachingType)) {
      return res.status(400).json({ error: 'Missing or invalid tenantSlug, pin, or coachingType' });
    }

    const supabaseCoach = createServiceClient();
    if (!supabaseCoach) {
      return res.status(500).json({ error: 'Supabase parameters are not configured in environment.' });
    }

    const { isRateLimited } = require('../rate-limit');
    const ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
    const rateLimitKey = 'coach_login_failed:' + ip;

    const checkBlock = isRateLimited(rateLimitKey, 5, 60000, false);
    if (checkBlock.limited) {
      return res.status(429).json({ success: false, error: `تم تجاوز الحد الأقصى للمحاولات الخاطئة. الرجاء الانتظار ${checkBlock.retryAfterSec} ثانية.` });
    }

    const slugClean = String(tenantSlug).trim().toLowerCase();
    const { data: client, error } = await supabaseCoach
      .from('mken_saas_clients')
      .select('config_data')
      .eq('tenant_slug', slugClean)
      .maybeSingle();

    if (error) throw error;
    if (!client) {
      return res.status(404).json({ error: 'العميل غير موجود' });
    }

    const config = client.config_data || {};
    const coachingConfig = config[coachingType] || {};
    const expectedCoachPin = String(coachingConfig.coachPin || '1234').trim();
    const cleanEnteredPin = String(coachPin).trim();

    const aHash = crypto.createHash('sha256').update(cleanEnteredPin).digest();
    const bHash = crypto.createHash('sha256').update(expectedCoachPin).digest();
    const isMatch = crypto.timingSafeEqual(aHash, bHash);

    if (!isMatch) {
      isRateLimited(rateLimitKey, 5, 60000, true);
      return res.status(200).json({ success: false });
    }

    const coachToken = signCoachToken(slugClean, coachingType);
    return res.status(200).json({ success: true, coachToken: coachToken });
  }

  // PIN-based Admin Operations
  const expectedPin = process.env.ADMIN_PIN;

  const safeCompare = (a, b) => {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const aHash = crypto.createHash('sha256').update(a.trim()).digest();
    const bHash = crypto.createHash('sha256').update(b.trim()).digest();
    return crypto.timingSafeEqual(aHash, bHash);
  };

  const { isRateLimited } = require('../rate-limit');
  const ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
  const rateLimitKey = 'admin_login_failed:' + ip;

  if (!expectedPin) {
    console.error('CRITICAL: ADMIN_PIN environment variable is not configured.');
    return res.status(500).json({ success: false, error: 'تكوين الخادم غير مكتمل: لم يتم إعداد رمز الدخول الرئيسي.' });
  }

  const checkBlock = isRateLimited(rateLimitKey, 5, 60000, false);
  if (checkBlock.limited) {
    return res.status(429).json({ success: false, error: `تم تجاوز الحد الأقصى للمحاولات الخاطئة. الرجاء الانتظار ${checkBlock.retryAfterSec} ثانية.` });
  }

  if (!pin || !safeCompare(pin, expectedPin)) {
    isRateLimited(rateLimitKey, 5, 60000, true);
    return res.status(401).json({ success: false, error: 'رمز الدخول PIN غير صحيح أو غير متوفر' });
  }

  if (action === 'login') {
    return res.status(200).json({ success: true });
  }

  if (action === 'create-super-admin') {
    return res.status(410).json({ success: false, error: 'تم إيقاف عملية create-super-admin؛ تتم إدارة الحسابات عبر Supabase Auth فقط.' });
  }

  // Intercept save-config if Supabase is not configured (local fallback)
  if (action === 'save-config') {
    const supabaseUrl = sbEnv.getSupabaseUrl();
    const supabaseServiceKey = sbEnv.getSupabaseServiceKey();
    if (!supabaseUrl || !supabaseServiceKey) {
      const { configData, tenantSlug } = req.body || {};
      if (!configData || !tenantSlug) {
        return res.status(400).json({ error: 'Missing configData or tenantSlug' });
      }

      const slugClean = tenantSlug.trim().toLowerCase();
      try {
        const fs = require('fs');
        const path = require('path');
        const tenantFilePath = path.join(__dirname, '..', '..', '..', '..', '..', '..', 'data', 'tenants', `${slugClean}.json`);
        
        console.log(`Local fallback: Saving config to ${tenantFilePath}`);
        
        const dir = path.dirname(tenantFilePath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        
        fs.writeFileSync(tenantFilePath, JSON.stringify(configData, null, 2), 'utf8');
        
        return res.status(200).json({ success: true, localSaved: true });
      } catch (fileErr) {
        console.error('Failed to save config locally:', fileErr.message);
        return res.status(500).json({ error: 'Failed to save config locally: ' + fileErr.message });
      }
    }
  }

  const supabaseUrl = sbEnv.getSupabaseUrl();
  const supabaseServiceKey = sbEnv.getSupabaseServiceKey();
  if (!supabaseUrl || !supabaseServiceKey) {
    return res.status(500).json({ error: 'Supabase parameters are not configured in environment.' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  if (action === 'list-clients') {
    let data;
    let databaseUpgradeRequired = false;

    const resQuery = await supabase
      .from('mken_saas_clients')
      .select('id, tenant_slug, business_name, email, phone, civil_registry_number, commercial_registry_number, tax_number, security_attachment, has_security_attachment, subscription_status, subscription_tier, subscription_start, subscription_end, created_at, updated_at')
      .order('created_at', { ascending: false });

    if (resQuery.error) {
      const errMessage = resQuery.error.message || '';
      if (resQuery.error.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
        console.warn('Database columns missing, running fallback client list query...');
        databaseUpgradeRequired = true;

        const fallbackQuery = await supabase
          .from('mken_saas_clients')
          .select('id, tenant_slug, business_name, email, phone, subscription_status, subscription_end, created_at, updated_at')
          .order('created_at', { ascending: false });

        if (fallbackQuery.error) throw fallbackQuery.error;
        
        data = (fallbackQuery.data || []).map(c => ({
          ...c,
          civil_registry_number: null,
          commercial_registry_number: null,
          tax_number: null,
          security_attachment: null,
          has_security_attachment: false,
          subscription_tier: 'basic',
          subscription_start: c.created_at
        }));
      } else {
        throw resQuery.error;
      }
    } else {
      data = resQuery.data;
    }

    return res.status(200).json({ success: true, clients: data, databaseUpgradeRequired });
  }

  if (action === 'save-config') {
    const { configData, tenantSlug } = req.body || {};
    if (!configData || !tenantSlug) {
      return res.status(400).json({ error: 'Missing configData or tenantSlug' });
    }

    const slugClean = tenantSlug.trim().toLowerCase();

    // Check if client exists
    const { data: clientData, error: clientErr } = await supabase
      .from('mken_saas_clients')
      .select('id')
      .eq('tenant_slug', slugClean)
      .maybeSingle();

    if (clientErr) throw clientErr;

    let result;
    if (!clientData) {
      // If client not found, try to insert
      const oneYear = new Date();
      oneYear.setFullYear(oneYear.getFullYear() + 1);
      const insertRes = await supabase
        .from('mken_saas_clients')
        .insert({
          tenant_slug: slugClean,
          business_name: (configData.brand && configData.brand.name) || 'منشأة جديدة',
          email: slugClean + '@mken.com',
          phone: configData.phone || '966543530333',
          subscription_end: oneYear.toISOString(),
          config_data: configData,
          subscription_status: 'active'
        });
      if (insertRes.error) throw insertRes.error;
      result = insertRes.data;
    } else {
      // Update existing client
      const updateRes = await supabase
        .from('mken_saas_clients')
        .update({
          config_data: configData,
          updated_at: new Date().toISOString()
        })
        .eq('tenant_slug', slugClean);
      if (updateRes.error) throw updateRes.error;
      result = updateRes.data;
    }

    return res.status(200).json({ success: true, data: result });
  }

  if (action === 'get-client-contract') {
    const { tenantSlug } = req.body || req.query || {};
    if (!tenantSlug) {
      return res.status(400).json({ error: 'مطلوب معرّف العميل (tenantSlug)' });
    }
    const slugClean = tenantSlug.trim().toLowerCase();
    let client;
    const resQuery = await supabase
      .from('mken_saas_clients')
      .select('id, tenant_slug, business_name, email, phone, civil_registry_number, commercial_registry_number, tax_number, security_attachment, has_security_attachment, subscription_status, subscription_tier, subscription_start, subscription_end, config_data, created_at, updated_at')
      .eq('tenant_slug', slugClean)
      .maybeSingle();

    if (resQuery.error) {
      const errMessage = resQuery.error.message || '';
      if (resQuery.error.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
        const fallbackQuery = await supabase
          .from('mken_saas_clients')
          .select('id, tenant_slug, business_name, email, phone, config_data, subscription_status, subscription_end, created_at, updated_at')
          .eq('tenant_slug', slugClean)
          .maybeSingle();

        if (fallbackQuery.error) throw fallbackQuery.error;

        client = fallbackQuery.data ? {
          ...fallbackQuery.data,
          civil_registry_number: null,
          commercial_registry_number: null,
          tax_number: null,
          security_attachment: null,
          has_security_attachment: false,
          subscription_tier: 'basic',
          subscription_start: fallbackQuery.data.created_at
        } : null;
      } else {
        throw resQuery.error;
      }
    } else {
      client = resQuery.data;
    }

    if (!client) {
      return res.status(404).json({ error: 'العميل غير موجود' });
    }

    // Sanitize config_data if it exists to prevent credentials leakage
    if (client.config_data && typeof client.config_data === 'object') {
      const clean = JSON.parse(JSON.stringify(client.config_data));
      if (clean.whatsappApi && typeof clean.whatsappApi === 'object') {
        delete clean.whatsappApi.token;
        delete clean.whatsappApi.whatsappToken;
        delete clean.whatsappApi.apiKey;
        delete clean.whatsappApi.apiToken;
        delete clean.whatsappApi.secret;
        delete clean.whatsappApi.url;
        if (clean.whatsappApi.gateway && typeof clean.whatsappApi.gateway === 'object') {
          delete clean.whatsappApi.gateway.token;
        }
      }
      if (clean.payment && typeof clean.payment === 'object') {
        delete clean.payment.secretKey;
        delete clean.payment.secret_key;
        delete clean.payment.secret;
        delete clean.payment.publishableKey;
        delete clean.payment.publishable;
        delete clean.payment.webhookSecret;
      }
      delete clean.moyasar;
      delete clean.adminPasswordHash;
      delete clean.passwordSetupInvite;
      if (clean.zatca && typeof clean.zatca === 'object') {
        delete clean.zatca.privateKey;
        delete clean.zatca.certificate;
        delete clean.zatca.secret;
      }
      client.config_data = clean;
    }

    return res.status(200).json({ success: true, client: client });
  }

  if (action === 'register-client') {
    const { 
      tenantSlug, businessName, email, password, phone, subscription_tier,
      enabledActivities, enabledServices, customFeatures, pricing,
      civilRegistryNumber, commercialRegistryNumber, taxNumber, securityAttachment
    } = req.body || {};
    if (!tenantSlug || !businessName || !email || !password || !phone || !civilRegistryNumber || !commercialRegistryNumber) {
      return res.status(400).json({ error: 'كافة الحقول الأساسية ورقم السجل المدني والتجاري مطلوبة لتسجيل العميل' });
    }

    const slugClean = tenantSlug.trim().toLowerCase();

    const { data: existing, error: checkErr } = await supabase
      .from('mken_saas_clients')
      .select('id')
      .eq('tenant_slug', slugClean)
      .maybeSingle();

    if (checkErr) throw checkErr;
    if (existing) {
      return res.status(400).json({ error: 'معرّف الرابط (Tenant Slug) محجوز لعميل آخر، اختر اسماً آخر.' });
    }

    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email: email,
      password: password,
      email_confirm: true
    });

    if (authErr) throw authErr;
    const user = authData.user;

    const oneYear = new Date();
    oneYear.setFullYear(oneYear.getFullYear() + 1);

    const defaultTenantConfig = {
      enabledActivities: enabledActivities || ['tech-digital', 'it-support'],
      enabled: enabledServices || [
        'web-design', 'mobile-apps', 'landing-pages', 'seo',
        'whatsapp-crm', 'social-media', 'branding', 'ecommerce',
        'computer', 'laptop-repair',
      ],
      featuredActivity: (enabledActivities && enabledActivities[0]) || 'tech-digital',
      featured: (enabledServices && enabledServices[0]) || 'web-design',
      heroFocus: (enabledServices && enabledServices[0]) || 'web-design',
      theme: 'slate',
      phone: phone,
      brand: { name: businessName, tagline: 'مرحباً بك في موقعك الجديد', logo: '' },
      activities: {},
      services: {},
      booking: { enabled: !!(customFeatures ? customFeatures.hasBooking : true), mode: 'form', requirePayment: false },
      queue: { enabled: !!(customFeatures && customFeatures.hasQueue), serviceMode: (customFeatures && customFeatures.hasQueue && !customFeatures.hasBooking) ? 'queue' : 'hybrid', targetServiceMinutes: 10, alertThreshold: 2, safetyMultiplier: 1.15, snoozeMinutes: 5 },
      serviceArea: { enabled: false, city: 'الرياض', radiusKm: 15 },
      push: { enabled: false },
      supabase: { enabled: false },
      saas: { baseDomain: 'mken.live', useSubdomains: true },
      whatsappApi: { enabled: !!(customFeatures && customFeatures.hasWhatsApp) },
      payment: { enabled: false }
    };

    defaultTenantConfig.subscription = {
      tier: subscription_tier || 'basic',
      customFeatures: sanitizeCustomFeatures(customFeatures),
      pricing: sanitizeSubscriptionPricing(pricing)
    };

    const insertObj = {
      tenant_slug: slugClean,
      owner_id: user.id,
      business_name: businessName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      subscription_end: oneYear.toISOString(),
      config_data: defaultTenantConfig,
      subscription_status: 'active'
    };

    let clientData;
    const insertRes = await supabase
      .from('mken_saas_clients')
      .insert({
        ...insertObj,
        civil_registry_number: civilRegistryNumber.trim(),
        commercial_registry_number: commercialRegistryNumber.trim(),
        tax_number: taxNumber ? taxNumber.trim() : null,
        security_attachment: securityAttachment ? securityAttachment.trim() : null,
        has_security_attachment: !!securityAttachment,
        subscription_tier: subscription_tier || 'basic'
      })
      .select()
      .single();

    if (insertRes.error) {
      const errMessage = insertRes.error.message || '';
      if (insertRes.error.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
        console.warn('Database columns missing during registration, running fallback insert...');
        const fallbackInsert = await supabase
          .from('mken_saas_clients')
          .insert(insertObj)
          .select()
          .single();

        if (fallbackInsert.error) {
          await supabase.auth.admin.deleteUser(user.id);
          throw fallbackInsert.error;
        }
        clientData = fallbackInsert.data;
      } else {
        await supabase.auth.admin.deleteUser(user.id);
        throw insertRes.error;
      }
    } else {
      clientData = insertRes.data;
    }

    return res.status(200).json({ success: true, client: clientData });
  }

  if (action === 'extend-client') {
    const { tenantSlug, months } = req.body || {};
    if (!tenantSlug || !months) {
      return res.status(400).json({ error: 'مطلوب معرّف العميل وعدد الأشهر المراد إضافتها' });
    }

    let client;
    const resQuery = await supabase
      .from('mken_saas_clients')
      .select('subscription_end, phone, business_name, subscription_tier, config_data, saved_config_data')
      .eq('tenant_slug', tenantSlug)
      .single();

    if (resQuery.error) {
      const errMessage = resQuery.error.message || '';
      if (resQuery.error.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
        const fallbackQuery = await supabase
          .from('mken_saas_clients')
          .select('subscription_end, phone, business_name, config_data')
          .eq('tenant_slug', tenantSlug)
          .single();

        if (fallbackQuery.error) throw fallbackQuery.error;
        client = fallbackQuery.data ? {
          ...fallbackQuery.data,
          subscription_tier: 'basic'
        } : null;
      } else {
        throw resQuery.error;
      }
    } else {
      client = resQuery.data;
    }

    let currentEnd = new Date(client.subscription_end);
    if (isNaN(currentEnd.getTime()) || currentEnd < new Date()) {
      currentEnd = new Date();
    }

    const mInt = parseInt(months, 10);
    currentEnd.setMonth(currentEnd.getMonth() + mInt);

    const PLAN_PRICES = {
      saver: { monthly: null, annual: 898, annualOnly: true },
      pro: { monthly: 169, annual: 1599, annualOnly: false },
      ultra: { monthly: 219, annual: 1999, annualOnly: false },
      ultimate: { monthly: 259, annual: 2399, annualOnly: false }
    };
    const LEGACY_MAP = {
      lite: 'saver', basic: 'saver', starter: 'saver', web_page_only: 'saver',
      growth: 'pro', trial: 'pro', free: 'pro',
      business: 'ultra',
      custom: 'ultimate', unlimited: 'ultimate', enterprise: 'ultimate'
    };
    const baseCfg = (client && client.saved_config_data && typeof client.saved_config_data === 'object')
      ? client.saved_config_data
      : ((client && client.config_data && typeof client.config_data === 'object') ? client.config_data : null);
    const existingSub = (baseCfg && baseCfg.subscription && typeof baseCfg.subscription === 'object')
      ? baseCfg.subscription
      : null;
    const rawPlan = String(body.planId || body.plan || (existingSub && (existingSub.planId || existingSub.plan || existingSub.tier)) || (client && client.subscription_tier) || 'saver').trim().toLowerCase();
    const canonicalPlan = PLAN_PRICES[rawPlan] ? rawPlan : (LEGACY_MAP[rawPlan] || 'saver');
    const gfPrice = existingSub ? Number(existingSub.grandfatheredRenewalPriceSar) : NaN;
    const gfRemaining = existingSub ? Number(existingSub.grandfatheredRenewalRemaining) : NaN;
    const gfPlanRaw = existingSub && existingSub.grandfatheredRenewalPlanId
      ? String(existingSub.grandfatheredRenewalPlanId).trim().toLowerCase()
      : 'saver';
    const gfPlan = PLAN_PRICES[gfPlanRaw] ? gfPlanRaw : (LEGACY_MAP[gfPlanRaw] || 'saver');
    const useGrandfatheredPrice =
      Number.isFinite(gfPrice) && gfPrice > 0 &&
      Number.isFinite(gfRemaining) && gfRemaining > 0 &&
      gfPlan === canonicalPlan;
    const getSaaSPrice = (m) => {
      const p = PLAN_PRICES[canonicalPlan];
      if (p.annualOnly) return useGrandfatheredPrice ? gfPrice : p.annual;
      if (m === 1) return p.monthly;
      if (m === 12) return useGrandfatheredPrice ? gfPrice : p.annual;
      return Math.ceil(m * p.annual / 12);
    };
    const effectiveMonths = PLAN_PRICES[canonicalPlan].annualOnly ? 12 : mInt;
    const amount = getSaaSPrice(effectiveMonths);

    const nowIso = new Date().toISOString();
    const updatePayload = {
      subscription_end: currentEnd.toISOString(),
      subscription_status: 'active',
      updated_at: nowIso
    };
    if (baseCfg && existingSub && (useGrandfatheredPrice || (Number.isFinite(gfRemaining) && gfRemaining > 0 && gfPlan !== canonicalPlan))) {
      updatePayload.config_data = {
        ...baseCfg,
        subscription: {
          ...existingSub,
          grandfatheredRenewalRemaining: useGrandfatheredPrice ? Math.max(0, Math.floor(gfRemaining) - 1) : 0,
          grandfatheredRenewalConsumedAt: nowIso
        }
      };
      if (client && client.saved_config_data) {
        updatePayload.saved_config_data = null;
      }
    }

    const { error: updateErr } = await supabase
      .from('mken_saas_clients')
      .update(updatePayload)
      .eq('tenant_slug', tenantSlug);

    if (updateErr) throw updateErr;

    const invoiceId = 'inv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const { error: invoiceErr } = await supabase
      .from('mken_saas_invoices')
      .insert({
        id: invoiceId,
        tenant_slug: tenantSlug,
        amount: amount,
        months: mInt,
        status: 'paid',
        payment_id: 'manual_' + Date.now().toString(36),
        payment_method: 'manual',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      });

    if (invoiceErr) console.error(invoiceErr);

    try {
      const { data: defaultTenant } = await supabase
        .from('mken_saas_clients')
        .select('config_data')
        .eq('tenant_slug', 'default')
        .maybeSingle();

      const masterConfig = defaultTenant ? defaultTenant.config_data : {};
      const waConfig = masterConfig.whatsappApi || {};

      if (waConfig.enabled && client.phone) {
        const cleanPhone = (p) => {
          let digits = (p || '').replace(/\D/g, '');
          if (!digits) return '';
          if (digits.indexOf('966') === 0) return digits;
          if (digits.indexOf('0') === 0) return '966' + digits.slice(1);
          if (digits.length === 9) return '966' + digits;
          return digits;
        };
        const phone = cleanPhone(client.phone);
        if (phone) {
          const formattedDate = currentEnd.toLocaleDateString('ar-EG', {
            year: 'numeric', month: 'long', day: 'numeric'
          });
          const messageText = `فاتورة تجديد اشتراك منصة مكِّن 🧾\n\nشريكنا الموقر في (${client.business_name || tenantSlug})، تم إصدار وتأكيد فاتورة تمديد الاشتراك بنجاح:\n\n- رقم الفاتورة: ${invoiceId}\n- قيمة الفاتورة: ${amount} ريال سعودي\n- مدة التمديد: ${mInt} أشهر\n- تاريخ انتهاء الاشتراك الجديد: ${formattedDate}\n\nشكراً لثقتكم بنا شريكنا المتميز! 🎉`;

          if (waConfig.provider === 'ultramsg' && waConfig.instanceId) {
            const url = `https://api.ultramsg.com/${waConfig.instanceId}/messages/chat`;
            const params = new URLSearchParams();
            params.append('token', decryptTenantSecret(waConfig.token));
            params.append('to', phone);
            params.append('body', messageText);
            await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: params.toString()
            });
          }
        }
      }
    } catch (waErr) {
      console.error(waErr.message);
    }

    return res.status(200).json({ success: true, newEnd: currentEnd.toISOString(), invoiceId });
  }

  if (action === 'change-tier') {
    const { tenantSlug, tier } = req.body || {};
    if (!tenantSlug || !tier) {
      return res.status(400).json({ error: 'مطلوب معرّف العميل وباقة الاشتراك المطلوبة' });
    }

    const { error: updateErr } = await supabase
      .from('mken_saas_clients')
      .update({ subscription_tier: tier, updated_at: new Date().toISOString() })
      .eq('tenant_slug', tenantSlug);

    if (updateErr) {
      const errMessage = updateErr.message || '';
      if (updateErr.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
        return res.status(400).json({ error: 'مطلوب ترقية قاعدة البيانات (SQL Upgrade) لتغيير الباقة.' });
      }
      throw updateErr;
    }
    return res.status(200).json({ success: true, tier: tier });
  }

  if (action === 'reset-client-password') {
    const { tenantSlug, newPassword } = req.body || {};
    if (!tenantSlug || !newPassword) {
      return res.status(400).json({ error: 'مطلوب معرّف العميل وكلمة المرور الجديدة' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
    }

    const slugClean = tenantSlug.trim().toLowerCase();
    const { data: client, error: fetchErr } = await supabase
      .from('mken_saas_clients')
      .select('owner_id, email')
      .eq('tenant_slug', slugClean)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!client) {
      return res.status(404).json({ error: 'العميل غير موجود' });
    }

    // Existing auth user: update the password instantly (no email needed)
    if (client.owner_id) {
      const { error: updErr } = await supabase.auth.admin.updateUserById(client.owner_id, {
        password: String(newPassword),
      });
      if (updErr) throw updErr;
      return res.status(200).json({ success: true, email: client.email, created: false });
    }

    // Legacy client without a login account: create one and link it
    if (!client.email) {
      return res.status(400).json({ error: 'لا يوجد بريد إلكتروني مسجّل لهذا العميل لإنشاء حساب دخول.' });
    }
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: client.email,
      password: String(newPassword),
      email_confirm: true,
    });
    if (createErr) throw createErr;

    const { error: linkErr } = await supabase
      .from('mken_saas_clients')
      .update({ owner_id: created.user.id, updated_at: new Date().toISOString() })
      .eq('tenant_slug', slugClean);
    if (linkErr) throw linkErr;

    return res.status(200).json({ success: true, email: client.email, created: true });
  }

  if (action === 'delete-client') {
    const { tenantSlug } = req.body || {};
    if (!tenantSlug) {
      return res.status(400).json({ error: 'مطلوب معرّف العميل للحذف' });
    }

    const { data: client, error: fetchErr } = await supabase
      .from('mken_saas_clients')
      .select('owner_id')
      .eq('tenant_slug', tenantSlug)
      .maybeSingle();

    if (fetchErr) throw fetchErr;

    const { error: deleteErr } = await supabase
      .from('mken_saas_clients')
      .delete()
      .eq('tenant_slug', tenantSlug);

    if (deleteErr) throw deleteErr;

    if (client && client.owner_id) {
      await supabase.auth.admin.deleteUser(client.owner_id);
    }

    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'العملية المطلوبة غير مدعومة' });
}

/** تسجيل تجريبي عام — 14 يوم، باقة نمو، بدون PIN إداري */
async function handleRegisterTrial(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { tenantSlug, businessName, email, password, phone, activityId } = req.body || {};
  if (!tenantSlug || !businessName || !email || !password || !phone) {
    return res.status(400).json({ error: 'جميع الحقول الأساسية مطلوبة' });
  }

  const slugClean = tenantSlug.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slugClean) || slugClean.length < 3) {
    return res.status(400).json({ error: 'رابط الموقع: أحرف إنجليزية صغيرة وأرقام وشرطات فقط (3 أحرف على الأقل)' });
  }

  const reserved = ['default', 'demo', 'admin', 'api', 'www', 'license', 'licenses', 'mken'];
  if (reserved.indexOf(slugClean) !== -1) {
    return res.status(400).json({ error: 'هذا المعرّف محجوز، اختر اسماً آخر' });
  }

  if (String(password).length < 6) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
  }

  const supabase = createClient(sbEnv.getSupabaseUrl(), sbEnv.getSupabaseServiceKey());

  const { data: existing, error: checkErr } = await supabase
    .from('mken_saas_clients')
    .select('id')
    .eq('tenant_slug', slugClean)
    .maybeSingle();

  if (checkErr) throw checkErr;
  if (existing) {
    return res.status(400).json({ error: 'معرّف الرابط محجوز لعميل آخر، اختر اسماً آخر.' });
  }

  const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
    email: email.trim(),
    password: password,
    email_confirm: true,
  });

  if (authErr) {
    return res.status(400).json({ error: authErr.message || 'فشل إنشاء حساب المستخدم' });
  }

  const user = authData.user;
  const now = new Date();
  const trialEnd = trialSub.trialEndDate(now);
  const configData = trialSub.buildTrialTenantConfig({
    businessName: businessName.trim(),
    phone: phone.trim(),
    activityId: activityId || 'tech-digital',
    trialEndsAt: trialEnd.toISOString(),
  });

  const insertObj = {
    tenant_slug: slugClean,
    owner_id: user.id,
    business_name: businessName.trim(),
    email: email.trim(),
    phone: phone.trim(),
    subscription_start: now.toISOString(),
    subscription_end: trialEnd.toISOString(),
    config_data: configData,
    subscription_status: 'trial',
    subscription_tier: 'growth',
  };

  let clientData;
  const insertRes = await supabase
    .from('mken_saas_clients')
    .insert(insertObj)
    .select()
    .single();

  if (insertRes.error) {
    const errMessage = insertRes.error.message || '';
    if (insertRes.error.code === '42703' || errMessage.includes('column') || errMessage.includes('does not exist')) {
      const fallbackObj = {
        tenant_slug: slugClean,
        owner_id: user.id,
        business_name: businessName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        subscription_end: trialEnd.toISOString(),
        config_data: configData,
        subscription_status: 'trial',
      };
      const fallbackInsert = await supabase
        .from('mken_saas_clients')
        .insert(fallbackObj)
        .select()
        .single();

      if (fallbackInsert.error) {
        await supabase.auth.admin.deleteUser(user.id);
        throw fallbackInsert.error;
      }
      clientData = fallbackInsert.data;
    } else {
      await supabase.auth.admin.deleteUser(user.id);
      throw insertRes.error;
    }
  } else {
    clientData = insertRes.data;
  }

  const siteUrl = 'https://' + slugClean + '.mken.live/';
  const adminUrl = siteUrl + 'admin';

  return res.status(200).json({
    success: true,
    client: clientData,
    trialDays: trialSub.TRIAL_DAYS,
    trialEndsAt: trialEnd.toISOString(),
    siteUrl: siteUrl,
    adminUrl: adminUrl,
  });
}

async function handlePublicConfig(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const supabase = createServiceClient();
  if (!supabase) {
    return res.status(503).json({ error: 'Database service key is not configured' });
  }

  const rawTenant = (req.query && (req.query.tenant || req.query.tenantSlug)) || 'default';
  const slug = String(rawTenant).trim().toLowerCase() || 'default';
  if (slug === '_mken_platform') {
    return res.status(404).json({ success: false, config: null });
  }

  let row = null;
  const primary = await supabase
    .from('mken_saas_clients')
    .select('tenant_slug, business_name, email, phone, subscription_status, subscription_start, subscription_end, subscription_tier, config_data')
    .eq('tenant_slug', slug)
    .maybeSingle();

  if (primary.error) {
    const msg = primary.error.message || '';
    if (primary.error.code === '42703' || msg.includes('column') || msg.includes('does not exist')) {
      const fallback = await supabase
        .from('mken_saas_clients')
        .select('tenant_slug, business_name, email, phone, subscription_status, subscription_end, config_data')
        .eq('tenant_slug', slug)
        .maybeSingle();
      if (fallback.error) throw fallback.error;
      row = fallback.data;
    } else {
      throw primary.error;
    }
  } else {
    row = primary.data;
  }

  if (!row) {
    return res.status(200).json({ success: false, config: null });
  }

  const data = scrubPublicConfigData(row.config_data);
  if (slug !== 'default') {
    if (!data.brand) {
      data.brand = {
        name: row.business_name || '',
        tagline: 'مرحباً بك في موقعنا',
        logo: ''
      };
    } else if (!data.brand.name || data.brand.name === 'مكن' || data.brand.name === 'رونق') {
      data.brand.name = row.business_name || data.brand.name || '';
    }
    if (!data.phone || data.phone === '966543530333') {
      data.phone = row.phone || data.phone || '';
    }
  }

  const originalSub = data.subscription || {};
  data.subscription = {
    status: row.subscription_status,
    start: row.subscription_start || null,
    end: row.subscription_end,
    businessName: row.business_name,
    email: row.email,
    phone: row.phone,
    tenantSlug: row.tenant_slug,
    tier: row.subscription_tier || 'basic',
    customFeatures: originalSub.customFeatures || null
  };

  return res.status(200).json({ success: true, config: data });
}

async function handleCoachingUpdate(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const supabase = createServiceClient();
  if (!supabase) {
    return res.status(503).json({ error: 'Database service key is not configured' });
  }

  const body = req.body || {};
  const slug = String(body.tenantSlug || 'default').trim().toLowerCase();
  const coachingType = String(body.coachingType || '').trim();
  const sectionData = body.sectionData;
  if (!COACHING_KEYS.has(coachingType) || !sectionData || typeof sectionData !== 'object') {
    return res.status(400).json({ error: 'Invalid coachingType or sectionData' });
  }

  let authorized = false;
  if (verifyCoachToken(body.coachToken, slug, coachingType)) {
    authorized = true;
  } else {
    const pin = body.pin || req.headers['x-admin-pin'];
    if (isValidAdminPin(pin)) {
      authorized = true;
    } else {
      const user = await resolveBearerUser(req, supabase);
      if (user) {
        const userEmail = String(user.email || '').trim().toLowerCase();
        if (isSuperAdminEmail(userEmail)) {
          authorized = true;
        } else {
          const { data: ownerRow } = await supabase
            .from('mken_saas_clients')
            .select('owner_id')
            .eq('tenant_slug', slug)
            .maybeSingle();
          if (ownerRow && ownerRow.owner_id === user.id) {
            authorized = true;
          }
        }
      }
    }
  }

  if (!authorized) {
    return res.status(401).json({ error: 'غير مصرح بتحديث هذا القسم' });
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('mken_saas_clients')
    .select('config_data')
    .eq('tenant_slug', slug)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) {
    return res.status(404).json({ error: 'المنشأة غير موجودة' });
  }

  const currentConfig = (existing.config_data && typeof existing.config_data === 'object')
    ? JSON.parse(JSON.stringify(existing.config_data))
    : {};
  const prevSection = (currentConfig[coachingType] && typeof currentConfig[coachingType] === 'object')
    ? currentConfig[coachingType]
    : {};
  const nextSection = JSON.parse(JSON.stringify(sectionData));
  if (!nextSection.coachPin && prevSection.coachPin) {
    nextSection.coachPin = prevSection.coachPin;
  }
  currentConfig[coachingType] = nextSection;

  const { error: updErr } = await supabase
    .from('mken_saas_clients')
    .update({ config_data: currentConfig, updated_at: new Date().toISOString() })
    .eq('tenant_slug', slug);

  if (updErr) throw updErr;
  return res.status(200).json({ success: true });
}

function normalizePollPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.indexOf('966') === 0 && digits.length >= 12) return digits;
  if (digits.indexOf('05') === 0 && digits.length === 10) return '966' + digits.slice(1);
  if (digits.indexOf('5') === 0 && digits.length === 9) return '966' + digits;
  return digits;
}

async function handleCoachingVote(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const supabase = createServiceClient();
  if (!supabase) {
    return res.status(503).json({ error: 'Database service key is not configured' });
  }

  const body = req.body || {};
  const slug = String(body.tenantSlug || 'default').trim().toLowerCase();
  const coachingType = String(body.coachingType || '').trim();
  const timeId = String(body.timeId || '').trim();
  const locId = String(body.locId || '').trim();
  const voterName = String(body.voterName || '').trim();
  const formattedPhone = normalizePollPhone(body.voterPhone);

  if (coachingType !== 'hockeyCoaching' && coachingType !== 'footballCoaching') {
    return res.status(400).json({ error: 'Invalid coachingType' });
  }
  if (!timeId || !locId || !voterName || !formattedPhone) {
    return res.status(400).json({ error: 'Missing required vote fields' });
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('mken_saas_clients')
    .select('config_data')
    .eq('tenant_slug', slug)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) {
    return res.status(404).json({ error: 'المنشأة غير موجودة' });
  }

  const currentConfig = (existing.config_data && typeof existing.config_data === 'object')
    ? JSON.parse(JSON.stringify(existing.config_data))
    : {};
  const section = currentConfig[coachingType];
  const poll = section && section.activePoll;
  if (!poll || poll.status !== 'active') {
    return res.status(400).json({ error: 'لا يوجد تصويت نشط حالياً' });
  }

  const votedPhones = Array.isArray(poll.votedPhones) ? poll.votedPhones : [];
  if (votedPhones.some(function (p) { return normalizePollPhone(p) === formattedPhone; })) {
    return res.status(409).json({ error: 'لقد قمت بالتصويت مسبقاً بهذا الرقم!' });
  }

  const players = Array.isArray(section.players) ? section.players : [];
  const existingPlayer = players.find(function (p) { return normalizePollPhone(p.phone) === formattedPhone; });
  if (existingPlayer && existingPlayer.status === 'expired') {
    return res.status(403).json({ error: 'انتهت عضويتك — تواصل مع الكوتش لإعادة التفعيل.' });
  }

  const timeOpt = (poll.timings || []).find(function (t) { return t.id === timeId; });
  const locOpt = (poll.locations || []).find(function (l) { return l.id === locId; });
  if (!timeOpt || !locOpt) {
    return res.status(400).json({ error: 'خيار التصويت غير صالح' });
  }

  timeOpt.votes = Number(timeOpt.votes || 0) + 1;
  locOpt.votes = Number(locOpt.votes || 0) + 1;
  votedPhones.push(formattedPhone);
  poll.votedPhones = votedPhones;

  if (!existingPlayer) {
    players.push({
      id: 'pl-' + Date.now(),
      name: voterName,
      phone: formattedPhone,
      status: 'active'
    });
  } else if (existingPlayer.name !== voterName) {
    existingPlayer.name = voterName;
  }
  section.players = players;
  currentConfig[coachingType] = section;

  const { error: updErr } = await supabase
    .from('mken_saas_clients')
    .update({ config_data: currentConfig, updated_at: new Date().toISOString() })
    .eq('tenant_slug', slug);

  if (updErr) throw updErr;

  const safeSection = JSON.parse(JSON.stringify(section));
  delete safeSection.coachPin;
  return res.status(200).json({ success: true, coachingData: safeSection });
}

async function handleTenantClient(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const supabase = createServiceClient();
  if (!supabase) {
    return res.status(503).json({ error: 'Database service key is not configured' });
  }

  const body = req.body || {};
  const action = String(body.action || '').trim();
  const pin = body.pin || req.headers['x-admin-pin'];
  const pinValid = isValidAdminPin(pin);
  const user = pinValid ? null : await resolveBearerUser(req, supabase);

  if (!pinValid && !user) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
  }

  const userEmail = user && user.email ? String(user.email).trim().toLowerCase() : '';
  const isSuper = pinValid || isSuperAdminEmail(userEmail);

  if (action === 'resolve-session') {
    if (!user) {
      return res.status(200).json({ success: true, tenantSlug: 'admin', email: '', isSuperAdmin: true });
    }
    if (isSuper) {
      const { data: adminTenant } = await supabase
        .from('mken_saas_clients')
        .select('tenant_slug')
        .eq('tenant_slug', 'admin')
        .maybeSingle();
      return res.status(200).json({
        success: true,
        tenantSlug: (adminTenant && adminTenant.tenant_slug) || 'admin',
        email: userEmail,
        isSuperAdmin: true
      });
    }

    const { data: byOwner, error: ownerErr } = await supabase
      .from('mken_saas_clients')
      .select('tenant_slug')
      .eq('owner_id', user.id)
      .limit(1)
      .maybeSingle();
    if (ownerErr) throw ownerErr;
    if (byOwner && byOwner.tenant_slug) {
      return res.status(200).json({
        success: true,
        tenantSlug: byOwner.tenant_slug,
        email: userEmail,
        isSuperAdmin: false
      });
    }

    if (user.email_confirmed_at) {
      const { data: byEmail, error: emailErr } = await supabase
        .from('mken_saas_clients')
        .select('id, tenant_slug, owner_id')
        .eq('email', userEmail)
        .limit(1)
        .maybeSingle();
      if (emailErr) throw emailErr;
      if (byEmail && !byEmail.owner_id) {
        const { error: linkErr } = await supabase
          .from('mken_saas_clients')
          .update({ owner_id: user.id, updated_at: new Date().toISOString() })
          .eq('id', byEmail.id)
          .is('owner_id', null);
        if (!linkErr) {
          return res.status(200).json({
            success: true,
            tenantSlug: byEmail.tenant_slug,
            email: userEmail,
            isSuperAdmin: false
          });
        }
      }
    }

    return res.status(404).json({
      success: false,
      error: 'لا يوجد نشاط تجاري مرتبط بهذا البريد الإلكتروني.'
    });
  }

  if (action === 'save-config') {
    const slugClean = String(body.tenantSlug || 'default').trim().toLowerCase();
    const configData = body.configData;
    if (!configData || typeof configData !== 'object' || !slugClean) {
      return res.status(400).json({ error: 'Missing configData or tenantSlug' });
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('mken_saas_clients')
      .select('id, owner_id, config_data')
      .eq('tenant_slug', slugClean)
      .maybeSingle();
    if (fetchErr) throw fetchErr;

    if (!existing) {
      if (!isSuper) {
        return res.status(403).json({ error: 'غير مصرح بإنشاء هذا النشاط' });
      }
      const oneYear = new Date();
      oneYear.setFullYear(oneYear.getFullYear() + 1);
      const { error: insertErr } = await supabase
        .from('mken_saas_clients')
        .insert({
          tenant_slug: slugClean,
          business_name: (configData.brand && configData.brand.name) || 'منشأة جديدة',
          email: slugClean + '@mken.com',
          phone: configData.phone || '966543530333',
          subscription_end: oneYear.toISOString(),
          config_data: configData,
          subscription_status: 'active'
        });
      if (insertErr) throw insertErr;
      return res.status(200).json({ success: true });
    }

    if (!isSuper && existing.owner_id !== user.id) {
      return res.status(403).json({ error: 'غير مصرح بتعديل بيانات منشأة أخرى' });
    }

    const mergedConfig = mergePreservingServerSecrets(existing.config_data, configData);
    const { error: updErr } = await supabase
      .from('mken_saas_clients')
      .update({
        config_data: mergedConfig,
        updated_at: new Date().toISOString()
      })
      .eq('tenant_slug', slugClean);
    if (updErr) throw updErr;

    return res.status(200).json({ success: true });
  }

  if (action === 'renew-subscription') {
    const slugClean = String(body.tenantSlug || '').trim().toLowerCase();
    const months = parseInt(body.months, 10) || 12;
    const paymentId = body.paymentId ? String(body.paymentId).trim() : '';
    if (!slugClean || months < 1 || months > 60) {
      return res.status(400).json({ error: 'معرّف المنشأة وعدد الأشهر مطلوبان' });
    }

    const { data: client, error: fetchErr } = await supabase
      .from('mken_saas_clients')
      .select('owner_id, subscription_end, saved_config_data')
      .eq('tenant_slug', slugClean)
      .maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!client) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    if (!isSuper && client.owner_id !== user.id) {
      return res.status(403).json({ error: 'غير مصرح بتجديد اشتراك منشأة أخرى' });
    }

    if (!isSuper) {
      const moyasarSecret = String(process.env.MOYASAR_SECRET_KEY || '').trim();
      if (!paymentId) {
        return res.status(403).json({ error: 'التجديد اليدوي متاح للإدارة العليا فقط؛ يرجى إتمام السداد أولاً.' });
      }
      if (moyasarSecret) {
        const auth = Buffer.from(moyasarSecret + ':').toString('base64');
        const payRes = await fetch('https://api.moyasar.com/v1/payments/' + encodeURIComponent(paymentId), {
          headers: { Authorization: 'Basic ' + auth }
        });
        if (!payRes.ok) {
          return res.status(400).json({ error: 'تعذّر التحقق من عملية الدفع' });
        }
        const payJson = await payRes.json();
        const payStatus = String((payJson && payJson.status) || '').toLowerCase();
        const paySlug = String((payJson && payJson.metadata && payJson.metadata.tenant_slug) || '').trim().toLowerCase();
        if ((payStatus !== 'paid' && payStatus !== 'captured') || (paySlug && paySlug !== slugClean)) {
          return res.status(400).json({ error: 'حالة الدفع غير مكتملة أو لا تخص هذه المنشأة' });
        }
      }
    }

    let currentEnd = new Date(client.subscription_end);
    if (isNaN(currentEnd.getTime()) || currentEnd < new Date()) {
      currentEnd = new Date();
    }
    currentEnd.setMonth(currentEnd.getMonth() + months);

    const updateFields = {
      subscription_status: 'active',
      subscription_end: currentEnd.toISOString(),
      updated_at: new Date().toISOString()
    };
    if (client.saved_config_data) {
      updateFields.config_data = client.saved_config_data;
      updateFields.saved_config_data = null;
    }

    const { error: updErr } = await supabase
      .from('mken_saas_clients')
      .update(updateFields)
      .eq('tenant_slug', slugClean);
    if (updErr) throw updErr;

    return res.status(200).json({ success: true, newEnd: currentEnd.toISOString() });
  }

  return res.status(400).json({ error: 'العملية المطلوبة غير مدعومة' });
}

async function handleRegisterClientPublic(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  const supabase = createServiceClient();
  if (!supabase) {
    return res.status(503).json({ error: 'Database service key is not configured' });
  }

  const { tenantSlug, businessName, email, password, phone, configData } = req.body || {};
  if (!tenantSlug || !businessName || !email || !password || !phone) {
    return res.status(400).json({ error: 'جميع الحقول الأساسية مطلوبة' });
  }

  const slugClean = String(tenantSlug).trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slugClean) || slugClean.length < 3) {
    return res.status(400).json({ error: 'رابط الموقع: أحرف إنجليزية صغيرة وأرقام وشرطات فقط (3 أحرف على الأقل)' });
  }
  const reserved = ['default', 'demo', 'admin', 'api', 'www', 'license', 'licenses', 'mken', '_mken_platform'];
  if (reserved.indexOf(slugClean) !== -1) {
    return res.status(400).json({ error: 'معرّف الرابط (Tenant Slug) محجوز، اختر اسماً آخر.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
  }

  const { data: existing, error: checkErr } = await supabase
    .from('mken_saas_clients')
    .select('id')
    .eq('tenant_slug', slugClean)
    .maybeSingle();
  if (checkErr) throw checkErr;
  if (existing) {
    return res.status(409).json({ error: 'معرّف الرابط (Tenant Slug) محجوز لعميل آخر، اختر اسماً آخر.' });
  }

  const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
    email: String(email).trim(),
    password: String(password),
    email_confirm: true
  });
  if (authErr || !authData || !authData.user) {
    return res.status(400).json({ error: (authErr && authErr.message) || 'فشل تسجيل حساب المستخدم.' });
  }

  const user = authData.user;
  const oneYear = new Date();
  oneYear.setFullYear(oneYear.getFullYear() + 1);

  const safeConfig = (configData && typeof configData === 'object') ? configData : {};
  const defaultTenantConfig = Object.assign({}, safeConfig, {
    phone: String(phone).trim(),
    brand: {
      name: String(businessName).trim(),
      tagline: (safeConfig.brand && safeConfig.brand.tagline) || 'مرحباً بك في موقعك الجديد',
      logo: (safeConfig.brand && safeConfig.brand.logo) || ''
    }
  });

  const { error: insertErr } = await supabase
    .from('mken_saas_clients')
    .insert({
      tenant_slug: slugClean,
      owner_id: user.id,
      business_name: String(businessName).trim(),
      email: String(email).trim(),
      phone: String(phone).trim(),
      subscription_end: oneYear.toISOString(),
      config_data: defaultTenantConfig,
      subscription_status: 'active'
    });

  if (insertErr) {
    await supabase.auth.admin.deleteUser(user.id);
    throw insertErr;
  }

  return res.status(200).json({ success: true, tenantSlug: slugClean });
}

// ─── MAIN HANDLER ───
module.exports = async function handler(req, res) {
  if (await handleCors(req, res)) return;

  // Parse custom routing parameter "type"
  let type = (req.query && req.query.type) || '';
  if (!type) {
    const url = req.url || '';
    if (url.indexOf('supabase-config') !== -1) {
      type = 'supabase-config';
    } else if (url.indexOf('register-trial') !== -1) {
      type = 'register-trial';
    } else if (url.indexOf('register-client-public') !== -1) {
      type = 'register-client-public';
    } else if (url.indexOf('public-config') !== -1) {
      type = 'public-config';
    } else if (url.indexOf('coaching-update') !== -1) {
      type = 'coaching-update';
    } else if (url.indexOf('coaching-vote') !== -1) {
      type = 'coaching-vote';
    } else if (url.indexOf('tenant-client') !== -1) {
      type = 'tenant-client';
    } else if (url.indexOf('admin-login') !== -1) {
      type = 'admin-login';
    }
  }

  // Only enforce database environment configuration on routes that strictly require it
  if (type !== 'supabase-config' && type !== 'admin-login') {
    const supabaseUrl = sbEnv.getSupabaseUrl();
    const supabaseKey = sbEnv.getSupabaseServiceKey();
    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({ error: 'Database configuration error' });
    }
  }

  try {
    if (type === 'supabase-config') {
      if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }
      return res.status(200).json({
        supabaseUrl: sbEnv.getSupabaseUrl(),
        supabaseKey: sbEnv.getSupabaseAnonKey(),
        enabled: sbEnv.hasSupabaseClientConfig(),
      });
    }

    if (type === 'public-config') {
      return await handlePublicConfig(req, res);
    }

    if (type === 'coaching-update') {
      return await handleCoachingUpdate(req, res);
    }

    if (type === 'coaching-vote') {
      return await handleCoachingVote(req, res);
    }

    if (type === 'tenant-client') {
      return await handleTenantClient(req, res);
    }

    if (type === 'register-client-public') {
      return await handleRegisterClientPublic(req, res);
    }

    if (type === 'register-trial') {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }
      return await handleRegisterTrial(req, res);
    }

    if (type === 'admin-login') {
      if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }
      return await handleAdminOperations(req, res);
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    if (type === 'login') {
      if (getStep(req) === 'verify') {
        return await handleLoginVerify(req, res);
      }
      return await handleLoginChallenge(req, res);
    }

    if (type === 'register') {
      if (getStep(req) === 'verify') {
        return await handleRegisterVerify(req, res);
      }
      return await handleRegisterChallenge(req, res);
    }

    return res.status(400).json({ error: 'Unknown authentication type' });
  } catch (err) {
    console.error('Authentication process failed:', err.message);
    return res.status(500).json({ error: 'Internal Server Error: ' + err.message });
  }
};
