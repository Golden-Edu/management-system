/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - SHARED UI ENGINE & DYNAMIC COA COMBOBOX CONTROLLER (V2.5)
 * File: js/core/ui.js (Location: frontend/js/core/ui.js)
 *
 * 💡 Features:
 *   1. Unified Toast & Dead-Center Header Message Controller (ERP + POS + PM Cashier)
 *   2. Loading Overlay, KPI Label Updater & Auto-Scaling Font Size Engine
 *   3. Shared Badges (`formatCategoryBadgeHtml`, `formatAccountTypeBadgeHtml`)
 *   4. Unified FY Filter (Auto All FY Support with Current FY Default), Quick-Date & Pagination
 *   5. Dynamic COA Picker (`window.COAUI`):
 *      - Fetches `coa_accounts` dynamically per `bookScope` (with offline fallback)
 *      - Linked Category -> Sub-Category Dropdowns
 *      - Auto `account_code` & `account_type` Binding
 * ==============================================================================
 */

(function (window) {
  'use strict';

  let centerMessageTimeout = null;
  window._coaCacheByScope = window._coaCacheByScope || {};

  // ============================================================================
  // 1. LOADING OVERLAY & UNIFIED NOTIFICATIONS
  // ============================================================================

  function toggleLoading(show) {
    const overlay = document.getElementById('loading-overlay');
    if (!overlay) return;
    overlay.classList.toggle('hidden', !show);
  }

  function showCenterSystemMessage(type, message, duration = 3500) {
    const el = document.getElementById('header-system-message');
    if (!el) return false;

    const t = String(type || 'INFO').toUpperCase();
    const safeMsg = typeof window.escapeHtml === 'function' ? window.escapeHtml(message) : String(message || '');

    let theme = {
      bg: 'bg-emerald-500/10',
      text: 'text-emerald-300',
      icon: '<i class="fa-solid fa-circle-check text-emerald-400 text-xs"></i>'
    };

    if (t === 'ERROR' || t === 'DANGER') {
      theme = {
        bg: 'bg-rose-500/10',
        text: 'text-rose-300',
        icon: '<i class="fa-solid fa-circle-xmark text-rose-400 text-xs"></i>'
      };
    } else if (t === 'WARNING' || t === 'WARN') {
      theme = {
        bg: 'bg-amber-500/10',
        text: 'text-amber-300',
        icon: '<i class="fa-solid fa-triangle-exclamation text-amber-400 text-xs"></i>'
      };
    } else if (t === 'INFO') {
      theme = {
        bg: 'bg-sky-500/10',
        text: 'text-sky-300',
        icon: '<i class="fa-solid fa-circle-info text-sky-400 text-xs"></i>'
      };
    }

    el.style.border = 'none';
    el.className = `inline-flex pointer-events-auto items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shadow-sm transition-all duration-300 animate-in fade-in zoom-in-95 ${theme.bg} ${theme.text}`;
    el.innerHTML = `${theme.icon} <span class="truncate max-w-[320px] sm:max-w-[480px] md:max-w-[650px]">${safeMsg}</span>`;

    if (centerMessageTimeout) clearTimeout(centerMessageTimeout);
    centerMessageTimeout = setTimeout(() => {
      el.classList.add('opacity-0', 'scale-95');
      setTimeout(() => {
        el.className = 'hidden';
        el.innerHTML = '';
        el.classList.remove('opacity-0', 'scale-95');
      }, 300);
    }, duration);

    return true;
  }

  function showToast(type, message) {
    if (document.documentElement.classList.contains('not-authed') && String(type).toUpperCase() === 'ERROR') {
      return;
    }

    let msg = String(message || '').trim();
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
      msg = '⚠️ အင်တာနက်လိုင်း နှေးကွေး/ပြတ်တောက်နေသဖြင့် ဆာဗာသို့ ချိတ်ဆက်၍ မရပါ။';
    }

    if (document.getElementById('header-system-message')) {
      showCenterSystemMessage(type, msg);
      return;
    }

    const toastContainer =
      document.getElementById('pos-toast-box') ||
      document.getElementById('pm-toast-box') ||
      document.getElementById('toast-container');

    if (!toastContainer) return;

    const isSuccess = String(type || '').toUpperCase() === 'SUCCESS';
    const toast = document.createElement('div');
    toast.className = `p-4 rounded-xl shadow-2xl flex items-center gap-3 text-xs font-bold transition-all transform translate-y-5 opacity-0 duration-300 pointer-events-auto bg-slate-900 border ${
      isSuccess ? 'border-emerald-500 text-emerald-400' : 'border-rose-500 text-rose-400'
    }`;

    const icon = isSuccess
      ? '<i class="fa-solid fa-circle-check text-base"></i>'
      : '<i class="fa-solid fa-circle-exclamation text-base"></i>';
    const safeMsg = typeof window.escapeHtml === 'function' ? window.escapeHtml(msg) : msg;
    toast.innerHTML = `${icon} <span>${safeMsg}</span>`;
    toastContainer.appendChild(toast);

    setTimeout(() => toast.classList.remove('translate-y-5', 'opacity-0'), 10);
    setTimeout(() => {
      toast.classList.add('translate-y-5', 'opacity-0');
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  }

  // ============================================================================
  // 2. KPI LABELS & AUTO-SCALE FONT SIZE ENGINE
  // ============================================================================

  function updateKpiLabels(labelMap = {}) {
    for (const [id, text] of Object.entries(labelMap)) {
      const valueEl = document.getElementById(id);
      if (valueEl && valueEl.parentElement) {
        const labelEl = valueEl.parentElement.querySelector('p');
        if (labelEl) labelEl.textContent = text;
      }
    }
  }

  function adjustKpiFontSizes(kpiIds = [], maxFontPx = 24, minFontPx = 12) {
    (kpiIds || []).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;

      el.style.fontSize = `${maxFontPx}px`;
      el.style.whiteSpace = 'nowrap';

      let currentSize = maxFontPx;
      while (el.scrollWidth > el.clientWidth && currentSize > minFontPx) {
        currentSize--;
        el.style.fontSize = `${currentSize}px`;
      }
    });
  }

  // ============================================================================
  // 3. BADGE FORMATTERS (CATEGORY + COA ACCOUNT TYPE & CODE)
  // ============================================================================

  function formatCategoryBadgeHtml(categoryStr) {
    const cat = String(categoryStr || '-').trim();
    if (!cat || cat === '-') {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-800 text-slate-400">-</span>';
    }

    const safeCat = typeof window.escapeHtml === 'function' ? window.escapeHtml(cat) : cat;
    const lower = cat.toLowerCase();

    if (lower.includes('loan') || lower.includes('adv') || lower.includes('expense') || lower.includes('liability')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 shadow-sm"><i class="fa-solid fa-triangle-exclamation text-[9px] text-rose-400"></i> ${safeCat}</span>`;
    }
    if (lower.includes('income') || lower.includes('sale') || lower.includes('service') || lower.includes('fee') || lower.includes('tuition')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 shadow-sm"><i class="fa-solid fa-circle-arrow-down text-[9px] text-emerald-400"></i> ${safeCat}</span>`;
    }
    if (lower.includes('transfer') || lower.includes('move')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-sky-500/20 text-sky-300 shadow-sm"><i class="fa-solid fa-right-left text-[9px] text-sky-400"></i> ${safeCat}</span>`;
    }
    if (lower.includes('open') || lower.includes('balance') || lower.includes('capital')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 shadow-sm"><i class="fa-solid fa-vault text-[9px] text-amber-400"></i> ${safeCat}</span>`;
    }
    if (lower.includes('payroll') || lower.includes('salary') || lower.includes('bonus') || lower.includes('fund') || lower.includes('staff')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-500/20 text-purple-300 shadow-sm"><i class="fa-solid fa-user-tag text-[9px] text-purple-400"></i> ${safeCat}</span>`;
    }
    if (lower.includes('boarder') || lower.includes('student') || lower.includes('uniform') || lower.includes('stock')) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-teal-500/20 text-teal-300 shadow-sm"><i class="fa-solid fa-tag text-[9px] text-teal-400"></i> ${safeCat}</span>`;
    }

    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300">${safeCat}</span>`;
  }

  function formatAccountTypeBadgeHtml(accountType, accountCode = '') {
    const rawType = String(accountType || '').trim().toUpperCase();
    const safeCode = typeof window.escapeHtml === 'function' ? window.escapeHtml(accountCode || '') : (accountCode || '');

    if (!rawType && !safeCode) {
      return '<span class="text-slate-500 font-mono text-[10px]">-</span>';
    }

    const allowedTypes = new Set(['REVENUE', 'EXPENSE', 'ASSET', 'LIABILITY', 'EQUITY', 'TRANSFER']);
    const typeClass = allowedTypes.has(rawType) ? `coa-type-${rawType}` : 'coa-type-TRANSFER';

    return `
      <span class="inline-flex items-center gap-1.5">
        ${safeCode ? `<span class="font-mono text-[10px] font-bold text-slate-300 bg-slate-800/80 px-1.5 py-0.5 rounded">${safeCode}</span>` : ''}
        ${rawType ? `<span class="coa-type-badge ${typeClass}">${rawType}</span>` : ''}
      </span>
    `;
  }

  // ============================================================================
  // 4. SHARED FY FILTER, QUICK-DATE POPOVER & PAGINATION BAR HELPERS
  // ============================================================================

  /**
   * Universal FY Filter Dropdown Builder:
   *  - Includes `-- All FY --` option across all modules.
   *  - Auto-selects Current Academic Year (e.g. 2026-2027) by default on initial open.
   *  - Preserves user selection when switching or re-rendering.
   */
  function populateFyFilterSelect(selectId, currentStateVal = '', includeAllOption = true) {
    const options = typeof window.getDynamicFiscalYears === 'function'
      ? window.getDynamicFiscalYears()
      : ['2027-2028', '2026-2027', '2025-2026'];

    const cleanCur = typeof window.getCurrentAcademicYear === 'function'
      ? window.getCurrentAcademicYear()
      : '2026-2027';

    const select = document.getElementById(selectId);
    const existingVal = select ? select.value : '';

    // Allow All FY by default across all standard filters
    const allowAll = (includeAllOption !== false) ||
      selectId === 'income-filter-fy' ||
      selectId === 'bck-filter-fy' ||
      selectId === 'office-filter-fy' ||
      selectId === 'ca-filter-fy';

    let activeFy = currentStateVal || existingVal || cleanCur;
    activeFy = String(activeFy).replace(/^FY\s*/i, '').trim();

    if (allowAll && (activeFy.toLowerCase() === 'all' || activeFy === '')) {
      // If explicit 'all', keep it
      if (activeFy.toLowerCase() === 'all') activeFy = 'all';
      else activeFy = cleanCur; // empty initial opens to Current FY
    } else if (!options.includes(activeFy)) {
      activeFy = cleanCur;
    }

    if (select) {
      let html = allowAll
        ? `<option value="all" ${activeFy === 'all' ? 'selected' : ''}>-- All FY --</option>`
        : '';

      html += options.map(fy => {
        const clean = String(fy).replace(/^FY\s*/i, '').trim();
        const isSel = (clean === activeFy) ? 'selected' : '';
        return `<option value="${clean}" ${isSel}>${clean}</option>`;
      }).join('');

      select.innerHTML = html;
      select.value = activeFy;
    }

    return activeFy;
  }

  function applyQuickDateFilter(prefix, fromId, toId, popId, mode, onDone) {
    const fromEl = document.getElementById(fromId);
    const toEl = document.getElementById(toId);
    const pop = document.getElementById(popId);
    if (pop) pop.style.display = 'none';

    const todayStr = typeof window.getMMTDateString === 'function'
      ? window.getMMTDateString()
      : new Date(Date.now() + 6.5 * 3600 * 1000).toISOString().slice(0, 10);

    if (mode === 'today') {
      if (fromEl) fromEl.value = todayStr;
      if (toEl) toEl.value = todayStr;
    } else if (mode === 'month') {
      const [y, m] = todayStr.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const mm = String(m).padStart(2, '0');
      if (fromEl) fromEl.value = `${y}-${mm}-01`;
      if (toEl) toEl.value = `${y}-${mm}-${String(lastDay).padStart(2, '0')}`;
    } else {
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
      mode = 'all';
    }

    ['all', 'today', 'month'].forEach(m => {
      const btn = document.getElementById(`${prefix}-qdate-${m}`);
      if (btn) btn.className = m === mode ? 'g-qdate-btn is-active' : 'g-qdate-btn';
    });
    const customBtn = document.getElementById(`${prefix}-qdate-custom-btn`);
    if (customBtn) customBtn.className = mode === 'custom' ? 'g-qdate-btn is-active' : 'g-qdate-btn';

    if (typeof onDone === 'function') onDone(mode);
  }

  function updateQuickDateCustomState(prefix, fromId, toId) {
    const f = document.getElementById(fromId);
    const t = document.getElementById(toId);
    const mode = Boolean((f && f.value) || (t && t.value)) ? 'custom' : 'all';
    ['all', 'today', 'month'].forEach(m => {
      const btn = document.getElementById(`${prefix}-qdate-${m}`);
      if (btn) btn.className = m === mode ? 'g-qdate-btn is-active' : 'g-qdate-btn';
    });
    const customBtn = document.getElementById(`${prefix}-qdate-custom-btn`);
    if (customBtn) customBtn.className = mode === 'custom' ? 'g-qdate-btn is-active' : 'g-qdate-btn';
  }

  function renderPaginationBar({ infoId, prevId, nextId, page, limit, totalRows, label = 'entries' }) {
    const total = Number(totalRows || 0);
    const curPage = Math.max(1, Number(page || 1));
    const pageSize = Math.max(1, Number(limit || 20));
    const start = total === 0 ? 0 : (curPage - 1) * pageSize + 1;
    const end = Math.min(curPage * pageSize, total);

    const infoEl = document.getElementById(infoId);
    if (infoEl) {
      infoEl.innerHTML = `Showing <span class="text-indigo-400 font-extrabold">${start}</span> to <span class="text-indigo-400 font-extrabold">${end}</span> of <span class="text-indigo-400 font-extrabold">${total.toLocaleString('en-US')}</span> ${label}`;
    }

    const prevBtn = document.getElementById(prevId);
    if (prevBtn) prevBtn.disabled = curPage <= 1;

    const nextBtn = document.getElementById(nextId);
    if (nextBtn) nextBtn.disabled = end >= total;
  }

  // ============================================================================
  // 5. MUTATION POLICY GUARD (UI LEVEL)
  // ============================================================================

  function canUserMutateRecord(recordDateStr, isMasterDirectory = false) {
    const normRole = typeof window.normalizeRole === 'function'
      ? window.normalizeRole()
      : String(localStorage.getItem('golden_user_role') || 'Viewer').trim().toLowerCase().replace(/[\s_-]/g, '');

    if (normRole === 'owner' || normRole === 'viewer') {
      return { allowed: false, reason: 'Owner နှင့် Viewer သည် Read-Only ဖြစ်သဖြင့် ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ' };
    }

    if (isMasterDirectory) {
      if (['admin', 'finance', 'hr', 'hrstaff', 'accountant', 'cashier', 'maincashier'].includes(normRole)) {
        return { allowed: true };
      }
    }

    const todayMmt = typeof window.getMMTDateString === 'function'
      ? window.getMMTDateString()
      : new Date(Date.now() + 6.5 * 3600 * 1000).toISOString().slice(0, 10);

    const cleanDate = recordDateStr ? String(recordDateStr).split('T')[0].trim() : '';
    if (cleanDate === todayMmt) {
      return { allowed: true };
    }

    if (normRole === 'admin') {
      const nowMmt = new Date(Date.now() + 6.5 * 3600 * 1000);
      const isFriday = nowMmt.getUTCDay() === 5;
      if (isFriday) {
        if (cleanDate) {
          const recTime = new Date(`${cleanDate}T00:00:00Z`).getTime();
          const todayTime = new Date(`${todayMmt}T00:00:00Z`).getTime();
          const diffDays = Math.round((todayTime - recTime) / (24 * 3600 * 1000));
          if (diffDays > 30) {
            return { allowed: false, reason: 'ရက်ပေါင်း ၃၀ (၁ လ) ကျော်လွန်သွားသဖြင့် ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ' };
          }
          if (diffDays < 0) {
            return { allowed: false, reason: 'အနာဂတ်ရက်စွဲ စာရင်းများကို ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ' };
          }
        }
        return { allowed: true };
      }
      return { allowed: false, reason: 'Admin သည် ရက်စွဲဟောင်းစာရင်းများကို သောကြာနေ့များတွင်သာ ပြင်ဆင်/ဖျက်သိမ်းခွင့် ရှိပါသည် (၁ လအတွင်း)' };
    }

    return { allowed: false, reason: 'ယနေ့ရက်စွဲမဟုတ်သော စာရင်းဟောင်းများကို ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ (Daily Lock)' };
  }

  // ============================================================================
  // 6. DYNAMIC CHART OF ACCOUNTS (COA) PICKER ENGINE
  // ============================================================================

  const ADD_NEW_CATEGORY_VALUE = '__COA_ADD_CATEGORY__';
  const ADD_NEW_SUBCATEGORY_VALUE = '__COA_ADD_SUBCATEGORY__';

  function getDefaultAccountTypeForScope(bookScope) {
    const s = String(bookScope || '').toUpperCase();
    if (s === 'INCOME') return 'REVENUE';
    if (s.includes('OFFICE') || s.includes('KITCHEN') || s.includes('PAYROLL')) return 'EXPENSE';
    return 'EXPENSE';
  }

  function buildFallbackCoaList(bookScope) {
    const s = String(bookScope || 'ALL').toUpperCase();
    const dd = window.DROPDOWNS || {};
    let cats = [];
    let subs = [];

    if (s === 'INCOME') {
      cats = dd.incomeBook?.category || ['Boarder', 'Semi Boarder', 'Day Student', 'Others'];
      subs = dd.incomeBook?.subCategory || ['Registration', 'Services', 'Ferry', 'Night Study Fees', 'Others'];
      const out = [];
      cats.forEach(c => subs.forEach(sub => out.push({
        id: 0, account_code: '', account_type: 'REVENUE', category: c, sub_category: sub, book_scope: 'INCOME'
      })));
      return out;
    }

    if (s.includes('BANK')) cats = dd.bankBook?.category || ['Opening', 'Income', 'Transfer', 'Closing'];
    else if (s.includes('CASH') && !s.includes('CASHIER')) cats = dd.cashBook?.category || ['Opening', 'Income', 'Transfer', 'Closing'];
    else if (s.includes('OFFICE')) cats = dd.officeExpBook?.category || ['Admin Exp', 'Advance Uniform', 'Transfer'];
    else if (s.includes('KITCHEN')) cats = dd.kitchenExpBook?.category || ['Rice & Oil', 'Fish & Meat', 'Others', 'Transfer'];
    else if (s.includes('PAYROLL')) cats = dd.hrPayrollExpBook?.category || ['Full Time Salary', 'Part Time Salary', 'Transfer'];

    return cats.map(c => ({
      id: 0,
      account_code: '',
      account_type: getDefaultAccountTypeForScope(s),
      category: c,
      sub_category: 'General',
      book_scope: s
    }));
  }

  async function fetchCOAAccounts(bookScope = 'ALL', forceRefresh = false) {
    const scopeKey = String(bookScope || 'ALL').trim().toUpperCase();

    if (!forceRefresh && Array.isArray(window._coaCacheByScope[scopeKey]) && window._coaCacheByScope[scopeKey].length > 0) {
      return window._coaCacheByScope[scopeKey];
    }

    if (!forceRefresh) {
      try {
        const stored = localStorage.getItem(`golden_coa_cache_${scopeKey}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed.data) && Date.now() - (parsed.ts || 0) < 30 * 60 * 1000) {
            window._coaCacheByScope[scopeKey] = parsed.data;
            return parsed.data;
          }
        }
      } catch (e) { }
    }

    if (navigator.onLine && typeof window.callApi === 'function') {
      try {
        const res = await window.callApi('getCOAAccounts', { bookScope: scopeKey, forceRefresh: Boolean(forceRefresh) }, 'GET');
        if (res && res.success && Array.isArray(res.data)) {
          window._coaCacheByScope[scopeKey] = res.data;
          try {
            localStorage.setItem(`golden_coa_cache_${scopeKey}`, JSON.stringify({ ts: Date.now(), data: res.data }));
          } catch (e) { }
          return res.data;
        }
      } catch (err) {
        console.warn('[COAUI] Fallback to offline COA list:', err.message);
      }
    }

    return buildFallbackCoaList(scopeKey);
  }

  function invalidateCOACache() {
    window._coaCacheByScope = {};
    try {
      Object.keys(localStorage).forEach(k => {
        if (k.startsWith('golden_coa_cache_') || k.includes('getCOAAccounts')) {
          localStorage.removeItem(k);
        }
      });
    } catch (e) { }
  }

  function ensureQuickCoaModalExists() {
    if (document.getElementById('coa-quick-create-modal')) return;

    const modalHtml = `
      <div id="coa-quick-create-modal" style="z-index: 9999;" class="fixed inset-0 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center hidden p-4">
        <div class="bg-[#0c1322] border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
          <div class="px-5 py-3.5 border-b border-slate-800 flex justify-between items-center bg-[#0e172a]">
            <h3 id="coa-qc-title" class="text-xs font-black text-indigo-300 uppercase tracking-wider flex items-center gap-2">
              <i class="fa-solid fa-folder-plus text-indigo-400"></i>
              <span>Add New COA Account</span>
            </h3>
            <button type="button" onclick="COAUI.closeQuickCreateModal()" class="text-slate-400 hover:text-white transition p-1">
              <i class="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>
          <form id="coa-qc-form" onsubmit="COAUI.submitQuickCreateModal(event)" class="p-5 space-y-3.5 text-xs">
            <input type="hidden" id="coa-qc-book-scope" value="ALL">
            <div>
              <label>Account Type (စာရင်းအုပ်စု)</label>
              <select id="coa-qc-account-type" required>
                <option value="EXPENSE">EXPENSE (အသုံးစရိတ်)</option>
                <option value="REVENUE">REVENUE (ဝင်ငွေ)</option>
                <option value="ASSET">ASSET (ရပိုင်ခွင့်/ကြိုတင်ငွေ)</option>
                <option value="LIABILITY">LIABILITY (ပေးရန်တာဝန်/ချေးငွေ)</option>
                <option value="EQUITY">EQUITY (အရင်း/ထုတ်ယူငွေ)</option>
                <option value="TRANSFER">TRANSFER (စာအုပ်ချင်းလွှဲပြောင်း)</option>
              </select>
            </div>
            <div>
              <label>Category (အဓိက ခေါင်းစဉ်)</label>
              <input type="text" id="coa-qc-category" required placeholder="e.g. Admin Exp, Maintenance, Lab Fees...">
            </div>
            <div>
              <label>Sub-Category (ခေါင်းစဉ်ခွဲ)</label>
              <input type="text" id="coa-qc-subcategory" required placeholder="e.g. Internet & Wifi, Plumbing, General...">
            </div>
            <div class="flex justify-end items-center gap-2.5 pt-3 border-t border-slate-800">
              <button type="button" onclick="COAUI.closeQuickCreateModal()" class="px-4 py-2 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition">Cancel</button>
              <button type="submit" id="coa-qc-submit-btn" class="px-5 py-2 rounded-lg text-xs font-black bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg transition">
                <i class="fa-solid fa-plus mr-1"></i> Save Account
              </button>
            </div>
          </form>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);
  }

  let _activeCoaCreateContext = null;

  function openQuickCreateModal({ mode = 'category', bookScope = 'ALL', defaultCategory = '', defaultAccountType = '', onCreated = null }) {
    ensureQuickCoaModalExists();
    _activeCoaCreateContext = { mode, bookScope, onCreated };

    const modal = document.getElementById('coa-quick-create-modal');
    const titleEl = document.getElementById('coa-qc-title');
    const scopeEl = document.getElementById('coa-qc-book-scope');
    const typeEl = document.getElementById('coa-qc-account-type');
    const catEl = document.getElementById('coa-qc-category');
    const subEl = document.getElementById('coa-qc-subcategory');

    if (scopeEl) scopeEl.value = String(bookScope || 'ALL').toUpperCase();
    if (typeEl) typeEl.value = defaultAccountType || getDefaultAccountTypeForScope(bookScope);

    if (mode === 'subcategory' && defaultCategory) {
      if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-sitemap text-indigo-400"></i> <span>+ Add New Sub-Category (${window.escapeHtml(defaultCategory)})</span>`;
      if (catEl) { catEl.value = defaultCategory; catEl.readOnly = true; }
      if (subEl) { subEl.value = ''; setTimeout(() => subEl.focus(), 50); }
    } else {
      if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-folder-plus text-indigo-400"></i> <span>+ Add New Category</span>`;
      if (catEl) { catEl.value = ''; catEl.readOnly = false; setTimeout(() => catEl.focus(), 50); }
      if (subEl) subEl.value = 'General';
    }

    if (modal) modal.classList.remove('hidden');
  }

  function closeQuickCreateModal() {
    document.getElementById('coa-quick-create-modal')?.classList.add('hidden');
    _activeCoaCreateContext = null;
  }

  async function submitQuickCreateModal(e) {
    if (e && e.preventDefault) e.preventDefault();

    const accountType = document.getElementById('coa-qc-account-type')?.value || 'EXPENSE';
    const category = document.getElementById('coa-qc-category')?.value.trim() || '';
    const subCategory = document.getElementById('coa-qc-subcategory')?.value.trim() || 'General';
    const bookScope = document.getElementById('coa-qc-book-scope')?.value || 'ALL';

    if (!category) {
      showToast('ERROR', 'Category အမည် ဖြည့်သွင်းပါ။');
      return;
    }

    const btn = document.getElementById('coa-qc-submit-btn');
    if (btn) btn.disabled = true;

    try {
      toggleLoading(true);
      const res = await window.callApi('createCOAAccount', {
        account_type: accountType,
        category,
        sub_category: subCategory,
        book_scope: bookScope
      });

      if (res && res.success && res.data) {
        invalidateCOACache();
        showToast('SUCCESS', res.message || `"${category} - ${subCategory}" အသစ်ထည့်သွင်းပြီးပါပြီ။`);
        const cb = _activeCoaCreateContext?.onCreated;
        closeQuickCreateModal();
        if (typeof cb === 'function') await cb(res.data);
      } else {
        showToast('ERROR', res?.message || 'COA Account အသစ်သိမ်းဆည်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      showToast('ERROR', 'COA Account ဖန်တီးမှု အမှား: ' + err.message);
    } finally {
      if (btn) btn.disabled = false;
      toggleLoading(false);
    }
  }

  async function bindCoaPicker(cfg = {}) {
    const {
      bookScope = 'ALL',
      categorySelectId,
      subCategorySelectId,
      coaIdInputId,
      codeDisplayId,
      typeDisplayId,
      defaultCategory = '',
      defaultSubCategory = '',
      allowQuickCreate = false,
      onChange = null
    } = cfg;

    const catSelect = document.getElementById(categorySelectId);
    const subSelect = subCategorySelectId ? document.getElementById(subCategorySelectId) : null;
    if (!catSelect) return [];

    const accounts = await fetchCOAAccounts(bookScope, false);
    const esc = typeof window.escapeHtml === 'function' ? window.escapeHtml : (s => String(s || ''));

    const catList = [];
    const seenCats = new Set();
    accounts.forEach(a => {
      if (a.category && !seenCats.has(a.category)) {
        seenCats.add(a.category);
        catList.push(a.category);
      }
    });

    const renderCategoryOptions = (selectedCat) => {
      let html = catList.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      if (selectedCat && !seenCats.has(selectedCat)) {
        html = `<option value="${esc(selectedCat)}">${esc(selectedCat)}</option>` + html;
      }
      if (allowQuickCreate) {
        html += `<option value="${ADD_NEW_CATEGORY_VALUE}">+ Add New Category...</option>`;
      }
      catSelect.innerHTML = html;
      if (selectedCat) catSelect.value = selectedCat;
      else if (catList.length > 0) catSelect.value = catList[0];
    };

    const syncMetaOutputs = (matchedAcc) => {
      const coaIdEl = coaIdInputId ? document.getElementById(coaIdInputId) : null;
      const codeEl = codeDisplayId ? document.getElementById(codeDisplayId) : null;
      const typeEl = typeDisplayId ? document.getElementById(typeDisplayId) : null;

      const coaId = matchedAcc ? Number(matchedAcc.id || 0) : 0;
      const code = matchedAcc ? (matchedAcc.account_code || matchedAcc.accountCode || '') : '';
      const type = matchedAcc ? (matchedAcc.account_type || matchedAcc.accountType || '') : '';

      if (coaIdEl) coaIdEl.value = String(coaId);
      if (codeEl) {
        if ('value' in codeEl) codeEl.value = code || 'AUTO';
        else codeEl.textContent = code || 'AUTO';
      }
      if (typeEl) {
        if ('value' in typeEl) typeEl.value = type || '-';
        else typeEl.innerHTML = formatAccountTypeBadgeHtml(type, '');
      }
    };

    const renderSubCategoryOptions = (selectedCat, preferredSub = '') => {
      const subs = accounts.filter(a => String(a.category).toLowerCase() === String(selectedCat || '').toLowerCase());
      let matched = null;

      if (subSelect) {
        let subHtml = '';
        if (subs.length > 0) {
          subHtml = subs.map(s => `<option value="${esc(s.sub_category)}">${esc(s.sub_category)}${s.account_code ? ` (${s.account_code})` : ''}</option>`).join('');
        } else {
          subHtml = '<option value="General">General</option>';
        }
        if (preferredSub && !subs.some(s => String(s.sub_category).toLowerCase() === preferredSub.toLowerCase())) {
          subHtml = `<option value="${esc(preferredSub)}">${esc(preferredSub)}</option>` + subHtml;
        }
        if (allowQuickCreate) {
          subHtml += `<option value="${ADD_NEW_SUBCATEGORY_VALUE}">+ Add New Sub-Category...</option>`;
        }
        subSelect.innerHTML = subHtml;

        if (preferredSub) {
          const exactSub = subs.find(s => String(s.sub_category).toLowerCase() === preferredSub.toLowerCase());
          subSelect.value = exactSub ? exactSub.sub_category : preferredSub;
        } else if (subs.length > 0) {
          subSelect.value = subs[0].sub_category;
        }
        const curSubVal = subSelect.value;
        matched = subs.find(s => s.sub_category === curSubVal) || subs[0] || null;
      } else {
        matched = subs[0] || null;
      }

      syncMetaOutputs(matched);
      return matched;
    };

    renderCategoryOptions(defaultCategory);
    let lastValidCategory = catSelect.value !== ADD_NEW_CATEGORY_VALUE ? catSelect.value : (catList[0] || '');
    const initialMatch = renderSubCategoryOptions(lastValidCategory, defaultSubCategory);
    let lastValidSub = subSelect ? subSelect.value : '';

    catSelect.onchange = async () => {
      const val = catSelect.value;
      if (allowQuickCreate && val === ADD_NEW_CATEGORY_VALUE) {
        catSelect.value = lastValidCategory;
        openQuickCreateModal({
          mode: 'category',
          bookScope,
          onCreated: async (createdAcc) => {
            await bindCoaPicker({
              ...cfg,
              defaultCategory: createdAcc.category,
              defaultSubCategory: createdAcc.sub_category
            });
          }
        });
        return;
      }
      lastValidCategory = val;
      const m = renderSubCategoryOptions(val, '');
      lastValidSub = subSelect ? subSelect.value : '';
      if (typeof onChange === 'function') onChange(m, val, lastValidSub);
    };

    if (subSelect) {
      subSelect.onchange = () => {
        const subVal = subSelect.value;
        if (allowQuickCreate && subVal === ADD_NEW_SUBCATEGORY_VALUE) {
          subSelect.value = lastValidSub;
          const catMatch = accounts.find(a => a.category === lastValidCategory);
          openQuickCreateModal({
            mode: 'subcategory',
            bookScope,
            defaultCategory: lastValidCategory,
            defaultAccountType: catMatch?.account_type || getDefaultAccountTypeForScope(bookScope),
            onCreated: async (createdAcc) => {
              await bindCoaPicker({
                ...cfg,
                defaultCategory: createdAcc.category,
                defaultSubCategory: createdAcc.sub_category
              });
            }
          });
          return;
        }
        lastValidSub = subVal;
        const m = accounts.find(a => a.category === lastValidCategory && a.sub_category === subVal) || null;
        syncMetaOutputs(m);
        if (typeof onChange === 'function') onChange(m, lastValidCategory, subVal);
      };
    }

    if (typeof onChange === 'function') {
      onChange(initialMatch, lastValidCategory, lastValidSub);
    }

    return accounts;
  }

  // Namespace + Global Exports
  const UI = {
    toggleLoading,
    showCenterSystemMessage,
    showToast,
    updateKpiLabels,
    adjustKpiFontSizes,
    formatCategoryBadgeHtml,
    formatAccountTypeBadgeHtml,
    populateFyFilterSelect,
    applyQuickDateFilter,
    updateQuickDateCustomState,
    renderPaginationBar,
    canUserMutateRecord
  };

  const COAUI = {
    ADD_NEW_CATEGORY_VALUE,
    ADD_NEW_SUBCATEGORY_VALUE,
    fetchCOAAccounts,
    invalidateCOACache,
    openQuickCreateModal,
    closeQuickCreateModal,
    submitQuickCreateModal,
    bindCoaPicker
  };

  window.UI = UI;
  window.COAUI = COAUI;

  window.toggleLoading = toggleLoading;
  window.showCenterSystemMessage = showCenterSystemMessage;
  window.showToast = showToast;
  window.updateKpiLabels = updateKpiLabels;
  window.adjustKpiFontSizes = adjustKpiFontSizes;
  window.formatCategoryBadgeHtml = formatCategoryBadgeHtml;
  window.formatAccountTypeBadgeHtml = formatAccountTypeBadgeHtml;
  window.populateFyFilterSelect = populateFyFilterSelect;
  window.applyQuickDateFilter = applyQuickDateFilter;
  window.updateQuickDateCustomState = updateQuickDateCustomState;
  window.renderPaginationBar = renderPaginationBar;
  window.canUserMutateRecord = canUserMutateRecord;

})(window);
