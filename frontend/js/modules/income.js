/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - MAIN INCOME BOOK MODULE (V2.5 QUOTA-SHIELD, COA, REPORTS & SMART INVOICE)
 * File: js/modules/income.js (Location: frontend/js/modules/income.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend `modules/income.ts` & `reports-matrix.ts`.
 *   Powers `views/income.html` (Ledger + Integrated Reports: Detail, Summary, Student)
 *   and Smart Executive Dual-A5 Receipt Printing (`#invoice-print-area`).
 * ==============================================================================
 */

var incomePage = 1;
var incomeLimit = 20;
var incomeTotalRows = 0;
var incomeActiveData = [];
var studentsByFyCache = {};
var promoMatrixCache = null;
var searchTimeoutIncome = null;
var isIncomeSubmitting = false;
var incomeFyFilter = '';
var gIncStudentLookupTimer = null;
var gIncStudentLookupSeq = 0;

// Integrated Reports State
var incRepActiveTab = 'detail'; // 'detail' | 'summary' | 'student'
var incRepPage = 1;
var incRepLimit = 50;
var incRepTotalRows = 0;
var incRepModel = null;

function isIncomeReportsActive() {
  const repWrap = document.getElementById('inc-reports-view-wrap');
  return Boolean(repWrap && !repWrap.classList.contains('hidden'));
}

function updateIncKpiLabels() {
  if (window.UI?.updateKpiLabels) {
    window.UI.updateKpiLabels({
      'inc-total-income': 'TOTAL INCOME (MMK)',
      'inc-total-expense': 'TOTAL EXPENSE (MMK)',
      'inc-balance': 'TOTAL BALANCES (MMK)'
    });
  }
}

function adjustIncKpiFontSizes() {
  if (window.UI?.adjustKpiFontSizes) {
    window.UI.adjustKpiFontSizes(['inc-total-income', 'inc-total-expense', 'inc-balance', 'inc-entries-count'], 24, 12);
  }
}
window.addEventListener('resize', adjustIncKpiFontSizes);

function setQuickDateIncome(mode) {
  if (window.UI?.applyQuickDateFilter) {
    window.UI.applyQuickDateFilter('inc', 'income-date-from', 'income-date-to', 'inc-custom-date-popover', mode, () => {
      if (isIncomeReportsActive()) {
        incRepPage = 1;
        loadIncomeReportTab(false);
      } else {
        incomePage = 1;
        loadIncomeData(true, false);
      }
    });
  }
}

function toggleCustomDatePopoverIncome(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const pop = document.getElementById('inc-custom-date-popover');
  if (!pop) return;
  pop.style.display = (pop.style.display === 'flex') ? 'none' : 'flex';
}

function onCustomDateChangeIncome() {
  if (window.UI?.updateQuickDateCustomState) {
    window.UI.updateQuickDateCustomState('inc', 'income-date-from', 'income-date-to');
  }
  if (isIncomeReportsActive()) {
    incRepPage = 1;
    loadIncomeReportTab(false);
  } else {
    incomePage = 1;
    loadIncomeData(true, false);
  }
}

function clearDateFilterIncome() {
  setQuickDateIncome('all');
}

function onSearchInputIncome() {
  if (searchTimeoutIncome) clearTimeout(searchTimeoutIncome);
  searchTimeoutIncome = setTimeout(() => {
    const q = (document.getElementById('income-search')?.value || '').trim();
    if (isIncomeReportsActive()) {
      incRepPage = 1;
      loadIncomeReportTab(false);
      return;
    }
    if (q.length > 0 && !/^\d+$/.test(q) && Array.from(q).length < 2) return;
    incomePage = 1;
    loadIncomeData(true, false);
  }, 400);
}

function ensureIncomeFyFilterDropdown() {
  if (window.UI?.populateFyFilterSelect) {
    incomeFyFilter = window.UI.populateFyFilterSelect('income-filter-fy', incomeFyFilter, false);
  }
  return incomeFyFilter;
}

function onFyFilterChangeIncome() {
  const select = document.getElementById('income-filter-fy');
  if (select && select.value) {
    incomeFyFilter = select.value;
    if (isIncomeReportsActive()) {
      incRepPage = 1;
      loadIncomeReportTab(false);
    } else {
      incomePage = 1;
      loadIncomeData(false, false);
    }
  }
}

// ------------------------------------------------------------------------------
// 🚀 1. LOAD MAIN INCOME DATA (SERVER-SIDE PAGINATION)
// ------------------------------------------------------------------------------

async function loadIncomeData(isSilent = false, forceRefresh = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  try {
    const searchVal = (document.getElementById('income-search')?.value || '').trim();
    const dateFrom = document.getElementById('income-date-from')?.value || '';
    const dateTo = document.getElementById('income-date-to')?.value || '';
    const selectedFy = ensureIncomeFyFilterDropdown();

    const reqPayload = {
      page: incomePage,
      limit: incomeLimit,
      searchVal,
      dateFrom,
      dateTo,
      fy: selectedFy,
      forceRefresh: Boolean(forceRefresh)
    };

    const cacheKey = `getIncomeData_${JSON.stringify(reqPayload)}`;
    const hasCache = !forceRefresh && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!isSilent && !hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    const res = await window.callApi('getIncomeData', reqPayload);

    if (res && res.success) {
      incomeActiveData = res.data || [];
      window.incomeActiveData = incomeActiveData;
      incomeTotalRows = Number(res.totalRows ?? incomeActiveData.length ?? 0);

      renderStatsIncome(res.stats || { totalIncome: 0, totalExpense: 0, balance: 0 });
      renderTableIncome();
    } else {
      throw new Error(res?.message || "ဝင်ငွေစာရင်း အချက်အလက်များ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }

    if (!Array.isArray(promoMatrixCache) || promoMatrixCache.length === 0) {
      preloadPromotionMatrix(false);
    }
  } catch (err) {
    console.error("Income Data Load Error:", err);
    if (!isSilent && typeof window.showToast === 'function') {
      window.showToast("ERROR", "ဝင်ငွေစာရင်း အချက်အလက်များ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (!isSilent && typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderStatsIncome(stats = {}) {
  updateIncKpiLabels();

  const elInc = document.getElementById('inc-total-income');
  const elExp = document.getElementById('inc-total-expense');
  const elBal = document.getElementById('inc-balance');
  const elCount = document.getElementById('inc-entries-count');

  const incAmt = Number(stats.totalIncome || 0);
  const expAmt = Number(stats.totalExpense ?? stats.totalRefund ?? 0);
  const balAmt = Number(stats.balance ?? stats.netIncome ?? (incAmt - expAmt));

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(incAmt) : incAmt.toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(expAmt) : expAmt.toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(balAmt) : balAmt.toLocaleString();
  if (elCount) elCount.textContent = (incomeTotalRows || incomeActiveData.length || 0).toLocaleString();

  setTimeout(adjustIncKpiFontSizes, 50);
}

// ------------------------------------------------------------------------------
// 📋 2. RENDER TABLE ROWS (WITH SUB-CATEGORY, ACCOUNT CODE & TYPE BADGES)
// ------------------------------------------------------------------------------

function renderTableIncome() {
  const tbody = document.getElementById('income-table-body');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (!incomeActiveData || incomeActiveData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="21" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော ဝင်ငွေစာရင်း မရှိပါ။</td></tr>';
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'inc-pagination-info', prevId: 'inc-btn-prev', nextId: 'inc-btn-next',
        page: incomePage, limit: incomeLimit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  tbody.innerHTML = incomeActiveData.map((row, idx) => {
    const isPending = Boolean(row.isOfflinePending);
    const mutation = typeof window.canUserMutateRecord === 'function'
      ? window.canUserMutateRecord(row.date || row.effDate)
      : { allowed: true };

    const isPolicyLocked = !mutation.allowed && !isPending;
    const isLocked = Boolean(row.isLocked || isViewer || isPending || isPolicyLocked);
    const lockClass = isLocked ? "opacity-30 cursor-not-allowed pointer-events-none" : "hover:text-white";
    const lockTitle = isPending ? "Pending Offline Sync" : (isPolicyLocked ? mutation.reason : (row.isLocked ? "Locked" : ""));
    const disabledAttr = isLocked ? 'disabled' : '';

    const catBadge = isPending
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">⏳ PENDING</span>'
      : (typeof window.formatCategoryBadgeHtml === 'function' ? window.formatCategoryBadgeHtml(row.category) : esc(row.category));

    const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
      ? window.formatAccountTypeBadgeHtml(row.accountType || 'REVENUE', '')
      : `<span class="coa-type-badge coa-type-${esc(row.accountType || 'REVENUE')}">${esc(row.accountType || 'REVENUE')}</span>`;

    const debitStr = row.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.debit) : Number(row.debit).toLocaleString()) : '-';
    const creditStr = row.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.credit) : Number(row.credit).toLocaleString()) : '-';
    const autStr = row.autAmount > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.autAmount) : Number(row.autAmount).toLocaleString()) : '-';

    const displayNo = (incomePage - 1) * incomeLimit + idx + 1;
    const subCatDisplay = row.subCategory || row.sub_category || row.accountName || row.account_name || '-';
    const displayStuId = row.studentId || row.id || '-';

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300 ${isPending ? 'bg-amber-500/5' : ''}">
        <td class="text-center font-mono font-semibold text-slate-500 py-3 px-2">${isPending ? '<i class="fa-solid fa-clock text-amber-400"></i>' : displayNo}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.effDate) || '-'}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.date) || '-'}</td>
        <td class="font-mono font-bold text-indigo-300 py-3 px-2">${esc(row.fy) || '-'}</td>
        <td class="font-mono font-bold py-3 px-2">${esc(displayStuId)}</td>
        <td class="font-mono font-bold text-indigo-400 py-3 px-2">${esc(row.fyid) || '-'}</td>
        <td class="font-bold text-slate-100 py-3 px-2 whitespace-nowrap">${esc(row.fyidName) || '-'}</td>
        <td class="py-3 px-2">${esc(row.class) || '-'}</td>
        <td class="py-3 px-2">${catBadge}</td>
        <td class="font-semibold text-slate-200 py-3 px-2">${esc(subCatDisplay)}</td>
        <td class="font-bold text-slate-400 py-3 px-2">${esc(row.method) || '-'}</td>
        <td class="text-right text-rose-400 font-mono font-bold py-3 px-2">${debitStr}</td>
        <td class="text-right text-emerald-400 font-mono font-bold py-3 px-2">${creditStr}</td>
        <td class="text-right text-indigo-400 font-mono font-bold py-3 px-2">${autStr}</td>
        <td class="text-xs py-3 px-2">${esc(row.promo) || '-'}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.my) || '-'}</td>
        <td class="font-mono text-xs text-slate-400 py-3 px-2">${esc(row.vrNo) || '-'}</td>
        <td class="max-w-xs truncate text-xs text-slate-400 py-3 px-2" title="${esc(row.remark)}">${esc(row.remark) || '-'}</td>
        <td class="text-center font-mono font-bold text-indigo-300 text-xs py-3 px-2">${esc(row.accountCode) || '-'}</td>
        <td class="text-center py-3 px-2">${typeBadge}</td>
        <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3 px-2">
          <div class="flex items-center justify-center gap-2">
            <button onclick="printInvoice('${escAttr(row.uniqueId)}')" class="p-1 text-emerald-400 hover:text-emerald-300 transition" title="Print Receipt"><i class="fa-solid fa-print"></i></button>
            ${isPending
              ? '<span class="text-[10px] text-amber-400 font-bold italic">Waiting</span>'
              : `<button onclick="editIncomeEntry('${escAttr(row.uniqueId)}')" class="p-1 text-indigo-400 hover:text-indigo-300 transition ${lockClass}" title="Edit ${lockTitle}" ${disabledAttr}><i class="fa-solid fa-pen-to-square"></i></button>
                 <button onclick="deleteIncomeEntry('${escAttr(row.uniqueId)}')" class="p-1 text-rose-400 hover:text-rose-300 transition ${lockClass}" title="Delete ${lockTitle}" ${disabledAttr}><i class="fa-solid fa-trash"></i></button>`
            }
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'inc-pagination-info',
      prevId: 'inc-btn-prev',
      nextId: 'inc-btn-next',
      page: incomePage,
      limit: incomeLimit,
      totalRows: incomeTotalRows
    });
  }
}

