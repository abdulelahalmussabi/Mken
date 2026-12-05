// api/cron-queue-pdpl.js
// معالج جدولة وحماية البيانات الشخصية وفق نظام PDPL السعودي لمنصة مكّن (mken.live)
// يقوم دورياً بإخفاء هوية الأسماء وأرقام الهواتف من سجلات الطابور القديمة (> 30 يوماً) وتوثيق التدقيق.

'use strict';

const sbEnv = require('./_lib/supabase-env');

// مخزن تدقيق محلي لحفظ سجلات امتثال PDPL في حال انقطاع السحابة
const localPdplAuditLog = [];

/**
 * تنفيذ عملية إخفاء هوية سجلات الطابور القديمة لمستأجر معين
 */
async function executePdplAnonymization(tenantSlug = 'default', retentionDays = 30) {
  const result = {
    tenant: tenantSlug,
    retention_days: retentionDays,
    records_anonymized: 0,
    timestamp: new Date().toISOString(),
    status: 'success'
  };

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceKey) {
    try {
      const { createClient } = require('@supabase/supabase-js');
      const sb = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false }
      });

      // استدعاء دالة Postgres المعتمدة
      const { data, error } = await sb.rpc('anonymize_old_queue_records', {
        p_tenant: tenantSlug,
        p_retention_days: retentionDays
      });

      if (!error && typeof data === 'number') {
        result.records_anonymized = data;
      }

      // توثيق العملية في جدول سجلات التدقيق queue_audit_logs
      await sb.from('queue_audit_logs').insert({
        tenant_slug: tenantSlug,
        action: 'pdpl_anonymization',
        details: {
          retention_days: retentionDays,
          anonymized_count: result.records_anonymized,
          executed_by: 'cron_scheduler'
        }
      }).catch(e => console.warn('[Audit Log Insert Warning]', e.message));

    } catch (dbErr) {
      console.warn('[PDPL DB Execution Warning]', dbErr.message);
      result.db_error = dbErr.message;
    }
  }

  // دعم بيئة الذاكرة المؤقتة والاختبارات (In-Memory Fallback & Test Execution)
  try {
    const queueModule = require('./queue');
    if (queueModule && queueModule._memory) {
      const tickets = queueModule._memory.tickets?.[tenantSlug] || [];
      const cutoffTime = Date.now() - (retentionDays * 24 * 60 * 60 * 1000);
      let memAffected = 0;
      for (const t of tickets) {
        const ticketTime = new Date(t.created_at || t.issued_at || 0).getTime();
        const isExpired = retentionDays <= 0 || ticketTime < cutoffTime;
        if (isExpired && ['completed', 'cancelled', 'no_show'].includes(t.status)) {
          t.customer_name = '***';
          t.phone_number = '***';
          t.identity_last4 = null;
          t.device_id = null;
          t.national_id_hash = null;
          memAffected++;
        }
      }
      if (memAffected > 0 && result.records_anonymized === 0) {
        result.records_anonymized = memAffected;
      }
      if (!queueModule._memory.auditLogs) queueModule._memory.auditLogs = {};
      if (!queueModule._memory.auditLogs[tenantSlug]) queueModule._memory.auditLogs[tenantSlug] = [];
      queueModule._memory.auditLogs[tenantSlug].push({
        id: 'audit-pdpl-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        tenant_slug: tenantSlug,
        action: 'pdpl_anonymization',
        details: {
          retention_days: retentionDays,
          anonymized_count: result.records_anonymized,
          executed_by: 'cron_scheduler'
        },
        created_at: new Date().toISOString()
      });
    }
  } catch (_memErr) {
    // تجاهل في حال عدم توفر الموديول
  }

  // تسجيل العملية محلياً
  localPdplAuditLog.push(result);
  return result;
}

/**
 * معالج الـ HTTP والكرون
 */
async function handler(req, res) {
  const { rejectCron } = require('./_lib/cron-auth');
  if (rejectCron(req, res)) return;

  const { tenant, days } = req.query || req.body || {};
  const retentionDays = parseInt(days, 10) || 30;

  // قائمة المستأجرين المستهدفين
  const targetTenants = tenant ? [String(tenant).trim()] : ['cafe-chain', 'default', 'rewaq'];
  const reports = [];

  for (const t of targetTenants) {
    const report = await executePdplAnonymization(t, retentionDays);
    reports.push(report);
  }

  return res.status(200).json({
    ok: true,
    compliance: 'Saudi PDPL (نظام حماية البيانات الشخصية)',
    retention_period_days: retentionDays,
    reports_count: reports.length,
    reports: reports,
    executed_at: new Date().toISOString()
  });
}

/**
 * App Router entry. Auth matches cron-auth.js: missing CRON_SECRET is 500, a bad token is 401.
 */
async function runFromWebRequest(request) {
  const { cronAuthFailure } = require('./_lib/cron-auth');
  const authorization = request && request.headers && typeof request.headers.get === 'function'
    ? (request.headers.get('authorization') || '')
    : '';
  const failure = cronAuthFailure({ authorization: authorization });
  if (failure) return failure;

  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  let body = {};
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const text = await request.text();
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed;
      } catch (_err) {
        body = {};
      }
    }
  }

  let statusCode = 200;
  let payload = null;
  const res = {
    status(code) { statusCode = code; return this; },
    setHeader() { return this; },
    json(data) { payload = data; return this; }
  };

  await handler({
    method: request.method,
    url: url.pathname + url.search,
    query: Object.keys(params).length ? params : null,
    body: body,
    headers: { authorization: authorization }
  }, res);

  if (payload == null) {
    return { status: statusCode || 500, body: { success: false, message: 'PDPL anonymization failed' } };
  }
  return { status: statusCode, body: payload };
}

module.exports = handler;
module.exports.executePdplAnonymization = executePdplAnonymization;
module.exports.runFromWebRequest = runFromWebRequest;
module.exports.localPdplAuditLog = localPdplAuditLog;
