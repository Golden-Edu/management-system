/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - GENERAL LEDGERS UNIFIED MODULE (V2.0 QUOTA-SHIELD & COA)
 * File: js/modules/ledger.js (Location: frontend/js/modules/ledger.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend `src/modules/ledger.js`.
 *   Powers 3 View Templates seamlessly with zero duplicate utility code:
 *     1. Main Bank & Cash Books (`views/bank-cash.html`)
 *     2. Office & Kitchen Expense Books (`views/office-kit.html`)
 *     3. Cashier 5 Sub-Ledgers + Today Income (`views/cashier.html`)
 * ==============================================================================
 */

// ==============================================================================
// 🏦 DOMAIN 1: MAIN BANK & CASH BOOKS CONTROLLER (`views/bank-cash.html`)
// ==============================================================================

var bckPage = 1;
var bckLimit = 20;
var bckTotalRows = 0;
var bckActiveData = [];
var currentSubBook = 'bank'; // 'bank' | 'cash'
var bckFyFilter = '';
var searchTimeoutBck = null;
var isBankCashSubmitting = false;

function updateBckKpiLabels() {
  if (window.UI?.updateKpiLabels) {
    window.UI.updateKpiLabels({
      'bck-total-income': 'TOTAL INCOME (MMK)',
      'bck-total-expense': 'TOTAL EXPENSE (MMK)',
      'bck-balance': 'TOTAL BALANCES (MMK)'
    });
  }
}

function adjustBckKpiFontSizes() {
  if (window.UI?.adjustKpiFontSizes) {
    window.UI.adjustKpiFontSizes(['bck-total-income', 'bck-total-expense', 'bck-balance', 'bck-entries-count'], 24, 12);
  }
}
window.addEventListener('resize', adjustBckKpiFontSizes);

function switchSubBook(bookType) {
  currentSubBook = bookType ? String(bookType).toLowerCase() : 'bank';
  bckPage = 1;

  const titleEl = document.getElementById('page-title');
  if (titleEl) {
    titleEl.textContent = currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book';
  }

  if (typeof window.updateSidebarHighlight === 'function') {
    window.updateSidebarHighlight(currentSubBook);
  }
  loadBankCashKitData(false, false);
}

function setQuickDateBCK(mode) {
  if (window.UI?.applyQuickDateFilter) {
    window.UI.applyQuickDateFilter('bck', 'bck-date-from', 'bck-date-to', 'bck-custom-date-popover', mode, () => {
      bckPage = 1;
      loadBankCashKitData(true, false);
    });
  }
}

function toggleCustomDatePopoverBCK(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const pop = document.getElementById('bck-custom-date-popover');
  if (!pop) return;
  pop.style.display = (pop.style.display === 'flex') ? 'none' : 'flex';
}

function onCustomDateChangeBCK() {
  if (window.UI?.updateQuickDateCustomState) {
    window.UI.updateQuickDateCustomState('bck', 'bck-date-from', 'bck-date-to');
  }
  bckPage = 1;
  loadBankCashKitData(true, false);
}

function clearDateFilterBCK() {
  setQuickDateBCK('all');
}

function onSearchInputBankCashKit() {
  if (searchTimeoutBck) clearTimeout(searchTimeoutBck);
  searchTimeoutBck = setTimeout(() => {
    bckPage = 1;
    loadBankCashKitData(true, false);
  }, 350);
}

function ensureBckFyFilterDropdown() {
  if (window.UI?.populateFyFilterSelect) {
    bckFyFilter = window.UI.populateFyFilterSelect('bck-filter-fy', bckFyFilter, false);
  }
  return bckFyFilter;
}

function onFyFilterChangeBCK() {
  const select = document.getElementById('bck-filter-fy');
  if (select && select.value) {
    bckFyFilter = select.value;
    bckPage = 1;
    loadBankCashKitData(false, false);
  }
}

async function loadBankCashKitData(isSilent = false, forceRefresh = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  try {
    const bookName = currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book';
    const selectedFy = ensureBckFyFilterDropdown();
    const searchVal = (document.getElementById('bck-search')?.value || '').trim();
    const dateFrom = document.getElementById('bck-date-from')?.value || '';
    const dateTo = document.getElementById('bck-date-to')?.value || '';

    const reqPayload = {
      bookName,
      fy: selectedFy,
      page: bckPage,
      limit: bckLimit,
      searchVal,
      dateFrom,
      dateTo,
      forceRefresh: Boolean(forceRefresh)
    };

    const cacheKey = `getBankCashData_${JSON.stringify(reqPayload)}`;
    const hasCache = !forceRefresh && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!isSilent && !hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    const res = await window.callApi('getBankCashData', reqPayload);

    if (res && res.success) {
      bckActiveData = res.data || [];
      window.bckActiveData = bckActiveData;
      bckTotalRows = Number(res.totalRows ?? bckActiveData.length ?? 0);

      renderStatsBankCashKit(res.stats || { totalIncome: 0, totalExpense: 0, balance: 0 });
      renderTableBankCashKit();
    } else {
      throw new Error(res?.message || "စာရင်း အချက်အလက်များ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }
  } catch (err) {
    console.error("Bank/Cash Load Error:", err);
    if (!isSilent && typeof window.showToast === 'function') {
      window.showToast("ERROR", "စာရင်း အချက်အလက်များ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (!isSilent && typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderStatsBankCashKit(stats = {}) {
  updateBckKpiLabels();

  const elInc = document.getElementById('bck-total-income');
  const elExp = document.getElementById('bck-total-expense');
  const elBal = document.getElementById('bck-balance');
  const elCount = document.getElementById('bck-entries-count');

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(stats.totalIncome || 0) : Number(stats.totalIncome || 0).toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(stats.totalExpense || 0) : Number(stats.totalExpense || 0).toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(stats.balance || 0) : Number(stats.balance || 0).toLocaleString();
  if (elCount) elCount.textContent = (bckTotalRows || bckActiveData.length || 0).toLocaleString();

  setTimeout(adjustBckKpiFontSizes, 50);
}

function renderTableBankCashKit() {
  const tbody = document.getElementById('bck-table-body');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (!bckActiveData || bckActiveData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="16" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော စာရင်း မရှိပါ။</td></tr>';
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'bck-pagination-info', prevId: 'bck-btn-prev', nextId: 'bck-btn-next',
        page: bckPage, limit: bckLimit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  tbody.innerHTML = bckActiveData.map((row, idx) => {
    const mutation = typeof window.canUserMutateRecord === 'function'
      ? window.canUserMutateRecord(row.date)
      : { allowed: true };

    const isPolicyLocked = !mutation.allowed;
    const isLocked = Boolean(row.isLocked || isViewer || isPolicyLocked);
    const lockClass = isLocked ? "opacity-30 cursor-not-allowed pointer-events-none" : "hover:text-white";
    const lockTitle = isPolicyLocked ? mutation.reason : (row.isLocked ? "Locked (Must be edited from Source Book)" : "");
    const disabledAttr = isLocked ? 'disabled' : '';

    const catBadge = typeof window.formatCategoryBadgeHtml === 'function'
      ? window.formatCategoryBadgeHtml(row.category)
      : esc(row.category);

    const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
      ? window.formatAccountTypeBadgeHtml(row.accountType, '')
      : `<span class="coa-type-badge coa-type-${esc(row.accountType || 'EXPENSE')}">${esc(row.accountType || '-')}</span>`;

    const debitStr = row.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.debit) : Number(row.debit).toLocaleString()) : '-';
    const creditStr = row.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.credit) : Number(row.credit).toLocaleString()) : '-';
    const balStr = window.Utils ? window.Utils.formatCurrency2(row.balances || 0) : Number(row.balances || 0).toLocaleString();

    const displayNo = (bckPage - 1) * bckLimit + idx + 1;

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300">
        <td class="text-center font-semibold text-slate-500 py-3 px-2">${displayNo}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.date) || '-'}</td>
        <td class="py-3 px-2">${catBadge}</td>
        <td class="font-semibold text-slate-200 py-3 px-2">${esc(row.subCategory || row.sub_category) || '-'}</td>
        <td class="font-bold text-slate-100 max-w-sm truncate py-3 px-2" title="${esc(row.description)}">${esc(row.description) || '-'}</td>
        <td class="font-bold text-slate-400 py-3 px-2">${esc(row.method) || '-'}</td>
        <td class="text-right text-emerald-400 font-mono font-bold py-3 px-2">${debitStr}</td>
        <td class="text-right text-rose-400 font-mono font-bold py-3 px-2">${creditStr}</td>
        <td class="text-right text-slate-200 font-mono font-bold py-3 px-2">${balStr}</td>
        <td class="text-xs text-indigo-400 py-3 px-2">${esc(row.transfer) || '-'}</td>
        <td class="font-mono text-xs text-slate-400 py-3 px-2">${esc(row.vrNo) || '-'}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.my) || '-'}</td>
        <td class="font-mono text-xs font-bold text-indigo-300 py-3 px-2">${esc(row.fy) || '-'}</td>
        <td class="text-center font-mono font-bold text-indigo-300 text-xs py-3 px-2">${esc(row.accountCode) || '-'}</td>
        <td class="text-center py-3 px-2">${typeBadge}</td>
        <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3 px-2">
          <div class="flex items-center justify-center gap-3">
            <button onclick="editBankCashKitEntry('${escAttr(row.uniqueId)}')" class="text-indigo-400 hover:text-indigo-300 transition ${lockClass}" title="${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button onclick="deleteBankCashKitEntry('${escAttr(row.uniqueId)}')" class="text-rose-400 hover:text-rose-300 transition btn-delete ${lockClass}" title="${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'bck-pagination-info',
      prevId: 'bck-btn-prev',
      nextId: 'bck-btn-next',
      page: bckPage,
      limit: bckLimit,
      totalRows: bckTotalRows
    });
  }
}

