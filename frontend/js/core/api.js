/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - CENTRAL API BRIDGE, CACHE & OFFLINE QUEUE ENGINE (V2.3.1)
 * File: frontend/js/core/api.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  function getApiWorkerUrl() {
    if (window.CONFIG?.API_URL) return window.CONFIG.API_URL;
    if (window.CONFIG?.API_BASE_URL) return window.CONFIG.API_BASE_URL;
    if (window.API_BASE_URL) return window.API_BASE_URL;
    return 'https://uapgzjzjbrjupfwnrrnq.supabase.co/functions/v1/api';
  }

  const API_WORKER_URL = getApiWorkerUrl();
  window.API_WORKER_URL = API_WORKER_URL;

  window.AppState = window.AppState || {
    currentUser: localStorage.getItem('golden_user_name') || null,
    currentUserRole: localStorage.getItem('golden_user_role') || null,
    authToken: localStorage.getItem('golden_auth_token') || null,
    currentModule: 'dashboard'
  };

  window.gDataCache = window.gDataCache || {};

  // Clean legacy cached responses
  try {
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('api_cache_checkLogin') || k.startsWith('api_cache_undefined')) {
        localStorage.removeItem(k);
      }
    });
  } catch (e) { }

  function getFreshAuthToken() {
    const token =
      localStorage.getItem('golden_auth_token') ||
      localStorage.getItem('token') ||
      (window.AppState ? window.AppState.authToken : null) ||
      '';
    if (window.AppState) window.AppState.authToken = token;
    return token;
  }

  function getActiveUserScope() {
    const u = String(localStorage.getItem('golden_user_name') || window.AppState?.currentUser || 'guest').toLowerCase().trim();
    const r = String(localStorage.getItem('golden_user_role') || window.AppState?.currentUserRole || 'viewer').toLowerCase().trim();
    return `${u}_${r}`;
  }

  // ============================================================================
  // 1. OFFLINE OUTBOX QUEUE ENGINE
  // ============================================================================

  const ENQUEUEABLE_OFFLINE_ACTIONS = new Set([
    'saveBankCashEntry',
    'saveIncomeEntry',
    'saveExpenseEntry',
    'saveCashierEntry',
    'saveStudentMoneyEntry',
    'savePmCashierBookEntry',
    'saveCanteenBookEntry',
    'saveHrPayrollForm',
    'saveStudentEntry',
    'saveUniformEntry',
    'savePromotionEntry'
  ]);

  window.OfflineSync = {
    QUEUE_KEY: 'golden_pending_queue',

    getQueue() {
      try {
        const q = localStorage.getItem(this.QUEUE_KEY);
        return q ? JSON.parse(q) : [];
      } catch (e) {
        return [];
      }
    },

    generateOfflineIncomeVoucher(entryDate, queue) {
      const dStr = entryDate ? String(entryDate).split('T')[0] : (window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));
      const p = dStr.split('-');
      const ddmmyy = p.length === 3 ? `${p[2]}${p[1]}${p[0].slice(-2)}` : '000000';
      const targetPrefix = `INC-${ddmmyy}-`;
      let maxSerial = 0;

      if (Array.isArray(window.incomeActiveData)) {
        window.incomeActiveData.forEach((r) => {
          const v = String(r.vrNo || r.vr_no || '');
          if (v.startsWith(targetPrefix)) {
            const num = parseInt(v.replace(targetPrefix, ''), 10);
            if (!isNaN(num) && num > maxSerial) maxSerial = num;
          }
        });
      }

      const lastCachedVr = localStorage.getItem('golden_latest_income_voucher') || '';
      if (lastCachedVr.startsWith(targetPrefix)) {
        const num = parseInt(lastCachedVr.replace(targetPrefix, ''), 10);
        if (!isNaN(num) && num > maxSerial) maxSerial = num;
      }

      (queue || []).forEach((item) => {
        const v = String(item.vrNo || item.payload?.vrNo || '');
        if (v.startsWith(targetPrefix)) {
          const num = parseInt(v.replace(targetPrefix, ''), 10);
          if (!isNaN(num) && num > maxSerial) maxSerial = num;
        }
      });

      const finalVrNo = `${targetPrefix}${String(maxSerial + 1).padStart(3, '0')}`;
      try { localStorage.setItem('golden_latest_income_voucher', finalVrNo); } catch (e) { }
      return finalVrNo;
    },

    async enqueue(action, payload = {}, method = 'POST') {
      if (window.Utils?.normalizeObjectDigits) {
        payload = window.Utils.normalizeObjectDigits(payload);
      }
      const queue = this.getQueue();
      const rawAction = String(action || '');
      const rawBook = String(payload.bookName || payload.book || '').trim();
      const isIncome = rawAction.includes('Income');

      let prefix = 'REC';
      let bookLabel = 'Main Income Book';

      if (isIncome) {
        prefix = 'INC';
        bookLabel = 'Main Income Book';
      } else if (rawAction.includes('Payroll') || rawAction.includes('Staff')) {
        prefix = 'SAL';
        bookLabel = 'HR Payroll Exp Book';
      } else if (rawAction.includes('StudentMoney')) {
        prefix = 'STM';
        bookLabel = 'Student Money';
      } else if (rawAction.includes('PmCashier')) {
        prefix = 'PMC';
        bookLabel = 'PM Cashier Book';
      } else if (rawAction.includes('Canteen')) {
        prefix = 'CAN';
        bookLabel = 'Canteen Book';
      } else if (rawAction.includes('BankCash')) {
        const isBank = rawBook.toLowerCase().includes('bank');
        prefix = isBank ? 'BNK' : 'CAH';
        bookLabel = isBank ? 'Main Bank Book' : 'Main Cash Book';
      } else if (rawAction.includes('Cashier')) {
        if (rawBook === 'CABank') { prefix = 'CAB'; bookLabel = 'Cashier Bank Book'; }
        else if (rawBook === 'CACash') { prefix = 'CAC'; bookLabel = 'Cashier Cash Book'; }
        else if (rawBook === 'CAOffice') { prefix = 'CAO'; bookLabel = 'CAOffice Book'; }
        else if (rawBook === 'CAKitchen') { prefix = 'CAK'; bookLabel = 'CAKitchen Book'; }
        else if (rawBook === 'CAPayroll') { prefix = 'CAP'; bookLabel = 'CAPayroll Book'; }
        else { prefix = 'CAC'; bookLabel = 'Cashier Cash Book'; }
      } else if (rawAction.includes('Expense')) {
        prefix = rawBook.toLowerCase().includes('kitchen') ? 'KIT' : 'OFF';
        bookLabel = rawBook.toLowerCase().includes('kitchen') ? 'Kitchen Exp Book' : 'Office Exp Book';
      } else if (rawBook) {
        prefix = rawBook.slice(0, 3).toUpperCase();
        bookLabel = rawBook;
      }

      const tempId = (payload.uniqueId && String(payload.uniqueId).trim() !== '')
        ? String(payload.uniqueId).trim()
        : `${prefix}_OFF_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

      if (queue.some((item) => item.id === tempId)) return null;

      let assignedVrNo = '';
      let isTemp = false;
      if (isIncome) {
        assignedVrNo = this.generateOfflineIncomeVoucher(payload.date || payload.effDate, queue);
        isTemp = false;
      } else {
        assignedVrNo = `TEMP-${Date.now().toString().slice(-6)}`;
        isTemp = true;
      }

      payload.uniqueId = tempId;
      payload.vrNo = assignedVrNo;

      const entry = {
        id: tempId,
        action,
        method,
        payload: { ...payload, uniqueId: tempId, vrNo: assignedVrNo, isOfflineTempVr: isTemp },
        timestamp: new Date().toISOString(),
        bookName: bookLabel,
        category: payload.category || payload.subCategory || payload.accountName || payload.entryType || '-',
        description: payload.description || payload.remark || payload.name || payload.fyidName || 'Offline Entry',
        studentId: payload.studentId || payload.id || '-',
        studentName: payload.fyidName || payload.name || payload.studentName || '-',
        amount: payload.credit || payload.debit || payload.amount || 0,
        date: payload.date || payload.effDate || (window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10)),
        vrNo: assignedVrNo
      };

      queue.push(entry);
      localStorage.setItem(this.QUEUE_KEY, JSON.stringify(queue));

      if (typeof window.updatePendingUI === 'function') window.updatePendingUI();
      return entry;
    },

    remove(id) {
      const queue = this.getQueue().filter((item) => item.id !== id);
      localStorage.setItem(this.QUEUE_KEY, JSON.stringify(queue));
      if (typeof window.updatePendingUI === 'function') window.updatePendingUI();
    },

    clearAll() {
      localStorage.removeItem(this.QUEUE_KEY);
      if (typeof window.updatePendingUI === 'function') window.updatePendingUI();
    }
  };

  // ============================================================================
  // 2. USER & ROLE SCOPED CACHE ENGINE
  // ============================================================================

  function getApiCache(cacheKey) {
    const scope = getActiveUserScope();
    const memoryKey = `${scope}::${cacheKey}`;
    if (window.gDataCache[memoryKey]) return window.gDataCache[memoryKey];

    try {
      const persistedCache = localStorage.getItem(`api_cache_${scope}_${cacheKey}`);
      if (persistedCache) {
        const parsed = JSON.parse(persistedCache);
        const cacheAge = Date.now() - (parsed.timestamp || 0);
        if (cacheAge < 24 * 60 * 60 * 1000) {
          window.gDataCache[memoryKey] = parsed.data;
          return parsed.data;
        }
        localStorage.removeItem(`api_cache_${scope}_${cacheKey}`);
      }
    } catch (e) { }

    return null;
  }

  function setApiCache(cacheKey, data) {
    if (data && data.success) {
      const scope = getActiveUserScope();
      const memoryKey = `${scope}::${cacheKey}`;
      window.gDataCache[memoryKey] = data;
      try {
        const serialized = JSON.stringify({ timestamp: Date.now(), data });
        if (serialized.length < 90000) {
          localStorage.setItem(`api_cache_${scope}_${cacheKey}`, serialized);
        }
      } catch (e) { }
    }
  }

  function clearAllApiCache() {
    window.gDataCache = {};
    try {
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith('api_cache_')) localStorage.removeItem(key);
      });
    } catch (e) { }
  }

  function invalidateApiCache(actionPrefix = '') {
    if (!actionPrefix) {
      clearAllApiCache();
      return;
    }

    const prefixLower = actionPrefix.toLowerCase();
    Object.keys(window.gDataCache).forEach((key) => {
      if (key.toLowerCase().includes(prefixLower)) delete window.gDataCache[key];
    });

    try {
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith('api_cache_') && key.toLowerCase().includes(prefixLower)) {
          localStorage.removeItem(key);
        }
      });
    } catch (e) { }
  }

  // ============================================================================
  // 3. SAFE ERROR LOGGER
  // ============================================================================

  window.ErrorLogger = {
    maxLogs: 20,

    logError(context, error, additionalInfo = {}) {
      const errorEntry = {
        timestamp: new Date().toISOString(),
        context,
        errorMessage: String(error?.message || error || '').slice(0, 300),
        errorStack: error?.stack ? String(error.stack).slice(0, 500) : null,
        additionalInfo,
        url: window.location.href
      };

      let logs = [];
      try {
        const storedLogs = localStorage.getItem('error_logs');
        if (storedLogs) logs = JSON.parse(storedLogs);
      } catch (e) {
        logs = [];
      }

      logs.unshift(errorEntry);
      if (logs.length > this.maxLogs) logs = logs.slice(0, this.maxLogs);

      try {
        localStorage.setItem('error_logs', JSON.stringify(logs));
      } catch (e) {
        localStorage.removeItem('error_logs');
      }

      console.error(`[ErrorLogger] ${context}:`, error, additionalInfo);
    },

    getLogs() {
      try {
        const storedLogs = localStorage.getItem('error_logs');
        return storedLogs ? JSON.parse(storedLogs) : [];
      } catch (e) {
        return [];
      }
    },

    clearLogs() {
      localStorage.removeItem('error_logs');
    }
  };

  // ============================================================================
  // 4. CENTRAL API FETCH ENGINE WITH SAFE OFFLINE OUTBOX
  // ============================================================================

  async function callApi(action, payload = {}, method = 'POST') {
    let baseUrl = getApiWorkerUrl();
    let url = String(baseUrl).trim().replace(/\/+$/, '');

    const isAuthAction = action === 'checkLogin';
    const isReadAction = !isAuthAction && (
      action.startsWith('get') || action.startsWith('check') || action.startsWith('lookup')
    );
    const isActualMutation = /^(save|create|update|delete|toggle|recalculate|close|checkout|import|restore|adminReset|unlock|sync|change)/i.test(action);

    const forceRefresh = isAuthAction || payload.forceRefresh === true;
    const { forceRefresh: _, ...rawServerPayload } = payload;
    const serverPayload = (!isAuthAction && window.Utils?.normalizeObjectDigits)
      ? window.Utils.normalizeObjectDigits(rawServerPayload)
      : rawServerPayload;

    const cacheKey = isAuthAction ? '' : `${action}_${JSON.stringify(serverPayload)}`;

    try {
      const currentToken = isAuthAction ? '' : getFreshAuthToken();
      const currentRole = isAuthAction
        ? ''
        : (localStorage.getItem('golden_user_role') || window.AppState?.currentUserRole || '');

      if (isReadAction && !forceRefresh) {
        const cachedRes = getApiCache(cacheKey);
        if (cachedRes) return cachedRes;
      }

      const headers = { 'Content-Type': 'application/json' };
      if (currentToken && !isAuthAction) {
        headers['Authorization'] = `Bearer ${currentToken}`;
      }

      const options = {
        method,
        headers,
        cache: 'no-store'
      };

      if (method === 'GET') {
        const params = new URLSearchParams();
        params.append('action', action);
        if (currentRole) params.append('role', currentRole);

        Object.keys(serverPayload).forEach((k) => {
          const val = serverPayload[k];
          if (val !== undefined && val !== null && val !== '') {
            params.append(k, String(val));
          }
        });

        const separator = url.includes('?') ? '&' : '?';
        url = `${url}${separator}${params.toString()}`;
      } else {
        const bodyObj = isAuthAction
          ? { action, ...serverPayload }
          : { action, role: currentRole, ...serverPayload };
        options.body = JSON.stringify(bodyObj);
      }

      const response = await fetch(url, options);

      if (response.status === 401) {
        if (typeof window.clearAuthStorage === 'function') {
          window.clearAuthStorage();
        } else {
          ['golden_auth_token', 'golden_user_name', 'golden_user_role', 'golden_user', 'golden_token_expires_at', 'token', 'user']
            .forEach((k) => localStorage.removeItem(k));
        }

        if (window.AppState) {
          window.AppState.authToken = null;
          window.AppState.currentUser = null;
          window.AppState.currentUserRole = null;
        }
        clearAllApiCache();

        const currentUrl = (window.location.href || '').toLowerCase();
        const isStandalonePage = currentUrl.includes('canteen-pos') || currentUrl.includes('pm-cashier');

        if (isStandalonePage) {
          if (!window._isRedirecting401) {
            window._isRedirecting401 = true;
            if (typeof window.showToast === 'function') {
              window.showToast('ERROR', '⚠️ Session သက်တမ်း ကုန်ဆုံးသွားပါပြီ။ Login သို့ ပြန်လည်ပို့ဆောင်နေပါသည်...');
            }
            setTimeout(() => window.location.replace('/?session_expired=1'), 600);
          }
          throw new Error('HTTP Error: 401 (Session Expired - Redirecting to Login)');
        }

        if (typeof window.showLogin === 'function') {
          window.showLogin();
        } else {
          document.documentElement.className = 'dark not-authed';
        }

        const loginErrBox = document.getElementById('login-error');
        if (loginErrBox) {
          loginErrBox.textContent = 'Session သက်တမ်း ကုန်ဆုံးသွားပါပြီ။ ကျေးဇူးပြု၍ ပြန်လည် Login ဝင်ရောက်ပါ။';
          loginErrBox.classList.remove('hidden');
        }
        throw new Error('HTTP Error: 401 (Session Expired)');
      }

      if (!response.ok) {
        let serverMessage = '';
        try {
          const errData = await response.clone().json();
          serverMessage = errData?.detail || errData?.message || '';
        } catch (parseErr) { }
        throw new Error(`HTTP Error: ${response.status}${serverMessage ? ` - ${serverMessage}` : ''}`);
      }

      const result = await response.json();

      if (isReadAction && result && result.success) {
        setApiCache(cacheKey, result);
      }

      if (isActualMutation && result && result.success) {
        clearAllApiCache();
        if (action.includes('COA') && window.COAUI?.invalidateCOACache) {
          window.COAUI.invalidateCOACache();
        }
      }

      return result;
    } catch (err) {
      const isNetworkErr =
        !navigator.onLine ||
        err.name === 'TypeError' ||
        (err.message && (
          err.message.includes('Failed to fetch') ||
          err.message.includes('NetworkError') ||
          err.message.includes('Load failed') ||
          err.message.includes('network')
        ));

      if (isReadAction && isNetworkErr) {
        const staleCache = getApiCache(cacheKey);
        if (staleCache) return staleCache;
      }

      // 🛡️ Safe Offline Outbox: Only queue Main ERP routine entries (never POS checkout, passwords, or backups)
      if (isNetworkErr && ENQUEUEABLE_OFFLINE_ACTIONS.has(action) && window.OfflineSync?.enqueue) {
        const offlineEntry = await window.OfflineSync.enqueue(action, serverPayload, method);
        if (offlineEntry) {
          if (typeof window.showToast === 'function') {
            window.showToast('WARNING', `အင်တာနက် ပြတ်တောက်နေသဖြင့် ဤစာရင်းအား အော့ဖ်လိုင်း (Pending Queue: ${offlineEntry.vrNo}) အဖြစ် သိမ်းဆည်းထားပါသည်။`);
          }
          return {
            success: true,
            isOfflineQueued: true,
            uniqueId: offlineEntry.id,
            vrNo: offlineEntry.vrNo,
            message: 'အော့ဖ်လိုင်း မှတ်တမ်းတင်ပြီးပါပြီ (Pending Queue)'
          };
        }
      }

      if (window.ErrorLogger) {
        const safeLogPayload = { ...serverPayload };
        if ('password' in safeLogPayload) safeLogPayload.password = '***';
        window.ErrorLogger.logError(`API_CALL_${action}`, err, { action, payload: safeLogPayload, method });
      }

      if (!err.message || (!err.message.includes('401') && !err.message.includes('Session Expired'))) {
        if (typeof window.showToast === 'function') {
          window.showToast('ERROR', 'ဆာဗာ ချိတ်ဆက်မှု မအောင်မြင်ပါ: ' + err.message);
        }
      }
      throw err;
    }
  }

  // ============================================================================
  // 5. BACKGROUND PREFETCHING ENGINE (QUOTA-SHIELDED)
  // ============================================================================

  function prefetchCoreModules() {
    window.viewCache = window.viewCache || {};
    const views = [
      'dashboard', 'bank-cash', 'income', 'office-kit', 'hr', 'staff',
      'cashier', 'student', 'student-money', 'uniform', 'promotion', 'reports', 'coa', 'settings'
    ];
    views.forEach((v) => {
      if (!window.viewCache[v]) {
        fetch(`views/${v}.html`)
          .then((r) => (r.ok ? r.text() : ''))
          .then((html) => { if (html) window.viewCache[v] = html; })
          .catch(() => { });
      }
    });
  }

  async function prefetchOfflineMasterData(force = false) {
    if (!navigator.onLine) return;

    const currentFy = typeof window.Utils?.getCurrentAcademicYear === 'function'
      ? window.Utils.getCurrentAcademicYear()
      : '2026-2027';

    const stuCacheKey = `golden_master_students_${currentFy}`;
    const promoCacheKey = 'golden_master_promo_matrix';
    const voucherCacheKey = 'golden_latest_income_voucher';
    const staffCacheKey = 'golden_master_staff';
    const gradeCacheKey = 'golden_master_payroll_settings';

    try {
      if (window.COAUI?.fetchCOAAccounts) {
        window.COAUI.fetchCOAAccounts('ALL', force).catch(() => { });
      }

      if (force || !localStorage.getItem(promoCacheKey)) {
        const promoRes = await callApi('getPromotionData', { matrixOnly: true }, 'GET');
        if (promoRes && promoRes.success && Array.isArray(promoRes.data)) {
          localStorage.setItem(promoCacheKey, JSON.stringify(promoRes.data));
          window.promoMatrixCache = promoRes.data;
        }
      }

      if (force || !localStorage.getItem(voucherCacheKey)) {
        const incRes = await callApi('getIncomeData', { page: 1, limit: 5, fy: currentFy }, 'GET');
        if (incRes && incRes.success && Array.isArray(incRes.data)) {
          const latestRow = incRes.data.find((r) => r.vrNo && String(r.vrNo).startsWith('INC-'));
          if (latestRow?.vrNo) localStorage.setItem(voucherCacheKey, String(latestRow.vrNo));
        }
      }

      if (force || !localStorage.getItem(stuCacheKey)) {
        const [stuRes, sumRes] = await Promise.all([
          callApi('getStudentData', { fy: currentFy, forDropdown: true }, 'GET'),
          callApi('getStudentMoneySummary', { fy: currentFy }, 'GET')
        ]);

        const balanceMap = new Map();
        if (sumRes && sumRes.success && Array.isArray(sumRes.data)) {
          sumRes.data.forEach((r) => balanceMap.set(parseInt(r.studentId, 10), parseFloat(r.netBalance || 0)));
        }

        if (stuRes && stuRes.success && Array.isArray(stuRes.data)) {
          const compactStudents = stuRes.data.map((s) => {
            const sId = parseInt(s.student_id || s.studentId || s.id, 10);
            return {
              id: sId,
              studentId: sId,
              fyid: s.fyid || '',
              name: s.name || s.fyid_name || '',
              fyidName: s.fyidName || s.fyid_name || s.name || '',
              class: s.class || '',
              category: s.category || 'Boarder',
              promo: s.promo || 'Original price',
              balance: balanceMap.get(sId) || 0
            };
          });
          localStorage.setItem(stuCacheKey, JSON.stringify(compactStudents));
        }
      }

      const normActiveRole = typeof window.Utils?.normalizeRole === 'function'
        ? window.Utils.normalizeRole()
        : String(localStorage.getItem('golden_user_role') || '').trim().toLowerCase().replace(/[\s_-]/g, '');
      const canReadHrStaff = ['owner', 'viewer', 'admin', 'finance', 'hr', 'hrstaff'].includes(normActiveRole);

      if (canReadHrStaff) {
        if (force || !localStorage.getItem(staffCacheKey)) {
          const [ftRes, ptRes] = await Promise.all([
            callApi('getStaffData', { category: 'Full Time', forDropdown: true }, 'GET'),
            callApi('getStaffData', { category: 'Part Time', forDropdown: true }, 'GET')
          ]);
          const allStaff = [...(ftRes?.data || []), ...(ptRes?.data || [])];
          if (allStaff.length > 0) localStorage.setItem(staffCacheKey, JSON.stringify(allStaff));
        }

        if (force || !localStorage.getItem(gradeCacheKey)) {
          const gradeRes = await callApi('getPayrollSettings', {}, 'GET');
          if (gradeRes && gradeRes.success && gradeRes.data) {
            localStorage.setItem(gradeCacheKey, JSON.stringify(gradeRes.data));
          }
        }
      } else {
        localStorage.removeItem(staffCacheKey);
        localStorage.removeItem(gradeCacheKey);
      }
    } catch (err) {
      console.warn('[Offline Sync Pre-fetch Warning]:', err.message);
    }
  }

  window.getApiCache = getApiCache;
  window.setApiCache = setApiCache;
  window.clearAllApiCache = clearAllApiCache;
  window.invalidateApiCache = invalidateApiCache;
  window.callApi = callApi;
  window.prefetchCoreModules = prefetchCoreModules;
  window.prefetchOfflineMasterData = prefetchOfflineMasterData;

})(window);
