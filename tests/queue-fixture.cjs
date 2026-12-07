'use strict';

/**
 * Operational queues, counters, staff, and sessions for tests that used to
 * rely on every tenant being seeded. Production only seeds the demo slug.
 */

const queueHandler = require('../mkn-theme/src/server/platform/queue.js');
const queueDay = require('../mkn-theme/src/server/platform/_lib/queue-day.js');

function ensureOperationalFixture(slug) {
  const name = String(slug || '').trim().toLowerCase();
  if (!name || name === 'demo' || name === 'mken' || name === 'www' || name === 'localhost') return;
  const db = queueHandler._memory;
  if (Array.isArray(db.queues[name]) && db.queues[name].length) return;

  const servedToday = queueDay.currentPeriod({
    operating_mode: 'fixed_close',
    closing_time: '00:00',
    max_wait_hours: 6,
    reset_hour: 4
  }, queueDay.now(), 0);

  db.queues[name] = [
    {
      id: 'q-cs-' + name,
      tenant_slug: name,
      name: 'قسم الاستقبال وخدمة العملاء',
      code: 'A',
      target_service_minutes: 6,
      prefix: 'A',
      is_active: true
    },
    {
      id: 'q-contracts-' + name,
      tenant_slug: name,
      name: 'قسم العقود والتوثيق',
      code: 'B',
      target_service_minutes: 12,
      prefix: 'B',
      is_active: true
    },
    {
      id: 'q-cashier-' + name,
      tenant_slug: name,
      name: 'قسم المالية والمحاسبة',
      code: 'C',
      target_service_minutes: 5,
      prefix: 'C',
      is_active: true
    }
  ];
  db.counters[name] = [
    {
      id: 'cnt-1-' + name,
      tenant_slug: name,
      counter_number: 1,
      name: 'كاونتر 1 (الاستقبال)',
      operator_name: 'د. أحمد',
      current_user_id: 'usr-c1-' + name,
      assigned_queue_ids: ['q-cs-' + name],
      status: 'active',
      current_ticket_id: null,
      current_session_started_at: null,
      ewma_service_seconds: 360,
      completed_today_count: 14,
      completed_today_service_date: servedToday,
      current_break_id: null
    },
    {
      id: 'cnt-2-' + name,
      tenant_slug: name,
      counter_number: 2,
      name: 'كاونتر 2 (العقود)',
      operator_name: 'سارة علي',
      current_user_id: 'usr-c2-' + name,
      assigned_queue_ids: ['q-contracts-' + name],
      status: 'active',
      current_ticket_id: null,
      current_session_started_at: null,
      ewma_service_seconds: 720,
      completed_today_count: 9,
      completed_today_service_date: servedToday,
      current_break_id: null
    },
    {
      id: 'cnt-3-' + name,
      tenant_slug: name,
      counter_number: 3,
      name: 'كاونتر 3 (المالية والصندوق)',
      operator_name: 'فهد ناصر',
      current_user_id: 'usr-c3-' + name,
      assigned_queue_ids: ['q-cashier-' + name],
      status: 'active',
      current_ticket_id: null,
      current_session_started_at: null,
      ewma_service_seconds: 300,
      completed_today_count: 22,
      completed_today_service_date: servedToday,
      current_break_id: null
    }
  ];
  db.users[name] = [
    { id: 'usr-rec-' + name, full_name: 'موظف الاستقبال والمشرف', role: 'receptionist', is_active: true },
    { id: 'usr-c1-' + name, full_name: 'د. أحمد', role: 'counter_agent', counter_id: 'cnt-1-' + name, is_active: true },
    { id: 'usr-c2-' + name, full_name: 'سارة علي', role: 'counter_agent', counter_id: 'cnt-2-' + name, is_active: true },
    { id: 'usr-c3-' + name, full_name: 'فهد ناصر', role: 'counter_agent', counter_id: 'cnt-3-' + name, is_active: true },
    { id: 'usr-sub1-' + name, full_name: 'خالد المنصور (موظف بديل)', role: 'counter_agent', is_active: true },
    { id: 'usr-rec2-' + name, full_name: 'نورة السالم (استقبال وردية ثانية)', role: 'receptionist', is_active: true }
  ];
  db.counterSessions[name] = [
    {
      id: 'cs-cnt-1-' + name,
      tenant_slug: name,
      counter_id: 'cnt-1-' + name,
      user_id: 'usr-c1-' + name,
      operator_name: 'د. أحمد',
      started_at: new Date(Date.now() - 3600000 * 2).toISOString(),
      ended_at: null,
      total_served_tickets: 14,
      session_status: 'active',
      closed_by_user_id: null,
      handover_notes: null
    },
    {
      id: 'cs-cnt-2-' + name,
      tenant_slug: name,
      counter_id: 'cnt-2-' + name,
      user_id: 'usr-c2-' + name,
      operator_name: 'سارة علي',
      started_at: new Date(Date.now() - 3600000 * 3).toISOString(),
      ended_at: null,
      total_served_tickets: 9,
      session_status: 'active',
      closed_by_user_id: null,
      handover_notes: null
    },
    {
      id: 'cs-cnt-3-' + name,
      tenant_slug: name,
      counter_id: 'cnt-3-' + name,
      user_id: 'usr-c3-' + name,
      operator_name: 'فهد ناصر',
      started_at: new Date(Date.now() - 3600000 * 4).toISOString(),
      ended_at: null,
      total_served_tickets: 22,
      session_status: 'active',
      closed_by_user_id: null,
      handover_notes: null
    }
  ];
}

function slugFromRequest(req) {
  const headers = (req && req.headers) || {};
  const host = String(headers.host || headers.Host || '').split(':')[0].toLowerCase();
  if (host.endsWith('.mken.live') && host !== 'mken.live') {
    return host.slice(0, -'.mken.live'.length).split('.')[0];
  }
  if (req && req.query && req.query.tenant) return String(req.query.tenant).toLowerCase();
  return '';
}

function ensureFromRequest(req) {
  ensureOperationalFixture(slugFromRequest(req));
}

function issueStaffPin(slug, userId, options) {
  const queuePin = require('../mkn-theme/src/server/platform/_lib/queue-pin');
  ensureOperationalFixture(slug);
  const users = queueHandler._memory.users[slug] || [];
  const user = users.find(function (item) { return item.id === userId; });
  if (!user) throw new Error('queue fixture user missing');
  if (options && options.role) user.role = options.role;
  const pin = queuePin.generatePin();
  delete user.pin_code;
  delete user.pin;
  user.pin_hash = queuePin.hashPin(pin);
  return pin;
}

module.exports = {
  ensureOperationalFixture: ensureOperationalFixture,
  ensureFromRequest: ensureFromRequest,
  issueStaffPin: issueStaffPin
};
