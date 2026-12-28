const { createClient } = require('@supabase/supabase-js');
const sbEnv = require('../supabase-env');
const licenseIssue = require('../license-issue');
const erpEngine = require('../erp-inventory-engine');
const { decryptTenantSecret } = require('../tenant-secrets');

/**
 * محرك تشفير ZATCA Fatoora Phase 2 وفق معيار TLV Base64
 */
function generateZatcaTLV(sellerName, vatNumber, timestamp, totalWithVat, vatAmount) {
  function getTlvTag(tagNumber, valueString) {
    const valueBuffer = Buffer.from(String(valueString || ''), 'utf8');
    const lengthBuffer = Buffer.from([valueBuffer.length]);
    const tagBuffer = Buffer.from([tagNumber]);
    return Buffer.concat([tagBuffer, lengthBuffer, valueBuffer]);
  }

  const tag1 = getTlvTag(1, sellerName || 'منصة مكّن');
  const tag2 = getTlvTag(2, vatNumber || '300000000000003');
  const tag3 = getTlvTag(3, timestamp || new Date().toISOString());
  const tag4 = getTlvTag(4, Number(totalWithVat || 0).toFixed(2));
  const tag5 = getTlvTag(5, Number(vatAmount || 0).toFixed(2));

  return Buffer.concat([tag1, tag2, tag3, tag4, tag5]).toString('base64');
}

