/**
 * مَكَن (Mken Platform) - وحدة تحكم إدارة وتشغيل الطوابير المتقدمة (Admin Queue Controller)
 * تدعم مصفوفة الصلاحيات الهرمية (RBAC):
 * - شاشة موظف الاستقبال (High-Density Dispatcher Dashboard): Omni-View, Drag & Drop, Quick Search, Force Call, Manual Tickets.
 * - شاشة موظف الكاونتر (Zero-Distraction Workspace): Scoped Focus, Context Handover, Stopwatch, Shortcuts.
 * - محرك التحويل الذكي (Smart Transfer Routing): أولوية فورية، أسبقية عادلة Fair FIFO، ونهاية الطابور.
 */
(function () {
  'use strict';

  var queueStore = window.MkenQueueStore;
  var servicesStore = window.MkenServicesStore;
  if (!queueStore) return;

  var currentWorkspaceMode = 'dispatcher'; // 'dispatcher', 'counter', 'settings'
  var currentQueues = [];
  var currentCounters = [];
  var currentSettings = {};
  var allActiveTickets = [];
  var activeCounterId = null;
  var pendingTransferTicketId = null;
  var sessionTimer = null;
  var sessionSeconds = 0;
  var currentZones = [];
  var selectedBranchId = 'default';
  var selectedZoneId = 'all';

  // DOM Elements - Navigation & Modes
  var viewButtons = document.querySelectorAll('.queue-view-btn');
  var dispatcherWorkspace = document.getElementById('queueDispatcherWorkspace');
  var counterWorkspace = document.getElementById('queueCounterWorkspace');
  var settingsWorkspace = document.getElementById('queueSettingsWorkspace');
  var barWaitingTotal = document.getElementById('queueBarWaitingTotal');
  var barActiveCounters = document.getElementById('queueBarActiveCounters');
  var barLiveClock = document.getElementById('queueBarLiveClock');

  // DOM Elements - Dispatcher View
  var dispatcherCountersGrid = document.getElementById('dispatcherCountersGrid');
  var dispatcherQueuesContainer = document.getElementById('dispatcherQueuesContainer');
  var dispatcherSearchInput = document.getElementById('dispatcherSearchInput');
  var dispatcherSearchResults = document.getElementById('dispatcherSearchResults');
  var dispatcherNewTicketBtn = document.getElementById('dispatcherNewTicketBtn');
  var dispatcherBroadcastBtn = document.getElementById('dispatcherBroadcastBtn');
  var dispAvgWaitTime = document.getElementById('dispAvgWaitTime');
  var dispLongestWait = document.getElementById('dispLongestWait');
  var dispTotalCompletedToday = document.getElementById('dispTotalCompletedToday');

  // DOM Elements - Counter Workspace
  var counterWorkspaceSelect = document.getElementById('counterWorkspaceSelect');
  var counterWorkspaceAgentName = document.getElementById('counterWorkspaceAgentName');
  var counterWorkspaceBreakBtn = document.getElementById('counterWorkspaceBreakBtn');
  var counterIdleBox = document.getElementById('counterIdleBox');
  var counterCallNextBigBtn = document.getElementById('counterCallNextBigBtn');
  var counterServingBox = document.getElementById('counterServingBox');
  var counterActiveTicketNum = document.getElementById('counterActiveTicketNum');
  var counterActiveCustomerLine = document.getElementById('counterActiveCustomerLine');
  var counterActiveCustomerName = document.getElementById('counterActiveCustomerName');
  var counterActiveCustomerPhone = document.getElementById('counterActiveCustomerPhone');
  var counterLiveStopwatch = document.getElementById('counterLiveStopwatch');
  var counterContextBadge = document.getElementById('counterContextBadge');
  var counterContextPrevService = document.getElementById('counterContextPrevService');
  var counterContextNotes = document.getElementById('counterContextNotes');
  var counterCompleteBtn = document.getElementById('counterCompleteBtn');
  var counterTransferBtn = document.getElementById('counterTransferBtn');
  var counterHoldBtn = document.getElementById('counterHoldBtn');
  var counterRecallBtn = document.getElementById('counterRecallBtn');
  var counterNextInQueueList = document.getElementById('counterNextInQueueList');
  var counterStatCompletedToday = document.getElementById('counterStatCompletedToday');
  var counterStatAvgEwma = document.getElementById('counterStatAvgEwma');

  // DOM Elements - Settings View
  var serviceModeSelect = document.getElementById('adminQueueServiceMode');
  var saveSettingsBtn = document.getElementById('adminQueueSaveSettingsBtn');
  var targetMinutesInput = document.getElementById('adminQueueTargetMinutes');
  var alertThresholdInput = document.getElementById('adminQueueAlertThreshold');
  var safetyMultiplierInput = document.getElementById('adminQueueSafetyMultiplier');
  var snoozeMinutesInput = document.getElementById('adminQueueSnoozeMinutes');
  var operatingModeSelect = document.getElementById('adminQueueOperatingMode');
  var closingTimeInput = document.getElementById('adminQueueClosingTime');
  var closingTimeField = document.getElementById('adminQueueClosingTimeField');
  var maxWaitInput = document.getElementById('adminQueueMaxWaitHours');
  var maxWaitField = document.getElementById('adminQueueMaxWaitField');
  var resetHourInput = document.getElementById('adminQueueResetHour');
  var resetHourField = document.getElementById('adminQueueResetHourField');
  var qrCodeImg = document.getElementById('adminQueueQrImg');
  var qrLinkInput = document.getElementById('adminQueueQrLink');
  var openHallDisplayBtn = document.getElementById('adminQueueOpenHallDisplayBtn');

  // DOM Elements - Modals
  var transferModal = document.getElementById('adminTransferModal');
  var transferTicketForm = document.getElementById('transferTicketForm');
  var transferModalTicketNum = document.getElementById('transferModalTicketNum');
  var transferTargetQueueSelect = document.getElementById('transferTargetQueueSelect');
  var transferNotesInput = document.getElementById('transferNotesInput');
  var closeTransferModalBtn = document.getElementById('closeTransferModalBtn');
  var cancelTransferBtn = document.getElementById('cancelTransferBtn');

  var manualTicketModal = document.getElementById('adminManualTicketModal');
  var manualTicketForm = document.getElementById('manualTicketForm');
  var manualTicketQueueSelect = document.getElementById('manualTicketQueueSelect');
  var manualCustomerNameInput = document.getElementById('manualCustomerNameInput');
  var manualCustomerPhoneInput = document.getElementById('manualCustomerPhoneInput');
  var manualTicketNotesInput = document.getElementById('manualTicketNotesInput');
  var closeManualTicketModalBtn = document.getElementById('closeManualTicketModalBtn');
  var cancelManualTicketBtn = document.getElementById('cancelManualTicketBtn');

  var broadcastModal = document.getElementById('adminBroadcastModal');
  var broadcastNoticeForm = document.getElementById('broadcastNoticeForm');
  var broadcastNoticeTextInput = document.getElementById('broadcastNoticeTextInput');
  var closeBroadcastModalBtn = document.getElementById('closeBroadcastModalBtn');
  var cancelBroadcastBtn = document.getElementById('cancelBroadcastBtn');

  function toast(msg, type) {
    if (window.MkenAdminToast) {
      window.MkenAdminToast(msg, type);
    } else {
      alert(msg);
    }
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cleanCustomerName(value) {
    if (value == null) return '';
    var text = String(value).trim();
    if (!text || text === 'undefined' || text === 'null') return '';
    return text;
  }

  // -------------------------------------------------------------
  // 1. الساعة الحية وتبديل مساحات العمل
  // -------------------------------------------------------------
  function updateLiveClock() {
    if (!barLiveClock) return;
    var now = new Date();
    barLiveClock.textContent = now.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  setInterval(updateLiveClock, 1000);
  updateLiveClock();

  function switchWorkspaceView(viewMode) {
    currentWorkspaceMode = viewMode;
    viewButtons.forEach(function (btn) {
      btn.classList.toggle('queue-view-btn--active', btn.getAttribute('data-view') === viewMode);
      if (btn.getAttribute('data-view') === viewMode) {
        btn.classList.add('btn--primary');
        btn.classList.remove('btn--outline');
      } else {
        btn.classList.remove('btn--primary');
        btn.classList.add('btn--outline');
      }
    });

    if (dispatcherWorkspace) dispatcherWorkspace.style.display = viewMode === 'dispatcher' ? 'block' : 'none';
    if (counterWorkspace) counterWorkspace.style.display = viewMode === 'counter' ? 'block' : 'none';
    if (settingsWorkspace) settingsWorkspace.style.display = viewMode === 'settings' ? 'block' : 'none';

    refresh();
  }

  // -------------------------------------------------------------
  // وحدة التدخل البشري السريع وحظر الارتداد اللحظي (Manual Override Controller)
  // -------------------------------------------------------------
  var QueueOverrideController = (function () {
    var activeRevision = 1;
    var isMutating = false;
    var pendingAction = null;

    function generateUUID() {
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
    }

    function applyGranularBadge(override) {
      if (!override) return;
      var badge = document.getElementById('overrideCurrentStatusBadge');
      var resumeBtn = document.getElementById('btnOverrideResume');
      if (!badge) return;

      if (override.is_force_locked_today) {
        badge.textContent = '🛑 مقفل إجبارياً لليوم';
        badge.style.background = '#fee2e2';
        badge.style.color = '#991b1b';
        if (resumeBtn) resumeBtn.style.display = 'block';
      } else if (override.paused_until && new Date(override.paused_until) > new Date()) {
        var minsLeft = Math.ceil((new Date(override.paused_until) - new Date()) / 60000);
        badge.textContent = '⏸️ معلق مؤقتاً (' + minsLeft + ' د)';
        badge.style.background = '#fef3c7';
        badge.style.color = '#92400e';
        if (resumeBtn) resumeBtn.style.display = 'block';
      } else {
        var extraCap = override.capacity_override_delta || 0;
        var extraTime = override.extended_closing_minutes || 0;
        var info = '🟢 تشغيل طبيعي';
        if (extraCap > 0) info += ' (+' + extraCap + ' سعة)';
        if (extraTime > 0) info += ' (+' + extraTime + ' د)';
        badge.textContent = info;
        badge.style.background = '#dcfce7';
        badge.style.color = '#166534';
        if (resumeBtn) resumeBtn.style.display = 'none';
      }
    }

    function execute(actionType, deltaValue, reason, targetBtn) {
      if (isMutating) return Promise.resolve();

      var originalHtml = targetBtn ? targetBtn.innerHTML : '';
      isMutating = true;
      if (targetBtn) {
        targetBtn.disabled = true;
        targetBtn.innerHTML = 'جاري التنفيذ...';
      }

      var idempotencyKey = generateUUID();
      var currentUser = window.AdminAuth && typeof window.AdminAuth.getUser === 'function'
        ? window.AdminAuth.getUser()
        : { id: 'admin-rec', name: 'مشرف الاستقبال' };

      return queueStore.manualOverride({
        action_type: actionType,
        delta_value: deltaValue,
        reason: reason || 'تدخل يدوي من شاشة الاستقبال',
        user_id: currentUser.id || 'admin-rec',
        user_name: currentUser.name || currentUser.full_name || 'مشرف الاستقبال',
        idempotency_key: idempotencyKey
      }).then(function (res) {
        if (!res.ok || !res.success) {
          throw new Error(res.error || 'فشل تنفيذ الإجراء');
        }

        activeRevision = res.revision || (activeRevision + 1);
        if (res.override) {
          applyGranularBadge(res.override);
        }
        toast('تم تطبيق الإجراء التشغيلي بنجاح وتحديث كافة الشاشات ✅', 'success');
        return res;
      }).catch(function (err) {
        console.error('[Override Error]', err);
        toast('تعذر تنفيذ الإجراء: ' + err.message, 'error');
      }).finally(function () {
        isMutating = false;
        if (targetBtn) {
          targetBtn.disabled = false;
          targetBtn.innerHTML = originalHtml;
        }
      });
    }

    function handleRealtime(data) {
      if (!data) return;
      if (data.state_revision && data.state_revision < activeRevision) {
        console.warn('[Override Controller] Ignored stale revision:', data.state_revision, 'current:', activeRevision);
        return;
      }
      if (data.state_revision) activeRevision = data.state_revision;
      if (data.override) applyGranularBadge(data.override);
    }

    function sync(override, revision) {
      if (!override) return;
      if (revision && revision < activeRevision) return;
      if (revision) activeRevision = revision;
      applyGranularBadge(override);
    }

    function openConfirmModal(actionType, deltaValue, title, desc, defaultReason) {
      pendingAction = { actionType: actionType, deltaValue: deltaValue };
      var modal = document.getElementById('adminOverrideConfirmModal');
      var modalTitle = document.getElementById('overrideConfirmModalTitle');
      var modalDesc = document.getElementById('overrideConfirmModalDesc');
      var reasonSelect = document.getElementById('overrideConfirmModalReason');

      if (modalTitle) modalTitle.innerHTML = '<span>⚠️</span> ' + (title || 'تأكيد الإجراء الاستثنائي');
      if (modalDesc) modalDesc.textContent = desc || 'أنت على وشك تنفيذ إجراء تشغيلي استثنائي يؤثر على كامل الصالة.';
      if (reasonSelect && defaultReason) reasonSelect.value = defaultReason;

      if (modal) {
        modal.style.display = 'flex';
      }
    }

    function closeConfirmModal() {
      var modal = document.getElementById('adminOverrideConfirmModal');
      if (modal) modal.style.display = 'none';
      pendingAction = null;
    }

    function confirmPendingAction() {
      if (!pendingAction) return;
      var reasonSelect = document.getElementById('overrideConfirmModalReason');
      var reason = reasonSelect ? reasonSelect.value : 'بقرار مشرف الفرع';

      var action = pendingAction.actionType;
      var delta = pendingAction.deltaValue;
      closeConfirmModal();

      execute(action, delta, reason, null);
    }

    return {
      execute: execute,
      handleRealtime: handleRealtime,
      sync: sync,
      getActiveRevision: function () { return activeRevision; },
      openConfirmModal: openConfirmModal,
      closeConfirmModal: closeConfirmModal,
      confirmPendingAction: confirmPendingAction
    };
  })();

  // -------------------------------------------------------------
  // 1.8 إدارة وتصفية المناطق (Multi-Zone / Multi-Reception Toolbar & Modal)
  // -------------------------------------------------------------
  function ensureZoneSelectorBar() {
    var topBar = barWaitingTotal ? (barWaitingTotal.closest('.queue-top-bar') || barWaitingTotal.parentElement) : null;
    var existing = document.getElementById('queueZoneFilterContainer');
    if (existing || !topBar) return;

    var container = document.createElement('div');
    container.id = 'queueZoneFilterContainer';
    container.style.cssText = 'display:inline-flex; align-items:center; gap:8px; margin:0 12px; font-size:0.85rem;';
    container.innerHTML = 
      '<label for="queueBranchSelect" style="color:#94a3b8; font-weight:600;">الفرع:</label>' +
      '<select id="queueBranchSelect" style="background:#1e293b; color:#fff; border:1px solid #334155; border-radius:6px; padding:3px 8px;">' +
        '<option value="default">الفرع الرئيسي</option>' +
      '</select>' +
      '<label for="queueZoneSelect" style="color:#94a3b8; font-weight:600; margin-right:6px;">المنطقة / الاستقبال:</label>' +
      '<select id="queueZoneSelect" style="background:#1e293b; color:#fff; border:1px solid #334155; border-radius:6px; padding:3px 8px;">' +
        '<option value="all">جميع المناطق (شامل)</option>' +
      '</select>' +
      '<button id="queueManageZonesBtn" type="button" style="background:#334155; color:#f8fafc; border:none; padding:3px 10px; font-size:0.8rem; border-radius:6px; cursor:pointer;" title="إدارة مناطق الاستقبال">⚙️ المناطق</button>';

    topBar.appendChild(container);

    var zoneSelect = document.getElementById('queueZoneSelect');
    var branchSelect = document.getElementById('queueBranchSelect');
    var manageBtn = document.getElementById('queueManageZonesBtn');

    if (zoneSelect) {
      zoneSelect.addEventListener('change', function () {
        selectedZoneId = zoneSelect.value;
        setupSSE();
        refresh();
      });
    }

    if (branchSelect) {
      branchSelect.addEventListener('change', function () {
        selectedBranchId = branchSelect.value;
        loadZonesList();
        setupSSE();
        refresh();
      });
    }

    if (manageBtn) {
      manageBtn.addEventListener('click', openZoneManagementModal);
    }

    loadZonesList();
  }

  function loadZonesList() {
    queueStore.listZones({ branchId: selectedBranchId }).then(function (res) {
      if (!res.ok || !res.zones) return;
      currentZones = res.zones;
      var zoneSelect = document.getElementById('queueZoneSelect');
      if (!zoneSelect) return;

      var currentVal = zoneSelect.value;
      var html = '<option value="all">جميع المناطق (شامل)</option>';
      currentZones.forEach(function (z) {
        var optName = z.name + (z.code ? ' [' + z.code + ']' : '') + (z.floor_or_building ? ' - ' + z.floor_or_building : '');
        html += '<option value="' + escHtml(z.id) + '">' + escHtml(optName) + '</option>';
      });
      zoneSelect.innerHTML = html;
      if (currentVal && (currentVal === 'all' || currentZones.some(function (z) { return z.id === currentVal; }))) {
        zoneSelect.value = currentVal;
      } else if (selectedZoneId && selectedZoneId !== 'all') {
        zoneSelect.value = selectedZoneId;
      }
    });
  }

  function checkUserAssignedZone(users, currentUserId) {
    if (!users || !currentUserId || selectedZoneId !== 'all') return;
    var u = users.find(function (usr) { return usr.id === currentUserId; });
    if (u && u.zone_id) {
      selectedZoneId = u.zone_id;
      var zoneSelect = document.getElementById('queueZoneSelect');
      if (zoneSelect) zoneSelect.value = selectedZoneId;
    }
  }

  function openZoneManagementModal() {
    var modal = document.getElementById('queueZoneManagementModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'queueZoneManagementModal';
      modal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.75); display:flex; align-items:center; justify-content:center; z-index:9999; padding:20px;';
      modal.innerHTML = 
        '<div style="background:#1e293b; color:#f8fafc; border-radius:16px; border:1px solid #334155; width:100%; max-width:680px; max-height:90vh; overflow-y:auto; padding:24px; box-shadow:0 25px 50px -12px rgba(0,0,0,0.6);">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #334155; padding-bottom:12px; margin-bottom:16px;">' +
            '<h3 style="margin:0; font-size:1.15rem; font-weight:700;">🏢 إدارة مناطق ومكاتب الاستقبال (Enterprise Zones)</h3>' +
            '<button id="closeZoneModalBtn" type="button" style="background:transparent; border:none; color:#94a3b8; font-size:1.5rem; cursor:pointer;">&times;</button>' +
          '</div>' +
          '<div id="zoneModalContent"></div>' +
        '</div>';
      document.body.appendChild(modal);
      document.getElementById('closeZoneModalBtn').addEventListener('click', function () {
        modal.style.display = 'none';
      });
    }
    modal.style.display = 'flex';
    renderZoneModalContent();
  }

  function renderZoneModalContent() {
    var container = document.getElementById('zoneModalContent');
    if (!container) return;

    container.innerHTML = '<div style="text-align:center; padding:24px; color:#94a3b8;"><span style="display:inline-block; animation:spin 1s linear infinite;">⏳</span> جاري تحميل تفاصيل الاشتراك ومناطق الاستقبال...</div>';

    queueStore.getBillingSummary().then(function (res) {
      if (!res || !res.ok) {
        container.innerHTML = '<div style="color:#ef4444; padding:16px;">فشل تحميل بيانات الاشتراك: ' + escHtml(res && res.error ? res.error : 'خطأ غير معروف') + '</div>';
        return;
      }

      var ent = res.entitlement || {};
      var activeCount = typeof ent.active_zones_count === 'number' ? ent.active_zones_count : currentZones.filter(function (z) { return z.is_active !== false; }).length;
      var maxAllowed = ent.max_allowed_zones || 1;
      var isQuotaFull = activeCount >= maxAllowed;
      var isNearLimit = activeCount === maxAllowed - 1;
      var quotaPercent = Math.min(100, Math.round((activeCount / maxAllowed) * 100));

      var listHtml = currentZones.map(function (z) {
        return (
          '<div style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:10px 14px; border-radius:8px; margin-bottom:8px; border:1px solid #334155;">' +
            '<div>' +
              '<strong>' + escHtml(z.name) + '</strong> ' +
              '<span style="background:#3b82f6; color:#fff; font-size:0.75rem; padding:2px 6px; border-radius:4px; margin:0 4px;">' + escHtml(z.code) + '</span>' +
              '<span style="color:#94a3b8; font-size:0.8rem;">' + (z.floor_or_building ? escHtml(z.floor_or_building) : '') + '</span>' +
            '</div>' +
            '<div>' +
              '<button type="button" onclick="window.MkenAdminQueue.deleteZone(\'' + escHtml(z.id) + '\')" style="background:#ef4444; color:#fff; border:none; padding:4px 10px; border-radius:6px; font-size:0.8rem; cursor:pointer;">تعطيل</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      var onpremCardHtml = '';
      if (ent.on_premise_addon_enabled && ent.on_premise_license_key) {
        var graceWarning = '';
        if (ent.license_status && ent.license_status.in_grace_period) {
          graceWarning = 
            '<div style="background:#854d0e; color:#fef08a; padding:8px 12px; border-radius:6px; margin-top:8px; font-size:0.85rem;">' +
              '⚠️ تنبيه: انتهت صلاحية الترخيص الرسمية ولكن النظام يعمل ضمن فترة السماح (Grace Period - 14 يوماً) لضمان استمرارية خدمة المرضى.' +
            '</div>';
        }

        onpremCardHtml = 
          '<div style="background:#0f172a; border:1px solid #10b981; border-radius:10px; padding:16px; margin-top:20px;">' +
            '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">' +
              '<h4 style="margin:0; font-size:1rem; color:#34d399;">🐳 رخصة التشغيل المحلي (On-Premise Docker) مفعلة</h4>' +
              '<span style="background:#065f46; color:#a7f3d0; font-size:0.75rem; padding:3px 8px; border-radius:12px; font-weight:600;">نشط ومرخص</span>' +
            '</div>' +
            '<p style="margin:0 0 10px 0; font-size:0.82rem; color:#94a3b8;">خادم المنشأة المحلي مؤهل لتشغيل حزمة <code>deploy/on-premise</code> بشكل معزول تماماً عن الإنترنت (Air-Gapped).</p>' +
            '<div style="margin-bottom:10px;">' +
              '<label style="display:block; font-size:0.8rem; color:#cbd5e1; margin-bottom:4px;">مفتاح الترخيص الرقمي (Ed25519 Key):</label>' +
              '<div style="display:flex; gap:8px;">' +
                '<input type="text" readonly id="onpremLicenseKeyInput" value="' + escHtml(ent.on_premise_license_key) + '" style="flex:1; background:#1e293b; border:1px solid #334155; color:#38bdf8; font-family:monospace; font-size:0.78rem; padding:6px 8px; border-radius:6px;">' +
                '<button type="button" onclick="window.MkenAdminQueue.copyLicenseKey()" style="background:#3b82f6; color:#fff; border:none; padding:6px 14px; border-radius:6px; font-size:0.8rem; cursor:pointer; font-weight:600;">نسخ 📋</button>' +
              '</div>' +
            '</div>' +
            '<div style="font-size:0.8rem; color:#94a3b8; display:flex; justify-content:space-between;">' +
              '<span>صلاحية الترخيص: <strong>' + (ent.license_expires_at ? new Date(ent.license_expires_at).toLocaleDateString('ar-SA') : 'مستمر') + '</strong></span>' +
              '<span>فترة السماح: <strong>14 يوماً بعد الانتهاء</strong></span>' +
            '</div>' +
            graceWarning +
            '<div style="margin-top:12px; background:#1e293b; padding:10px; border-radius:6px; font-size:0.78rem; color:#cbd5e1;">' +
              '💡 <strong>تعليمات التشغيل:</strong> انسخ المفتاح أعلاه وضعه في ملف <code>deploy/on-premise/.env.onprem</code> كقيمة لـ <code>ONPREM_LICENSE_KEY</code>، ثم شغل: <code>docker compose up -d</code>' +
            '</div>' +
          '</div>';
      } else {
        onpremCardHtml = 
          '<div style="background:#0f172a; border:1px solid #334155; border-radius:10px; padding:16px; margin-top:20px;">' +
            '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">' +
              '<h4 style="margin:0; font-size:1rem; color:#f8fafc;">🐳 حزمة التشغيل المحلي المؤسسي المستقل (On-Premise Docker)</h4>' +
              '<span style="background:#334155; color:#94a3b8; font-size:0.75rem; padding:3px 8px; border-radius:12px;">إضافة مدفوعة</span>' +
            '</div>' +
            '<p style="margin:0 0 10px 0; font-size:0.82rem; color:#94a3b8;">تشغيل النظام بالكامل داخل البنية التحتية للمستشفى/المنشأة دون أي اتصال خارجي بالإنترنت (Air-Gapped)، مع موزع اتصالات PgBouncer يدعم 600+ كاونتر وبث لحظي SSE عبر Nginx.</p>' +
            '<div style="display:flex; justify-content:space-between; align-items:center; background:#1e293b; padding:10px 14px; border-radius:8px;">' +
              '<div>' +
                '<span style="font-size:1.1rem; font-weight:700; color:#10b981;">4,999 ر.س</span> ' +
                '<span style="font-size:0.8rem; color:#94a3b8;">/ سنوياً (شامل التحديثات ورخصة Ed25519)</span>' +
              '</div>' +
              '<button type="button" onclick="window.MkenAdminQueue.enableOnPremise()" style="background:#10b981; color:#fff; border:none; padding:8px 16px; border-radius:8px; font-weight:600; cursor:pointer;">طلب وتفعيل الحزمة 🚀</button>' +
            '</div>' +
          '</div>';
      }

      container.innerHTML = 
        // بطاقة ملخص الباقة والرسوم
        '<div style="background:#0f172a; border:1px solid #334155; border-radius:10px; padding:16px; margin-bottom:20px;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">' +
            '<div>' +
              '<span style="font-size:0.8rem; color:#94a3b8; text-transform:uppercase;">باقة المنشأة الحالية:</span> ' +
              '<strong style="color:#38bdf8; font-size:0.95rem; text-transform:capitalize;">' + escHtml(ent.plan_tier || 'starter') + '</strong>' +
            '</div>' +
            '<div style="font-size:0.85rem;">' +
              'المكاتب المتاحة: <strong style="color:' + (isQuotaFull ? '#ef4444' : '#10b981') + ';">' + activeCount + ' / ' + maxAllowed + '</strong>' +
            '</div>' +
          '</div>' +
          '<div style="background:#1e293b; border-radius:6px; height:8px; overflow:hidden; margin-bottom:12px;">' +
            '<div style="background:' + (isQuotaFull ? '#ef4444' : '#3b82f6') + '; width:' + quotaPercent + '%; height:100%;"></div>' +
          '</div>' +
          '<div style="display:flex; justify-content:space-between; align-items:center; font-size:0.82rem; color:#94a3b8;">' +
            '<span>مشمول في الباقة: ' + (ent.included_zones_quota || 1) + ' | إضافي مفعل: ' + (ent.extra_zones_purchased || 0) + '</span>' +
            '<button type="button" onclick="window.MkenAdminQueue.purchaseExtraZone()" style="background:#3b82f6; color:#fff; border:none; padding:6px 14px; border-radius:6px; font-size:0.82rem; font-weight:600; cursor:pointer;">+ إضافة مكتب استقبال (149 ر.س/شهرياً)</button>' +
          '</div>' +
        '</div>' +

        // قائمة المناطق الحالية
        '<div style="margin-bottom:20px;">' +
          '<h4 style="margin:0 0 10px 0; font-size:0.95rem; color:#94a3b8;">مكاتب ومناطق الاستقبال الحالية (' + currentZones.length + '):</h4>' +
          (listHtml || '<div style="color:#64748b; padding:10px;">لا توجد مناطق مخصصة بعد. النظام يعمل بالوضع الشامل.</div>') +
        '</div>' +

        // نموذج إضافة منطقة جديدة
        '<form id="newZoneForm" style="border-top:1px solid #334155; padding-top:16px;">' +
          '<h4 style="margin:0 0 12px 0; font-size:0.95rem; color:#38bdf8;">+ إضافة مكتب / منطقة استقبال جديدة:</h4>' +
          (isQuotaFull ? 
            '<div style="background:#451a03; border:1px solid #b45309; color:#fde68a; padding:10px 14px; border-radius:8px; margin-bottom:12px; font-size:0.85rem;">' +
              '⚠️ تم استهلاك كامل سعة مكاتب الاستقبال في باقتك (' + activeCount + ' من ' + maxAllowed + '). يرجى الضغط على زر <strong>إضافة مكتب استقبال</strong> أعلاه لترقية السعة قبل إضافة منطقة جديدة.' +
            '</div>' : '') +
          '<div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">' +
            '<div>' +
              '<label style="display:block; font-size:0.8rem; color:#94a3b8; margin-bottom:4px;">اسم المنطقة / الاستقبال:</label>' +
              '<input type="text" id="newZoneName" required placeholder="مثال: استقبال العيادات الباطنية" style="width:100%; box-sizing:border-box; background:#0f172a; border:1px solid #334155; color:#fff; border-radius:6px; padding:6px 10px;">' +
            '</div>' +
            '<div>' +
              '<label style="display:block; font-size:0.8rem; color:#94a3b8; margin-bottom:4px;">رمز المنطقة (الكود):</label>' +
              '<input type="text" id="newZoneCode" required placeholder="مثال: REC-01 أو CLINIC-A" style="width:100%; box-sizing:border-box; background:#0f172a; border:1px solid #334155; color:#fff; border-radius:6px; padding:6px 10px;">' +
            '</div>' +
          '</div>' +
          '<div style="margin-bottom:12px;">' +
            '<label style="display:block; font-size:0.8rem; color:#94a3b8; margin-bottom:4px;">الدور أو المبنى (اختياري):</label>' +
            '<input type="text" id="newZoneFloor" placeholder="مثال: البرج الطبي - الدور الثاني" style="width:100%; box-sizing:border-box; background:#0f172a; border:1px solid #334155; color:#fff; border-radius:6px; padding:6px 10px;">' +
          '</div>' +
          '<div style="text-align:left;">' +
            '<button type="submit" style="background:#10b981; color:#fff; border:none; padding:8px 18px; border-radius:8px; font-weight:600; cursor:pointer;">حفظ المنطقة</button>' +
          '</div>' +
        '</form>' +

        // قسم التشغيل المحلي Docker
        onpremCardHtml +

        // قسم بطاقات المحفظة الرقمية (Google Wallet + Apple Wallet)
        (ent.wallet_passes_addon_enabled
          ? '<div style="background:#0f172a; border:1px solid #10b981; border-radius:10px; padding:16px; margin-top:16px;">' +
              '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
                '<h4 style="margin:0; font-size:1rem; color:#34d399;">💳 بطاقات المحفظة الرقمية (Google + Apple Wallet) مفعلة</h4>' +
                '<span style="background:#065f46; color:#a7f3d0; font-size:0.75rem; padding:3px 8px; border-radius:12px; font-weight:600;">نشط</span>' +
              '</div>' +
              '<p style="margin:0; font-size:0.82rem; color:#94a3b8;">يظهر للعملاء أزرار إضافة التذكرة إلى Google Wallet و Apple Wallet مع تحديث لحظي لحالة الدور.</p>' +
            '</div>'
          : '<div style="background:#0f172a; border:1px solid #334155; border-radius:10px; padding:16px; margin-top:16px;">' +
              '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">' +
                '<h4 style="margin:0; font-size:1rem; color:#f8fafc;">💳 بطاقات المحفظة الرقمية للطابور (Google + Apple Wallet)</h4>' +
                '<span style="background:#334155; color:#94a3b8; font-size:0.75rem; padding:3px 8px; border-radius:12px;">إضافة مدفوعة</span>' +
              '</div>' +
              '<p style="margin:0 0 10px 0; font-size:0.82rem; color:#94a3b8;">تمكّن العميل من حفظ تذكرته في محفظة الهاتف وتحديث الترتيب والحالة تلقائياً عند النداء أو الإغلاق اليومي.</p>' +
              '<div style="display:flex; justify-content:space-between; align-items:center; background:#1e293b; padding:10px 14px; border-radius:8px;">' +
                '<div>' +
                  '<span style="font-size:1.05rem; font-weight:700; color:#10b981;">199 ر.س</span> ' +
                  '<span style="font-size:0.8rem; color:#94a3b8;">/ سنوياً (+15% ضريبة)</span>' +
                '</div>' +
                '<button type="button" onclick="window.MkenAdminQueue.enableWalletPassesAddon()" style="background:#10b981; color:#fff; border:none; padding:8px 16px; border-radius:8px; font-weight:600; cursor:pointer;">تفعيل بطاقات المحفظة</button>' +
              '</div>' +
            '</div>');

      var form = document.getElementById('newZoneForm');
      if (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var nameInput = document.getElementById('newZoneName');
          var codeInput = document.getElementById('newZoneCode');
          var floorInput = document.getElementById('newZoneFloor');

          var payload = {
            branch_id: selectedBranchId,
            name: nameInput.value.trim(),
            code: codeInput.value.trim().toUpperCase(),
            floor_or_building: floorInput ? floorInput.value.trim() : null
          };

          queueStore.upsertZone(payload).then(function (res) {
            if (res.ok) {
              toast('تمت إضافة المنطقة بنجاح', 'success');
              loadZonesList();
              setTimeout(renderZoneModalContent, 300);
              refresh();
            } else {
              if (res.code === 'ZONE_QUOTA_EXCEEDED' || res.upgrade_required) {
                var buyMore = confirm('⚠️ تم بلوغ الحد الأقصى لمناطق الاستقبال المشمولة في باقتك!\n\n' + (res.error || '') + '\n\nهل ترغب بشراء مكتب استقبال إضافي الآن مقابل 149 ر.س/شهرياً (+15% ضريبة)؟');
                if (buyMore) {
                  window.MkenAdminQueue.purchaseExtraZone();
                }
              } else {
                toast(res.error || 'فشل حفظ المنطقة', 'error');
              }
            }
          }).catch(function (err) { toast(err.message, 'error'); });
        });
      }
    }).catch(function (err) {
      container.innerHTML = '<div style="color:#ef4444; padding:16px;">خطأ في الاتصال: ' + escHtml(err.message) + '</div>';
    });
  }

  // -------------------------------------------------------------
  // 2. تحديث البيانات المركزية الشاملة
  // -------------------------------------------------------------
  function refresh() {
    ensureZoneSelectorBar();
    var extraParams = { branchId: selectedBranchId };
    if (selectedZoneId && selectedZoneId !== 'all') {
      extraParams.zoneId = selectedZoneId;
    }

    queueStore.getStaffConfig(extraParams).then(function (res) {
      if (!res.ok) return;
      currentQueues = res.queues || [];
      currentCounters = res.counters || [];
      currentSettings = res.settings || {};
      if (res.zones) currentZones = res.zones;

      if (res.currentUser) {
        checkUserAssignedZone(res.users, res.currentUser.id);
      }

      queueStore.listStaffQueues(extraParams).then(function (qRes) {
        if (qRes.ok && qRes.queues) {
          currentQueues = qRes.queues;
          if (qRes.override) {
            QueueOverrideController.sync(qRes.override, qRes.state_revision);
          }
          collectAllActiveTickets();
          updateTopBarSummary();

          if (currentWorkspaceMode === 'dispatcher') {
            renderDispatcherDashboard();
          } else if (currentWorkspaceMode === 'counter') {
            renderCounterWorkspace();
          } else if (currentWorkspaceMode === 'settings') {
            renderSettingsView();
          }
        }
      });
    }).catch(function (err) {
      console.warn('[Queue Admin Refresh Error]', err);
    });
  }

  function collectAllActiveTickets() {
    allActiveTickets = [];
    currentQueues.forEach(function (q) {
      if (Array.isArray(q.waitingTickets)) {
        q.waitingTickets.forEach(function (t) {
          t.queue_id = q.id;
          t.queue_name = q.name;
          allActiveTickets.push(t);
        });
      }
    });
  }

  function updateTopBarSummary() {
    var totalWaiting = allActiveTickets.length;
    var activeCountersCount = currentCounters.filter(function (c) { return c.status === 'active'; }).length;

    if (barWaitingTotal) barWaitingTotal.textContent = totalWaiting + ' منتظر إجمالاً';
    if (barActiveCounters) barActiveCounters.textContent = activeCountersCount + ' كاونترات نشطة';
  }

  // -------------------------------------------------------------
  // 3. شاشة موظف الاستقبال (High-Density Dispatcher Dashboard)
  // -------------------------------------------------------------
  function renderDispatcherDashboard() {
    // 3.1 إحصائيات ضغط الصالة
    var totalCompleted = 0;
    currentCounters.forEach(function (c) { totalCompleted += (c.completed_today_count || 0); });
    if (dispTotalCompletedToday) dispTotalCompletedToday.textContent = totalCompleted + ' عميل';

    var totalWaitSec = 0;
    var nowMs = Date.now();
    var maxWaitMs = 0;
    var longestTicketNum = null;

    allActiveTickets.forEach(function (t) {
      var arrTime = new Date(t.first_arrived_at || t.booked_at || nowMs).getTime();
      var diffMs = Math.max(0, nowMs - arrTime);
      totalWaitSec += Math.round(diffMs / 1000);
      if (diffMs > maxWaitMs) {
        maxWaitMs = diffMs;
        longestTicketNum = t.ticket_number;
      }
    });

    var avgMin = allActiveTickets.length ? Math.round((totalWaitSec / allActiveTickets.length) / 60) : 0;
    if (dispAvgWaitTime) dispAvgWaitTime.textContent = (avgMin || 5) + ' دقائق';

    var maxWaitMin = Math.round(maxWaitMs / 60000);
    if (dispLongestWait) {
      if (maxWaitMin >= 15 && longestTicketNum) {
        dispLongestWait.innerHTML = '<span style="color:#ef4444; font-weight:bold;">⚠️ #' + escHtml(longestTicketNum) + ' (' + maxWaitMin + ' د)</span>';
      } else if (longestTicketNum) {
        dispLongestWait.textContent = '#' + longestTicketNum + ' (' + maxWaitMin + ' د)';
      } else {
        dispLongestWait.textContent = 'لا يوجد تأخير';
      }
    }

    // 3.2 شبكة الكاونترات الحية (Counters Grid)
    renderDispatcherCountersGrid();

    // 3.3 أعمدة الطوابير التفاعلية مع السحب والإفلات (Queues Drag & Drop)
    renderDispatcherQueuesColumns();
  }

  function renderDispatcherCountersGrid() {
    if (!dispatcherCountersGrid) return;
    if (!currentCounters.length) {
      dispatcherCountersGrid.innerHTML = '<div style="color:var(--color-text-muted); padding:20px; text-align:center;">لا توجد كاونترات مهيأة.</div>';
      return;
    }

    var html = currentCounters.map(function (c) {
      var isBreak = c.status === 'on_break';
      var isServing = !!c.current_ticket_id;
      var statusBadge = '';
      var cardBorder = 'border: 1px solid var(--color-border);';

      if (isBreak) {
        statusBadge = '<span style="background:#fef3c7; color:#b45309; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:700;">🟡 في استراحة</span>';
        cardBorder = 'border: 1.5px dashed #f59e0b;';
      } else if (isServing) {
        statusBadge = '<span style="background:#dcfce7; color:#15803d; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:700;">🟢 يخدم عميل</span>';
        cardBorder = 'border: 1.5px solid #22c55e; box-shadow: 0 4px 12px rgba(34,197,94,0.1);';
      } else {
        statusBadge = '<span style="background:#eff6ff; color:#1d4ed8; padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:700;">⚪ شاغر / متاح</span>';
      }

      var ticketInfo = isServing
        ? '<div style="margin: 8px 0; font-size: 0.9rem;"><strong>يخدم تذكرة:</strong> <span style="font-size:1.1rem; color:#1e3a8a; font-weight:800;">' + escHtml(c.current_ticket_number || 'جارية...') + '</span></div>'
        : '<div style="margin: 8px 0; font-size: 0.82rem; color:var(--color-text-muted);">بانتظار العميل التالي...</div>';

      var dispatchBtn = (!isBreak)
        ? '<button type="button" class="btn btn--outline btn--sm btn-dispatch-next" data-counter-id="' + c.id + '" style="width:100%; font-size:0.78rem; font-weight:700; margin-top:6px;">' +
            '<span>🔔 طلب التالي للكاونتر</span>' +
          '</button>'
        : '<button type="button" class="btn btn--sm" disabled style="width:100%; font-size:0.78rem; margin-top:6px; opacity:0.5;">في استراحة</button>';

      var supervisorBtn = '<button type="button" class="btn btn--outline btn--sm btn-supervisor-override" data-counter-id="' + c.id + '" style="width:100%; font-size:0.72rem; margin-top:4px; color:#475569;" title="تحكم المشرف عن بُعد">' +
        '⚡ تحكم المشرف والمسارات' +
      '</button>';

      return (
        '<div class="dispatcher-counter-card" style="background:#fff; border-radius:var(--radius); padding:14px; ' + cardBorder + ' display:flex; flex-direction:column; justify-content:space-between;">' +
          '<div>' +
            '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
              '<strong style="font-size:0.95rem; color:#1e40af;">' + escHtml(c.name) + '</strong>' +
              statusBadge +
            '</div>' +
            '<div style="font-size:0.82rem; color:var(--color-text-muted);">الموظف: <strong>' + escHtml(c.operator_name || 'موظف') + '</strong></div>' +
            ticketInfo +
          '</div>' +
          '<div>' + dispatchBtn + supervisorBtn + '</div>' +
        '</div>'
      );
    }).join('');

    dispatcherCountersGrid.innerHTML = html;

    dispatcherCountersGrid.querySelectorAll('.btn-dispatch-next').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cntId = btn.getAttribute('data-counter-id');
        btn.disabled = true;
        btn.textContent = 'جاري النداء...';
        queueStore.dispatchCall({ counterId: cntId }).then(function (res) {
          btn.disabled = false;
          btn.textContent = '🔔 طلب التالي للكاونتر';
          if (res.ok) {
            toast('تم نداء العميل للكاونتر بنجاح', 'success');
            refresh();
          } else {
            toast(res.message || 'لا توجد تذاكر متاحة للنداء.', 'info');
          }
        }).catch(function (err) {
          btn.disabled = false;
          btn.textContent = '🔔 طلب التالي للكاونتر';
          toast(err.message, 'error');
        });
      });
    });

    dispatcherCountersGrid.querySelectorAll('.btn-supervisor-override').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cntId = btn.getAttribute('data-counter-id');
        openSupervisorOverrideModal(cntId);
      });
    });
  }

  function renderExpiredTickets(queue) {
    var rows = (queue && queue.expiredTickets) || [];
    if (!rows.length) return '';
    var cards = rows.map(function (t) {
      return (
        '<div style="background:#fff7ed; border:1px solid #fdba74; border-radius:6px; padding:8px 10px; margin-bottom:6px;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">' +
            '<strong style="color:#9a3412; font-size:0.92rem;">' + escHtml(t.ticket_number) + '</strong>' +
            '<button type="button" class="btn btn--sm btn-restore-ticket" data-ticket-id="' + escHtml(t.id) + '" style="padding:2px 8px; font-size:0.72rem;">إعادة للطابور</button>' +
          '</div>' +
          '<div style="font-size:0.75rem; color:#9a3412; margin-top:4px;">' + escHtml(t.close_reason || 'انتهى اليوم التشغيلي') + '</div>' +
        '</div>'
      );
    }).join('');
    return (
      '<div style="margin-top:8px; border-top:1px dashed #fdba74; padding-top:8px;">' +
        '<div style="font-size:0.72rem; color:#9a3412; font-weight:700; margin-bottom:6px;">أُغلقت تلقائياً</div>' +
        cards +
      '</div>'
    );
  }

  function restoreAutoClosedTicket(ticketId, btn) {
    if (!ticketId || !queueStore.restoreTicket) return;
    if (btn) btn.disabled = true;
    queueStore.restoreTicket({ ticketId: ticketId }).then(function (res) {
      if (res && res.ok) {
        toast('أُعيدت التذكرة ' + ((res.ticket && res.ticket.ticket_number) || '') + ' إلى الطابور', 'success');
        refresh();
      } else if (btn) {
        btn.disabled = false;
      }
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      toast(err.message, 'error');
    });
  }

  function renderDispatcherQueuesColumns() {
    if (!dispatcherQueuesContainer) return;
    if (!currentQueues.length) {
      dispatcherQueuesContainer.innerHTML = '<div style="color:var(--color-text-muted); font-size:0.85rem; text-align:center;">لا توجد أقسام.</div>';
      return;
    }

    var html = currentQueues.map(function (q) {
      var ticketsInQ = allActiveTickets.filter(function (t) { return t.queue_id === q.id; });
      var ticketsHtml = '';

      if (!ticketsInQ.length) {
        ticketsHtml = '<div style="padding:10px; text-align:center; font-size:0.78rem; color:var(--color-text-muted);">الطابور فارغ حالياً</div>';
      } else {
        ticketsHtml = ticketsInQ.map(function (t) {
          var priorityBadge = '';
          if (t.priority_level === 'immediate_next' || t.is_immediate_next) {
            priorityBadge = '<span style="background:#fee2e2; color:#b91c1c; font-size:0.68rem; font-weight:700; padding:1px 6px; border-radius:4px;">⚡ فوري</span>';
          } else if (t.priority_level === 'fair_fifo') {
            priorityBadge = '<span style="background:#dcfce7; color:#15803d; font-size:0.68rem; font-weight:700; padding:1px 6px; border-radius:4px;">⚖️ FIFO</span>';
          }

          var customerLabel = cleanCustomerName(t.customer_name);
          return (
            '<div class="dispatcher-ticket-drag-item" draggable="true" data-ticket-id="' + t.id + '" style="background:#fff; border:1px solid var(--color-border); border-radius:6px; padding:8px 10px; margin-bottom:6px; cursor:grab; box-shadow:0 1px 3px rgba(0,0,0,0.05);">' +
              '<div style="display:flex; justify-content:space-between; align-items:center;">' +
                '<strong style="color:#1e3a8a; font-size:0.92rem;">' + escHtml(t.ticket_number) + '</strong>' +
                '<div>' + priorityBadge + '</div>' +
              '</div>' +
              '<div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px;">' +
                (customerLabel
                  ? '<span style="font-size:0.8rem; color:var(--color-text);">' + escHtml(customerLabel) + '</span>'
                  : '<span></span>') +
                '<button type="button" class="btn btn--sm btn-row-transfer" data-ticket-id="' + t.id + '" style="padding:2px 6px; font-size:0.7rem; border-radius:4px;" title="تحويل التذكرة">' +
                  '🔀' +
                '</button>' +
              '</div>' +
            '</div>'
          );
        }).join('');
      }

      return (
        '<div class="dispatcher-queue-column" data-queue-id="' + q.id + '" style="background:#f8fafc; border:1px solid var(--color-border); border-radius:8px; padding:10px;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; border-bottom:1px solid var(--color-border); padding-bottom:6px;">' +
            '<strong style="font-size:0.88rem; color:var(--color-text);">' + escHtml(q.name) + '</strong>' +
            '<span style="background:var(--color-primary); color:#fff; font-size:0.75rem; font-weight:700; padding:1px 8px; border-radius:12px;">' + ticketsInQ.length + '</span>' +
          '</div>' +
          '<div class="queue-drop-zone" style="min-height:50px;">' +
            ticketsHtml +
            renderExpiredTickets(q) +
          '</div>' +
        '</div>'
      );
    }).join('');

    dispatcherQueuesContainer.innerHTML = html;

    // تفعيل السحب والإفلات (Drag & Drop) بين الأقسام
    setupDragAndDrop();

    // أزرار التحويل المباشرة
    dispatcherQueuesContainer.querySelectorAll('.btn-restore-ticket').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        restoreAutoClosedTicket(btn.getAttribute('data-ticket-id'), btn);
      });
    });

    dispatcherQueuesContainer.querySelectorAll('.btn-row-transfer').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var tId = btn.getAttribute('data-ticket-id');
        openTransferModal(tId);
      });
    });
  }

  function setupDragAndDrop() {
    var dragItems = dispatcherQueuesContainer.querySelectorAll('.dispatcher-ticket-drag-item');
    var dropColumns = dispatcherQueuesContainer.querySelectorAll('.dispatcher-queue-column');

    dragItems.forEach(function (item) {
      item.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/plain', item.getAttribute('data-ticket-id'));
        item.style.opacity = '0.5';
      });
      item.addEventListener('dragend', function () {
        item.style.opacity = '1';
      });
    });

    dropColumns.forEach(function (col) {
      col.addEventListener('dragover', function (e) {
        e.preventDefault();
        col.style.background = '#eff6ff';
        col.style.borderColor = '#3b82f6';
      });
      col.addEventListener('dragleave', function () {
        col.style.background = '#f8fafc';
        col.style.borderColor = 'var(--color-border)';
      });
      col.addEventListener('drop', function (e) {
        e.preventDefault();
        col.style.background = '#f8fafc';
        col.style.borderColor = 'var(--color-border)';
        var ticketId = e.dataTransfer.getData('text/plain');
        var toQueueId = col.getAttribute('data-queue-id');
        if (ticketId && toQueueId) {
          openTransferModal(ticketId, toQueueId);
        }
      });
    });
  }

  // -------------------------------------------------------------
  // 4. شاشة موظف الكاونتر المركزة (Zero-Distraction Workspace)
  // -------------------------------------------------------------
  function renderCounterWorkspace() {
    // 4.1 بناء قائمة الكاونترات المتاحة
    if (counterWorkspaceSelect) {
      var prev = activeCounterId || counterWorkspaceSelect.value;
      counterWorkspaceSelect.innerHTML = currentCounters.map(function (c) {
        return '<option value="' + c.id + '">' + escHtml(c.name) + ' (' + escHtml(c.operator_name || 'موظف') + ')</option>';
      }).join('');

      if (prev && currentCounters.some(function (c) { return c.id === prev; })) {
        counterWorkspaceSelect.value = prev;
        activeCounterId = prev;
      } else if (currentCounters.length) {
        activeCounterId = currentCounters[0].id;
        counterWorkspaceSelect.value = activeCounterId;
      }
    }

    var counter = currentCounters.find(function (c) { return c.id === activeCounterId; });
    if (!counter) return;

    if (counterWorkspaceAgentName) {
      var isAdm = counter.operator_name && (counter.operator_name.indexOf('مدير') !== -1 || counter.operator_name.indexOf('Admin') !== -1);
      counterWorkspaceAgentName.innerHTML = 'الموظف: <strong>' + escHtml(counter.operator_name || 'موظف') + '</strong>' + (isAdm ? ' 👑' : '');
    }
    if (counterAdminTakeoverBtn) {
      var isAdm = counter.operator_name && (counter.operator_name.indexOf('مدير') !== -1 || counter.operator_name.indexOf('Admin') !== -1);
      counterAdminTakeoverBtn.style.display = isAdm ? 'none' : 'inline-flex';
    }

    // زر الاستراحة
    if (counterWorkspaceBreakBtn) {
      if (counter.status === 'on_break') {
        counterWorkspaceBreakBtn.textContent = '☕ في استراحة (اضغط للعودة)';
        counterWorkspaceBreakBtn.className = 'btn btn--warning';
        if (counterCallNextBigBtn) counterCallNextBigBtn.disabled = true;
      } else {
        counterWorkspaceBreakBtn.textContent = '☕ طلب استراحة';
        counterWorkspaceBreakBtn.className = 'btn btn--outline';
        if (counterCallNextBigBtn) counterCallNextBigBtn.disabled = false;
      }
    }

    // شريط تنبيه الاستراحة الفعلي للكاونتر
    if (counterOnBreakBanner) {
      if (counter.status === 'on_break') {
        counterOnBreakBanner.style.display = 'flex';
        if (counterBreakReasonText) counterBreakReasonText.textContent = counter.break_reason || 'استراحة مؤقتة';
      } else {
        counterOnBreakBanner.style.display = 'none';
      }
    }

    // إحصائيات الكاونتر
    if (counterStatCompletedToday) counterStatCompletedToday.textContent = (counter.completed_today_count || 0) + ' عميل';
    if (counterStatAvgEwma) {
      var mins = Math.round((counter.ewma_service_seconds || 300) / 60);
      counterStatAvgEwma.textContent = mins + ' دقائق';
    }

    // 4.2 فحص ما إذا كان الكاونتر يخدم عميلاً حالياً أم شاغر
    if (counter.current_ticket_id) {
      if (counterIdleBox) counterIdleBox.style.display = 'none';
      if (counterServingBox) counterServingBox.style.display = 'block';

      // جلب تفاصيل التذكرة
      queueStore.getTicketStatus(counter.current_ticket_id, true).then(function (res) {
        if (res.ok && res.tickets && res.tickets.length) {
          var ticket = res.tickets[0];
          var shownName = cleanCustomerName(ticket.customer_name);
          var shownPhone = cleanCustomerName(ticket.customer_phone);
          if (counterActiveTicketNum) counterActiveTicketNum.textContent = ticket.ticket_number || '';
          if (counterActiveCustomerName) {
            counterActiveCustomerName.textContent = shownName ? ('العميل: ' + shownName) : '';
          }
          if (counterActiveCustomerPhone) {
            counterActiveCustomerPhone.textContent = shownPhone || (shownName ? 'بدون هاتف' : '');
          }
          if (counterActiveCustomerLine) counterActiveCustomerLine.hidden = !shownName && !shownPhone;

          // سياق التحويل وملاحظة الموظف السابق (Context Handover)
          if (ticket.last_service_name && counterContextBadge) {
            counterContextBadge.style.display = 'block';
            if (counterContextPrevService) counterContextPrevService.textContent = ticket.last_service_name;
            if (counterContextNotes) counterContextNotes.textContent = ticket.transfer_notes || 'لا توجد ملاحظات إضافية';
          } else if (counterContextBadge) {
            counterContextBadge.style.display = 'none';
          }

          startStopwatch(counter.current_session_started_at || ticket.called_at);
        }
      });
    } else {
      if (counterIdleBox) counterIdleBox.style.display = 'block';
      if (counterServingBox) counterServingBox.style.display = 'none';
      stopStopwatch();
    }

    // 4.3 قائمة الانتظار في مسار هذا الكاونتر فقط (Next 3 in Queue)
    renderCounterQueueSideList(counter);
  }

  function renderCounterQueueSideList(counter) {
    if (!counterNextInQueueList) return;
    var assigned = counter.assigned_queue_ids || [];
    var queueTickets = allActiveTickets.filter(function (t) {
      return assigned.includes(t.queue_id);
    });

    if (!queueTickets.length) {
      counterNextInQueueList.innerHTML = '<div style="padding:14px; text-align:center; font-size:0.85rem; color:var(--color-text-muted);">لا يوجد عملاء منتظرين في مسارك.</div>';
      return;
    }

    var nextThree = queueTickets.slice(0, 3);
    var html = nextThree.map(function (t, idx) {
      var isNext = idx === 0 ? ' style="border-right:3px solid #2563eb; background:#eff6ff;"' : ' style="background:#f8fafc;"';
      var customerLabel = cleanCustomerName(t.customer_name);
      return (
        '<div class="counter-side-ticket" ' + isNext + ' style="border:1px solid var(--color-border); border-radius:6px; padding:10px; font-size:0.85rem;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center;">' +
            '<strong style="color:#1e3a8a;">' + (idx === 0 ? '▶️ التالي: ' : '• ') + escHtml(t.ticket_number) + '</strong>' +
            '<span style="font-size:0.78rem; color:var(--color-text-muted);">متوقع: ~' + (t.etw_minutes || 5) + ' د</span>' +
          '</div>' +
          (customerLabel
            ? '<div style="font-size:0.8rem; color:var(--color-text); margin-top:2px;">' + escHtml(customerLabel) + '</div>'
            : '') +
        '</div>'
      );
    }).join('');

    counterNextInQueueList.innerHTML = html;
  }

  function startStopwatch(startedIso) {
    stopStopwatch();
    var startMs = startedIso ? new Date(startedIso).getTime() : Date.now();
    sessionTimer = setInterval(function () {
      var elapsed = Math.floor((Date.now() - startMs) / 1000);
      var m = Math.floor(elapsed / 60);
      var s = elapsed % 60;
      var str = (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;

      if (counterLiveStopwatch) {
        counterLiveStopwatch.textContent = str;
        // تنبيه تجاوز الضعف (2x Target)
        if (elapsed > 1200) {
          counterLiveStopwatch.style.color = '#ef4444';
        } else {
          counterLiveStopwatch.style.color = 'var(--color-primary)';
        }
      }
    }, 1000);
  }

  function stopStopwatch() {
    if (sessionTimer) {
      clearInterval(sessionTimer);
      sessionTimer = null;
    }
    if (counterLiveStopwatch) counterLiveStopwatch.textContent = '00:00';
  }

  // -------------------------------------------------------------
  // 5. النوافذ المنبثقة: التحويل والتذكرة اليدوية والإشعار العام
  // -------------------------------------------------------------
  function openTransferModal(ticketId, preselectedToQueueId) {
    pendingTransferTicketId = ticketId;
    var ticket = allActiveTickets.find(function (t) { return t.id === ticketId; });
    var ticketNum = ticket ? ticket.ticket_number : 'A-102';
    if (transferModalTicketNum) transferModalTicketNum.textContent = ticketNum;

    // بناء قائمة الأقسام المستهدفة (استبعاد القسم الحالي)
    if (transferTargetQueueSelect) {
      var targetQueues = currentQueues.filter(function (q) {
        return !ticket || q.id !== ticket.queue_id;
      });
      transferTargetQueueSelect.innerHTML = targetQueues.map(function (q) {
        var selected = preselectedToQueueId === q.id ? ' selected' : '';
        return '<option value="' + q.id + '"' + selected + '>' + escHtml(q.name) + '</option>';
      }).join('');
    }

    if (transferNotesInput) transferNotesInput.value = '';
    if (transferModal) transferModal.style.display = 'flex';
  }

  function closeTransferModal() {
    if (transferModal) transferModal.style.display = 'none';
    pendingTransferTicketId = null;
  }

  function openManualTicketModal() {
    if (manualTicketQueueSelect) {
      manualTicketQueueSelect.innerHTML = currentQueues.map(function (q) {
        return '<option value="' + q.id + '">' + escHtml(q.name) + '</option>';
      }).join('');
    }
    if (manualTicketModal) manualTicketModal.style.display = 'flex';
  }

  function closeManualTicketModal() {
    if (manualTicketModal) manualTicketModal.style.display = 'none';
  }

  function openBroadcastModal() {
    if (broadcastModal) broadcastModal.style.display = 'flex';
  }

  function closeBroadcastModal() {
    if (broadcastModal) broadcastModal.style.display = 'none';
  }

  // -------------------------------------------------------------
  // 5.4 إدارة الورديات وتسليم الكاونترات والاستراحات
  // -------------------------------------------------------------
  var hotSwapModal = document.getElementById('adminHotSwapModal');
  var hotSwapForm = document.getElementById('hotSwapForm');
  var hotSwapActiveNotice = document.getElementById('hotSwapActiveCustomerNotice');
  var hotSwapTicketNum = document.getElementById('hotSwapTicketNum');
  var hotSwapIncomingPin = document.getElementById('hotSwapIncomingPin');
  var hotSwapNotesInput = document.getElementById('hotSwapNotesInput');
  var closeHotSwapModalBtn = document.getElementById('closeHotSwapModalBtn');
  var cancelHotSwapBtn = document.getElementById('cancelHotSwapBtn');
  var counterHotSwapBtn = document.getElementById('counterHotSwapBtn');
  var counterAdminTakeoverBtn = document.getElementById('counterAdminTakeoverBtn');
  var adminQuickHotSwapBox = document.getElementById('adminQuickHotSwapBox');
  var btnAdminQuickHotSwap = document.getElementById('btnAdminQuickHotSwap');
  var adminQuickRecBox = document.getElementById('adminQuickRecBox');
  var btnAdminQuickRecHandover = document.getElementById('btnAdminQuickRecHandover');

  function openHotSwapModal() {
    var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
    if (!cnt) return;

    if (cnt.current_ticket_id) {
      if (hotSwapActiveNotice) hotSwapActiveNotice.style.display = 'block';
      if (hotSwapTicketNum) hotSwapTicketNum.textContent = cnt.current_ticket_number || 'العميل الحالي';
    } else {
      if (hotSwapActiveNotice) hotSwapActiveNotice.style.display = 'none';
    }

    if (hotSwapIncomingPin) hotSwapIncomingPin.value = '';
    if (hotSwapNotesInput) hotSwapNotesInput.value = '';
    if (adminQuickHotSwapBox) {
      var isAdm = servicesStore && typeof servicesStore.isAdminLoggedIn === 'function' && servicesStore.isAdminLoggedIn();
      adminQuickHotSwapBox.style.display = isAdm ? 'block' : 'none';
    }
    if (hotSwapModal) hotSwapModal.style.display = 'flex';
  }

  function closeHotSwapModal() {
    if (hotSwapModal) hotSwapModal.style.display = 'none';
  }

  var breakModal = document.getElementById('adminBreakModal');
  var breakRequestForm = document.getElementById('breakRequestForm');
  var closeBreakModalBtn = document.getElementById('closeBreakModalBtn');
  var cancelBreakBtn = document.getElementById('cancelBreakBtn');
  var counterOnBreakBanner = document.getElementById('counterOnBreakBanner');
  var counterBreakReasonText = document.getElementById('counterBreakReasonText');
  var counterEndBreakBtn = document.getElementById('counterEndBreakBtn');

  function openBreakModal() {
    var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
    if (!cnt) return;
    if (cnt.current_ticket_id) {
      toast('لا يمكن بدء الاستراحة أثناء خدمة عميل. يرجى إنهاء المعاملة أولاً أو تحويلها.', 'error');
      return;
    }
    if (breakModal) breakModal.style.display = 'flex';
  }

  function closeBreakModal() {
    if (breakModal) breakModal.style.display = 'none';
  }

  var recHandoverModal = document.getElementById('adminReceptionHandoverModal');
  var recHandoverForm = document.getElementById('receptionHandoverForm');
  var closeRecHandoverBtn = document.getElementById('closeReceptionHandoverModalBtn');
  var cancelRecHandoverBtn = document.getElementById('cancelReceptionHandoverBtn');
  var recSummaryWaiting = document.getElementById('recSummaryWaiting');
  var recSummaryOverdue = document.getElementById('recSummaryOverdue');
  var recSummaryServed = document.getElementById('recSummaryServed');
  var recSummaryActiveCounters = document.getElementById('recSummaryActiveCounters');
  var incomingReceptionPin = document.getElementById('incomingReceptionPin');
  var receptionHandoverNotes = document.getElementById('receptionHandoverNotes');
  var dispatcherHandoverBtn = document.getElementById('dispatcherHandoverBtn');

  function openReceptionHandoverModal() {
    queueStore.getReceptionShiftSummary().then(function (res) {
      if (res.ok && res.summary) {
        if (recSummaryWaiting) recSummaryWaiting.textContent = res.summary.waitingTicketsCount;
        if (recSummaryOverdue) recSummaryOverdue.textContent = res.summary.overdueTicketsCount;
        if (recSummaryServed) recSummaryServed.textContent = res.summary.totalServedToday;
        if (recSummaryActiveCounters) recSummaryActiveCounters.textContent = res.summary.activeCountersCount + ' من ' + res.summary.totalCountersCount;
      }
    });

    if (incomingReceptionPin) incomingReceptionPin.value = '';
    if (receptionHandoverNotes) receptionHandoverNotes.value = '';
    if (adminQuickRecBox) {
      var isAdm = servicesStore && typeof servicesStore.isAdminLoggedIn === 'function' && servicesStore.isAdminLoggedIn();
      adminQuickRecBox.style.display = isAdm ? 'block' : 'none';
    }
    if (recHandoverModal) recHandoverModal.style.display = 'flex';
  }

  function closeReceptionHandoverModal() {
    if (recHandoverModal) recHandoverModal.style.display = 'none';
  }

  var supervisorModal = document.getElementById('adminSupervisorOverrideModal');
  var closeOverrideModalBtn = document.getElementById('closeOverrideModalBtn');
  var cancelOverrideBtn = document.getElementById('cancelOverrideBtn');
  var overrideCounterName = document.getElementById('overrideModalCounterName');
  var overrideForceSignoutBtn = document.getElementById('overrideForceSignoutBtn');
  var overrideForceBreakBtn = document.getElementById('overrideForceBreakBtn');
  var overrideQueuesCheckboxes = document.getElementById('overrideQueuesCheckboxes');
  var overrideOperatorSelect = document.getElementById('overrideOperatorSelect');
  var submitOverrideReassignBtn = document.getElementById('submitOverrideReassignBtn');
  var activeOverrideCounterId = null;

  function openSupervisorOverrideModal(counterId) {
    activeOverrideCounterId = counterId;
    var cnt = currentCounters.find(function (c) { return c.id === counterId; });
    if (!cnt) return;

    if (overrideCounterName) overrideCounterName.textContent = cnt.name;

    if (overrideQueuesCheckboxes) {
      overrideQueuesCheckboxes.innerHTML = currentQueues.map(function (q) {
        var isAssigned = Array.isArray(cnt.assigned_queue_ids) && cnt.assigned_queue_ids.includes(q.id);
        return (
          '<label style="display:flex; align-items:center; gap:8px; cursor:pointer; margin:0; font-size:0.85rem;">' +
            '<input type="checkbox" name="overrideQueueItem" value="' + q.id + '"' + (isAssigned ? ' checked' : '') + '>' +
            '<span>' + escHtml(q.name) + '</span>' +
          '</label>'
        );
      }).join('');
    }

    queueStore.getStaffConfig().then(function (res) {
      if (res.ok && res.users && overrideOperatorSelect) {
        overrideOperatorSelect.innerHTML = res.users.map(function (u) {
          var isCurrent = u.full_name === cnt.operator_name || u.id === cnt.current_user_id;
          return '<option value="' + u.id + '"' + (isCurrent ? ' selected' : '') + '>' + escHtml(u.full_name) + ' (' + escHtml(u.role) + ')</option>';
        }).join('');
      }
    });

    if (supervisorModal) supervisorModal.style.display = 'flex';
  }

  function closeSupervisorOverrideModal() {
    if (supervisorModal) supervisorModal.style.display = 'none';
    activeOverrideCounterId = null;
  }

  // -------------------------------------------------------------
  // 6. الإعدادات وتحديد نمط الخدمة
  // -------------------------------------------------------------
  function syncOperatingModeFields() {
    var allDay = operatingModeSelect && operatingModeSelect.value === 'always_open';
    if (closingTimeField) closingTimeField.style.display = allDay ? 'none' : '';
    if (maxWaitField) maxWaitField.style.display = allDay ? '' : 'none';
    if (resetHourField) resetHourField.style.display = allDay ? '' : 'none';
  }

  function renderSettingsView() {
    if (serviceModeSelect && currentSettings.service_mode) {
      serviceModeSelect.value = currentSettings.service_mode;
    }
    if (targetMinutesInput && currentSettings.target_service_minutes) {
      targetMinutesInput.value = currentSettings.target_service_minutes;
    }
    if (alertThresholdInput && currentSettings.alert_threshold) {
      alertThresholdInput.value = currentSettings.alert_threshold;
    }
    if (safetyMultiplierInput && currentSettings.safety_multiplier) {
      safetyMultiplierInput.value = currentSettings.safety_multiplier;
    }
    if (snoozeMinutesInput && currentSettings.snooze_minutes) {
      snoozeMinutesInput.value = currentSettings.snooze_minutes;
    }
    if (operatingModeSelect) {
      operatingModeSelect.value = currentSettings.operating_mode === 'always_open' ? 'always_open' : 'fixed_close';
    }
    if (closingTimeInput && currentSettings.closing_time) closingTimeInput.value = currentSettings.closing_time;
    if (maxWaitInput && currentSettings.max_wait_hours) maxWaitInput.value = currentSettings.max_wait_hours;
    if (resetHourInput && currentSettings.reset_hour !== undefined && currentSettings.reset_hour !== null) {
      resetHourInput.value = currentSettings.reset_hour;
    }
    syncOperatingModeFields();

    var tenantSlug = queueStore.getTenantSlug();
    var url = window.location.origin + '/queue.html?tenant=' + encodeURIComponent(tenantSlug);
    if (qrLinkInput) qrLinkInput.value = url;
    if (qrCodeImg) {
      qrCodeImg.src = 'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=' + encodeURIComponent(url);
    }

    renderCountersManagementTable();
  }

  // -------------------------------------------------------------
  // 6.1 بناء جدول إدارة وتعديل الكاونترات
  // -------------------------------------------------------------
  function renderCountersManagementTable() {
    var tbody = document.getElementById('adminCountersManagementTbody');
    if (!tbody) return;

    if (!currentCounters || !currentCounters.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#64748b;">لا توجد كاونترات مضافة حالياً. اضغط "➕ إضافة كاونتر جديد" للبدء.</td></tr>';
      return;
    }

    var html = currentCounters.map(function (c) {
      var queueNames = [];
      if (Array.isArray(c.assigned_queue_ids)) {
        c.assigned_queue_ids.forEach(function (qid) {
          var q = currentQueues.find(function (item) { return item.id === qid; });
          if (q) queueNames.push(q.name);
        });
      }
      var queueLabel = queueNames.length ? queueNames.join('، ') : 'جميع المسارات';
      var statusBadge = c.status === 'active'
        ? '<span style="background:#dcfce7; color:#16a34a; padding:3px 10px; border-radius:12px; font-size:0.8rem; font-weight:700;">🟢 نشط</span>'
        : (c.status === 'on_break'
            ? '<span style="background:#fef3c7; color:#d97706; padding:3px 10px; border-radius:12px; font-size:0.8rem; font-weight:700;">☕ استراحة</span>'
            : '<span style="background:#f1f5f9; color:#64748b; padding:3px 10px; border-radius:12px; font-size:0.8rem;">⚪ غير متاح</span>');

      return (
        '<tr style="border-bottom: 1px solid var(--color-border);">' +
          '<td style="padding: 10px 12px; font-weight: 700;">' + escHtml(c.counter_number || 1) + '</td>' +
          '<td style="padding: 10px 12px;">' +
            '<div style="display:flex; align-items:center; gap:8px;">' +
              '<input type="text" class="admin-input" title="اضغط Enter أو غيّر الاسم لحفظه فوراً" style="padding:5px 10px; font-size:0.88rem; font-weight:600; width:min(280px, 100%);" value="' + escHtml(c.name) + '" data-inline-counter-id="' + c.id + '" onchange="window.mkenInlineUpdateCounterName(this)">' +
            '</div>' +
          '</td>' +
          '<td style="padding: 10px 12px;">' + statusBadge + '</td>' +
          '<td style="padding: 10px 12px; font-size:0.85rem; color:#475569;">' + escHtml(queueLabel) + '</td>' +
          '<td style="padding: 10px 12px; text-align: center;">' +
            '<div style="display:flex; gap:6px; justify-content:center;">' +
              '<button type="button" class="btn btn--outline" style="padding:4px 8px; font-size:0.75rem;" onclick="window.mkenOpenEditCounterModal(\'' + c.id + '\')">✏️ تعديل</button>' +
              '<button type="button" class="btn btn--danger" style="padding:4px 8px; font-size:0.75rem; background:#ef4444; color:#fff; border:none; border-radius:4px;" onclick="window.mkenDeleteCounterClick(\'' + c.id + '\')">🗑️ حذف</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    tbody.innerHTML = html;
  }

  window.mkenInlineUpdateCounterName = function (inputEl) {
    var cid = inputEl.getAttribute('data-inline-counter-id');
    var newName = inputEl.value.trim();
    if (!cid || !newName) return;

    queueStore.updateCounter({ counterId: cid, name: newName }).then(function (res) {
      if (res.ok) {
        toast('تم تحديث اسم الكاونتر بنجاح ✅', 'success');
        refreshState();
      } else {
        toast(res.error || 'فشل تحديث اسم الكاونتر', 'error');
      }
    }).catch(function (err) {
      toast(err.message, 'error');
    });
  };

  window.mkenOpenEditCounterModal = function (counterId) {
    var c = currentCounters.find(function (item) { return item.id === counterId; });
    if (!c) return;

    var modal = document.getElementById('adminCounterModal');
    var title = document.getElementById('adminCounterModalTitle');
    var idInput = document.getElementById('modalCounterEditId');
    var nameInput = document.getElementById('modalCounterNameInput');
    var numInput = document.getElementById('modalCounterNumberInput');
    var queuesBox = document.getElementById('modalCounterQueuesCheckboxes');

    if (title) title.textContent = '✏️ تعديل بيانات الكاونتر';
    if (idInput) idInput.value = c.id;
    if (nameInput) nameInput.value = c.name;
    if (numInput) numInput.value = c.counter_number || 1;

    if (queuesBox) {
      queuesBox.innerHTML = currentQueues.map(function (q) {
        var isChecked = Array.isArray(c.assigned_queue_ids) && c.assigned_queue_ids.indexOf(q.id) !== -1;
        return (
          '<label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.85rem;">' +
            '<input type="checkbox" name="counterModalQueueItem" value="' + q.id + '"' + (isChecked ? ' checked' : '') + '> ' +
            '<span>' + escHtml(q.name) + '</span>' +
          '</label>'
        );
      }).join('');
    }

    if (modal) modal.style.display = 'flex';
  };

  window.mkenDeleteCounterClick = function (counterId) {
    var c = currentCounters.find(function (item) { return item.id === counterId; });
    var name = c ? c.name : 'الكاونتر';
    if (!confirm('هل أنت متأكد من حذف ' + name + '؟')) return;

    queueStore.deleteCounter(counterId).then(function (res) {
      if (res.ok) {
        toast('تم حذف الكاونتر بنجاح 🗑️', 'info');
        refreshState();
      } else {
        toast(res.error || 'تعذر حذف الكاونتر', 'error');
      }
    }).catch(function (err) {
      toast(err.message, 'error');
    });
  };

  // -------------------------------------------------------------
  // 7. ربط الأحداث وعمليات النقر واختصارات لوحة المفاتيح
  // -------------------------------------------------------------
  function bindEvents() {
    // 7.1 تبديل مساحات العمل (Tabs)
    viewButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchWorkspaceView(btn.getAttribute('data-view'));
      });
    });

    // 7.2 أحداث الاستقبال (Dispatcher)
    if (dispatcherNewTicketBtn) dispatcherNewTicketBtn.addEventListener('click', openManualTicketModal);
    if (dispatcherBroadcastBtn) dispatcherBroadcastBtn.addEventListener('click', openBroadcastModal);

    // أزرار التدخل البشري السريع (Manual Override Bar)
    var btnAddCap = document.getElementById('btnOverrideAddCapacity');
    var btnExtTime = document.getElementById('btnOverrideExtendTime');
    var btnPause = document.getElementById('btnOverridePause');
    var btnForceLock = document.getElementById('btnOverrideForceLock');
    var btnResume = document.getElementById('btnOverrideResume');
    var closeConfirmModalBtn = document.getElementById('closeOverrideConfirmModalBtn');
    var cancelConfirmModalBtn = document.getElementById('cancelOverrideConfirmBtn');
    var submitConfirmModalBtn = document.getElementById('submitOverrideConfirmBtn');

    if (btnAddCap) {
      btnAddCap.addEventListener('click', function () {
        QueueOverrideController.execute('ADD_CAPACITY', 10, 'زيادة استيعاب الصالة الميدانية (+10)', btnAddCap);
      });
    }

    if (btnExtTime) {
      btnExtTime.addEventListener('click', function () {
        QueueOverrideController.execute('EXTEND_TIME', 30, 'تمديد فترة عمل الوردية (+30 دقيقة)', btnExtTime);
      });
    }

    if (btnPause) {
      btnPause.addEventListener('click', function () {
        QueueOverrideController.openConfirmModal(
          'PAUSE_QUEUE', 
          15, 
          'تأكيد الإيقاف المؤقت (15 دقيقة)', 
          'سيتم تعليق إصدار التذاكر الجديدة عبر الـ QR وكافة القنوات لمدة 15 دقيقة لتهدئة الصالة. العملاء الحاصلون على أرقام مسبقاً سيستمر خدمتهم دون انقطاع.',
          'اجتماع طارئ وتنسيق داخلي للصالة (15 د)'
        );
      });
    }

    if (btnForceLock) {
      btnForceLock.addEventListener('click', function () {
        QueueOverrideController.openConfirmModal(
          'FORCE_LOCK', 
          0, 
          'تأكيد القفل الإجباري النهائي لليوم 🛑', 
          'تنبيه صارم: سيتم منع أي تذكرة جديدة نهائياً حتى بداية يوم العمل التالي. التذاكر الصادرة قبل هذه اللحظة تظل نشطة ومستحقة للخدمة نظامياً.',
          'انتهاء الطاقة الاستيعابية اليومية للكاونترات'
        );
      });
    }

    if (btnResume) {
      btnResume.addEventListener('click', function () {
        QueueOverrideController.execute('RESUME_OR_UNLOCK', 0, 'استئناف التشغيل الطبيعي للصالة', btnResume);
      });
    }

    if (closeConfirmModalBtn) closeConfirmModalBtn.addEventListener('click', QueueOverrideController.closeConfirmModal);
    if (cancelConfirmModalBtn) cancelConfirmModalBtn.addEventListener('click', QueueOverrideController.closeConfirmModal);
    if (submitConfirmModalBtn) submitConfirmModalBtn.addEventListener('click', QueueOverrideController.confirmPendingAction);

    // البحث السريع
    if (dispatcherSearchInput) {
      dispatcherSearchInput.addEventListener('input', function () {
        var q = dispatcherSearchInput.value.trim();
        if (q.length < 1) {
          if (dispatcherSearchResults) dispatcherSearchResults.style.display = 'none';
          return;
        }

        queueStore.searchTickets(q).then(function (res) {
          if (!dispatcherSearchResults) return;
          if (!res.ok || !res.tickets || !res.tickets.length) {
            dispatcherSearchResults.innerHTML = '<div style="padding:10px; font-size:0.82rem; color:var(--color-text-muted);">لم يتم العثور على تذاكر مطابقة.</div>';
            dispatcherSearchResults.style.display = 'block';
            return;
          }

          var html = res.tickets.map(function (t) {
            var customerLabel = cleanCustomerName(t.customer_name);
            return (
              '<div style="padding:8px 12px; border-bottom:1px solid var(--color-border); display:flex; justify-content:space-between; align-items:center;">' +
                '<div>' +
                  '<strong style="color:#1e3a8a;">#' + escHtml(t.ticket_number) + '</strong>' +
                  (customerLabel ? ' - <span style="font-size:0.82rem;">' + escHtml(customerLabel) + '</span>' : '') +
                  '<div style="font-size:0.75rem; color:var(--color-text-muted);">' + escHtml(t.queue_name) + ' (' + escHtml(t.status) + ')</div>' +
                '</div>' +
                '<span style="display:flex; gap:6px;">' +
                  (t.status === 'expired' && t.auto_closed
                    ? '<button type="button" class="btn btn--sm btn-search-restore" data-ticket-id="' + t.id + '" style="font-size:0.75rem; padding:3px 8px;">إعادة للطابور</button>'
                    : '') +
                  '<button type="button" class="btn btn--sm btn-search-transfer" data-ticket-id="' + t.id + '" style="font-size:0.75rem; padding:3px 8px;">تحويل 🔀</button>' +
                '</span>' +
              '</div>'
            );
          }).join('');

          dispatcherSearchResults.innerHTML = html;
          dispatcherSearchResults.style.display = 'block';

          dispatcherSearchResults.querySelectorAll('.btn-search-restore').forEach(function (btn) {
            btn.addEventListener('click', function () {
              dispatcherSearchResults.style.display = 'none';
              restoreAutoClosedTicket(btn.getAttribute('data-ticket-id'), btn);
            });
          });
          dispatcherSearchResults.querySelectorAll('.btn-search-transfer').forEach(function (btn) {
            btn.addEventListener('click', function () {
              dispatcherSearchResults.style.display = 'none';
              openTransferModal(btn.getAttribute('data-ticket-id'));
            });
          });
        });
      });
    }

    // 7.3 أحداث موظف الكاونتر (Counter Workspace)
    if (counterWorkspaceSelect) {
      counterWorkspaceSelect.addEventListener('change', function () {
        activeCounterId = counterWorkspaceSelect.value;
        renderCounterWorkspace();
      });
    }

    // استدعاء العميل التالي (الزر الضخم)
    if (counterCallNextBigBtn) {
      counterCallNextBigBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        counterCallNextBigBtn.disabled = true;
        counterCallNextBigBtn.textContent = 'جاري البحث في الطابور...';

        queueStore.callNext(activeCounterId).then(function (res) {
          counterCallNextBigBtn.disabled = false;
          counterCallNextBigBtn.innerHTML = '▶️ استدعاء العميل التالي';

          if (res.ok) {
            if (res.ticket) {
              toast('تم نداء العميل: ' + res.ticket.ticket_number, 'success');
              refresh();
            } else if (res.bumpedTicket) {
              toast('العميل قيد الخدمة في مسار آخر وتم حفظ دوره ذكياً (+1 Bump)', 'info');
              refresh();
            } else {
              toast(res.message || 'لا يوجد عملاء في مسارك حالياً.', 'info');
            }
          }
        }).catch(function (err) {
          counterCallNextBigBtn.disabled = false;
          counterCallNextBigBtn.innerHTML = '▶️ استدعاء العميل التالي';
          toast(err.message, 'error');
        });
      });
    }

    // إنهاء المعاملة
    if (counterCompleteBtn) {
      counterCompleteBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        counterCompleteBtn.disabled = true;
        queueStore.completeService(activeCounterId).then(function (res) {
          counterCompleteBtn.disabled = false;
          if (res.ok) {
            toast('تم إنهاء المعاملة وتحديث كفاءة الكاونتر ✅', 'success');
            refresh();
          }
        }).catch(function (err) {
          counterCompleteBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // تحويل من الكاونتر الحالي
    if (counterTransferBtn) {
      counterTransferBtn.addEventListener('click', function () {
        var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
        if (cnt && cnt.current_ticket_id) {
          openTransferModal(cnt.current_ticket_id);
        } else {
          toast('لا توجد معاملة نشطة لتحويلها.', 'error');
        }
      });
    }

    // تعليق مؤقت (Put On Hold)
    if (counterHoldBtn) {
      counterHoldBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        if (confirm('هل ترغب بتعليق هذه المعاملة مؤقتاً لتتمكن من خدمة العميل التالي؟')) {
          queueStore.holdTicket(activeCounterId).then(function (res) {
            if (res.ok) {
              toast('تم تعليق المعاملة مؤقتاً ⏸️', 'info');
              refresh();
            }
          }).catch(function (err) {
            toast(err.message, 'error');
          });
        }
      });
    }

    // إعادة النداء (Recall)
    if (counterRecallBtn) {
      counterRecallBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        counterRecallBtn.disabled = true;
        queueStore.recallTicket(activeCounterId).then(function (res) {
          counterRecallBtn.disabled = false;
          if (res.ok) {
            toast('تم إعادة إطلاق النداء والتنبيه الصوتي 📢', 'info');
          }
        }).catch(function (err) {
          counterRecallBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // أحداث استراحة الكاونتر وتبديل الورديات
    if (counterWorkspaceBreakBtn) {
      counterWorkspaceBreakBtn.addEventListener('click', openBreakModal);
    }
    if (closeBreakModalBtn) closeBreakModalBtn.addEventListener('click', closeBreakModal);
    if (cancelBreakBtn) cancelBreakBtn.addEventListener('click', closeBreakModal);

    if (breakRequestForm) {
      breakRequestForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!activeCounterId) return;
        var checkedReason = document.querySelector('input[name="breakReasonOption"]:checked');
        var reason = checkedReason ? checkedReason.value : 'rest';

        var submitBtn = document.getElementById('submitBreakBtn');
        if (submitBtn) submitBtn.disabled = true;

        queueStore.startBreak({ counterId: activeCounterId, reason: reason }).then(function (res) {
          if (submitBtn) submitBtn.disabled = false;
          closeBreakModal();
          if (res.ok) {
            toast('تم بدء الاستراحة وسحب الكاونتر من الطاقة الاستيعابية ☕', 'info');
            refresh();
          }
        }).catch(function (err) {
          if (submitBtn) submitBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    if (counterEndBreakBtn) {
      counterEndBreakBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        counterEndBreakBtn.disabled = true;
        queueStore.endBreak(activeCounterId).then(function (res) {
          counterEndBreakBtn.disabled = false;
          if (res.ok) {
            toast('تم استئناف العمل وعودة الكاونتر للطاقة الاستيعابية 🟢', 'success');
            refresh();
          }
        }).catch(function (err) {
          counterEndBreakBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // أحداث الاستلام الفوري لمدير النظام (Admin Direct Takeover)
    if (counterAdminTakeoverBtn) {
      counterAdminTakeoverBtn.addEventListener('click', function () {
        if (!activeCounterId) return;
        var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
        if (!cnt) return;
        if (confirm('هل ترغب في استلام ' + cnt.name + ' فوراً وتولي خدمته كمدير للنظام؟')) {
          counterAdminTakeoverBtn.disabled = true;
          queueStore.hotSwapCounter({
            counterId: activeCounterId,
            isAdmin: true,
            adminName: 'مدير النظام (Admin)',
            handoverOption: 'handover_active',
            handoverNotes: 'استلام مباشر بصلاحية الإدارة'
          }).then(function (res) {
            counterAdminTakeoverBtn.disabled = false;
            if (res.ok) {
              toast('تم تولي الكاونتر بنجاح! أنت الآن المشغل المعتمد 👑', 'success');
              refresh();
            }
          }).catch(function (err) {
            counterAdminTakeoverBtn.disabled = false;
            toast(err.message, 'error');
          });
        }
      });
    }

    if (btnAdminQuickHotSwap) {
      btnAdminQuickHotSwap.addEventListener('click', function () {
        if (!activeCounterId) return;
        var checkedOpt = document.querySelector('input[name="hotSwapHandoverOption"]:checked');
        var option = checkedOpt ? checkedOpt.value : 'handover_active';
        var notes = hotSwapNotesInput ? hotSwapNotesInput.value.trim() : 'استلام مباشر بصلاحية الإدارة';

        btnAdminQuickHotSwap.disabled = true;
        btnAdminQuickHotSwap.textContent = 'جاري الاعتماد...';

        queueStore.hotSwapCounter({
          counterId: activeCounterId,
          isAdmin: true,
          adminName: 'مدير النظام (Admin)',
          handoverOption: option,
          handoverNotes: notes
        }).then(function (res) {
          btnAdminQuickHotSwap.disabled = false;
          btnAdminQuickHotSwap.textContent = '👑 استلام الكاونتر فوراً بصلاحية الأدمن (تجاوز رمز PIN)';
          closeHotSwapModal();
          if (res.ok) {
            toast('تم استلام الكاونتر فوراً بصلاحية الأدمن بنجاح 🚀', 'success');
            refresh();
          }
        }).catch(function (err) {
          btnAdminQuickHotSwap.disabled = false;
          btnAdminQuickHotSwap.textContent = '👑 استلام الكاونتر فوراً بصلاحية الأدمن (تجاوز رمز PIN)';
          toast(err.message, 'error');
        });
      });
    }

    if (btnAdminQuickRecHandover) {
      btnAdminQuickRecHandover.addEventListener('click', function () {
        var notes = receptionHandoverNotes ? receptionHandoverNotes.value.trim() : 'استلام شاشة القيادة لمدير النظام';

        btnAdminQuickRecHandover.disabled = true;
        btnAdminQuickRecHandover.textContent = 'جاري الاعتماد...';

        queueStore.receptionHandover({
          outgoingUserId: 'usr-admin',
          isAdmin: true,
          adminName: 'مدير النظام (Admin)',
          handoverNotes: notes
        }).then(function (res) {
          btnAdminQuickRecHandover.disabled = false;
          btnAdminQuickRecHandover.textContent = '👑 اعتماد تسليم شاشة القيادة للأدمن (تجاوز رمز PIN)';
          closeReceptionHandoverModal();
          if (res.ok) {
            toast('تم اعتماد شاشة القيادة لمدير النظام بنجاح 📋', 'success');
            refresh();
          }
        }).catch(function (err) {
          btnAdminQuickRecHandover.disabled = false;
          btnAdminQuickRecHandover.textContent = '👑 اعتماد تسليم شاشة القيادة للأدمن (تجاوز رمز PIN)';
          toast(err.message, 'error');
        });
      });
    }

    // أحداث تسليم الوردية السريع (Hot Swap)
    if (counterHotSwapBtn) counterHotSwapBtn.addEventListener('click', openHotSwapModal);
    if (closeHotSwapModalBtn) closeHotSwapModalBtn.addEventListener('click', closeHotSwapModal);
    if (cancelHotSwapBtn) cancelHotSwapBtn.addEventListener('click', closeHotSwapModal);

    if (hotSwapForm) {
      hotSwapForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!activeCounterId) return;
        var pin = hotSwapIncomingPin ? hotSwapIncomingPin.value.trim() : '';
        var checkedOpt = document.querySelector('input[name="hotSwapHandoverOption"]:checked');
        var option = checkedOpt ? checkedOpt.value : 'handover_active';
        var notes = hotSwapNotesInput ? hotSwapNotesInput.value.trim() : '';

        var submitBtn = document.getElementById('submitHotSwapBtn');
        if (submitBtn) submitBtn.disabled = true;

        queueStore.hotSwapCounter({
          counterId: activeCounterId,
          incomingPin: pin,
          handoverOption: option,
          handoverNotes: notes
        }).then(function (res) {
          if (submitBtn) submitBtn.disabled = false;
          closeHotSwapModal();
          if (res.ok) {
            toast('تم تسليم الوردية للموظف البديل (' + res.newAgent.full_name + ') بنجاح دون انقطاع 🚀', 'success');
            refresh();
          }
        }).catch(function (err) {
          if (submitBtn) submitBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // أحداث تسليم وردية الاستقبال (Reception Handover)
    if (dispatcherHandoverBtn) dispatcherHandoverBtn.addEventListener('click', openReceptionHandoverModal);
    if (closeRecHandoverBtn) closeRecHandoverBtn.addEventListener('click', closeReceptionHandoverModal);
    if (cancelRecHandoverBtn) cancelRecHandoverBtn.addEventListener('click', closeReceptionHandoverModal);

    if (receptionHandoverForm) {
      receptionHandoverForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var pin = incomingReceptionPin ? incomingReceptionPin.value.trim() : '';
        var notes = receptionHandoverNotes ? receptionHandoverNotes.value.trim() : '';

        var submitBtn = document.getElementById('submitReceptionHandoverBtn');
        if (submitBtn) submitBtn.disabled = true;

        queueStore.receptionHandover({
          outgoingUserId: 'usr-rec-default',
          incomingPin: pin,
          handoverNotes: notes
        }).then(function (res) {
          if (submitBtn) submitBtn.disabled = false;
          closeReceptionHandoverModal();
          if (res.ok) {
            toast('تم اعتماد تسليم شاشة القيادة للزميل (' + res.incomingUser.full_name + ') بنجاح 📋', 'success');
            refresh();
          }
        }).catch(function (err) {
          if (submitBtn) submitBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // أحداث تحكم المشرف بالكاونترات (Supervisor Override)
    if (closeOverrideModalBtn) closeOverrideModalBtn.addEventListener('click', closeSupervisorOverrideModal);
    if (cancelOverrideBtn) cancelOverrideBtn.addEventListener('click', closeSupervisorOverrideModal);

    if (overrideForceSignoutBtn) {
      overrideForceSignoutBtn.addEventListener('click', function () {
        if (!activeOverrideCounterId) return;
        if (confirm('هل أنت متأكد من إنهاء جلسة هذا الكاونتر قسرياً؟')) {
          queueStore.supervisorForceSignout({ counterId: activeOverrideCounterId, targetStatus: 'offline' }).then(function (res) {
            closeSupervisorOverrideModal();
            toast('تم إنهاء جلسة الكاونتر قسرياً 🚪', 'info');
            refresh();
          }).catch(function (err) {
            toast(err.message, 'error');
          });
        }
      });
    }

    if (overrideForceBreakBtn) {
      overrideForceBreakBtn.addEventListener('click', function () {
        if (!activeOverrideCounterId) return;
        queueStore.supervisorForceSignout({ counterId: activeOverrideCounterId, targetStatus: 'on_break' }).then(function (res) {
          closeSupervisorOverrideModal();
          toast('تم تحويل الكاونتر إلى استراحة عن بُعد ☕', 'info');
          refresh();
        }).catch(function (err) {
          toast(err.message, 'error');
        });
      });
    }

    if (submitOverrideReassignBtn) {
      submitOverrideReassignBtn.addEventListener('click', function () {
        if (!activeOverrideCounterId) return;
        var selectedQueues = [];
        document.querySelectorAll('input[name="overrideQueueItem"]:checked').forEach(function (cb) {
          selectedQueues.push(cb.value);
        });
        var newUserId = overrideOperatorSelect ? overrideOperatorSelect.value : null;

        submitOverrideReassignBtn.disabled = true;
        queueStore.supervisorReassignCounter({
          counterId: activeOverrideCounterId,
          newQueueIds: selectedQueues,
          newUserId: newUserId
        }).then(function (res) {
          submitOverrideReassignBtn.disabled = false;
          closeSupervisorOverrideModal();
          toast('تم تحديث مسارات الكاونتر والموظف المشغل بنجاح ✅', 'success');
          refresh();
        }).catch(function (err) {
          submitOverrideReassignBtn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // 7.4 أحداث نافذة التحويل الذكي
    if (closeTransferModalBtn) closeTransferModalBtn.addEventListener('click', closeTransferModal);
    if (cancelTransferBtn) cancelTransferBtn.addEventListener('click', closeTransferModal);

    if (transferTicketForm) {
      transferTicketForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!pendingTransferTicketId) return;

        var toQueueId = transferTargetQueueSelect ? transferTargetQueueSelect.value : null;
        var checkedPriority = document.querySelector('input[name="transferPriorityOption"]:checked');
        var priorityLevel = checkedPriority ? checkedPriority.value : 'standard';
        var notes = transferNotesInput ? transferNotesInput.value.trim() : '';

        var confirmBtn = document.getElementById('confirmTransferBtn');
        if (confirmBtn) {
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'جاري التحويل...';
        }

        var isCounterMode = currentWorkspaceMode === 'counter';
        queueStore.transferTicket({
          ticketId: pendingTransferTicketId,
          toQueueId: toQueueId,
          priorityLevel: priorityLevel,
          transferNotes: notes,
          userRole: isCounterMode ? 'counter_agent' : 'receptionist',
          counterId: isCounterMode ? activeCounterId : null
        }).then(function (res) {
          if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'تأكيد التحويل الآن 🔀';
          }
          closeTransferModal();
          if (res.ok) {
            toast('تم تحويل التذكرة بنجاح إلى القسم المستهدف!', 'success');
            refresh();
          }
        }).catch(function (err) {
          if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'تأكيد التحويل الآن 🔀';
          }
          toast(err.message, 'error');
        });
      });
    }

    // 7.5 أحداث نافذة التذكرة اليدوية
    if (closeManualTicketModalBtn) closeManualTicketModalBtn.addEventListener('click', closeManualTicketModal);
    if (cancelManualTicketBtn) cancelManualTicketBtn.addEventListener('click', closeManualTicketModal);

    if (manualTicketForm) {
      manualTicketForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var qId = manualTicketQueueSelect ? manualTicketQueueSelect.value : null;
        var name = manualCustomerNameInput ? manualCustomerNameInput.value.trim() : '';
        var phone = manualCustomerPhoneInput ? manualCustomerPhoneInput.value.trim() : '';
        var notes = manualTicketNotesInput ? manualTicketNotesInput.value.trim() : '';

        var btn = document.getElementById('submitManualTicketBtn');
        if (btn) btn.disabled = true;

        queueStore.issueManualTicket({
          queueId: qId,
          customerName: name,
          customerPhone: phone,
          notes: notes
        }).then(function (res) {
          if (btn) btn.disabled = false;
          closeManualTicketModal();
          if (res.ok) {
            toast('تم إصدار التذكرة رقم (' + res.ticket.ticket_number + ') بنجاح 🖨️', 'success');
            refresh();
          }
        }).catch(function (err) {
          if (btn) btn.disabled = false;
          toast(err.message, 'error');
        });
      });
    }

    // 7.6 أحداث نافذة الإشعار العام
    if (closeBroadcastModalBtn) closeBroadcastModalBtn.addEventListener('click', closeBroadcastModal);
    if (cancelBroadcastBtn) cancelBroadcastBtn.addEventListener('click', closeBroadcastModal);

    if (broadcastNoticeForm) {
      broadcastNoticeForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var text = broadcastNoticeTextInput ? broadcastNoticeTextInput.value.trim() : '';
        if (!text) return;

        queueStore.broadcastNotice(text).then(function (res) {
          closeBroadcastModal();
          if (res.ok) toast('تم بث الإشعار بنجاح لجميع الشاشات 📢', 'success');
        });
      });
    }

    // 7.7 حفظ الإعدادات
    if (operatingModeSelect) operatingModeSelect.addEventListener('change', syncOperatingModeFields);
    syncOperatingModeFields();
    if (saveSettingsBtn) {
      saveSettingsBtn.addEventListener('click', function () {
        var newSettings = {
          service_mode: serviceModeSelect ? serviceModeSelect.value : 'hybrid',
          target_service_minutes: targetMinutesInput ? parseInt(targetMinutesInput.value, 10) : 10,
          alert_threshold: alertThresholdInput ? parseInt(alertThresholdInput.value, 10) : 2,
          safety_multiplier: safetyMultiplierInput ? parseFloat(safetyMultiplierInput.value) : 1.15,
          snooze_minutes: snoozeMinutesInput ? parseInt(snoozeMinutesInput.value, 10) : 5,
          operating_mode: operatingModeSelect ? operatingModeSelect.value : (currentSettings.operating_mode || 'fixed_close'),
          closing_time: closingTimeInput ? closingTimeInput.value : (currentSettings.closing_time || '00:00'),
          max_wait_hours: maxWaitInput ? parseInt(maxWaitInput.value, 10) : (currentSettings.max_wait_hours || 6),
          reset_hour: resetHourInput ? parseInt(resetHourInput.value, 10) : (currentSettings.reset_hour != null ? currentSettings.reset_hour : 4)
        };

        queueStore.saveConfig({ settings: newSettings }).then(function (res) {
          if (res.ok) {
            if (servicesStore && typeof servicesStore.loadConfig === 'function') {
              var mainCfg = servicesStore.loadConfig();
              mainCfg.queue = Object.assign({}, mainCfg.queue || {}, newSettings);
              servicesStore.saveConfig(mainCfg);
            }
            toast('تم حفظ إعدادات ونمط المنشأة بنجاح! 💾', 'success');
          }
        });
      });
    }

    if (openHallDisplayBtn) {
      openHallDisplayBtn.addEventListener('click', function () {
        var slug = queueStore.getTenantSlug();
        window.open('queue-display.html?tenant=' + encodeURIComponent(slug), '_blank');
      });
    }

    // 7.71 إدارة الكاونترات ونقاط الخدمة (Add, Edit, Delete)
    var addNewCounterBtn = document.getElementById('adminAddNewCounterBtn');
    var counterModal = document.getElementById('adminCounterModal');
    var closeCounterModalBtn = document.getElementById('closeCounterModalBtn');
    var cancelCounterModalBtn = document.getElementById('cancelCounterModalBtn');
    var counterModalForm = document.getElementById('adminCounterModalForm');

    function openAddCounterModal() {
      var title = document.getElementById('adminCounterModalTitle');
      var idInput = document.getElementById('modalCounterEditId');
      var nameInput = document.getElementById('modalCounterNameInput');
      var numInput = document.getElementById('modalCounterNumberInput');
      var queuesBox = document.getElementById('modalCounterQueuesCheckboxes');

      if (title) title.textContent = '➕ إضافة كاونتر جديد';
      if (idInput) idInput.value = '';
      if (nameInput) nameInput.value = 'كاونتر ' + (currentCounters.length + 1);
      if (numInput) numInput.value = currentCounters.length + 1;

      if (queuesBox) {
        queuesBox.innerHTML = currentQueues.map(function (q) {
          return (
            '<label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.85rem;">' +
              '<input type="checkbox" name="counterModalQueueItem" value="' + q.id + '" checked> ' +
              '<span>' + escHtml(q.name) + '</span>' +
            '</label>'
          );
        }).join('');
      }

      if (counterModal) counterModal.style.display = 'flex';
    }

    function closeCounterModal() {
      if (counterModal) counterModal.style.display = 'none';
    }

    if (addNewCounterBtn) addNewCounterBtn.addEventListener('click', openAddCounterModal);
    if (closeCounterModalBtn) closeCounterModalBtn.addEventListener('click', closeCounterModal);
    if (cancelCounterModalBtn) cancelCounterModalBtn.addEventListener('click', closeCounterModal);

    if (counterModalForm) {
      counterModalForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var idInput = document.getElementById('modalCounterEditId');
        var nameInput = document.getElementById('modalCounterNameInput');
        var numInput = document.getElementById('modalCounterNumberInput');
        var editId = idInput ? idInput.value : '';
        var name = nameInput ? nameInput.value.trim() : '';
        var num = numInput ? parseInt(numInput.value, 10) : 1;

        var selectedQueues = [];
        var checkboxes = document.querySelectorAll('input[name="counterModalQueueItem"]:checked');
        checkboxes.forEach(function (cb) { selectedQueues.push(cb.value); });

        if (!name) {
          toast('يرجى إدخال اسم الكاونتر', 'error');
          return;
        }

        if (editId) {
          // تعديل كاونتر قائم
          queueStore.updateCounter({
            counterId: editId,
            name: name,
            counterNumber: num,
            assignedQueueIds: selectedQueues
          }).then(function (res) {
            if (res.ok) {
              toast('تم تعديل بيانات الكاونتر بنجاح ✅', 'success');
              closeCounterModal();
              refreshState();
            } else {
              toast(res.error || 'فشل التعديل', 'error');
            }
          }).catch(function (err) { toast(err.message, 'error'); });
        } else {
          // إضافة كاونتر جديد
          queueStore.addCounter({
            name: name,
            counterNumber: num,
            assignedQueueIds: selectedQueues
          }).then(function (res) {
            if (res.ok) {
              toast('تمت إضافة الكاونتر بنجاح 🪑', 'success');
              closeCounterModal();
              refreshState();
            } else {
              toast(res.error || 'فشل إضافة الكاونتر', 'error');
            }
          }).catch(function (err) { toast(err.message, 'error'); });
        }
      });
    }

    // 7.8 اختصارات لوحة المفاتيح لموظف الكاونتر
    document.addEventListener('keydown', function (e) {
      // فقط عند التواجد في شاشة الكاونتر وعدم وجود نافذة منبثقة مفتوحة
      if (currentWorkspaceMode === 'counter' && (!transferModal || transferModal.style.display === 'none')) {
        // مسافة (Space) للنداء إذا كان الكاونتر شاغراً
        if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
          var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
          if (cnt && !cnt.current_ticket_id && counterCallNextBigBtn && !counterCallNextBigBtn.disabled) {
            e.preventDefault();
            counterCallNextBigBtn.click();
          }
        }
        // إنتر (Enter) لإنهاء المعاملة إذا كان يخدم
        if (e.code === 'Enter' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
          var cnt = currentCounters.find(function (c) { return c.id === activeCounterId; });
          if (cnt && cnt.current_ticket_id && counterCompleteBtn && !counterCompleteBtn.disabled) {
            e.preventDefault();
            counterCompleteBtn.click();
          }
        }
      }
    });
  }

  // -------------------------------------------------------------
  // 8. الاستماع لأحداث SSE الحية مع حظر الاسترجاع المتقادم
  // -------------------------------------------------------------
  function setupSSE() {
    var sseOpts = { branchId: selectedBranchId };
    if (selectedZoneId && selectedZoneId !== 'all') {
      sseOpts.zoneId = selectedZoneId;
    }

    queueStore.listenToEvents(function (evt, data) {
      if (evt === 'override_applied' && data) {
        QueueOverrideController.handleRealtime(data);
        return;
      }
      if (data && data.state_revision && data.state_revision < QueueOverrideController.getActiveRevision()) {
        console.warn('[SSE Guard] Ignored stale event revision:', data.state_revision, 'current:', QueueOverrideController.getActiveRevision());
        return;
      }
      if (['ticket_created', 'ticket_called', 'ticket_in_service', 'service_completed', 'ticket_transferred', 'ticket_held', 'ticket_snoozed', 'counter_status_changed', 'counter_swapped', 'reception_handover', 'config_updated'].indexOf(evt) !== -1) {
        refresh();
      }
    }, null, sseOpts);
  }

  // واجهة الوحدة
  window.MkenAdminQueue = {
    refresh: refresh,
    deleteZone: function (zoneId) {
      if (!confirm('هل أنت متأكد من تعطيل هذه المنطقة؟')) return;
      queueStore.deleteZone(zoneId).then(function (res) {
        if (res.ok) {
          toast('تم تعطيل المنطقة بنجاح', 'success');
          loadZonesList();
          setTimeout(renderZoneModalContent, 300);
          refresh();
        } else {
          toast(res.error || 'فشل تعطيل المنطقة', 'error');
        }
      }).catch(function (err) { toast(err.message, 'error'); });
    },
    purchaseExtraZone: function () {
      var confirmed = confirm('💳 تأكيد ترقية سعة مكاتب الاستقبال:\n\n- عدد المكاتب الإضافية: 1 مكتب استقبال\n- السعر الشهري: 149.00 ر.س\n- ضريبة القيمة المضافة (15%): 22.35 ر.س\n- الإجمالي المستحق: 171.35 ر.س\n\nهل ترغب في تأكيد الترقية وإصدار الفاتورة الفورية؟');
      if (!confirmed) return;
      queueStore.purchaseExtraZones(1).then(function (res) {
        if (res && res.ok) {
          toast('تمت الترقية بنجاح! سعتك الحالية: ' + res.max_allowed_zones + ' مكاتب.', 'success');
          renderZoneModalContent();
          loadZonesList();
          refresh();
        } else {
          toast(res && res.error ? res.error : 'فشل إتمام الترقية', 'error');
        }
      }).catch(function (err) { toast(err.message, 'error'); });
    },
    enableOnPremise: function () {
      var confirmed = confirm('🐳 تأكيد طلب حزمة التشغيل المحلي المؤسسي (On-Premise Docker):\n\n- التكلفة السنوية: 4,999.00 ر.س (+15% ضريبة)\n- المزايا: عمل كامل بدون إنترنت (Air-Gapped)، دعم 600+ عيادة عبر PgBouncer، رخصة مشفرة رقمياً Ed25519.\n\nهل تؤكد تفعيل رخصة التشغيل المحلي؟');
      if (!confirmed) return;
      queueStore.enableOnPremiseAddon().then(function (res) {
        if (res && res.ok) {
          toast('تم تفعيل رخصة التشغيل المحلي بنجاح!', 'success');
          renderZoneModalContent();
        } else {
          toast(res && res.error ? res.error : 'فشل تفعيل رخصة التشغيل المحلي', 'error');
        }
      }).catch(function (err) { toast(err.message, 'error'); });
    },
    enableWalletPassesAddon: function () {
      var confirmed = confirm('💳 تأكيد تفعيل بطاقات المحفظة الرقمية (Google + Apple Wallet):\n\n- التكلفة السنوية: 199.00 ر.س (+15% ضريبة)\n- المزايا: إضافة التذكرة لمحفظة الهاتف مع تحديث لحظي للدور.\n\nهل تؤكد تفعيل خدمة بطاقات المحفظة؟');
      if (!confirmed) return;
      queueStore.enableWalletPassesAddon(12).then(function (res) {
        if (res && res.ok) {
          toast('تم تفعيل بطاقات المحفظة الرقمية بنجاح!', 'success');
          renderZoneModalContent();
        } else {
          toast(res && res.error ? res.error : 'فشل تفعيل بطاقات المحفظة', 'error');
        }
      }).catch(function (err) { toast(err.message, 'error'); });
    },
    copyLicenseKey: function () {
      var input = document.getElementById('onpremLicenseKeyInput');
      if (!input) return;
      var text = input.value;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          toast('تم نسخ مفتاح الترخيص بنجاح 📋', 'success');
        }).catch(function () {
          input.select();
          document.execCommand('copy');
          toast('تم نسخ مفتاح الترخيص 📋', 'success');
        });
      } else {
        input.select();
        document.execCommand('copy');
        toast('تم نسخ مفتاح الترخيص 📋', 'success');
      }
    },
    init: function () {
      bindEvents();
      switchWorkspaceView('dispatcher');
      setupSSE();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.MkenAdminQueue.init);
  } else {
    window.MkenAdminQueue.init();
  }

})();
