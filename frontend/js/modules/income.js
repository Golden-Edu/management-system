/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - MAIN INCOME BOOK MODULE (V2.0 QUOTA-SHIELD & COA)
 * File: js/modules/income.js (Location: frontend/js/modules/income.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend `src/modules/income.js`.
 *   Powers `views/income.html`.
 *
 * 💡 Features:
 *   - Replaced legacy `account_name` with universal `sub_category`
 *   - Dynamic COA Combobox Integration (`COAUI.bindCoaPicker` + Auto Account Code/Type)
 *   - Student Lookup with Debounced Race-Condition Protection (`lookupStudentById`)
 *   - Auto AUT Amount Calculation via Promotion Rate Matrix (FY + Class + Promo)
 *   - Split Payment Support (Cash + Bank with automatic amount distribution)
 *   - A4 Landscape Dual A5 Portrait Side-by-Side Thermal/Laser Print Engine
 *   - Server-Side 20-Row Pagination (`limit: 20` saves 99% D1 Read Quota)
 *   - Display No Formula `(page - 1) * limit + idx + 1` (Zero `no` rewrites on delete)
 *   - On-Demand Chunked CSV Export (`isExport: true`, max 5,000 rows per chunk)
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
      incomePage = 1;
      loadIncomeData(true, false);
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
  incomePage = 1;
  loadIncomeData(true, false);
}

function clearDateFilterIncome() {
  setQuickDateIncome('all');
}