function safeEqual(a, b) {
  const crypto = require('crypto');
  const aBuf = Buffer.from(String(a || ''));
  const bBuf = Buffer.from(String(b || ''));
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const rawBody = req.body || {};
  const expectedWebhookSecret = String(process.env.MOYASAR_WEBHOOK_SECRET || '').trim();
  if (!expectedWebhookSecret) {
    return res.status(500).json({ error: 'Server configuration error: MOYASAR_WEBHOOK_SECRET missing' });
  }
  const providedWebhookSecret = String(
    rawBody.secret_token || (req.headers && req.headers['x-moyasar-secret-token']) || ''
  ).trim();
  if (!providedWebhookSecret || !safeEqual(providedWebhookSecret, expectedWebhookSecret)) {
    return res.status(403).json({ error: 'Forbidden: Invalid Moyasar webhook secret' });
  }

  if (rawBody.type === 'webhook_verification') {
    const whData = (rawBody.data && typeof rawBody.data === 'object') ? rawBody.data : {};
    const webhookId = String(whData.webhook_id || '').trim();
    const verificationCode = String(whData.verification_code || '').trim();
    if (!webhookId || !verificationCode || !/^[a-zA-Z0-9_-]{4,128}$/.test(webhookId)) {
      return res.status(400).json({ error: 'Invalid webhook_verification payload' });
    }
    const moyasarKey = String(process.env.MOYASAR_SECRET_KEY || '').trim();
    if (!moyasarKey) {
      console.warn('[moyasar-webhook] MOYASAR_SECRET_KEY missing; webhook verification requires manual entry', { webhookId, verificationCode });
      return res.status(200).json({ status: 'pending_manual_verification', webhookId });
    }
    try {
      const auth = Buffer.from(`${moyasarKey}:`).toString('base64');
      const verifyRes = await fetch(`https://api.moyasar.com/v1/webhooks/${encodeURIComponent(webhookId)}/verify`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: verificationCode }),
      });
      if (!verifyRes.ok) {
        console.warn('[moyasar-webhook] Moyasar webhook verification call failed; check verificationCode for manual entry', { webhookId, verificationCode, status: verifyRes.status });
        return res.status(200).json({ status: 'pending_manual_verification', webhookId, providerStatus: verifyRes.status });
      }
      return res.status(200).json({ status: 'verified', webhookId });
    } catch (err) {
      console.warn('[moyasar-webhook] Moyasar webhook verification error; check verificationCode for manual entry', { webhookId, verificationCode, error: err && err.message ? err.message : String(err) });
      return res.status(200).json({ status: 'pending_manual_verification', webhookId });
    }
  }

  let payment = (rawBody.data && typeof rawBody.data === 'object') ? rawBody.data : rawBody;
  const paymentId = payment.id || rawBody.id;

  if (!paymentId) {
    return res.status(400).json({ error: 'Missing payment ID in request body' });
  }

  // 1. Secure verification: verify with Moyasar API
  const moyasarSecretKey = process.env.MOYASAR_SECRET_KEY;
  if (!moyasarSecretKey) {
    console.error('CRITICAL ERROR: MOYASAR_SECRET_KEY is not defined in environment variables.');
    return res.status(500).json({ error: 'Server configuration error: payment verification key missing' });
  }

  try {
    console.log(`Verifying payment ${paymentId} with Moyasar API...`);
    const auth = Buffer.from(moyasarSecretKey + ':').toString('base64');
    const response = await fetch(`https://api.moyasar.com/v1/payments/${paymentId}`, {
      headers: { 'Authorization': 'Basic ' + auth }
    });
    if (!response.ok) {
      throw new Error(`Moyasar verification failed with HTTP status ${response.status}`);
    }
    payment = await response.json();
  } catch (err) {
    console.error('Moyasar Payment Verification Error:', err.message);
    return res.status(400).json({ error: 'Failed to verify payment with provider API: ' + err.message });
  }

  const { status, amount, metadata, source } = payment;

  // Check if status is paid or captured
  if (status !== 'paid' && status !== 'captured') {
    return res.status(200).json({ status: 'ignored', reason: `Payment status is ${status || 'unknown'}` });
  }

  // 2. Setup Supabase Client
  const supabaseUrl = sbEnv.getSupabaseUrl();
  const supabaseServiceKey = sbEnv.getSupabaseServiceKey();

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error('Missing Supabase credentials in environment variables');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  const paymentMethod = source ? (source.company || source.type) : 'online';
  const paymentAmount = amount ? (amount / 100) : 0;
  const { appointment_id, order_id, session_id, tenant_slug, type } = metadata || {};
  const slug = tenant_slug || 'default';

  try {
    const resolvedType = type || (appointment_id ? 'booking' : ((order_id || session_id) ? 'order' : 'unknown'));

    if (resolvedType === 'booking') {
      if (!appointment_id) {
        return res.status(400).json({ error: 'Missing appointment_id in payment metadata' });
      }

      // Fetch appointment to check idempotency and price
      const { data: apt, error: aptErr } = await supabase
        .from('mken_appointments')
        .select('payment_amount, payment_status, payment_id')
        .eq('id', appointment_id)
        .maybeSingle();

      if (aptErr) throw aptErr;
      if (!apt) {
        return res.status(400).json({ error: 'Appointment not found in database' });
      }

      // Idempotency check:
      if (apt.payment_status === 'paid' && apt.payment_id === paymentId) {
        return res.status(200).json({ success: true, message: 'Already processed', type: 'booking', id: appointment_id });
      }

      // Price verification:
      const expectedAmount = Number(apt.payment_amount);
      if (Math.abs(paymentAmount - expectedAmount) > 0.01) {
        console.error(`Price discrepancy for booking ${appointment_id}: paid ${paymentAmount}, expected ${expectedAmount}`);
        return res.status(400).json({ error: 'Payment amount mismatch' });
      }

      console.log(`Processing paid booking: ${appointment_id} for tenant: ${slug}`);

      // Update appointment in Supabase
      const { data, error } = await supabase
        .from('mken_appointments')
        .update({
          payment_status: 'paid',
          payment_id: paymentId,
          payment_method: paymentMethod,
          payment_amount: paymentAmount,
          status: 'confirmed',
          updated_at: new Date().toISOString()
        })
        .eq('id', appointment_id)
        .select();

      if (error) throw error;

      if (data && data.length > 0) {
        const aptData = data[0];
        // Fetch tenant WhatsApp settings
        const { data: tenant } = await supabase
          .from('mken_saas_clients')
          .select('config_data')
          .eq('tenant_slug', slug)
          .maybeSingle();

        const config = tenant ? tenant.config_data : null;
        if (config && config.whatsappApi && config.whatsappApi.enabled && config.whatsappApi.sendConfirmation) {
          await sendServerWhatsApp(aptData, 'booking', config, supabase, slug);
        }
      }

      return res.status(200).json({ success: true, type: 'booking', id: appointment_id });

    } else if (resolvedType === 'order') {
      const targetOrderId = order_id;
      const targetSessionId = session_id;

      if (!targetOrderId && !targetSessionId) {
        return res.status(400).json({ error: 'Missing order_id or session_id in payment metadata' });
      }

      // 1. استعلام الطلب أو جلسة الشراء
      let ord = null;
      let session = null;

      if (targetSessionId) {
        const { data: sessData } = await supabase
          .from('mken_checkout_sessions')
          .select('*')
          .eq('id', targetSessionId)
          .maybeSingle();
        session = sessData;
      }

      if (targetOrderId || session) {
        const query = supabase.from('mken_orders').select('*');
        if (targetOrderId) query.eq('id', targetOrderId);
        else if (session) query.eq('checkout_session_id', session.id);
        const { data: ordData } = await query.maybeSingle();
        ord = ordData;
      }

      // التحقق من وجود أحدهما على الأقل
      const activeRecord = ord || session;
      if (!activeRecord) {
        return res.status(400).json({ error: 'Order or checkout session not found in database' });
      }

      const effectiveOrderId = (ord && ord.id) || (session && ('ord_' + session.id.toString().slice(0, 8)));

      // 2. التحقق من الحتمية ومفتاح التكرار (Idempotency)
      if (
        (ord && ord.payment_status === 'paid' && ord.payment_id === paymentId) ||
        (session && session.status === 'paid' && session.payment_id === paymentId)
      ) {
        return res.status(200).json({ success: true, message: 'Already processed', type: 'order', id: effectiveOrderId });
      }

      // 3. التحقق الصارم من السعر (Amount Integrity Check)
      const expectedAmount = Number(
        (session && session.total_amount) || (ord && ord.payment_amount) || 0
      );
      if (Math.abs(paymentAmount - expectedAmount) > 0.01) {
        console.error(`Price discrepancy for order ${effectiveOrderId}: paid ${paymentAmount}, expected ${expectedAmount}`);
        return res.status(400).json({ error: 'Payment amount mismatch' });
      }

      console.log(`Processing paid order: ${effectiveOrderId} for tenant: ${slug}`);

      // 4. جلب إعدادات المنشأة لاستخراج الرقم الضريبي واسم المنشأة لـ ZATCA
      const { data: tenant } = await supabase
        .from('mken_saas_clients')
        .select('business_name, vat_number, config_data')
        .eq('tenant_slug', slug)
        .maybeSingle();

      const merchantName = (tenant && tenant.business_name) || 'متجر مكّن';
      const vatNumber = (tenant && tenant.vat_number) || '300000000000003';
      const nowIso = new Date().toISOString();

      const subtotal = Number((session && session.subtotal) || (ord && ord.subtotal) || (paymentAmount / 1.15));
      const taxAmount = Number((session && session.tax_amount) || (ord && ord.tax_amount) || (paymentAmount - subtotal));
      const orderCurrency = (session && session.currency) || (ord && ord.currency) || 'SAR';
      const currencyRate = Number((session && session.currency_rate) || (ord && ord.currency_rate) || 1.000000);
      const sarTotal = Number((session && session.sar_total) || (ord && ord.sar_total) || paymentAmount);
      const sarTax = orderCurrency !== 'SAR'
        ? (Math.round(taxAmount * currencyRate * 100) / 100)
        : taxAmount;

      // 5. توليد كود ZATCA QR TLV Base64
      const zatcaQrCode = generateZatcaTLV(
        merchantName,
        vatNumber,
        nowIso,
        orderCurrency === 'SAR' ? paymentAmount : sarTotal,
        orderCurrency === 'SAR' ? taxAmount : sarTax
      );

      // 6. تحديث جلسة الدفع mken_checkout_sessions إن وجدت
      if (session && session.id) {
        await supabase
          .from('mken_checkout_sessions')
          .update({
            status: 'paid',
            payment_id: paymentId,
            payment_method: paymentMethod,
            zatca_qr_code: zatcaQrCode,
            updated_at: nowIso
          })
          .eq('id', session.id);
      }

      // 7. تحديث جدول الطلبات mken_orders
      let updatedOrderData = ord;
      if (ord && ord.id) {
        const { data: uOrd, error: uErr } = await supabase
          .from('mken_orders')
          .update({
            payment_status: 'paid',
            payment_id: paymentId,
            payment_method: paymentMethod,
            payment_amount: paymentAmount,
            status: 'confirmed',
            zatca_qr_code: zatcaQrCode,
            updated_at: nowIso
          })
          .eq('id', ord.id)
          .select();
        if (uErr) throw uErr;
        if (uOrd && uOrd.length > 0) updatedOrderData = uOrd[0];
      }

      // 7.5 تثبيت حجز المخزون الذري وتسجيل لقطة التكلفة التاريخية COGS Snapshot في دفتر المخزون
      if (session && session.id) {
        try {
          await erpEngine.commitReservation(slug, session.id, effectiveOrderId, supabase);
          console.log(`[ERP-Suite] Stock committed & COGS snapshot logged for order: ${effectiveOrderId}`);
        } catch (erpErr) {
          console.warn('[ERP-Suite] Reservation commit warning (non-blocking):', erpErr.message);
        }
      }

      // 8. إنشاء فاتورة مبيعات إلكترونية معتمدة في mken_invoices
      const invoiceId = 'inv_' + effectiveOrderId.replace(/^ord_/, '');
      await supabase
        .from('mken_invoices')
        .upsert({
          id: invoiceId,
          tenant_slug: slug,
          customer_name: (activeRecord.customer_name) || 'عميل المتجر',
          customer_phone: (activeRecord.phone || activeRecord.customer_phone) || '',
          items: activeRecord.items || [],
          subtotal: subtotal,
          tax_amount: taxAmount,
          discount: 0,
          total_amount: paymentAmount,
          currency: orderCurrency,
          currency_rate: currencyRate,
          sar_tax_amount: sarTax,
          sar_total_amount: sarTotal,
          payment_status: 'paid',
          payment_method: paymentMethod,
          type: 'simplified_tax_invoice',
          zatca_qr_code: zatcaQrCode,
          created_at: nowIso,
          updated_at: nowIso
        }, { onConflict: 'id' });

      // 9. إرسال إشعار الواتساب التلقائي إن وُجد
      const config = tenant ? tenant.config_data : null;
      if (config && config.whatsappApi && config.whatsappApi.enabled && config.whatsappApi.sendConfirmation && updatedOrderData) {
        await sendServerWhatsApp(updatedOrderData, 'order', config, supabase, slug);
      }

      return res.status(200).json({ success: true, type: 'order', id: effectiveOrderId, zatcaQr: zatcaQrCode });

    } else if (resolvedType === 'saas_billing') {
      const { tenant_slug, months } = metadata || {};
      const slug = tenant_slug || 'default';
      const renewMonths = parseInt(months, 10) || 12;

      // Idempotency check for SaaS renewal:
      const { data: existingInvoice, error: invErr } = await supabase
        .from('mken_saas_invoices')
        .select('id')
        .eq('payment_id', paymentId)
        .maybeSingle();

      if (invErr) throw invErr;
      if (existingInvoice) {
        console.log(`SaaS renewal payment ${paymentId} has already been processed.`);
        return res.status(200).json({ success: true, message: 'Already processed', type: 'saas_billing', tenant: slug });
      }

      const { data: tenant, error: fetchErr } = await supabase
        .from('mken_saas_clients')
        .select('*')
        .eq('tenant_slug', slug)
        .maybeSingle();

      if (fetchErr) throw fetchErr;
      if (!tenant) {
        return res.status(400).json({ error: `Tenant ${slug} not found` });
      }

      // Price verification for SaaS renewal (mirrors src/lib/mken/plans.ts):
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
      const baseCfg = (tenant.saved_config_data && typeof tenant.saved_config_data === 'object')
        ? tenant.saved_config_data
        : ((tenant.config_data && typeof tenant.config_data === 'object') ? tenant.config_data : {});
      const existingSub = (baseCfg.subscription && typeof baseCfg.subscription === 'object')
        ? baseCfg.subscription
        : {};
      const rawPlan = String(
        (metadata && (metadata.plan_id || metadata.plan)) ||
        existingSub.planId || existingSub.plan || existingSub.tier ||
        tenant.subscription_tier ||
        'saver'
      ).trim().toLowerCase();
      const canonicalPlan = PLAN_PRICES[rawPlan] ? rawPlan : (LEGACY_MAP[rawPlan] || 'saver');
      const planSpec = PLAN_PRICES[canonicalPlan];
      const cycleRaw = String((metadata && (metadata.billing_cycle || metadata.billingCycle)) || '').trim().toLowerCase();
      const isAnnual = cycleRaw ? (cycleRaw === 'annual' || cycleRaw === 'yearly' || cycleRaw === '12') : (renewMonths >= 12);
      if (planSpec.annualOnly && !isAnnual) {
        console.error(`Rejected monthly SaaS payment for annual-only plan ${canonicalPlan} (tenant ${slug})`);
        return res.status(400).json({ error: 'Web Page plan is annual-only (898 SAR/year, VAT included)' });
      }
      const gfPrice = Number(existingSub.grandfatheredRenewalPriceSar);
      const gfRemaining = Number(existingSub.grandfatheredRenewalRemaining);
      const gfPlanRaw = existingSub.grandfatheredRenewalPlanId
        ? String(existingSub.grandfatheredRenewalPlanId).trim().toLowerCase()
        : 'saver';
      const gfPlan = PLAN_PRICES[gfPlanRaw] ? gfPlanRaw : (LEGACY_MAP[gfPlanRaw] || 'saver');
      const useGrandfatheredPrice =
        isAnnual &&
        Number.isFinite(gfPrice) && gfPrice > 0 &&
        Number.isFinite(gfRemaining) && gfRemaining > 0 &&
        gfPlan === canonicalPlan;
      const includeDomain = Boolean(metadata && (metadata.include_custom_domain === true || metadata.include_custom_domain === 'true'));
      const domainFee = includeDomain && !(canonicalPlan === 'ultimate' && isAnnual) ? 550 : 0;
      const basePlanPrice = isAnnual ? (useGrandfatheredPrice ? gfPrice : planSpec.annual) : planSpec.monthly;
      const expectedSaaSPrice = basePlanPrice + domainFee;
      if (Math.abs(paymentAmount - expectedSaaSPrice) > 0.01) {
        console.error(`Price discrepancy for SaaS billing for tenant ${slug}: paid ${paymentAmount}, expected ${expectedSaaSPrice}`);
        return res.status(400).json({ error: 'Payment amount mismatch for SaaS subscription' });
      }

      console.log(`Processing SaaS renewal: ${slug} for ${renewMonths} months`);

      let currentEnd = new Date(tenant.subscription_end);
      if (isNaN(currentEnd.getTime()) || currentEnd < new Date()) {
        currentEnd = new Date();
      }
      currentEnd.setMonth(currentEnd.getMonth() + renewMonths);

      const nowIso = new Date().toISOString();
      const updateFields = {
        subscription_status: 'active',
        subscription_end: currentEnd.toISOString(),
        updated_at: nowIso
      };

      const shouldRetireGrandfathered =
        Number.isFinite(gfRemaining) && gfRemaining > 0 && (useGrandfatheredPrice || gfPlan !== canonicalPlan);
      if (shouldRetireGrandfathered) {
        updateFields.config_data = {
          ...baseCfg,
          subscription: {
            ...existingSub,
            tier: canonicalPlan,
            planId: canonicalPlan,
            billingCycle: isAnnual ? 'annual' : 'monthly',
            status: 'active',
            endsAt: currentEnd.toISOString(),
            grandfatheredRenewalRemaining: useGrandfatheredPrice ? Math.max(0, Math.floor(gfRemaining) - 1) : 0,
            grandfatheredRenewalConsumedAt: nowIso
          }
        };
        if (tenant.saved_config_data) {
          updateFields.saved_config_data = null;
        }
      } else if (tenant.saved_config_data) {
        updateFields.config_data = tenant.saved_config_data;
        updateFields.saved_config_data = null;
      }

      // 1. Update subscription status and end date
      const { error: updateErr } = await supabase
        .from('mken_saas_clients')
        .update(updateFields)
        .eq('tenant_slug', slug);

      if (updateErr) throw updateErr;

      // 2. Save Invoice record
      const invoiceId = 'inv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      const { error: invoiceErr } = await supabase
        .from('mken_saas_invoices')
        .insert({
          id: invoiceId,
          tenant_slug: slug,
          amount: paymentAmount,
          months: renewMonths,
          status: 'paid',
          payment_id: paymentId,
          payment_method: paymentMethod
        });

      if (invoiceErr) throw invoiceErr;

      // 2b. Save card token for future recurring renewals when save_card generated one
      if (source && typeof source.token === 'string' && source.token.trim()) {
        const digits = String(source.number || '').replace(/\D/g, '');
        const last4 = digits.length >= 4 ? digits.slice(-4) : null;
        const nowIso = new Date().toISOString();
        await supabase.from('mken_saas_payment_methods').upsert({
          tenant_slug: slug,
          card_token: source.token.trim(),
          card_brand: source.company || source.type || null,
          card_last4: last4,
          auto_renew: true,
          plan_months: renewMonths,
          last_payment_id: paymentId,
          last_renewal_at: nowIso,
          last_renewal_error: null,
          updated_at: nowIso
        }, { onConflict: 'tenant_slug' });
      }

      // 3. Send WhatsApp confirmation using master credentials
      try {
        const { data: defaultTenant } = await supabase
          .from('mken_saas_clients')
          .select('config_data')
          .eq('tenant_slug', 'default')
          .maybeSingle();
        const masterConfig = defaultTenant ? defaultTenant.config_data : {};
        const waConfig = masterConfig.whatsappApi || {};

        if (waConfig.enabled) {
          const phone = cleanPhone(tenant.phone);
          if (phone) {
            const messageText = `تم استلام دفعتك بنجاح لتجديد الاشتراك في منصة مكِّن! 🎉\nتم تجديد اشتراك نشاطك الموقر (${tenant.business_name || slug}) بنجاح لـ ${renewMonths} أشهر.\nتاريخ انتهاء الاشتراك الجديد: ${currentEnd.toLocaleDateString('ar-EG')}.\nشكراً لثقتك بنا!`;
            const waConfigToken = decryptTenantSecret(waConfig.token);
            if (waConfig.provider === 'ultramsg' && waConfig.instanceId) {
              const url = `https://api.ultramsg.com/${waConfig.instanceId}/messages/chat`;
              const params = new URLSearchParams();
              params.append('token', waConfigToken);
              params.append('to', phone);
              params.append('body', messageText);

              await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: params.toString()
              });
            } else if (waConfig.provider === 'twilio' && waConfig.accountSid && waConfig.fromNumber) {
              const url = `https://api.twilio.com/2010-04-01/Accounts/${waConfig.accountSid}/Messages.json`;
              const params = new URLSearchParams();
              params.append('Body', messageText);
              params.append('From', 'whatsapp:' + waConfig.fromNumber.replace(/^\+?/, '+'));
              params.append('To', 'whatsapp:+' + phone);

              await fetch(url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded',
                  'Authorization': 'Basic ' + Buffer.from(waConfig.accountSid + ':' + waConfigToken).toString('base64')
                },
                body: params.toString()
              });
            }
          }
        }
      } catch (err) {
        console.error('Failed to send SaaS billing confirmation WhatsApp:', err.message);
      }

      return res.status(200).json({ success: true, type: 'saas_billing', tenant: slug });

    } else if (resolvedType === 'mken_lite_license') {
      const md = metadata || {};
      const plan = md.plan || 'Lite';
      const billingCycle = md.billing_cycle || md.billingCycle || 'annual';

      // فحص التكرار (idempotency) عبر معرّف الدفعة
      const { data: existingLic, error: exErr } = await supabase
        .from('mken_licenses').select('license_key').eq('payment_id', paymentId).maybeSingle();
      if (exErr) throw exErr;
      if (existingLic) {
        return res.status(200).json({ success: true, message: 'Already processed', type: 'mken_lite_license', licenseKey: existingLic.license_key });
      }

      // التحقق من المبلغ
      const expected = licenseIssue.priceFor(plan, billingCycle);
      if (Math.abs(paymentAmount - expected) > 0.01) {
        console.error(`Price discrepancy for Mken Lite license: paid ${paymentAmount}, expected ${expected}`);
        return res.status(400).json({ error: 'Payment amount mismatch for Mken Lite license' });
      }

      // إصدار الترخيص آلياً
      const lic = await licenseIssue.issueLicense(supabase, {
        plan: plan,
        billingCycle: billingCycle,
        months: md.months,
        maxDevices: md.max_devices || md.maxDevices,
        customerName: md.customer_name || md.customerName,
        phone: md.phone,
        email: md.email,
        crNumber: md.commercial_registry_number || md.cr_number || md.crNumber,
        taxNumber: md.tax_number || md.taxNumber,
        paymentId: paymentId,
        source: 'moyasar',
        notes: 'Moyasar ' + paymentId
      });

      // تسجيل الحدث
      try {
        await supabase.from('mken_license_events').insert({
          license_key: lic.license_key, type: 'issued',
          detail: { plan: plan, billingCycle: billingCycle, paymentId: paymentId, via: 'moyasar' }
        });
      } catch (e) { /* تجاهل */ }

      // إرسال المفتاح للعميل عبر واتساب (إعدادات الحساب الرئيسي)
      try {
        const customerPhone = cleanPhone(md.phone);
        if (customerPhone) {
          const { data: defaultTenant } = await supabase
            .from('mken_saas_clients').select('config_data').eq('tenant_slug', 'default').maybeSingle();
          const waConfig = (defaultTenant && defaultTenant.config_data && defaultTenant.config_data.whatsappApi) || {};
          if (waConfig.enabled) {
            const expiryText = lic.expires_at ? new Date(lic.expires_at).toLocaleDateString('ar-EG') : 'رخصة دائمة';
            const msg = [
              'تم تفعيل اشتراكك في Mken Lite بنجاح! 🎉',
              '━━━━━━━━━━━━━━',
              'الباقة: ' + lic.plan,
              'مفتاح الترخيص:',
              lic.license_key,
              'عدد الأجهزة: ' + lic.max_devices,
              'الصلاحية حتى: ' + expiryText,
              '━━━━━━━━━━━━━━',
              'افتح التطبيق ← الإعدادات ← الترخيص، وألصق المفتاح للتفعيل وربطه بجهازك.',
              'شكراً لثقتك بمكن!'
            ].join('\n');
            await sendRawServerWhatsApp(customerPhone, msg, null, waConfig, supabase, 'default');
          }
        }
      } catch (e) {
        console.error('Failed to send Mken Lite license WhatsApp:', e.message);
      }

      return res.status(200).json({ success: true, type: 'mken_lite_license', licenseKey: lic.license_key });

    } else {
      return res.status(200).json({ status: 'ignored', reason: 'Unrecognized metadata type or fields' });
    }
  } catch (err) {
    console.error('Webhook processing failed:', err.message);
    return res.status(500).json({ error: 'Internal Server Error: ' + err.message });
  }
};

