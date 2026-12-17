/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - HR PAYROLL MODULE (V2.0 QUOTA-SHIELD & COA)
 * File: js/modules/payroll.js (Location: frontend/js/modules/payroll.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend `src/modules/payroll.js`.
 *   Powers `views/hr.html`.
 *
 * 💡 Features:
 *   - True Server-Side 20-Row Pagination (`limit: 20` saves 99% D1 Read Quota)
 *   - Dynamic COA Combobox Integration (`COAUI.bindCoaPicker` + Auto Account Code/Type)
 *   - Live Staff Directory Auto-Lookup & Calculation (Full-Time vs Part-Time)
 *   - Accrued Bonus & Fund Liabilities Tracking & Payout Safeguards
 *   - Non-Staff Routing (Bank Interest, Other, Transfer with Staff ID 'Normal')
 *   - A4 Dual-Copy Payslip Print Engine (Employee Copy & Office Copy with Cut-Line)
 *   - Display No Formula `(page - 1) * limit + idx + 1` (Zero `no` rewrites on delete)
 *   - On-Demand Chunked CSV Export (`isExport: true`, max 5,000 rows per chunk)
 * ==============================================================================
 */

var gHrPayrollData = [];
var gHrPayrollPage = 1;
var gHrPayrollLimit = 20;
var gHrPayrollTotalRows = 0;
var gHrPayrollStats = { totalIncome: 0, totalExpense: 0, balance: 0 };
var gHrPayrollFyFilter = '';
var searchTimeoutPayroll = null;
var isHrPayrollSubmitting = false;

var gHrStaffFT = []; // Full-Time Staff Cache
var gHrStaffPT = []; // Part-Time Staff Cache

function updateHrKpiLabels() {
  if (window.UI?.updateKpiLabels) {
    window.UI.updateKpiLabels({
      'hr-pay-total-income': 'TOTAL INCOME (MMK)',
      'hr-pay-total-expense': 'TOTAL EXPENSE (MMK)',
      'hr-pay-balance': 'TOTAL BALANCES (MMK)'
    });
  }
}

function adjustHrKpiFontSizes() {
  if (window.UI?.adjustKpiFontSizes) {
    window.UI.adjustKpiFontSizes(['hr-pay-total-income', 'hr-pay-total-expense', 'hr-pay-balance', 'hr-pay-entries-count'], 24, 12);
  }
}
window.addEventListener('resize', adjustHrKpiFontSizes);

function setQuickDateHrPayroll(mode) {
  if (window.UI?.applyQuickDateFilter) {
    window.UI.applyQuickDateFilter('hr', 'hr-date-from', 'hr-date-to', 'hr-custom-date-popover', mode, () => {
      gHrPayrollPage = 1;
      loadHrPayrollData(true, false);
    });
  }
}

function toggleCustomDatePopoverHrPayroll(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const pop = document.getElementById('hr-custom-date-popover');
  if (!pop) return;
  pop.style.display = (pop.style.display === 'flex') ? 'none' : 'flex';
}

function onCustomDateChangeHrPayroll() {
  if (window.UI?.updateQuickDateCustomState) {
    window.UI.updateQuickDateCustomState('hr', 'hr-date-from', 'hr-date-to');
  }
  gHrPayrollPage = 1;
  loadHrPayrollData(true, false);
}

function clearDateFilterHrPayroll() {
  setQuickDateHrPayroll('all');
}

function onSearchInputHrPayroll() {
  if (searchTimeoutPayroll) clearTimeout(searchTimeoutPayroll);
  searchTimeoutPayroll = setTimeout(() => {
    gHrPayrollPage = 1;
    loadHrPayrollData(true, false);
  }, 350);
}

function ensureHrFyFilterDropdown() {
  if (window.UI?.populateFyFilterSelect) {
    gHrPayrollFyFilter = window.UI.populateFyFilterSelect('hr-filter-fy', gHrPayrollFyFilter, false);
  }
  return gHrPayrollFyFilter;
}

function onFyFilterChangeHrPayroll() {
  const select = document.getElementById('hr-filter-fy');
  if (select && select.value) {
    gHrPayrollFyFilter = select.value;
    gHrPayrollPage = 1;
    loadHrPayrollData(false, false);
  }
}

// ------------------------------------------------------------------------------
// 🚀 1. LOAD PAYROLL DATA (SERVER-SIDE 20-ROW PAGINATION)
// ------------------------------------------------------------------------------

async function loadHrPayrollData(isSilent = false, forceRefresh = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  try {
    const selectedFy = ensureHrFyFilterDropdown();
    const searchVal = (document.getElementById('hr-payroll-search')?.value || '').trim();
    const dateFrom = document.getElementById('hr-date-from')?.value || '';
    const dateTo = document.getElementById('hr-date-to')?.value || '';

    const reqPayload = {
      bookName: 'HR Payroll Exp Book',
      fy: selectedFy,
      page: gHrPayrollPage,
      limit: gHrPayrollLimit,
      searchVal,
      dateFrom,
      dateTo,
      forceRefresh: Boolean(forceRefresh)
    };

    const cacheKey = `getExpenseData_${JSON.stringify(reqPayload)}`;
    const hasCache = !forceRefresh && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!isSilent && !hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    const res = await window.callApi('getExpenseData', reqPayload);

    if (res && res.success) {
      gHrPayrollData = res.data || [];
      window.gHrPayrollData = gHrPayrollData;
      gHrPayrollTotalRows = Number(res.totalRows ?? gHrPayrollData.length ?? 0);
      gHrPayrollStats = res.stats || { totalIncome: 0, totalExpense: 0, balance: 0 };

      renderHrPayrollStats(gHrPayrollStats);
      renderHrPayrollTable();
    } else {
      throw new Error(res?.message || "HR Payroll စာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }

    preloadStaffCacheForPayroll();
  } catch (err) {
    console.error("HR Payroll Load Error:", err);
    if (!isSilent && typeof window.showToast === 'function') {
      window.showToast("ERROR", "HR Payroll စာရင်း အချက်အလက်များ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (!isSilent && typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderHrPayrollStats(stats = {}) {
  updateHrKpiLabels();

  const elInc = document.getElementById('hr-pay-total-income');
  const elExp = document.getElementById('hr-pay-total-expense');
  const elBal = document.getElementById('hr-pay-balance');
  const elCount = document.getElementById('hr-pay-entries-count');

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(stats.totalIncome || 0) : Number(stats.totalIncome || 0).toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(stats.totalExpense || 0) : Number(stats.totalExpense || 0).toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(stats.balance || 0) : Number(stats.balance || 0).toLocaleString();
  if (elCount) elCount.textContent = (gHrPayrollTotalRows || gHrPayrollData.length || 0).toLocaleString();

  setTimeout(adjustHrKpiFontSizes, 50);
}

// ------------------------------------------------------------------------------
// 📋 2. RENDER PAYROLL TABLE ROWS
// ------------------------------------------------------------------------------

function renderHrPayrollTable() {
  const tbody = document.getElementById('hr-payroll-table-body');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (!gHrPayrollData || gHrPayrollData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="18" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော HR Payroll စာရင်း မရှိပါ။</td></tr>';
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'hr-pay-pagination-info', prevId: 'hr-pay-btn-prev', nextId: 'hr-pay-btn-next',
        page: gHrPayrollPage, limit: gHrPayrollLimit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  tbody.innerHTML = gHrPayrollData.map((item, idx) => {
    const mutation = typeof window.canUserMutateRecord === 'function'
      ? window.canUserMutateRecord(item.date)
      : { allowed: true };

    const isPolicyLocked = !mutation.allowed;
    const isLocked = Boolean(item.isLocked || isViewer || isPolicyLocked);
    const lockClass = isLocked ? "opacity-30 cursor-not-allowed pointer-events-none" : "hover:text-white";
    const lockTitle = isPolicyLocked ? mutation.reason : (item.isLocked ? "Locked (Source Book edit required)" : "");
    const disabledAttr = isLocked ? 'disabled' : '';

    const catBadge = typeof window.formatCategoryBadgeHtml === 'function'
      ? window.formatCategoryBadgeHtml(item.category)
      : esc(item.category);

    const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
      ? window.formatAccountTypeBadgeHtml(item.accountType || 'EXPENSE', '')
      : `<span class="coa-type-badge coa-type-${esc(item.accountType || 'EXPENSE')}">${esc(item.accountType || '-')}</span>`;

    const debitStr = item.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(item.debit) : Number(item.debit).toLocaleString()) : '-';
    const creditStr = item.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(item.credit) : Number(item.credit).toLocaleString()) : '-';
    const balStr = window.Utils ? window.Utils.formatCurrency2(item.balances || 0) : Number(item.balances || 0).toLocaleString();

    const unpaidBonus = Number(item.unpaidBonus ?? item.unpaid_bonus ?? 0);
    const unpaidFund = Number(item.unpaidFund ?? item.unpaid_fund ?? 0);

    const unpaidBonusHtml = unpaidBonus > 0
      ? `<span class="text-emerald-400 font-bold">${unpaidBonus.toLocaleString()}</span>`
      : (unpaidBonus < 0 ? `<span class="text-rose-400 font-bold">${unpaidBonus.toLocaleString()}</span>` : '-');

    const unpaidFundHtml = unpaidFund > 0
      ? `<span class="text-teal-400 font-bold">${unpaidFund.toLocaleString()}</span>`
      : (unpaidFund < 0 ? `<span class="text-rose-400 font-bold">${unpaidFund.toLocaleString()}</span>` : '-');

    let rawStaffId = String(item.staffId || item.staff_id || '').trim();
    if (!rawStaffId || rawStaffId === '') {
      const matchId = String(item.description || '').match(/(?:FID|PID)\s*0*(\d+)/i);
      rawStaffId = matchId ? `${matchId[0].slice(0, 3).toUpperCase()} ${matchId[1].padStart(3, '0')}` : 'Normal';
    }

    const isNormal = !rawStaffId || rawStaffId === 'Normal' || ['Bank Interest', 'Other', 'Opening', 'Closing', 'Transfer'].includes(item.category);
    const staffIdHtml = isNormal
      ? '<span class="font-mono text-slate-500 font-semibold">Normal</span>'
      : `<span class="font-mono font-bold text-amber-300">${esc(rawStaffId)}</span>`;

    const displayNo = (gHrPayrollPage - 1) * gHrPayrollLimit + idx + 1;

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300 border-b border-slate-800/40 text-xs">
        <td class="text-center font-mono font-semibold text-slate-500 py-3 px-2">${displayNo}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(item.date) || '-'}</td>
        <td class="py-3 px-2">${catBadge}</td>
        <td class="font-semibold text-slate-200 py-3 px-2">${esc(item.subCategory || item.sub_category) || '-'}</td>
        <td class="text-center py-3 px-2">${staffIdHtml}</td>
        <td class="font-bold text-slate-100 max-w-sm truncate py-3 px-2" title="${esc(item.description)}">${esc(item.description) || '-'}</td>
        <td class="font-semibold py-3 px-2">${esc(item.method) || '-'}</td>
        <td class="text-right text-emerald-400 font-mono font-bold py-3 px-2">${debitStr}</td>
        <td class="text-right text-rose-400 font-mono font-bold py-3 px-2">${creditStr}</td>
        <td class="text-right text-slate-400 font-mono font-bold py-3 px-2">${balStr}</td>
        <td class="text-right font-mono py-3 px-2">${unpaidBonusHtml}</td>
        <td class="text-right font-mono py-3 px-2">${unpaidFundHtml}</td>
        <td class="font-mono text-xs text-slate-400 py-3 px-2">${esc(item.vrNo || item.vr_no || '-')}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(item.my) || '-'}</td>
        <td class="font-mono text-xs font-bold text-indigo-300 py-3 px-2">${esc(item.fy) || '-'}</td>
        <td class="text-center font-mono font-bold text-indigo-300 text-xs py-3 px-2">${esc(item.accountCode) || '-'}</td>
        <td class="text-center py-3 px-2">${typeBadge}</td>
        <td class="text-center right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg py-3 px-2">
          <div class="flex items-center justify-center gap-2">
            <button onclick="printPayslip('${escAttr(item.uniqueId)}')" class="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-lg transition" title="Print Payslip"><i class="fa-solid fa-print"></i></button>
            <button onclick="editHrPayrollEntry('${escAttr(item.uniqueId)}')" class="p-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 rounded-lg transition ${lockClass}" title="Edit ${lockTitle}" ${disabledAttr}><i class="fa-solid fa-pen-to-square"></i></button>
            <button onclick="deleteHrPayrollEntry('${escAttr(item.uniqueId)}')" class="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg transition btn-delete ${lockClass}" title="Delete ${lockTitle}" ${disabledAttr}><i class="fa-solid fa-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'hr-pay-pagination-info',
      prevId: 'hr-pay-btn-prev',
      nextId: 'hr-pay-btn-next',
      page: gHrPayrollPage,
      limit: gHrPayrollLimit,
      totalRows: gHrPayrollTotalRows
    });
  }
}

function changePageHrPayroll(dir) {
  const totalPages = Math.ceil(gHrPayrollTotalRows / gHrPayrollLimit) || 1;
  const newPage = gHrPayrollPage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    gHrPayrollPage = newPage;
    loadHrPayrollData(false, false);
  }
}

// ------------------------------------------------------------------------------
// 👨‍🏫 3. STAFF LIVE LOOKUP & SALARY AUTO-CALCULATION
// ------------------------------------------------------------------------------

async function preloadStaffCacheForPayroll() {
  if (gHrStaffFT.length > 0 && gHrStaffPT.length > 0) return;

  try {
    const [resFT, resPT] = await Promise.all([
      window.callApi('getStaffData', { category: 'Full Time', page: 1, limit: 500, forceRefresh: false }, 'GET'),
      window.callApi('getStaffData', { category: 'Part Time', page: 1, limit: 500, forceRefresh: false }, 'GET')
    ]);

    if (resFT && resFT.success) gHrStaffFT = resFT.data || [];
    if (resPT && resPT.success) gHrStaffPT = resPT.data || [];
  } catch (e) {
    console.warn("Staff cache preload warning:", e.message);
  }
}

async function ensureStaffCacheForCategory(isPartTime) {
  if (isPartTime && gHrStaffPT.length > 0) return gHrStaffPT;
  if (!isPartTime && gHrStaffFT.length > 0) return gHrStaffFT;

  try {
    const cat = isPartTime ? 'Part Time' : 'Full Time';
    const res = await window.callApi('getStaffData', { category: cat, page: 1, limit: 500, forceRefresh: false }, 'GET');
    if (res && res.success) {
      if (isPartTime) gHrStaffPT = res.data || [];
      else gHrStaffFT = res.data || [];
    }
  } catch (e) { }

  return isPartTime ? gHrStaffPT : gHrStaffFT;
}

async function onStaffIdChangePayroll() {
  const staffIdInput = document.getElementById('hr-pay-staff-id');
  const categorySelect = document.getElementById('hr-pay-category');
  const dateInput = document.getElementById('hr-pay-date');

  const rawStaffId = staffIdInput ? staffIdInput.value.trim() : '';
  const category = categorySelect ? categorySelect.value : 'Full Time Salary';
  const dateVal = dateInput ? dateInput.value : (window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));

  const elDeb = document.getElementById('hr-pay-debit');
  const elCredit = document.getElementById('hr-pay-credit');
  const elBonus = document.getElementById('hr-pay-unpaid-bonus');
  const elFund = document.getElementById('hr-pay-unpaid-fund');
  const elDesc = document.getElementById('hr-pay-description');

  const isNonStaffCategory = ['Bank Interest', 'Other', 'Opening', 'Closing', 'Transfer'].includes(category);

  if (isNonStaffCategory) {
    if (staffIdInput) {
      staffIdInput.disabled = true;
      staffIdInput.value = '';
      staffIdInput.classList.add('opacity-40', 'cursor-not-allowed', 'bg-slate-900/80');
      staffIdInput.required = false;
    }

    if (category === 'Bank Interest') {
      if (elDeb) { elDeb.readOnly = false; elDeb.classList.remove('cursor-not-allowed'); }
      if (elCredit) { elCredit.value = 0; elCredit.readOnly = true; elCredit.classList.add('cursor-not-allowed'); }
    } else {
      if (elDeb) { elDeb.readOnly = false; elDeb.classList.remove('cursor-not-allowed'); }
      if (elCredit) { elCredit.readOnly = false; elCredit.classList.remove('cursor-not-allowed'); }
    }

    if (elBonus) elBonus.value = 0;
    if (elFund) elFund.value = 0;
    if (elDesc && (!elDesc.value || elDesc.value.includes('FID') || elDesc.value.includes('PID'))) {
      elDesc.readOnly = false;
      elDesc.classList.remove('cursor-not-allowed');
      elDesc.value = category;
    }
    return;
  }

  if (staffIdInput) {
    staffIdInput.disabled = false;
    staffIdInput.classList.remove('opacity-40', 'cursor-not-allowed', 'bg-slate-900/80');
    staffIdInput.required = true;
  }

  if (elDeb) { elDeb.value = 0; elDeb.readOnly = false; }
  if (elCredit) { elCredit.readOnly = true; elCredit.classList.add('cursor-not-allowed'); }
  if (elDesc) { elDesc.readOnly = true; elDesc.classList.add('cursor-not-allowed'); }

  if (!rawStaffId) {
    if (elCredit) elCredit.value = 0;
    if (elBonus) elBonus.value = 0;
    if (elFund) elFund.value = 0;
    if (elDesc) elDesc.value = '';
    return;
  }

  const isPartTime = category.toLowerCase().includes('part time');
  await ensureStaffCacheForCategory(isPartTime);

  const targetStaffList = isPartTime ? gHrStaffPT : gHrStaffFT;
  const targetIdNum = parseInt(rawStaffId, 10);
  const prefixKey = isPartTime ? 'pid' : 'fid';

  const matchedStaff = (targetStaffList || []).find(s => {
    const sId = parseInt(s.staff_id || s.staffId || 0, 10);
    const searchPad = `00${targetIdNum}`.slice(-3);
    const sName = String(s.staff_idname || s.staffIdName || '').toLowerCase();
    return sId === targetIdNum || sName.includes(`${prefixKey} ${searchPad}`) || sName.includes(`${prefixKey}${searchPad}`);
  });

  if (!matchedStaff) {
    if (elCredit) elCredit.value = 0;
    if (elBonus) elBonus.value = 0;
    if (elFund) elFund.value = 0;
    if (elDesc) elDesc.value = `[${isPartTime ? 'PID' : 'FID'} ${rawStaffId} ဝန်ထမ်း မရှိပါ]`;
    return;
  }

  const dObj = new Date(dateVal);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const myStr = !isNaN(dObj.getTime()) ? `${months[dObj.getMonth()]}-${String(dObj.getFullYear()).slice(-2)}` : 'Month';

  const totalSalaryVal = Number(matchedStaff.total_salary ?? matchedStaff.totalSalary ?? 0);
  let bonusAmt = 0;
  let fundAmt = 0;
  let accruedBonus = 0;
  let accruedFund = 0;

  if (!isPartTime) {
    bonusAmt = Number(matchedStaff.bonus ?? 0);
    fundAmt = Number(matchedStaff.fund ?? 0);
    accruedBonus = Number(matchedStaff.unpaid_bonus ?? matchedStaff.unpaidBonus ?? 0);
    accruedFund = Number(matchedStaff.unpaid_fund ?? matchedStaff.unpaidFund ?? 0);
  }

  let creditVal = 0;
  let bonusFieldVal = 0;
  let fundFieldVal = 0;

  if (category === 'Full Time Salary') {
    creditVal = totalSalaryVal;
    bonusFieldVal = bonusAmt;
    fundFieldVal = fundAmt;
    if (elCredit) elCredit.readOnly = true;
  } else if (category === 'Part Time Salary') {
    creditVal = totalSalaryVal;
    bonusFieldVal = 0;
    fundFieldVal = 0;
    if (elCredit) elCredit.readOnly = true;
  } else if (category.includes('Bonus')) {
    creditVal = isPartTime ? 0 : (accruedBonus > 0 ? accruedBonus : bonusAmt);
    bonusFieldVal = 0;
    fundFieldVal = 0;
    if (!isPartTime && accruedBonus <= 0) {
      if (typeof window.showToast === 'function') window.showToast("WARNING", "ဤဝန်ထမ်းတွင် ထုတ်ယူရန် Bonus လက်ကျန် မရှိသေးပါ။");
    }
    if (elCredit) { elCredit.readOnly = false; elCredit.classList.remove('cursor-not-allowed'); }
  } else if (category.includes('Fund')) {
    creditVal = isPartTime ? 0 : (accruedFund > 0 ? accruedFund : fundAmt);
    bonusFieldVal = 0;
    fundFieldVal = 0;
    if (!isPartTime && accruedFund <= 0) {
      if (typeof window.showToast === 'function') window.showToast("WARNING", "ဤဝန်ထမ်းတွင် ထုတ်ယူရန် Fund လက်ကျန် မရှိသေးပါ။");
    }
    if (elCredit) { elCredit.readOnly = false; elCredit.classList.remove('cursor-not-allowed'); }
  }

  if (elCredit) elCredit.value = creditVal;
  if (elBonus) elBonus.value = bonusFieldVal;
  if (elFund) elFund.value = fundFieldVal;

  const staffNameOnly = (matchedStaff.name || '').trim();
  let typeLabel = 'Salary';
  if (category.includes('Bonus')) typeLabel = 'Bonus';
  else if (category.includes('Fund')) typeLabel = 'Fund';

  if (elDesc) {
    elDesc.value = `${staffNameOnly}, ${typeLabel}, ${myStr}`;
  }
}