function onSearchInputIncome() {
  if (searchTimeoutIncome) clearTimeout(searchTimeoutIncome);
  searchTimeoutIncome = setTimeout(() => {
    const q = (document.getElementById('income-search')?.value || '').trim();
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
    incomePage = 1;
    loadIncomeData(false, false);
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

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(stats.totalIncome || 0) : Number(stats.totalIncome || 0).toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(stats.totalExpense || 0) : Number(stats.totalExpense || 0).toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(stats.balance || 0) : Number(stats.balance || 0).toLocaleString();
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

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300 ${isPending ? 'bg-amber-500/5' : ''}">
        <td class="text-center font-mono font-semibold text-slate-500 py-3 px-2">${isPending ? '<i class="fa-solid fa-clock text-amber-400"></i>' : displayNo}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.effDate) || '-'}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.date) || '-'}</td>
        <td class="font-mono font-bold text-indigo-300 py-3 px-2">${esc(row.fy) || '-'}</td>
        <td class="font-mono font-bold py-3 px-2">${esc(row.id) || '-'}</td>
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

  // Offline / Cache fallback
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

  // Dynamic COA Combobox Integration (Scoped to 'INCOME')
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
      onChange: async (matchedAcc, cat, sub) => {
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

  const isSplit = document.getElementById('inc-is-split')?.checked;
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

  const uniqueId = document.getElementById('inc-uniqueId')?.value || '';
  const subCatEl = document.getElementById('inc-sub-category') || document.getElementById('inc-account');
  const subCategory = subCatEl ? subCatEl.value : 'Registration';
  const category = document.getElementById('inc-category')?.value || 'Boarder';
  const coaId = parseInt(document.getElementById('inc-coa-id')?.value || '0', 10);
  const accountCode = document.getElementById('inc-account-code')?.textContent?.trim() || '';
  const accountType = document.getElementById('inc-account-type')?.textContent?.trim() || 'REVENUE';

  const debit = parseFloat(document.getElementById('inc-debit')?.value || 0);
  const credit = parseFloat(document.getElementById('inc-credit')?.value || 0);

  const payload = {
    uniqueId,
    id: parseInt(document.getElementById('inc-id-search')?.value, 10) || 0,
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
    cashAmount: parseFloat(document.getElementById('inc-cash-amount')?.value || 0),
    bankAmount: parseFloat(document.getElementById('inc-bank-amount')?.value || 0),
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
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "ဝင်ငွေစာရင်း သိမ်းဆည်းမှု အောင်မြင်ပါသည်။");
      if (payload.fy) {
        incomeFyFilter = String(payload.fy).replace(/^FY\s*/i, '').trim();
        incomePage = 1;
      }
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadIncomeData(true, true);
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
  if (idSearchEl) idSearchEl.value = row.id || '';

  await populateDropdownsIncome(row.category || '', row.subCategory || row.sub_category || row.accountName || '');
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
// 🖨️ 5. UNIVERSAL A5 DUAL-COPY RECEIPT PRINTER
// ------------------------------------------------------------------------------

function printInvoice(uniqueId) {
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

  const rawFullName = String(row.fyidName || row.name || '').trim();
  const studentName = rawFullName.replace(/^\[.*?\]\s*/, '').trim() || rawFullName || '-';

  let displayAmount = Number(row.credit || 0);
  let displayDesc = row.subCategory || row.sub_category || row.accountName || row.category || "Services";
  const officialVrNo = row.vrNo || '-';

  if (Number(row.debit || 0) > 0) {
    displayAmount = -Number(row.debit);
    displayDesc = `${displayDesc} (Refund)`;
  }

  let displayMonth = String(row.my || '-').trim();
  if (/^[A-Za-z]{3}-\d{2}$/.test(displayMonth)) {
    const mParts = displayMonth.split('-');
    displayMonth = `${mParts[0]}-20${mParts[1]}`;
  }

  const formattedAmount = `${Number(displayAmount).toLocaleString('en-US')} MMK`;
  const copies = ['received', 'customer'];

  copies.forEach(copy => {
    const nameEl = document.getElementById(`print-${copy}-name`);
    if (nameEl) nameEl.textContent = studentName;

    const dateEl = document.getElementById(`print-${copy}-date`);
    if (dateEl) {
      let rawDate = row.date || row.effDate || '';
      if (rawDate && rawDate.includes('-')) {
        const p = rawDate.split('-');
        if (p.length === 3 && p[0].length === 4) rawDate = `${p[2]}-${p[1]}-${p[0]}`;
      }
      dateEl.textContent = rawDate || '-';
    }

    const classVal = row.class || '-';
    const catVal = row.category || '';
    const displayClassCat = catVal ? `${classVal} | ${catVal}` : classVal;

    const classEl = document.getElementById(`print-${copy}-class`);
    if (classEl) classEl.textContent = displayClassCat;

    const idEl = document.getElementById(`print-${copy}-id`);
    if (idEl) idEl.textContent = row.fyid || row.id || '-';

    const vrEl = document.getElementById(`print-${copy}-vrno`);
    if (vrEl) vrEl.textContent = officialVrNo;

    const bodyEl = document.getElementById(`print-${copy}-table-body`);
    if (bodyEl) {
      const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
      bodyEl.innerHTML = `
        <tr style="border: none !important; background: transparent !important;">
          <td style="padding: 8px 6px !important; text-align: left !important; color: #000000 !important; border: none !important; font-weight: 500 !important;">${esc(displayDesc)}</td>
          <td style="padding: 8px 6px !important; text-align: center !important; color: #000000 !important; border: none !important; font-weight: 500 !important;">${esc(displayMonth)}</td>
          <td style="padding: 8px 6px !important; text-align: center !important; color: #000000 !important; border: none !important; font-weight: 500 !important;">${esc(row.method || '-')}</td>
          <td style="padding: 8px 6px !important; text-align: right !important; color: #000000 !important; border: none !important; font-weight: 500 !important; white-space: nowrap !important;">${formattedAmount}</td>
        </tr>
      `;
    }

    const totEl = document.getElementById(`print-${copy}-total`);
    if (totEl) totEl.textContent = formattedAmount;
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
        `${safe(r.id || '')},` +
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
window.onAccountNameOrCategoryChangeIncome = onSubCategoryOrCategoryChangeIncome; // Backward compatibility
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