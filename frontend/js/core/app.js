/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - MAIN SPA ROUTER & APPLICATION SHELL CONTROLLER (V2.4 HARDENED)
 * File: js/core/app.js (Location: frontend/js/core/app.js)
 * ==============================================================================
 */

(function (window) {
  'use strict';

  window.viewCache = window.viewCache || {};
  let isGradeSubmitting = false;

  // ============================================================================
  // 1. INITIALIZATION & LIVE HEADER CLOCK
  // ============================================================================

  document.addEventListener('DOMContentLoaded', () => {
    initNetworkStatusWatcher();
    initApp();
  });

  function isTabAllowedByPolicy(tabId) {
    const normRole = typeof window.normalizeRole === 'function'
      ? window.normalizeRole()
      : String(localStorage.getItem('golden_user_role') || '').trim().toLowerCase().replace(/[\s_-]/g, '');

    if (normRole === 'admin') return { allowed: true };

    if (tabId === 'settings') {
      return { allowed: false, message: 'Admin တစ်ဦးတည်းသာ System Settings သို့ ဝင်ရောက်ခွင့် ရှိပါသည်။' };
    }

    const blockedForGeneral = ['hr', 'staff', 'report-staff-fund'];
    if (['accountant', 'cashier', 'maincashier', 'staff'].includes(normRole) && blockedForGeneral.includes(tabId)) {
      return { allowed: false, message: 'HR Payroll နှင့် Staff စာရင်းများအား ဝင်ရောက်ကြည့်ရှုခွင့် မရှိပါ။' };
    }

    const policy = typeof window.getStoredRolePolicy === 'function' ? window.getStoredRolePolicy() : null;
    if (policy && policy.pages) {
      let pageKey = tabId;
      if (tabId && tabId.startsWith('report-')) pageKey = 'report-financial';
      else if (tabId === 'payroll') pageKey = 'hr';
      else if (['settlement', 'reconcile', 'stm-cashier'].includes(tabId)) pageKey = 'student-money';

      if (typeof policy.pages[pageKey] === 'boolean' && !policy.pages[pageKey]) {
        return { allowed: false, message: 'ဤစာမျက်နှာသို့ ဝင်ရောက်ကြည့်ရှုခွင့် ပိတ်ထားပါသည်။' };
      }
    }

    return { allowed: true };
  }

  function findFirstAllowedTab() {
    const candidates = ['dashboard', 'cashier', 'income', 'bank', 'cash', 'office', 'kitchen', 'student', 'student-money', 'uniform', 'promotion', 'report-financial', 'coa'];
    for (const t of candidates) {
      if (isTabAllowedByPolicy(t).allowed) return t;
    }
    return 'dashboard';
  }

  function initApp() {
    const token = localStorage.getItem('golden_auth_token');
    const user = localStorage.getItem('golden_user_name') || 'User';
    const role = (localStorage.getItem('golden_user_role') || '').trim();

    if (!token || (typeof window.isTokenExpired === 'function' && window.isTokenExpired(token))) {
      if (typeof window.clearAuthStorage === 'function') window.clearAuthStorage();
      document.documentElement.className = 'dark not-authed';
      return;
    }

    document.documentElement.className = 'dark is-authed';
    if (typeof window.applyRoleRestrictions === 'function') {
      window.applyRoleRestrictions();
    }
    updateHeaderMetadata(user);
    initNetworkStatusWatcher();

    if (typeof window.updatePendingUI === 'function') {
      window.updatePendingUI();
    }
    if (typeof window.syncLiveRolePolicy === 'function') {
      window.syncLiveRolePolicy();
    }
    if (typeof window.prefetchCoreModules === 'function') {
      window.prefetchCoreModules();
    }

    let currentTab = window.AppState ? window.AppState.currentModule : null;
    if (!currentTab) {
      if (role === 'Cashier' || role === 'Main Cashier') currentTab = 'cashier';
      else if (role === 'HR' || role === 'HR Staff' || role === 'HRStaff') currentTab = 'staff';
      else currentTab = 'dashboard';
    }

    if (!isTabAllowedByPolicy(currentTab).allowed) {
      currentTab = findFirstAllowedTab();
    }

    switchTab(currentTab || 'dashboard');
  }

  function updateHeaderMetadata(username) {
    const metaEl = document.getElementById('live-metadata');
    if (!metaEl) return;

    const activeUser = username || localStorage.getItem('golden_user_name') || localStorage.getItem('golden_user_role') || 'Admin';
    const d = new Date(Date.now() + (6.5 * 3600 * 1000));
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayName = days[d.getUTCDay()];

    const currentFyStr = typeof window.getCurrentAcademicYear === 'function'
      ? `FY ${window.getCurrentAcademicYear()}`
      : (() => {
          let fyYear = d.getUTCFullYear();
          if (d.getUTCMonth() < 2) fyYear -= 1;
          return `FY ${fyYear}-${fyYear + 1}`;
        })();

    let hours = d.getUTCHours();
    const minutes = String(d.getUTCMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;

    metaEl.textContent = `${currentFyStr} | ${dayName} | ${String(hours).padStart(2, '0')}:${minutes} ${ampm} | ${activeUser}`;
  }

  if (!window.headerClockInterval) {
    window.headerClockInterval = setInterval(() => {
      const activeUser = localStorage.getItem('golden_user_name') || localStorage.getItem('golden_user_role') || 'Admin';
      updateHeaderMetadata(activeUser);
    }, 10000);
  }

  // ============================================================================
  // 2. SPA ROUTER & SIDEBAR SYNCHRONIZATION
  // ============================================================================

  async function switchTab(tabId) {
    const token = localStorage.getItem('golden_auth_token');
    if (!token) {
      document.documentElement.className = 'dark not-authed';
      return;
    }

    const guard = isTabAllowedByPolicy(tabId);
    if (!guard.allowed) {
      if (typeof window.showToast === 'function') {
        window.showToast('ERROR', guard.message);
      }
      const fallbackTab = findFirstAllowedTab();
      if (fallbackTab !== tabId) {
        switchTab(fallbackTab);
      }
      return;
    }

    if (window.AppState?.currentModule === tabId && document.getElementById('view-container')?.firstElementChild) {
      updateSidebarHighlight(tabId);
      return;
    }

    const viewMap = {
      'dashboard': 'dashboard',
      'bank': 'bank-cash',
      'cash': 'bank-cash',
      'income': 'income',
      'office': 'office-kit',
      'kitchen': 'office-kit',
      'hr': 'hr',
      'staff': 'staff',
      'cashier': 'cashier',
      'student': 'student',
      'student-money': 'student-money',
      'uniform': 'uniform',
      'promotion': 'promotion',
      'report-financial': 'reports',
      'report-in-detail': 'reports',
      'report-in-rep': 'reports',
      'report-student': 'reports',
      'report-staff-fund': 'reports',
      'coa': 'coa',
      'settings': 'settings'
    };

    const titleMap = window.CONFIG?.TITLE_MAP || {
      'dashboard': 'Home Dashboard',
      'bank': 'Main Bank Book',
      'cash': 'Main Cash Book',
      'income': 'Main Income Book',
      'office': 'Office Expense Book',
      'kitchen': 'Kitchen Expense Book',
      'hr': 'HR Payroll Expense Book',
      'staff': 'Staff Lists',
      'cashier': 'Cashier Cash Book',
      'student': 'Student Directory List',
      'student-money': 'Student Money Ledger & Wallet',
      'uniform': 'Uniform Inventory Ledger',
      'promotion': 'Promotion Fee Rate Matrix',
      'report-financial': 'Financial Statement Report',
      'report-in-detail': 'Income Detail Report (InDetail)',
      'report-in-rep': 'Monthly Income Report (InRep)',
      'report-student': 'Student Demographics Report',
      'report-staff-fund': 'Staff Bonus & Fund Report',
      'coa': 'Chart of Accounts (COA)',
      'settings': 'System Settings & Controls'
    };

    const viewFileName = viewMap[tabId] || 'dashboard';
    updateSidebarHighlight(tabId);

    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.textContent = titleMap[tabId] || 'Home Dashboard';

    if (window.AppState) window.AppState.currentModule = tabId;

    const isTemplateCached = Boolean(window.viewCache[viewFileName]);

    try {
      if (!isTemplateCached && typeof window.toggleLoading === 'function') {
        window.toggleLoading(true);
      }

      let htmlContent = window.viewCache[viewFileName];
      if (!htmlContent) {
        const response = await fetch(`views/${viewFileName}.html`);
        if (!response.ok) {
          throw new Error(`Failed to load view template: views/${viewFileName}.html (Status: ${response.status})`);
        }
        htmlContent = await response.text();
        window.viewCache[viewFileName] = htmlContent;
      }

      const container = document.getElementById('view-container');
      if (container) container.innerHTML = htmlContent;

      await triggerModuleInit(tabId);
    } catch (err) {
      console.error(`[SwitchTab Error] Tab '${tabId}':`, err);
      if (typeof window.showToast === 'function') {
        window.showToast('ERROR', 'စာမျက်နှာ ခေါ်ယူခြင်း မအောင်မြင်ပါ: ' + err.message);
      }
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function triggerModuleInit(tabId) {
    try {
      switch (tabId) {
        case 'dashboard':
          if (window.ReportsModule && typeof window.ReportsModule.initDashboardView === 'function') await window.ReportsModule.initDashboardView();
          else if (typeof window.loadDashboardData === 'function') await window.loadDashboardData(false, false);
          break;
        case 'bank':
        case 'cash':
          if (typeof window.switchSubBook === 'function') window.switchSubBook(tabId === 'bank' ? 'Bank' : 'Cash');
          else if (typeof window.loadBankCashKitData === 'function') await window.loadBankCashKitData(false, false);
          break;
        case 'cashier':
          if (typeof window.initCashierView === 'function') window.initCashierView('CABank', false);
          else if (typeof window.loadCashierData === 'function') await window.loadCashierData(false);
          break;
        case 'income':
          if (typeof window.loadIncomeData === 'function') await window.loadIncomeData(false);
          break;
        case 'office':
        case 'kitchen':
          if (typeof window.switchExpenseBook === 'function') window.switchExpenseBook(tabId === 'office' ? 'Office' : 'Kitchen');
          else if (typeof window.loadOfficeData === 'function') await window.loadOfficeData(false);
          break;
        case 'hr':
          if (typeof window.loadHrPayrollData === 'function') await window.loadHrPayrollData(true);
          break;
        case 'staff':
          if (typeof window.switchStaffCategory === 'function') await window.switchStaffCategory('Full Time');
          else if (typeof window.loadStaffData === 'function') await window.loadStaffData(false);
          break;
        case 'student':
          if (typeof window.loadStudentData === 'function') await window.loadStudentData(false);
          break;
        case 'student-money':
          if (typeof window.switchStudentMoneySubTab === 'function') window.switchStudentMoneySubTab('main');
          else if (typeof window.initStudentMoneyView === 'function') await window.initStudentMoneyView();
          else if (typeof window.loadStudentMoneyData === 'function') await window.loadStudentMoneyData(false);
          break;
        case 'uniform':
          if (window.CatalogModule && typeof window.CatalogModule.initUniformView === 'function') await window.CatalogModule.initUniformView();
          else if (typeof window.loadUniformData === 'function') await window.loadUniformData(false);
          break;
        case 'promotion':
          if (window.CatalogModule && typeof window.CatalogModule.initPromotionView === 'function') await window.CatalogModule.initPromotionView();
          else if (typeof window.loadPromotionData === 'function') await window.loadPromotionData(false);
          break;
        case 'report-financial':
          if (typeof window.showReportPanel === 'function') window.showReportPanel('panel-report-financial');
          else if (typeof window.initReportsView === 'function') await window.initReportsView();
          else if (typeof window.loadReportFinancialData === 'function') await window.loadReportFinancialData(false);
          break;
        case 'report-in-detail':
          if (typeof window.showReportPanel === 'function') window.showReportPanel('panel-report-income-detail');
          else if (typeof window.initReportsView === 'function') await window.initReportsView();
          break;
        case 'report-in-rep':
          if (typeof window.showReportPanel === 'function') window.showReportPanel('panel-report-monthly-income');
          else if (typeof window.initReportsView === 'function') await window.initReportsView();
          break;
        case 'report-student':
          if (typeof window.showReportPanel === 'function') window.showReportPanel('panel-report-student');
          else if (typeof window.initReportsView === 'function') await window.initReportsView();
          break;
        case 'report-staff-fund':
          if (typeof window.showReportPanel === 'function') window.showReportPanel('panel-report-staff-fund');
          else if (typeof window.loadReportStaffFundData === 'function') await window.loadReportStaffFundData(false);
          break;
        case 'coa':
          if (window.COAModule && typeof window.COAModule.init === 'function') {
            await window.COAModule.init();
          } else if (typeof window.loadCoaData === 'function') {
            await window.loadCoaData(false);
          }
          break;
        case 'settings':
          if (typeof window.switchSettingsSubTab === 'function') window.switchSettingsSubTab('mindfulness');
          if (window.SettingsModule && typeof window.SettingsModule.initSettingsView === 'function') await window.SettingsModule.initSettingsView();
          else if (typeof window.loadSettingsData === 'function') await window.loadSettingsData(false);
          break;
      }
    } catch (err) {
      console.error(`[ModuleInit Error] Failed to initialize '${tabId}':`, err);
    }
  }

  function updateSidebarHighlight(activeTabId) {
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));

    let highlightTarget = activeTabId;
    if (activeTabId && activeTabId.startsWith('report-')) {
      highlightTarget = 'report-financial';
    }
    const studentMoneyTabs = ['student-money', 'settlement', 'reconcile', 'stm-cashier'];
    if (studentMoneyTabs.includes(activeTabId)) {
      highlightTarget = 'student-money';
    }

    const activeBtn = document.getElementById(`btn-${highlightTarget}`);
    if (activeBtn) activeBtn.classList.add('active');
  }

  // ============================================================================
  // 3. GLOBAL SALARY GRADE MATRIX MODAL
  // ============================================================================

  async function openGradeModal() {
    const modal = document.getElementById('grade-modal');
    if (modal) modal.classList.remove('hidden');

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('getPayrollSettings', {}, 'GET');

      if (res && res.data) {
        const d = res.data;
        const gradeKeys = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
        gradeKeys.forEach(k => {
          const input = document.getElementById(`grade-${k}`);
          if (input) input.value = d[`grade_${k.toLowerCase()}`] ?? d[`grade${k}`] ?? 0;
        });

        const bonusInput = document.getElementById('grade-bonus');
        if (bonusInput) bonusInput.value = d.bonus_rate ?? d.bonusRate ?? 0;

        const fundInput = document.getElementById('grade-fund');
        if (fundInput) fundInput.value = d.fund_rate ?? d.fundRate ?? 0.05;
      }
    } catch (err) {
      console.error('Error opening grade modal:', err);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  function closeGradeModal() {
    document.getElementById('grade-modal')?.classList.add('hidden');
  }

  async function saveGradeForm(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (isGradeSubmitting) return;
    isGradeSubmitting = true;

    const payload = {
      gradeA: parseFloat(document.getElementById('grade-A')?.value || 0),
      gradeB: parseFloat(document.getElementById('grade-B')?.value || 0),
      gradeC: parseFloat(document.getElementById('grade-C')?.value || 0),
      gradeD: parseFloat(document.getElementById('grade-D')?.value || 0),
      gradeE: parseFloat(document.getElementById('grade-E')?.value || 0),
      gradeF: parseFloat(document.getElementById('grade-F')?.value || 0),
      gradeG: parseFloat(document.getElementById('grade-G')?.value || 0),
      gradeH: parseFloat(document.getElementById('grade-H')?.value || 0),
      gradeI: parseFloat(document.getElementById('grade-I')?.value || 0),
      gradeJ: parseFloat(document.getElementById('grade-J')?.value || 0),
      gradeK: parseFloat(document.getElementById('grade-K')?.value || 0),
      gradeL: parseFloat(document.getElementById('grade-L')?.value || 0),
      bonusRate: parseFloat(document.getElementById('grade-bonus')?.value || 0),
      fundRate: parseFloat(document.getElementById('grade-fund')?.value || 0)
    };

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('updatePayrollSettings', payload);

      if (res && res.success) {
        if (typeof window.showToast === 'function') {
          window.showToast('SUCCESS', 'Grade Matrix နှုန်းထားများကို Supabase Cloud Database ထဲသို့ အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။');
        }
        closeGradeModal();

        if (typeof window.fetchPayrollSettings === 'function') {
          await window.fetchPayrollSettings();
          if (typeof window.renderGradeDropdownOptions === 'function') window.renderGradeDropdownOptions();
        }
      } else if (typeof window.showToast === 'function') {
        window.showToast('ERROR', res?.message || 'Grade သိမ်းဆည်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'Grade သိမ်းဆည်းမှု အမှား: ' + err.message);
    } finally {
      isGradeSubmitting = false;
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  // ============================================================================
  // 4. GLOBAL KEYBOARD (ESC MODAL CLOSE) & CLICK DELEGATION
  // ============================================================================

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;

    // Close date popovers first
    document.querySelectorAll('.g-date-popover').forEach(pop => {
      pop.style.display = 'none';
    });

    // Close topmost open modal cleanly on Windows/Laptop keyboards
    const openModals = Array.from(document.querySelectorAll('div[id$="-modal"]:not(.hidden)'));
    if (openModals.length > 0) {
      const topModal = openModals[openModals.length - 1];
      topModal.classList.add('hidden');
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.g-qdate-group')) {
      document.querySelectorAll('.g-date-popover').forEach(pop => {
        pop.style.display = 'none';
      });
    }

    const refreshBtn = e.target.closest('button');
    if (!refreshBtn) return;

    const btnText = refreshBtn.innerText || '';
    const hasRotateIcon = refreshBtn.querySelector('.fa-rotate, .fa-arrows-rotate, .fa-sync');
    if (btnText.includes('Refresh') || hasRotateIcon) {
      const icon = refreshBtn.querySelector('i');
      if (icon) icon.classList.add('fa-spin');
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      setTimeout(() => {
        if (icon) icon.classList.remove('fa-spin');
      }, 800);
    }
  });

  // ============================================================================
  // 5. NETWORK WATCHER & PENDING OFFLINE TRANSACTIONS MODAL
  // ============================================================================

  function initNetworkStatusWatcher() {
    updateNetworkStatusIndicator(navigator.onLine);

    if (window._networkWatcherBound) return;
    window._networkWatcherBound = true;

    window.addEventListener('online', () => {
      updateNetworkStatusIndicator(true);
      if (typeof window.showCenterSystemMessage === 'function') {
        window.showCenterSystemMessage('SUCCESS', 'အင်တာနက်လိုင်း ပြန်လည်ချိတ်ဆက်မိပါပြီ (Online)');
      }

      const queue = window.OfflineSync ? window.OfflineSync.getQueue() : [];
      if (queue.length > 0 && typeof window.syncAllPendingNow === 'function') {
        if (typeof window.showCenterSystemMessage === 'function') {
          window.showCenterSystemMessage('INFO', `Pending စာရင်း (${queue.length}) ခုကို Supabase Cloud သို့ အလိုအလျောက် ပို့ဆောင်နေပါသည်...`);
        }
        setTimeout(() => window.syncAllPendingNow(), 1000);
      }
    });

    window.addEventListener('offline', () => {
      updateNetworkStatusIndicator(false);
      if (typeof window.showCenterSystemMessage === 'function') {
        window.showCenterSystemMessage('ERROR', 'အင်တာနက်လိုင်း ပြတ်တောက်နေပါသည် (Offline Mode)');
      }
    });
  }

  function updateNetworkStatusIndicator(isOnline) {
    const statusSpan = document.getElementById('network-status');
    const capsule = document.getElementById('header-status-capsule');
    const divider = document.getElementById('capsule-divider');
    if (!statusSpan) return;

    if (isOnline) {
      statusSpan.style.color = '#34d399';
      statusSpan.title = 'Internet Connected (Online)';
      statusSpan.innerHTML = '<i id="network-icon" class="fa-solid fa-wifi text-[11px]"></i>';
      if (capsule) capsule.style.borderColor = 'rgba(16, 185, 129, 0.3)';
      if (divider) divider.style.color = 'rgba(16, 185, 129, 0.4)';
    } else {
      statusSpan.style.color = '#f87171';
      statusSpan.title = 'Offline Mode (Disconnected)';
      statusSpan.innerHTML = `
        <span class="relative inline-flex items-center justify-center" style="width: 14px; height: 14px;">
          <i id="network-icon" class="fa-solid fa-wifi text-[11px] text-rose-400 opacity-60"></i>
          <span style="position: absolute; width: 14px; height: 1.8px; background-color: #f43f5e; transform: rotate(45deg); border-radius: 1px;"></span>
        </span>
      `;
      if (capsule) capsule.style.borderColor = 'rgba(244, 63, 94, 0.35)';
      if (divider) divider.style.color = 'rgba(244, 63, 94, 0.4)';
    }
  }

  window.updatePendingUI = function () {
    const btn = document.getElementById('header-pending-btn');
    const label = document.getElementById('pending-count-label');
    const modalBadge = document.getElementById('pending-modal-status-badge');
    const modalTotal = document.getElementById('pending-modal-total-count');

    const queue = window.OfflineSync ? window.OfflineSync.getQueue() : [];
    const count = queue.length;

    if (modalTotal) modalTotal.textContent = count;

    if (count === 0) {
      if (btn) {
        btn.style.borderColor = 'rgba(16, 185, 129, 0.3)';
        btn.style.backgroundColor = 'rgba(16, 185, 129, 0.05)';
        btn.style.color = '#34d399';
        btn.classList.remove('animate-pulse');
      }
      if (label) label.textContent = 'Synced (0)';
      if (modalBadge) {
        modalBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20';
        modalBadge.textContent = 'All Synced';
      }
    } else {
      if (btn) {
        btn.style.borderColor = 'rgba(245, 158, 11, 0.5)';
        btn.style.backgroundColor = 'rgba(245, 158, 11, 0.12)';
        btn.style.color = '#fbbf24';
        btn.classList.add('animate-pulse');
      }
      if (label) label.textContent = `Pending (${count})`;
      if (modalBadge) {
        modalBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse';
        modalBadge.textContent = `${count} Records Waiting`;
      }
    }
  };

  window.openPendingSyncModal = function () {
    const modal = document.getElementById('pending-sync-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    renderPendingTable();
  };

  window.closePendingSyncModal = function () {
    document.getElementById('pending-sync-modal')?.classList.add('hidden');
  };

  function renderPendingTable() {
    const tbody = document.getElementById('pending-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    const queue = window.OfflineSync ? window.OfflineSync.getQueue() : [];
    if (queue.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-center py-8 text-slate-500 font-bold">Pending စာရင်း မရှိပါ။ အားလုံး Supabase Cloud သို့ ရောက်ရှိပြီးဖြစ်ပါသည်။</td></tr>';
      return;
    }

    const esc = window.escapeHtml || (s => String(s || ''));
    queue.forEach((item, idx) => {
      tbody.innerHTML += `
        <tr class="hover:bg-slate-800/30 text-xs border-b border-slate-800/40">
          <td class="text-center font-mono py-2.5 px-3 text-slate-400">${idx + 1}</td>
          <td class="font-mono py-2.5 px-3 text-slate-300">${esc(item.date)}</td>
          <td class="font-bold text-sky-400 py-2.5 px-3 whitespace-nowrap">${esc(item.bookName || '-')}</td>
          <td class="py-2.5 px-3 font-semibold text-slate-300">${esc(item.category || '-')}</td>
          <td class="font-bold text-slate-100 py-2.5 px-3 truncate max-w-[220px]" title="${esc(item.description)}">${esc(item.description || '-')}</td>
          <td class="text-right font-mono font-bold text-emerald-400 py-2.5 px-3">${Number(item.amount || 0).toLocaleString('en-US')} MMK</td>
          <td class="text-center font-mono text-amber-400 text-[11px] py-2.5 px-3 font-bold">${esc(item.vrNo)}</td>
          <td class="text-center py-2.5 px-3 right-0 sticky bg-[#0c1322]">
            <button onclick="window.OfflineSync.remove('${window.escapeJsAttr ? window.escapeJsAttr(item.id) : item.id}'); renderPendingTable();" class="p-1 text-rose-400 hover:text-rose-300 transition" title="Delete">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </td>
        </tr>
      `;
    });
  }
  window.renderPendingTable = renderPendingTable;

  window._isSyncingNow = false;

  window.syncAllPendingNow = async function () {
    if (window._isSyncingNow) return;
    if (!navigator.onLine) {
      if (typeof window.showToast === 'function') {
        window.showToast('ERROR', 'အင်တာနက်လိုင်း ချိတ်ဆက်ထားခြင်း မရှိသေးသဖြင့် Sync မလုပ်နိုင်သေးပါ။');
      }
      return;
    }

    const queue = window.OfflineSync ? window.OfflineSync.getQueue() : [];
    if (queue.length === 0) {
      if (typeof window.showToast === 'function') window.showToast('INFO', 'Sync လုပ်ရန် Pending စာရင်း မရှိပါ။');
      return;
    }

    window._isSyncingNow = true;
    const btnSync = document.getElementById('btn-pending-sync-now');
    if (btnSync) {
      btnSync.disabled = true;
      btnSync.innerHTML = '<i class="fa-solid fa-arrows-rotate fa-spin text-xs"></i> <span>Syncing to Cloud...</span>';
    }

    let successCount = 0;
    for (const item of queue) {
      try {
        const syncPayload = { ...item.payload };
        if (syncPayload.isOfflineTempVr || (syncPayload.vrNo && String(syncPayload.vrNo).startsWith('TEMP-'))) {
          delete syncPayload.vrNo;
          delete syncPayload.isOfflineTempVr;
        }
        const res = await window.callApi(item.action, { ...syncPayload, forceRefresh: true }, item.method);
        if (res && res.success) {
          window.OfflineSync.remove(item.id);
          successCount++;
        }
      } catch (err) {
        console.warn('Failed to sync item:', item.id, err);
      }
    }

    window._isSyncingNow = false;
    if (btnSync) {
      btnSync.disabled = false;
      btnSync.innerHTML = '<i class="fa-solid fa-cloud-arrow-up text-xs"></i> <span>Sync All to Cloud Now</span>';
    }

    renderPendingTable();
    window.updatePendingUI();

    if (successCount > 0) {
      if (typeof window.showToast === 'function') {
        window.showToast('SUCCESS', `Pending စာရင်း (${successCount}) ခုကို Supabase Cloud သို့ တရားဝင်ဘောင်ချာနံပါတ်များဖြင့် အောင်မြင်စွာ ပို့ဆောင်ပြီးပါပြီ။`);
      }
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();

      if (typeof window.loadIncomeData === 'function') window.loadIncomeData(true, true);
      if (typeof window.loadOfficeData === 'function') window.loadOfficeData(true, true);
      if (typeof window.loadBankCashKitData === 'function') window.loadBankCashKitData(true, true);
      if (typeof window.loadStudentMoneyData === 'function') window.loadStudentMoneyData(true, true);
      if (typeof window.loadHrPayrollData === 'function') window.loadHrPayrollData(true);
      if (typeof window.loadCashierData === 'function') window.loadCashierData(true);
    }
  };

  window.clearAllPendingQueue = function () {
    if (!confirm('Pending ဖြစ်နေသော စာရင်းများအားလုံးကို အပြီးတိုင် ဖျက်ပစ်မည်မှာ သေချာပါသလား?')) return;
    if (window.OfflineSync) window.OfflineSync.clearAll();
    renderPendingTable();
    if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'Pending Queue အား ရှင်းလင်းပြီးပါပြီ။');
  };

  window.initApp = initApp;
  window.openGradeModal = openGradeModal;
  window.closeGradeModal = closeGradeModal;
  window.saveGradeForm = saveGradeForm;
  window.switchTab = switchTab;
  window.triggerModuleInit = triggerModuleInit;
  window.updateSidebarHighlight = updateSidebarHighlight;
  window.updateHeaderMetadata = updateHeaderMetadata;
  window.initNetworkStatusWatcher = initNetworkStatusWatcher;

})(window);
