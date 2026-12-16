/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - STUDENT POCKET MONEY & WALLET CONTROLLER (V2.3)
 * File: frontend/js/modules/student-money.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : String(s || ''));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmt = (v) => (typeof Utils.formatMoney === 'function' ? Utils.formatMoney(num(v), 0) : num(v).toLocaleString('en-US'));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));

  let stmPage = 1;
  const stmLimit = 20;
  let stmTotalRows = 0;
  let stmActiveData = [];
  let stmViewMode = 'all'; // 'all' | 'depositors'
  let searchTimer = null;
  let lookupTimer = null;

  // 🛡️ STATE GUARDIAN: Prevents DOM text debounce race conditions
  let gSelectedStudentWallet = {
    studentId: null,
    name: '',
    fyid: '',
    studentClass: '',
    balance: 0,
    isResolved: false
  };

  // ==============================================================================
  // 1. INITIALIZATION & VIEW CONTROLLER
  // ==============================================================================

  async function initStudentMoneyView() {
    stmPage = 1;
    stmViewMode = 'all';

    const fySel = document.getElementById('stm-filter-fy');
    if (fySel) {
      const fys = typeof Utils.getDynamicFiscalYears === 'function'
        ? Utils.getDynamicFiscalYears()
        : ['2025-2026', '2026-2027', '2027-2028'];
      const currentFy = typeof Utils.getCurrentAcademicYear === 'function'
        ? Utils.getCurrentAcademicYear()
        : '2026-2027';

      fySel.innerHTML = fys.map(f => `<option value="${esc(f)}" ${f === currentFy ? 'selected' : ''}>FY ${esc(f)}</option>`).join('');
    }

    await Promise.all([
      loadStudentMoneyData(false),
      loadSpmmsReconciliationCard()
    ]);
  }

  function getSelectedFy() {
    const sel = document.getElementById('stm-filter-fy');
    return (sel && sel.value) ? sel.value.trim() : (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '2026-2027');
  }

  function onStmFilterChange() {
    stmPage = 1;
    loadStudentMoneyData(true);
    loadSpmmsReconciliationCard();
  }

  function onStmSearchInput() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      stmPage = 1;
      loadStudentMoneyData(true);
    }, 350);
  }

  function toggleStmViewMode(mode) {
    stmViewMode = mode;
    stmPage = 1;

    const btnAll = document.getElementById('stm-btn-view-all');
    const btnDep = document.getElementById('stm-btn-view-depositors');

    if (btnAll && btnDep) {
      if (mode === 'all') {
        btnAll.className = 'px-3.5 py-1.5 rounded-lg text-xs font-black transition bg-sky-500/15 text-sky-300 border border-sky-500/30';
        btnDep.className = 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition text-slate-400 hover:text-white border border-transparent';
      } else {
        btnDep.className = 'px-3.5 py-1.5 rounded-lg text-xs font-black transition bg-indigo-500/15 text-indigo-300 border border-indigo-500/30';
        btnAll.className = 'px-3.5 py-1.5 rounded-lg text-xs font-bold transition text-slate-400 hover:text-white border border-transparent';
      }
    }

    loadStudentMoneyData(true);
  }

  // ==============================================================================
  // 2. DATA LOADER & TABLE RENDERING
  // ==============================================================================

  async function loadStudentMoneyData(forceRefresh = false) {
    const tbody = document.getElementById('stm-table-body');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="10" class="text-center py-8 text-slate-500"><i class="fa-solid fa-spinner fa-spin mr-2"></i>မုန့်ဖိုးစာရင်းများအား ဆွဲယူနေပါသည်...</td></tr>';

    const fy = getSelectedFy();
    const searchVal = (document.getElementById('stm-search-input')?.value || '').trim();
    const balanceFilter = document.getElementById('stm-filter-balance')?.value || '';

    try {
      const res = await window.callApi('getStudentMoneyData', {
        fy,
        page: stmPage,
        limit: stmLimit,
        searchVal,
        balanceFilter,
        viewMode: stmViewMode,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success) throw new Error(res?.message || 'မုန့်ဖိုးစာရင်း ရယူ၍ မရပါ။');

      stmActiveData = res.data || [];
      stmTotalRows = num(res.totalRows || stmActiveData.length);

      renderStmTable();
      renderStmStats(res.stats || {});
      renderStmPagination();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="10" class="text-center py-6 text-rose-400">Error: ${esc(err.message)}</td></tr>`;
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    }
  }

  function renderStmStats(stats) {
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = `${fmt(val)} MMK`;
    };

    setVal('stm-stat-deposit', stats.totalIncome);
    setVal('stm-stat-withdraw', stats.totalExpense);
    setVal('stm-stat-trust', stats.balance);
    setVal('stm-stat-finance', stats.financeVaultCash);
    setVal('stm-stat-pm', stats.pmCashierCash);

    const depCountEl = document.getElementById('stm-stat-active-count');
    if (depCountEl) depCountEl.textContent = `${fmt(stats.activeDepositors)} ဦး`;
  }

  function renderStmTable() {
    const tbody = document.getElementById('stm-table-body');
    if (!tbody) return;

    if (stmActiveData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="text-center py-8 text-slate-500">ရှာဖွေမှုနှင့် ကိုက်ညီသော မုန့်ဖိုးစာရင်း မရှိပါ။</td></tr>';
      return;
    }

    const isDepMode = stmViewMode === 'depositors';
    const offset = (stmPage - 1) * stmLimit;

    if (isDepMode) {
      tbody.innerHTML = stmActiveData.map((r, i) => `
        <tr class="hover:bg-slate-800/30 transition border-b border-slate-800/40">
          <td class="p-3 text-center text-slate-500 font-mono">${offset + i + 1}</td>
          <td class="p-3 font-mono font-bold text-sky-400">${esc(r.fyid || r.studentId)}</td>
          <td class="p-3 font-bold text-slate-100">${esc(r.name || r.fyidName)}</td>
          <td class="p-3 text-slate-400">${esc(r.class || r.grade)}</td>
          <td class="p-3 text-right font-mono text-emerald-400">${fmt(r.debit)}</td>
          <td class="p-3 text-right font-mono text-rose-400">${fmt(r.credit)}</td>
          <td class="p-3 text-right font-mono font-black text-sky-300">${fmt(r.balance)} MMK</td>
          <td class="p-3 text-center">
            <button type="button" onclick="openStudentMoneyModal('Withdraw', { studentId: ${r.studentId}, name: '${esc(r.name)}', fyid: '${esc(r.fyid)}', balance: ${r.balance} })"
              class="px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-300 border border-sky-500/30 hover:bg-sky-500/20 text-xs font-bold transition">
              <i class="fa-solid fa-money-bill-transfer mr-1"></i>ထုတ်ပေးမည်
            </button>
          </td>
        </tr>
      `).join('');
    } else {
      tbody.innerHTML = stmActiveData.map((r, i) => {
        const d = num(r.debit);
        const c = num(r.credit);
        const isTransfer = String(r.remark || '').includes('[Finance Transfer]');

        return `
          <tr class="hover:bg-slate-800/30 transition border-b border-slate-800/40">
            <td class="p-3 text-center text-slate-500 font-mono">${offset + i + 1}</td>
            <td class="p-3 font-mono text-slate-400">${esc(r.date)}</td>
            <td class="p-3 font-mono font-bold text-amber-400">${r.student_id ? esc(r.fyid || r.student_id) : '<span class="text-indigo-400">[VAULT]</span>'}</td>
            <td class="p-3 font-bold text-slate-100">${esc(r.fyid_name || r.name || '-')}</td>
            <td class="p-3 text-slate-400">${esc(r.class || '-')}</td>
            <td class="p-3 text-right font-mono font-bold text-emerald-400">${d > 0 ? fmt(d) : '-'}</td>
            <td class="p-3 text-right font-mono font-bold text-rose-400">${c > 0 ? fmt(c) : '-'}</td>
            <td class="p-3 text-right font-mono text-slate-300">${fmt(r.balances)}</td>
            <td class="p-3 text-slate-400 truncate max-w-xs" title="${esc(r.remark)}">${esc(r.remark || '-')}</td>
            <td class="p-3 text-center">
              ${!isTransfer ? `
                <button type="button" onclick="deleteStudentMoneyRecord('${esc(r.uniqueId || r.uniqueid)}')"
                  class="px-2 py-1 rounded bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 text-[11px] font-bold transition cursor-pointer" title="Delete">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              ` : '<span class="text-slate-600">-</span>'}
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  function renderStmPagination() {
    const el = document.getElementById('stm-pagination');
    if (!el) return;

    const totalPages = Math.ceil(stmTotalRows / stmLimit) || 1;
    el.innerHTML = `
      <span>Showing ${(stmPage - 1) * stmLimit + 1} - ${Math.min(stmTotalRows, stmPage * stmLimit)} of <strong class="text-white">${stmTotalRows}</strong></span>
      <div class="flex items-center gap-1.5">
        <button type="button" ${stmPage <= 1 ? 'disabled' : ''} onclick="changeStmPage(-1)" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-white transition font-bold cursor-pointer">Prev</button>
        <span class="px-2 py-1 bg-[#060c18] border border-slate-700 rounded-lg text-xs font-mono font-bold text-sky-400">${stmPage} / ${totalPages}</span>
        <button type="button" ${stmPage >= totalPages ? 'disabled' : ''} onclick="changeStmPage(1)" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-white transition font-bold cursor-pointer">Next</button>
      </div>
    `;
  }

  function changeStmPage(delta) {
    const totalPages = Math.ceil(stmTotalRows / stmLimit) || 1;
    const next = stmPage + delta;
    if (next >= 1 && next <= totalPages) {
      stmPage = next;
      loadStudentMoneyData(false);
    }
  }

  // ==============================================================================
  // 3. SPMMS RECONCILIATION CARD CONTROLLER
  // ==============================================================================

  async function loadSpmmsReconciliationCard() {
    const cardEl = document.getElementById('spmms-reconciliation-card');
    if (!cardEl) return;

    try {
      const fy = getSelectedFy();
      const res = await window.callApi('getSpmmsReconciliation', { fy });
      if (res && res.success && res.data) {
        const d = res.data;
        const isMatched = d.isMatched;

        cardEl.className = `p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-4 transition shadow-xl ${
          isMatched
            ? 'bg-emerald-500/10 border-emerald-500/30'
            : 'bg-rose-500/10 border-rose-500/30'
        }`;

        cardEl.innerHTML = `
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl flex items-center justify-center text-lg ${
              isMatched ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
            }">
              <i class="fa-solid ${isMatched ? 'fa-scale-balanced' : 'fa-triangle-exclamation'}"></i>
            </div>
            <div>
              <h4 class="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
                SPMMS 3-Ledgers Cash Reconciliation
                <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                  isMatched ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                }">${isMatched ? 'MATCHED (100% ညီသည်)' : 'VARIANCE DETECTED (ကွာဟနေသည်)'}</span>
              </h4>
              <p class="text-[11px] text-slate-400">ကျောင်းသားအပ်ငွေလက်ကျန် = (Finance Vault ငွေသား + PM Cashier လက်ဝယ်ငွေသား)</p>
            </div>
          </div>

          <div class="flex items-center gap-6 text-right">
            <div>
              <span class="text-[10px] text-slate-400 font-bold block">SCHOOL TRUST BAL:</span>
              <strong class="text-xs font-mono font-bold text-white">${fmt(d.totalVirtual)} MMK</strong>
            </div>
            <div>
              <span class="text-[10px] text-slate-400 font-bold block">TOTAL PHYSICAL CASH:</span>
              <strong class="text-xs font-mono font-bold text-emerald-400">${fmt(d.totalPhysicalCash)} MMK</strong>
            </div>
            <div>
              <span class="text-[10px] text-slate-400 font-bold block">VARIANCE:</span>
              <strong class="text-xs font-mono font-black ${isMatched ? 'text-slate-400' : 'text-rose-400'}">${fmt(d.variance)} MMK</strong>
            </div>
          </div>
        `;
      }
    } catch (e) {
      console.warn('[SPMMS Reconciliation Card Error]:', e);
    }
  }

  // ==============================================================================
  // 4. MODALS & SUBMISSIONS (RACE-CONDITION SAFEGUARDED)
  // ==============================================================================

  function resetSelectedStudentWalletState() {
    gSelectedStudentWallet = {
      studentId: null,
      name: '',
      fyid: '',
      studentClass: '',
      balance: 0,
      isResolved: false
    };
  }

  async function openStudentMoneyModal(type = 'Deposit', prefill = null) {
    resetSelectedStudentWalletState();

    const modal = document.getElementById('stm-modal');
    const titleEl = document.getElementById('stm-modal-title');
    const typeInp = document.getElementById('stm-entry-type');
    const dateInp = document.getElementById('stm-date');

    if (typeInp) typeInp.value = type;
    if (titleEl) titleEl.textContent = `${type} မုန့်ဖိုးစာရင်းသွင်းခြင်း`;
    if (dateInp) dateInp.value = getTodayMMT();

    const isWithdraw = type === 'Withdraw';
    const isTransfer = type.includes('Transfer');

    const stuBox = document.getElementById('stm-student-fields-box');
    const transferBox = document.getElementById('stm-transfer-fields-box');

    if (stuBox) stuBox.classList.toggle('hidden', isTransfer);
    if (transferBox) transferBox.classList.toggle('hidden', !isTransfer);

    if (prefill && prefill.studentId) {
      gSelectedStudentWallet = {
        studentId: prefill.studentId,
        name: prefill.name || '',
        fyid: prefill.fyid || '',
        studentClass: prefill.class || '',
        balance: num(prefill.balance),
        isResolved: true
      };
      updateStudentWalletUIFromState();
    } else {
      updateStudentWalletUIFromState();
    }

    if (modal) modal.classList.remove('hidden');
  }

  function closeStudentMoneyModal() {
    resetSelectedStudentWalletState();
    document.getElementById('stm-modal')?.classList.add('hidden');
  }

  function onStudentIdSearchInput(rawVal) {
    const val = String(rawVal || '').trim();
    if (lookupTimer) clearTimeout(lookupTimer);

    if (!val) {
      resetSelectedStudentWalletState();
      updateStudentWalletUIFromState();
      return;
    }

    lookupTimer = setTimeout(async () => {
      const fy = getSelectedFy();
      try {
        const res = await window.callApi('getStudentWalletBalance', { studentId: val, fy });
        if (res && res.success && res.data) {
          const d = res.data;
          gSelectedStudentWallet = {
            studentId: d.studentId,
            name: d.name || d.fyidName,
            fyid: d.fyid,
            studentClass: d.class,
            balance: num(d.netBalance || d.balance),
            isResolved: true
          };
        } else {
          resetSelectedStudentWalletState();
        }
      } catch (e) {
        resetSelectedStudentWalletState();
      } finally {
        updateStudentWalletUIFromState();
      }
    }, 300);
  }

  function updateStudentWalletUIFromState() {
    const stu = gSelectedStudentWallet;
    const nameEl = document.getElementById('stm-student-name');
    const balEl = document.getElementById('stm-wallet-live-amount');
    const idInp = document.getElementById('stm-student-id');

    if (idInp && stu.studentId && !idInp.value) {
      idInp.value = stu.studentId;
    }
    if (nameEl) {
      nameEl.textContent = stu.isResolved ? `${stu.name} (${stu.studentClass})` : (stu.studentId ? 'ကျောင်းသား ရှာမတွေ့ပါ' : '-');
      nameEl.className = stu.isResolved ? 'font-bold text-white' : 'font-bold text-slate-500';
    }
    if (balEl) {
      balEl.textContent = `${fmt(stu.balance)} MMK`;
      balEl.className = stu.balance > 0 ? 'font-black font-mono text-emerald-400' : 'font-black font-mono text-slate-500';
    }
  }

  async function saveStudentMoneyForm(e) {
    if (e && e.preventDefault) e.preventDefault();

    const type = document.getElementById('stm-entry-type')?.value || 'Deposit';
    const isTransfer = type.includes('Transfer');
    const isWithdraw = type === 'Withdraw';

    const date = document.getElementById('stm-date')?.value || getTodayMMT();
    const amount = num(document.getElementById('stm-amount')?.value);
    const method = document.getElementById('stm-method')?.value || 'Cash';
    const remark = (document.getElementById('stm-remark')?.value || '').trim();

    if (amount <= 0) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'ငွေပမာဏ အတိအကျ ဖြည့်သွင်းပါ။');
      return;
    }

    let payload = {
      date,
      entryType: type,
      method,
      remark,
      fy: getSelectedFy()
    };

    if (isTransfer) {
      payload.credit = amount;
      payload.category = 'PM Cashier Transfer';
      payload.responsibilityPerson = document.getElementById('stm-transfer-resp')?.value || 'Cashier 1';
    } else {
      // 🛡️ RACE-CONDITION SAFEGUARD: Verify using internal state variable
      const stu = gSelectedStudentWallet;
      if (!stu.isResolved || !stu.studentId) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'ကျောင်းသား ID မှန်ကန်စွာ ရွေးချယ်ပေးပါ။');
        return;
      }

      if (isWithdraw) {
        if (amount > stu.balance) {
          if (typeof window.showToast === 'function') {
            window.showToast('ERROR', `ထုတ်ယူငွေ ကျော်လွန်နေပါသည်! ကျောင်းသားတွင် လက်ကျန် (${fmt(stu.balance)} MMK) သာ ရှိပါသည်။`);
          }
          return;
        }
        payload.credit = amount;
        payload.debit = 0;
      } else {
        payload.debit = amount;
        payload.credit = 0;
      }

      payload.studentId = stu.studentId;
      payload.name = stu.name;
      payload.fyid = stu.fyid;
      payload.class = stu.studentClass;
    }

    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    try {
      const res = await window.callApi('saveStudentMoneyEntry', payload);
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'မုန့်ဖိုးစာရင်း သိမ်းဆည်းပြီးပါပြီ။');
        closeStudentMoneyModal();
        await loadStudentMoneyData(true);
        await loadSpmmsReconciliationCard();
      } else {
        throw new Error(res?.message || 'စာရင်းသွင်း၍ မရပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function deleteStudentMoneyRecord(uniqueId) {
    if (!confirm('ဤမုန့်ဖိုးစာရင်းအား ဖျက်သိမ်းမည်မှာ သေချာပါသလား?')) return;

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('deleteStudentMoneyEntry', { uniqueId });
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', 'စာရင်း ဖျက်သိမ်းပြီးပါပြီ။');
        await loadStudentMoneyData(true);
        await loadSpmmsReconciliationCard();
      } else {
        throw new Error(res?.message || 'ဖျက်သိမ်း၍ မရပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  function exportStudentMoneyCsv() {
    const safe = Utils.safeCsvCell || (v => `"${String(v || '').replace(/"/g, '""')}"`);
    const today = Utils.getMMTDateString ? Utils.getMMTDateString() : '';
    const fy = getSelectedFy();

    if (stmActiveData.length === 0) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် ဒေတာ မရှိပါ။');
      return;
    }

    const lines = [];
    if (stmViewMode === 'depositors') {
      lines.push(['NO', 'FYID', 'STUDENT NAME', 'CLASS', 'TOTAL DEPOSIT', 'TOTAL WITHDRAW', 'NET BALANCE'].map(safe).join(','));
      stmActiveData.forEach((r, idx) => {
        lines.push([idx + 1, safe(r.fyid || r.studentId), safe(r.name || r.fyidName), safe(r.class), r.debit, r.credit, r.balance].join(','));
      });
      Utils.downloadCsvFile(`student_depositors_${fy}_${today}.csv`, lines.join('\n'));
    } else {
      lines.push(['NO', 'DATE', 'ID', 'STUDENT NAME', 'CLASS', 'DEBIT', 'CREDIT', 'BALANCES', 'REMARK'].map(safe).join(','));
      stmActiveData.forEach((r, idx) => {
        lines.push([idx + 1, safe(r.date), safe(r.fyid || r.student_id), safe(r.fyid_name || r.name), safe(r.class), r.debit, r.credit, r.balances, safe(r.remark)].join(','));
      });
      Utils.downloadCsvFile(`student_money_ledger_${fy}_${today}.csv`, lines.join('\n'));
    }
  }

  // Global Exports
  window.initStudentMoneyView = initStudentMoneyView;
  window.loadStudentMoneyData = loadStudentMoneyData;
  window.onStmFilterChange = onStmFilterChange;
  window.onStmSearchInput = onStmSearchInput;
  window.toggleStmViewMode = toggleStmViewMode;
  window.changeStmPage = changeStmPage;
  window.openStudentMoneyModal = openStudentMoneyModal;
  window.closeStudentMoneyModal = closeStudentMoneyModal;
  window.onStudentIdSearchInput = onStudentIdSearchInput;
  window.saveStudentMoneyForm = saveStudentMoneyForm;
  window.deleteStudentMoneyRecord = deleteStudentMoneyRecord;
  window.exportStudentMoneyCsv = exportStudentMoneyCsv;

})(window);