function changePageBankCashKit(dir) {
  const totalPages = Math.ceil(bckTotalRows / bckLimit) || 1;
  const newPage = bckPage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    bckPage = newPage;
    loadBankCashKitData(false, false);
  }
}

async function populateDropdownsBCK(existingCategory = '', existingSubCategory = '') {
  const methodSelect = document.getElementById('bck-method');
  if (methodSelect) {
    methodSelect.innerHTML = `
      <option value="Bank" ${currentSubBook === 'bank' ? 'selected' : ''}>Bank</option>
      <option value="Cash" ${currentSubBook === 'cash' ? 'selected' : ''}>Cash</option>
    `;
  }

  const transferSelect = document.getElementById('bck-transfer');
  if (transferSelect) {
    const allBooks = [
      { name: "Main Bank Book", key: "bank" },
      { name: "Main Cash Book", key: "cash" },
      { name: "Office Exp Book", key: "office" },
      { name: "Kitchen Exp Book", key: "kitchen" },
      { name: "HR Payroll Exp Book", key: "payroll" }
    ];
    const available = allBooks.filter(b => b.key !== currentSubBook);
    transferSelect.innerHTML = '<option value="">-- No Transfer --</option>' +
      available.map(b => `<option value="${window.Utils ? window.Utils.escapeHtml(b.name) : b.name}">${window.Utils ? window.Utils.escapeHtml(b.name) : b.name}</option>`).join('');
  }

  if (window.COAUI?.bindCoaPicker) {
    await window.COAUI.bindCoaPicker({
      bookScope: currentSubBook === 'bank' ? 'BANK' : 'CASH',
      categorySelectId: 'bck-category',
      subCategorySelectId: 'bck-sub-category',
      coaIdInputId: 'bck-coa-id',
      codeDisplayId: 'bck-account-code',
      typeDisplayId: 'bck-account-type',
      defaultCategory: existingCategory || 'Income',
      defaultSubCategory: existingSubCategory || 'General',
      onChange: () => {
        onCategoryChangeBCK();
      }
    });
  }
}

function onCategoryChangeBCK() {
  autoFillTransferDescriptionBCK();
}

function onTransferTargetChangeBCK() {
  autoFillTransferDescriptionBCK();
}

function autoFillTransferDescriptionBCK() {
  const cat = document.getElementById('bck-category')?.value;
  const transferTo = document.getElementById('bck-transfer')?.value;
  const descEl = document.getElementById('bck-description');
  const currentBook = currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book';

  if (cat === 'Transfer' && transferTo && descEl) {
    descEl.value = `${currentBook} Transfer to ${transferTo}`;
  }
}