// Standalone Helper to send WhatsApp messages from Server side
async function logWhatsappMessageServer(supabase, logObj, tenantSlug) {
  if (!supabase) return;
  try {
    await supabase.from('mken_whatsapp_logs').insert({
      tenant_slug: tenantSlug,
      phone: logObj.phone,
      body: logObj.body,
      provider: logObj.provider,
      status: logObj.status,
      error_message: logObj.errorMessage || null,
      event_type: logObj.eventType || null,
      appointment_id: logObj.appointmentId || null,
      retry_count: logObj.retryCount || 0
    });
  } catch (err) {
    console.error('Failed to log WhatsApp message on server:', err.message);
  }
}

function parseTemplate(templateText, data) {
  if (!templateText) return '';
  return templateText
    .replace(/{brandName}/g, data.brandName || '')
    .replace(/{customerName}/g, data.customerName || '')
    .replace(/{phone}/g, data.phone || '')
    .replace(/{serviceTitle}/g, data.serviceTitle || '')
    .replace(/{activityTitle}/g, data.activityTitle || '')
    .replace(/{date}/g, data.date || '')
    .replace(/{time}/g, data.time || '')
    .replace(/{appointmentId}/g, data.appointmentId || '')
    .replace(/{orderId}/g, data.orderId || '')
    .replace(/{orderItems}/g, data.orderItems || '')
    .replace(/{hoursBefore}/g, data.hoursBefore || '')
    .replace(/{reminderLeadText}/g, data.reminderLeadText || '');
}

