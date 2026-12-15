/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — REPORTS & DASHBOARD MODULE (V2.1 MODERN CONTROL MATRIX)
 * File: frontend/js/modules/reports.js
 *
 * Backend actions used (supabase/functions/api):
 *   getDashboardData, getFinancialReportData, getIncomeReportData,
 *   getExpenseReportData, getCashFlowReportData, getFundReportData
 *
 * Sub-modules:
 *   1. Dashboard  -> views/dashboard.html
 *   2. Center     -> views/reports.html
 *      (tabs: pl, bs, income_rep, expense_rep, cash_flow, staff_fund)
 * ==============================================================================
 */
(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const UI = window.UI || {};

  /* ------------------------------ helpers ---------------------------------- */
  const esc = (s) => {
    const v = String(s === null || s === undefined ? '' : s);
    if (Utils.escapeHtml) return Utils.escapeHtml(v);
    return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const money = (v, d = 0) => (Utils.formatMoney ? Utils.formatMoney(num(v), d) : num(v).toLocaleString('en-US'));
  const toast = (type, msg) => { if (typeof window.showToast === 'function') window.showToast(type, msg); };
  const loading = (on) => { if (typeof window.toggleLoading === 'function') window.toggleLoading(on); };
  const currentFy = () => (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '');
  const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };

  /* ==========================================================================
   * 1. DASHBOARD
   * ========================================================================== */
  const Dashboard = {
    state: {
      currentFy: '',
      dateFrom: '',
      dateTo: '',
      dateMode: 'all',
      loading: false
    },

    init: function () {
      this.state.currentFy = currentFy();
      this.state.dateFrom = '';
      this.state.dateTo = '';
      this.state.dateMode = 'all';

      if (typeof UI.populateFyFilterSelect === 'function') {
        UI.populateFyFilterSelect('dash-fy-filter', this.state.currentFy, true);
      }
      const fySelect = document.getElementById('dash-fy-filter');
      if (fySelect) {
        fySelect.onchange = (e) => {
          this.state.currentFy = e.target.value;
          this.loadDashboardData(false);
        };
      }
      return this.loadDashboardData(true);
    },

    loadDashboardData: async function (useCache = false) {
      if (this.state.loading) return;
      this.state.loading = true;
      loading(true);
      try {
        const payload = {
          fy: this.state.currentFy || currentFy(),
          dateFrom: this.state.dateFrom || '',
          dateTo: this.state.dateTo || '',
          forceRefresh: useCache !== true
        };

        const res = await window.callApi('getDashboardData', payload, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Dashboard data ရယူ၍ မရပါ');
        const d = res.data || {};

        this.renderKpis(d);
        this.renderDailyBalances(d.dailyBalances || [], d.dailyBalancesTotal || null);
        this.renderHrBreakdown(d.hrPayrollBreakdown || {});
        this.renderReceivables(d.receivables || {});
        this.renderPayables(d.liabilities || {}, (d.balances || {}).vault || 0);
      } catch (err) {
        console.error('[Reports:Dashboard] load error:', err);
        toast('ERROR', 'Dashboard Error: ' + err.message);
      } finally {
        this.state.loading = false;
        loading(false);
      }
    },

    renderKpis: function (d) {
      const f = d.financials || {};
      const b = d.balances || {};

      const totalBalance = num(b.total || (num(b.bank) + num(b.cash) + num(b.office) + num(b.kitchen) + num(b.payroll)));
      const hasPl = num(f.plRevenue) !== 0 || num(f.plExpense) !== 0;
      const revenue = hasPl ? num(f.plRevenue) : num(f.totalIncome);
      const expense = hasPl ? num(f.plExpense) : num(f.totalExpense);
      const net = hasPl ? num(f.plNetProfit) : num(f.netProfit);

      setText('dash-kpi-total-balance', money(totalBalance));
      setText('dash-kpi-revenue', money(revenue));
      setText('dash-kpi-expense', money(expense));
      setText('dash-kpi-net', (net < 0 ? '-' : '') + money(Math.abs(net)));

      const netEl = document.getElementById('dash-kpi-net');
      if (netEl) {
        netEl.classList.remove('text-white', 'text-emerald-400', 'text-rose-400');
        netEl.classList.add(net > 0 ? 'text-emerald-400' : (net < 0 ? 'text-rose-400' : 'text-white'));
      }

      if (typeof window.adjustKpiFontSizes === 'function') {
        window.adjustKpiFontSizes(['dash-kpi-total-balance', 'dash-kpi-revenue', 'dash-kpi-expense', 'dash-kpi-net'], 20, 13);
      }
    },

    renderDailyBalances: function (rows, total) {
      const tbody = document.getElementById('dash-daily-balances-body');
      const tfoot = document.getElementById('dash-daily-balances-foot');
      if (!tbody) return;

      if (!rows || rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="py-4 text-center text-slate-500 font-mono text-xs">စာရင်းမှတ်တမ်း မရှိပါ။</td></tr>';
        if (tfoot) tfoot.innerHTML = '';
        return;
      }

      tbody.innerHTML = rows.map((r) => {
        const diff = num(r.diff);
        const isMatched = Math.abs(diff) < 0.01;
        const diffClass = isMatched
          ? 'text-emerald-400'
          : (diff < 0 ? 'text-rose-400 font-bold' : 'text-amber-400 font-bold');

        return `
          <tr class="hover:bg-slate-800/30 transition text-xs">
            <td class="py-2 px-3 font-semibold text-slate-100">${esc(r.label)}</td>
            <td class="py-2 px-2.5 text-right font-mono text-emerald-400 font-semibold">${money(r.account)}</td>
            <td class="py-2 px-2.5 text-right font-mono text-sky-400 font-semibold">${money(r.cashier)}</td>
            <td class="py-2 px-3 text-right font-mono ${diffClass}">
              ${isMatched ? '0' : money(diff)}
            </td>
          </tr>
        `;
      }).join('');

      if (tfoot && total) {
        const totDiff = num(total.diff);
        const isMatched = Math.abs(totDiff) < 0.01;
        const diffClass = isMatched ? 'text-emerald-400' : 'text-amber-400';

        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700 text-xs">
            <td class="py-2.5 px-3 text-slate-100">Total</td>
            <td class="py-2.5 px-2.5 text-right font-mono text-emerald-300">${money(total.account)}</td>
            <td class="py-2.5 px-2.5 text-right font-mono text-sky-300">${money(total.cashier)}</td>
            <td class="py-2.5 px-3 text-right font-mono ${diffClass}">${isMatched ? '0' : money(totDiff)}</td>
          </tr>
        `;
      }
    },

    renderHrBreakdown: function (hr) {
      const tbody = document.getElementById('dash-hr-breakdown-body');
      const tfoot = document.getElementById('dash-hr-breakdown-foot');
      if (!tbody) return;

      const items = [
        { label: '1. Opening', amount: num(hr.opening) },
        { label: '2. Unpaid Bonus', amount: num(hr.unpaidBonus), color: 'text-emerald-400' },
        { label: '3. Unpaid Fund', amount: num(hr.unpaidFund), color: 'text-teal-400' },
        { label: '4. Bank Interest', amount: num(hr.bankInterest) },
        { label: '5. Others', amount: num(hr.others) }
      ];

      tbody.innerHTML = items.map((it) => `
        <tr class="hover:bg-slate-800/30 transition text-xs">
          <td class="py-2 px-3.5 text-slate-200">${esc(it.label)}</td>
          <td class="py-2 px-3.5 text-right font-mono font-bold ${it.color || 'text-slate-100'}">${money(it.amount)}</td>
        </tr>
      `).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700 text-xs">
            <td class="py-2.5 px-3.5 text-purple-300">Total</td>
            <td class="py-2.5 px-3.5 text-right font-mono text-purple-300">${money(hr.total)}</td>
          </tr>
        `;
      }
    },

    renderReceivables: function (rec) {
      const tbody = document.getElementById('dash-receivables-body');
      const tfoot = document.getElementById('dash-receivables-foot');
      if (!tbody) return;

      const items = rec.items || [];
      if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="2" class="py-4 text-center text-slate-500 font-mono text-xs">ရရန်ကြွေး Account သတ်မှတ်ထားခြင်း မရှိသေးပါ။</td></tr>';
        if (tfoot) tfoot.innerHTML = '';
      } else {
        tbody.innerHTML = items.map((it, idx) => `
          <tr class="hover:bg-slate-800/30 transition text-xs">
            <td class="py-2 px-3 text-slate-200">
              <span class="text-slate-500 font-mono text-[10px] mr-1.5">${idx + 1}.</span>
              ${esc(it.label)}
            </td>
            <td class="py-2 px-3 text-right font-mono font-bold text-teal-300">${money(it.amount)}</td>
          </tr>
        `).join('');

        if (tfoot) {
          tfoot.innerHTML = `
            <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700 text-xs">
              <td class="py-2.5 px-3 text-teal-300">Total</td>
              <td class="py-2.5 px-3 text-right font-mono text-teal-300">${money(rec.total)}</td>
            </tr>
          `;
        }
      }
    },

    renderPayables: function (liab, vaultBalance) {
      const tbody = document.getElementById('dash-payables-body');
      const tfoot = document.getElementById('dash-payables-foot');
      if (!tbody) return;

      const items = liab.items || [];
      tbody.innerHTML = items.map((it, idx) => {
        const isOffice = Boolean(it.isOfficePayable);
        return `
          <tr class="hover:bg-slate-800/30 transition text-xs">
            <td class="py-2 px-3 text-slate-200">
              <span class="text-slate-500 font-mono text-[10px] mr-1.5">${idx + 1}.</span>
              ${esc(it.label)}
              ${isOffice ? '<span class="text-[9px] text-slate-500 ml-1">(Office Exp Book)</span>' : ''}
            </td>
            <td class="py-2 px-3 text-right font-mono font-bold text-rose-400">${money(it.amount)}</td>
          </tr>
        `;
      }).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700 text-xs">
            <td class="py-2.5 px-3 text-rose-300">Total</td>
            <td class="py-2.5 px-3 text-right font-mono text-rose-300">${money(liab.total)}</td>
          </tr>
          <tr class="bg-amber-500/10 font-extrabold border-t border-amber-500/20 text-xs">
            <td class="py-2.5 px-3 text-amber-300 flex items-center gap-2">
              <i class="fa-solid fa-wallet text-amber-400 text-xs"></i>
              <span>Student Money Balances</span>
            </td>
            <td class="py-2.5 px-3 text-right font-mono text-amber-300">${money(vaultBalance)}</td>
          </tr>
        `;
      }

      setText('dash-student-money-balance', money(vaultBalance));
    }
  };

  /* ==========================================================================
   * DASHBOARD FILTER HOOKS
   * ========================================================================== */
  window.setQuickDateDashboard = function (mode) {
    Dashboard.state.dateMode = mode;
    const fromEl = document.getElementById('dash-date-from');
    const toEl = document.getElementById('dash-date-to');
    const pop = document.getElementById('dash-custom-date-popover');
    if (pop) pop.style.display = 'none';

    const todayStr = Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);

    if (mode === 'today') {
      Dashboard.state.dateFrom = todayStr;
      Dashboard.state.dateTo = todayStr;
      if (fromEl) fromEl.value = todayStr;
      if (toEl) toEl.value = todayStr;
    } else if (mode === 'month') {
      const [y, m] = todayStr.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const mm = String(m).padStart(2, '0');
      Dashboard.state.dateFrom = `${y}-${mm}-01`;
      Dashboard.state.dateTo = `${y}-${mm}-${String(lastDay).padStart(2, '0')}`;
      if (fromEl) fromEl.value = Dashboard.state.dateFrom;
      if (toEl) toEl.value = Dashboard.state.dateTo;
    } else {
      Dashboard.state.dateFrom = '';
      Dashboard.state.dateTo = '';
      Dashboard.state.dateMode = 'all';
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
    }

    ['all', 'today', 'month'].forEach((m) => {
      const btn = document.getElementById(`dash-qdate-${m}`);
      if (btn) btn.className = m === Dashboard.state.dateMode ? 'g-qdate-btn is-active' : 'g-qdate-btn';
    });
    const customBtn = document.getElementById('dash-qdate-custom-btn');
    if (customBtn) customBtn.className = 'g-qdate-btn';

    Dashboard.loadDashboardData(false);
  };

  window.toggleCustomDatePopoverDashboard = function (e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const pop = document.getElementById('dash-custom-date-popover');
    if (!pop) return;
    pop.style.display = pop.style.display === 'flex' ? 'none' : 'flex';
  };

  window.onCustomDateChangeDashboard = function () {
    const fromEl = document.getElementById('dash-date-from');
    const toEl = document.getElementById('dash-date-to');
    Dashboard.state.dateFrom = fromEl?.value || '';
    Dashboard.state.dateTo = toEl?.value || '';
    Dashboard.state.dateMode = (Dashboard.state.dateFrom || Dashboard.state.dateTo) ? 'custom' : 'all';

    ['all', 'today', 'month'].forEach((m) => {
      const btn = document.getElementById(`dash-qdate-${m}`);
      if (btn) btn.className = m === Dashboard.state.dateMode ? 'g-qdate-btn is-active' : 'g-qdate-btn';
    });
    const customBtn = document.getElementById('dash-qdate-custom-btn');
    if (customBtn) customBtn.className = Dashboard.state.dateMode === 'custom' ? 'g-qdate-btn is-active' : 'g-qdate-btn';

    Dashboard.loadDashboardData(false);
  };

  window.clearDateFilterDashboard = function () {
    window.setQuickDateDashboard('all');
  };

  /* ==========================================================================
   * 2. FINANCIAL REPORTS CENTER (views/reports.html)
   * ========================================================================== */
  const Center = {
    state: {
      activeTab: 'pl',
      currentFy: '',
      dateFrom: '',
      dateTo: '',
      dateMode: 'all',
      searchVal: '',
      kpiKey: '',
      financialCache: null,
      model: null,
      searchTimer: null
    },

    open: function (tabKey) {
      const box = document.getElementById('rep-content-container');
      if (!box) return;

      if (!box.dataset.ready) {
        box.dataset.ready = '1';
        this.state.currentFy = currentFy();
        this.state.dateFrom = '';
        this.state.dateTo = '';
        this.state.dateMode = 'all';
        this.state.searchVal = '';
        this.state.kpiKey = '';
        this.state.financialCache = null;

        if (typeof UI.populateFyFilterSelect === 'function') {
          this.state.currentFy = UI.populateFyFilterSelect('rep-fy-filter', this.state.currentFy, true);
        }
        this.bindEvents();
      }

      const validTabs = ['pl', 'bs', 'income_rep', 'expense_rep', 'cash_flow', 'staff_fund'];
      const targetTab = validTabs.includes(tabKey) ? tabKey : 'pl';
      return this.switchTab(targetTab);
    },

    init: function () { return this.open('pl'); },

    bindEvents: function () {
      document.querySelectorAll('.rep-nav-tab').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab(btn.getAttribute('data-tab'));
        });
      });

      const fy = document.getElementById('rep-fy-filter');
      if (fy) {
        fy.addEventListener('change', (e) => {
          this.state.currentFy = e.target.value;
          this.state.financialCache = null;
          this.loadActiveReport(true);
        });
      }

      const searchEl = document.getElementById('rep-search');
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          this.state.searchVal = String(e.target.value || '').trim();
          if (this.state.searchTimer) clearTimeout(this.state.searchTimer);
          this.state.searchTimer = setTimeout(() => {
            if (this.state.activeTab === 'staff_fund') {
              this.loadActiveReport(false);
            } else if (this.state.model) {
              const box = document.getElementById('rep-content-container');
              if (box) this.renderCurrentTab(box, this.state.model);
            }
          }, 220);
        });
      }

      const refreshBtn = document.getElementById('rep-btn-refresh');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
          this.state.financialCache = null;
          this.loadActiveReport(true);
        });
      }

      const printBtn = document.getElementById('rep-btn-print');
      if (printBtn) printBtn.addEventListener('click', () => window.print());

      const exportBtn = document.getElementById('rep-btn-export');
      if (exportBtn) exportBtn.addEventListener('click', () => this.exportCsv());
    },

    switchTab: function (tabKey) {
      this.state.activeTab = tabKey;
      document.querySelectorAll('.rep-nav-tab').forEach((btn) => {
        const isActive = btn.getAttribute('data-tab') === tabKey;
        btn.className = `rep-nav-tab w-full px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
          isActive
            ? 'active bg-sky-500/10 text-white shadow-sm'
            : 'text-slate-400 hover:text-white hover:bg-slate-800/30'
        }`;
        btn.style.border = isActive ? '1.5px solid #38bdf8' : 'none';
      });
      return this.loadActiveReport(false);
    },

    getFilterPayload: function (forceRefresh = false) {
      return {
        fy: this.state.currentFy || currentFy(),
        dateFrom: this.state.dateFrom || '',
        dateTo: this.state.dateTo || '',
        searchVal: this.state.searchVal || '',
        forceRefresh: Boolean(forceRefresh)
      };
    },

    call: async function (action, extra = {}) {
      const payload = Object.assign(this.getFilterPayload(extra.forceRefresh), extra || {});
      const res = await window.callApi(action, payload, 'POST');
      if (!res || !res.success) throw new Error(res && res.message ? res.message : action + ' failed');
      return res;
    },

    ensureKpisLoaded: async function (forceRefresh = false) {
      const key = `${this.state.currentFy}|${this.state.dateFrom}|${this.state.dateTo}`;
      if (!forceRefresh && this.state.financialCache && this.state.kpiKey === key) {
        this.renderKpis(this.state.financialCache.kpis || {});
        return this.state.financialCache;
      }
      const res = await this.call('getFinancialReportData', { forceRefresh });
      this.state.financialCache = res.data || {};
      this.state.kpiKey = key;
      this.renderKpis(this.state.financialCache.kpis || {});
      return this.state.financialCache;
    },

    renderKpis: function (k) {
      const rev = num(k.totalRevenue);
      const exp = num(k.totalExpense);
      const net = num(k.netSurplus);
      const pos = num(k.netPosition);

      setText('rep-kpi-revenue', money(rev));
      setText('rep-kpi-expense', money(exp));
      setText('rep-kpi-net', (net < 0 ? '-' : '') + money(Math.abs(net)));
      setText('rep-kpi-net-position', (pos < 0 ? '-' : '') + money(Math.abs(pos)));

      const netEl = document.getElementById('rep-kpi-net');
      if (netEl) {
        netEl.classList.remove('text-white', 'text-emerald-400', 'text-rose-400');
        netEl.classList.add(net > 0 ? 'text-emerald-400' : (net < 0 ? 'text-rose-400' : 'text-white'));
      }

      const posEl = document.getElementById('rep-kpi-net-position');
      if (posEl) {
        posEl.classList.remove('text-sky-400', 'text-rose-400');
        posEl.classList.add(pos < 0 ? 'text-rose-400' : 'text-sky-400');
      }

      if (UI.adjustKpiFontSizes) {
        UI.adjustKpiFontSizes(['rep-kpi-revenue', 'rep-kpi-expense', 'rep-kpi-net', 'rep-kpi-net-position'], 20, 13);
      }
    },

    loadActiveReport: async function (forceRefresh = false) {
      const box = document.getElementById('rep-content-container');
      if (!box) return;
      box.innerHTML = '<div class="text-center py-12 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Report ပြုစုနေပါသည်...</div>';
      loading(true);
      try {
        const tab = this.state.activeTab;
        if (tab === 'pl' || tab === 'bs') {
          const finData = await this.ensureKpisLoaded(forceRefresh);
          this.state.model = { tab, data: finData };
        } else if (tab === 'income_rep') {
          const [res] = await Promise.all([
            this.call('getIncomeReportData', { forceRefresh }),
            this.ensureKpisLoaded(forceRefresh).catch(() => null)
          ]);
          this.state.model = { tab, data: res.data || {} };
        } else if (tab === 'expense_rep') {
          const [res] = await Promise.all([
            this.call('getExpenseReportData', { forceRefresh }),
            this.ensureKpisLoaded(forceRefresh).catch(() => null)
          ]);
          this.state.model = { tab, data: res.data || {} };
        } else if (tab === 'cash_flow') {
          const [res] = await Promise.all([
            this.call('getCashFlowReportData', { forceRefresh }),
            this.ensureKpisLoaded(forceRefresh).catch(() => null)
          ]);
          this.state.model = { tab, data: res.data || {} };
        } else if (tab === 'staff_fund') {
          const [res] = await Promise.all([
            this.call('getFundReportData', { forceRefresh, searchVal: this.state.searchVal }),
            this.ensureKpisLoaded(forceRefresh).catch(() => null)
          ]);
          this.state.model = { tab, data: res.data || [] };
        } else {
          throw new Error('မသိသော report tab');
        }

        this.renderCurrentTab(box, this.state.model);
      } catch (err) {
        console.error('[Reports:Center] error:', err);
        this.state.model = null;
        box.innerHTML = `<div class="p-4 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs"><i class="fa-solid fa-triangle-exclamation mr-2"></i>Report ထုတ်ယူရာတွင် အမှား: ${esc(err.message)}</div>`;
        toast('ERROR', 'Report Error: ' + err.message);
      } finally {
        loading(false);
      }
    },

    matchesSearch: function (...terms) {
      const q = String(this.state.searchVal || '').trim().toLowerCase();
      if (!q) return true;
      return terms.some((t) => String(t || '').toLowerCase().includes(q));
    },

    getFyBadgeLabel: function (fyRaw) {
      const val = String(fyRaw || this.state.currentFy || currentFy()).trim();
      if (val.toLowerCase() === 'all') return 'All Fiscal Years';
      return `FY ${val.replace(/^FY\s*/i, '')}`;
    },

    getDateRangeBadge: function () {
      if (!this.state.dateFrom && !this.state.dateTo) return '';
      return `<span class="ml-2 px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono">${esc(this.state.dateFrom || '...')} → ${esc(this.state.dateTo || '...')}</span>`;
    },

    renderCurrentTab: function (box, model) {
      switch (model.tab) {
        case 'pl': this.renderProfitLoss(box, model.data); break;
        case 'bs': this.renderBalanceSheet(box, model.data); break;
        case 'income_rep': this.renderIncomeReport(box, model.data); break;
        case 'expense_rep': this.renderExpenseReport(box, model.data); break;
        case 'cash_flow': this.renderCashFlow(box, model.data); break;
        case 'staff_fund': this.renderStaffFund(box, model.data); break;
        default: break;
      }
    },

    /* ------------------------------------------------------------------------
     * TAB 1: PROFIT & LOSS (P&L)
     *   I. Revenue (Grouped by Book -> Category)
     *   II. Expense (Grouped by Book -> Category)
     *   III. Net Surplus / (Deficit) (Nothing below)
     * ------------------------------------------------------------------------ */
    renderProfitLoss: function (box, d) {
      const pl = d.pl || {};
      const fyLabel = this.getFyBadgeLabel(d.fy);

      const renderBookGroupTable = (books, accentColor, emptyMsg) => {
        if (!books || books.length === 0) {
          return `<div class="p-4 rounded-xl border border-slate-800 bg-slate-900/30 text-center text-slate-500 text-xs">${esc(emptyMsg)}</div>`;
        }

        const filteredBooks = books.map((b) => {
          const bookMatch = this.matchesSearch(b.bookName, b.bookCode);
          const items = bookMatch
            ? (b.items || [])
            : (b.items || []).filter((it) => this.matchesSearch(it.category));
          return { ...b, items };
        }).filter((b) => b.items.length > 0);

        if (filteredBooks.length === 0) {
          return `<div class="p-4 rounded-xl border border-slate-800 bg-slate-900/30 text-center text-slate-500 text-xs">ရှာဖွေမှုနှင့် ကိုက်ညီသော စာရင်း မရှိပါ။</div>`;
        }

        const rowsHtml = filteredBooks.map((b) => {
          const itemRows = b.items.map((it, idx) => `
            <tr class="border-t border-slate-800/50 hover:bg-slate-800/25 transition">
              <td class="py-2 pl-6 pr-3 text-slate-200">
                <span class="text-slate-500 font-mono text-[11px] mr-2">${idx + 1}.</span>
                ${esc(it.category)}
              </td>
              <td class="py-2 px-4 text-right font-mono font-semibold text-slate-100 w-48">${money(it.amount)}</td>
            </tr>
          `).join('');

          return `
            <tr class="bg-[#0e172a] border-t border-slate-700/70">
              <td class="py-2.5 px-4 font-extrabold text-xs uppercase tracking-wide ${accentColor}">
                <i class="fa-solid fa-book-open mr-2 text-[11px] opacity-80"></i>${esc(b.bookName)}
              </td>
              <td class="py-2.5 px-4 text-right font-mono font-extrabold text-xs ${accentColor} w-48">${money(b.total)}</td>
            </tr>
            ${itemRows}
          `;
        }).join('');

        return `
          <div class="overflow-x-auto rounded-xl border border-slate-800">
            <table class="w-full text-xs">
              <thead class="bg-slate-900/80">
                <tr>
                  <th class="py-2.5 px-4 text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Book / Category</th>
                  <th class="py-2.5 px-4 text-right text-[10px] font-extrabold uppercase tracking-wider text-slate-400 w-48">Amount (MMK)</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      };

      const totalRev = num(pl.totalRevenue);
      const totalExp = num(pl.totalExpense);
      const netSurplus = num(pl.netSurplus);
      const netColor = netSurplus >= 0 ? 'text-emerald-400' : 'text-rose-400';

      box.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-file-invoice-dollar text-emerald-400 mr-2"></i>
              Profit &amp; Loss Statement — ${esc(fyLabel)}
              ${this.getDateRangeBadge()}
            </h3>
            <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">COA Main Books Only</span>
          </div>

          <!-- I. REVENUE -->
          <div class="space-y-2">
            <div class="flex items-center justify-between px-1">
              <h4 class="text-xs font-black uppercase tracking-wider text-emerald-400">I. Revenue (ဝင်ငွေများ)</h4>
              <span class="text-xs font-mono font-extrabold text-emerald-400">Total: ${money(totalRev)} MMK</span>
            </div>
            ${renderBookGroupTable(pl.revenueBooks || [], 'text-emerald-300', 'ဝင်ငွေမှတ်တမ်း မရှိသေးပါ။')}
          </div>

          <!-- II. EXPENSE -->
          <div class="space-y-2">
            <div class="flex items-center justify-between px-1">
              <h4 class="text-xs font-black uppercase tracking-wider text-rose-400">II. Expense (အသုံးစရိတ်များ)</h4>
              <span class="text-xs font-mono font-extrabold text-rose-400">Total: ${money(totalExp)} MMK</span>
            </div>
            ${renderBookGroupTable(pl.expenseBooks || [], 'text-rose-300', 'အသုံးစရိတ်မှတ်တမ်း မရှိသေးပါ။')}
          </div>

          <!-- III. NET SURPLUS / (DEFICIT) -->
          <div class="rounded-xl border-2 border-slate-700 bg-[#0e172a] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 class="text-xs font-black uppercase tracking-wider text-white">III. Net Surplus / (Deficit)</h4>
              <p class="text-[11px] text-slate-400 mt-0.5">Total Revenue (${money(totalRev)}) − Total Expense (${money(totalExp)})</p>
            </div>
            <div class="text-lg sm:text-xl font-black font-mono ${netColor}">
              ${netSurplus < 0 ? '-' : ''}${money(Math.abs(netSurplus))} <span class="text-xs font-bold opacity-80">MMK</span>
            </div>
          </div>
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * TAB 2: BALANCE SHEET
     *   I. Assets (COA Category -> Sub-Category)
     *   II. Liabilities (COA Category -> Sub-Category)
     *   III. Net Position (Nothing below)
     * ------------------------------------------------------------------------ */
    renderBalanceSheet: function (box, d) {
      const bs = d.bs || {};
      const fyLabel = this.getFyBadgeLabel(d.fy);

      const renderCoaCategoryGroup = (categories, accentColor, emptyMsg) => {
        if (!categories || categories.length === 0) {
          return `<div class="p-4 rounded-xl border border-slate-800 bg-slate-900/30 text-center text-slate-500 text-xs">${esc(emptyMsg)}</div>`;
        }

        const filteredCats = categories.map((c) => {
          const catMatch = this.matchesSearch(c.category);
          const items = catMatch
            ? (c.items || [])
            : (c.items || []).filter((it) => this.matchesSearch(it.subCategory, it.accountCode));
          return { ...c, items };
        }).filter((c) => c.items.length > 0);

        if (filteredCats.length === 0) {
          return `<div class="p-4 rounded-xl border border-slate-800 bg-slate-900/30 text-center text-slate-500 text-xs">ရှာဖွေမှုနှင့် ကိုက်ညီသော စာရင်း မရှိပါ။</div>`;
        }

        const rowsHtml = filteredCats.map((c) => {
          const subRows = c.items.map((it, idx) => `
            <tr class="border-t border-slate-800/50 hover:bg-slate-800/25 transition">
              <td class="py-2 pl-6 pr-3 text-slate-200">
                <span class="text-slate-500 font-mono text-[11px] mr-2">${idx + 1}.</span>
                ${esc(it.subCategory)}
                ${it.accountCode ? `<span class="ml-2 text-[10px] font-mono text-indigo-300 bg-indigo-500/10 px-1.5 py-0.5 rounded">${esc(it.accountCode)}</span>` : ''}
              </td>
              <td class="py-2 px-4 text-right font-mono font-semibold text-slate-100 w-48">${money(it.amount)}</td>
            </tr>
          `).join('');

          return `
            <tr class="bg-[#0e172a] border-t border-slate-700/70">
              <td class="py-2.5 px-4 font-extrabold text-xs uppercase tracking-wide ${accentColor}">
                <i class="fa-solid fa-folder-open mr-2 text-[11px] opacity-80"></i>${esc(c.category)}
              </td>
              <td class="py-2.5 px-4 text-right font-mono font-extrabold text-xs ${accentColor} w-48">${money(c.total)}</td>
            </tr>
            ${subRows}
          `;
        }).join('');

        return `
          <div class="overflow-x-auto rounded-xl border border-slate-800">
            <table class="w-full text-xs">
              <thead class="bg-slate-900/80">
                <tr>
                  <th class="py-2.5 px-4 text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Category / Sub-Category</th>
                  <th class="py-2.5 px-4 text-right text-[10px] font-extrabold uppercase tracking-wider text-slate-400 w-48">Amount (MMK)</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      };

      const totAssets = num(bs.totalAssets);
      const totLiab = num(bs.totalLiabilities);
      const netPos = num(bs.netPosition);
      const posColor = netPos >= 0 ? 'text-sky-400' : 'text-rose-400';

      box.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-building-columns text-indigo-400 mr-2"></i>
              Balance Sheet (Financial Position) — ${esc(fyLabel)}
              ${this.getDateRangeBadge()}
            </h3>
            <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">COA Main Books Only</span>
          </div>

          <!-- I. ASSETS -->
          <div class="space-y-2">
            <div class="flex items-center justify-between px-1">
              <h4 class="text-xs font-black uppercase tracking-wider text-sky-400">I. Assets (ပိုင်ဆိုင်မှုများ)</h4>
              <span class="text-xs font-mono font-extrabold text-sky-400">Total: ${money(totAssets)} MMK</span>
            </div>
            ${renderCoaCategoryGroup(bs.assetCategories || [], 'text-sky-300', 'Asset စာရင်း မရှိသေးပါ။')}
          </div>

          <!-- II. LIABILITIES -->
          <div class="space-y-2">
            <div class="flex items-center justify-between px-1">
              <h4 class="text-xs font-black uppercase tracking-wider text-amber-400">II. Liabilities (ပေးရန်တာဝန်များ)</h4>
              <span class="text-xs font-mono font-extrabold text-amber-400">Total: ${money(totLiab)} MMK</span>
            </div>
            ${renderCoaCategoryGroup(bs.liabilityCategories || [], 'text-amber-300', 'Liability စာရင်း မရှိသေးပါ။')}
          </div>

          <!-- III. NET POSITION -->
          <div class="rounded-xl border-2 border-slate-700 bg-[#0e172a] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 class="text-xs font-black uppercase tracking-wider text-white">III. Net Position (Assets − Liabilities)</h4>
              <p class="text-[11px] text-slate-400 mt-0.5">Total Assets (${money(totAssets)}) − Total Liabilities (${money(totLiab)})</p>
            </div>
            <div class="text-lg sm:text-xl font-black font-mono ${posColor}">
              ${netPos < 0 ? '-' : ''}${money(Math.abs(netPos))} <span class="text-xs font-bold opacity-80">MMK</span>
            </div>
          </div>
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * TAB 3: INCOME REPORT (3 FORMATS ACROSS ALL MAIN BOOKS)
     *   1. By Book -> Category -> Sub-Category
     *   2. By Category & By Sub-Category Summary
     *   3. By Class (Student Fees)
     * ------------------------------------------------------------------------ */
    renderIncomeReport: function (box, d) {
      const fyLabel = this.getFyBadgeLabel(d.fy);
      const byBook = d.byBook || [];
      const byCat = (d.byCategory || []).filter((r) => this.matchesSearch(r.category));
      const bySub = (d.bySubCategory || []).filter((r) => this.matchesSearch(r.subCategory));
      const byClass = (d.byClass || []).filter((r) => this.matchesSearch(r.className));

      // Format 1: Book -> Category -> Sub-Category
      const filteredBooks = byBook.map((b) => {
        const bMatch = this.matchesSearch(b.bookName, b.bookCode);
        const categories = (b.categories || []).map((c) => {
          const cMatch = bMatch || this.matchesSearch(c.category);
          const items = cMatch
            ? (c.items || [])
            : (c.items || []).filter((it) => this.matchesSearch(it.subCategory, it.accountCode));
          return { ...c, items };
        }).filter((c) => c.items.length > 0);
        return { ...b, categories };
      }).filter((b) => b.categories.length > 0);

      const bookHtml = filteredBooks.length === 0
        ? '<div class="p-4 rounded-xl border border-slate-800 text-center text-slate-500 text-xs">ဒေတာ မရှိပါ။</div>'
        : filteredBooks.map((b) => {
            const rows = b.categories.map((c) => {
              const subRows = c.items.map((it) => `
                <tr class="border-t border-slate-800/40 hover:bg-slate-800/20">
                  <td class="py-1.5 pl-10 pr-3 text-slate-300">
                    ${esc(it.subCategory)}
                    ${it.accountCode ? `<span class="ml-2 text-[10px] font-mono text-indigo-300 bg-indigo-500/10 px-1.5 py-0.5 rounded">${esc(it.accountCode)}</span>` : ''}
                  </td>
                  <td class="py-1.5 px-4 text-right font-mono text-slate-200 w-44">${money(it.amount)}</td>
                </tr>
              `).join('');
              return `
                <tr class="bg-slate-900/50 border-t border-slate-800">
                  <td class="py-2 pl-5 pr-3 font-bold text-slate-100">${esc(c.category)}</td>
                  <td class="py-2 px-4 text-right font-mono font-bold text-emerald-300 w-44">${money(c.total)}</td>
                </tr>
                ${subRows}
              `;
            }).join('');

            return `
              <div class="overflow-x-auto rounded-xl border border-slate-800 mb-3">
                <table class="w-full text-xs">
                  <thead>
                    <tr class="bg-[#0e172a] border-b border-slate-700">
                      <th class="py-2.5 px-4 text-left font-black text-emerald-300 uppercase tracking-wide">
                        <i class="fa-solid fa-book mr-2 text-[11px]"></i>${esc(b.bookName)}
                      </th>
                      <th class="py-2.5 px-4 text-right font-mono font-black text-emerald-300 w-44">${money(b.total)} MMK</th>
                    </tr>
                  </thead>
                  <tbody>${rows}</tbody>
                </table>
              </div>
            `;
          }).join('');

      // Format 2: Category & Sub-Category Summaries
      const catSumTotal = byCat.reduce((s, r) => s + num(r.amount), 0);
      const subSumTotal = bySub.reduce((s, r) => s + num(r.amount), 0);

      // Format 3: By Class
      const classTot = byClass.reduce((a, r) => ({
        reg: a.reg + num(r.registration),
        srv: a.srv + num(r.services),
        fer: a.fer + num(r.ferry),
        ngt: a.ngt + num(r.nightStudy),
        oth: a.oth + num(r.others),
        tot: a.tot + num(r.total)
      }), { reg: 0, srv: 0, fer: 0, ngt: 0, oth: 0, tot: 0 });

      box.innerHTML = `
        <div class="space-y-6">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-chart-pie text-sky-400 mr-2"></i>
              Income Report (3 Views) — ${esc(fyLabel)}
              ${this.getDateRangeBadge()}
            </h3>
            <span class="text-xs font-mono font-extrabold text-emerald-400">Total Revenue: ${money(d.totalIncome)} MMK</span>
          </div>

          <!-- 1. By Book -> Category -> Sub-Category -->
          <div class="space-y-2">
            <h4 class="text-xs font-black uppercase tracking-wider text-sky-300">1. Income by Book, Category &amp; Sub-Category</h4>
            ${bookHtml}
          </div>

          <!-- 2. By Category & By Sub-Category Summary -->
          <div class="space-y-2">
            <h4 class="text-xs font-black uppercase tracking-wider text-sky-300">2. Income Summary by Category &amp; Sub-Category</h4>
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div class="overflow-x-auto rounded-xl border border-slate-800">
                <table class="w-full text-xs">
                  <thead class="bg-[#0e172a]">
                    <tr>
                      <th class="py-2.5 px-4 text-left text-[10px] font-extrabold uppercase text-slate-400">By Category</th>
                      <th class="py-2.5 px-4 text-right text-[10px] font-extrabold uppercase text-slate-400 w-40">Amount (MMK)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${byCat.map((r, i) => `
                      <tr class="border-t border-slate-800/50 hover:bg-slate-800/25">
                        <td class="py-2 px-4 text-slate-200"><span class="text-slate-500 font-mono mr-2">${i + 1}.</span>${esc(r.category)}</td>
                        <td class="py-2 px-4 text-right font-mono font-semibold text-emerald-300">${money(r.amount)}</td>
                      </tr>
                    `).join('') || '<tr><td colspan="2" class="py-4 text-center text-slate-500">ဒေတာ မရှိပါ။</td></tr>'}
                  </tbody>
                  <tfoot>
                    <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                      <td class="py-2.5 px-4 text-white">Total</td>
                      <td class="py-2.5 px-4 text-right font-mono text-emerald-400">${money(catSumTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div class="overflow-x-auto rounded-xl border border-slate-800">
                <table class="w-full text-xs">
                  <thead class="bg-[#0e172a]">
                    <tr>
                      <th class="py-2.5 px-4 text-left text-[10px] font-extrabold uppercase text-slate-400">By Sub-Category</th>
                      <th class="py-2.5 px-4 text-right text-[10px] font-extrabold uppercase text-slate-400 w-40">Amount (MMK)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${bySub.map((r, i) => `
                      <tr class="border-t border-slate-800/50 hover:bg-slate-800/25">
                        <td class="py-2 px-4 text-slate-200"><span class="text-slate-500 font-mono mr-2">${i + 1}.</span>${esc(r.subCategory)}</td>
                        <td class="py-2 px-4 text-right font-mono font-semibold text-sky-300">${money(r.amount)}</td>
                      </tr>
                    `).join('') || '<tr><td colspan="2" class="py-4 text-center text-slate-500">ဒေတာ မရှိပါ။</td></tr>'}
                  </tbody>
                  <tfoot>
                    <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                      <td class="py-2.5 px-4 text-white">Total</td>
                      <td class="py-2.5 px-4 text-right font-mono text-sky-400">${money(subSumTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>

          <!-- 3. By Class -->
          <div class="space-y-2">
            <h4 class="text-xs font-black uppercase tracking-wider text-sky-300">3. Income by Class (Main Income Book)</h4>
            <div class="overflow-x-auto rounded-xl border border-slate-800">
              <table class="w-full text-xs">
                <thead class="bg-[#0e172a]">
                  <tr>
                    <th class="py-2.5 px-3 text-center text-[10px] font-extrabold uppercase text-slate-400 w-12">NO</th>
                    <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">CLASS</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Registration</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Services</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Ferry</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Night Study</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Others</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-emerald-300">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  ${byClass.map((r, i) => `
                    <tr class="border-t border-slate-800/50 hover:bg-slate-800/25">
                      <td class="py-2 px-3 text-center font-mono text-slate-500">${i + 1}</td>
                      <td class="py-2 px-3 font-bold text-slate-100">${esc(r.className)}</td>
                      <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.registration)}</td>
                      <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.services)}</td>
                      <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.ferry)}</td>
                      <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.nightStudy)}</td>
                      <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.others)}</td>
                      <td class="py-2 px-3 text-right font-mono font-bold text-emerald-300">${money(r.total)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="8" class="py-4 text-center text-slate-500">Class အလိုက် ဝင်ငွေဒေတာ မရှိပါ။</td></tr>'}
                </tbody>
                <tfoot>
                  <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                    <td class="py-2.5 px-3 text-center text-white" colspan="2">Total</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(classTot.reg)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(classTot.srv)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(classTot.fer)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(classTot.ngt)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(classTot.oth)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-emerald-400">${money(classTot.tot)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * TAB 4: EXPENSE REPORT (PER BOOK -> CATEGORY -> SUB-CATEGORY DETAIL)
     * ------------------------------------------------------------------------ */
    renderExpenseReport: function (box, d) {
      const fyLabel = this.getFyBadgeLabel(d.fy);
      const byBook = d.byBook || [];

      const filteredBooks = byBook.map((b) => {
        const bMatch = this.matchesSearch(b.bookName, b.bookCode);
        const categories = (b.categories || []).map((c) => {
          const cMatch = bMatch || this.matchesSearch(c.category);
          const items = cMatch
            ? (c.items || [])
            : (c.items || []).filter((it) => this.matchesSearch(it.subCategory, it.accountCode));
          return { ...c, items };
        }).filter((c) => c.items.length > 0);
        return { ...b, categories };
      }).filter((b) => b.categories.length > 0);

      const booksHtml = filteredBooks.length === 0
        ? '<div class="p-6 rounded-xl border border-slate-800 text-center text-slate-500 text-xs">အသုံးစရိတ် မှတ်တမ်း မရှိပါ။</div>'
        : filteredBooks.map((b) => {
            const catRows = b.categories.map((c) => {
              const subRows = c.items.map((it, idx) => `
                <tr class="border-t border-slate-800/40 hover:bg-slate-800/20">
                  <td class="py-1.5 pl-10 pr-3 text-slate-300">
                    <span class="text-slate-500 font-mono text-[11px] mr-2">${idx + 1}.</span>
                    ${esc(it.subCategory)}
                    ${it.accountCode ? `<span class="ml-2 text-[10px] font-mono text-indigo-300 bg-indigo-500/10 px-1.5 py-0.5 rounded">${esc(it.accountCode)}</span>` : ''}
                  </td>
                  <td class="py-1.5 px-4 text-right font-mono text-slate-200 w-44">${money(it.amount)}</td>
                </tr>
              `).join('');
              return `
                <tr class="bg-slate-900/50 border-t border-slate-800">
                  <td class="py-2 pl-5 pr-3 font-bold text-slate-100">${esc(c.category)}</td>
                  <td class="py-2 px-4 text-right font-mono font-bold text-rose-300 w-44">${money(c.total)}</td>
                </tr>
                ${subRows}
              `;
            }).join('');

            return `
              <div class="overflow-x-auto rounded-xl border border-slate-800">
                <table class="w-full text-xs">
                  <thead>
                    <tr class="bg-[#0e172a] border-b border-slate-700">
                      <th class="py-2.5 px-4 text-left font-black text-rose-300 uppercase tracking-wide">
                        <i class="fa-solid fa-book mr-2 text-[11px]"></i>${esc(b.bookName)}
                      </th>
                      <th class="py-2.5 px-4 text-right font-mono font-black text-rose-300 w-44">${money(b.total)} MMK</th>
                    </tr>
                  </thead>
                  <tbody>${catRows}</tbody>
                </table>
              </div>
            `;
          }).join('');

      box.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-receipt text-rose-400 mr-2"></i>
              Expense Report (By Book &amp; Sub-Category) — ${esc(fyLabel)}
              ${this.getDateRangeBadge()}
            </h3>
            <span class="text-xs font-mono font-extrabold text-rose-400">Total Expense: ${money(d.totalExpense)} MMK</span>
          </div>
          ${booksHtml}
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * TAB 5: CASH FLOW STATEMENT
     * ------------------------------------------------------------------------ */
    renderCashFlow: function (box, d) {
      const fyLabel = this.getFyBadgeLabel(d.fy);
      const s = d.summary || {};
      const books = (d.bookSummary || []).filter((r) => this.matchesSearch(r.bookName, r.bookKey));
      const inflows = (d.inflows || []).filter((r) => this.matchesSearch(r.bookName, r.category, r.subCategory));
      const outflows = (d.outflows || []).filter((r) => this.matchesSearch(r.bookName, r.category, r.subCategory));

      const netCf = num(s.netCashFlow);
      const netCfColor = netCf >= 0 ? 'text-emerald-400' : 'text-rose-400';

      const totInflowAct = inflows.reduce((acc, r) => acc + num(r.amount), 0);
      const totOutflowAct = outflows.reduce((acc, r) => acc + num(r.amount), 0);

      box.innerHTML = `
        <div class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-water text-cyan-400 mr-2"></i>
              Cash Flow Statement — ${esc(fyLabel)}
              ${this.getDateRangeBadge()}
            </h3>
            <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Main Books &amp; Vault Only</span>
          </div>

          <!-- Summary Strip -->
          <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
              <p class="text-[10px] font-bold uppercase text-slate-500">Opening Balance</p>
              <p class="text-sm font-black font-mono text-slate-200 mt-1">${money(s.totalOpening)}</p>
            </div>
            <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
              <p class="text-[10px] font-bold uppercase text-slate-500">Cash Inflows (+)</p>
              <p class="text-sm font-black font-mono text-emerald-400 mt-1">${money(s.totalInflow)}</p>
            </div>
            <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
              <p class="text-[10px] font-bold uppercase text-slate-500">Cash Outflows (−)</p>
              <p class="text-sm font-black font-mono text-rose-400 mt-1">${money(s.totalOutflow)}</p>
            </div>
            <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
              <p class="text-[10px] font-bold uppercase text-slate-500">Net Cash Flow</p>
              <p class="text-sm font-black font-mono ${netCfColor} mt-1">${netCf < 0 ? '-' : ''}${money(Math.abs(netCf))}</p>
            </div>
            <div class="p-3 rounded-xl border border-cyan-500/30 bg-cyan-500/5">
              <p class="text-[10px] font-bold uppercase text-cyan-300">Closing Balance</p>
              <p class="text-sm font-black font-mono text-cyan-300 mt-1">${money(s.totalClosing)}</p>
            </div>
          </div>

          <!-- 1. Liquid Books Cash Flow Summary -->
          <div class="space-y-2">
            <h4 class="text-xs font-black uppercase tracking-wider text-cyan-300">1. Cash &amp; Bank Movement by Book</h4>
            <div class="overflow-x-auto rounded-xl border border-slate-800">
              <table class="w-full text-xs">
                <thead class="bg-[#0e172a]">
                  <tr>
                    <th class="py-2.5 px-4 text-left text-[10px] font-extrabold uppercase text-slate-400">Book Name</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">Opening</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-emerald-400">Inflow (+)</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-rose-400">Outflow (−)</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-indigo-300">Net Change</th>
                    <th class="py-2.5 px-4 text-right text-[10px] font-extrabold uppercase text-cyan-300">Closing Balance</th>
                  </tr>
                </thead>
                <tbody>
                  ${books.map((r) => {
                    const nc = num(r.netChange);
                    return `
                      <tr class="border-t border-slate-800/50 hover:bg-slate-800/25">
                        <td class="py-2 px-4 font-bold text-slate-100">${esc(r.bookName)}</td>
                        <td class="py-2 px-3 text-right font-mono text-slate-300">${money(r.opening)}</td>
                        <td class="py-2 px-3 text-right font-mono text-emerald-400 font-semibold">${money(r.inflow)}</td>
                        <td class="py-2 px-3 text-right font-mono text-rose-400 font-semibold">${money(r.outflow)}</td>
                        <td class="py-2 px-3 text-right font-mono font-bold ${nc >= 0 ? 'text-emerald-300' : 'text-rose-300'}">${nc < 0 ? '-' : ''}${money(Math.abs(nc))}</td>
                        <td class="py-2 px-4 text-right font-mono font-extrabold text-cyan-300">${money(r.closing)}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
                <tfoot>
                  <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                    <td class="py-2.5 px-4 text-white">Total</td>
                    <td class="py-2.5 px-3 text-right font-mono text-white">${money(s.totalOpening)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-emerald-400">${money(s.totalInflow)}</td>
                    <td class="py-2.5 px-3 text-right font-mono text-rose-400">${money(s.totalOutflow)}</td>
                    <td class="py-2.5 px-3 text-right font-mono ${netCfColor}">${netCf < 0 ? '-' : ''}${money(Math.abs(netCf))}</td>
                    <td class="py-2.5 px-4 text-right font-mono text-cyan-300">${money(s.totalClosing)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <!-- 2. Cash Inflows vs Cash Outflows Detail -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="space-y-2">
              <h4 class="text-xs font-black uppercase tracking-wider text-emerald-400">2. Cash Inflows Breakdown</h4>
              <div class="overflow-x-auto rounded-xl border border-slate-800 max-h-[380px]">
                <table class="w-full text-xs">
                  <thead class="bg-[#0e172a]">
                    <tr>
                      <th class="py-2 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">Book</th>
                      <th class="py-2 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">Category / Sub-Category</th>
                      <th class="py-2 px-3 text-right text-[10px] font-extrabold uppercase text-emerald-400">Inflow (MMK)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${inflows.map((r) => `
                      <tr class="border-t border-slate-800/40 hover:bg-slate-800/20">
                        <td class="py-1.5 px-3 text-slate-400 whitespace-nowrap">${esc(r.bookName)}</td>
                        <td class="py-1.5 px-3 text-slate-200">${esc(r.category)} <span class="text-slate-500">· ${esc(r.subCategory)}</span></td>
                        <td class="py-1.5 px-3 text-right font-mono font-semibold text-emerald-300">${money(r.amount)}</td>
                      </tr>
                    `).join('') || '<tr><td colspan="3" class="py-4 text-center text-slate-500">Inflow မရှိပါ။</td></tr>'}
                  </tbody>
                  <tfoot>
                    <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                      <td colspan="2" class="py-2 px-3 text-white">Total Activity Inflow</td>
                      <td class="py-2 px-3 text-right font-mono text-emerald-400">${money(totInflowAct)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div class="space-y-2">
              <h4 class="text-xs font-black uppercase tracking-wider text-rose-400">3. Cash Outflows Breakdown</h4>
              <div class="overflow-x-auto rounded-xl border border-slate-800 max-h-[380px]">
                <table class="w-full text-xs">
                  <thead class="bg-[#0e172a]">
                    <tr>
                      <th class="py-2 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">Book</th>
                      <th class="py-2 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">Category / Sub-Category</th>
                      <th class="py-2 px-3 text-right text-[10px] font-extrabold uppercase text-rose-400">Outflow (MMK)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${outflows.map((r) => `
                      <tr class="border-t border-slate-800/40 hover:bg-slate-800/20">
                        <td class="py-1.5 px-3 text-slate-400 whitespace-nowrap">${esc(r.bookName)}</td>
                        <td class="py-1.5 px-3 text-slate-200">${esc(r.category)} <span class="text-slate-500">· ${esc(r.subCategory)}</span></td>
                        <td class="py-1.5 px-3 text-right font-mono font-semibold text-rose-300">${money(r.amount)}</td>
                      </tr>
                    `).join('') || '<tr><td colspan="3" class="py-4 text-center text-slate-500">Outflow မရှိပါ။</td></tr>'}
                  </tbody>
                  <tfoot>
                    <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                      <td colspan="2" class="py-2 px-3 text-white">Total Activity Outflow</td>
                      <td class="py-2 px-3 text-right font-mono text-rose-400">${money(totOutflowAct)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * TAB 6: STAFF BONUS & FUND
     * ------------------------------------------------------------------------ */
    renderStaffFund: function (box, list) {
      const rows = Array.isArray(list) ? list : [];
      let bonus = 0, fund = 0, total = 0;
      rows.forEach((r) => {
        bonus += num(r.bonusBalance);
        fund += num(r.fundBalance);
        total += num(r.totalBalances);
      });

      box.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
            <h3 class="text-sm font-black text-white flex items-center">
              <i class="fa-solid fa-hand-holding-dollar text-teal-400 mr-2"></i>
              Staff Bonus &amp; Fund Balances (Full-Time)
            </h3>
            <span class="text-xs font-mono font-extrabold text-teal-400">Total Liability: ${money(total)} MMK</span>
          </div>

          <div class="overflow-x-auto rounded-xl border border-slate-800">
            <table class="w-full text-xs">
              <thead class="bg-[#0e172a]">
                <tr>
                  <th class="py-2.5 px-3 text-center text-[10px] font-extrabold uppercase text-slate-400 w-12">NO</th>
                  <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">FUND DATE</th>
                  <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">STAFF ID</th>
                  <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">NAME</th>
                  <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">POSITION</th>
                  <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-emerald-400">BONUS BALANCE</th>
                  <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-teal-400">FUND BALANCE</th>
                  <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-white">TOTAL</th>
                  <th class="py-2.5 px-3 text-center text-[10px] font-extrabold uppercase text-slate-400">STATUS</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r) => `
                  <tr class="border-t border-slate-800/50 hover:bg-slate-800/25">
                    <td class="py-2 px-3 text-center font-mono text-slate-500">${esc(r.no)}</td>
                    <td class="py-2 px-3 font-mono text-slate-300">${esc(r.fundDate)}</td>
                    <td class="py-2 px-3 font-mono font-bold text-indigo-300">${esc(r.staffId)}</td>
                    <td class="py-2 px-3 font-bold text-slate-100">${esc(r.name)}</td>
                    <td class="py-2 px-3 text-slate-300">${esc(r.position)}</td>
                    <td class="py-2 px-3 text-right font-mono text-emerald-300">${money(r.bonusBalance)}</td>
                    <td class="py-2 px-3 text-right font-mono text-teal-300">${money(r.fundBalance)}</td>
                    <td class="py-2 px-3 text-right font-mono font-bold text-white">${money(r.totalBalances)}</td>
                    <td class="py-2 px-3 text-center">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${r.status === 'Active' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}">${esc(r.status)}</span>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="9" class="py-6 text-center text-slate-500">ဒေတာ မရှိပါ။</td></tr>'}
              </tbody>
              <tfoot>
                <tr class="border-t-2 border-slate-700 bg-[#0e172a] font-extrabold">
                  <td colspan="5" class="py-2.5 px-3 text-white">Total</td>
                  <td class="py-2.5 px-3 text-right font-mono text-emerald-400">${money(bonus)}</td>
                  <td class="py-2.5 px-3 text-right font-mono text-teal-400">${money(fund)}</td>
                  <td class="py-2.5 px-3 text-right font-mono text-white">${money(total)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
    },

    /* ------------------------------------------------------------------------
     * CSV EXPORT
     * ------------------------------------------------------------------------ */
    exportCsv: function () {
      const m = this.state.model;
      if (!m || !m.data) { toast('ERROR', 'Export လုပ်ရန် report မရှိသေးပါ။'); return; }
      const safe = Utils.safeCsvCell || ((v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`);
      const lines = [];
      const pushRow = (arr) => lines.push(arr.map(safe).join(','));

      if (m.tab === 'pl') {
        const pl = m.data.pl || {};
        pushRow(['PROFIT & LOSS STATEMENT', this.getFyBadgeLabel(m.data.fy)]);
        lines.push('');
        pushRow(['I. REVENUE', 'Book / Category', 'Amount (MMK)']);
        (pl.revenueBooks || []).forEach((b) => {
          pushRow([b.bookName, 'Book Total', b.total]);
          (b.items || []).forEach((it, i) => pushRow([b.bookName, `${i + 1}. ${it.category}`, it.amount]));
        });
        pushRow(['TOTAL REVENUE', '', pl.totalRevenue || 0]);
        lines.push('');
        pushRow(['II. EXPENSE', 'Book / Category', 'Amount (MMK)']);
        (pl.expenseBooks || []).forEach((b) => {
          pushRow([b.bookName, 'Book Total', b.total]);
          (b.items || []).forEach((it, i) => pushRow([b.bookName, `${i + 1}. ${it.category}`, it.amount]));
        });
        pushRow(['TOTAL EXPENSE', '', pl.totalExpense || 0]);
        lines.push('');
        pushRow(['III. NET SURPLUS / (DEFICIT)', '', pl.netSurplus || 0]);
      } else if (m.tab === 'bs') {
        const bs = m.data.bs || {};
        pushRow(['BALANCE SHEET', this.getFyBadgeLabel(m.data.fy)]);
        lines.push('');
        pushRow(['I. ASSETS', 'Account Code', 'Sub-Category', 'Amount (MMK)']);
        (bs.assetCategories || []).forEach((c) => {
          pushRow([c.category, '', 'Category Total', c.total]);
          (c.items || []).forEach((it) => pushRow([c.category, it.accountCode || '', it.subCategory, it.amount]));
        });
        pushRow(['TOTAL ASSETS', '', '', bs.totalAssets || 0]);
        lines.push('');
        pushRow(['II. LIABILITIES', 'Account Code', 'Sub-Category', 'Amount (MMK)']);
        (bs.liabilityCategories || []).forEach((c) => {
          pushRow([c.category, '', 'Category Total', c.total]);
          (c.items || []).forEach((it) => pushRow([c.category, it.accountCode || '', it.subCategory, it.amount]));
        });
        pushRow(['TOTAL LIABILITIES', '', '', bs.totalLiabilities || 0]);
        lines.push('');
        pushRow(['III. NET POSITION', '', '', bs.netPosition || 0]);
      } else if (m.tab === 'income_rep') {
        const d = m.data;
        pushRow(['INCOME REPORT (BY BOOK, CATEGORY & SUB-CATEGORY)', this.getFyBadgeLabel(d.fy)]);
        pushRow(['Book', 'Category', 'Sub-Category', 'Account Code', 'Amount (MMK)']);
        (d.byBook || []).forEach((b) => {
          (b.categories || []).forEach((c) => {
            (c.items || []).forEach((it) => pushRow([b.bookName, c.category, it.subCategory, it.accountCode, it.amount]));
          });
        });
        lines.push('');
        pushRow(['INCOME BY CLASS', 'Registration', 'Services', 'Ferry', 'Night Study', 'Others', 'Total']);
        (d.byClass || []).forEach((r) => pushRow([r.className, r.registration, r.services, r.ferry, r.nightStudy, r.others, r.total]));
      } else if (m.tab === 'expense_rep') {
        const d = m.data;
        pushRow(['EXPENSE REPORT (BY BOOK, CATEGORY & SUB-CATEGORY)', this.getFyBadgeLabel(d.fy)]);
        pushRow(['Book', 'Category', 'Sub-Category', 'Account Code', 'Amount (MMK)']);
        (d.byBook || []).forEach((b) => {
          (b.categories || []).forEach((c) => {
            (c.items || []).forEach((it) => pushRow([b.bookName, c.category, it.subCategory, it.accountCode, it.amount]));
          });
        });
      } else if (m.tab === 'cash_flow') {
        const d = m.data;
        pushRow(['CASH FLOW STATEMENT', this.getFyBadgeLabel(d.fy)]);
        pushRow(['Book Name', 'Opening', 'Inflow', 'Outflow', 'Net Change', 'Closing Balance']);
        (d.bookSummary || []).forEach((r) => pushRow([r.bookName, r.opening, r.inflow, r.outflow, r.netChange, r.closing]));
      } else if (m.tab === 'staff_fund') {
        pushRow(['NO', 'FUND DATE', 'STAFF ID', 'NAME', 'POSITION', 'BONUS BALANCE', 'FUND BALANCE', 'TOTAL', 'STATUS']);
        (m.data || []).forEach((r) => pushRow([r.no, r.fundDate, r.staffId, r.name, r.position, r.bonusBalance, r.fundBalance, r.totalBalances, r.status]));
      }

      const name = `report_${m.tab}_${(Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10))}.csv`;
      if (Utils.downloadCsvFile) Utils.downloadCsvFile(name, lines.join('\n'));
    }
  };

  /* ==========================================================================
   * REPORTS FILTER HOOKS
   * ========================================================================== */
  function syncReportsQuickDateButtons() {
    ['all', 'today', 'month'].forEach((m) => {
      const btn = document.getElementById(`rep-qdate-${m}`);
      if (btn) btn.className = m === Center.state.dateMode ? 'g-qdate-btn is-active' : 'g-qdate-btn';
    });
    const customBtn = document.getElementById('rep-qdate-custom-btn');
    if (customBtn) customBtn.className = Center.state.dateMode === 'custom' ? 'g-qdate-btn is-active' : 'g-qdate-btn';
  }

  window.setQuickDateReports = function (mode) {
    Center.state.dateMode = mode;
    const fromEl = document.getElementById('rep-start-date');
    const toEl = document.getElementById('rep-end-date');
    const pop = document.getElementById('rep-custom-date-popover');
    if (pop) pop.style.display = 'none';

    const todayStr = Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);

    if (mode === 'today') {
      Center.state.dateFrom = todayStr;
      Center.state.dateTo = todayStr;
      if (fromEl) fromEl.value = todayStr;
      if (toEl) toEl.value = todayStr;
    } else if (mode === 'month') {
      const [y, m] = todayStr.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const mm = String(m).padStart(2, '0');
      Center.state.dateFrom = `${y}-${mm}-01`;
      Center.state.dateTo = `${y}-${mm}-${String(lastDay).padStart(2, '0')}`;
      if (fromEl) fromEl.value = Center.state.dateFrom;
      if (toEl) toEl.value = Center.state.dateTo;
    } else {
      Center.state.dateFrom = '';
      Center.state.dateTo = '';
      Center.state.dateMode = 'all';
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
    }

    syncReportsQuickDateButtons();
    Center.state.financialCache = null;
    Center.loadActiveReport(false);
  };

  window.toggleCustomDatePopoverReports = function (e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const pop = document.getElementById('rep-custom-date-popover');
    if (!pop) return;
    pop.style.display = pop.style.display === 'flex' ? 'none' : 'flex';
  };

  window.onCustomDateChangeReports = function () {
    const fromEl = document.getElementById('rep-start-date');
    const toEl = document.getElementById('rep-end-date');
    Center.state.dateFrom = fromEl?.value || '';
    Center.state.dateTo = toEl?.value || '';
    Center.state.dateMode = (Center.state.dateFrom || Center.state.dateTo) ? 'custom' : 'all';

    syncReportsQuickDateButtons();
    Center.state.financialCache = null;
    Center.loadActiveReport(false);
  };

  window.clearDateFilterReports = function () {
    window.setQuickDateReports('all');
  };

  /* ==========================================================================
   * EXPOSE
   * ========================================================================== */
  const PANEL_TO_TAB = {
    'panel-report-financial': 'pl',
    'panel-report-income-detail': 'income_rep',
    'panel-report-monthly-income': 'income_rep',
    'panel-report-student': 'pl',
    'panel-report-staff-fund': 'staff_fund'
  };

  window.ReportsModule = {
    dashboard: Dashboard,
    center: Center,
    initDashboardView: function () { return Dashboard.init(); },
    initReportsView: function (tab) { return Center.open(tab || 'pl'); }
  };

  // Compatibility hooks used by js/core/app.js
  window.loadDashboardData = function (useCache) { return Dashboard.loadDashboardData(useCache === true); };
  window.showReportPanel = function (panelId) { return Center.open(PANEL_TO_TAB[panelId] || 'pl'); };

})(window);
