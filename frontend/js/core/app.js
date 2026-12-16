/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - APP LIFECYCLE, ROUTE GUARD & WORKSPACE CONTROLLER (V2.3)
 * File: frontend/js/core/app.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  window.currentTab = 'dashboard';
  window.viewCache = window.viewCache || {};

  const TAB_MODULE_INIT_MAP = {
    'dashboard': () => window.initDashboardView && window.initDashboardView(),
    'bank': () => window.initBankCashView && window.initBankCashView('Main Bank Book'),
    'cash': () => window.initBankCashView && window.initBankCashView('Main Cash Book'),
    'income': () => window.initIncomeView && window.initIncomeView(),
    'office': () => window.initOfficeKitView && window.initOfficeKitView('Office Exp Book'),
    'kitchen': () => window.initOfficeKitView && window.initOfficeKitView('Kitchen Exp Book'),
    'payroll': () => window.initHrView && window.initHrView(),
    'hr': () => window.initHrView && window.initHrView(),
    'staff': () => window.initStaffView && window.initStaffView(),
    'student': () => window.initStudentView && window.initStudentView(),
    'student-money': () => window.initStudentMoneyView && window.initStudentMoneyView(),
    'uniform': () => window.CatalogModule?.initUniformView && window.CatalogModule.initUniformView(),
    'promotion': () => window.CatalogModule?.initPromotionView && window.CatalogModule.initPromotionView(),
    'cashier': () => window.initCashierView && window.initCashierView(),
    'report-financial': () => window.initReportsView && window.initReportsView(),
    'reports': () => window.initReportsView && window.initReportsView(),
    'coa': () => window.COAModule?.init && window.COAModule.init(),
    'settings': () => window.initSettingsView && window.initSettingsView()
  };

  function isTabAllowedForCurrentUser(tabId) {
    const normRole = typeof window.Utils?.normalizeRole === 'function'
      ? window.Utils.normalizeRole()
      : String(localStorage.getItem('golden_user_role') || 'viewer').trim().toLowerCase().replace(/[\s_-]/g, '');

    if (normRole === 'admin') return true;

    // Settings is strictly Admin-only
    if (tabId === 'settings') return false;

    const policy = typeof window.getStoredRolePolicy === 'function'
      ? window.getStoredRolePolicy()
      : null;

    if (policy && policy.pages) {
      let pageKey = tabId;
      if (tabId === 'payroll') pageKey = 'hr';
      if (tabId === 'reports') pageKey = 'report-financial';
      if (typeof policy.pages[pageKey] === 'boolean') {
        return policy.pages[pageKey];
      }
    }

    // Default Fallback Guard
    const isHrBlocked = ['accountant', 'cashier', 'maincashier', 'staff'].includes(normRole);
    if ((tabId === 'hr' || tabId === 'payroll' || tabId === 'staff') && isHrBlocked) {
      return false;
    }

    return true;
  }

  async function loadViewContent(tabId) {
    const container = document.getElementById('main-content-view');
    if (!container) return false;

    let viewFileName = tabId;
    if (tabId === 'bank' || tabId === 'cash') viewFileName = 'bank-cash';
    else if (tabId === 'office' || tabId === 'kitchen') viewFileName = 'office-kit';
    else if (tabId === 'payroll') viewFileName = 'hr';
    else if (tabId === 'report-financial' || tabId === 'reports') viewFileName = 'reports';

    if (window.viewCache[viewFileName]) {
      container.innerHTML = window.viewCache[viewFileName];
      return true;
    }

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await fetch(`views/${viewFileName}.html`);
      if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
      const html = await res.text();
      window.viewCache[viewFileName] = html;
      container.innerHTML = html;
      return true;
    } catch (err) {
      console.error(`[App] Failed to load view "${viewFileName}":`, err);
      container.innerHTML = `
        <div class="p-8 text-center text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-2xl m-4">
          <i class="fa-solid fa-triangle-exclamation text-2xl mb-2"></i>
          <h3 class="font-bold text-sm">စာမျက်နှာ ဖွင့်၍ မရပါ</h3>
          <p class="text-xs text-slate-400 mt-1">${err.message}</p>
        </div>
      `;
      return false;
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function switchTab(targetTabId) {
    const tabId = String(targetTabId || 'dashboard').trim().toLowerCase();

    // 1. RBAC Route Guard Check
    if (!isTabAllowedForCurrentUser(tabId)) {
      if (typeof window.showToast === 'function') {
        window.showToast('WARNING', 'ဤစာမျက်နှာသို့ ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။');
      }
      if (tabId !== 'dashboard') {
        return switchTab('dashboard');
      }
      return;
    }

    window.currentTab = tabId;
    if (window.AppState) window.AppState.currentModule = tabId;

    // 2. Update Header Title & Breadcrumb
    const titleEl = document.getElementById('header-title');
    const titleText = (window.CONFIG?.TITLE_MAP && window.CONFIG.TITLE_MAP[tabId]) || 'Golden ERP';
    if (titleEl) titleEl.textContent = titleText;

    // 3. Highlight Active Sidebar Button
    const allNavBtns = document.querySelectorAll('#main-sidebar .nav-tab-btn');
    allNavBtns.forEach((btn) => {
      const bTab = btn.getAttribute('data-tab') || '';
      const isActive = bTab === tabId ||
        (tabId === 'bank' && bTab === 'bank') ||
        (tabId === 'cash' && bTab === 'cash') ||
        (tabId === 'office' && bTab === 'office') ||
        (tabId === 'kitchen' && bTab === 'kitchen') ||
        (tabId === 'payroll' && bTab === 'hr');

      btn.classList.toggle('active', isActive);
      btn.classList.toggle('bg-sky-500/15', isActive);
      btn.classList.toggle('text-sky-300', isActive);
      btn.classList.toggle('border-sky-500/40', isActive);
    });

    // 4. Load View Template HTML
    const loaded = await loadViewContent(tabId);
    if (!loaded) return;

    // 5. Initialize Target Module Engine
    const initFn = TAB_MODULE_INIT_MAP[tabId];
    if (typeof initFn === 'function') {
      try {
        await initFn();
      } catch (err) {
        console.error(`[App] Error initializing module "${tabId}":`, err);
      }
    }

    // 6. Refresh Pending UI Counter
    updatePendingUI();
  }

  // ==============================================================================
  // ⏳ HEADER PENDING OUTBOX COUNTER & AUTO-SYNC
  // ==============================================================================

  function updatePendingUI() {
    const queue = window.OfflineSync?.getQueue ? window.OfflineSync.getQueue() : [];
    const count = queue.length;

    const btnPending = document.getElementById('header-pending-btn');
    const badgeCount = document.getElementById('header-pending-count');

    if (!btnPending) return;

    if (count > 0) {
      btnPending.classList.remove('hidden');
      btnPending.classList.add('flex', 'animate-pulse');
      if (badgeCount) badgeCount.textContent = count;
      btnPending.title = `${count} offline records waiting to sync`;
    } else {
      btnPending.classList.add('hidden');
      btnPending.classList.remove('flex', 'animate-pulse');
      if (badgeCount) badgeCount.textContent = '0';
      btnPending.title = 'No pending records';
    }
  }

  async function syncAllPendingQueueNow() {
    if (!navigator.onLine) {
      if (typeof window.showToast === 'function') {
        window.showToast('WARNING', 'အင်တာနက် မရှိသေးသဖြင့် Sync မလုပ်နိုင်သေးပါ။');
      }
      return;
    }

    const queue = window.OfflineSync?.getQueue ? window.OfflineSync.getQueue() : [];
    if (queue.length === 0) {
      if (typeof window.showToast === 'function') {
        window.showToast('INFO', 'Sync ပြုလုပ်ရန် စာရင်း မရှိပါ။');
      }
      return;
    }

    if (typeof window.toggleLoading === 'function') {
      window.toggleLoading(true, 'အော့ဖ်လိုင်း စာရင်းများအား Supabase Cloud သို့ ချိတ်ဆက်နေပါသည်...');
    }

    let successCount = 0;
    let failCount = 0;

    for (const item of queue) {
      try {
        const res = await window.callApi(item.action, item.payload, item.method || 'POST');
        if (res && res.success) {
          window.OfflineSync.remove(item.id);
          successCount++;
        } else {
          failCount++;
        }
      } catch (e) {
        failCount++;
      }
    }

    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    updatePendingUI();

    if (successCount > 0) {
      if (typeof window.showToast === 'function') {
        window.showToast('SUCCESS', `အော့ဖ်လိုင်း မှတ်တမ်းပေါင်း (${successCount}) ခု အောင်မြင်စွာ Sync လုပ်ပြီးပါပြီ။`);
      }
      // Reload current tab data to reflect newly synced records
      const currentTab = window.currentTab;
      if (TAB_MODULE_INIT_MAP[currentTab]) {
        TAB_MODULE_INIT_MAP[currentTab]();
      }
    }

    if (failCount > 0 && typeof window.showToast === 'function') {
      window.showToast('ERROR', `မှတ်တမ်း (${failCount}) ခု Sync မအောင်မြင်သေးပါ။ အင်တာနက် လိုင်းကောင်းချိန် ထပ်မံကြိုးစားပါ။`);
    }
  }

  // ==============================================================================
  // 🔔 TOAST & LOADING UI CONTROLLERS
  // ==============================================================================

  function showToast(type, message, duration = 3500) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    const isError = type === 'ERROR';
    const isWarn = type === 'WARNING';
    const isSuccess = type === 'SUCCESS';

    let icon = 'fa-circle-check';
    let bgClass = 'bg-[#0f253a] border-sky-500 text-sky-200';

    if (isError) {
      icon = 'fa-circle-xmark';
      bgClass = 'bg-[#2a131b] border-rose-500 text-rose-200';
    } else if (isWarn) {
      icon = 'fa-triangle-exclamation';
      bgClass = 'bg-[#2b220d] border-amber-500 text-amber-200';
    } else if (isSuccess) {
      icon = 'fa-circle-check';
      bgClass = 'bg-[#0d2a1f] border-emerald-500 text-emerald-200';
    }

    toast.className = `p-3.5 rounded-xl border shadow-2xl flex items-center gap-3 text-xs font-bold transition-all duration-300 transform translate-y-2 opacity-0 ${bgClass}`;
    toast.innerHTML = `
      <i class="fa-solid ${icon} text-base shrink-0"></i>
      <div class="flex-1 leading-relaxed">${window.Utils?.escapeHtml ? window.Utils.escapeHtml(message) : message}</div>
      <button type="button" class="text-slate-400 hover:text-white shrink-0 ml-2" onclick="this.parentElement.remove()">
        <i class="fa-solid fa-xmark text-sm"></i>
      </button>
    `;

    container.appendChild(toast);
    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-2', 'opacity-0');
    });

    setTimeout(() => {
      toast.classList.add('opacity-0', 'translate-x-4');
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  function toggleLoading(show, message = 'ခေတ္တစောင့်ဆိုင်းပါ...') {
    const loader = document.getElementById('app-loader');
    const msgEl = document.getElementById('loader-text');
    if (!loader) return;

    if (show) {
      if (msgEl) msgEl.textContent = message;
      loader.classList.remove('hidden');
      loader.classList.add('flex');
    } else {
      loader.classList.add('hidden');
      loader.classList.remove('flex');
    }
  }

  // ==============================================================================
  // 🚀 APP LIFECYCLE INITIALIZATION
  // ==============================================================================

  function initApp() {
    // 1. Check & verify user auth session
    if (typeof window.checkExistingSession === 'function') {
      window.checkExistingSession();
    }

    // 2. Pre-fetch offline cache in background
    if (typeof window.prefetchCoreModules === 'function') {
      window.prefetchCoreModules();
    }

    // 3. Sync pending outbox status on network reconnect
    window.addEventListener('online', () => {
      showToast('SUCCESS', 'အင်တာနက်လိုင်း ပြန်လည်ရရှိပါပြီ။');
      updatePendingUI();
      syncAllPendingQueueNow();
    });

    window.addEventListener('offline', () => {
      showToast('WARNING', 'အင်တာနက်လိုင်း ပြတ်တောက်သွားပါသည်။ အော့ဖ်လိုင်းစနစ်သို့ ကူးပြောင်းထားပါသည်။');
      updatePendingUI();
    });

    // 4. Initial pending badge state
    updatePendingUI();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initApp);
    } else {
      initApp();
    }
  }

  window.switchTab = switchTab;
  window.updatePendingUI = updatePendingUI;
  window.syncAllPendingQueueNow = syncAllPendingQueueNow;
  window.showToast = showToast;
  window.toggleLoading = toggleLoading;
  window.initApp = initApp;

})(window);