async function sendRawServerWhatsApp(phone, messageText, imageUrl, wa, supabase, tenantSlug = 'default', useMetaTemplateComponents = false, rawTemplateText = '') {
  const provider = wa.provider;
  const waToken = decryptTenantSecret(wa.token);
  let promise;

  if (provider === 'ultramsg' && wa.instanceId) {
    const useImage = !!imageUrl;
    const url = `https://api.ultramsg.com/${wa.instanceId}/messages/${useImage ? 'image' : 'chat'}`;
    const params = new URLSearchParams();
    params.append('token', waToken);
    params.append('to', phone);
    if (useImage) {
      params.append('image', imageUrl);
      params.append('caption', messageText);
    } else {
      params.append('body', messageText);
    }

    promise = fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    }).then(r => r.ok ? r.json() : Promise.reject(new Error(`UltraMsg status ${r.status}`)));
  } else if (provider === 'twilio' && wa.accountSid && wa.fromNumber) {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${wa.accountSid}/Messages.json`;
    const params = new URLSearchParams();
    params.append('Body', messageText);
    params.append('From', 'whatsapp:' + wa.fromNumber.replace(/^\+?/, '+'));
    params.append('To', 'whatsapp:+' + phone);
    if (imageUrl) {
      params.append('MediaUrl', imageUrl);
    }

    promise = fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(wa.accountSid + ':' + waToken).toString('base64')
      },
      body: params.toString()
    }).then(r => r.ok ? r.json() : Promise.reject(new Error(`Twilio status ${r.status}`)));
  } else if (provider === 'custom' && wa.url) {
    const headers = { 'Content-Type': 'application/json' };
    if (waToken) headers['Authorization'] = 'Bearer ' + waToken;

    const payload = {
      to: phone,
      body: messageText,
      event: 'server_notification'
    };
    if (imageUrl) payload.imageUrl = imageUrl;

    promise = fetch(wa.url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload)
    }).then(r => r.ok ? r.text() : Promise.reject(new Error(`Custom Webhook status ${r.status}`)));
  } else if (provider === 'whatsapp_business' && wa.phoneNumberId) {
    const url = `https://graph.facebook.com/v18.0/${wa.phoneNumberId}/messages`;
    const headers = {
      'Authorization': 'Bearer ' + waToken,
      'Content-Type': 'application/json'
    };

    let payload;
    if (imageUrl) {
      payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: phone,
        type: "image",
        image: {
          link: imageUrl,
          caption: messageText
        }
      };
    } else if (wa.templateName) {
      let parameters = [];
      if (useMetaTemplateComponents && rawTemplateText) {
        const paramVals = extractTemplateParameters(rawTemplateText, messageText);
        parameters = paramVals.map(val => ({
          type: "text",
          text: val
        }));
      } else {
        parameters = [
          {
            type: "text",
            text: messageText
          }
        ];
      }

      payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: phone,
        type: "template",
        template: {
          name: wa.templateName,
          language: {
            code: wa.languageCode || "ar"
          },
          components: [
            {
              type: "body",
              parameters: parameters
            }
          ]
        }
      };
    } else {
      payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: phone,
        type: "text",
        text: {
          body: messageText
        }
      };
    }

    promise = fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload)
    }).then(async r => {
      if (r.ok) return r.json();
      let errorMsg = `WhatsApp Business status ${r.status}`;
      try {
        const errData = await r.json();
        if (errData && errData.error && errData.error.message) {
          errorMsg = errData.error.message;
        }
      } catch (e) {}
      throw new Error(errorMsg);
    });
  } else {
    throw new Error(`Unsupported provider: ${provider}`);
  }

  const result = await promise;
  await logWhatsappMessageServer(supabase, {
    phone,
    body: messageText,

    provider,
    status: 'success',
    eventType: 'server_notification'
  }, tenantSlug);
  return result;
}

