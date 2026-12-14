/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — CANTEEN GLOBAL STATE & NETWORK CONTROLLER
 * File: frontend/js/modules/canteen/canteen-state.js
 * 
 * Modernized V2.0 Features:
 *   1. Aligns with window.Utils (no duplicated escapeHtml / getMMTDateString).
 *   2. Single-source-of-truth role normalizer (window.getNormalizedRole).
 *   3. Live MMT (UTC+06:30) Ticking Clock & Active Session Watchdog.
 *   4. Quota-Shield IndexedDB Pre-caching on Startup (0 D1 Read Waste).
 *   5. 4.5s Network Settle & QUIC Socket Flush Auto-Sync.
 *   6. Dual-mode initialization (Standalone or SPA via initCanteenApp).
 *   7. Global Hardware Hotkeys (F2, F4, F8, Esc).
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};

  // ----------------------------------------------------------------------------
  // 1. CORE HELPERS & SHARED CONTRACTS (DELEGATING TO window.Utils)
  // ----------------------------------------------------------------------------
  function getMMTDateString(dInput) {
    if (typeof Utils.getMMTDateString === 'function') {
      return Utils.getMMTDateString(dInput);
    }
    if (dInput && typeof dInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dInput.trim())) {
      return dInput.trim();
    }
    const d = dInput ? new Date(dInput) : new Date();
    const targetMs = isNaN(d.getTime()) ? Date.now() : d.getTime();
    const mmt = new Date(targetMs + (6.5 * 60 * 60 * 1000));
    return mmt.toISOString().slice(0, 10);
  }

  function getMMTFullDateTimeString(dInput) {
    const d = dInput ? new Date(dInput) : new Date();
    const targetMs = isNaN(d.getTime()) ? Date.now() : d.getTime();
    const mmt = new Date(targetMs + (6.5 * 60 * 60 * 1000));
    const y = mmt.getUTCFullYear();
    const m = String(mmt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(mmt.getUTCDate()).padStart(2, '0');
    let hours = mmt.getUTCHours();
    const minutes = String(mmt.getUTCMinutes()).padStart(2, '0');
    const seconds = String(mmt.getUTCSeconds()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${y}-${m}-${day} | ${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${ampm} (MMT)`;
  }

  // Unified Escaping Delegated to Utils
  window.esc = Utils.escapeHtml || ((s) => s ? String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) : '');
  window.escAttr = Utils.escapeJsAttr || ((s) => s ? String(s).replace(/'/g, "\\'") : '');

  // Unified Role Normalizer
  function getNormalizedRole() {
    const rawRole = String((window.gSession && window.gSession.role) || localStorage.getItem('golden_user_role') || 'Cashier').trim();
    return rawRole.toLowerCase().replace(/[\s_-]/g, '');
  }

  // ----------------------------------------------------------------------------
  // 2. LIVE MMT CLOCK & SESSION WATCHDOG
  // ----------------------------------------------------------------------------
  let _liveClockInterval = null;
  let _sessionWatchdogInterval = null;
  let _isLoggingOut = false;

  function startLiveClock() {
    function tick() {
      const d = new Date(Date.now() + (6.5 * 3600 * 1000));
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const dayName = days[d.getUTCDay()];
      let fyYear = d.getUTCFullYear();
      if (d.getUTCMonth() < 2) fyYear -= 1;
      const fyStr = `FY ${fyYear}-${fyYear + 1}`;

      let hours = d.getUTCHours();
      const minutes = String(d.getUTCMinutes()).padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      const timeStr = `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
      const roleStr = (window.gSession && window.gSession.role) || localStorage.getItem('golden_user_role') || 'Cashier';

      const dateEl = document.getElementById('pos-today-date');
      if (dateEl) dateEl.textContent = `${fyStr} | ${dayName} | ${timeStr} | ${roleStr}`;
    }
    tick();
    if (_liveClockInterval) clearInterval(_liveClockInterval);
    _liveClockInterval = setInterval(tick, 10000);
  }

  function isTokenExpired() {
    const token = localStorage.getItem('golden_auth_token') || localStorage.getItem('token');
    if (!token) return true;

    const expAt = localStorage.getItem('golden_token_expires_at');
    if (expAt) {
      const expTime = Number(expAt);
      if (!isNaN(expTime) && expTime > 0) {
        const expMs = expTime < 10000000000 ? expTime * 1000 : expTime;
        if (Date.now() >= expMs) return true;
      }
    }

    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const base64Url = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(base64Url));
        if (payload && payload.exp && Date.now() >= payload.exp * 1000) {
          return true;
        }
      }
    } catch (e) { /* ignore malformed JWT */ }

    return false;
  }

  function triggerSessionExpiredLogout() {
    if (_isLoggingOut) return;
    _isLoggingOut = true;

    const savedTheme = localStorage.getItem('canteen_pos_theme');
    ['golden_auth_token', 'golden_user', 'golden_user_role', 'golden_user_name', 'golden_token_expires_at', 'token', 'user']
      .forEach((k) => localStorage.removeItem(k));

    if (savedTheme) localStorage.setItem('canteen_pos_theme', savedTheme);

    showCanteenToast('ERROR', '⚠️ Session သက်တမ်း ကုန်ဆုံးသွားပါပြီ။ Login သို့ ပြန်လည်ပို့ဆောင်နေပါသည်...');
    setTimeout(() => {
      window.location.href = '/?session_expired=1';
    }, 700);
  }

  function checkSessionValidity() {
    const token = localStorage.getItem('golden_auth_token') || localStorage.getItem('token');
    if (!token) {
      triggerSessionExpiredLogout();
      return;
    }
    if (navigator.onLine && isTokenExpired()) {
      triggerSessionExpiredLogout();
    }
  }

  function initSessionWatchdog() {
    if (_sessionWatchdogInterval) clearInterval(_sessionWatchdogInterval);
    _sessionWatchdogInterval = setInterval(checkSessionValidity, 30000);
    window.addEventListener('focus', checkSessionValidity);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) checkSessionValidity();
    });
  }

  // ----------------------------------------------------------------------------
  // 3. GLOBAL APPLICATION STATE & MEMORY CACHES
  // ----------------------------------------------------------------------------
  window.gSession = null;
  window.gActiveView = 'pos';
  window.gItemsCache = [];
  window.gSuppliersCache = [];
  window.gStockInventoryData = [];
  window.gPurchasesData = [];
  window.gSalesOrdersData = [];
  window.gWasteData = [];
  window.gSurplusData = [];
  window.gCart = [];
  window.gWasteCart = [];
  window.gSurplusCart = [];
  window.gCurrentStudent = null;
  window.gPaymentMode = 'Student Pocket Money';
  window.gDailySpendingCap = 10000;
  window.isSubmitting = false;

  // Pagination States (20 Rows Per Page)
  window.gStockPage = 1; window.gStockLimit = 20; window.gStockTotalRows = 0; window.gStockSearchTimeout = null;
  window.gPurchasesPage = 1; window.gPurchasesLimit = 20; window.gPurchasesTotalRows = 0; window.gPurSearchTimeout = null;
  window.gSalesPage = 1; window.gSalesLimit = 20; window.gSalesTotalRows = 0; window.gSalesSearchTimeout = null;
  window.gWastePage = 1; window.gWasteLimit = 20; window.gWasteTotalRows = 0; window.gWasteSearchTimeout = null;
  window.gSurplusPage = 1; window.gSurplusLimit = 20; window.gSurplusTotalRows = 0; window.gSurplusSearchTimeout = null;

  let _onlineDebounceTimer = null;
  let _isAutoSyncRunning = false;
  let _canteenInitialized = false;

  // ----------------------------------------------------------------------------
  // 4. RECURSION-FREE COMPONENT PARTIALS LOADER
  // ----------------------------------------------------------------------------
  async function loadCanteenComponents() {
    async function loadPartial(containerId, url, cacheKey) {
      const container = document.getElementById(containerId);
      if (!container || container.children.length > 0) return;

      const pathsToTry = [...new Set([url, `/${url}`, `components/${url.split('/').pop()}`, `/components/${url.split('/').pop()}`])];
      let html = null;

      for (const p of pathsToTry) {
        try {
          const res = await fetch(p);
          if (res.ok) {
            const text = await res.text();
            if (text && text.trim().length > 0) {
              html = text;
              try { localStorage.setItem(cacheKey, html); } catch (e) { /* storage full */ }
              break;
            }
          }
        } catch (e) { /* ignore path error */ }
      }

      if (html) {
        container.innerHTML = html;
      } else {
        const cached = localStorage.getItem(cacheKey);
        if (cached) container.innerHTML = cached;
      }
    }

    await Promise.allSettled([
      loadPartial('view-dashboard', 'components/canteen-dashboard.html', 'canteen_tpl_dashboard'),
      loadPartial('view-purchases', 'components/canteen-purchases.html', 'canteen_tpl_purchases'),
      loadPartial('canteen-modals-container', 'components/canteen-modals.html', 'canteen_tpl_modals')
    ]);
  }

  // ----------------------------------------------------------------------------
  // 5. BOOTSTRAP & LIFECYCLE INITIALIZER
  // ----------------------------------------------------------------------------
  async function initCanteenApp() {
    if (_canteenInitialized) return;
    _canteenInitialized = true;

    try {
      await loadCanteenComponents();
    } catch (compErr) {
      console.warn('[CanteenState] Components mount notice:', compErr);
    }

    const userStr = localStorage.getItem('golden_user') || localStorage.getItem('user');
    const token = localStorage.getItem('golden_auth_token') || localStorage.getItem('token');

    if (!userStr || !token || (navigator.onLine && isTokenExpired())) {
      triggerSessionExpiredLogout();
      return;
    }

    try {
      window.gSession = JSON.parse(userStr);
    } catch (e) {
      window.gSession = { role: localStorage.getItem('golden_user_role') || 'Cashier' };
    }

    const rawRole = String((window.gSession && window.gSession.role) || 'Cashier').trim();
    const role = getNormalizedRole();

    const roleDisplay = rawRole.toUpperCase().replace(/_/g, ' ');
    const roleBadge = document.getElementById('pos-role-badge');
    if (roleBadge) roleBadge.textContent = roleDisplay;
    const sideRole = document.getElementById('side-user-role');
    if (sideRole) sideRole.textContent = roleDisplay;

    startLiveClock();
    initSessionWatchdog();

    if (typeof window.initCanteenDB === 'function') await window.initCanteenDB();
    initNetworkMonitor();

    // Role Workspace Isolation
    const html = document.documentElement;
    const isCounter = role.includes('counter');
    const isCashier = role === 'canteencashier' || role === 'cashier';

    if (isCounter) {
      html.classList.add('role-counter');
      html.classList.remove('role-cashier', 'role-admin');
      ['canteen-sidebar', 'btn-toggle-sidebar', 'btn-admin-stock', 'btn-header-waste', 'btn-header-surplus', 'btn-header-close-day']
        .forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.style.display = 'none';
        });
      switchCanteenView('pos');
    } else if (isCashier) {
      html.classList.add('role-cashier');
      html.classList.remove('role-counter', 'role-admin');
      const btnSettings = document.getElementById('btn-side-settings');
      if (btnSettings) btnSettings.style.display = 'none';
      ['btn-header-close-day', 'nav-btn-close-day', 'nav-btn-settle'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.style.display = '';
      });
      switchCanteenView('pos');
    } else {
      html.classList.add('role-admin');
      html.classList.remove('role-counter', 'role-cashier');
      switchCanteenView('dashboard');
    }

    window.addEventListener('keydown', handleGlobalHotkeys);

    // Dismiss autocomplete dropdowns on outside click
    document.addEventListener('click', (e) => {
      [
        ['pos-barcode-input', 'pos-search-dropdown'],
        ['waste-barcode-input', 'waste-search-dropdown'],
        ['surplus-barcode-input', 'surplus-search-dropdown']
      ].forEach(([inpId, dropId]) => {
        const inp = document.getElementById(inpId);
        const drop = document.getElementById(dropId);
        if (drop && !drop.contains(e.target) && e.target !== inp) {
          drop.classList.add('hidden');
        }
      });
    });

    // Non-blocking D1 Quota-Shield Background Pre-cache
    try {
      const tasks = [];
      if (typeof window.loadItemsCatalog === 'function') tasks.push(window.loadItemsCatalog(false));
      if (typeof window.loadSuppliersList === 'function') tasks.push(window.loadSuppliersList());
      if (typeof window.loadPosSettings === 'function') tasks.push(window.loadPosSettings());
      if (typeof updatePendingBadgeCount === 'function') tasks.push(updatePendingBadgeCount());
      tasks.push(cacheStudentDirectoryForOffline());
      await Promise.allSettled(tasks);
    } catch (err) {
      console.warn('[CanteenState] Background pre-cache notice:', err);
    }

    focusScanner();
  }

  // Auto-boot if Canteen View container exists at DOMContentLoaded
  window.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('pos-barcode-input') || document.getElementById('canteen-modals-container')) {
      initCanteenApp();
    }
  });

  // ----------------------------------------------------------------------------
  // 6. THEME CONTROLLER & NETWORK MONITOR
  // ----------------------------------------------------------------------------
  function toggleCanteenTheme() {
    const html = document.documentElement;
    const isDark = html.classList.contains('dark');
    if (isDark) {
      html.classList.remove('dark');
      html.classList.add('light');
      localStorage.setItem('canteen_pos_theme', 'light');
      showCanteenToast('SUCCESS', 'Light Mode သို့ ပြောင်းလဲထားပါသည်။');
    } else {
      html.classList.remove('light');
      html.classList.add('dark');
      localStorage.setItem('canteen_pos_theme', 'dark');
      showCanteenToast('SUCCESS', 'Dark Mode သို့ ပြောင်းလဲထားပါသည်။');
    }
  }

  function initNetworkMonitor() {
    const updateStatus = () => {
      const el = document.getElementById('pos-network-status');
      if (!el) return;
      if (navigator.onLine) {
        el.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> ONLINE`;
        el.className = 'flex items-center gap-1.5 text-emerald-500 font-bold font-mono';
      } else {
        el.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500 animate-ping"></span> OFFLINE`;
        el.className = 'flex items-center gap-1.5 text-rose-500 font-bold font-mono';
      }
    };

    window.addEventListener('online', () => {
      updateStatus();
      checkSessionValidity();
      if (_onlineDebounceTimer) clearTimeout(_onlineDebounceTimer);

      _onlineDebounceTimer = setTimeout(async () => {
        if (!navigator.onLine || _isAutoSyncRunning) return;
        _isAutoSyncRunning = true;

        try {
          await updatePendingBadgeCount();
          const pendingOrders = typeof window.dbGetPendingOrders === 'function' ? await window.dbGetPendingOrders() : [];

          if (pendingOrders && pendingOrders.length > 0) {
            try {
              const probeBase = (window.CONFIG && window.CONFIG.API_BASE_URL) || (typeof window.API_BASE_URL !== 'undefined' ? window.API_BASE_URL : '');
              await fetch(`${probeBase}/?_probe=${Date.now()}`, { method: 'HEAD', mode: 'no-cors', cache: 'no-store' });
            } catch (probeErr) { /* ignore */ }

            if (typeof window.autoSyncPendingOrders === 'function') {
              await window.autoSyncPendingOrders();
            }
          }
        } catch (syncErr) {
          console.warn('[NetworkMonitor] Auto-sync settle notice:', syncErr);
        } finally {
          _isAutoSyncRunning = false;
        }
      }, 4500);
    });

    window.addEventListener('offline', () => {
      if (_onlineDebounceTimer) {
        clearTimeout(_onlineDebounceTimer);
        _onlineDebounceTimer = null;
      }
      _isAutoSyncRunning = false;
      updateStatus();
      showCanteenToast('ERROR', 'အင်တာနက်လိုင်း ပြတ်တောက်သွားပါသည်။ Offline POS Mode သို့ ပြောင်းလဲထားပါသည်။');
    });

    updateStatus();
  }

  async function cacheStudentDirectoryForOffline() {
    if (!navigator.onLine) return;
    try {
      const res = await window.callApi('getPosStudentsSnapshot', { _t: Date.now() }, 'POST');
      if (res && res.success && Array.isArray(res.data) && typeof window.dbSaveStudents === 'function') {
        await window.dbSaveStudents(res.data);
      }
    } catch (e) {
      console.warn('[OfflineCache] Preload notice:', e.message);
    }
  }

  async function updatePendingBadgeCount() {
    const badge = document.getElementById('pending-count');
    if (!badge || typeof window.dbGetPendingOrders !== 'function') return;
    const pendingOrders = await window.dbGetPendingOrders();
    badge.textContent = pendingOrders.length;

    const btn = document.getElementById('btn-pending-sync');
    if (btn) {
      btn.className = pendingOrders.length > 0
        ? 'px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-500 text-xs font-bold flex items-center gap-1.5 transition active:scale-95 shadow animate-pulse'
        : 'px-3 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-[var(--border-color)] text-xs font-bold flex items-center gap-1.5 transition active:scale-95 shadow-sm';
    }
  }

  // ----------------------------------------------------------------------------
  // 7. WORKSPACE VIEW SWITCHER & REFRESH ENGINE
  // ----------------------------------------------------------------------------
  function switchCanteenView(viewName) {
    window.gActiveView = viewName;
    const views = ['dashboard', 'cashbook', 'pos', 'sales', 'stock', 'purchases', 'waste', 'surplus'];

    views.forEach((v) => {
      const el = document.getElementById(`view-${v}`);
      const navBtn = document.getElementById(`nav-btn-${v}`);
      if (el) el.classList.toggle('hidden', v !== viewName);

      if (navBtn) {
        navBtn.className = (v === viewName)
          ? 'w-full px-3 py-2 rounded-xl transition flex items-center gap-3 bg-emerald-600 text-white shadow-lg shadow-emerald-900/30'
          : 'w-full px-3 py-2 rounded-xl transition flex items-center gap-3 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-slate-800/50';
      }
    });

    const titleEl = document.getElementById('canteen-view-title');
    if (titleEl) {
      const titles = {
        dashboard: 'CANTEEN EXECUTIVE DASHBOARD',
        cashbook: 'POS CASH BOOK LEDGER',
        pos: 'SALE COUNTER TERMINAL',
        sales: 'SALES ORDERS HISTORY',
        stock: 'STOCK INVENTORY AUDITOR',
        purchases: 'PURCHASES & VOUCHER LEDGER',
        waste: 'WASTE & LOSS LEDGER',
        surplus: 'STOCK SURPLUS LEDGER'
      };
      titleEl.textContent = titles[viewName] || 'CANTEEN POS SYSTEM';
    }

    if (viewName === 'dashboard' && typeof window.loadCanteenDashboard === 'function') window.loadCanteenDashboard();
    else if (viewName === 'cashbook' && typeof window.loadPosCashBook === 'function') window.loadPosCashBook(1);
    else if (viewName === 'sales' && typeof window.loadSalesOrdersHistory === 'function') window.loadSalesOrdersHistory(1);
    else if (viewName === 'stock' && typeof window.loadStockInventory === 'function') window.loadStockInventory(1);
    else if (viewName === 'purchases' && typeof window.loadPurchasesHistory === 'function') window.loadPurchasesHistory(1);
    else if (viewName === 'waste' && typeof window.loadWasteHistory === 'function') window.loadWasteHistory(1);
    else if (viewName === 'surplus' && typeof window.loadSurplusHistory === 'function') window.loadSurplusHistory(1);
    else if (viewName === 'pos') focusScanner();
  }

  async function refreshActiveCanteenView() {
    const refreshBtn = document.getElementById('btn-global-refresh');
    if (refreshBtn) refreshBtn.classList.add('animate-spin');

    try {
      const v = window.gActiveView;
      if (v === 'dashboard' && typeof window.loadCanteenDashboard === 'function') await window.loadCanteenDashboard();
      else if (v === 'sales' && typeof window.loadSalesOrdersHistory === 'function') await window.loadSalesOrdersHistory(window.gSalesPage || 1);
      else if (v === 'stock' && typeof window.loadStockInventory === 'function') await window.loadStockInventory(window.gStockPage || 1);
      else if (v === 'purchases' && typeof window.loadPurchasesHistory === 'function') await window.loadPurchasesHistory(window.gPurchasesPage || 1);
      else if (v === 'waste' && typeof window.loadWasteHistory === 'function') await window.loadWasteHistory(window.gWastePage || 1);
      else if (v === 'surplus' && typeof window.loadSurplusHistory === 'function') await window.loadSurplusHistory(window.gSurplusPage || 1);
      else if (v === 'cashbook' && typeof window.loadPosCashBook === 'function') await window.loadPosCashBook(window.gPosCashBookPage || 1);
      else if (v === 'pos') {
        if (typeof window.loadItemsCatalog === 'function') await window.loadItemsCatalog(true);
        await cacheStudentDirectoryForOffline();
      }

      if (v !== 'pos') showCanteenToast('SUCCESS', 'အချက်အလက်များ အသစ်ရယူပြီးပါပြီ။');
    } catch (err) {
      showCanteenToast('ERROR', 'Refresh အမှား: ' + err.message);
    } finally {
      if (refreshBtn) refreshBtn.classList.remove('animate-spin');
    }
  }

  // ----------------------------------------------------------------------------
  // 8. UI HELPERS & KEYBOARD HOTKEYS
  // ----------------------------------------------------------------------------
  function toggleCanteenSidebar() {
    document.getElementById('canteen-sidebar')?.classList.toggle('hidden');
  }

  function showCanteenToast(type, msg) {
    const box = document.getElementById('pos-toast-box');
    if (box) {
      const isErr = String(type).toUpperCase() === 'ERROR' || String(type).toUpperCase() === 'DANGER';
      const safeMsg = window.esc(msg);
      box.innerHTML = `
        <div class="pointer-events-auto p-4 rounded-2xl shadow-2xl border-2 flex items-center gap-3 ${
          isErr ? 'bg-rose-950 border-rose-500 text-white' : 'bg-emerald-950 border-emerald-500 text-white'
        }">
          <i class="fa-solid ${isErr ? 'fa-triangle-exclamation text-rose-400 text-xl' : 'fa-circle-check text-emerald-400 text-xl'}"></i>
          <p class="text-xs font-bold leading-snug flex-1">${safeMsg}</p>
        </div>
      `;
      setTimeout(() => { if (box) box.innerHTML = ''; }, 3200);
    } else if (typeof window.showToast === 'function' && window.showToast !== showCanteenToast) {
      window.showToast(type, msg);
    }
  }

  function focusScanner() {
    const input = document.getElementById('pos-barcode-input');
    if (input && window.gActiveView === 'pos') input.focus();
  }

  function handleGlobalHotkeys(e) {
    if (window.gActiveView !== 'pos') return;
    if (e.key === 'F2') {
      e.preventDefault();
      if (typeof window.setPaymentMode === 'function') window.setPaymentMode('Student Pocket Money');
      document.getElementById('pos-student-input')?.focus();
    } else if (e.key === 'F4') {
      e.preventDefault();
      if (typeof window.setPaymentMode === 'function') window.setPaymentMode('Cash');
      focusScanner();
    } else if (e.key === 'F8') {
      e.preventDefault();
      if (typeof window.executeCheckout === 'function') window.executeCheckout();
    } else if (e.key === 'Escape') {
      if (typeof window.clearCart === 'function') window.clearCart(false);
      focusScanner();
    }
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
  }

  function logoutPos() {
    const savedTheme = localStorage.getItem('canteen_pos_theme');
    ['golden_auth_token', 'golden_user', 'golden_user_role', 'golden_user_name', 'golden_token_expires_at', 'token', 'user']
      .forEach((k) => localStorage.removeItem(k));
    if (savedTheme) localStorage.setItem('canteen_pos_theme', savedTheme);
    window.location.href = '/';
  }

  // ----------------------------------------------------------------------------
  // 9. WINDOW EXPORTS
  // ----------------------------------------------------------------------------
  window.initCanteenApp = initCanteenApp;
  window.getMMTDateString = getMMTDateString;
  window.getMMTFullDateTimeString = getMMTFullDateTimeString;
  window.getNormalizedRole = getNormalizedRole;
  window.startLiveClock = startLiveClock;
  window.startMMTClock = startLiveClock;
  window.loadCanteenComponents = loadCanteenComponents;
  window.switchCanteenView = switchCanteenView;
  window.refreshActiveCanteenView = refreshActiveCanteenView;
  window.toggleCanteenSidebar = toggleCanteenSidebar;
  window.toggleCanteenTheme = toggleCanteenTheme;
  window.showToast = showCanteenToast;
  window.focusScanner = focusScanner;
  window.closeModal = closeModal;
  window.logoutPos = logoutPos;
  window.updatePendingBadgeCount = updatePendingBadgeCount;
  window.cacheStudentDirectoryForOffline = cacheStudentDirectoryForOffline;
  window.isTokenExpired = isTokenExpired;
  window.checkSessionValidity = checkSessionValidity;
  window.triggerSessionExpiredLogout = triggerSessionExpiredLogout;
  window.initSessionWatchdog = initSessionWatchdog;

})(window);