async function openAddModalBankCashKit() {
  const form = document.getElementById('bck-form');
  if (form) form.reset();

  const uidEl = document.getElementById('bck-uniqueId');
  if (uidEl) uidEl.value = '';

  const dateEl = document.getElementById('bck-date');
  if (dateEl) {
    dateEl.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const debitEl = document.getElementById('bck-debit');
  if (debitEl) debitEl.value = 0;

  const creditEl = document.getElementById('bck-credit');
  if (creditEl) creditEl.value = 0;

  await populateDropdownsBCK();

  const titleEl = document.getElementById('bck-form-title');
  if (titleEl) {
    titleEl.innerText = currentSubBook === 'bank' ? "Add Bank Entry" : "Add Cash Entry";
  }

  document.getElementById('bck-modal')?.classList.remove('hidden');
}

function closeBankCashKitModal() {
  document.getElementById('bck-modal')?.classList.add('hidden');
}

async function saveBankCashKitForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isBankCashSubmitting) return;
  isBankCashSubmitting = true;

  const bookName = currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book';
  const uniqueId = document.getElementById('bck-uniqueId')?.value || '';
  const coaId = parseInt(document.getElementById('bck-coa-id')?.value || '0', 10);
  const rawCode = document.getElementById('bck-account-code')?.textContent?.trim() || '';
  const accountCode = rawCode === 'AUTO' ? '' : rawCode;
  const accountType = document.getElementById('bck-account-type')?.textContent?.trim() || '';

  const payload = {
    bookName,
    date: document.getElementById('bck-date')?.value || '',
    category: document.getElementById('bck-category')?.value || 'Income',
    subCategory: document.getElementById('bck-sub-category')?.value || 'General',
    sub_category: document.getElementById('bck-sub-category')?.value || 'General',
    method: document.getElementById('bck-method')?.value || (currentSubBook === 'bank' ? 'Bank' : 'Cash'),
    transfer: document.getElementById('bck-transfer')?.value || '',
    debit: window.Utils ? window.Utils.parseCleanNum(document.getElementById('bck-debit')?.value) : parseFloat(document.getElementById('bck-debit')?.value || 0),
    credit: window.Utils ? window.Utils.parseCleanNum(document.getElementById('bck-credit')?.value) : parseFloat(document.getElementById('bck-credit')?.value || 0),
    description: document.getElementById('bck-description')?.value || '',
    uniqueId,
    coaId,
    accountCode,
    accountType
  };

  try {
    closeBankCashKitModal();
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const actionName = uniqueId ? 'updateBankCashEntry' : 'saveBankCashEntry';
    const res = await window.callApi(actionName, payload);

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "စာရင်း သိမ်းဆည်းမှု အောင်မြင်ပါသည်။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadBankCashKitData(true, true);
    } else {
      throw new Error(res?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မအောင်မြင်ပါ: " + err.message);
  } finally {
    isBankCashSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function editBankCashKitEntry(uniqueId) {
  const row = bckActiveData.find(item => item.uniqueId === uniqueId);
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  document.getElementById('bck-modal')?.classList.remove('hidden');

  const uidEl = document.getElementById('bck-uniqueId');
  if (uidEl) uidEl.value = row.uniqueId || '';

  const dateEl = document.getElementById('bck-date');
  if (dateEl) dateEl.value = row.date || '';

  await populateDropdownsBCK(row.category || '', row.subCategory || row.sub_category || '');

  const methodEl = document.getElementById('bck-method');
  if (methodEl) methodEl.value = row.method || (currentSubBook === 'bank' ? 'Bank' : 'Cash');

  const transferEl = document.getElementById('bck-transfer');
  if (transferEl) transferEl.value = row.transfer || '';

  const debitEl = document.getElementById('bck-debit');
  if (debitEl) debitEl.value = row.debit || 0;

  const creditEl = document.getElementById('bck-credit');
  if (creditEl) creditEl.value = row.credit || 0;

  const descEl = document.getElementById('bck-description');
  if (descEl) descEl.value = row.description || '';

  const titleEl = document.getElementById('bck-form-title');
  if (titleEl) titleEl.innerText = "Edit Entry";
}

async function deleteBankCashKitEntry(uniqueId) {
  if (!confirm("ဤ စာရင်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteBankCashEntry', {
      uniqueId,
      bookName: currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book'
    });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "စာရင်း ဖျက်သိမ်းခြင်း အောင်မြင်ပါသည်။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadBankCashKitData(true, true);
    } else {
      throw new Error(res?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဖျက်သိမ်းမှု အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function exportToCSVBankCashKit() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const bookName = currentSubBook === 'bank' ? 'Main Bank Book' : 'Main Cash Book';
    const selectedFy = ensureBckFyFilterDropdown();
    const searchVal = (document.getElementById('bck-search')?.value || '').trim();
    const dateFrom = document.getElementById('bck-date-from')?.value || '';
    const dateTo = document.getElementById('bck-date-to')?.value || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getBankCashData', {
        bookName,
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
    let csv = "NO,DATE,CATEGORY,SUB CATEGORY,DESCRIPTION,METHOD,DEBIT,CREDIT,BALANCES,TRANSFER,VR NO,MY,FY,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n";

    allExportRows.forEach((r, idx) => {
      csv += `${idx + 1},` +
        `${safe(r.date || '')},` +
        `${safe(r.category || '')},` +
        `${safe(r.subCategory || r.sub_category || '')},` +
        `${safe(r.description || '')},` +
        `${safe(r.method || '')},` +
        `${r.debit || 0},` +
        `${r.credit || 0},` +
        `${r.balances || 0},` +
        `${safe(r.transfer || '')},` +
        `${safe(r.vrNo || '')},` +
        `${safe(r.my || '')},` +
        `${safe(r.fy || '')},` +
        `${safe(r.accountCode || '')},` +
        `${safe(r.accountType || '')},` +
        `${safe(r.uniqueId || '')}\n`;
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`${currentSubBook}_ledger_${window.Utils.getMMTDateString()}.csv`, csv);
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "CSV Export အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}


// ==============================================================================
// 🏢 DOMAIN 2: OFFICE & KITCHEN EXPENSE BOOKS CONTROLLER (`views/office-kit.html`)
// ==============================================================================

var currentExpenseBook = 'office'; // 'office' | 'kitchen'
var offPage = 1;
var offLimit = 20;
var offTotalRows = 0;
var offActiveData = [];
var offFyFilter = '';
var searchTimeoutOffice = null;
var isOfficeSubmitting = false;
var gUniformProductsCache = [];

function updateOffKpiLabels() {
  if (window.UI?.updateKpiLabels) {
    window.UI.updateKpiLabels({
      'off-total-income': 'TOTAL INCOME (MMK)',
      'off-total-expense': 'TOTAL EXPENSE (MMK)',
      'off-balance': 'TOTAL BALANCES (MMK)'
    });
  }
}

function adjustOffKpiFontSizes() {
  if (window.UI?.adjustKpiFontSizes) {
    window.UI.adjustKpiFontSizes(['off-total-income', 'off-total-expense', 'off-balance', 'off-entries-count'], 24, 12);
  }
}
window.addEventListener('resize', adjustOffKpiFontSizes);

function getExpenseBookContext() {
  const isKitchen = (currentExpenseBook === 'kitchen' || window.AppState?.currentModule === 'kitchen');
  return {
    isKitchen,
    bookName: isKitchen ? 'Kitchen Exp Book' : 'Office Exp Book',
    label: isKitchen ? 'Kitchen' : 'Office'
  };
}

function switchExpenseBook(bookType) {
  currentExpenseBook = bookType ? String(bookType).toLowerCase() : 'office';
  offPage = 1;

  const pageTitle = document.getElementById('page-title');
  if (pageTitle) {
    pageTitle.textContent = currentExpenseBook === 'kitchen' ? 'Kitchen Expense Book' : 'Office Expense Book';
  }

  if (typeof window.updateSidebarHighlight === 'function') {
    window.updateSidebarHighlight(currentExpenseBook);
  }
  loadOfficeData(false, false);
}

function setQuickDateOffice(mode) {
  if (window.UI?.applyQuickDateFilter) {
    window.UI.applyQuickDateFilter('off', 'office-date-from', 'office-date-to', 'office-custom-date-popover', mode, () => {
      offPage = 1;
      loadOfficeData(true, false);
    });
  }
}

function toggleCustomDatePopoverOffice(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const pop = document.getElementById('office-custom-date-popover');
  if (!pop) return;
  pop.style.display = (pop.style.display === 'flex') ? 'none' : 'flex';
}

function onCustomDateChangeOffice() {
  if (window.UI?.updateQuickDateCustomState) {
    window.UI.updateQuickDateCustomState('off', 'office-date-from', 'office-date-to');
  }
  offPage = 1;
  loadOfficeData(true, false);
}

function clearDateFilterOffice() {
  setQuickDateOffice('all');
}

function onSearchInputOffice() {
  if (searchTimeoutOffice) clearTimeout(searchTimeoutOffice);
  searchTimeoutOffice = setTimeout(() => {
    offPage = 1;
    loadOfficeData(true, false);
  }, 350);
}

function ensureOfficeFyFilterDropdown() {
  if (window.UI?.populateFyFilterSelect) {
    offFyFilter = window.UI.populateFyFilterSelect('office-filter-fy', offFyFilter, false);
  }
  return offFyFilter;
}

function onFyFilterChangeOffice() {
  const select = document.getElementById('office-filter-fy');
  if (select && select.value) {
    offFyFilter = select.value;
    offPage = 1;
    loadOfficeData(false, false);
  }
}

async function loadOfficeData(isSilent = false, forceRefresh = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  const ctx = getExpenseBookContext();
  try {
    const selectedFy = ensureOfficeFyFilterDropdown();
    const searchVal = (document.getElementById('office-search')?.value || '').trim();
    const dateFrom = document.getElementById('office-date-from')?.value || '';
    const dateTo = document.getElementById('office-date-to')?.value || '';

    const reqPayload = {
      bookName: ctx.bookName,
      fy: selectedFy,
      page: offPage,
      limit: offLimit,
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
      offActiveData = res.data || [];
      window.offActiveData = offActiveData;
      offTotalRows = Number(res.totalRows ?? offActiveData.length ?? 0);

      renderStatsOffice(res.stats || { totalIncome: 0, totalExpense: 0, balance: 0 });
      renderOfficeTable();
    } else {
      throw new Error(res?.message || "Expense စာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }
  } catch (err) {
    console.error("Expense Load Error:", err);
    if (!isSilent && typeof window.showToast === 'function') {
      window.showToast("ERROR", "စာရင်း အချက်အလက်များ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (!isSilent && typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderStatsOffice(stats = {}) {
  updateOffKpiLabels();

  const elInc = document.getElementById('off-total-income');
  const elExp = document.getElementById('off-total-expense');
  const elBal = document.getElementById('off-balance');
  const elCount = document.getElementById('off-entries-count');

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(stats.totalIncome || 0) : Number(stats.totalIncome || 0).toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(stats.totalExpense || 0) : Number(stats.totalExpense || 0).toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(stats.balance || 0) : Number(stats.balance || 0).toLocaleString();
  if (elCount) elCount.textContent = (offTotalRows || offActiveData.length || 0).toLocaleString();

  setTimeout(adjustOffKpiFontSizes, 50);
}

function toggleOfficeLiabilitiesColumn() {
  const ctx = getExpenseBookContext();
  const show = !ctx.isKitchen;

  const th = document.getElementById('office-th-liabilities');
  if (th) th.classList.toggle('hidden', !show);

  const cells = document.querySelectorAll('#office-table-body .office-liab-col');
  cells.forEach(td => td.classList.toggle('hidden', !show));
}

function renderOfficeTable() {
  const tbody = document.getElementById('office-table-body');
  if (!tbody) return;

  tbody.innerHTML = '';
  const ctx = getExpenseBookContext();

  if (!offActiveData || offActiveData.length === 0) {
    const emptyColspan = ctx.isKitchen ? 18 : 19;
    tbody.innerHTML = `<tr><td colspan="${emptyColspan}" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော စာရင်း မရှိပါ။</td></tr>`;
    toggleOfficeLiabilitiesColumn();
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'off-pagination-info', prevId: 'off-btn-prev', nextId: 'off-btn-next',
        page: offPage, limit: offLimit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  tbody.innerHTML = offActiveData.map((row, idx) => {
    const mutation = typeof window.canUserMutateRecord === 'function'
      ? window.canUserMutateRecord(row.date)
      : { allowed: true };

    const isPolicyLocked = !mutation.allowed;
    const isLocked = Boolean(row.isLocked || isViewer || isPolicyLocked);
    const lockClass = isLocked ? "opacity-30 cursor-not-allowed pointer-events-none" : "hover:text-white";
    const lockTitle = isPolicyLocked ? mutation.reason : (row.isLocked ? "Locked (Source Book edit required)" : "");
    const disabledAttr = isLocked ? 'disabled' : '';

    const catBadge = typeof window.formatCategoryBadgeHtml === 'function'
      ? window.formatCategoryBadgeHtml(row.category)
      : esc(row.category);

    const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
      ? window.formatAccountTypeBadgeHtml(row.accountType, '')
      : `<span class="coa-type-badge coa-type-${esc(row.accountType || 'EXPENSE')}">${esc(row.accountType || '-')}</span>`;

    const debitStr = row.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.debit) : Number(row.debit).toLocaleString()) : '-';
    const creditStr = row.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.credit) : Number(row.credit).toLocaleString()) : '-';
    const balStr = window.Utils ? window.Utils.formatCurrency2(row.balances || 0) : Number(row.balances || 0).toLocaleString();

    const rawLiab = Number(row.liabilities || 0);
    const liabStr = rawLiab !== 0 ? (window.Utils ? window.Utils.formatCurrency2(rawLiab) : Number(rawLiab).toLocaleString()) : '0.00';
    const priceStr = Number(row.unitPrice || 0) > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.unitPrice) : Number(row.unitPrice).toLocaleString()) : '-';

    const displayNo = (offPage - 1) * offLimit + idx + 1;

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300">
        <td class="text-center font-semibold text-slate-500 py-3 px-2">${displayNo}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.date) || '-'}</td>
        <td class="py-3 px-2">${catBadge}</td>
        <td class="font-semibold text-slate-200 py-3 px-2">${esc(row.subCategory || row.sub_category) || '-'}</td>
        <td class="font-bold text-slate-100 max-w-sm truncate py-3 px-2" title="${esc(row.description)}">${esc(row.description) || '-'}</td>
        <td class="text-right font-mono py-3 px-2">${row.unit > 0 ? row.unit : '-'}</td>
        <td class="text-right font-mono py-3 px-2">${priceStr}</td>
        <td class="font-bold text-slate-400 py-3 px-2">${esc(row.method) || '-'}</td>
        <td class="text-right text-emerald-400 font-mono font-bold py-3 px-2">${debitStr}</td>
        <td class="text-right text-rose-400 font-mono font-bold py-3 px-2">${creditStr}</td>
        <td class="text-right text-slate-200 font-mono font-bold py-3 px-2">${balStr}</td>
        <td class="office-liab-col text-right ${rawLiab < 0 ? 'text-emerald-400' : 'text-rose-400'} font-mono font-bold py-3 px-2">${liabStr}</td>
        <td class="text-xs text-indigo-400 py-3 px-2">${esc(row.transfer) || '-'}</td>
        <td class="font-mono text-xs text-slate-400 py-3 px-2">${esc(row.vrNo) || '-'}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(row.my) || '-'}</td>
        <td class="font-mono text-xs font-bold text-indigo-300 py-3 px-2">${esc(row.fy) || '-'}</td>
        <td class="text-center font-mono font-bold text-indigo-300 text-xs py-3 px-2">${esc(row.accountCode) || '-'}</td>
        <td class="text-center py-3 px-2">${typeBadge}</td>
        <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3 px-2">
          <div class="flex items-center justify-center gap-3">
            <button onclick="editOfficeEntry('${escAttr(row.uniqueId)}')" class="text-indigo-400 hover:text-indigo-300 transition ${lockClass}" title="${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button onclick="deleteOfficeEntry('${escAttr(row.uniqueId)}')" class="text-rose-400 hover:text-rose-300 transition btn-delete ${lockClass}" title="${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  toggleOfficeLiabilitiesColumn();

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'off-pagination-info',
      prevId: 'off-btn-prev',
      nextId: 'off-btn-next',
      page: offPage,
      limit: offLimit,
      totalRows: offTotalRows
    });
  }
}

function changePageOffice(dir) {
  const totalPages = Math.ceil(offTotalRows / offLimit) || 1;
  const newPage = offPage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    offPage = newPage;
    loadOfficeData(false, false);
  }
}

// 🎯 Advance Uniform Product Selection Helpers
async function fetchUniformProductsListOffice() {
  const select = document.getElementById('office-product-id');
  const populateSelect = (list) => {
    if (!select) return;
    const prevVal = select.value;
    select.innerHTML = '<option value="">-- Select Product ID --</option>' +
      list.map(p => `<option value="${p.product_id || p.productId}" data-unit-price="${p.unit_price || p.unitPrice || 0}" data-selling-price="${p.selling_price || p.sellingPrice || 0}" data-stock="${p.current_qty || p.currentQty || 0}">${p.product_id || p.productId} - ${p.product_name || p.productName || ''} (${p.size || ''})</option>`).join('');
    if (prevVal) select.value = prevVal;
  };

  if (gUniformProductsCache.length > 0) {
    populateSelect(gUniformProductsCache);
    return gUniformProductsCache;
  }

  try {
    const res = await window.callApi('getUniformData', { page: 1, limit: 1000, forceRefresh: false }, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      gUniformProductsCache = res.data;
      populateSelect(gUniformProductsCache);
    }
  } catch (e) {
    console.warn("Uniform products fetch warning:", e);
  }
  return gUniformProductsCache;
}

function onProductChangeOffice() {
  const select = document.getElementById('office-product-id');
  const opt = select && select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
  if (!opt || !opt.value) return;

  const unitPrice = parseFloat(opt.getAttribute('data-unit-price') || 0);
  const stock = parseInt(opt.getAttribute('data-stock') || 0, 10);

  const priceInput = document.getElementById('office-unit-price');
  if (priceInput) priceInput.value = unitPrice;

  const stockBadge = document.getElementById('office-stock-badge');
  if (stockBadge) {
    stockBadge.textContent = `Stock: ${stock}`;
    stockBadge.classList.remove('hidden');
  }

  const descEl = document.getElementById('office-description');
  if (descEl && !descEl.value.trim()) {
    descEl.value = opt.textContent.trim();
  }

  calculateDebitOffice();
}

function calculateDebitOffice(skipDebitOverwrite = false) {
  const unit = parseFloat(document.getElementById('office-unit')?.value || 1);
  const unitPrice = parseFloat(document.getElementById('office-unit-price')?.value || 0);

  const debitInput = document.getElementById('office-debit');
  if (!skipDebitOverwrite && debitInput && (document.getElementById('office-credit')?.value == 0 || !document.getElementById('office-credit')?.value)) {
    debitInput.value = Math.round(unit * unitPrice * 100) / 100;
  }

  const select = document.getElementById('office-product-id');
  const opt = select && select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
  const profitDisplay = document.getElementById('office-calculated-profit');
  if (opt && opt.value) {
    const sellingPrice = parseFloat(opt.getAttribute('data-selling-price') || 0);
    const profitPerUnit = Math.max(0, sellingPrice - unitPrice);
    const calcProfit = Math.round(unit * profitPerUnit * 100) / 100;
    if (profitDisplay) profitDisplay.textContent = `${Number(calcProfit).toLocaleString('en-US')} MMK`;
  } else if (profitDisplay) {
    profitDisplay.textContent = '0 MMK';
  }
}

async function populateDropdownsOffice(existingCategory = '', existingSubCategory = '') {
  const ctx = getExpenseBookContext();
  const methodSelect = document.getElementById('office-method');
  if (methodSelect) {
    methodSelect.innerHTML = `
      <option value="Cash" selected>Cash</option>
      <option value="Bank">Bank</option>
    `;
  }

  const transferSelect = document.getElementById('office-transfer');
  if (transferSelect) {
    transferSelect.innerHTML = `
      <option value="">-- No Transfer --</option>
      <option value="Main Bank Book">Main Bank Book</option>
      <option value="Main Cash Book">Main Cash Book</option>
    `;
  }

  if (window.COAUI?.bindCoaPicker) {
    await window.COAUI.bindCoaPicker({
      bookScope: ctx.isKitchen ? 'KITCHEN' : 'OFFICE',
      categorySelectId: 'office-category',
      subCategorySelectId: 'office-sub-category',
      coaIdInputId: 'office-coa-id',
      codeDisplayId: 'office-account-code',
      typeDisplayId: 'office-account-type',
      defaultCategory: existingCategory || (ctx.isKitchen ? 'Others' : 'Admin Exp'),
      defaultSubCategory: existingSubCategory || 'General',
      onChange: () => {
        onCategoryChangeOffice();
      }
    });
  }
}

async function onCategoryChangeOffice() {
  const cat = document.getElementById('office-category')?.value || '';
  const ctx = getExpenseBookContext();

  const isUniform = (cat === 'Advance Uniform' || cat === 'Advance Unifrom');
  const isLiabilities = (cat === 'Liabilities') && !ctx.isKitchen;

  const prodBox = document.getElementById('office-product-container');
  const profitBox = document.getElementById('office-profit-preview-container');
  const qtyBox = document.getElementById('office-qty-price-container');
  const liabBox = document.getElementById('office-liabilities-container');

  if (prodBox) prodBox.classList.toggle('hidden', !isUniform);
  if (profitBox) profitBox.classList.toggle('hidden', !isUniform);
  if (qtyBox) qtyBox.classList.toggle('hidden', !isUniform);
  if (liabBox) liabBox.classList.toggle('hidden', !isLiabilities);

  if (isUniform) {
    await fetchUniformProductsListOffice();
  }
}

function onTransferTargetChangeOffice() {
  const ctx = getExpenseBookContext();
  const transSelect = document.getElementById('office-transfer');
  const descInput = document.getElementById('office-description');
  if (transSelect && descInput && transSelect.value) {
    descInput.value = `${ctx.bookName} Transfer to ${transSelect.value}`;
  }
}

async function openAddModalOffice() {
  const form = document.getElementById('office-form');
  if (form) form.reset();

  const ctx = getExpenseBookContext();
  const uidEl = document.getElementById('office-uniqueId');
  if (uidEl) uidEl.value = '';

  const dateEl = document.getElementById('office-date');
  if (dateEl) {
    dateEl.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const debitEl = document.getElementById('office-debit');
  if (debitEl) debitEl.value = 0;

  const creditEl = document.getElementById('office-credit');
  if (creditEl) creditEl.value = 0;

  const profitDisplay = document.getElementById('office-calculated-profit');
  if (profitDisplay) profitDisplay.textContent = '0 MMK';

  await populateDropdownsOffice();

  const titleEl = document.getElementById('office-form-title');
  if (titleEl) {
    titleEl.innerText = `Add ${ctx.label} Expense Entry`;
  }

  document.getElementById('office-modal')?.classList.remove('hidden');
}

function closeOfficeModal() {
  document.getElementById('office-modal')?.classList.add('hidden');
}

async function saveOfficeForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isOfficeSubmitting) return;
  isOfficeSubmitting = true;

  const ctx = getExpenseBookContext();
  const uniqueId = document.getElementById('office-uniqueId')?.value || '';
  const category = document.getElementById('office-category')?.value || 'Admin Exp';
  const subCategory = document.getElementById('office-sub-category')?.value || 'General';
  const coaId = parseInt(document.getElementById('office-coa-id')?.value || '0', 10);
  const rawCode = document.getElementById('office-account-code')?.textContent?.trim() || '';
  const accountCode = rawCode === 'AUTO' ? '' : rawCode;
  const accountType = document.getElementById('office-account-type')?.textContent?.trim() || 'EXPENSE';

  const unit = parseFloat(document.getElementById('office-unit')?.value || 0);
  const unitPrice = parseFloat(document.getElementById('office-unit-price')?.value || 0);
  const productId = document.getElementById('office-product-id')?.value || '';

  let profit = 0;
  if (category === 'Advance Uniform' || category === 'Advance Unifrom') {
    const prodSelect = document.getElementById('office-product-id');
    const prodOpt = prodSelect && prodSelect.selectedIndex >= 0 ? prodSelect.options[prodSelect.selectedIndex] : null;
    if (prodOpt && prodOpt.value) {
      const sellingPrice = parseFloat(prodOpt.getAttribute('data-selling-price') || 0);
      profit = Math.max(0, Math.round(unit * Math.max(0, sellingPrice - unitPrice) * 100) / 100);
    } else {
      const profitText = document.getElementById('office-calculated-profit')?.textContent || '0';
      profit = parseFloat(profitText.replace(/[^0-9.-]+/g, '')) || 0;
    }
  }

  const rawLiab = document.getElementById('office-liabilities')?.value;
  const liabilities = ctx.isKitchen
    ? 0
    : (window.Utils?.parseAccountingNum ? window.Utils.parseAccountingNum(rawLiab) : parseFloat(rawLiab || 0));

  const payload = {
    bookName: ctx.bookName,
    date: document.getElementById('office-date')?.value || '',
    category,
    subCategory,
    sub_category: subCategory,
    description: document.getElementById('office-description')?.value || '',
    method: document.getElementById('office-method')?.value || 'Cash',
    debit: parseFloat(document.getElementById('office-debit')?.value || 0),
    credit: parseFloat(document.getElementById('office-credit')?.value || 0),
    unit,
    unitPrice,
    profit,
    liabilities,
    productId,
    transfer: document.getElementById('office-transfer')?.value || '',
    uniqueId,
    coaId,
    accountCode,
    accountType
  };

  try {
    closeOfficeModal();
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const actionName = uniqueId ? 'updateExpenseEntry' : 'saveExpenseEntry';
    const res = await window.callApi(actionName, payload);

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "စာရင်း သိမ်းဆည်းမှု အောင်မြင်ပါသည်။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadOfficeData(true, true);
    } else {
      throw new Error(res?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မအောင်မြင်ပါ: " + err.message);
  } finally {
    isOfficeSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function editOfficeEntry(uniqueId) {
  const row = offActiveData.find(item => item.uniqueId === uniqueId);
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  const ctx = getExpenseBookContext();
  document.getElementById('office-modal')?.classList.remove('hidden');

  const uidEl = document.getElementById('office-uniqueId');
  if (uidEl) uidEl.value = row.uniqueId || '';

  const dateEl = document.getElementById('office-date');
  if (dateEl) dateEl.value = row.date || '';

  await populateDropdownsOffice(row.category || '', row.subCategory || row.sub_category || '');

  const methodEl = document.getElementById('office-method');
  if (methodEl) methodEl.value = row.method || 'Cash';

  const debitEl = document.getElementById('office-debit');
  if (debitEl) debitEl.value = row.debit || 0;

  const creditEl = document.getElementById('office-credit');
  if (creditEl) creditEl.value = row.credit || 0;

  const unitEl = document.getElementById('office-unit');
  if (unitEl) unitEl.value = row.unit || 0;

  const priceEl = document.getElementById('office-unit-price');
  if (priceEl) priceEl.value = row.unitPrice || 0;

  const liabEl = document.getElementById('office-liabilities');
  if (liabEl) liabEl.value = row.liabilities || 0;

  const transferEl = document.getElementById('office-transfer');
  if (transferEl) transferEl.value = row.transfer || '';

  const descEl = document.getElementById('office-description');
  if (descEl) descEl.value = row.description || '';

  if (row.category === 'Advance Uniform' || row.category === 'Advance Unifrom') {
    await fetchUniformProductsListOffice();
    const pidMatch = String(row.description || '').match(/PID\s*(\d+)/i);
    const prodSelect = document.getElementById('office-product-id');
    if (pidMatch && prodSelect) {
      const formattedPid = `PID ${pidMatch[1].padStart(3, '0')}`;
      prodSelect.value = formattedPid;
    }
    calculateDebitOffice(true);
  }

  const titleEl = document.getElementById('office-form-title');
  if (titleEl) titleEl.innerText = `Edit ${ctx.label} Entry`;
}

async function deleteOfficeEntry(uniqueId) {
  const ctx = getExpenseBookContext();
  if (!confirm(`ဤ ${ctx.label} စာရင်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။`)) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteExpenseEntry', {
      uniqueId,
      bookName: ctx.bookName
    });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "စာရင်း ဖျက်သိမ်းခြင်း အောင်မြင်ပါသည်။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      await loadOfficeData(true, true);
    } else {
      throw new Error(res?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဖျက်သိမ်းမှု အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function exportToCSVOffice() {
  const ctx = getExpenseBookContext();
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const selectedFy = ensureOfficeFyFilterDropdown();
    const searchVal = (document.getElementById('office-search')?.value || '').trim();
    const dateFrom = document.getElementById('office-date-from')?.value || '';
    const dateTo = document.getElementById('office-date-to')?.value || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getExpenseData', {
        bookName: ctx.bookName,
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
    let csv = ctx.isKitchen
      ? "NO,DATE,CATEGORY,SUB CATEGORY,DESCRIPTION,METHOD,DEBIT,CREDIT,BALANCES,TRANSFER,VR NO,MY,FY,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n"
      : "NO,DATE,CATEGORY,SUB CATEGORY,DESCRIPTION,UNIT,UNIT PRICE,METHOD,DEBIT,CREDIT,BALANCES,LIABILITIES,TRANSFER,VR NO,MY,FY,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n";

    allExportRows.forEach((r, idx) => {
      if (ctx.isKitchen) {
        csv += `${idx + 1},${safe(r.date || '')},${safe(r.category || '')},${safe(r.subCategory || r.sub_category || '')},${safe(r.description || '')},${safe(r.method || '')},${r.debit || 0},${r.credit || 0},${r.balances || 0},${safe(r.transfer || '')},${safe(r.vrNo || '')},${safe(r.my || '')},${safe(r.fy || '')},${safe(r.accountCode || '')},${safe(r.accountType || '')},${safe(r.uniqueId || '')}\n`;
      } else {
        csv += `${idx + 1},${safe(r.date || '')},${safe(r.category || '')},${safe(r.subCategory || r.sub_category || '')},${safe(r.description || '')},${r.unit || 0},${r.unitPrice || 0},${safe(r.method || '')},${r.debit || 0},${r.credit || 0},${r.balances || 0},${r.liabilities || 0},${safe(r.transfer || '')},${safe(r.vrNo || '')},${safe(r.my || '')},${safe(r.fy || '')},${safe(r.accountCode || '')},${safe(r.accountType || '')},${safe(r.uniqueId || '')}\n`;
      }
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`${ctx.bookName.replace(/\s+/g, '_')}_${window.Utils.getMMTDateString()}.csv`, csv);
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "CSV Export အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}


// ==============================================================================
// 💵 DOMAIN 3: CASHIER 5 SUB-LEDGERS + TODAY INCOME CONTROLLER (`views/cashier.html`)
// ==============================================================================

var currentCashierSubBook = 'CABank'; // 'CABank' | 'CACash' | 'CAOffice' | 'CAKitchen' | 'CAPayroll' | 'todayIncome'
var caPage = 1;
var caLimit = 20;
var caTotalRows = 0;
var caActiveData = [];
var caFyFilter = '';
var searchTimeoutCashier = null;
var isCashierSubmitting = false;

function updateCaKpiLabels() {
  if (window.UI?.updateKpiLabels) {
    window.UI.updateKpiLabels({
      'ca-total-income': 'TOTAL INCOME (MMK)',
      'ca-total-expense': 'TOTAL EXPENSE (MMK)',
      'ca-balance': 'TOTAL BALANCES (MMK)'
    });
  }
}

function adjustCaKpiFontSizes() {
  if (window.UI?.adjustKpiFontSizes) {
    window.UI.adjustKpiFontSizes(['ca-total-income', 'ca-total-expense', 'ca-balance', 'ca-entries-count'], 24, 12);
  }
}
window.addEventListener('resize', adjustCaKpiFontSizes);

function initCashierView(bookName = 'CABank', useCache = true) {
  switchCashierSubTab(bookName, useCache);
}

function switchCashierSubTab(subTab = 'CABank', useCache = true) {
  currentCashierSubBook = subTab;
  caPage = 1;

  const tabs = ['CABank', 'CACash', 'CAOffice', 'CAKitchen', 'CAPayroll', 'todayIncome'];
  tabs.forEach(key => {
    const btn = document.getElementById(`ca-tab-${key}`);
    if (btn) {
      const isActive = (subTab === key);
      btn.className = `ca-sub-tab-btn w-full justify-center whitespace-nowrap px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
        isActive ? 'bg-sky-500/10 text-white shadow-sm' : 'text-slate-400 hover:text-white hover:bg-slate-800/30'
      }`;
      btn.style.border = isActive ? "1.5px solid #38bdf8" : "none";
    }
  });

  const addBtn = document.getElementById('ca-btn-add');
  if (addBtn) addBtn.classList.toggle('hidden', subTab === 'todayIncome');

  loadCashierData(!useCache);
}

function setQuickDateCashier(mode) {
  if (window.UI?.applyQuickDateFilter) {
    window.UI.applyQuickDateFilter('ca', 'ca-date-from', 'ca-date-to', 'ca-custom-date-popover', mode, () => {
      caPage = 1;
      loadCashierData(false);
    });
  }
}

function toggleCustomDatePopoverCashier(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const pop = document.getElementById('ca-custom-date-popover');
  if (!pop) return;
  pop.style.display = (pop.style.display === 'flex') ? 'none' : 'flex';
}

function onCustomDateChangeCashier() {
  if (window.UI?.updateQuickDateCustomState) {
    window.UI.updateQuickDateCustomState('ca', 'ca-date-from', 'ca-date-to');
  }
  caPage = 1;
  loadCashierData(false);
}

function clearDateFilterCashier() {
  setQuickDateCashier('all');
}

function onSearchInputCashier() {
  if (searchTimeoutCashier) clearTimeout(searchTimeoutCashier);
  searchTimeoutCashier = setTimeout(() => {
    caPage = 1;
    loadCashierData(false);
  }, 350);
}

function ensureCashierFyFilterDropdown() {
  if (window.UI?.populateFyFilterSelect) {
    caFyFilter = window.UI.populateFyFilterSelect('ca-filter-fy', caFyFilter, false);
  }
  return caFyFilter;
}

function onFyFilterChangeCashier() {
  const select = document.getElementById('ca-filter-fy');
  if (select && select.value) {
    caFyFilter = select.value;
    caPage = 1;
    loadCashierData(true);
  }
}

async function loadCashierData(forceRefresh = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  try {
    if (currentCashierSubBook === 'todayIncome') {
      const todayDate = document.getElementById('ca-date-from')?.value || (window.Utils ? window.Utils.getMMTDateString() : '');
      const reqPayload = {
        date: todayDate,
        page: caPage,
        limit: caLimit,
        forceRefresh: Boolean(forceRefresh)
      };

      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('getTodayIncomeForCashier', reqPayload, 'GET');

      if (res && res.success) {
        caActiveData = res.data || [];
        window.caActiveData = caActiveData;
        caTotalRows = Number(res.totalRows ?? caActiveData.length ?? 0);

        let totInc = 0, totExp = 0;
        caActiveData.forEach(r => {
          totInc += Number(r.credit || 0);
          totExp += Number(r.debit || 0);
        });
        renderStatsCashier({ totalIncome: totInc, totalExpense: totExp, balance: totInc - totExp });
        renderCashierTable();
      } else {
        throw new Error(res?.message || "ယနေ့ ဝင်ငွေစာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
      }
      return;
    }

    const selectedFy = ensureCashierFyFilterDropdown();
    const searchVal = (document.getElementById('cashier-search')?.value || '').trim();
    const dateFrom = document.getElementById('ca-date-from')?.value || '';
    const dateTo = document.getElementById('ca-date-to')?.value || '';

    const reqPayload = {
      bookName: currentCashierSubBook,
      fy: selectedFy,
      page: caPage,
      limit: caLimit,
      searchVal,
      dateFrom,
      dateTo,
      forceRefresh: Boolean(forceRefresh)
    };

    const cacheKey = `getCashierData_${JSON.stringify(reqPayload)}`;
    const hasCache = !forceRefresh && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    const res = await window.callApi('getCashierData', reqPayload);

    if (res && res.success) {
      caActiveData = res.data || [];
      window.caActiveData = caActiveData;
      caTotalRows = Number(res.totalRows ?? caActiveData.length ?? 0);

      renderStatsCashier(res.stats || { totalIncome: 0, totalExpense: 0, balance: 0 });
      renderCashierTable();
    } else {
      throw new Error(res?.message || "Cashier စာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }
  } catch (err) {
    console.error("Cashier Load Error:", err);
    if (typeof window.showToast === 'function') {
      window.showToast("ERROR", "Cashier စာရင်း အချက်အလက်များ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderStatsCashier(stats = {}) {
  updateCaKpiLabels();

  const elInc = document.getElementById('ca-total-income');
  const elExp = document.getElementById('ca-total-expense');
  const elBal = document.getElementById('ca-balance');
  const elCount = document.getElementById('ca-entries-count');

  if (elInc) elInc.textContent = window.Utils ? window.Utils.formatMoney(stats.totalIncome || 0) : Number(stats.totalIncome || 0).toLocaleString();
  if (elExp) elExp.textContent = window.Utils ? window.Utils.formatMoney(stats.totalExpense || 0) : Number(stats.totalExpense || 0).toLocaleString();
  if (elBal) elBal.textContent = window.Utils ? window.Utils.formatMoney(stats.balance || 0) : Number(stats.balance || 0).toLocaleString();
  if (elCount) elCount.textContent = (caTotalRows || caActiveData.length || 0).toLocaleString();

  setTimeout(adjustCaKpiFontSizes, 50);
}

function renderCashierTable() {
  const thead = document.getElementById('cashier-table-head');
  const tbody = document.getElementById('cashier-table-body');
  if (!tbody) return;

  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  if (currentCashierSubBook === 'todayIncome') {
    if (thead) {
      thead.innerHTML = `
        <tr class="bg-[#0e172a]">
          <th scope="col" class="w-12 text-center text-slate-400 text-xs py-3">NO</th>
          <th scope="col" class="w-28 text-slate-400 text-xs py-3">DATE</th>
          <th scope="col" class="w-32 text-indigo-400 text-xs py-3">FYID</th>
          <th scope="col" class="min-w-[200px] text-slate-200 text-xs py-3">STUDENT NAME</th>
          <th scope="col" class="w-28 text-slate-400 text-xs py-3">CLASS</th>
          <th scope="col" class="w-32 text-slate-400 text-xs py-3">CATEGORY</th>
          <th scope="col" class="w-36 text-slate-300 text-xs py-3">SUB CATEGORY</th>
          <th scope="col" class="w-24 text-slate-400 text-xs py-3">METHOD</th>
          <th scope="col" class="w-32 text-right text-rose-400 text-xs py-3">REFUND</th>
          <th scope="col" class="w-32 text-right text-emerald-400 text-xs py-3">INCOME</th>
          <th scope="col" class="w-36 text-slate-400 text-xs py-3">VR NO</th>
          <th scope="col" class="min-w-[160px] text-slate-400 text-xs py-3">REMARK</th>
          <th scope="col" class="w-24 text-center text-slate-400 text-xs py-3 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg">INVOICE</th>
        </tr>
      `;
    }

    if (!caActiveData || caActiveData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="13" class="text-center py-8 text-slate-500 font-bold">ယနေ့ ကျောင်းသားဝင်ငွေစာရင်း မရှိသေးပါ။</td></tr>';
    } else {
      tbody.innerHTML = caActiveData.map((row, idx) => {
        const displayNo = (caPage - 1) * caLimit + idx + 1;
        const debitStr = row.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.debit) : Number(row.debit).toLocaleString()) : '-';
        const creditStr = row.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.credit) : Number(row.credit).toLocaleString()) : '-';
        return `
          <tr class="hover:bg-slate-800/30 text-slate-300 border-b border-slate-800/40 text-xs">
            <td class="text-center font-mono font-semibold text-slate-400 py-3 px-2">${displayNo}</td>
            <td class="font-mono py-3 px-2">${esc(row.date) || '-'}</td>
            <td class="font-mono font-bold text-indigo-400 py-3 px-2">${esc(row.fyid) || '-'}</td>
            <td class="font-bold text-slate-100 py-3 px-2 whitespace-nowrap">${esc(row.fyidName) || '-'}</td>
            <td class="py-3 px-2">${esc(row.class) || '-'}</td>
            <td class="py-3 px-2">${esc(row.category) || '-'}</td>
            <td class="font-semibold text-slate-200 py-3 px-2">${esc(row.subCategory || row.sub_category || row.accountName) || '-'}</td>
            <td class="font-semibold py-3 px-2">${esc(row.method) || '-'}</td>
            <td class="text-right font-mono font-bold text-rose-400 py-3 px-2">${debitStr}</td>
            <td class="text-right font-mono font-bold text-emerald-400 py-3 px-2">${creditStr}</td>
            <td class="font-mono text-slate-400 py-3 px-2">${esc(row.vrNo) || '-'}</td>
            <td class="max-w-xs truncate text-slate-400 py-3 px-2" title="${esc(row.remark)}">${esc(row.remark) || '-'}</td>
            <td class="text-center right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg py-3 px-2">
              <button onclick="typeof window.printInvoice === 'function' ? window.printInvoice('${escAttr(row.uniqueId)}') : window.showToast?.('INFO', 'Main Income Book မှ Print ထုတ်နိုင်ပါသည်။')"
                class="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-lg transition" title="Print Invoice">
                <i class="fa-solid fa-print"></i>
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }

    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'ca-pagination-info', prevId: 'ca-btn-prev', nextId: 'ca-btn-next',
        page: caPage, limit: caLimit, totalRows: caTotalRows
      });
    }
    return;
  }

  if (thead) {
    thead.innerHTML = `
      <tr class="bg-[#0e172a]">
        <th scope="col" class="w-12 text-center text-slate-400 text-xs py-3">NO</th>
        <th scope="col" class="w-28 text-slate-400 text-xs py-3">DATE</th>
        <th scope="col" class="w-36 text-amber-300 text-xs py-3">RESPONSIBILITY PERSON</th>
        <th scope="col" class="w-36 text-slate-400 text-xs py-3">CATEGORY</th>
        <th scope="col" class="w-36 text-slate-300 text-xs py-3">SUB CATEGORY</th>
        <th scope="col" class="min-w-[280px] text-slate-400 text-xs py-3">DESCRIPTION</th>
        <th scope="col" class="w-24 text-slate-400 text-xs py-3">METHOD</th>
        <th scope="col" class="w-32 text-right text-emerald-400 text-xs py-3">DEBIT</th>
        <th scope="col" class="w-32 text-right text-rose-400 text-xs py-3">CREDIT</th>
        <th scope="col" class="w-36 text-right text-slate-400 text-xs py-3">BALANCES</th>
        <th scope="col" class="w-32 text-slate-400 text-xs py-3">TRANSFER</th>
        <th scope="col" class="w-32 text-slate-400 text-xs py-3">VR NO</th>
        <th scope="col" class="w-24 text-slate-400 text-xs py-3">MY</th>
        <th scope="col" class="w-28 text-slate-400 text-xs py-3">FY</th>
        <th scope="col" class="w-28 text-center text-indigo-300 font-mono text-xs py-3">CODE</th>
        <th scope="col" class="w-28 text-center text-xs py-3">TYPE</th>
        <th scope="col" class="w-28 text-center text-slate-400 text-xs py-3 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg">ACTION</th>
      </tr>
    `;
  }

  tbody.innerHTML = '';

  if (!caActiveData || caActiveData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="17" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော Cashier စာရင်း မရှိပါ။</td></tr>';
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'ca-pagination-info', prevId: 'ca-btn-prev', nextId: 'ca-btn-next',
        page: caPage, limit: caLimit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';

  tbody.innerHTML = caActiveData.map((row, idx) => {
    const mutation = typeof window.canUserMutateRecord === 'function'
      ? window.canUserMutateRecord(row.date)
      : { allowed: true };

    const isPolicyLocked = !mutation.allowed;
    const isLocked = Boolean(row.isLocked || isViewer || isPolicyLocked);
    const lockClass = isLocked ? "opacity-30 cursor-not-allowed pointer-events-none" : "hover:text-white";
    const lockTitle = row.isLocked ? "Locked (Source book edit required)" : (isPolicyLocked ? mutation.reason : "");
    const disabledAttr = isLocked ? 'disabled' : '';

    const catBadge = typeof window.formatCategoryBadgeHtml === 'function'
      ? window.formatCategoryBadgeHtml(row.category)
      : esc(row.category);

    const typeBadge = typeof window.formatAccountTypeBadgeHtml === 'function'
      ? window.formatAccountTypeBadgeHtml(row.accountType, '')
      : `<span class="coa-type-badge coa-type-${esc(row.accountType || 'EXPENSE')}">${esc(row.accountType || '-')}</span>`;

    const debitStr = row.debit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.debit) : Number(row.debit).toLocaleString()) : '-';
    const creditStr = row.credit > 0 ? (window.Utils ? window.Utils.formatCurrency2(row.credit) : Number(row.credit).toLocaleString()) : '-';
    const balStr = window.Utils ? window.Utils.formatCurrency2(row.balances || 0) : Number(row.balances || 0).toLocaleString();

    const displayNo = (caPage - 1) * caLimit + idx + 1;

    return `
      <tr class="hover:bg-slate-800/30 text-slate-300 border-b border-slate-800/40 text-xs">
        <td class="text-center font-mono font-semibold text-slate-400 py-3 px-2">${displayNo}</td>
        <td class="font-mono py-3 px-2">${esc(row.date) || '-'}</td>
        <td class="font-bold text-amber-300 py-3 px-2">${esc(row.respPerson || row.responsibility_person) || '-'}</td>
        <td class="py-3 px-2">${catBadge}</td>
        <td class="font-semibold text-slate-200 py-3 px-2">${esc(row.subCategory || row.sub_category) || '-'}</td>
        <td class="font-bold text-slate-100 max-w-xs truncate py-3 px-2" title="${esc(row.description)}">${esc(row.description) || '-'}</td>
        <td class="font-semibold py-3 px-2">${esc(row.method) || '-'}</td>
        <td class="text-right font-mono font-bold text-emerald-400 py-3 px-2">${debitStr}</td>
        <td class="text-right font-mono font-bold text-rose-400 py-3 px-2">${creditStr}</td>
        <td class="text-right font-mono font-bold text-indigo-400 py-3 px-2">${balStr}</td>
        <td class="py-3 px-2 text-indigo-400 text-xs">${esc(row.transfer) || '-'}</td>
        <td class="font-mono text-slate-400 py-3 px-2">${esc(row.vrNo) || '-'}</td>
        <td class="font-mono py-3 px-2">${esc(row.my) || '-'}</td>
        <td class="font-mono font-bold text-indigo-300 py-3 px-2">${esc(row.fy) || '-'}</td>
        <td class="text-center font-mono font-bold text-indigo-300 text-xs py-3 px-2">${esc(row.accountCode) || '-'}</td>
        <td class="text-center py-3 px-2">${typeBadge}</td>
        <td class="text-center right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg py-3 px-2">
          <div class="flex items-center justify-center gap-2">
            <button onclick="editCashierEntry('${escAttr(row.uniqueId)}')" class="p-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 rounded-lg transition ${lockClass}" title="Edit ${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button onclick="deleteCashierEntry('${escAttr(row.uniqueId)}')" class="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg transition btn-delete ${lockClass}" title="Delete ${lockTitle}" ${disabledAttr}>
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'ca-pagination-info',
      prevId: 'ca-btn-prev',
      nextId: 'ca-btn-next',
      page: caPage,
      limit: caLimit,
      totalRows: caTotalRows
    });
  }
}

function changePageCashier(dir) {
  const totalPages = Math.ceil(caTotalRows / caLimit) || 1;
  const newPage = caPage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    caPage = newPage;
    loadCashierData(false);
  }
}

async function populateDropdownsCashier(existingCategory = '', existingSubCategory = '') {
  const methodSelect = document.getElementById('ca-method');
  if (methodSelect) {
    const isBank = currentCashierSubBook === 'CABank';
    methodSelect.innerHTML = `
      <option value="Cash" ${!isBank ? 'selected' : ''}>Cash</option>
      <option value="Bank" ${isBank ? 'selected' : ''}>Bank</option>
    `;
  }

  const transferSelect = document.getElementById('ca-transfer');
  if (transferSelect) {
    const options = ["CABank", "CACash", "CAOffice", "CAKitchen", "CAPayroll"].filter(b => b !== currentCashierSubBook);
    transferSelect.innerHTML = '<option value="">-- No Transfer --</option>' +
      options.map(t => `<option value="${t}">${t}</option>`).join('');
  }

  if (window.COAUI?.bindCoaPicker) {
    await window.COAUI.bindCoaPicker({
      bookScope: 'CASHIER',
      categorySelectId: 'ca-category',
      subCategorySelectId: 'ca-sub-category',
      coaIdInputId: 'ca-coa-id',
      codeDisplayId: 'ca-account-code',
      typeDisplayId: 'ca-account-type',
      defaultCategory: existingCategory || 'Income',
      defaultSubCategory: existingSubCategory || 'General',
      onChange: () => {
        onCategoryChangeCashier();
      }
    });
  }
}

function onCategoryChangeCashier() {
  autoFillTransferDescriptionCashier();
}

function onTransferTargetChangeCashier() {
  autoFillTransferDescriptionCashier();
}

function autoFillTransferDescriptionCashier() {
  const cat = document.getElementById('ca-category')?.value;
  const transferTo = document.getElementById('ca-transfer')?.value;
  const descEl = document.getElementById('ca-description');

  if (cat === 'Transfer' && transferTo && descEl) {
    descEl.value = `[${currentCashierSubBook} Transfer to ${transferTo}] `;
  }
}

async function openAddModalCashier() {
  const form = document.getElementById('cashier-form');
  if (form) form.reset();

  const uidEl = document.getElementById('ca-uniqueId');
  if (uidEl) uidEl.value = '';

  const dateEl = document.getElementById('ca-date');
  if (dateEl) {
    dateEl.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const debitEl = document.getElementById('ca-debit');
  if (debitEl) debitEl.value = 0;

  const creditEl = document.getElementById('ca-credit');
  if (creditEl) creditEl.value = 0;

  await populateDropdownsCashier();

  const titleEl = document.getElementById('ca-form-title');
  if (titleEl) titleEl.textContent = `Add Cashier Entry (${currentCashierSubBook})`;

  document.getElementById('cashier-modal')?.classList.remove('hidden');
}

function closeCashierModal() {
  document.getElementById('cashier-modal')?.classList.add('hidden');
}

async function saveCashierForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isCashierSubmitting) return;
  isCashierSubmitting = true;

  const uniqueId = document.getElementById('ca-uniqueId')?.value || '';
  const coaId = parseInt(document.getElementById('ca-coa-id')?.value || '0', 10);
  const rawCode = document.getElementById('ca-account-code')?.textContent?.trim() || '';
  const accountCode = rawCode === 'AUTO' ? '' : rawCode;
  const accountType = document.getElementById('ca-account-type')?.textContent?.trim() || 'EXPENSE';

  const payload = {
    uniqueId,
    bookName: currentCashierSubBook,
    date: document.getElementById('ca-date')?.value || '',
    respPerson: document.getElementById('ca-resp-person')?.value || '',
    category: document.getElementById('ca-category')?.value || 'Income',
    subCategory: document.getElementById('ca-sub-category')?.value || 'General',
    sub_category: document.getElementById('ca-sub-category')?.value || 'General',
    method: document.getElementById('ca-method')?.value || 'Cash',
    transfer: document.getElementById('ca-transfer')?.value || '',
    debit: window.Utils ? window.Utils.parseCleanNum(document.getElementById('ca-debit')?.value) : parseFloat(document.getElementById('ca-debit')?.value || 0),
    credit: window.Utils ? window.Utils.parseCleanNum(document.getElementById('ca-credit')?.value) : parseFloat(document.getElementById('ca-credit')?.value || 0),
    description: document.getElementById('ca-description')?.value || '',
    coaId,
    accountCode,
    accountType
  };

  try {
    closeCashierModal();
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const actionName = uniqueId ? 'updateCashierEntry' : 'saveCashierEntry';
    const res = await window.callApi(actionName, payload);

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'Cashier စာရင်း သိမ်းဆည်းပြီးပါပြီ။');
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      loadCashierData(true);
    } else {
      if (typeof window.showToast === 'function') window.showToast('ERROR', res?.message || 'သိမ်းဆည်းမှု မအောင်မြင်ပါ။');
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast('ERROR', `အမှားအယွင်း ဖြစ်ပေါ်ခဲ့သည်: ${err.message}`);
  } finally {
    isCashierSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function editCashierEntry(uniqueId) {
  const row = caActiveData.find(item => item.uniqueId === uniqueId);
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  document.getElementById('cashier-modal')?.classList.remove('hidden');

  const uidEl = document.getElementById('ca-uniqueId');
  if (uidEl) uidEl.value = row.uniqueId || '';

  const dateEl = document.getElementById('ca-date');
  if (dateEl) dateEl.value = row.date || '';

  const respEl = document.getElementById('ca-resp-person');
  if (respEl) respEl.value = row.respPerson || row.responsibility_person || '';

  await populateDropdownsCashier(row.category || '', row.subCategory || row.sub_category || '');

  const methodEl = document.getElementById('ca-method');
  if (methodEl) methodEl.value = row.method || 'Cash';

  const transferEl = document.getElementById('ca-transfer');
  if (transferEl) transferEl.value = row.transfer || '';

  const debitEl = document.getElementById('ca-debit');
  if (debitEl) debitEl.value = row.debit || 0;

  const creditEl = document.getElementById('ca-credit');
  if (creditEl) creditEl.value = row.credit || 0;

  const descEl = document.getElementById('ca-description');
  if (descEl) descEl.value = row.description || '';

  const titleEl = document.getElementById('ca-form-title');
  if (titleEl) titleEl.textContent = `Edit Entry (${currentCashierSubBook})`;
}

async function deleteCashierEntry(uniqueId) {
  if (!confirm("ဤ Cashier စာရင်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteCashierEntry', {
      uniqueId,
      bookName: currentCashierSubBook
    });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'Cashier စာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။');
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      loadCashierData(true);
    } else {
      if (typeof window.showToast === 'function') window.showToast('ERROR', res?.message || 'ဖျက်သိမ်းမှု မအောင်မြင်ပါ။');
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast('ERROR', `ဖျက်သိမ်းမှု အမှား: ${err.message}`);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function exportToCSVCashier() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const selectedFy = ensureCashierFyFilterDropdown();
    const searchVal = (document.getElementById('cashier-search')?.value || '').trim();
    const dateFrom = document.getElementById('ca-date-from')?.value || '';
    const dateTo = document.getElementById('ca-date-to')?.value || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getCashierData', {
        bookName: currentCashierSubBook,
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
    let csv = "NO,DATE,RESPONSIBILITY PERSON,CATEGORY,SUB CATEGORY,DESCRIPTION,METHOD,DEBIT,CREDIT,BALANCES,TRANSFER,VR NO,MY,FY,ACCOUNT CODE,ACCOUNT TYPE,UNIQUEID\n";

    allExportRows.forEach((r, idx) => {
      csv += `${idx + 1},` +
        `${safe(r.date || '')},` +
        `${safe(r.respPerson || r.responsibility_person || '')},` +
        `${safe(r.category || '')},` +
        `${safe(r.subCategory || r.sub_category || '')},` +
        `${safe(r.description || '')},` +
        `${safe(r.method || '')},` +
        `${r.debit || 0},` +
        `${r.credit || 0},` +
        `${r.balances || 0},` +
        `${safe(r.transfer || '')},` +
        `${safe(r.vrNo || '')},` +
        `${safe(r.my || '')},` +
        `${safe(r.fy || '')},` +
        `${safe(r.accountCode || '')},` +
        `${safe(r.accountType || '')},` +
        `${safe(r.uniqueId || '')}\n`;
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`${currentCashierSubBook}_export_${window.Utils.getMMTDateString()}.csv`, csv);
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "CSV Export အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}


// ==============================================================================
// 🌐 GLOBAL EXPORTS (Matches all HTML onclick, onchange & oninput attributes)
// ==============================================================================

// Domain 1: Main Bank & Cash
window.switchSubBook = switchSubBook;
window.loadBankCashKitData = loadBankCashKitData;
window.openAddModalBankCashKit = openAddModalBankCashKit;
window.closeBankCashKitModal = closeBankCashKitModal;
window.saveBankCashKitForm = saveBankCashKitForm;
window.editBankCashKitEntry = editBankCashKitEntry;
window.deleteBankCashKitEntry = deleteBankCashKitEntry;
window.onSearchInputBankCashKit = onSearchInputBankCashKit;
window.clearDateFilterBCK = clearDateFilterBCK;
window.changePageBankCashKit = changePageBankCashKit;
window.exportToCSVBankCashKit = exportToCSVBankCashKit;
window.onCategoryChangeBCK = onCategoryChangeBCK;
window.onTransferTargetChangeBCK = onTransferTargetChangeBCK;
window.updateBckKpiLabels = updateBckKpiLabels;
window.adjustBckKpiFontSizes = adjustBckKpiFontSizes;
window.onFyFilterChangeBCK = onFyFilterChangeBCK;
window.setQuickDateBCK = setQuickDateBCK;
window.toggleCustomDatePopoverBCK = toggleCustomDatePopoverBCK;
window.onCustomDateChangeBCK = onCustomDateChangeBCK;

// Domain 2: Office & Kitchen
window.switchExpenseBook = switchExpenseBook;
window.getExpenseBookContext = getExpenseBookContext;
window.loadOfficeData = loadOfficeData;
window.openAddModalOffice = openAddModalOffice;
window.closeOfficeModal = closeOfficeModal;
window.saveOfficeForm = saveOfficeForm;
window.editOfficeEntry = editOfficeEntry;
window.deleteOfficeEntry = deleteOfficeEntry;
window.exportToCSVOffice = exportToCSVOffice;
window.onCategoryChangeOffice = onCategoryChangeOffice;
window.onTransferTargetChangeOffice = onTransferTargetChangeOffice;
window.onProductChangeOffice = onProductChangeOffice;
window.calculateDebitOffice = calculateDebitOffice;
window.onSearchInputOffice = onSearchInputOffice;
window.clearDateFilterOffice = clearDateFilterOffice;
window.changePageOffice = changePageOffice;
window.updateOffKpiLabels = updateOffKpiLabels;
window.adjustOffKpiFontSizes = adjustOffKpiFontSizes;
window.onFyFilterChangeOffice = onFyFilterChangeOffice;
window.setQuickDateOffice = setQuickDateOffice;
window.toggleCustomDatePopoverOffice = toggleCustomDatePopoverOffice;
window.onCustomDateChangeOffice = onCustomDateChangeOffice;
window.toggleOfficeLiabilitiesColumn = toggleOfficeLiabilitiesColumn;
window.fetchUniformProductsListOffice = fetchUniformProductsListOffice;

// Domain 3: Cashier 5 Sub-Ledgers
window.initCashierView = initCashierView;
window.switchCashierSubTab = switchCashierSubTab;
window.loadCashierData = loadCashierData;
window.openAddModalCashier = openAddModalCashier;
window.closeCashierModal = closeCashierModal;
window.saveCashierForm = saveCashierForm;
window.editCashierEntry = editCashierEntry;
window.deleteCashierEntry = deleteCashierEntry;
window.exportToCSVCashier = exportToCSVCashier;
window.onSearchInputCashier = onSearchInputCashier;
window.clearDateFilterCashier = clearDateFilterCashier;
window.changePageCashier = changePageCashier;
window.onCategoryChangeCashier = onCategoryChangeCashier;
window.onTransferTargetChangeCashier = onTransferTargetChangeCashier;
window.onFyFilterChangeCashier = onFyFilterChangeCashier;
window.setQuickDateCashier = setQuickDateCashier;
window.toggleCustomDatePopoverCashier = toggleCustomDatePopoverCashier;
window.onCustomDateChangeCashier = onCustomDateChangeCashier;
window.updateCaKpiLabels = updateCaKpiLabels;
window.adjustCaKpiFontSizes = adjustCaKpiFontSizes;