async function sendServerWhatsApp(item, type, config, supabase, tenantSlug = 'default') {
  const wa = config.whatsappApi || {};
  if (!wa.enabled) return;

  const phone = cleanPhone(item.phone);
  if (!phone) return;

  const brandName = (config.brand && config.brand.name) || 'مكِّن';
  let messageText = '';
  let imageUrl = null;

  if (type === 'booking') {
    const services = config.services || {};
    const serviceOverride = services[item.service_id] || {};
    const serviceTitle = serviceOverride.title || item.service_id;

    const activities = config.activities || {};
    const activityOverride = activities[item.activity_id] || {};
    const activityTitle = activityOverride.title || item.activity_id;

    const customTemplate = wa.templates && wa.templates.confirmation;
    if (customTemplate) {
      messageText = parseTemplate(customTemplate, {
        brandName,
        customerName: item.customer_name,
        phone: item.phone,
        serviceTitle,
        activityTitle,
        date: formatDateArabic(item.date),
        time: formatTimeArabic(item.time),
        appointmentId: item.id
      });
    } else {
      const body = [
        'تم تأكيد موعدك بنجاح — ' + brandName,
        '━━━━━━━━━━━━━━',
        'النشاط: ' + activityTitle,
        'الخدمة: ' + serviceTitle,
        'التاريخ: ' + formatDateArabic(item.date),
        'الوقت: ' + formatTimeArabic(item.time),
        'الاسم: ' + item.customer_name,
        'الجوال: ' + item.phone
      ];
      if (item.district) body.push('الحي/المنطقة: ' + item.district);
      if (item.party_size) body.push('عدد الأشخاص: ' + item.party_size);
      if (item.nights) body.push('عدد الليالي: ' + item.nights);
      if (item.location_address) body.push('العنوان: ' + item.location_address);
      body.push('━━━━━━━━━━━━━━', 'تم سداد الحساب إلكترونياً بنجاح!', 'نتطلع لخدمتك!');
      messageText = body.join('\n');
    }

    if (wa.sendQrCode) {
      imageUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent('BOOKING-' + item.id);
    }
  } else {
    const itemsList = Array.isArray(item.items) ? item.items : JSON.parse(item.items || '[]');
    let orderItemsText = '';
    itemsList.forEach((line, i) => {
      let row = `${i + 1}. ${line.icon || '🛒'} ${line.serviceTitle} × ${line.quantity}`;
      if (line.priceLabel) row += ` (${line.priceLabel})`;
      orderItemsText += (orderItemsText ? '\n' : '') + row;
    });

    const customTemplate = wa.templates && wa.templates.order_confirmation;
    if (customTemplate) {
      messageText = parseTemplate(customTemplate, {
        brandName,
        customerName: item.customer_name,
        phone: item.phone,
        orderId: item.id,
        orderItems: orderItemsText
      });
    } else {
      const body = [
        'تم دفع وتأكيد طلب الشراء بنجاح 🎉 — ' + brandName,
        '━━━━━━━━━━━━━━',
        'المنتجات:',
        orderItemsText,
        '━━━━━━━━━━━━━━',
        'الاسم: ' + item.customer_name,
        'الجوال: ' + item.phone
      ];
      if (item.district) body.push('الحي: ' + item.district);
      if (item.location_address) body.push('العنوان: ' + item.location_address);
      body.push('━━━━━━━━━━━━━━', 'تم سداد الحساب إلكترونياً بنجاح! رقم العملية: ' + item.payment_id, 'شكراً لتعاملك معنا! سنقوم بالتوصيل قريباً.');
      messageText = body.join('\n');
    }

    if (wa.sendQrCode) {
      imageUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent('ORDER-' + item.id);
    }
  }

  try {
    const rawTemplateText = type === 'booking'
      ? (wa.templates && wa.templates.confirmation) || ''
      : (wa.templates && wa.templates.order_confirmation) || '';
    await sendRawServerWhatsApp(phone, messageText, imageUrl, wa, supabase, tenantSlug, wa.useMetaTemplateComponents, rawTemplateText);
    console.log(`Auto WhatsApp sent via ${wa.provider} for ${item.id}`);
  } catch (err) {
    console.error(`Failed to send auto WhatsApp in webhook for ${item.id}:`, err.message);
  }

  if (wa.sendOwnerAlert) {
    try {
      const ownerPhone = cleanPhone(wa.ownerAlertPhone || (config.brand && config.brand.phone) || config.phone);
      if (ownerPhone) {
        let alertText = '';
        if (type === 'booking') {
          const services = config.services || {};
          const serviceOverride = services[item.service_id] || {};
          const serviceTitle = serviceOverride.title || item.service_id;
          alertText = [
            '🔔 حجز جديد — ' + brandName,
            '━━━━━━━━━━━━━━',
            'تم تسجيل حجز موعد جديد ومؤكد:',
            'العميل: ' + item.customer_name,
            'الجوال: ' + item.phone,
            'الخدمة: ' + serviceTitle,
            'التاريخ: ' + formatDateArabic(item.date),
            'الوقت: ' + formatTimeArabic(item.time),
            '━━━━━━━━━━━━━━',
            'يرجى مراجعة لوحة الإدارة.'
          ].join('\n');
        } else {
          alertText = [
            '🔔 طلب شراء جديد — ' + brandName,
            '━━━━━━━━━━━━━━',
            'تم تقديم طلب شراء جديد ومؤكد:',
            'العميل: ' + item.customer_name,
            'الجوال: ' + item.phone,
            'القيمة: ' + (item.payment_amount || ''),
            '━━━━━━━━━━━━━━',
            'يرجى مراجعة لوحة الإدارة.'
          ].join('\n');
        }
        await sendRawServerWhatsApp(ownerPhone, alertText, null, wa, supabase, tenantSlug);
      }
    } catch (e) {
      console.error('Failed to send server-side owner alert:', e.message);
    }
  }
}

