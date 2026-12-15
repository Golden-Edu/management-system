/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — REPORTS & DASHBOARD MODULE (V2.1 MODERN CONTROL MATRIX)
 * File: frontend/js/modules/reports.js
 *
 * Backend actions used (supabase/functions/api):
 *   getDashboardData, getFinancialReportData, getIncomeDetailReportData,
 *   getMonthlyIncomeReportData, getStudentReportDetails, getFundReportData
 *
 * Sub-modules:
 *   1. Dashboard  -> views/dashboard.html
 *   2. Center     -> views/reports.html (tabs: pl, bs, indetail, inrep, demo, staff_fund)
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
        this.renderSevenDay(d.last7Days || []);
        this.renderDemographics(d.demographics || {});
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
        window.adjustKpiFontSizes(['dash-kpi-total-balance', 'dash-kpi-revenue', 'dash-kpi-expense', 'dash-kpi-net'], 22, 13);
      }
    },

    renderSevenDay: function (rows) {
      const box = document.getElementById('dash-seven-day-container');
      const titleEl = document.getElementById('dash-chart-title');
      if (!box) return;

      if (titleEl) {
        const mode = this.state.dateMode;
        if (mode === 'today') titleEl.innerHTML = '<i class="fa-solid fa-chart-column text-sm"></i> Today Cashflow Movement (ယနေ့ ဝင်ငွေ / ထွက်ငွေ)';
        else if (mode === 'month') titleEl.innerHTML = '<i class="fa-solid fa-chart-column text-sm"></i> This Month Cashflow Movement (ယခုလ ဝင်ငွေ / ထွက်ငွေ)';
        else if (mode === 'custom') titleEl.innerHTML = '<i class="fa-solid fa-chart-column text-sm"></i> Selected Period Cashflow Movement (ကာလတွင်း ဝင်ငွေ / ထွက်ငွေ)';
        else titleEl.innerHTML = '<i class="fa-solid fa-chart-column text-sm"></i> 7-Day Rolling Cashflow Trend (ဝင်ငွေ / ထွက်ငွေ)';
      }

      if (!rows || rows.length === 0) {
        box.innerHTML = '<div class="text-center text-slate-500 text-xs py-8">ရွေးချယ်ထားသော ကာလအတွင်း ဝင်ငွေ/ထွက်ငွေ မှတ်တမ်း မရှိပါ။</div>';
        return;
      }

      const max = Math.max(1, ...rows.map((r) => Math.max(num(r.revenue), num(r.expense))));
      const bars = rows.map((r) => {
        const rev = num(r.revenue);
        const exp = num(r.expense);
        const hr = Math.max(4, Math.round((rev / max) * 100));
        const he = Math.max(4, Math.round((exp / max) * 100));
        const dateLabel = String(r.date || '').slice(5);

        return `
          <div class="flex flex-col items-center flex-1 min-w-[32px] group" title="${esc(r.date)}\nRevenue: ${money(rev)} MMK\nExpense: ${money(exp)} MMK">
            <div class="flex items-end justify-center gap-1 w-full" style="height: 110px;">
              <div class="rounded-t transition-all duration-200" style="height: ${hr}%; width: 44%; background: linear-gradient(180deg, #34d399 0%, #059669 100%);"></div>
              <div class="rounded-t transition-all duration-200" style="height: ${he}%; width: 44%; background: linear-gradient(180deg, #f87171 0%, #dc2626 100%);"></div>
            </div>
            <div class="text-[10px] text-slate-400 mt-2 font-mono group-hover:text-white transition">${esc(dateLabel)}</div>
          </div>
        `;
      }).join('');

      box.innerHTML = `
        <div class="flex items-end justify-between gap-1.5 px-2 pt-2">${bars}</div>
        <div class="flex justify-center gap-6 mt-3 pt-2.5 border-t border-slate-800 text-[11px] text-slate-400 font-semibold">
          <span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span>Revenue (ဝင်ငွေ)</span>
          <span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-rose-500"></span>Expense (ထွက်ငွေ)</span>
        </div>
      `;
    },

    renderDemographics: function (demo) {
      const s = demo.students || {};
      const staffTotal = num(demo.totalActive) - num(s.total);
      const safeStaff = staffTotal > 0 ? staffTotal : (num((demo.fullTimeStaff || {}).total) + num((demo.partTimeStaff || {}).total));

      setText('dash-demo-total', money(num(s.total)));
      setText('dash-demo-staff', money(safeStaff));
      setText('dash-demo-boarder', money(num(s.boarder)));
      setText('dash-demo-semiboard', money(num(s.semiBoarder)));
      setText('dash-demo-day', money(num(s.dayStudent)));
      setText('dash-demo-male', money(num(s.male)));
      setText('dash-demo-female', money(num(s.female)));
    },

    /* ----------------------- 2x2 Tables Renderers --------------------------- */
    renderDailyBalances: function (rows, total) {
      const tbody = document.getElementById('dash-daily-balances-body');
      const tfoot = document.getElementById('dash-daily-balances-foot');
      if (!tbody) return;

      if (!rows || rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-slate-500">စာရင်းမှတ်တမ်း မရှိပါ။</td></tr>';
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
          <tr class="hover:bg-slate-800/30 transition">
            <td class="py-2.5 px-4 font-semibold text-slate-100">${esc(r.label)}</td>
            <td class="py-2.5 px-3 text-right font-mono text-emerald-400 font-semibold">${money(r.account)}</td>
            <td class="py-2.5 px-3 text-right font-mono text-sky-400 font-semibold">${money(r.cashier)}</td>
            <td class="py-2.5 px-4 text-right font-mono ${diffClass}">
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
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700">
            <td class="py-3 px-4 text-slate-100">Total</td>
            <td class="py-3 px-3 text-right font-mono text-emerald-300">${money(total.account)}</td>
            <td class="py-3 px-3 text-right font-mono text-sky-300">${money(total.cashier)}</td>
            <td class="py-3 px-4 text-right font-mono ${diffClass}">${isMatched ? '0' : money(totDiff)}</td>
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
        <tr class="hover:bg-slate-800/30 transition">
          <td class="py-2.5 px-4 text-slate-200">${esc(it.label)}</td>
          <td class="py-2.5 px-4 text-right font-mono font-bold ${it.color || 'text-slate-100'}">${money(it.amount)}</td>
        </tr>
      `).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700">
            <td class="py-3 px-4 text-purple-300">Total</td>
            <td class="py-3 px-4 text-right font-mono text-purple-300">${money(hr.total)}</td>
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
        tbody.innerHTML = '<tr><td colspan="2" class="py-6 text-center text-slate-500">ရရန်ကြွေး Account သတ်မှတ်ထားခြင်း မရှိသေးပါ။</td></tr>';
        if (tfoot) tfoot.innerHTML = '';
        return;
      }

      tbody.innerHTML = items.map((it, idx) => `
        <tr class="hover:bg-slate-800/30 transition">
          <td class="py-2.5 px-4 text-slate-200">
            <span class="text-slate-500 font-mono text-[10px] mr-1.5">${idx + 1}.</span>
            ${esc(it.label)}
          </td>
          <td class="py-2.5 px-4 text-right font-mono font-bold text-teal-300">${money(it.amount)}</td>
        </tr>
      `).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700">
            <td class="py-3 px-4 text-teal-300">Total</td>
            <td class="py-3 px-4 text-right font-mono text-teal-300">${money(rec.total)}</td>
          </tr>
        `;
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
          <tr class="hover:bg-slate-800/30 transition">
            <td class="py-2.5 px-4 text-slate-200">
              <span class="text-slate-500 font-mono text-[10px] mr-1.5">${idx + 1}.</span>
              ${esc(it.label)}
              ${isOffice ? '<span class="text-[9px] text-slate-500 ml-1">(Office Exp Book)</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-mono font-bold text-rose-400">${money(it.amount)}</td>
          </tr>
        `;
      }).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700">
            <td class="py-3 px-4 text-rose-300">Total</td>
            <td class="py-3 px-4 text-right font-mono text-rose-300">${money(liab.total)}</td>
          </tr>
        `;
      }

      setText('dash-student-money-balance', money(vaultBalance));
    }
  };

  /* ==========================================================================
   * DASHBOARD FILTER HOOKS (Triggered from dashboard.html inline onclick)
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
   * 2. REPORTS CENTER (REPORTS.HTML)
   * ========================================================================== */
  const RAW_COLUMNS = /^(NO|ID|FYID|FY|STAFF ID|STAFFID)$/i;

  const Center = {
    state: {
      activeTab: 'pl',
      currentFy: '',
      gradeFilter: 'ALL',
      page: 1,
      limit: 50,
      totalRows: 0,
      model: null
    },

    open: function (tabKey) {
      const box = document.getElementById('rep-content-container');
      if (!box) return;
      if (!box.dataset.ready) {
        box.dataset.ready = '1';
        this.state.currentFy = this.state.currentFy || currentFy();
        this.state.page = 1;
        this.hideUnusedControls();
        if (typeof UI.populateFyFilterSelect === 'function') {
          UI.populateFyFilterSelect('rep-fy-filter', this.state.currentFy, false);
        }
        this.bindEvents();
      }
      return this.switchTab(tabKey || this.state.activeTab || 'pl');
    },

    init: function () { this.open('pl'); },

    hideUnusedControls: function () {
      const s = document.getElementById('rep-start-date');
      const wrap = s ? s.closest('.flex') : null;
      if (wrap) wrap.style.display = 'none';
    },

    bindEvents: function () {
      document.querySelectorAll('.rep-nav-tab').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          this.state.page = 1;
          this.switchTab(btn.getAttribute('data-tab'));
        });
      });
      const fy = document.getElementById('rep-fy-filter');
      if (fy) fy.addEventListener('change', (e) => { this.state.currentFy = e.target.value; this.state.page = 1; this.loadActiveReport(); });
      const grade = document.getElementById('rep-grade-filter');
      if (grade) grade.addEventListener('change', (e) => { this.state.gradeFilter = e.target.value; this.state.page = 1; this.loadActiveReport(); });
      const printBtn = document.getElementById('rep-btn-print');
      if (printBtn) printBtn.addEventListener('click', () => window.print());
      const exportBtn = document.getElementById('rep-btn-export');
      if (exportBtn) exportBtn.addEventListener('click', () => this.exportCsv());
    },

    switchTab: function (tabKey) {
      this.state.activeTab = tabKey;
      const ON = ['active', 'bg-sky-500/10', 'text-white', 'border', 'border-sky-400/50'];
      document.querySelectorAll('.rep-nav-tab').forEach((tab) => {
        const on = tab.getAttribute('data-tab') === tabKey;
        ON.forEach((c) => tab.classList.toggle(c, on));
        tab.classList.toggle('text-slate-400', !on);
      });
      const gradeWrap = document.getElementById('rep-grade-filter-wrap');
      if (gradeWrap) gradeWrap.style.display = tabKey === 'indetail' ? 'flex' : 'none';
      return this.loadActiveReport();
    },

    loadActiveReport: async function () {
      const box = document.getElementById('rep-content-container');
      if (!box) return;
      box.innerHTML = '<div class="text-center py-12 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Report ပြုစုနေပါသည်...</div>';
      loading(true);
      try {
        const loaders = {
          pl: () => this.loadFinancial(),
          bs: () => this.loadPosition(),
          indetail: () => this.loadInDetail(),
          inrep: () => this.loadInRep(),
          demo: () => this.loadDemographics(),
          staff_fund: () => this.loadStaffFund()
        };
        const fn = loaders[this.state.activeTab];
        if (!fn) throw new Error('မသိသော report tab');
        this.state.model = await fn();
        this.render(box, this.state.model);
      } catch (err) {
        console.error('[Reports:Center] error:', err);
        this.state.model = null;
        box.innerHTML = `<div class="p-4 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs"><i class="fa-solid fa-triangle-exclamation mr-2"></i>Report ထုတ်ယူရာတွင် အမှား: ${esc(err.message)}</div>`;
        toast('ERROR', 'Report Error: ' + err.message);
      } finally {
        loading(false);
      }
    },

    call: async function (action, extra) {
      const res = await window.callApi(action, Object.assign({ fy: this.state.currentFy || currentFy() }, extra || {}), 'POST');
      if (!res || !res.success) throw new Error(res && res.message ? res.message : action + ' failed');
      return res;
    },

    loadFinancial: async function () {
      const res = await this.call('getFinancialReportData');
      const d = res.data || {};
      const rows2 = (pairs) => pairs.map(([k, v]) => [k, num(v)]);
      const H = ['Item', 'Amount (MMK)'];
      const cat = d.categories || {}, acc = d.accounts || {}, oth = d.otherRevenue || {};
      const off = d.office || {}, kit = d.kitchen || {}, pay = d.payroll || {}, hr = d.hrPayroll || {};

      const totalRevenue = num(acc.total) + num(oth.total);
      const totalExpense = num(off.total) + num(kit.total) + num(pay.total);

      const sections = [
        { title: 'ကျောင်းသားအမျိုးအစားအလိုက် ဝင်ငွေ (Income by Student Category)', headers: H,
          rows: rows2([['Boarder', cat.boarder], ['Semi Boarder', cat.semiBoarder], ['Day Student', cat.dayStudent]]),
          totalRow: ['Total', num(cat.total)] },
        { title: 'အကောင့်အလိုက် ဝင်ငွေ (Income by Account)', headers: H,
          rows: rows2([['Registration', acc.registration], ['Services', acc.services], ['Ferry', acc.ferry], ['Night Study Fees', acc.nightStudy], ['Others', acc.others]]),
          totalRow: ['Total', num(acc.total)] },
        { title: 'အခြား ဝင်ငွေ (Other Revenue)', headers: H,
          rows: rows2([['Uniform Profit', oth.uniformProfit], ['Other Income', oth.otherIncome]]),
          totalRow: ['Total', num(oth.total)] },
        { title: 'Office ကုန်ကျစရိတ် (Office Expenses)', headers: H,
          rows: rows2([['Admin Expenses', off.adminExp], ['Vehicle Expenses', off.vehicleExp], ['Donation / Social', off.donationSocial],
            ['Assets & Materials', off.assetsMaterials], ['Construction', off.construction], ['HR Staff Benefit', off.hrStaffBenefit],
            ['Student Refund', off.studentRefund], ['Ferry Payment', off.ferryPayment], ['Drawing Account 1', off.drawingAcc1], ['Drawing Account 2', off.drawingAcc2]]),
          totalRow: ['Total', num(off.total)] },
        { title: 'Kitchen ကုန်ကျစရိတ် (Kitchen Expenses)', headers: H,
          rows: rows2([['Rice & Oil', kit.riceOil], ['Fish, Meat & Eggs', kit.fishMeatEggs], ['Beans & Vegetables', kit.beansVegetables],
            ['Home 1', kit.home1Exp], ['Home 2', kit.home2Exp], ['Others', kit.others]]),
          totalRow: ['Total', num(kit.total)] },
        { title: 'လစာ ကုန်ကျစရိတ် (Payroll Expenses)', headers: H,
          rows: rows2([['Full-Time Salary', pay.fullTimeSalary], ['Part-Time Salary', pay.partTimeSalary], ['Full-Time Bonus', pay.fullTimeBonus], ['Full-Time Fund', pay.fullTimeFund]]),
          totalRow: ['Total', num(pay.total)] },
        { title: 'HR တာဝန်ရှိမှု (HR Liabilities)', headers: H,
          rows: rows2([['Unpaid Bonus (Full-Time)', hr.fullTimeBonus], ['Unpaid Fund (Full-Time)', hr.fullTimeFund], ['Bank Interest', hr.bankInterest], ['Other', hr.other]]),
          totalRow: ['Total', num(hr.total)] }
      ];

      if (Array.isArray(d.customAccounts) && d.customAccounts.length) {
        sections.push({
          title: 'Custom Accounts',
          headers: ['Book', 'Account Code', 'Type', 'Category', 'Sub Category', 'Debit', 'Credit'],
          rows: d.customAccounts.map((c) => [c.bookCode, c.accountCode, c.accountType, c.category, c.subCategory, num(c.debit), num(c.credit)])
        });
      }

      return {
        title: `Financial Statement — FY ${esc(String(res.data && d.fy ? d.fy : this.state.currentFy).replace(/^FY\s*/i, ''))}`,
        summary: [
          ['Total Revenue', totalRevenue],
          ['Total Expense (Office + Kitchen + Payroll)', totalExpense],
          ['Net Surplus / (Deficit)', totalRevenue - totalExpense]
        ],
        note: 'COA report_group အလိုက် စုစည်းထားသော စာရင်းဖြစ်ပါသည်။',
        sections
      };
    },

    loadPosition: async function () {
      const res = await this.call('getDashboardData');
      const d = res.data || {};
      const b = d.balances || {}, r = d.receivables || {}, l = d.liabilities || {};
      const assets = num(b.bank) + num(b.cash) + num(b.office) + num(b.kitchen) + num(b.payroll) + num(b.vault) + num(r.total);
      const liabs = num(l.total);
      const H = ['Item', 'Amount (MMK)'];
      return {
        title: `Financial Position Summary — FY ${esc(String(this.state.currentFy))}`,
        summary: [['Total Assets', assets], ['Total Liabilities', liabs], ['Net Position (Assets − Liabilities)', assets - liabs]],
        note: 'Dashboard ၏ လက်ကျန်ငွေ၊ ရရန်ရှိငွေ၊ ပေးရန်ရှိငွေ များကို အခြေခံထားသော အကျဉ်းချုပ်ဖြစ်ပါသည်။',
        sections: [
          { title: 'Assets — Liquid Balances', headers: H,
            rows: [['Bank', num(b.bank)], ['Cash', num(b.cash)], ['Office', num(b.office)], ['Kitchen', num(b.kitchen)], ['Payroll', num(b.payroll)], ['Vault', num(b.vault)]] },
          { title: 'Assets — Receivables', headers: H,
            rows: [['Advance Snack', num(r.advanceSnack)], ['Advance Uniform', num(r.advanceUniform)], ['Other Advance', num(r.otherAdvance)]],
            totalRow: ['Total Receivables', num(r.total)] },
          { title: 'Liabilities', headers: H,
            rows: [['Bank Loan', num(l.bankLoan)], ['Cash Loan', num(l.cashLoan)], ['Office Liabilities', num(l.officeLiabilities)],
              ['HR Unpaid (Bonus + Fund)', num(l.hrUnpaidTotal)], ['HR Bank Interest & Other', num(l.hrBankInterestAndOther)]],
            totalRow: ['Total Liabilities', liabs] }
        ]
      };
    },

    loadInDetail: async function () {
      const grade = this.state.gradeFilter === 'ALL' ? '' : this.state.gradeFilter;
      const res = await this.call('getIncomeDetailReportData', { grade, page: this.state.page, limit: this.state.limit });
      this.state.totalRows = num(res.totalRows);
      return {
        title: `Income Detail (InDetail) — ${esc(res.fy || this.state.currentFy)}`,
        paging: { page: num(res.page) || 1, limit: num(res.limit) || this.state.limit, total: num(res.totalRows) },
        sections: [{ title: '', headers: res.headers || [], rows: res.data || [], totalRow: res.grandTotalRow || null }]
      };
    },

    loadInRep: async function () {
      const res = await this.call('getMonthlyIncomeReportData');
      const t1 = res.table1 || {}, t2 = res.table2 || {};
      return {
        title: `Income Summary (InRep) — ${esc(res.fy || this.state.currentFy)}`,
        sections: [
          { title: 'Account အလိုက် လစဉ်ဝင်ငွေ (by Account)', headers: t1.headers || [], rows: t1.data || [], totalRow: t1.totalRow },
          { title: 'Student Category အလိုက် လစဉ်ဝင်ငွေ (by Category)', headers: t2.headers || [], rows: t2.data || [], totalRow: t2.totalRow }
        ]
      };
    },

    loadDemographics: async function () {
      const res = await this.call('getStudentReportDetails');
      const t = res.table1 || {};
      return { title: t.title || 'Student Demographics', sections: [{ title: '', headers: t.headers || [], rows: t.data || [], totalRow: t.total }] };
    },

    loadStaffFund: async function () {
      const res = await this.call('getFundReportData');
      const list = res.data || [];
      let bonus = 0, fund = 0, total = 0;
      list.forEach((r) => { bonus += num(r.bonusBalance); fund += num(r.fundBalance); total += num(r.totalBalances); });
      return {
        title: 'Staff Bonus & Fund Balances (Full-Time)',
        sections: [{
          title: '',
          headers: ['NO', 'FUND DATE', 'STAFF ID', 'NAME', 'POSITION', 'BONUS BALANCE', 'FUND BALANCE', 'TOTAL', 'STATUS'],
          rows: list.map((r) => [r.no, r.fundDate, r.staffId, r.name, r.position, num(r.bonusBalance), num(r.fundBalance), num(r.totalBalances), r.status]),
          totalRow: ['Total', '', '', '', '', bonus, fund, total, '']
        }]
      };
    },

    cell: function (v, header, isTotal) {
      const raw = RAW_COLUMNS.test(String(header || '').trim());
      if (typeof v === 'number' && !raw) {
        return `<td class="px-3 py-1.5 text-right font-mono whitespace-nowrap ${isTotal ? 'font-extrabold text-white' : 'text-slate-200'}">${esc(money(v))}</td>`;
      }
      return `<td class="px-3 py-1.5 whitespace-nowrap ${isTotal ? 'font-extrabold text-white' : 'text-slate-300'}">${esc(v)}</td>`;
    },

    renderSection: function (s) {
      const headers = s.headers || [];
      const head = headers.map((h) => `<th class="px-3 py-2 text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-400 whitespace-nowrap">${esc(h)}</th>`).join('');
      const body = (s.rows || []).map((r) => {
        const arr = Array.isArray(r) ? r : Object.values(r);
        return `<tr class="border-t border-slate-800/70 hover:bg-slate-800/30">${arr.map((v, i) => this.cell(v, headers[i], false)).join('')}</tr>`;
      }).join('') || `<tr><td colspan="${Math.max(1, headers.length)}" class="px-3 py-6 text-center text-slate-500">ဒေတာ မရှိပါ။</td></tr>`;
      let foot = '';
      if (s.totalRow) {
        const arr = Array.isArray(s.totalRow) ? s.totalRow : Object.values(s.totalRow);
        foot = `<tfoot><tr class="border-t-2 border-slate-600 bg-slate-800/40">${arr.map((v, i) => this.cell(v, headers[i], true)).join('')}</tr></tfoot>`;
      }
      return `
        <div class="mb-5">
          ${s.title ? `<h4 class="text-[11px] font-black uppercase tracking-wider text-sky-300 mb-2">${esc(s.title)}</h4>` : ''}
          <div class="overflow-x-auto rounded-lg border border-slate-800">
            <table class="w-full text-xs"><thead class="bg-slate-900/70"><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>
          </div>
        </div>`;
    },

    render: function (box, m) {
      let html = `<h3 class="text-sm font-black text-white mb-3">${m.title}</h3>`;
      if (m.summary) {
        html += '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">' + m.summary.map(([k, v]) => `
          <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
            <p class="text-[10px] font-bold uppercase text-slate-500">${esc(k)}</p>
            <p class="text-base font-black font-mono mt-1 ${v < 0 ? 'text-rose-400' : 'text-emerald-400'}">${esc(money(v))}</p>
          </div>`).join('') + '</div>';
      }
      html += m.sections.map((s) => this.renderSection(s)).join('');
      if (m.paging) {
        const { page, limit, total } = m.paging;
        const pages = Math.max(1, Math.ceil(total / limit));
        html += `
          <div class="flex items-center justify-between text-xs text-slate-400 mt-2">
            <span>စုစုပေါင်း ${esc(total)} ကြောင်း · စာမျက်နှာ ${page}/${pages}</span>
            <span class="flex gap-2">
              <button type="button" id="rep-pg-prev" class="g-act-btn" ${page <= 1 ? 'disabled' : ''}>Prev</button>
              <button type="button" id="rep-pg-next" class="g-act-btn" ${page >= pages ? 'disabled' : ''}>Next</button>
            </span>
          </div>`;
      }
      if (m.note) html += `<p class="mt-3 text-[11px] text-slate-500 leading-relaxed"><i class="fa-solid fa-circle-info mr-1"></i>${esc(m.note)}</p>`;
      box.innerHTML = html;

      const prev = document.getElementById('rep-pg-prev');
      const next = document.getElementById('rep-pg-next');
      if (prev) prev.addEventListener('click', () => { this.state.page = Math.max(1, this.state.page - 1); this.loadActiveReport(); });
      if (next) next.addEventListener('click', () => { this.state.page += 1; this.loadActiveReport(); });
    },

    exportCsv: function () {
      const m = this.state.model;
      if (!m) { toast('ERROR', 'Export လုပ်ရန် report မရှိသေးပါ။'); return; }
      const safe = Utils.safeCsvCell || ((v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`);
      const lines = [];
      (m.summary || []).forEach(([k, v]) => lines.push([safe(k), safe(v)].join(',')));
      if (m.summary) lines.push('');
      m.sections.forEach((s) => {
        if (s.title) lines.push(safe(s.title));
        if (s.headers && s.headers.length) lines.push(s.headers.map(safe).join(','));
        (s.rows || []).forEach((r) => lines.push((Array.isArray(r) ? r : Object.values(r)).map(safe).join(',')));
        if (s.totalRow) lines.push((Array.isArray(s.totalRow) ? s.totalRow : Object.values(s.totalRow)).map(safe).join(','));
        lines.push('');
      });
      const name = `report_${this.state.activeTab}_${(Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10))}.csv`;
      if (Utils.downloadCsvFile) Utils.downloadCsvFile(name, lines.join('\n'));
    }
  };

  /* ==========================================================================
   * EXPOSE
   * ========================================================================== */
  const PANEL_TO_TAB = {
    'panel-report-financial': 'pl',
    'panel-report-income-detail': 'indetail',
    'panel-report-monthly-income': 'inrep',
    'panel-report-student': 'demo',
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
