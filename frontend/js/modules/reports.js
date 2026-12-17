/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - EXECUTIVE DASHBOARD, FINANCIAL STATEMENTS & TRIAL BALANCE (V2.7 PRO)
 * File: frontend/js/modules/reports.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : String(s || ''));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmt = (v) => (typeof Utils.formatMoney === 'function' ? Utils.formatMoney(num(v), 0) : num(v).toLocaleString('en-US'));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));

  const CLASS_ORDER = [
    'Pre School', 'KG Student',
    'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6',
    'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'
  ];

  let activeReportSubTab = 'financial'; // 'financial' | 'trial-balance' | 'in-detail' | 'in-rep'
  let cachedTbData = null;
  let cachedFinancialData = null;
  let cachedInDetailData = null;
  let cachedInRepData = null;
  let dashQuickMode = 'all';
  let cachedDashListInfo = { demo: {}, listInfo: {}, fy: '' };
  let isFallbackLoading = false;

  // ==============================================================================
  // 0. HOME EXECUTIVE DASHBOARD CONTROLLER (FOR views/dashboard.html)
  // ==============================================================================

  async function initDashboardView() {
    const fySel = document.getElementById('dash-fy-filter');
    if (fySel) {
      const fys = typeof Utils.getDynamicFiscalYears === 'function'
        ? Utils.getDynamicFiscalYears()
        : ['2025-2026', '2026-2027', '2027-2028'];
      const currentFy = typeof Utils.getCurrentAcademicYear === 'function'
        ? Utils.getCurrentAcademicYear()
        : '2026-2027';

      fySel.innerHTML = fys.map(f => `<option value="${esc(f)}" ${f === currentFy ? 'selected' : ''}>FY ${esc(f)}</option>`).join('');
      if (!fySel.dataset.bound) {
        fySel.dataset.bound = '1';
        fySel.addEventListener('change', () => loadDashboardData(true));
      }
    }
    await loadDashboardData(false);
  }

  function setQuickDateDashboard(mode) {
    dashQuickMode = mode;
    ['all', 'today', 'month'].forEach((m) => {
      document.getElementById(`dash-qdate-${m}`)?.classList.toggle('is-active', m === mode);
    });
    const customBtn = document.getElementById('dash-qdate-custom-btn');
    if (customBtn) customBtn.classList.remove('is-active');

    const today = getTodayMMT();
    const fromEl = document.getElementById('dash-date-from');
    const toEl = document.getElementById('dash-date-to');

    if (mode === 'all') {
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
    } else if (mode === 'today') {
      if (fromEl) fromEl.value = today;
      if (toEl) toEl.value = today;
    } else if (mode === 'month') {
      if (fromEl) fromEl.value = `${today.slice(0, 7)}-01`;
      if (toEl) toEl.value = today;
    }

    const pop = document.getElementById('dash-custom-date-popover');
    if (pop) pop.style.display = 'none';
    loadDashboardData(true);
  }

  function toggleCustomDatePopoverDashboard(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const pop = document.getElementById('dash-custom-date-popover');
    if (!pop) return;
    const isOpen = pop.style.display === 'flex';
    pop.style.display = isOpen ? 'none' : 'flex';
  }

  function onCustomDateChangeDashboard() {
    ['all', 'today', 'month'].forEach((m) => {
      document.getElementById(`dash-qdate-${m}`)?.classList.remove('is-active');
    });
    document.getElementById('dash-qdate-custom-btn')?.classList.add('is-active');
    loadDashboardData(true);
  }

  function clearDateFilterDashboard() {
    setQuickDateDashboard('all');
  }

  async function loadDashboardData(forceRefresh = false) {
    const fySel = document.getElementById('dash-fy-filter');
    const fy = (fySel && fySel.value) ? fySel.value.trim() : (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '2026-2027');
    const dateFrom = document.getElementById('dash-date-from')?.value || '';
    const dateTo = document.getElementById('dash-date-to')?.value || '';

    try {
      const res = await window.callApi('getDashboardData', {
        fy,
        dateFrom,
        dateTo,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success) {
        throw new Error(res?.message || 'Dashboard ဒေတာ ရယူ၍ မရပါ။');
      }

      renderDashboardPayload(res, fy);
    } catch (err) {
      console.error('[Dashboard] load error:', err);
      const errRow = (cols) => `<tr><td colspan="${cols}" class="py-4 text-center text-rose-400 text-xs">${esc(err.message)}</td></tr>`;
      const b1 = document.getElementById('dash-daily-balances-body');
      const b2 = document.getElementById('dash-receivables-body');
      const b3 = document.getElementById('dash-payables-body');
      const b4 = document.getElementById('dash-demographics-body');
      if (b1) b1.innerHTML = errRow(4);
      if (b2) b2.innerHTML = errRow(2);
      if (b3) b3.innerHTML = errRow(2);
      if (b4) b4.innerHTML = errRow(4);
    }
  }

  function renderDemographicsCard(demo = {}) {
    const ft = demo.fullTimeStaff || {};
    const pt = demo.partTimeStaff || {};
    const stu = demo.students || {};

    const demoRows = [
      { label: '1. Full Time Teachers', male: num(ft.male), female: num(ft.female), total: num(ft.total) },
      { label: '2. Part Time Teachers', male: num(pt.male), female: num(pt.female), total: num(pt.total) },
      { label: '3. Students',           male: num(stu.male), female: num(stu.female), total: num(stu.total) }
    ];

    const demoBody = document.getElementById('dash-demographics-body');
    const demoFoot = document.getElementById('dash-demographics-foot');

    if (demoBody) {
      demoBody.innerHTML = demoRows.map((r) => `
        <tr class="hover:bg-slate-800/30">
          <td class="py-2 px-3 font-semibold text-slate-200 truncate">${esc(r.label)}</td>
          <td class="py-2 px-3 text-right font-mono text-sky-400 font-bold">${r.male.toLocaleString('en-US')}</td>
          <td class="py-2 px-3 text-right font-mono text-pink-400 font-bold">${r.female.toLocaleString('en-US')}</td>
          <td class="py-2 px-3 text-right font-mono text-emerald-400 font-bold">${r.total.toLocaleString('en-US')}</td>
        </tr>
      `).join('');
    }

    if (demoFoot) {
      const totM = demoRows.reduce((s, r) => s + r.male, 0);
      const totF = demoRows.reduce((s, r) => s + r.female, 0);
      const totAll = demoRows.reduce((s, r) => s + r.total, 0);
      demoFoot.innerHTML = `
        <div class="dash-pinned-total-row dash-demo-grid-row">
          <span class="text-white font-black">TOTAL</span>
          <span class="text-right font-mono font-black text-sky-400">${totM.toLocaleString('en-US')}</span>
          <span class="text-right font-mono font-black text-pink-400">${totF.toLocaleString('en-US')}</span>
          <span class="text-right font-mono font-black text-emerald-400">${totAll.toLocaleString('en-US')}</span>
        </div>
      `;
    }
  }

  function renderDashboardPayload(res, requestedFy = '') {
    const st = res.stats || res.kpis || res.data || {};
    const totalBal = num(st.cashAndBank ?? st.totalCashAndBank ?? st.totalBalance);
    const rev = num(st.totalRevenue ?? st.revenue ?? st.operatingRevenue);
    const exp = num(st.totalExpenses ?? st.expense ?? st.operatingExpense);
    const net = num(st.netProfit ?? st.netSurplus ?? (rev - exp));

    const setKpi = (id, val, colorCls) => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = fmt(val);
        if (colorCls) el.className = `text-sm sm:text-base font-extrabold font-mono tabular-nums mt-0.5 truncate ${colorCls}`;
      }
    };

    setKpi('dash-kpi-total-balance', totalBal, 'text-sky-400');
    setKpi('dash-kpi-revenue', rev, 'text-emerald-400');
    setKpi('dash-kpi-expense', exp, 'text-rose-400');
    setKpi('dash-kpi-net', net, net >= 0 ? 'text-white' : 'text-rose-400');

    // 1. Daily Balances Table
    const dailyBody = document.getElementById('dash-daily-balances-body');
    const dailyFoot = document.getElementById('dash-daily-balances-foot');
    const dailyRows = Array.isArray(res.dailyBalances) ? res.dailyBalances : [
      { label: 'Total Cash & Bank Balance', account: totalBal, cashier: 0, diff: totalBal }
    ];
    if (dailyBody) {
      dailyBody.innerHTML = dailyRows.map((r) => {
        const acc = num(r.account ?? r.accountBal);
        const cas = num(r.cashier ?? r.cashierBal);
        const diff = num(r.diff ?? r.different ?? (acc - cas));
        return `
          <tr class="hover:bg-slate-800/30">
            <td class="py-2 px-3 font-bold text-slate-200">${esc(r.label || r.name || '-')}</td>
            <td class="py-2 px-2.5 text-right font-mono text-emerald-400">${fmt(acc)}</td>
            <td class="py-2 px-2.5 text-right font-mono text-sky-400">${fmt(cas)}</td>
            <td class="py-2 px-3 text-right font-mono font-bold ${diff === 0 ? 'text-slate-400' : 'text-amber-400'}">${fmt(diff)}</td>
          </tr>
        `;
      }).join('');
    }
    if (dailyFoot) {
      const tAcc = dailyRows.reduce((s, r) => s + num(r.account ?? r.accountBal), 0);
      const tCas = dailyRows.reduce((s, r) => s + num(r.cashier ?? r.cashierBal), 0);
      const tDiff = dailyRows.reduce((s, r) => s + num(r.diff ?? r.different ?? (num(r.account ?? r.accountBal) - num(r.cashier ?? r.cashierBal))), 0);
      dailyFoot.innerHTML = `
        <tr class="bg-slate-900/90 font-black border-t border-slate-700 text-xs">
          <td class="py-2 px-3 text-white">TOTAL</td>
          <td class="py-2 px-2.5 text-right font-mono text-emerald-400">${fmt(tAcc)}</td>
          <td class="py-2 px-2.5 text-right font-mono text-sky-400">${fmt(tCas)}</td>
          <td class="py-2 px-3 text-right font-mono text-amber-400">${fmt(tDiff)}</td>
        </tr>
      `;
    }

    // 2. Receivables Table (Pinned Bottom Total Bar)
    const recBody = document.getElementById('dash-receivables-body');
    const recFoot = document.getElementById('dash-receivables-foot');
    const recRows = Array.isArray(res.receivables) ? res.receivables : [];
    if (recBody) {
      recBody.innerHTML = recRows.length === 0
        ? '<tr><td colspan="2" class="py-4 text-center text-slate-500 text-xs">ရရန်ကြွေး (Receivable) စာရင်း မရှိပါ။</td></tr>'
        : recRows.map((r) => `
            <tr class="hover:bg-slate-800/30">
              <td class="py-2 px-3 font-semibold text-slate-200">${esc(r.label || r.name || r.category)}</td>
              <td class="py-2 px-3 text-right font-mono text-teal-400 font-bold">${fmt(r.amount)}</td>
            </tr>
          `).join('');
    }
    if (recFoot) {
      const tRec = recRows.reduce((s, r) => s + num(r.amount), 0);
      recFoot.innerHTML = `
        <div class="dash-pinned-total-row">
          <span class="text-white font-black">TOTAL RECEIVABLE</span>
          <span class="font-mono font-black text-teal-400">${fmt(tRec)}</span>
        </div>
      `;
    }

    // 3. Payables Table
    const payBody = document.getElementById('dash-payables-body');
    const payFoot = document.getElementById('dash-payables-foot');
    const payRows = Array.isArray(res.payables) ? res.payables : [];
    if (payBody) {
      payBody.innerHTML = payRows.length === 0
        ? '<tr><td colspan="2" class="py-4 text-center text-slate-500 text-xs">ပေးရန်တာဝန် (Payable) စာရင်း မရှိပါ။</td></tr>'
        : payRows.map((r) => `
            <tr class="hover:bg-slate-800/30">
              <td class="py-2 px-3 font-semibold text-slate-200">${esc(r.label || r.name || r.category)}</td>
              <td class="py-2 px-3 text-right font-mono text-rose-400 font-bold">${fmt(r.amount)}</td>
            </tr>
          `).join('');
    }
    if (payFoot) {
      const tPay = payRows.reduce((s, r) => s + num(r.amount), 0);
      payFoot.innerHTML = `
        <tr class="bg-slate-900/90 font-black border-t border-slate-700 text-xs">
          <td class="py-2 px-3 text-white">TOTAL PAYABLE</td>
          <td class="py-2 px-3 text-right font-mono text-rose-400">${fmt(tPay)}</td>
        </tr>
      `;
    }

    // 4. HR Breakdown Modal
    const hrBody = document.getElementById('dash-hr-breakdown-body');
    const hrFoot = document.getElementById('dash-hr-breakdown-foot');
    const hrRows = Array.isArray(res.hrBreakdown) ? res.hrBreakdown : [];
    if (hrBody) {
      hrBody.innerHTML = hrRows.length === 0
        ? '<tr><td colspan="2" class="py-4 text-center text-slate-500 text-xs">HR Payroll မှတ်တမ်း မရှိသေးပါ။</td></tr>'
        : hrRows.map((r) => `
            <tr class="hover:bg-slate-800/30">
              <td class="py-2 px-3.5 font-semibold text-slate-200">${esc(r.category || r.label)}</td>
              <td class="py-2 px-3.5 text-right font-mono text-purple-300 font-bold">${fmt(r.amount)}</td>
            </tr>
          `).join('');
    }
    if (hrFoot) {
      const tHr = hrRows.reduce((s, r) => s + num(r.amount), 0);
      hrFoot.innerHTML = `
        <tr class="bg-slate-900/90 font-black border-t border-slate-700 text-xs">
          <td class="py-2 px-3.5 text-white">TOTAL HR PAYROLL</td>
          <td class="py-2 px-3.5 text-right font-mono text-purple-300">${fmt(tHr)}</td>
        </tr>
      `;
    }

    // 5. Teacher & Student Information (Active Only) + Cache List Info
    const demo = res.demographics || res.data?.demographics || {};
    const listInfo = res.listInfo || res.data?.listInfo || {};
    const activeFy = listInfo.fy || res.fy || requestedFy || '';

    cachedDashListInfo = { demo, listInfo, fy: activeFy };
    renderDemographicsCard(demo);

    // If backend hasn't been deployed with listInfo yet (or returned empty), hydrate live from directory endpoints
    const hasStuClass = Array.isArray(listInfo.studentsByClass) && listInfo.studentsByClass.length > 0;
    const hasStaffPos = (Array.isArray(listInfo.staffFullTime) && listInfo.staffFullTime.length > 0) ||
                        (Array.isArray(listInfo.staffPartTime) && listInfo.staffPartTime.length > 0);
    if (!hasStuClass || !hasStaffPos) {
      hydrateDirectoryFallback(activeFy);
    }
  }

  function resolveGenderFrontend(rawGender, rawName) {
    const cleanName = String(rawName || '').replace(/^\[.*?\]\s*/, '').trim();
    const autoGen = typeof Utils.autoDetectGender === 'function' ? Utils.autoDetectGender(cleanName) : 'Male';
    const g = String(rawGender || '').trim().toLowerCase();
    if (!g || g === 'non') return autoGen;
    if (g === 'female' || g === 'f' || g === 'မ' || g.startsWith('fem')) return 'Female';
    if (g === 'male' || g === 'm' || g === 'ကျား' || g.startsWith('mal')) {
      return autoGen === 'Female' ? 'Female' : 'Male';
    }
    return autoGen;
  }

  async function hydrateDirectoryFallback(fyVal = '') {
    if (isFallbackLoading) return;
    isFallbackLoading = true;

    const cleanFy = String(fyVal || (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '2026-2027')).replace(/^FY\s*/i, '').trim();

    try {
      const [stuRes, ftRes, ptRes] = await Promise.allSettled([
        window.callApi('getStudentData', { page: 1, limit: 1000, fy: cleanFy === 'all' ? '' : cleanFy, forceRefresh: true }, 'GET'),
        window.callApi('getStaffData', { category: 'Full Time', page: 1, limit: 500, forceRefresh: true }, 'GET'),
        window.callApi('getStaffData', { category: 'Part Time', page: 1, limit: 500, forceRefresh: true }, 'GET')
      ]);

      const stuRows = (stuRes.status === 'fulfilled' && stuRes.value?.success && Array.isArray(stuRes.value.data))
        ? stuRes.value.data : [];
      const ftRows = (ftRes.status === 'fulfilled' && ftRes.value?.success && Array.isArray(ftRes.value.data))
        ? ftRes.value.data : [];
      const ptRows = (ptRes.status === 'fulfilled' && ptRes.value?.success && Array.isArray(ptRes.value.data))
        ? ptRes.value.data : [];

      // Active Students by Class
      let stuTotal = 0, stuMale = 0, stuFemale = 0, bCnt = 0, sCnt = 0, dCnt = 0;
      const clsMap = new Map();

      stuRows.forEach((r) => {
        const st = String(r.status || 'Active').trim().toLowerCase();
        const td = String(r.transfer_date || r.transferDate || '').trim();
        if (st === 'inactive' || td) return;

        stuTotal++;
        const gen = resolveGenderFrontend(r.gender, r.name || r.fyid_name);
        if (gen === 'Female') stuFemale++; else stuMale++;

        const catLow = String(r.category || '').toLowerCase();
        const isSemi = catLow.includes('semi');
        const isBoarder = !isSemi && catLow.includes('boarder');
        if (isSemi) sCnt++; else if (isBoarder) bCnt++; else dCnt++;

        const cls = String(r.class || 'Unassigned').trim() || 'Unassigned';
        if (!clsMap.has(cls)) {
          clsMap.set(cls, { className: cls, boarder: 0, semiBoarder: 0, dayStudent: 0, male: 0, female: 0, total: 0 });
        }
        const c = clsMap.get(cls);
        c.total++;
        if (gen === 'Female') c.female++; else c.male++;
        if (isSemi) c.semiBoarder++; else if (isBoarder) c.boarder++; else c.dayStudent++;
      });

      const studentsByClass = Array.from(clsMap.values()).sort((a, b) => {
        const ia = CLASS_ORDER.indexOf(a.className);
        const ib = CLASS_ORDER.indexOf(b.className);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        return a.className.localeCompare(b.className);
      });

      const aggStaff = (rows) => {
        let total = 0, male = 0, female = 0;
        const posMap = new Map();
        rows.forEach((r) => {
          const st = String(r.status || 'Active').trim().toLowerCase();
          const rd = String(r.resigned_date || r.resignedDate || '').trim();
          if (st === 'inactive' || rd) return;

          total++;
          const gen = resolveGenderFrontend(r.gender, r.name || r.staff_idname || r.staffIdName);
          if (gen === 'Female') female++; else male++;

          const pos = String(r.position || 'Unassigned').trim() || 'Unassigned';
          if (!posMap.has(pos)) posMap.set(pos, { position: pos, male: 0, female: 0, total: 0 });
          const p = posMap.get(pos);
          p.total++;
          if (gen === 'Female') p.female++; else p.male++;
        });
        const byPosition = Array.from(posMap.values()).sort((a, b) => (b.total - a.total) || a.position.localeCompare(b.position));
        return { total, male, female, byPosition };
      };

      const ftAgg = aggStaff(ftRows);
      const ptAgg = aggStaff(ptRows);

      const newDemo = {
        students: { male: stuMale, female: stuFemale, total: stuTotal, boarder: bCnt, semiBoarder: sCnt, dayStudent: dCnt },
        fullTimeStaff: { male: ftAgg.male, female: ftAgg.female, total: ftAgg.total },
        partTimeStaff: { male: ptAgg.male, female: ptAgg.female, total: ptAgg.total },
        totalActive: stuTotal + ftAgg.total + ptAgg.total,
        totalMale: stuMale + ftAgg.male + ptAgg.male,
        totalFemale: stuFemale + ftAgg.female + ptAgg.female
      };

      const newListInfo = {
        fy: cleanFy,
        studentsByClass,
        staffFullTime: ftAgg.byPosition,
        staffPartTime: ptAgg.byPosition
      };

      cachedDashListInfo = { demo: newDemo, listInfo: newListInfo, fy: cleanFy };
      renderDemographicsCard(newDemo);

      const modal = document.getElementById('dash-list-info-modal');
      if (modal && !modal.classList.contains('hidden')) {
        renderDashListInfoModal();
      }
    } catch (err) {
      console.warn('[Dashboard Fallback] Directory load warning:', err.message);
    } finally {
      isFallbackLoading = false;
    }
  }

  async function openDashListInfoModal(defaultTab = 'students') {
    const modal = document.getElementById('dash-list-info-modal');
    if (!modal) return;

    renderDashListInfoModal();
    switchDashListInfoTab(defaultTab);
    modal.classList.remove('hidden');

    const li = cachedDashListInfo?.listInfo || {};
    const hasData = (Array.isArray(li.studentsByClass) && li.studentsByClass.length > 0) ||
                    (Array.isArray(li.staffFullTime) && li.staffFullTime.length > 0) ||
                    (Array.isArray(li.staffPartTime) && li.staffPartTime.length > 0);
    if (!hasData) {
      const fySel = document.getElementById('dash-fy-filter');
      await hydrateDirectoryFallback(fySel ? fySel.value : cachedDashListInfo.fy);
    }
  }

  function closeDashListInfoModal() {
    document.getElementById('dash-list-info-modal')?.classList.add('hidden');
  }

  function switchDashListInfoTab(tab = 'students') {
    const isStu = tab !== 'staff';
    document.getElementById('dash-listinfo-tab-students')?.classList.toggle('is-active', isStu);
    document.getElementById('dash-listinfo-tab-staff')?.classList.toggle('is-active', !isStu);
    document.getElementById('dash-listinfo-panel-students')?.classList.toggle('hidden', !isStu);
    document.getElementById('dash-listinfo-panel-staff')?.classList.toggle('hidden', isStu);
  }

  function renderDashListInfoModal() {
    const { listInfo, fy } = cachedDashListInfo || {};
    const subEl = document.getElementById('dash-list-info-subtitle');
    if (subEl) {
      const fyTxt = fy && fy !== 'all' ? `FY ${fy}` : 'Current Academic Year';
      subEl.textContent = `${fyTxt} • Active Students (By Class) & Active Staff Breakdown`;
    }

    // 1. Students By Class
    const stuRows = Array.isArray(listInfo?.studentsByClass) ? listInfo.studentsByClass : [];
    const stuBody = document.getElementById('dash-listinfo-students-body');
    const stuFoot = document.getElementById('dash-listinfo-students-foot');

    if (stuBody) {
      stuBody.innerHTML = stuRows.length === 0
        ? '<tr><td colspan="8" class="py-6 text-center text-slate-500 text-xs">Active Student စာရင်း မရှိသေးပါ။</td></tr>'
        : stuRows.map((r, i) => `
            <tr class="hover:bg-slate-800/30">
              <td class="py-2 px-3 text-center font-mono text-slate-500">${i + 1}</td>
              <td class="py-2 px-3 font-bold text-slate-100">${esc(r.className)}</td>
              <td class="py-2 px-3 text-right font-mono text-amber-300">${num(r.boarder).toLocaleString('en-US')}</td>
              <td class="py-2 px-3 text-right font-mono text-teal-300">${num(r.semiBoarder).toLocaleString('en-US')}</td>
              <td class="py-2 px-3 text-right font-mono text-indigo-300">${num(r.dayStudent).toLocaleString('en-US')}</td>
              <td class="py-2 px-3 text-right font-mono text-sky-400 font-bold">${num(r.male).toLocaleString('en-US')}</td>
              <td class="py-2 px-3 text-right font-mono text-pink-400 font-bold">${num(r.female).toLocaleString('en-US')}</td>
              <td class="py-2 px-3 text-right font-mono text-emerald-400 font-black">${num(r.total).toLocaleString('en-US')}</td>
            </tr>
          `).join('');
    }

    if (stuFoot) {
      const sumB = stuRows.reduce((s, r) => s + num(r.boarder), 0);
      const sumS = stuRows.reduce((s, r) => s + num(r.semiBoarder), 0);
      const sumD = stuRows.reduce((s, r) => s + num(r.dayStudent), 0);
      const sumM = stuRows.reduce((s, r) => s + num(r.male), 0);
      const sumF = stuRows.reduce((s, r) => s + num(r.female), 0);
      const sumT = stuRows.reduce((s, r) => s + num(r.total), 0);
      stuFoot.innerHTML = `
        <tr class="bg-slate-900/95 font-black border-t border-slate-700 text-xs">
          <td colspan="2" class="py-2.5 px-3 text-white">TOTAL ACTIVE STUDENTS</td>
          <td class="py-2.5 px-3 text-right font-mono text-amber-300">${sumB.toLocaleString('en-US')}</td>
          <td class="py-2.5 px-3 text-right font-mono text-teal-300">${sumS.toLocaleString('en-US')}</td>
          <td class="py-2.5 px-3 text-right font-mono text-indigo-300">${sumD.toLocaleString('en-US')}</td>
          <td class="py-2.5 px-3 text-right font-mono text-sky-400">${sumM.toLocaleString('en-US')}</td>
          <td class="py-2.5 px-3 text-right font-mono text-pink-400">${sumF.toLocaleString('en-US')}</td>
          <td class="py-2.5 px-3 text-right font-mono text-emerald-400">${sumT.toLocaleString('en-US')}</td>
        </tr>
      `;
    }

    // 2. Staff Breakdown (Full Time & Part Time)
    const renderStaffMiniTable = (rows, bodyId, footId, badgeId) => {
      const bEl = document.getElementById(bodyId);
      const fEl = document.getElementById(footId);
      const badgeEl = document.getElementById(badgeId);
      const list = Array.isArray(rows) ? rows : [];
      const tM = list.reduce((s, r) => s + num(r.male), 0);
      const tF = list.reduce((s, r) => s + num(r.female), 0);
      const tAll = list.reduce((s, r) => s + num(r.total), 0);

      if (badgeEl) badgeEl.textContent = `${tAll.toLocaleString('en-US')} Active`;
      if (bEl) {
        bEl.innerHTML = list.length === 0
          ? '<tr><td colspan="4" class="py-4 text-center text-slate-500 text-xs">Active Staff စာရင်း မရှိပါ။</td></tr>'
          : list.map((r) => `
              <tr class="hover:bg-slate-800/30">
                <td class="py-2 px-3 font-semibold text-slate-200">${esc(r.position)}</td>
                <td class="py-2 px-2.5 text-right font-mono text-sky-400">${num(r.male).toLocaleString('en-US')}</td>
                <td class="py-2 px-2.5 text-right font-mono text-pink-400">${num(r.female).toLocaleString('en-US')}</td>
                <td class="py-2 px-3 text-right font-mono text-emerald-400 font-bold">${num(r.total).toLocaleString('en-US')}</td>
              </tr>
            `).join('');
      }
      if (fEl) {
        fEl.innerHTML = `
          <tr class="bg-slate-900/95 font-black border-t border-slate-700 text-xs">
            <td class="py-2 px-3 text-white">SUBTOTAL</td>
            <td class="py-2 px-2.5 text-right font-mono text-sky-400">${tM.toLocaleString('en-US')}</td>
            <td class="py-2 px-2.5 text-right font-mono text-pink-400">${tF.toLocaleString('en-US')}</td>
            <td class="py-2 px-3 text-right font-mono text-emerald-400">${tAll.toLocaleString('en-US')}</td>
          </tr>
        `;
      }
      return { tM, tF, tAll };
    };

    const ftTotals = renderStaffMiniTable(listInfo?.staffFullTime, 'dash-listinfo-ft-body', 'dash-listinfo-ft-foot', 'dash-listinfo-ft-badge');
    const ptTotals = renderStaffMiniTable(listInfo?.staffPartTime, 'dash-listinfo-pt-body', 'dash-listinfo-pt-foot', 'dash-listinfo-pt-badge');

    const grandEl = document.getElementById('dash-listinfo-staff-grand');
    if (grandEl) {
      const gM = ftTotals.tM + ptTotals.tM;
      const gF = ftTotals.tF + ptTotals.tF;
      const gAll = ftTotals.tAll + ptTotals.tAll;
      grandEl.innerHTML = `
        <span class="font-black text-white uppercase tracking-wider">Total Active Staff (Full Time + Part Time)</span>
        <div class="flex items-center gap-4 font-mono font-black">
          <span class="text-sky-400">Male: ${gM.toLocaleString('en-US')}</span>
          <span class="text-pink-400">Female: ${gF.toLocaleString('en-US')}</span>
          <span class="text-emerald-400">Total: ${gAll.toLocaleString('en-US')}</span>
        </div>
      `;
    }
  }

  // ==============================================================================
  // 1. REPORTS INITIALIZATION, app.js PANEL BRIDGE & SUB-TAB SWITCHER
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

  async function showReportPanel(panelId) {
    if (panelId === 'panel-report-income-detail') activeReportSubTab = 'in-detail';
    else if (panelId === 'panel-report-monthly-income') activeReportSubTab = 'in-rep';
    else activeReportSubTab = 'financial';
    await initReportsView();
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

    document.querySelectorAll('.report-subtab-btn').forEach(btn => {
      btn.classList.remove('bg-sky-500/15', 'text-sky-300', 'border-sky-500/30');
      btn.classList.add('text-slate-400', 'border-transparent');
    });

    const activeBtn = document.getElementById(`btn-subtab-${subTab}`);
    if (activeBtn) {
      activeBtn.classList.remove('text-slate-400', 'border-transparent');
      activeBtn.classList.add('bg-sky-500/15', 'text-sky-300', 'border-sky-500/30');
    }

    document.querySelectorAll('.report-subview').forEach(view => view.classList.add('hidden'));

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
        <div class="table-container overflow-x-auto">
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
        <div class="table-container overflow-x-auto">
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
  // 5. GLOBAL CSV EXPORT DISPATCHER (FOR ALL 4 SUB-TABS)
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
    } else if (activeReportSubTab === 'in-detail') {
      if (!cachedInDetailData?.data?.length) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Income Detail ဒေတာ မရှိပါ။');
        return;
      }
      const lines = ['NO,CLASS,FYID,STUDENT NAME,CATEGORY,PROMO,TOTAL TUITION,PAID AMOUNT,BALANCE DUE'];
      cachedInDetailData.data.forEach((r, i) => {
        lines.push([i + 1, safe(r.class || r.studentClass), safe(r.fyid || r.studentId), safe(r.studentName || r.name), safe(r.category), safe(r.promo || 'Original price'), r.totalTuition || 0, r.paidAmount || 0, r.balanceDue || 0].join(','));
      });
      Utils.downloadCsvFile(`income_detail_${fy}_${today}.csv`, lines.join('\n'));
    } else if (activeReportSubTab === 'in-rep') {
      if (!cachedInRepData?.data?.length) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Monthly Income ဒေတာ မရှိပါ။');
        return;
      }
      const lines = ['NO,MONTH,REGISTRATION,SERVICES,FERRY,NIGHT STUDY,OTHERS,TOTAL INCOME'];
      cachedInRepData.data.forEach((r, i) => {
        lines.push([i + 1, safe(r.month), r.registration || 0, r.services || 0, r.ferry || 0, r.nightStudy || 0, r.others || 0, r.total || 0].join(','));
      });
      Utils.downloadCsvFile(`monthly_income_${fy}_${today}.csv`, lines.join('\n'));
    }
  }

  // Global Exports
  window.ReportsModule = {
    initDashboardView,
    dashboard: { loadDashboardData }
  };
  window.loadDashboardData = loadDashboardData;
  window.setQuickDateDashboard = setQuickDateDashboard;
  window.toggleCustomDatePopoverDashboard = toggleCustomDatePopoverDashboard;
  window.onCustomDateChangeDashboard = onCustomDateChangeDashboard;
  window.clearDateFilterDashboard = clearDateFilterDashboard;
  window.openDashListInfoModal = openDashListInfoModal;
  window.closeDashListInfoModal = closeDashListInfoModal;
  window.switchDashListInfoTab = switchDashListInfoTab;

  window.initReportsView = initReportsView;
  window.showReportPanel = showReportPanel;
  window.switchReportSubTab = switchReportSubTab;
  window.onReportsFilterChange = onReportsFilterChange;
  window.loadFinancialStatement = loadFinancialStatement;
  window.loadTrialBalance = loadTrialBalance;
  window.syncJournalFromMainBooksNow = syncJournalFromMainBooksNow;
  window.loadInDetailReport = loadInDetailReport;
  window.loadInRepReport = loadInRepReport;
  window.exportCurrentReportCsv = exportCurrentReportCsv;

})(window);