function changePageIncome(dir) {
  const totalPages = Math.ceil(incomeTotalRows / incomeLimit) || 1;
  const newPage = incomePage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    incomePage = newPage;
    loadIncomeData(false, false);
  }
}

// ------------------------------------------------------------------------------
// 📊 2B. INTEGRATED MAIN INCOME REPORTS (Income Detail, Income Summary, Income Student)
// ------------------------------------------------------------------------------

function syncIncomeReportSubTabsUi() {
  const tabs = ['detail', 'summary', 'student'];
  tabs.forEach((key) => {
    const btn = document.getElementById(`inc-rep-tab-${key}`);
    if (!btn) return;
    const isActive = incRepActiveTab === key;
    btn.className = `inc-rep-sub-tab w-full px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center whitespace-nowrap ${
      isActive
        ? 'bg-sky-500/10 text-white shadow-sm'
        : 'text-slate-400 hover:text-white hover:bg-slate-800/30'
    }`;
    btn.style.border = isActive ? '1.5px solid #38bdf8' : 'none';
    btn.style.gap = '8px';
  });

  const gradeWrap = document.getElementById('inc-rep-grade-wrap');
  if (gradeWrap) {
    gradeWrap.classList.toggle('hidden', !(isIncomeReportsActive() && incRepActiveTab === 'detail'));
  }
}

function toggleIncomeReportsMode(forceState) {
  const ledgerWrap = document.getElementById('inc-ledger-view-wrap');
  const repWrap = document.getElementById('inc-reports-view-wrap');
  const btn = document.getElementById('inc-btn-reports');
  if (!ledgerWrap || !repWrap) return;

  const nextActive = typeof forceState === 'boolean' ? forceState : repWrap.classList.contains('hidden');

  ledgerWrap.classList.toggle('hidden', nextActive);
  repWrap.classList.toggle('hidden', !nextActive);
  if (btn) btn.classList.toggle('is-active', nextActive);

  syncIncomeReportSubTabsUi();

  if (nextActive) {
    loadIncomeReportTab(false);
  }
}

function switchIncomeReportTab(tabKey) {
  incRepActiveTab = ['detail', 'summary', 'student'].includes(tabKey) ? tabKey : 'detail';
  incRepPage = 1;
  syncIncomeReportSubTabsUi();
  loadIncomeReportTab(false);
}

function onIncomeReportGradeChange() {
  incRepPage = 1;
  loadIncomeReportTab(false);
}

function changeIncomeReportPage(dir) {
  const totalPages = Math.max(1, Math.ceil(incRepTotalRows / incRepLimit));
  const nextPage = incRepPage + dir;
  if (nextPage >= 1 && nextPage <= totalPages) {
    incRepPage = nextPage;
    loadIncomeReportTab(false);
  }
}

