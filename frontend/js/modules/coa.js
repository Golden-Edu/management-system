/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - DYNAMIC CHART OF ACCOUNTS (COA) MODULE (V2.0)
 * File: frontend/js/modules/coa.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  var coaPage = 1;
  var coaLimit = 20;
  var coaTotalRows = 0;
  var coaActiveData = [];
  var searchTimeoutCoa = null;
  var isCoaSubmitting = false;

  const esc = (s) => (window.Utils?.escapeHtml ? window.Utils.escapeHtml(s) : String(s || ''));
  const escAttr = (s) => (window.Utils?.escapeJsAttr ? window.Utils.escapeJsAttr(s) : String(s || '').replace(/'/g, "\\'"));

  function canManageCoa() {
    if (typeof window.hasPermission === 'function') {
      return window.hasPermission('can_manage_coa');
    }
    const normRole = typeof window.normalizeRole === 'function'
      ? window.normalizeRole()
      : String(localStorage.getItem('golden_user_role') || '').trim().toLowerCase().replace(/[\s_-]/g, '');
    return ['admin', 'finance', 'hr', 'hrstaff'].includes(normRole);
  }

  // ============================================================================
  // 1. INITIALIZATION & DATA LOADING
  // ============================================================================

  async function init() {
    coaPage = 1;
    const addBtn = document.querySelector('button[onclick*="openAddModalCOA"]');
    if (addBtn) {
      addBtn.classList.toggle('hidden', !canManageCoa());
    }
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
  // 2. TOP 4 KPI CARDS & BORDERLESS TABLE RENDERING
  // ============================================================================

  function renderCoaKPIs(res) {
    const list = res.data || [];

    const totalEl = document.getElementById('coa-kpi-total');
    if (totalEl) totalEl.textContent = Number(res.totalRows || list.length).toLocaleString();

    const plCount = list.filter(r => Number(r.is_pl_impact ?? r.isPlImpact ?? 1) === 1).length;
    const plEl = document.getElementById('coa-kpi-pl');
    if (plEl) plEl.textContent = Number(plCount).toLocaleString();

    const uniqueCats = new Set(list.map(r => String(r.category || '').trim()).filter(Boolean));
    const catEl = document.getElementById('coa-kpi-categories');
    if (catEl) catEl.textContent = Number(uniqueCats.size).toLocaleString();

    const activeCount = list.filter(r => Number(r.is_active ?? (r.isActive ? 1 : 0)) === 1).length;
    const actEl = document.getElementById('coa-kpi-active');
    if (actEl) actEl.textContent = Number(activeCount).toLocaleString();
  }

  function renderCoaTable() {
    const tbody = document.getElementById('coa-page-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';

    const canManage = canManageCoa();
    const addBtn = document.querySelector('button[onclick*="openAddModalCOA"]');
    if (addBtn) {
      addBtn.classList.toggle('hidden', !canManage);
    }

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

    let html = '';
    coaActiveData.forEach((row, idx) => {
      const displayNo = (coaPage - 1) * coaLimit + idx + 1;
      const isLocked = Number(row.is_system_locked ?? (row.isSystemLocked ? 1 : 0)) === 1;
      const isActive = Number(row.is_active ?? (row.isActive ? 1 : 0)) === 1;
      const isPl = Number(row.is_pl_impact ?? (row.isPlImpact ? 1 : 0)) === 1;
      const rawType = String(row.account_type || row.accountType || 'EXPENSE').toUpperCase();

      let typeColor = 'text-slate-400';
      if (rawType === 'REVENUE') typeColor = 'text-emerald-400';
      else if (rawType === 'EXPENSE') typeColor = 'text-rose-400';
      else if (rawType === 'ASSET') typeColor = 'text-sky-400';
      else if (rawType === 'LIABILITY') typeColor = 'text-orange-400';
      else if (rawType === 'EQUITY') typeColor = 'text-purple-400';
      else if (rawType === 'TRANSFER') typeColor = 'text-slate-400';

      const typeHtml = `<span class="font-extrabold text-xs tracking-wider ${typeColor}">${esc(rawType)}</span>`;

      const plHtml = isPl
        ? '<span class="text-emerald-400 font-extrabold text-xs flex items-center justify-center gap-1.5"><i class="fa-solid fa-circle-check text-[11px]"></i> P&amp;L (1)</span>'
        : '<span class="text-slate-500 font-semibold text-xs">Excluded (0)</span>';

      const statusHtml = isActive
        ? '<span class="text-emerald-400 font-extrabold text-xs flex items-center justify-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Active</span>'
        : '<span class="text-slate-500 font-semibold text-xs flex items-center justify-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span> Disabled</span>';

      const lockedIcon = isLocked
        ? '<i class="fa-solid fa-lock text-amber-400 text-xs ml-1.5" title="System Locked Account"></i>'
        : '';

      const actionsHtml = canManage
        ? `<div class="flex items-center justify-center gap-3">
            <button type="button" onclick="editCoaEntry(${row.id})" class="text-indigo-400 hover:text-indigo-300 transition" title="Edit Account">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            ${!isLocked
              ? `<button type="button" onclick="deleteCoaEntry(${row.id}, '${escAttr(row.account_code || row.accountCode)}')" class="text-rose-400 hover:text-rose-300 transition" title="Delete / Archive">
                  <i class="fa-solid fa-trash"></i>
                </button>`
              : `<span class="text-slate-600 text-xs" title="System Locked (Cannot Delete)"><i class="fa-solid fa-shield-halved"></i></span>`
            }
          </div>`
        : '<span class="text-slate-500">-</span>';

      html += `
        <tr class="hover:bg-slate-800/30 text-slate-300 text-xs border-b border-slate-800/40 ${!isActive ? 'opacity-50' : ''}">
          <td class="text-center font-semibold text-slate-500 py-3.5 px-2">${displayNo}</td>
          <td class="font-mono font-bold text-slate-100 py-3.5 px-3 whitespace-nowrap">${esc(row.account_code || row.accountCode)} ${lockedIcon}</td>
          <td class="py-3.5 px-3 whitespace-nowrap">${typeHtml}</td>
          <td class="font-bold text-slate-100 py-3.5 px-3 whitespace-nowrap">${esc(row.category)}</td>
          <td class="font-semibold text-slate-200 py-3.5 px-3">${esc(row.sub_category || row.subCategory)}</td>
          <td class="py-3.5 px-3 font-mono text-[11px] text-sky-400 whitespace-nowrap">${esc(row.book_scope || row.bookScope || 'GLOBAL')}</td>
          <td class="text-center py-3.5 px-2 whitespace-nowrap">${plHtml}</td>
          <td class="text-center py-3.5 px-2 whitespace-nowrap">${statusHtml}</td>
          <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3.5 px-2 whitespace-nowrap">${actionsHtml}</td>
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
  // 3. MULTI-SELECT BOOK SCOPE CHECKBOXES & REPORT GROUP HELPERS
  // ============================================================================

  function syncScopeStateFromCheckboxes() {
    const checkboxes = Array.from(document.querySelectorAll('#coa-scope-checkboxes .coa-scope-cb'));
    if (checkboxes.length === 0) return;

    const checked = checkboxes.filter(cb => cb.checked).map(cb => String(cb.value || '').toUpperCase());
    let finalScope = 'GLOBAL';
    if (checked.length > 0 && !checked.includes('GLOBAL')) {
      finalScope = checked.join(',');
    } else {
      checkboxes.forEach(cb => {
        cb.checked = (String(cb.value || '').toUpperCase() === 'GLOBAL');
      });
    }

    const hiddenInput = document.getElementById('coa-entry-scope');
    if (hiddenInput) hiddenInput.value = finalScope;

    const previewEl = document.getElementById('coa-scope-preview');
    if (previewEl) previewEl.textContent = finalScope.replace(/,/g, ', ');
  }

  function onCoaScopeCheckboxChange(changedCb) {
    const checkboxes = Array.from(document.querySelectorAll('#coa-scope-checkboxes .coa-scope-cb'));
    if (checkboxes.length === 0) return;

    const val = String(changedCb?.value || '').toUpperCase();
    if (val === 'GLOBAL' && changedCb.checked) {
      checkboxes.forEach(cb => {
        if (String(cb.value || '').toUpperCase() !== 'GLOBAL') cb.checked = false;
      });
    } else if (val !== 'GLOBAL' && changedCb.checked) {
      const globalCb = checkboxes.find(cb => String(cb.value || '').toUpperCase() === 'GLOBAL');
      if (globalCb) globalCb.checked = false;
    }

    syncScopeStateFromCheckboxes();
  }

  function setCoaScopeCheckboxes(scopeStr) {
    const checkboxes = Array.from(document.querySelectorAll('#coa-scope-checkboxes .coa-scope-cb'));
    const rawTokens = String(scopeStr || 'GLOBAL')
      .toUpperCase()
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const isGlobal = rawTokens.length === 0 || rawTokens.includes('ALL') || rawTokens.includes('GLOBAL');

    if (checkboxes.length > 0) {
      checkboxes.forEach(cb => {
        const cbVal = String(cb.value || '').toUpperCase();
        cb.checked = isGlobal ? (cbVal === 'GLOBAL') : rawTokens.includes(cbVal);
      });
      syncScopeStateFromCheckboxes();
    } else {
      const hiddenInput = document.getElementById('coa-entry-scope');
      if (hiddenInput) hiddenInput.value = isGlobal ? 'GLOBAL' : rawTokens.join(',');
    }
  }

  function setCoaReportGroupValue(rawGroup) {
    const sel = document.getElementById('coa-entry-reportgroup');
    if (!sel) return;
    const val = String(rawGroup || '').trim().toUpperCase();
    if (!val || val === 'AUTO') {
      sel.value = '';
      return;
    }
    const hasOpt = Array.from(sel.options).some(opt => opt.value.toUpperCase() === val);
    if (!hasOpt) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      sel.appendChild(opt);
    }
    sel.value = val;
  }

  // ============================================================================
  // 4. AUTO P&L ENGINE & MODAL CONTROLLERS
  // ============================================================================

  function onCoaModalTypeChange() {
    const type = document.getElementById('coa-entry-type')?.value || 'EXPENSE';
    const isPlImpact = (type === 'REVENUE' || type === 'EXPENSE');

    const hiddenPl = document.getElementById('coa-entry-pl');
    const plText = document.getElementById('coa-pl-status-text');
    const plIcon = document.getElementById('coa-pl-badge-icon');

    if (hiddenPl) hiddenPl.value = isPlImpact ? '1' : '0';

    if (isPlImpact) {
      if (plText) {
        plText.textContent = "Included in P&L (1)";
        plText.className = "text-xs font-black text-emerald-400";
      }
      if (plIcon) {
        plIcon.className = "w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center font-bold text-xs";
        plIcon.innerHTML = '<i class="fa-solid fa-check"></i>';
      }
    } else {
      if (plText) {
        plText.textContent = "Balance Sheet Only (0)";
        plText.className = "text-xs font-bold text-slate-500";
      }
      if (plIcon) {
        plIcon.className = "w-7 h-7 rounded-lg bg-slate-800 text-slate-500 flex items-center justify-center font-bold text-xs";
        plIcon.innerHTML = '<i class="fa-solid fa-minus"></i>';
      }
    }
  }

  function onCoaActiveToggleChange(checkbox) {
    const textEl = document.getElementById('coa-active-status-text');
    if (!textEl) return;
    if (checkbox.checked) {
      textEl.textContent = "Active (ဖွင့်ထားသည်)";
      textEl.className = "text-xs font-black text-emerald-400";
    } else {
      textEl.textContent = "Disabled (ပိတ်ထားသည်)";
      textEl.className = "text-xs font-bold text-slate-500";
    }
  }

  function openAddModalCOA() {
    if (!canManageCoa()) {
      window.showToast?.('ERROR', 'COA ကို Admin, Finance နှင့် HR တို့သာ ထည့်သွင်းခွင့် ရှိပါသည်။');
      return;
    }

    const form = document.getElementById('coa-page-form');
    if (form) form.reset();

    document.getElementById('coa-entry-id').value = '';
    document.getElementById('coa-entry-code').value = 'AUTO (စနစ်မှ အလိုအလျောက် ထုတ်ပေးမည်)';
    document.getElementById('coa-entry-type').value = 'EXPENSE';
    document.getElementById('coa-entry-category').value = '';
    document.getElementById('coa-entry-subcategory').value = '';
    setCoaScopeCheckboxes('GLOBAL');
    setCoaReportGroupValue('');

    const activeCb = document.getElementById('coa-entry-active');
    if (activeCb) {
      activeCb.checked = true;
      onCoaActiveToggleChange(activeCb);
    }

    onCoaModalTypeChange();

    const titleEl = document.getElementById('coa-page-form-title');
    if (titleEl) titleEl.textContent = 'Add Chart of Account Entry';

    document.getElementById('coa-page-modal')?.classList.remove('hidden');
  }

  function editCoaEntry(id) {
    if (!canManageCoa()) {
      window.showToast?.('ERROR', 'COA ကို Admin, Finance နှင့် HR တို့သာ ပြင်ဆင်ခွင့် ရှိပါသည်။');
      return;
    }

    const row = coaActiveData.find(r => Number(r.id) === Number(id));
    if (!row) return;

    document.getElementById('coa-entry-id').value = row.id;
    document.getElementById('coa-entry-code').value = row.account_code || row.accountCode || '';
    document.getElementById('coa-entry-type').value = row.account_type || row.accountType || 'EXPENSE';
    document.getElementById('coa-entry-category').value = row.category || '';
    document.getElementById('coa-entry-subcategory').value = row.sub_category || row.subCategory || '';
    setCoaScopeCheckboxes(row.book_scope || row.bookScope || 'GLOBAL');
    setCoaReportGroupValue(row.report_group || row.reportGroup || '');

    const isActive = Number(row.is_active ?? (row.isActive ? 1 : 0)) === 1;
    const activeCb = document.getElementById('coa-entry-active');
    if (activeCb) {
      activeCb.checked = isActive;
      onCoaActiveToggleChange(activeCb);
    }

    onCoaModalTypeChange();

    const titleEl = document.getElementById('coa-page-form-title');
    if (titleEl) titleEl.textContent = 'Edit Chart of Account Entry';

    document.getElementById('coa-page-modal')?.classList.remove('hidden');
  }

  function closeCoaModal() {
    document.getElementById('coa-page-modal')?.classList.add('hidden');
  }

  async function saveCoaForm(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!canManageCoa()) {
      window.showToast?.('ERROR', 'COA ကို Admin, Finance နှင့် HR တို့သာ သိမ်းဆည်းခွင့် ရှိပါသည်။');
      return;
    }
    if (isCoaSubmitting) return;
    isCoaSubmitting = true;

    syncScopeStateFromCheckboxes();

    const id = document.getElementById('coa-entry-id')?.value;
    const rawCode = document.getElementById('coa-entry-code')?.value.trim();
    const accountCode = rawCode.startsWith('AUTO') ? '' : rawCode;
    const accountType = document.getElementById('coa-entry-type')?.value || 'EXPENSE';
    const category = document.getElementById('coa-entry-category')?.value.trim();
    const subCategory = document.getElementById('coa-entry-subcategory')?.value.trim();
    const bookScope = document.getElementById('coa-entry-scope')?.value || 'GLOBAL';
    const reportGroup = document.getElementById('coa-entry-reportgroup')?.value.trim() || '';
    const isPlImpact = parseInt(document.getElementById('coa-entry-pl')?.value || '1', 10);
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

  async function deleteCoaEntry(id, accountCode) {
    if (!canManageCoa()) {
      window.showToast?.('ERROR', 'COA ကို Admin, Finance နှင့် HR တို့သာ ဖျက်သိမ်းခွင့် ရှိပါသည်။');
      return;
    }

    if (!confirm(`Account (${accountCode}) ကို ဖျက်သိမ်းမည်မှာ သေချာပါသလား?\n\nသတိပြုရန်: စာရင်းဟောင်းများတွင် သုံးစွဲထားပြီးဖြစ်ပါက စာရင်းမပျက်စေရန် အလိုအလျောက် Archive (Disabled) အဖြစ် သိမ်းဆည်းပေးပါမည်။`)) {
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

  async function exportToCSVCOA() {
    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      const res = await window.callApi('getCOAAccounts', {
        searchVal: (document.getElementById('coa-search')?.value || '').trim(),
        accountType: document.getElementById('coa-type-filter')?.value || 'ALL',
        bookScope: document.getElementById('coa-scope-filter')?.value || 'ALL',
        status: document.getElementById('coa-status-filter')?.value || 'ALL',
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
    deleteCoaEntry,
    exportToCSVCOA,
    onCoaModalTypeChange,
    onCoaActiveToggleChange,
    onCoaScopeCheckboxChange
  };

  window.loadCoaData = loadCoaData;
  window.onSearchInputCOA = onSearchInputCOA;
  window.onCoaFilterChange = onCoaFilterChange;
  window.changePageCOA = changePageCOA;
  window.openAddModalCOA = openAddModalCOA;
  window.editCoaEntry = editCoaEntry;
  window.closeCoaModal = closeCoaModal;
  window.saveCoaForm = saveCoaForm;
  window.deleteCoaEntry = deleteCoaEntry;
  window.exportToCSVCOA = exportToCSVCOA;
  window.onCoaModalTypeChange = onCoaModalTypeChange;
  window.onCoaActiveToggleChange = onCoaActiveToggleChange;
  window.onCoaScopeCheckboxChange = onCoaScopeCheckboxChange;

})(window);
