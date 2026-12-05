'use strict';

/**
 * Cron authentication is mandatory.
 * A missing CRON_SECRET is a server misconfiguration (500), never a reason to skip the check.
 */

const MISSING_MESSAGE = 'CRON_SECRET غير مهيّأ في البيئة. التحقق من الكرون مطلوب ولا يُتخطى.';

function readAuthorization(headers) {
  if (!headers) return '';
  const value = headers.authorization || headers.Authorization || '';
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function cronAuthFailure(headers) {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret) {
    return {
      status: 500,
      body: { success: false, error: MISSING_MESSAGE }
    };
  }
  if (readAuthorization(headers) !== 'Bearer ' + secret) {
    return {
      status: 401,
      body: { success: false, error: 'Unauthorized' }
    };
  }
  return null;
}

function rejectCron(req, res) {
  const failure = cronAuthFailure(req && req.headers);
  if (!failure) return false;
  res.status(failure.status).json(failure.body);
  return true;
}

module.exports = {
  MISSING_MESSAGE: MISSING_MESSAGE,
  cronAuthFailure: cronAuthFailure,
  rejectCron: rejectCron
};