function cleanPhone(phone) {
  let digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.indexOf('966') === 0) return digits;
  if (digits.indexOf('0') === 0) return '966' + digits.slice(1);
  if (digits.length === 9) return '966' + digits;
  return digits;
}

function mapDbItemToAppointment(item, type) {
  if (!item) return null;
  if (type === 'booking') {
    return {
      id: item.id,
      activityId: item.activity_id || '',
      serviceId: item.service_id || '',
      date: item.date || '',
      time: item.time || '',
      customerName: item.customer_name || '',
      phone: item.phone || '',
      district: item.district || '',
      locationAddress: item.location_address || '',
      notes: item.notes || '',
      partySize: item.party_size != null ? item.party_size : null,
      nights: item.nights != null ? item.nights : null,
      status: item.status || 'confirmed',
      paymentStatus: item.payment_status || 'paid',
      paymentId: item.payment_id || null,
    };
  }
  return {
    id: item.id,
    activityId: item.activity_id || '',
    customerName: item.customer_name || '',
    phone: item.phone || '',
    district: item.district || '',
    locationAddress: item.location_address || '',
    status: item.status || 'confirmed',
    paymentStatus: item.payment_status || 'paid',
    paymentId: item.payment_id || null,
    items: Array.isArray(item.items) ? item.items : [],
  };
}

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يونيو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const AR_DAYS = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];

