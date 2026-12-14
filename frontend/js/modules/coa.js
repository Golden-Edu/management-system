/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - DYNAMIC CHART OF ACCOUNTS (COA) MODULE (V2.0)
 * File: frontend/js/modules/coa.js
 *
 * 💡 Features:
 *   1. Dedicated Left Sidebar Module (Primary Navigation)
 *   2. Top 4 Real-Time KPI Cards (Total Accounts, P&L Impact, Categories, Active Accounts)
 *   3. Filter by Account Type, Book Scope, Active Status & Server-Side Search
 *   4. Full CRUD (Add / Edit / Toggle Status / Safe Archive Delete)
 *   5. On-Demand Chunked Full CSV Export
 *   6. Auto Invalidation of Global COA Caches upon Save/Update/Delete
 * ==============================================================================
 */

(function (window) {
  'use strict';

  var coaPage = 1;
  var coaLimit = 20;
  var coaTotalRows = 0;
  var coaActiveData = [];
  var coaAllRowsCache = [];
  var searchTimeoutCoa = null;
  var isCoaSubmitting = false;

  const esc = (s) => (window.Utils?.escapeHtml ? window.Utils.escapeHtml(s) : String(s || ''));
  const escAttr = (s) => (window.Utils?.escapeJsAttr ? window.Utils.escapeJsAttr(s) : String(s || '').replace(/'/g, "\\'"));

  // ============================================================================
  // 1. INITIALIZATION & DATA LOADING
  // ============================================================================

  async function init() {
    coaPage = 1;
    await loadCoaData(false, false);
  }

  function onSearchInputCOA() {
    if (searchTimeoutCoa) clearTimeout(searchTimeoutCoa);
    searchTimeoutCoa = setTimeout(() => {
      coaPage = 1;
      loadCoaData(true, false);
    }, 350);
  }

  function onCoaFilterChange() {
    coaPage = 1;
    loadCoaData(false, false);
  }

  async function loadCoaData(isSilent = false, forceRefresh = false) {
    const token = localStorage.getItem('golden_auth_token');
    if (!token) return;

    try {
      const searchVal = (document.getElementById('coa-search')?.value || '').trim();
      const accountType = document.getElementById('coa-type-filter')?.value || 'ALL';
      const bookScope = document.getElementById('coa-scope-filter')?.value || 'ALL';
      const status = document.getElementById('coa-status-filter')?.value || 'ALL';

      const reqPayload = {
        action: 'getCoaAccountsList',
        searchVal,
        accountType,
        bookScope,
        status,
        page: coaPage,
        limit: coaLimit,
        includeInactive: true,
        forceRefresh: Boolean(forceRefresh)
      };

      if (!isSilent && typeof window.toggleLoading === 'function') {
        window.toggleLoading(true);
      }

      // Backend supports 'getCoaAccountsList' or 'getCOAAccounts'
      const res = await window.callApi('getCoaAccountsList', reqPayload, 'POST');

      if (res && res.success) {
        coaActiveData = res.data || [];
        coaTotalRows = Number(res.totalRows ?? coaActiveData.length ?? 0);
        
        renderCoaKPIs(res);
        renderCoaTable();
      } else {
        throw new Error(res?.message || 'COA စာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။');
      }
    } catch (err) {
      console.error('[COA Module] Load Error:', err);
      if (!isSilent && typeof window.showToast === 'function') {
        window.showToast('ERROR', 'COA စာရင်း ရယူ၍ မရပါ: ' + err.message);
      }
    } finally {
      if (!isSilent && typeof window.toggleLoading === 'function') {
        window.toggleLoading(false);
      }
    }
  }

  // ============================================================================
  // 2. TOP 4 KPI CARDS & TABLE RENDERING
  // ============================================================================

  function renderCoaKPIs(res) {
    const list = res.data || [];
    
    // Total Accounts Count
    const totalEl = document.getElementById('coa-kpi-total');
    if (totalEl) totalEl.textContent = Number(res.totalRows || list.length).toLocaleString();

    // P&L Accounts (Revenue + Expense)
    const plCount = list.filter(r => Number(r.is_pl_impact ?? r.isPlImpact ?? 1) === 1).length;
    const plEl = document.getElementById('coa-kpi-pl');
    if (plEl) plEl.textContent = Number(plCount).toLocaleString();

    // Unique Categories Count
    const uniqueCats = new Set(list.map(r => String(r.category || '').trim()).filter(Boolean));
    const catEl = document.getElementById('coa-kpi-categories');
    if (catEl) catEl.textContent = Number(uniqueCats.size).toLocaleString();

    // Active Accounts Count
    const activeCount = list.filter(r => Number(r.is_active ?? (r.isActive ? 1 : 0)) === 1).length;
    const actEl = document.getElementById('coa-kpi-active');
    if (actEl) actEl.textContent = Number(activeCount).toLocaleString();
  }

  function renderCoaTable() {
    const tbody = document.getElementById('coa-page-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';

    if (!coaActiveData || coaActiveData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော COA စာရင်း မရှိပါ။</td></tr>';
      if (window.UI?.renderPaginationBar) {
        window.UI.renderPaginationBar({
          infoId: 'coa-page-pagination-info', prevId: 'coa-btn-prev', nextId: 'coa-btn-next',
          page: coaPage, limit: coaLimit, totalRows: 0
        });
      }
      return;
    }

    const normRole = typeof window.normalizeRole === 'function'
      ? window.normalizeRole()
      : String(localStorage.getItem('golden_user_role') || '').trim().toLowerCase().replace(/[\s_-]/g, '');

    const canManage = ['admin', 'owner', 'finance'].includes(normRole);

    let html = '';
    coaActiveData.forEach((row, idx) => {
      const displayNo = (coaPage - 1) * coaLimit + idx + 1;
      const isLocked = Number(row.is_system_locked ?? (row.isSystemLocked ? 1 : 0)) === 1;
      const isActive = Number(row.is_active ?? (row.isActive ? 1 : 0)) === 1;
      const isPl = Number(row.is_pl_impact ?? (row.isPlImpact ? 1 : 0)) === 1;

      const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
        ? window.formatAccountTypeBadgeHtml(row.account_type || row.accountType, '')
        : `<span class="coa-type-badge coa-type-${esc(row.account_type || 'EXPENSE')}">${esc(row.account_type || '-')}</span>`;

      const plBadge = isPl
        ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"><i class="fa-solid fa-circle-check text-[9px]"></i> P&amp;L (1)</span>'
        : '<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-500">Excluded (0)</span>';

      const statusBadge = isActive
        ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Active</span>'
        : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-500 border border-slate-700">Disabled</span>';

      const lockedBadge = isLocked
        ? '<span class="ml-1 text-[10px] text-amber-400" title="System Locked Account"><i class="fa-solid fa-lock"></i></span>'
        : '';

      const actionsHtml = canManage
        ? `<div class="flex items-center justify-center gap-2">
            <button type="button" onclick="editCoaEntry(${row.id})" class="p-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 rounded-lg transition" title="Edit">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            ${!isLocked
              ? `<button type="button" onclick="toggleCoaStatus(${row.id})" class="p-1.5 ${isActive ? 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20' : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'} rounded-lg transition" title="${isActive ? 'Disable Account' : 'Activate Account'}">
                  <i class="fa-solid ${isActive ? 'fa-pause' : 'fa-play'}"></i>
                </button>
                <button type="button" onclick="deleteCoaEntry(${row.id}, '${escAttr(row.account_code || row.accountCode)}')" class="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg transition" title="Delete">
                  <i class="fa-solid fa-trash"></i>
                </button>`
              : '<span class="text-slate-600 text-xs" title="System Locked"><i class="fa-solid fa-shield-halved"></i></span>'
            }
          </div>`
        : '<span class="text-slate-500">-</span>';

      html += `
        <tr class="hover:bg-slate-800/30 text-slate-300 text-xs border-b border-slate-800/40 ${!isActive ? 'opacity-60' : ''}">
          <td class="text-center font-semibold text-slate-500 py-3 px-2">${displayNo}</td>
          <td class="font-mono font-bold text-indigo-300 py-3 px-3">${esc(row.account_code || row.accountCode)} ${lockedBadge}</td>
          <td class="py-3 px-3">${typeBadge}</td>
          <td class="font-bold text-slate-100 py-3 px-3 whitespace-nowrap">${esc(row.category)}</td>
          <td class="font-semibold text-slate-200 py-3 px-3">${esc(row.sub_category || row.subCategory)}</td>
          <td class="py-3 px-3 font-mono text-[11px] text-sky-400">${esc(row.book_scope || row.bookScope || 'GLOBAL')}</td>
          <td class="text-center py-3 px-2">${plBadge}</td>
          <td class="text-center py-3 px-2">${statusBadge}</td>
          <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3 px-2">${actionsHtml}</td>
        </tr>
      `;
    });

    tbody.innerHTML = html;

    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'coa-page-pagination-info',
        prevId: 'coa-btn-prev',
        nextId: 'coa-btn-next',
        page: coaPage,
        limit: coaLimit,
        totalRows: coaTotalRows
      });
    }
  }

  function changePageCOA(dir) {
    const totalPages = Math.ceil(coaTotalRows / coaLimit) || 1;
    const newPage = coaPage + dir;
    if (newPage >= 1 && newPage <= totalPages) {
      coaPage = newPage;
      loadCoaData(false, false);
    }
  }

  // ============================================================================
  // 3. ADD / EDIT / DELETE / TOGGLE MODAL CONTROLLER
  // ============================================================================

  function openAddModalCOA() {
    const form = document.getElementById('coa-page-form');
    if (form) form.reset();

    document.getElementById('coa-entry-id').value = '';
    document.getElementById('coa-entry-code').value = '';
    document.getElementById('coa-entry-code').readOnly = false;
    document.getElementById('coa-entry-type').value = 'EXPENSE';
    document.getElementById('coa-entry-category').value = '';
    document.getElementById('coa-entry-subcategory').value = '';
    document.getElementById('coa-entry-scope').value = 'GLOBAL';
    document.getElementById('coa-entry-reportgroup').value = '';
    document.getElementById('coa-entry-pl').checked = true;
    document.getElementById('coa-entry-active').checked = true;

    const titleEl = document.getElementById('coa-page-form-title');
    if (titleEl) titleEl.textContent = 'Add Chart of Account Entry';

    document.getElementById('coa-page-modal')?.classList.remove('hidden');
  }

  function editCoaEntry(id) {
    const row = coaActiveData.find(r => Number(r.id) === Number(id));
    if (!row) return;

    document.getElementById('coa-entry-id').value = row.id;
    document.getElementById('coa-entry-code').value = row.account_code || row.accountCode || '';
    document.getElementById('coa-entry-code').readOnly = Number(row.is_system_locked ?? (row.isSystemLocked ? 1 : 0)) === 1;
    document.getElementById('coa-entry-type').value = row.account_type || row.accountType || 'EXPENSE';
    document.getElementById('coa-entry-category').value = row.category || '';
    document.getElementById('coa-entry-subcategory').value = row.sub_category || row.subCategory || '';
    document.getElementById('coa-entry-scope').value = row.book_scope || row.bookScope || 'GLOBAL';
    document.getElementById('coa-entry-reportgroup').value = row.report_group || row.reportGroup || '';
    document.getElementById('coa-entry-pl').checked = Number(row.is_pl_impact ?? (row.isPlImpact ? 1 : 0)) === 1;
    document.getElementById('coa-entry-active').checked = Number(row.is_active ?? (row.isActive ? 1 : 0)) === 1;

    const titleEl = document.getElementById('coa-page-form-title');
    if (titleEl) titleEl.textContent = 'Edit Chart of Account Entry';

    document.getElementById('coa-page-modal')?.classList.remove('hidden');
  }

  function closeCoaModal() {
    document.getElementById('coa-page-modal')?.classList.add('hidden');
  }

  async function saveCoaForm(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (isCoaSubmitting) return;
    isCoaSubmitting = true;

    const id = document.getElementById('coa-entry-id')?.value;
    const accountCode = document.getElementById('coa-entry-code')?.value.trim();
    const accountType = document.getElementById('coa-entry-type')?.value || 'EXPENSE';
    const category = document.getElementById('coa-entry-category')?.value.trim();
    const subCategory = document.getElementById('coa-entry-subcategory')?.value.trim();
    const bookScope = document.getElementById('coa-entry-scope')?.value || 'GLOBAL';
    const reportGroup = document.getElementById('coa-entry-reportgroup')?.value.trim();
    const isPlImpact = document.getElementById('coa-entry-pl')?.checked ? 1 : 0;
    const isActive = document.getElementById('coa-entry-active')?.checked ? 1 : 0;

    if (!category || !subCategory) {
      isCoaSubmitting = false;
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'Category နှင့် Sub-Category ကို ဖြည့်သွင်းပါ။');
      return;
    }

    const payload = {
      id: id ? Number(id) : null,
      account_code: accountCode,
      account_type: accountType,
      category,
      sub_category: subCategory,
      book_scope: bookScope,
      report_group: reportGroup,
      is_pl_impact: isPlImpact,
      is_active: isActive
    };

    try {
      closeCoaModal();
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      const action = id ? 'updateCOAAccount' : 'saveCOAAccount';
      const res = await window.callApi(action, payload, 'POST');

      if (res && res.success) {
        if (typeof window.showToast === 'function') {
          window.showToast('SUCCESS', res.message || 'COA Account အချက်အလက်များ သိမ်းဆည်းပြီးပါပြီ။');
        }
        if (window.COAUI?.invalidateCOACache) window.COAUI.invalidateCOACache();
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        await loadCoaData(false, true);
      } else {
        throw new Error(res?.message || 'သိမ်းဆည်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      isCoaSubmitting = false;
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function toggleCoaStatus(id) {
    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('toggleCOAAccount', { id: Number(id), mode: 'toggle' }, 'POST');
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'Account status updated.');
        if (window.COAUI?.invalidateCOACache) window.COAUI.invalidateCOACache();
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        await loadCoaData(false, true);
      } else {
        throw new Error(res?.message || 'Status ပြောင်းလဲမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function deleteCoaEntry(id, accountCode) {
    if (!confirm(`Account (${accountCode}) ကို ဖျက်သိမ်းမည်မှာ သေချာပါသလား?\n\nသတိပြုရန်: စာရင်းဟောင်းများတွင် သုံးစွဲထားပြီးဖြစ်ပါက မှတ်တမ်းမပျက်စေရန် အလိုအလျောက် Archive (Disabled) ပြုလုပ်ပေးပါမည်။`)) {
      return;
    }

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('deleteCOAAccount', { id: Number(id), mode: 'delete' }, 'POST');
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'Account deleted.');
        if (window.COAUI?.invalidateCOACache) window.COAUI.invalidateCOACache();
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        await loadCoaData(false, true);
      } else {
        throw new Error(res?.message || 'ဖျက်သိမ်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  // ============================================================================
  // 4. ON-DEMAND CHUNKED CSV EXPORT
  // ============================================================================

  async function exportToCSVCOA() {
    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      const searchVal = (document.getElementById('coa-search')?.value || '').trim();
      const accountType = document.getElementById('coa-type-filter')?.value || 'ALL';
      const bookScope = document.getElementById('coa-scope-filter')?.value || 'ALL';
      const status = document.getElementById('coa-status-filter')?.value || 'ALL';

      const res = await window.callApi('getCOAAccounts', {
        searchVal,
        accountType,
        bookScope,
        status,
        includeInactive: true,
        forceRefresh: true
      }, 'GET');

      const rows = res?.data || coaActiveData;
      if (!rows || rows.length === 0) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'ထုတ်ယူရန် COA စာရင်း မရှိပါ။');
        return;
      }

      const safe = window.Utils?.safeCsvCell || (s => `"${String(s || '').replace(/"/g, '""')}"`);
      let csv = 'NO,ACCOUNT CODE,ACCOUNT TYPE,CATEGORY,SUB CATEGORY,BOOK SCOPE,REPORT GROUP,P&L IMPACT,ACTIVE STATUS\n';

      rows.forEach((r, idx) => {
        csv += `${idx + 1},` +
          `${safe(r.account_code || r.accountCode || '')},` +
          `${safe(r.account_type || r.accountType || '')},` +
          `${safe(r.category || '')},` +
          `${safe(r.sub_category || r.subCategory || '')},` +
          `${safe(r.book_scope || r.bookScope || 'GLOBAL')},` +
          `${safe(r.report_group || r.reportGroup || '')},` +
          `${Number(r.is_pl_impact ?? r.isPlImpact ?? 1)},` +
          `${Number(r.is_active ?? (r.isActive ? 1 : 0))}\n`;
      });

      if (window.Utils?.downloadCsvFile) {
        window.Utils.downloadCsvFile(`chart_of_accounts_${window.Utils.getMMTDateString()}.csv`, csv);
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'CSV Export အမှား: ' + err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  // ============================================================================
  // 🌐 GLOBAL EXPORTS
  // ============================================================================

  window.COAModule = {
    init,
    loadCoaData,
    openAddModalCOA,
    editCoaEntry,
    closeCoaModal,
    saveCoaForm,
    toggleCoaStatus,
    deleteCoaEntry,
    exportToCSVCOA
  };

  window.loadCoaData = loadCoaData;
  window.onSearchInputCOA = onSearchInputCOA;
  window.onCoaFilterChange = onCoaFilterChange;
  window.changePageCOA = changePageCOA;
  window.openAddModalCOA = openAddModalCOA;
  window.editCoaEntry = editCoaEntry;
  window.closeCoaModal = closeCoaModal;
  window.saveCoaForm = saveCoaForm;
  window.toggleCoaStatus = toggleCoaStatus;
  window.deleteCoaEntry = deleteCoaEntry;
  window.exportToCSVCOA = exportToCSVCOA;

})(window);