// ------------------------------------------------------------------------------
// 💵 4. MODAL CONTROLS & SAVE FORM (COA INTEGRATED)
// ------------------------------------------------------------------------------

async function populateDropdownsPayroll(existingCategory = '', existingSubCategory = '') {
  const methodSelect = document.getElementById('hr-pay-method');
  if (methodSelect) {
    methodSelect.innerHTML = `
      <option value="Cash" selected>Cash</option>
      <option value="Bank">Bank</option>
    `;
  }

  if (window.COAUI?.bindCoaPicker) {
    await window.COAUI.bindCoaPicker({
      bookScope: 'PAYROLL',
      categorySelectId: 'hr-pay-category',
      subCategorySelectId: 'hr-pay-sub-category',
      coaIdInputId: 'hr-pay-coa-id',
      codeDisplayId: 'hr-pay-account-code',
      typeDisplayId: 'hr-pay-account-type',
      defaultCategory: existingCategory || 'Full Time Salary',
      defaultSubCategory: existingSubCategory || 'Monthly Salary',
      onChange: async () => {
        await onStaffIdChangePayroll();
      }
    });
  }
}

async function openAddModalHrPayroll() {
  const form = document.getElementById('hr-payroll-form');
  if (form) form.reset();

  const uidEl = document.getElementById('hr-pay-uniqueId');
  if (uidEl) uidEl.value = '';

  const dateEl = document.getElementById('hr-pay-date');
  if (dateEl) {
    dateEl.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const elDeb = document.getElementById('hr-pay-debit');
  if (elDeb) elDeb.value = 0;
  const elCred = document.getElementById('hr-pay-credit');
  if (elCred) elCred.value = 0;

  await populateDropdownsPayroll();

  const title = document.getElementById('hr-payroll-form-title');
  if (title) title.textContent = 'Add HR Payroll Entry';

  document.getElementById('hr-payroll-modal')?.classList.remove('hidden');
  await preloadStaffCacheForPayroll();
}

function closeHrPayrollModal() {
  document.getElementById('hr-payroll-modal')?.classList.add('hidden');
}

async function saveHrPayrollForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isHrPayrollSubmitting) return;
  isHrPayrollSubmitting = true;

  const category = document.getElementById('hr-pay-category')?.value || 'Full Time Salary';
  const subCategory = document.getElementById('hr-pay-sub-category')?.value || 'Monthly Salary';
  const coaId = parseInt(document.getElementById('hr-pay-coa-id')?.value || '0', 10);
  const rawCode = document.getElementById('hr-pay-account-code')?.textContent?.trim() || '';
  const accountCode = rawCode === 'AUTO' ? '' : rawCode;
  const accountType = document.getElementById('hr-pay-account-type')?.textContent?.trim() || 'EXPENSE';

  const staffIdVal = document.getElementById('hr-pay-staff-id')?.value.trim();
  const creditVal = parseFloat(document.getElementById('hr-pay-credit')?.value || 0);
  const debitVal = parseFloat(document.getElementById('hr-pay-debit')?.value || 0);

  const isNonStaffCategory = ['Bank Interest', 'Other', 'Opening', 'Closing', 'Transfer'].includes(category);
  let formattedStaffId = 'Normal';

  if (!isNonStaffCategory && staffIdVal) {
    const isPartTime = category.toLowerCase().includes('part time');
    const prefix = isPartTime ? 'PID' : 'FID';
    const numMatch = staffIdVal.match(/\d+/);
    formattedStaffId = numMatch ? `${prefix} ${String(numMatch[0]).padStart(3, '0')}` : staffIdVal;
  }

  if (category === 'Bank Interest' && creditVal > 0) {
    isHrPayrollSubmitting = false;
    if (typeof window.showToast === 'function') window.showToast("ERROR", "Bank Interest အတွက် Debit (ရရှိငွေ) သာ ထည့်သွင်းခွင့်ပြုပါသည်။");
    return;
  }

  const isPartTimeCat = category.toLowerCase().includes('part time');
  const isFullTimeSalary = category === 'Full Time Salary';

  const payloadUnpaidBonus = (isFullTimeSalary && !isPartTimeCat && !isNonStaffCategory)
    ? Math.abs(parseFloat(document.getElementById('hr-pay-unpaid-bonus')?.value || 0))
    : 0;
  const payloadUnpaidFund = (isFullTimeSalary && !isPartTimeCat && !isNonStaffCategory)
    ? Math.abs(parseFloat(document.getElementById('hr-pay-unpaid-fund')?.value || 0))
    : 0;

  const uniqueId = document.getElementById('hr-pay-uniqueId')?.value || '';
  const payload = {
    bookName: 'HR Payroll Exp Book',
    uniqueId,
    date: document.getElementById('hr-pay-date')?.value || (window.Utils ? window.Utils.getMMTDateString() : ''),
    category,
    subCategory,
    sub_category: subCategory,
    staffId: formattedStaffId,
    method: document.getElementById('hr-pay-method')?.value || 'Cash',
    debit: debitVal,
    credit: creditVal,
    unpaidBonus: payloadUnpaidBonus,
    unpaidFund: payloadUnpaidFund,
    description: document.getElementById('hr-pay-description')?.value || '',
    coaId,
    accountCode,
    accountType
  };

  try {
    closeHrPayrollModal();
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const actionName = uniqueId ? 'updateExpenseEntry' : 'saveHrPayrollForm';
    const response = await window.callApi(actionName, payload);

    if (response && response.success) {
      if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'HR Payroll စာရင်း သိမ်းဆည်းပြီးပါပြီ။');
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      gHrStaffFT = [];
      gHrStaffPT = [];
      await loadHrPayrollData(false, true);
    } else {
      throw new Error(response?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (error) {
    if (typeof window.showToast === 'function') window.showToast('ERROR', error.message);
  } finally {
    isHrPayrollSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function editHrPayrollEntry(uniqueId) {
  const row = gHrPayrollData.find(item => (item.uniqueId === uniqueId || item.uniqueid === uniqueId));
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  const isFullTimeSalaryRow = (String(row.category || '').toLowerCase() === 'full time salary');
  const isNonStaffRow = ['Bank Interest', 'Other', 'Opening', 'Closing', 'Transfer'].includes(row.category);

  document.getElementById('hr-payroll-modal')?.classList.remove('hidden');

  const elId = document.getElementById('hr-pay-uniqueId');
  if (elId) elId.value = row.uniqueId || row.uniqueid || '';

  const elDate = document.getElementById('hr-pay-date');
  if (elDate) elDate.value = row.date || '';

  await populateDropdownsPayroll(row.category || '', row.subCategory || row.sub_category || '');

  const elMethod = document.getElementById('hr-pay-method');
  if (elMethod) elMethod.value = row.method || 'Cash';

  const elDeb = document.getElementById('hr-pay-debit');
  if (elDeb) elDeb.value = row.debit || 0;

  const elCred = document.getElementById('hr-pay-credit');
  if (elCred) {
    elCred.value = row.credit || 0;
    elCred.readOnly = (row.category === 'Bank Interest');
  }

  const elBonus = document.getElementById('hr-pay-unpaid-bonus');
  if (elBonus) elBonus.value = isFullTimeSalaryRow ? Math.abs(Number(row.unpaidBonus ?? row.unpaid_bonus ?? 0)) : 0;

  const elFund = document.getElementById('hr-pay-unpaid-fund');
  if (elFund) elFund.value = isFullTimeSalaryRow ? Math.abs(Number(row.unpaidFund ?? row.unpaid_fund ?? 0)) : 0;

  const elStaffId = document.getElementById('hr-pay-staff-id');
  if (elStaffId) {
    elStaffId.disabled = isNonStaffRow;
    elStaffId.required = !isNonStaffRow;
    const rawSid = String(row.staffId || row.staff_id || '');
    const sidMatch = rawSid.match(/\d+/);
    const descMatch = String(row.description || '').match(/(?:FID|PID)\s*0*(\d+)/i);
    elStaffId.value = isNonStaffRow ? '' : (sidMatch ? String(parseInt(sidMatch[0], 10)) : (descMatch ? descMatch[1] : ''));
  }

  const elDesc = document.getElementById('hr-pay-description');
  if (elDesc) elDesc.value = row.description || '';

  const title = document.getElementById('hr-payroll-form-title');
  if (title) title.textContent = 'Edit HR Payroll Entry';
}

async function deleteHrPayrollEntry(uniqueId) {
  if (!confirm("ဤ HR Payroll စာရင်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteExpenseEntry', {
      uniqueId,
      bookName: 'HR Payroll Exp Book'
    });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'HR Payroll စာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။');
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      gHrStaffFT = [];
      gHrStaffPT = [];
      await loadHrPayrollData(false, true);
    } else {
      throw new Error(res?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

// ------------------------------------------------------------------------------
// 🖨️ 5. PRECISION PAYSLIP DUAL-COPY PRINT ENGINE
// ------------------------------------------------------------------------------

function printPayslip(uniqueId) {
  const row = gHrPayrollData.find(item => (item.uniqueId === uniqueId || item.uniqueid === uniqueId));
  if (!row) return;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val || '-';
  };

  const netAmt = `${Number(row.credit || row.debit || 0).toLocaleString('en-US')} MMK`;

  let displayMY = row.my;
  if (!displayMY && row.date) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const d = new Date(row.date);
    if (!isNaN(d.getTime())) {
      displayMY = `${months[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
    }
  }

  const unpaidBonus = Number(row.unpaidBonus ?? row.unpaid_bonus ?? 0);
  const unpaidFund = Number(row.unpaidFund ?? row.unpaid_fund ?? 0);

  // Top (Employee Copy)
  setTxt('print-pay-desc-top', row.description);
  setTxt('print-pay-cat-top', row.category);
  setTxt('print-pay-date-top', row.date);
  setTxt('print-pay-month-top', displayMY || '-');
  setTxt('print-pay-net-top', netAmt);
  setTxt('print-pay-bonus-top', `${unpaidBonus.toLocaleString()} MMK`);
  setTxt('print-pay-fund-top', `${unpaidFund.toLocaleString()} MMK`);

  // Bottom (Office Copy)
  setTxt('print-pay-desc-bot', row.description);
  setTxt('print-pay-cat-bot', row.category);
  setTxt('print-pay-date-bot', row.date);
  setTxt('print-pay-month-bot', displayMY || '-');
  setTxt('print-pay-net-bot', netAmt);
  setTxt('print-pay-bonus-bot', `${unpaidBonus.toLocaleString()} MMK`);
  setTxt('print-pay-fund-bot', `${unpaidFund.toLocaleString()} MMK`);

  document.body.classList.remove('print-mode-invoice');
  document.body.classList.add('print-mode-payslip');

  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.classList.remove('print-mode-payslip');
    }, 500);
  }, 100);
}

// 🚀 On-Demand Chunked Full CSV Exporter
async function exportToCSVHrPayroll() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const selectedFy = ensureHrFyFilterDropdown();
    const searchVal = (document.getElementById('hr-payroll-search')?.value || '').trim();
    const dateFrom = document.getElementById('hr-date-from')?.value || '';
    const dateTo = document.getElementById('hr-date-to')?.value || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getExpenseData', {
        bookName: 'HR Payroll Exp Book',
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
    let csv = "NO,DATE,CATEGORY,SUB CATEGORY,STAFF ID,DESCRIPTION,METHOD,DEBIT,CREDIT,BALANCES,UNPAID BONUS,UNPAID FUND,VR NO,MY,FY,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n";

    allExportRows.forEach((r, idx) => {
      csv += `${idx + 1},` +
        `${safe(r.date || '')},` +
        `${safe(r.category || '')},` +
        `${safe(r.subCategory || r.sub_category || '')},` +
        `${safe(r.staffId || r.staff_id || 'Normal')},` +
        `${safe(r.description || '')},` +
        `${safe(r.method || '')},` +
        `${r.debit || 0},` +
        `${r.credit || 0},` +
        `${r.balances || 0},` +
        `${r.unpaidBonus ?? r.unpaid_bonus ?? 0},` +
        `${r.unpaidFund ?? r.unpaid_fund ?? 0},` +
        `${safe(r.vrNo || r.vr_no || '')},` +
        `${safe(r.my || '')},` +
        `${safe(r.fy || '')},` +
        `${safe(r.accountCode || '')},` +
        `${safe(r.accountType || '')},` +
        `${safe(r.uniqueId || '')}\n`;
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`HR_Payroll_Export_${window.Utils.getMMTDateString()}.csv`, csv);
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

window.loadHrPayrollData = loadHrPayrollData;
window.renderHrPayrollStats = renderHrPayrollStats;
window.renderHrPayrollTable = renderHrPayrollTable;
window.changePageHrPayroll = changePageHrPayroll;
window.onSearchInputHrPayroll = onSearchInputHrPayroll;
window.setQuickDateHrPayroll = setQuickDateHrPayroll;
window.toggleCustomDatePopoverHrPayroll = toggleCustomDatePopoverHrPayroll;
window.onCustomDateChangeHrPayroll = onCustomDateChangeHrPayroll;
window.clearDateFilterHrPayroll = clearDateFilterHrPayroll;
window.ensureHrFyFilterDropdown = ensureHrFyFilterDropdown;
window.onFyFilterChangeHrPayroll = onFyFilterChangeHrPayroll;

window.onStaffIdChangePayroll = onStaffIdChangePayroll;
window.openAddModalHrPayroll = openAddModalHrPayroll;
window.closeHrPayrollModal = closeHrPayrollModal;
window.saveHrPayrollForm = saveHrPayrollForm;
window.editHrPayrollEntry = editHrPayrollEntry;
window.deleteHrPayrollEntry = deleteHrPayrollEntry;
window.printPayslip = printPayslip;
window.exportToCSVHrPayroll = exportToCSVHrPayroll;
window.preloadStaffCacheForPayroll = preloadStaffCacheForPayroll;