function formatDateArabic(dateStr) {
  try {
    const parts = dateStr.split('-');
    const d = new Date(parts[0], parts[1] - 1, parts[2] || 12);
    return AR_DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + AR_MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  } catch (e) {
    return dateStr;
  }
}

function formatTimeArabic(time) {
  try {
    const parts = time.split(':');
    const h = parseInt(parts[0], 10);
    const suffix = h < 12 ? 'صباحاً' : 'مساءً';
    const display = h > 12 ? h - 12 : (h === 0 ? 12 : h);
    return display + ':' + parts[1] + ' ' + suffix;
  } catch (e) {
    return time;
  }
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractTemplateParameters(templateText, bodyText) {
  if (!templateText) return [bodyText];

  const placeholders = [];
  const regex = /\{[a-zA-Z0-9_]+\}/g;
  let match;
  while ((match = regex.exec(templateText)) !== null) {
    placeholders.push(match[0]);
  }

  if (placeholders.length === 0) {
    return [bodyText];
  }

  let temp = templateText;
  placeholders.forEach(ph => {
    temp = temp.replace(ph, '__CAP_VAR__');
  });

  const escaped = escapeRegExp(temp);
  const patternStr = '^' + escaped.replace(/__CAP_VAR__/g, '([\\s\\S]*?)') + '$';

  try {
    const pattern = new RegExp(patternStr);
    const bodyMatch = bodyText.match(pattern);
    if (bodyMatch) {
      const params = [];
      for (let i = 1; i < bodyMatch.length; i++) {
        params.push(bodyMatch[i].trim());
      }
      return params;
    }
  } catch (e) {
    console.warn('Failed to parse template regex matcher', e);
  }

  return [bodyText];
}

