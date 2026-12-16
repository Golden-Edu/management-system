/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - FINANCIAL STATEMENTS, TRIAL BALANCE & REPORTS (V2.3)
 * File: frontend/js/modules/reports.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : String(s || ''));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmt = (v) => (typeof Utils.formatMoney === 'function' ? Utils.formatMoney(num(v), 0) : num(v).toLocaleString('en-US'));

  let activeReportSubTab = 'financial'; // 'financial' | 'trial-balance' | 'in-detail' | 'in-rep'
  let cachedTbData = null;
  let cachedFinancialData = null;
  let cachedInDetailData = null;
  let cachedInRepData = null;

  // ==============================================================================
  // 1. INITIALIZATION & SUB-TAB SWITCHER
  // ==============================================================================

  async function initReportsView() {
    const fySelect = document.getElementById('reports-filter-fy');
    if (fySelect) {
      const fys = typeof Utils.getDynamicFiscalYears === 'function'
        ? Utils.getDynamicFiscalYears()
        : ['2025-2026', '2026-2027', '2027-2028'];
      const currentFy = typeof Utils.getCurrentAcademicYear === 'function'
        ? Utils.getCurrentAcademicYear()
        : '2026-2027';

      fySelect.innerHTML = fys.map(f => `<option value="${esc(f)}" ${f === currentFy ? 'selected' : ''}>FY ${esc(f)}</option>`).join('');
    }

    await switchReportSubTab(activeReportSubTab);
  }

  function getSelectedFy() {
    const sel = document.getElementById('reports-filter-fy');
    return (sel && sel.value) ? sel.value.trim() : (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '2026-2027');
  }

  async function onReportsFilterChange() {
    cachedTbData = null;
    cachedFinancialData = null;
    cachedInDetailData = null;
    cachedInRepData = null;
    await switchReportSubTab(activeReportSubTab);
  }

  async function switchReportSubTab(subTab) {
    activeReportSubTab = subTab;

    // 1. Update UI Sub-Tab Buttons
    document.querySelectorAll('.report-subtab-btn').forEach(btn => {
      btn.classList.remove('bg-sky-500/15', 'text-sky-300', 'border-sky-500/30');
      btn.classList.add('text-slate-400', 'border-transparent');
    });

    const activeBtn = document.getElementById(`btn-subtab-${subTab}`);
    if (activeBtn) {
      activeBtn.classList.remove('text-slate-400', 'border-transparent');
      activeBtn.classList.add('bg-sky-500/15', 'text-sky-300', 'border-sky-500/30');
    }

    // 2. Hide all subviews
    document.querySelectorAll('.report-subview').forEach(view => view.classList.add('hidden'));

    // 3. Show active subview & trigger loader
    const targetView = document.getElementById(`rep-subview-${subTab}`);
    if (targetView) targetView.classList.remove('hidden');

    if (subTab === 'financial') await loadFinancialStatement();
    else if (subTab === 'trial-balance') await loadTrialBalance();
    else if (subTab === 'in-detail') await loadInDetailReport();
    else if (subTab === 'in-rep') await loadInRepReport();
  }

  // ==============================================================================
  // 2. FINANCIAL STATEMENTS & FULL BALANCE SHEET CONTROLLER
  // ==============================================================================

  async function loadFinancialStatement() {
    const fy = getSelectedFy();
    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      const res = await window.callApi('getFinancialReportData', { fy }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Financial data ရယူ၍ မရပါ။');

      cachedFinancialData = res;
      const data = res.data || res;

      // 1. Update Top KPI Cards
      const rev = num(data.totalRevenue || data.revenue);
      const exp = num(data.totalExpenses || data.expenses);
      const netProfit = num(data.netProfit || (rev - exp));
      const cashBank = num(data.totalCashAndBank || data.cashAndBank);

      const setEl = (id, val, colorClass = '') => {
        const el = document.getElementById(id);
        if (el) {
          el.textContent = `${fmt(val)} MMK`;
          if (colorClass) el.className = `text-base font-black font-mono mt-1 block ${colorClass}`;
        }
      };

      setEl('rep-kpi-revenue', rev, 'text-emerald-400');
      setEl('rep-kpi-expenses', exp, 'text-rose-400');
      setEl('rep-kpi-netprofit', netProfit, netProfit >= 0 ? 'text-sky-400' : 'text-rose-400');
      setEl('rep-kpi-cashbank', cashBank, 'text-indigo-300');

      // 2. Left Side: Assets Breakdown
      const assetsList = document.getElementById('bs-assets-list');
      const assets = data.assets || [];
      const totalAssets = num(data.totalAssets || cashBank);
      const setAssetsTotal = document.getElementById('bs-total-assets');
      if (setAssetsTotal) setAssetsTotal.textContent = `${fmt(totalAssets)} MMK`;

      if (assetsList) {
        if (assets.length === 0) {
          assetsList.innerHTML = `
            <div class="flex justify-between py-1 border-b border-slate-800">
              <span>Cash &amp; Bank Balances:</span>
              <strong class="font-mono text-emerald-400">${fmt(cashBank)} MMK</strong>
            </div>
          `;
        } else {
          assetsList.innerHTML = assets.map(a => `
            <div class="flex justify-between py-1 border-b border-slate-800">
              <span>${esc(a.name || a.category)}:</span>
              <strong class="font-mono text-slate-100">${fmt(a.amount)} MMK</strong>
            </div>
          `).join('');
        }
      }

      // 3. Right Side: Liabilities Breakdown
      const liabList = document.getElementById('bs-liabilities-list');
      const liabilities = data.liabilities || [];
      const totalLiabilities = num(data.totalLiabilities || 0);
      const setLiabTotal = document.getElementById('bs-total-liabilities');
      if (setLiabTotal) setLiabTotal.textContent = `${fmt(totalLiabilities)} MMK`;

      if (liabList) {
        if (liabilities.length === 0) {
          liabList.innerHTML = '<span class="text-slate-500 italic">ပေးရန်တာဝန် (Liabilities) မရှိပါ။</span>';
        } else {
          liabList.innerHTML = liabilities.map(l => `
            <div class="flex justify-between py-1 border-b border-slate-800">
              <span>${esc(l.name || l.category)}:</span>
              <strong class="font-mono text-rose-300">${fmt(l.amount)} MMK</strong>
            </div>
          `).join('');
        }
      }

      // 4. Right Side: Equity & Retained Earnings Breakdown
      const equityList = document.getElementById('bs-equity-list');
      const totalEquity = num(data.totalEquity || (totalAssets - totalLiabilities));
      const setEquityTotal = document.getElementById('bs-total-equity');
      if (setEquityTotal) setEquityTotal.textContent = `${fmt(totalEquity)} MMK`;

      if (equityList) {
        equityList.innerHTML = `
          <div class="flex justify-between py-1 border-b border-slate-800">
            <span>Current Year Net Profit (ယခုနှစ်အမြတ်):</span>
            <strong class="font-mono ${netProfit >= 0 ? 'text-sky-400' : 'text-rose-400'}">${fmt(netProfit)} MMK</strong>
          </div>
          <div class="flex justify-between py-1 border-b border-slate-800">
            <span>Retained Earnings / Capital (အရင်းအနှီး):</span>
            <strong class="font-mono text-slate-100">${fmt(totalEquity - netProfit)} MMK</strong>
          </div>
        `;
      }

      // 5. Total Liabilities & Equity Sum + Balance Check
      const totalLiabEquity = totalLiabilities + totalEquity;
      const setLiabEquity = document.getElementById('bs-total-liab-equity');
      if (setLiabEquity) setLiabEquity.textContent = `${fmt(totalLiabEquity)} MMK`;

      const badge = document.getElementById('bs-balanced-badge');
      const isBalanced = Math.abs(totalAssets - totalLiabEquity) < 0.01;
      if (badge) {
        if (isBalanced) {
          badge.className = 'px-2.5 py-1 rounded-full text-xs font-mono font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/30';
          badge.innerHTML = '<i class="fa-solid fa-check-double mr-1"></i>BALANCED';
        } else {
          badge.className = 'px-2.5 py-1 rounded-full text-xs font-mono font-black bg-amber-500/10 text-amber-400 border border-amber-500/30';
          badge.innerHTML = '<i class="fa-solid fa-triangle-exclamation mr-1"></i>UNBALANCED';
        }
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  // ==============================================================================
  // 3. TRIAL BALANCE CONTROLLER (DOUBLE-ENTRY GL RECONCILER)
  // ==============================================================================

  async function loadTrialBalance() {
    const fy = getSelectedFy();
    const tbody = document.getElementById('trial-balance-table-body');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="8" class="text-center py-8 text-slate-500"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Trial Balance ဒေတာများ ဆွဲယူနေပါသည်...</td></tr>';

    try {
      const res = await window.callApi('getTrialBalanceData', { fy }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Trial Balance ရယူ၍ မရပါ။');

      cachedTbData = res;
      const list = res.data || [];
      const totals = res.totals || {};

      if (list.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center py-8 text-slate-500">Trial Balance မှတ်တမ်း မရှိသေးပါ။ (Sync Journal ခလုတ်အား နှိပ်ပါ)</td></tr>';
        return;
      }

      tbody.innerHTML = list.map((r, i) => {
        const typeColor = r.accountType === 'REVENUE' ? 'text-emerald-400' :
          (r.accountType === 'EXPENSE' ? 'text-rose-400' :
          (r.accountType === 'ASSET' ? 'text-sky-400' : 'text-purple-400'));

        return `
          <tr class="hover:bg-slate-800/30 transition border-b border-slate-800/40">
            <td class="p-3 text-center text-slate-500 font-mono">${i + 1}</td>
            <td class="p-3 font-mono font-bold text-slate-200">${esc(r.accountCode)}</td>
            <td class="p-3 font-bold text-slate-100">${esc(r.accountName)}</td>
            <td class="p-3 text-center font-bold text-[10px] ${typeColor}">${esc(r.accountType)}</td>
            <td class="p-3 text-right font-mono text-slate-300">${fmt(r.totalDebit)}</td>
            <td class="p-3 text-right font-mono text-slate-300">${fmt(r.totalCredit)}</td>
            <td class="p-3 text-right font-mono font-bold text-emerald-400">${r.netDebit > 0 ? fmt(r.netDebit) : '-'}</td>
            <td class="p-3 text-right font-mono font-bold text-sky-400">${r.netCredit > 0 ? fmt(r.netCredit) : '-'}</td>
          </tr>
        `;
      }).join('');

      // Update Footer Totals
      const setF = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = fmt(val);
      };

      setF('tb-foot-debit', totals.totalDebit);
      setF('tb-foot-credit', totals.totalCredit);
      setF('tb-foot-net-debit', totals.netDebit);
      setF('tb-foot-net-credit', totals.netCredit);
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-rose-400">Error: ${esc(err.message)}</td></tr>`;
    }
  }

  async function syncJournalFromMainBooksNow() {
    const fy = getSelectedFy();
    if (!confirm(`FY (${fy}) အတွက် Main Books စာရင်းများအားလုံးကို Double-Entry General Ledger စာရင်းအဖြစ် ပြန်လည် Reconcile ပြုလုပ်မည်မှာ သေချာပါသလား?`)) {
      return;
    }

    try {
      if (typeof window.toggleLoading === 'function') {
        window.toggleLoading(true, 'Double-Entry Journal စာရင်းများအား Reconcile လုပ်နေပါသည်...');
      }

      const res = await window.callApi('syncJournalEntries', { fy });
      if (res && res.success) {
        if (typeof window.showToast === 'function') {
          window.showToast('SUCCESS', res.message || 'Journal Sync ပြီးဆုံးပါပြီ။');
        }
        await loadTrialBalance();
      } else {
        throw new Error(res?.message || 'Sync မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  // ==============================================================================
  // 4. INDETAIL & INREP REPORTS CONTROLLER
  // ==============================================================================

  async function loadInDetailReport() {
    const fy = getSelectedFy();
    const container = document.getElementById('in-detail-container');
    if (!container) return;

    container.innerHTML = '<p class="text-slate-500 text-xs text-center py-6"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Income Detail Report ကို ပြုစုနေပါသည်...</p>';

    try {
      const res = await window.callApi('getIncomeDetailReportData', { fy }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'InDetail ဒေတာ မရရှိပါ။');

      cachedInDetailData = res;
      const rows = res.data || [];

      if (rows.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-xs text-center py-6">မှတ်တမ်း မရှိသေးပါ။</p>';
        return;
      }

      container.innerHTML = `
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-xs">
            <thead>
              <tr class="bg-[#080d18] text-slate-400 border-b border-slate-800 font-bold">
                <th class="p-3 text-center">NO</th>
                <th class="p-3">CLASS</th>
                <th class="p-3">STUDENT ID</th>
                <th class="p-3">STUDENT NAME</th>
                <th class="p-3">CATEGORY</th>
                <th class="p-3 text-right">TOTAL TUITION</th>
                <th class="p-3 text-right">PAID AMOUNT</th>
                <th class="p-3 text-right">BALANCE DUE</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800 text-slate-300">
              ${rows.map((r, idx) => `
                <tr class="hover:bg-slate-800/30">
                  <td class="p-3 text-center text-slate-500 font-mono">${idx + 1}</td>
                  <td class="p-3 font-bold text-slate-100">${esc(r.class || r.studentClass)}</td>
                  <td class="p-3 font-mono text-sky-400">${esc(r.fyid || r.studentId)}</td>
                  <td class="p-3 font-bold text-white">${esc(r.studentName || r.name)}</td>
                  <td class="p-3 text-slate-400">${esc(r.category)}</td>
                  <td class="p-3 text-right font-mono">${fmt(r.totalTuition || r.fee)}</td>
                  <td class="p-3 text-right font-mono text-emerald-400 font-bold">${fmt(r.paidAmount || r.paid)}</td>
                  <td class="p-3 text-right font-mono text-rose-400 font-bold">${fmt(r.balanceDue || r.due)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<p class="text-rose-400 text-xs text-center py-6">Error: ${esc(err.message)}</p>`;
    }
  }

  async function loadInRepReport() {
    const fy = getSelectedFy();
    const container = document.getElementById('in-rep-container');
    if (!container) return;

    container.innerHTML = '<p class="text-slate-500 text-xs text-center py-6"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Monthly Income Summary (InRep) ကို ပြုစုနေပါသည်...</p>';

    try {
      const res = await window.callApi('getMonthlyIncomeReportData', { fy }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'InRep ဒေတာ မရရှိပါ။');

      cachedInRepData = res;
      const rows = res.data || [];

      if (rows.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-xs text-center py-6">မှတ်တမ်း မရှိသေးပါ။</p>';
        return;
      }

      container.innerHTML = `
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-xs">
            <thead>
              <tr class="bg-[#080d18] text-slate-400 border-b border-slate-800 font-bold">
                <th class="p-3 text-center">NO</th>
                <th class="p-3">MONTH</th>
                <th class="p-3 text-right">REGISTRATION</th>
                <th class="p-3 text-right">SERVICES</th>
                <th class="p-3 text-right">FERRY</th>
                <th class="p-3 text-right">NIGHT STUDY</th>
                <th class="p-3 text-right">TOTAL INCOME</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800 text-slate-300 font-mono">
              ${rows.map((r, idx) => `
                <tr class="hover:bg-slate-800/30">
                  <td class="p-3 text-center text-slate-500">${idx + 1}</td>
                  <td class="p-3 font-bold text-white font-sans">${esc(r.month)}</td>
                  <td class="p-3 text-right">${fmt(r.registration)}</td>
                  <td class="p-3 text-right">${fmt(r.services)}</td>
                  <td class="p-3 text-right">${fmt(r.ferry)}</td>
                  <td class="p-3 text-right">${fmt(r.nightStudy)}</td>
                  <td class="p-3 text-right text-emerald-400 font-bold">${fmt(r.total)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<p class="text-rose-400 text-xs text-center py-6">Error: ${esc(err.message)}</p>`;
    }
  }

  // ==============================================================================
  // 5. GLOBAL CSV EXPORT DISPATCHER
  // ==============================================================================

  function exportCurrentReportCsv() {
    const fy = getSelectedFy();
    const safe = Utils.safeCsvCell || (v => `"${String(v || '').replace(/"/g, '""')}"`);
    const today = Utils.getMMTDateString ? Utils.getMMTDateString() : '';

    if (activeReportSubTab === 'trial-balance') {
      if (!cachedTbData?.data?.length) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Trial Balance ဒေတာ မရှိပါ။');
        return;
      }
      const lines = ['NO,ACCOUNT CODE,ACCOUNT NAME,TYPE,TOTAL DEBIT,TOTAL CREDIT,NET DEBIT,NET CREDIT'];
      cachedTbData.data.forEach((r, i) => {
        lines.push([i + 1, safe(r.accountCode), safe(r.accountName), safe(r.accountType), r.totalDebit, r.totalCredit, r.netDebit, r.netCredit].join(','));
      });
      Utils.downloadCsvFile(`trial_balance_${fy}_${today}.csv`, lines.join('\n'));
    } else if (activeReportSubTab === 'financial') {
      if (!cachedFinancialData) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Financial Statement ဒေတာ မရှိပါ။');
        return;
      }
      const lines = [`"FINANCIAL STATEMENT - FY ${fy}"`, '', 'CATEGORY,ACCOUNT NAME,AMOUNT'];
      const data = cachedFinancialData.data || cachedFinancialData;
      (data.assets || []).forEach(a => lines.push([safe('ASSET'), safe(a.name || a.category), a.amount].join(',')));
      (data.liabilities || []).forEach(l => lines.push([safe('LIABILITY'), safe(l.name || l.category), l.amount].join(',')));
      lines.push([safe('EQUITY'), safe('Net Profit'), data.netProfit || 0].join(','));
      Utils.downloadCsvFile(`financial_statement_${fy}_${today}.csv`, lines.join('\n'));
    } else {
      if (typeof window.showToast === 'function') window.showToast('INFO', 'ဤ Sub-Tab အတွက် ဒေတာများအား Screen ပေါ်တွင် ကြည့်ရှုနိုင်ပါသည်။');
    }
  }

  // Global Exports
  window.initReportsView = initReportsView;
  window.switchReportSubTab = switchReportSubTab;
  window.onReportsFilterChange = onReportsFilterChange;
  window.loadFinancialStatement = loadFinancialStatement;
  window.loadTrialBalance = loadTrialBalance;
  window.syncJournalFromMainBooksNow = syncJournalFromMainBooksNow;
  window.loadInDetailReport = loadInDetailReport;
  window.loadInRepReport = loadInRepReport;
  window.exportCurrentReportCsv = exportCurrentReportCsv;

})(window);