async function loadIncomeReportTab(forceRefresh = false) {
  const box = document.getElementById('inc-rep-content-container');
  if (!box) return;

  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  box.innerHTML = '<div class="text-center py-12 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin" style="margin-right:8px;"></i>Report ပြုစုနေပါသည်...</div>';
  if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

  try {
    const selectedFy = ensureIncomeFyFilterDropdown();
    const searchVal = (document.getElementById('income-search')?.value || '').trim();
    const dateFrom = document.getElementById('income-date-from')?.value || '';
    const dateTo = document.getElementById('income-date-to')?.value || '';

    if (incRepActiveTab === 'detail') {
      const gradeVal = document.getElementById('inc-rep-grade-filter')?.value || 'ALL';
      const grade = gradeVal === 'ALL' ? '' : gradeVal;

      const res = await window.callApi('getIncomeDetailReportData', {
        fy: selectedFy,
        grade,
        searchVal,
        page: incRepPage,
        limit: incRepLimit,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success) throw new Error(res?.message || 'Income Detail Report ရယူ၍ မရပါ။');
      incRepTotalRows = Number(res.totalRows || 0);
      incRepModel = { tab: 'detail', res };
      renderIncomeDetailReport(box, res);
    } else if (incRepActiveTab === 'summary') {
      const res = await window.callApi('getMonthlyIncomeReportData', {
        fy: selectedFy,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success) throw new Error(res?.message || 'Income Summary Report ရယူ၍ မရပါ။');
      incRepModel = { tab: 'summary', res };
      renderIncomeSummaryReport(box, res);
    } else if (incRepActiveTab === 'student') {
      const curAcadFy = window.Utils?.getCurrentAcademicYear ? window.Utils.getCurrentAcademicYear() : '2026-2027';
      const cleanSel = String(selectedFy || '').replace(/^FY\s*/i, '').trim();
      const startY = parseInt(String(curAcadFy).split('-')[0], 10) || 2026;
      const defaultPrev = `${startY - 1}-${startY}`;
      const compareFy = (!cleanSel || cleanSel === curAcadFy) ? defaultPrev : cleanSel;

      const res = await window.callApi('getIncomeStudentReportData', {
        fy: compareFy,
        compareFy,
        dateFrom,
        dateTo,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success) throw new Error(res?.message || 'Income Student Report ရယူ၍ မရပါ။');
      incRepModel = { tab: 'student', res };
      renderIncomeStudentReport(box, res);
    }
  } catch (err) {
    console.error('[IncomeReports] error:', err);
    incRepModel = null;
    box.innerHTML = `<div class="p-4 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs"><i class="fa-solid fa-triangle-exclamation" style="margin-right:8px;"></i>Report Error: ${esc(err.message)}</div>`;
    if (typeof window.showToast === 'function') window.showToast('ERROR', 'Report Error: ' + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

function formatReportCell(v, header, isTotal = false) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const fmtMoney = (n) => (window.Utils ? window.Utils.formatMoney(n, 0) : Number(n).toLocaleString('en-US'));
  const rawCols = /^(NO|ID|FYID|FY)$/i;
  const isRaw = rawCols.test(String(header || '').trim());

  if (typeof v === 'number' && !isRaw) {
    return `<td style="padding: 7px 12px; text-align: right;" class="font-mono whitespace-nowrap ${isTotal ? 'font-extrabold text-white' : 'text-slate-200'}">${esc(fmtMoney(v))}</td>`;
  }
  return `<td style="padding: 7px 12px;" class="whitespace-nowrap ${isTotal ? 'font-extrabold text-white' : 'text-slate-300'}">${esc(v)}</td>`;
}

function renderMatrixSectionHtml(title, headers, rows, totalRow) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const rawCols = /^(NO|ID|FYID|FY|STUDENT NAME|CLASS|STATUS|PROMO|JOIN DATE|TRANSFER MONTH|ACCOUNT \/ CATEGORY)$/i;

  const headHtml = (headers || []).map((h) => {
    const align = rawCols.test(String(h || '').trim()) ? 'left' : 'right';
    return `<th style="padding: 10px 12px; text-align: ${align};" class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 whitespace-nowrap">${esc(h)}</th>`;
  }).join('');

  const bodyHtml = (rows || []).map((r) => {
    const arr = Array.isArray(r) ? r : Object.values(r);
    return `<tr class="border-t border-slate-800/70 hover:bg-slate-800/30">${arr.map((v, i) => formatReportCell(v, headers[i], false)).join('')}</tr>`;
  }).join('') || `<tr><td colspan="${Math.max(1, (headers || []).length)}" style="padding: 24px 12px; text-align: center;" class="text-slate-500">ဒေတာ မရှိပါ။</td></tr>`;

  let footHtml = '';
  if (totalRow) {
    const arr = Array.isArray(totalRow) ? totalRow : Object.values(totalRow);
    footHtml = `<tfoot><tr class="border-t-2 border-slate-600 bg-[#0e172a]">${arr.map((v, i) => formatReportCell(v, headers[i], true)).join('')}</tr></tfoot>`;
  }

  return `
    <div style="margin-bottom: 20px;">
      ${title ? `<h4 class="text-xs font-black uppercase tracking-wider text-sky-300" style="margin-bottom: 8px;">${esc(title)}</h4>` : ''}
      <div class="overflow-x-auto rounded-xl border border-slate-800">
        <table class="w-full text-xs">
          <thead class="bg-[#0e172a]"><tr>${headHtml}</tr></thead>
          <tbody>${bodyHtml}</tbody>
          ${footHtml}
        </table>
      </div>
    </div>
  `;
}

function renderIncomeDetailReport(box, res) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const page = Number(res.page || 1);
  const limit = Number(res.limit || incRepLimit);
  const total = Number(res.totalRows || 0);
  const pages = Math.max(1, Math.ceil(total / limit));

  box.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <h3 class="text-sm font-black text-white flex items-center">
          <i class="fa-solid fa-table-cells text-sky-400" style="margin-right: 8px;"></i>
          Income Detail (InDetail) — ${esc(res.fy || '')}
        </h3>
        <span class="text-xs font-mono text-slate-400">စုစုပေါင်း ${esc(total)} ဦး · စာမျက်နှာ ${page}/${pages}</span>
      </div>

      ${renderMatrixSectionHtml('', res.headers || [], res.data || [], res.grandTotalRow || null)}

      <div class="flex items-center justify-between text-xs text-slate-400 pt-1">
        <span>Showing ${total === 0 ? 0 : ((page - 1) * limit + 1)} to ${Math.min(page * limit, total)} of ${total} students</span>
        <div class="flex" style="gap: 8px;">
          <button type="button" onclick="changeIncomeReportPage(-1)" class="g-act-btn border border-slate-800" ${page <= 1 ? 'disabled style="opacity:0.35;pointer-events:none;"' : ''}>
            <i class="fa-solid fa-chevron-left text-[10px]" style="margin-right: 4px;"></i> Previous
          </button>
          <button type="button" onclick="changeIncomeReportPage(1)" class="g-act-btn border border-slate-800" ${page >= pages ? 'disabled style="opacity:0.35;pointer-events:none;"' : ''}>
            Next <i class="fa-solid fa-chevron-right text-[10px]" style="margin-left: 4px;"></i>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderIncomeSummaryReport(box, res) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const t1 = res.table1 || {};
  const t2 = res.table2 || {};

  box.innerHTML = `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <h3 class="text-sm font-black text-white flex items-center">
          <i class="fa-solid fa-chart-pie text-purple-400" style="margin-right: 8px;"></i>
          Income Summary (InRep) — ${esc(res.fy || '')}
        </h3>
      </div>

      ${renderMatrixSectionHtml('1. Account (Sub-Category) အလိုက် လစဉ်ဝင်ငွေ', t1.headers || [], t1.data || [], t1.totalRow || null)}
      ${renderMatrixSectionHtml('2. Student Category အလိုက် လစဉ်ဝင်ငွေ', t2.headers || [], t2.data || [], t2.totalRow || null)}
    </div>
  `;
}

function renderIncomeStudentReport(box, res) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const fmtMoney = (n) => {
    const v = Number(n || 0);
    return v === 0 ? '-' : (window.Utils ? window.Utils.formatMoney(v, 0) : v.toLocaleString('en-US'));
  };
  const fmtTot = (n) => (window.Utils ? window.Utils.formatMoney(Number(n || 0), 0) : Number(n || 0).toLocaleString('en-US'));

  const comp = res.comparison || {};
  const selFy = comp.dropdownFy || '';
  const curFy = comp.currentFy || '';
  const rows = comp.rows || [];
  const totSel = comp.totals?.selected || {};
  const totCur = comp.totals?.current || {};

  const t1Body = rows.map((r) => {
    const s = r.selected || {};
    const c = r.current || {};
    return `
      <tr class="hover:bg-slate-800/30 text-slate-300">
        <td class="text-center font-mono text-slate-500">${r.no}</td>
        <td class="font-bold text-slate-100 whitespace-nowrap">${esc(r.className)}</td>
        <td class="text-right font-mono">${fmtMoney(s.act_b)}</td>
        <td class="text-right font-mono">${fmtMoney(s.act_sb)}</td>
        <td class="text-right font-mono">${fmtMoney(s.act_ds)}</td>
        <td class="text-right font-mono font-bold text-emerald-400">${fmtMoney(s.act_cat_tot)}</td>
        <td class="text-right font-mono text-slate-400">${fmtMoney(s.inact_b)}</td>
        <td class="text-right font-mono text-slate-400">${fmtMoney(s.inact_sb)}</td>
        <td class="text-right font-mono text-slate-400">${fmtMoney(s.inact_ds)}</td>
        <td class="text-right font-mono font-bold text-rose-400">${fmtMoney(s.inact_cat_tot)}</td>
        <td class="text-right font-mono rep-cell-cur">${fmtMoney(c.act_b)}</td>
        <td class="text-right font-mono rep-cell-cur">${fmtMoney(c.act_sb)}</td>
        <td class="text-right font-mono rep-cell-cur">${fmtMoney(c.act_ds)}</td>
        <td class="text-right font-mono font-bold text-emerald-300 rep-cell-cur">${fmtMoney(c.act_cat_tot)}</td>
        <td class="text-right font-mono text-slate-400 rep-cell-cur">${fmtMoney(c.inact_b)}</td>
        <td class="text-right font-mono text-slate-400 rep-cell-cur">${fmtMoney(c.inact_sb)}</td>
        <td class="text-right font-mono text-slate-400 rep-cell-cur">${fmtMoney(c.inact_ds)}</td>
        <td class="text-right font-mono font-bold text-rose-300 rep-cell-cur">${fmtMoney(c.inact_cat_tot)}</td>
      </tr>
    `;
  }).join('');

  const t2Body = rows.map((r) => {
    const s = r.selected || {};
    const c = r.current || {};
    return `
      <tr class="hover:bg-slate-800/30 text-slate-300">
        <td class="text-center font-mono text-slate-500">${r.no}</td>
        <td class="font-bold text-slate-100 whitespace-nowrap">${esc(r.className)}</td>
        <td class="text-right font-mono">${fmtMoney(s.act_m)}</td>
        <td class="text-right font-mono">${fmtMoney(s.act_f)}</td>
        <td class="text-right font-mono font-bold text-emerald-400">${fmtMoney(s.act_gen_tot)}</td>
        <td class="text-right font-mono text-slate-400">${fmtMoney(s.inact_m)}</td>
        <td class="text-right font-mono text-slate-400">${fmtMoney(s.inact_f)}</td>
        <td class="text-right font-mono font-bold text-rose-400">${fmtMoney(s.inact_gen_tot)}</td>
        <td class="text-right font-mono rep-cell-cur">${fmtMoney(c.act_m)}</td>
        <td class="text-right font-mono rep-cell-cur">${fmtMoney(c.act_f)}</td>
        <td class="text-right font-mono font-bold text-emerald-300 rep-cell-cur">${fmtMoney(c.act_gen_tot)}</td>
        <td class="text-right font-mono text-slate-400 rep-cell-cur">${fmtMoney(c.inact_m)}</td>
        <td class="text-right font-mono text-slate-400 rep-cell-cur">${fmtMoney(c.inact_f)}</td>
        <td class="text-right font-mono font-bold text-rose-300 rep-cell-cur">${fmtMoney(c.inact_gen_tot)}</td>
      </tr>
    `;
  }).join('');

  box.innerHTML = `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <h3 class="text-sm font-black text-white flex items-center">
          <i class="fa-solid fa-users-rectangle text-amber-400" style="margin-right: 8px;"></i>
          Income Student Comparison Report (MMK)
        </h3>
        <span class="text-xs font-mono font-bold text-sky-300">
          FY ${esc(selFy)} vs FY ${esc(curFy)}
        </span>
      </div>

      <!-- TABLE 1: BY CATEGORY (MMK) -->
      <div class="space-y-2">
        <h4 class="text-xs font-black uppercase tracking-wider text-sky-300">
          1. Student Income by Category (Active &amp; Inactive — MMK)
        </h4>
        <div class="overflow-x-auto rounded-xl border border-slate-800">
          <table class="w-full stu-rep-table border-collapse min-w-[1300px]">
            <thead>
              <tr>
                <th rowspan="3" class="w-10">NO</th>
                <th rowspan="3" class="rep-col-left min-w-[120px]">CLASS</th>
                <th colspan="8" class="rep-fy-sel">FY ${esc(selFy)} (MMK)</th>
                <th colspan="8" class="rep-fy-cur">FY ${esc(curFy)} (MMK)</th>
              </tr>
              <tr>
                <th colspan="4" class="rep-sub-act">Active Students Income</th>
                <th colspan="4" class="rep-sub-inact">Inactive / Transfer Income</th>
                <th colspan="4" class="rep-sub-act">Active Students Income</th>
                <th colspan="4" class="rep-sub-inact">Inactive / Transfer Income</th>
              </tr>
              <tr>
                <th>Boarder</th><th>Semi</th><th>Day</th><th class="text-emerald-300">Total</th>
                <th>Boarder</th><th>Semi</th><th>Day</th><th class="text-rose-300">Total</th>
                <th>Boarder</th><th>Semi</th><th>Day</th><th class="text-emerald-300">Total</th>
                <th>Boarder</th><th>Semi</th><th>Day</th><th class="text-rose-300">Total</th>
              </tr>
            </thead>
            <tbody>${t1Body}</tbody>
            <tfoot>
              <tr>
                <td colspan="2" class="text-white">Total (MMK)</td>
                <td class="text-right font-mono">${fmtTot(totSel.act_b)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.act_sb)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.act_ds)}</td>
                <td class="text-right font-mono text-emerald-400">${fmtTot(totSel.act_cat_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.inact_b)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.inact_sb)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.inact_ds)}</td>
                <td class="text-right font-mono text-rose-400">${fmtTot(totSel.inact_cat_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.act_b)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.act_sb)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.act_ds)}</td>
                <td class="text-right font-mono text-emerald-300">${fmtTot(totCur.act_cat_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.inact_b)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.inact_sb)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.inact_ds)}</td>
                <td class="text-right font-mono text-rose-300">${fmtTot(totCur.inact_cat_tot)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <!-- TABLE 2: BY GENDER (MMK) -->
      <div class="space-y-2">
        <h4 class="text-xs font-black uppercase tracking-wider text-indigo-300">
          2. Student Income by Gender (Active &amp; Inactive — MMK)
        </h4>
        <div class="overflow-x-auto rounded-xl border border-slate-800">
          <table class="w-full stu-rep-table border-collapse min-w-[1050px]">
            <thead>
              <tr>
                <th rowspan="3" class="w-10">NO</th>
                <th rowspan="3" class="rep-col-left min-w-[120px]">CLASS</th>
                <th colspan="6" class="rep-fy-sel">FY ${esc(selFy)} (MMK)</th>
                <th colspan="6" class="rep-fy-cur">FY ${esc(curFy)} (MMK)</th>
              </tr>
              <tr>
                <th colspan="3" class="rep-sub-act">Active Students Income</th>
                <th colspan="3" class="rep-sub-inact">Inactive / Transfer Income</th>
                <th colspan="3" class="rep-sub-act">Active Students Income</th>
                <th colspan="3" class="rep-sub-inact">Inactive / Transfer Income</th>
              </tr>
              <tr>
                <th>Male</th><th>Female</th><th class="text-emerald-300">Total</th>
                <th>Male</th><th>Female</th><th class="text-rose-300">Total</th>
                <th>Male</th><th>Female</th><th class="text-emerald-300">Total</th>
                <th>Male</th><th>Female</th><th class="text-rose-300">Total</th>
              </tr>
            </thead>
            <tbody>${t2Body}</tbody>
            <tfoot>
              <tr>
                <td colspan="2" class="text-white">Total (MMK)</td>
                <td class="text-right font-mono">${fmtTot(totSel.act_m)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.act_f)}</td>
                <td class="text-right font-mono text-emerald-400">${fmtTot(totSel.act_gen_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.inact_m)}</td>
                <td class="text-right font-mono">${fmtTot(totSel.inact_f)}</td>
                <td class="text-right font-mono text-rose-400">${fmtTot(totSel.inact_gen_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.act_m)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.act_f)}</td>
                <td class="text-right font-mono text-emerald-300">${fmtTot(totCur.act_gen_tot)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.inact_m)}</td>
                <td class="text-right font-mono">${fmtTot(totCur.inact_f)}</td>
                <td class="text-right font-mono text-rose-300">${fmtTot(totCur.inact_gen_tot)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  `;
}

function exportIncomeReportCsv() {
  if (!incRepModel || !incRepModel.res) {
    if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export လုပ်ရန် Report ဒေတာ မရှိသေးပါ။');
    return;
  }

  const safe = window.Utils ? window.Utils.safeCsvCell : (v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`);
  const lines = [];
  const pushRow = (arr) => lines.push(arr.map(safe).join(','));

  if (incRepModel.tab === 'detail') {
    const r = incRepModel.res;
    if (r.headers) pushRow(r.headers);
    (r.data || []).forEach(pushRow);
    if (r.grandTotalRow) pushRow(r.grandTotalRow);
  } else if (incRepModel.tab === 'summary') {
    const r = incRepModel.res;
    const t1 = r.table1 || {};
    const t2 = r.table2 || {};
    pushRow(['INCOME SUMMARY BY SUB-CATEGORY', r.fy || '']);
    if (t1.headers) pushRow(t1.headers);
    (t1.data || []).forEach(pushRow);
    if (t1.totalRow) pushRow(t1.totalRow);
    lines.push('');
    pushRow(['INCOME SUMMARY BY CATEGORY', r.fy || '']);
    if (t2.headers) pushRow(t2.headers);
    (t2.data || []).forEach(pushRow);
    if (t2.totalRow) pushRow(t2.totalRow);
  } else if (incRepModel.tab === 'student') {
    const comp = incRepModel.res.comparison || {};
    const selFy = comp.dropdownFy || '';
    const curFy = comp.currentFy || '';
    pushRow(['INCOME STUDENT COMPARISON (BY CATEGORY - MMK)', `FY ${selFy} vs FY ${curFy}`]);
    pushRow([
      'NO', 'CLASS',
      `${selFy} Act Boarder`, `${selFy} Act Semi`, `${selFy} Act Day`, `${selFy} Act Total`,
      `${selFy} Inact Boarder`, `${selFy} Inact Semi`, `${selFy} Inact Day`, `${selFy} Inact Total`,
      `${curFy} Act Boarder`, `${curFy} Act Semi`, `${curFy} Act Day`, `${curFy} Act Total`,
      `${curFy} Inact Boarder`, `${curFy} Inact Semi`, `${curFy} Inact Day`, `${curFy} Inact Total`
    ]);
    (comp.rows || []).forEach((r) => {
      const s = r.selected || {}, c = r.current || {};
      pushRow([
        r.no, r.className,
        s.act_b, s.act_sb, s.act_ds, s.act_cat_tot,
        s.inact_b, s.inact_sb, s.inact_ds, s.inact_cat_tot,
        c.act_b, c.act_sb, c.act_ds, c.act_cat_tot,
        c.inact_b, c.inact_sb, c.inact_ds, c.inact_cat_tot
      ]);
    });
    lines.push('');
    pushRow(['INCOME STUDENT COMPARISON (BY GENDER - MMK)', `FY ${selFy} vs FY ${curFy}`]);
    pushRow([
      'NO', 'CLASS',
      `${selFy} Act Male`, `${selFy} Act Female`, `${selFy} Act Total`,
      `${selFy} Inact Male`, `${selFy} Inact Female`, `${selFy} Inact Total`,
      `${curFy} Act Male`, `${curFy} Act Female`, `${curFy} Act Total`,
      `${curFy} Inact Male`, `${curFy} Inact Female`, `${curFy} Inact Total`
    ]);
    (comp.rows || []).forEach((r) => {
      const s = r.selected || {}, c = r.current || {};
      pushRow([
        r.no, r.className,
        s.act_m, s.act_f, s.act_gen_tot, s.inact_m, s.inact_f, s.inact_gen_tot,
        c.act_m, c.act_f, c.act_gen_tot, c.inact_m, c.inact_f, c.inact_gen_tot
      ]);
    });
  }

  const todayStr = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  if (window.Utils?.downloadCsvFile) {
    window.Utils.downloadCsvFile(`income_report_${incRepModel.tab}_${todayStr}.csv`, lines.join('\n'));
  }
}

// ------------------------------------------------------------------------------
// 🎓 3. LIVE STUDENT RADAR & AUT AMOUNT PRICING ENGINE
// ------------------------------------------------------------------------------

async function preloadPromotionMatrix(forceRefresh = false) {
  try {
    if (!forceRefresh && Array.isArray(promoMatrixCache) && promoMatrixCache.length > 0) {
      return promoMatrixCache;
    }
    const res = await window.callApi('getPromotionData', { matrixOnly: true, forceRefresh: Boolean(forceRefresh) }, 'GET');
    if (res && res.success) {
      promoMatrixCache = res.data || [];
      window.promoMatrixCache = promoMatrixCache;
    }
  } catch (e) {
    console.warn("Promotion Matrix Preload Notice:", e);
  }
  return promoMatrixCache;
}

async function onStudentIdOrFYChangeIncome() {
  const mySeq = ++gIncStudentLookupSeq;
  const fyRawVal = document.getElementById('inc-fy')?.value || (window.Utils ? window.Utils.getCurrentAcademicYear() : '2026-2027');
  const fyVal = String(fyRawVal).trim().replace(/^FY\s*/i, '');
  const idVal = document.getElementById('inc-id-search')?.value.trim();

  const fyidShow = document.getElementById('inc-fyid-show');
  const fyidNameShow = document.getElementById('inc-fyidname-show');

  if (!idVal) {
    if (fyidShow) fyidShow.value = '';
    if (fyidNameShow) fyidNameShow.value = '';
    if (document.getElementById('inc-class')) document.getElementById('inc-class').value = '';
    if (document.getElementById('inc-promo')) document.getElementById('inc-promo').value = '';
    resetIncomeAmounts(0);
    return;
  }

  const idValNum = parseInt(idVal, 10);
  if (!idValNum || isNaN(idValNum) || idValNum <= 0) return;

  const fyShort = window.Utils ? window.Utils.getFyShortCode(fyVal) : '2627';
  const paddedId = String(idValNum).padStart(4, '0');
  const targetFyid = `${fyShort}-STU-${paddedId}`;
  let student = null;

  if (navigator.onLine) {
    if (fyidNameShow) fyidNameShow.value = "ကျောင်းသား စာရင်း ရှာဖွေနေပါသည်...";
    try {
      const singleRes = await window.callApi('lookupStudentById', { studentId: idValNum, fy: fyVal, forceRefresh: true }, 'GET');
      if (mySeq !== gIncStudentLookupSeq) return;
      if (singleRes && singleRes.success && singleRes.data) {
        student = { ...singleRes.data, fy: fyVal };
      }
    } catch (e) { }
  }

  if (!student) {
    if (!studentsByFyCache[fyVal]) {
      try {
        const localCached = localStorage.getItem(`golden_master_students_${fyVal}`);
        if (localCached) studentsByFyCache[fyVal] = JSON.parse(localCached);
      } catch (e) { }
    }
    const list = studentsByFyCache[fyVal] || [];
    student = list.find(s => {
      const sFy = String(s.fy || '').trim().replace(/^FY\s*/i, '');
      const sFyid = String(s.fyid || '').toLowerCase();
      const sId = parseInt(s.studentId || s.student_id || s.id, 10);
      return (!sFy || sFy === fyVal) && (sFyid === targetFyid.toLowerCase() || sId === idValNum);
    }) || null;
  }

  if (mySeq !== gIncStudentLookupSeq) return;

  if (student) {
    const actualFyid = student.fyid || targetFyid;
    const actualName = String(student.name || student.fyidName || '').replace(/^(\[[^\]]+\]\s*)+/, '').trim();

    if (fyidShow) fyidShow.value = actualFyid;
    if (fyidNameShow) fyidNameShow.value = actualName;

    const classEl = document.getElementById('inc-class');
    const catEl = document.getElementById('inc-category');
    const promoEl = document.getElementById('inc-promo');

    if (classEl) classEl.value = student.class || '';
    if (catEl && student.category) catEl.value = student.category;
    if (promoEl) promoEl.value = student.promo || 'Original price';

    await onSubCategoryOrCategoryChangeIncome();
  } else {
    if (fyidShow) fyidShow.value = targetFyid;
    if (fyidNameShow) fyidNameShow.value = "ကျောင်းသား စာရင်း ရှာမတွေ့ပါ။";
    if (document.getElementById('inc-class')) document.getElementById('inc-class').value = '';
    if (document.getElementById('inc-promo')) document.getElementById('inc-promo').value = '';
    resetIncomeAmounts(0);
  }
}

function resetIncomeAmounts(amount = 0) {
  const autAmtEl = document.getElementById('inc-autamount');
  const creditEl = document.getElementById('inc-credit');
  const debitEl = document.getElementById('inc-debit');

  if (autAmtEl) autAmtEl.value = amount;
  if (creditEl) creditEl.value = amount;
  if (debitEl) debitEl.value = 0;
}

async function onSubCategoryOrCategoryChangeIncome() {
  const fyVal = document.getElementById('inc-fy')?.value || (window.Utils ? window.Utils.getCurrentAcademicYear() : '2026-2027');
  const cleanFy = String(fyVal).trim().replace(/^FY\s*/i, '');

  const subCatEl = document.getElementById('inc-sub-category') || document.getElementById('inc-account');
  const subCategoryName = subCatEl ? subCatEl.value : 'Registration';

  const classVal = String(document.getElementById('inc-class')?.value || '').trim();
  const categoryVal = String(document.getElementById('inc-category')?.value || 'Boarder').trim();
  const promoVal = String(document.getElementById('inc-promo')?.value || 'Original price').trim();

  const autAmtEl = document.getElementById('inc-autamount');
  const creditEl = document.getElementById('inc-credit');
  const debitEl = document.getElementById('inc-debit');

  if (subCategoryName !== 'Registration' && subCategoryName !== 'Services') {
    if (autAmtEl) autAmtEl.value = 0;
    if (creditEl && (creditEl.value === '' || creditEl.value == 0)) creditEl.value = 0;
    if (debitEl && (debitEl.value === '' || debitEl.value == 0)) debitEl.value = 0;
    updateSplitAmountsIncome();
    return;
  }

  if (!Array.isArray(promoMatrixCache) || promoMatrixCache.length === 0) {
    await preloadPromotionMatrix(navigator.onLine);
  }

  let calculatedFee = 0;
  if (promoMatrixCache && Array.isArray(promoMatrixCache) && classVal) {
    const cleanClass = classVal.toLowerCase().replace(/\s+/g, '');
    const cleanCat = categoryVal.toLowerCase().replace(/\s+/g, '');

    let match = promoMatrixCache.find(r => {
      const rFy = String(r.fy || '').trim().replace(/^FY\s*/i, '');
      const rClass = String(r.class || '').trim().toLowerCase().replace(/\s+/g, '');
      const rCat = String(r.category || '').trim().toLowerCase().replace(/\s+/g, '');
      return (rFy === cleanFy) && (rClass === cleanClass) && (rCat === cleanCat);
    });

    if (!match) {
      match = promoMatrixCache.find(r => {
        const rFy = String(r.fy || '').trim().replace(/^FY\s*/i, '');
        const rClass = String(r.class || '').trim().toLowerCase().replace(/\s+/g, '');
        return (rFy === cleanFy) && (rClass === cleanClass);
      });
    }

    if (!match) {
      match = promoMatrixCache.find(r => {
        const rClass = String(r.class || '').trim().toLowerCase().replace(/\s+/g, '');
        return rClass === cleanClass;
      });
    }

    if (match) {
      if (subCategoryName === 'Registration') {
        calculatedFee = Number(match.registration || 0);
      } else if (subCategoryName === 'Services') {
        const pClean = promoVal.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (pClean.includes('proa')) calculatedFee = Number(match.proA || match.pro_a || 0);
        else if (pClean.includes('prob')) calculatedFee = Number(match.proB || match.pro_b || 0);
        else if (pClean.includes('proc')) calculatedFee = Number(match.proC || match.pro_c || 0);
        else if (pClean.includes('prod')) calculatedFee = Number(match.proD || match.pro_d || 0);
        else if (pClean.includes('proe')) calculatedFee = Number(match.proE || match.pro_e || 0);
        else if (pClean.includes('half')) calculatedFee = Number(match.halfScholar || match.half_scholar || 0);
        else if (pClean.includes('full')) calculatedFee = Number(match.fullScholar || match.full_scholar || 0);
        else calculatedFee = Number(match.originalPrice || match.original_price || 0);
      }
    }
  }

  if (autAmtEl) autAmtEl.value = calculatedFee;
  if (creditEl) creditEl.value = calculatedFee;
  if (debitEl) debitEl.value = 0;

  updateSplitAmountsIncome();
}

function toggleSplitPaymentIncome() {
  const isSplit = document.getElementById('inc-is-split')?.checked;
  const normalDiv = document.getElementById('inc-normal-payment-div');
  const splitDiv = document.getElementById('inc-split-payment-div');

  if (normalDiv) normalDiv.classList.toggle('hidden', Boolean(isSplit));
  if (splitDiv) splitDiv.classList.toggle('hidden', !Boolean(isSplit));

  if (isSplit) {
    updateSplitAmountsIncome();
  }
}

function updateSplitAmountsIncome() {
  const isSplit = document.getElementById('inc-is-split')?.checked;
  if (!isSplit) return;

  const creditEl = document.getElementById('inc-credit');
  const totalAmt = parseFloat(creditEl?.value || 0);

  const cashInput = document.getElementById('inc-cash-amount');
  const bankInput = document.getElementById('inc-bank-amount');

  if (cashInput && bankInput) {
    const cashVal = parseFloat(cashInput.value || 0);
    if (cashVal === 0 && totalAmt > 0) {
      cashInput.value = totalAmt;
      bankInput.value = 0;
    }
  }
}

// ------------------------------------------------------------------------------
// 💵 4. MODAL CONTROLS & FORM ACTIONS
// ------------------------------------------------------------------------------

async function populateDropdownsIncome(existingCategory = '', existingSubCategory = '') {
  const fySelect = document.getElementById('inc-fy');
  if (fySelect) {
    const currentFY = (typeof window.getCurrentAcademicYear === 'function') ? window.getCurrentAcademicYear() : '2026-2027';
    const startYear = parseInt(String(currentFY).split('-')[0], 10) || 2026;
    const options = [
      `${startYear - 1}-${startYear}`,
      `${startYear}-${startYear + 1}`,
      `${startYear + 1}-${startYear + 2}`
    ];
    fySelect.innerHTML = options.map(fy => `<option value="${fy}">${fy}</option>`).join('');
    fySelect.value = incomeFyFilter || currentFY;
  }

  const methodSelect = document.getElementById('inc-method');
  if (methodSelect) {
    methodSelect.innerHTML = `
      <option value="Cash" selected>Cash</option>
      <option value="Bank">Bank</option>
    `;
  }

  if (window.COAUI?.bindCoaPicker) {
    await window.COAUI.bindCoaPicker({
      bookScope: 'INCOME',
      categorySelectId: 'inc-category',
      subCategorySelectId: 'inc-sub-category',
      coaIdInputId: 'inc-coa-id',
      codeDisplayId: 'inc-account-code',
      typeDisplayId: 'inc-account-type',
      defaultCategory: existingCategory || 'Boarder',
      defaultSubCategory: existingSubCategory || 'Registration',
      onChange: async () => {
        await onSubCategoryOrCategoryChangeIncome();
      }
    });
  }
}

function bindIncomeModalLiveEvents() {
  const fyEl = document.getElementById('inc-fy');
  if (fyEl) {
    fyEl.onchange = () => {
      clearTimeout(gIncStudentLookupTimer);
      onStudentIdOrFYChangeIncome();
    };
  }

  const idSearchEl = document.getElementById('inc-id-search');
  if (idSearchEl) {
    idSearchEl.oninput = () => {
      clearTimeout(gIncStudentLookupTimer);
      gIncStudentLookupTimer = setTimeout(onStudentIdOrFYChangeIncome, 250);
    };
  }

  const classEl = document.getElementById('inc-class');
  if (classEl) classEl.onchange = onSubCategoryOrCategoryChangeIncome;

  const promoEl = document.getElementById('inc-promo');
  if (promoEl) {
    promoEl.onchange = onSubCategoryOrCategoryChangeIncome;
    promoEl.oninput = onSubCategoryOrCategoryChangeIncome;
  }
}

async function openAddModalIncome() {
  const form = document.getElementById('income-form');
  if (form) form.reset();

  const uidEl = document.getElementById('inc-uniqueId');
  if (uidEl) uidEl.value = '';

  const splitChk = document.getElementById('inc-is-split');
  if (splitChk) splitChk.checked = false;

  const today = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  const dateEl = document.getElementById('inc-date');
  if (dateEl) dateEl.value = today;

  const effDateEl = document.getElementById('inc-effdate');
  if (effDateEl) effDateEl.value = today;

  resetIncomeAmounts(0);
  await populateDropdownsIncome();
  toggleSplitPaymentIncome();
  bindIncomeModalLiveEvents();

  const titleEl = document.getElementById('inc-form-title');
  if (titleEl) titleEl.innerText = "Add Income Entry";

  document.getElementById('income-modal')?.classList.remove('hidden');
  await preloadPromotionMatrix();
}

function closeIncomeModal() {
  document.getElementById('income-modal')?.classList.add('hidden');
}

async function saveIncomeForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isIncomeSubmitting) return;
  isIncomeSubmitting = true;

  const isSplit = Boolean(document.getElementById('inc-is-split')?.checked);
  const fyidShowVal = document.getElementById('inc-fyid-show')?.value;
  const fyidNameVal = document.getElementById('inc-fyidname-show')?.value || '';

  if (
    !fyidShowVal ||
    fyidShowVal === 'Not Found' ||
    fyidShowVal.includes('ရှာမတွေ့') ||
    fyidNameVal.includes('ရှာမတွေ့')
  ) {
    isIncomeSubmitting = false;
    if (typeof window.showToast === 'function') {
      window.showToast("ERROR", "ကျောင်းသား စာရင်း ရှာမတွေ့သဖြင့် သွင်းယူ၍ မရပါ။");
    }
    return;
  }

  const cashAmount = parseFloat(document.getElementById('inc-cash-amount')?.value || 0);
  const bankAmount = parseFloat(document.getElementById('inc-bank-amount')?.value || 0);
  const debit = parseFloat(document.getElementById('inc-debit')?.value || 0);
  const credit = parseFloat(document.getElementById('inc-credit')?.value || 0);

  if (isSplit && cashAmount <= 0 && bankAmount <= 0) {
    isIncomeSubmitting = false;
    if (typeof window.showToast === 'function') {
      window.showToast("ERROR", "ခွဲပေးချေမှုအတွက် Cash Amount သို့မဟုတ် Bank Amount ထည့်သွင်းပေးပါ။");
    }
    return;
  }

  if (!isSplit && debit <= 0 && credit <= 0) {
    isIncomeSubmitting = false;
    if (typeof window.showToast === 'function') {
      window.showToast("ERROR", "ငွေပမာဏ (Credit သို့မဟုတ် Debit) အနည်းဆုံးတစ်ခု ထည့်သွင်းပေးပါ။");
    }
    return;
  }

  const uniqueId = document.getElementById('inc-uniqueId')?.value || '';
  const subCatEl = document.getElementById('inc-sub-category') || document.getElementById('inc-account');
  const subCategory = subCatEl ? subCatEl.value : 'Registration';
  const category = document.getElementById('inc-category')?.value || 'Boarder';
  const coaId = parseInt(document.getElementById('inc-coa-id')?.value || '0', 10);
  const rawCode = document.getElementById('inc-account-code')?.textContent?.trim() || '';
  const accountCode = rawCode === 'AUTO' ? '' : rawCode;
  const accountType = document.getElementById('inc-account-type')?.textContent?.trim() || 'REVENUE';
  const stuIdVal = parseInt(document.getElementById('inc-id-search')?.value, 10) || 0;

  const payload = {
    uniqueId,
    id: stuIdVal,
    studentId: stuIdVal,
    date: document.getElementById('inc-date')?.value || '',
    effDate: document.getElementById('inc-effdate')?.value || '',
    fy: document.getElementById('inc-fy')?.value || (window.Utils ? window.Utils.getCurrentAcademicYear() : '2026-2027'),
    fyid: fyidShowVal,
    fyidName: fyidNameVal,
    class: document.getElementById('inc-class')?.value || '',
    category,
    subCategory,
    sub_category: subCategory,
    autAmount: parseFloat(document.getElementById('inc-autamount')?.value || 0),
    promo: document.getElementById('inc-promo')?.value || 'Original price',
    remark: document.getElementById('inc-remark')?.value || '',
    isSplit,
    method: document.getElementById('inc-method')?.value || 'Cash',
    debit,
    credit,
    cashAmount,
    bankAmount,
    coaId,
    accountCode,
    accountType
  };

  try {
    closeIncomeModal();
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const actionName = uniqueId ? 'updateIncomeEntry' : 'saveIncomeEntry';
    const res = await window.callApi(actionName, payload);

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", res.message || "ဝင်ငွေစာရင်း သိမ်းဆည်းမှု အောင်မြင်ပါသည်။");
      // ✅ ပြင်ဆင်ရန်ကုတ် (All FY ရွေးထားပါက All FY အတိုင်း ဆက်လက်မှတ်သားထားမည်):
if (payload.fy && incomeFyFilter !== 'all') {
  incomeFyFilter = String(payload.fy).replace(/^FY\s*/i, '').trim();
  incomePage = 1;
}
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadIncomeData(true, true);
      if (isIncomeReportsActive()) await loadIncomeReportTab(true);
    } else {
      throw new Error(res?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မအောင်မြင်ပါ: " + err.message);
  } finally {
    isIncomeSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function editIncomeEntry(uniqueId) {
  const row = incomeActiveData.find(item => item.uniqueId === uniqueId);
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  document.getElementById('income-modal')?.classList.remove('hidden');

  const splitChk = document.getElementById('inc-is-split');
  if (splitChk) splitChk.checked = false;
  toggleSplitPaymentIncome();

  const uidEl = document.getElementById('inc-uniqueId');
  if (uidEl) uidEl.value = row.uniqueId || '';

  const dateEl = document.getElementById('inc-date');
  if (dateEl) dateEl.value = row.date || '';

  const effDateEl = document.getElementById('inc-effdate');
  if (effDateEl) effDateEl.value = row.effDate || '';

  const fyEl = document.getElementById('inc-fy');
  if (fyEl && row.fy) {
    const cleanRowFy = String(row.fy).replace(/^FY\s*/i, '').trim();
    fyEl.value = cleanRowFy;
  }

  const idSearchEl = document.getElementById('inc-id-search');
  if (idSearchEl) idSearchEl.value = row.studentId || row.id || '';

  await populateDropdownsIncome(row.category || '', row.subCategory || row.sub_category || row.accountName || '');
  bindIncomeModalLiveEvents();
  await onStudentIdOrFYChangeIncome();

  const classEl = document.getElementById('inc-class');
  if (classEl && row.class) classEl.value = row.class;

  const promoEl = document.getElementById('inc-promo');
  if (promoEl && row.promo) promoEl.value = row.promo;

  const methodEl = document.getElementById('inc-method');
  if (methodEl) methodEl.value = row.method || 'Cash';

  const debitEl = document.getElementById('inc-debit');
  if (debitEl) debitEl.value = row.debit || 0;

  const creditEl = document.getElementById('inc-credit');
  if (creditEl) creditEl.value = row.credit || 0;

  const autAmtEl = document.getElementById('inc-autamount');
  if (autAmtEl) autAmtEl.value = row.autAmount || 0;

  const remarkEl = document.getElementById('inc-remark');
  if (remarkEl) remarkEl.value = row.remark || '';

  const titleEl = document.getElementById('inc-form-title');
  if (titleEl) titleEl.innerText = "Edit Income Entry";
}

async function deleteIncomeEntry(uniqueId) {
  if (!confirm("ဤ ဝင်ငွေမှတ်တမ်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။\n(ခွဲပေးချေမှုဖြစ်ပါက သက်ဆိုင်သော စာရင်းများပါ အတူတကွ ဖျက်သိမ်းသွားမည် ဖြစ်ပါသည်။)")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteIncomeEntry', { uniqueId });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "ဝင်ငွေစာရင်း ဖျက်သိမ်းခြင်း အောင်မြင်ပါသည်။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadIncomeData(true, true);
      if (isIncomeReportsActive()) await loadIncomeReportTab(true);
    } else {
      throw new Error(res?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဖျက်သိမ်းမှု အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

// ------------------------------------------------------------------------------
// 🖨️ 5. SMART EXECUTIVE DUAL-A5 RECEIPT PRINTER
// ------------------------------------------------------------------------------

function printInvoice(uniqueId) {
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  let row = incomeActiveData.find(item => item.uniqueId === uniqueId || item.uniqueid === uniqueId);

  if (!row && window.OfflineSync) {
    const queue = window.OfflineSync.getQueue();
    const qItem = queue.find(item => item.id === uniqueId || item.payload?.uniqueId === uniqueId);
    if (qItem) row = { ...qItem.payload, uniqueId: qItem.id };
  }

  if (!row && window.caActiveData && Array.isArray(window.caActiveData)) {
    row = window.caActiveData.find(item => item.uniqueId === uniqueId || item.uniqueid === uniqueId);
  }

  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ပြေစာ ထုတ်ယူရန် အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  // Group split-payment siblings (Cash + Bank) onto one clean receipt if present
  const uidStr = String(row.uniqueId || row.uniqueid || '');
  let receiptRows = [row];
  if (/_(CASH|BANK)$/i.test(uidStr) && Array.isArray(incomeActiveData)) {
    const baseUid = uidStr.replace(/_(CASH|BANK)$/i, '');
    const siblings = incomeActiveData.filter(item => {
      const u = String(item.uniqueId || item.uniqueid || '');
      return u === `${baseUid}_CASH` || u === `${baseUid}_BANK`;
    });
    if (siblings.length > 1) {
      receiptRows = siblings;
    }
  }

  const rawFullName = String(row.fyidName || row.name || '').trim();
  const studentName = rawFullName.replace(/^(\[.*?\]|\d{4}-STU-\d+\s*-\s*)/i, '').trim() || rawFullName || '-';

  let displayMonth = String(row.my || '-').trim();
  if (/^[A-Za-z]{3}-\d{2}$/.test(displayMonth)) {
    const mParts = displayMonth.split('-');
    displayMonth = `${mParts[0]}-20${mParts[1]}`;
  }

  let formattedDate = row.date || row.effDate || '';
  if (formattedDate && formattedDate.includes('-')) {
    const p = formattedDate.split('-');
    if (p.length === 3 && p[0].length === 4) formattedDate = `${p[2]}-${p[1]}-${p[0]}`;
  }

  const vrList = receiptRows.map(r => r.vrNo).filter(Boolean);
  const officialVrNo = vrList.length > 0 ? Array.from(new Set(vrList)).join(' / ') : '-';

  let netTotal = 0;
  let hasRefund = false;
  const lineRowsHtml = receiptRows.map((item) => {
    const isRef = Number(item.debit || 0) > 0;
    const amt = isRef ? -Number(item.debit || 0) : Number(item.credit || 0);
    if (isRef) hasRefund = true;
    netTotal += amt;
    const baseDesc = item.subCategory || item.sub_category || item.accountName || item.category || 'Services';
    const desc = isRef ? `${baseDesc} (Refund)` : baseDesc;
    const amtStr = `${Number(amt).toLocaleString('en-US')} MMK`;
    return `
      <tr>
        <td style="text-align: left !important; font-weight: 600 !important;">${esc(desc)}</td>
        <td style="text-align: center !important;">${esc(displayMonth)}</td>
        <td style="text-align: center !important;">${esc(item.method || '-')}</td>
        <td style="text-align: right !important; font-family: ui-monospace, monospace !important; font-weight: 700 !important; white-space: nowrap !important;">${amtStr}</td>
      </tr>
    `;
  }).join('');

  const formattedTotal = `${Number(netTotal).toLocaleString('en-US')} MMK`;
  const cleanRemark = String(row.remark || '').replace(/^\[Split - (Cash|Bank)\]\s*/i, '').trim() || '-';
  const printedAt = window.Utils?.getMMTFullDateTimeString ? window.Utils.getMMTFullDateTimeString() : new Date().toLocaleString();

  const copies = ['received', 'customer'];
  copies.forEach(copy => {
    const setById = (suffix, text) => {
      const el = document.getElementById(`print-${copy}-${suffix}`);
      if (el) el.textContent = text;
    };

    setById('name', studentName);
    setById('date', formattedDate || '-');
    setById('fy', row.fy || '-');
    setById('class', row.class || '-');
    setById('category', row.category || '-');
    setById('id', row.fyid || row.studentId || row.id || '-');
    setById('vrno', officialVrNo);
    setById('total', formattedTotal);
    setById('remark', cleanRemark);
    setById('printed-at', `Printed: ${printedAt}`);

    const statusEl = document.getElementById(`print-${copy}-status`);
    if (statusEl) {
      statusEl.textContent = hasRefund && netTotal <= 0 ? 'REFUND' : 'PAID';
      statusEl.classList.toggle('is-refund', hasRefund && netTotal <= 0);
    }

    const bodyEl = document.getElementById(`print-${copy}-table-body`);
    if (bodyEl) {
      bodyEl.innerHTML = lineRowsHtml;
    }
  });

  document.body.classList.remove('print-mode-payslip');
  document.body.classList.add('print-mode-invoice');

  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.classList.remove('print-mode-invoice');
    }, 500);
  }, 100);
}

// 🚀 On-Demand Chunked Full CSV Exporter
async function exportToCSVIncome() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const selectedFy = ensureIncomeFyFilterDropdown();
    const searchVal = (document.getElementById('income-search')?.value || '').trim();
    const dateFrom = document.getElementById('income-date-from')?.value || '';
    const dateTo = document.getElementById('income-date-to')?.value || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getIncomeData', {
        fy: selectedFy,
        page,
        limit: chunkSize,
        isExport: true,
        searchVal,
        dateFrom,
        dateTo,
        forceRefresh: true
      });

      if (!res || !res.success) throw new Error(res?.message || "CSV Export ဒေတာ ရယူ၍ မရပါ။");
      const batch = res.data || [];
      if (page === 1) totalRows = res.totalRows || batch.length;
      allExportRows = allExportRows.concat(batch);
      if (batch.length < chunkSize || allExportRows.length >= totalRows) break;
      page++;
    }

    if (allExportRows.length === 0) {
      if (typeof window.showToast === 'function') window.showToast("ERROR", "ထုတ်ယူရန် မည်သည့် စာရင်းမျှ မရှိပါ။");
      return;
    }

    const safe = window.Utils ? window.Utils.safeCsvCell : (s => `"${String(s || '').replace(/"/g, '""')}"`);
    let csv = "NO,EFFECT DATE,DATE,FY,ID,FYID,FYID NAME,CLASS,CATEGORY,SUB CATEGORY,METHOD,DEBIT,CREDIT,AUT AMOUNT,PROMO,MY,VR NO,REMARK,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n";

    allExportRows.forEach((r, idx) => {
      csv += `${idx + 1},` +
        `${safe(r.effDate || '')},` +
        `${safe(r.date || '')},` +
        `${safe(r.fy || '')},` +
        `${safe(r.studentId || r.id || '')},` +
        `${safe(r.fyid || '')},` +
        `${safe(r.fyidName || '')},` +
        `${safe(r.class || '')},` +
        `${safe(r.category || '')},` +
        `${safe(r.subCategory || r.sub_category || r.accountName || '')},` +
        `${safe(r.method || '')},` +
        `${r.debit || 0},` +
        `${r.credit || 0},` +
        `${r.autAmount || 0},` +
        `${safe(r.promo || '')},` +
        `${safe(r.my || '')},` +
        `${safe(r.vrNo || '')},` +
        `${safe(r.remark || '')},` +
        `${safe(r.accountCode || '')},` +
        `${safe(r.accountType || '')},` +
        `${safe(r.uniqueId || '')}\n`;
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`income_book_${window.Utils.getMMTDateString()}.csv`, csv);
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "CSV Export အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

// ------------------------------------------------------------------------------
// 🌐 GLOBAL EXPORTS
// ------------------------------------------------------------------------------

window.loadIncomeData = loadIncomeData;
window.renderStatsIncome = renderStatsIncome;
window.renderTableIncome = renderTableIncome;
window.changePageIncome = changePageIncome;
window.onSearchInputIncome = onSearchInputIncome;
window.clearDateFilterIncome = clearDateFilterIncome;
window.setQuickDateIncome = setQuickDateIncome;
window.toggleCustomDatePopoverIncome = toggleCustomDatePopoverIncome;
window.onCustomDateChangeIncome = onCustomDateChangeIncome;
window.ensureIncomeFyFilterDropdown = ensureIncomeFyFilterDropdown;
window.onFyFilterChangeIncome = onFyFilterChangeIncome;

window.onStudentIdOrFYChangeIncome = onStudentIdOrFYChangeIncome;
window.onSubCategoryOrCategoryChangeIncome = onSubCategoryOrCategoryChangeIncome;
window.onAccountNameOrCategoryChangeIncome = onSubCategoryOrCategoryChangeIncome;
window.toggleSplitPaymentIncome = toggleSplitPaymentIncome;
window.updateSplitAmountsIncome = updateSplitAmountsIncome;

window.openAddModalIncome = openAddModalIncome;
window.closeIncomeModal = closeIncomeModal;
window.saveIncomeForm = saveIncomeForm;
window.editIncomeEntry = editIncomeEntry;
window.deleteIncomeEntry = deleteIncomeEntry;
window.printInvoice = printInvoice;
window.exportToCSVIncome = exportToCSVIncome;
window.preloadPromotionMatrix = preloadPromotionMatrix;

// Integrated Reports Exports
window.isIncomeReportsActive = isIncomeReportsActive;
window.toggleIncomeReportsMode = toggleIncomeReportsMode;
window.switchIncomeReportTab = switchIncomeReportTab;
window.loadIncomeReportTab = loadIncomeReportTab;
window.onIncomeReportGradeChange = onIncomeReportGradeChange;
window.changeIncomeReportPage = changeIncomeReportPage;
window.exportIncomeReportCsv = exportIncomeReportCsv;
