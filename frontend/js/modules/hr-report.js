/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - HR PAYROLL INTEGRATED REPORTS MODULE
 * File: frontend/js/modules/hr-report.js
 *
 * 💡 Sub-Tabs:
 *   1. Salary Report (`Summary HR Salary Report` - Selected FY vs Current Year)
 *   2. Bonus & Fund Report (`Full Time Staff Bonus & Fund Report` with Join/Resign Date & Status Color)
 * ==============================================================================
 */

(function (window) {
  'use strict';

  let activeSubTab = 'salary'; // 'salary' | 'fund'
  let lastSalaryData = null;
  let lastFundData = null;
  let searchTimer = null;

  const esc = (s) => (window.Utils?.escapeHtml ? window.Utils.escapeHtml(s) : String(s ?? ''));
  const fmt = (v) => {
    const n = Number(v || 0);
    return window.Utils?.formatMoney ? window.Utils.formatMoney(n, 0) : n.toLocaleString('en-US');
  };

  function isActive() {
    const wrap = document.getElementById('hr-report-view-wrap');
    return Boolean(wrap && !wrap.classList.contains('hidden'));
  }

  function syncReportBtnUI(active) {
    const btn = document.getElementById('hr-btn-reports');
    if (!btn) return;
    btn.className = active ? 'g-dep-btn is-active' : 'g-dep-btn';
    btn.innerHTML = `<i class="fa-solid fa-chart-column" style="font-size: 11px; color: ${active ? '#7dd3fc' : '#38bdf8'};"></i><span>Reports</span>`;
  }

  async function toggle() {
    const listWrap = document.getElementById('hr-list-view-wrap');
    const repWrap = document.getElementById('hr-report-view-wrap');
    if (!listWrap || !repWrap) return;

    const willShow = repWrap.classList.contains('hidden');
    listWrap.classList.toggle('hidden', willShow);
    repWrap.classList.toggle('hidden', !willShow);
    syncReportBtnUI(willShow);

    if (willShow) {
      await load(false);
    }
  }

  async function switchSubTab(tab) {
    activeSubTab = tab === 'fund' ? 'fund' : 'salary';
    await load(false);
  }

  function onSearchDebounced() {
    if (activeSubTab !== 'fund') return;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      load(true);
    }, 350);
  }

  function buildSubTabHeader() {
    const isSal = activeSubTab === 'salary';
    const isFund = activeSubTab === 'fund';

    return `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#0c1322] border border-slate-800 rounded-xl">
        <div class="flex items-center gap-2">
          <button type="button" onclick="window.HrReport && window.HrReport.switchSubTab('salary')"
            class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer"
            style="${isSal
              ? 'background-color: rgba(56, 189, 248, 0.14); color: #ffffff; border: 1.5px solid #38bdf8;'
              : 'background-color: transparent; color: #94a3b8; border: 1px solid rgba(51, 65, 85, 0.6);'}">
            <i class="fa-solid fa-calendar-check" style="color: #38bdf8; font-size: 11px;"></i>
            <span>Salary Report</span>
          </button>

          <button type="button" onclick="window.HrReport && window.HrReport.switchSubTab('fund')"
            class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer"
            style="${isFund
              ? 'background-color: rgba(52, 211, 153, 0.14); color: #ffffff; border: 1.5px solid #34d399;'
              : 'background-color: transparent; color: #94a3b8; border: 1px solid rgba(51, 65, 85, 0.6);'}">
            <i class="fa-solid fa-hand-holding-dollar" style="color: #34d399; font-size: 11px;"></i>
            <span>Bonus &amp; Fund Report</span>
          </button>
        </div>

        <button type="button" onclick="window.HrReport && window.HrReport.toggle()"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-bold text-xs transition cursor-pointer shadow-sm">
          <i class="fa-solid fa-arrow-left text-[10px] text-sky-400"></i>
          <span>Back to HR Payroll</span>
        </button>
      </div>
    `;
  }

  async function load(forceRefresh = false) {
    const repWrap = document.getElementById('hr-report-view-wrap');
    if (!repWrap) return;

    const headerHtml = buildSubTabHeader();
    repWrap.innerHTML = headerHtml + `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-xs">
        <i class="fa-solid fa-spinner fa-spin mr-2 text-sky-400"></i> HR Report ဇယား ပြုစုနေပါသည်...
      </div>
    `;

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      if (activeSubTab === 'salary') {
        const fyEl = document.getElementById('hr-filter-fy');
        const selectedFy = (fyEl && fyEl.value) ? fyEl.value.trim() : '';

        const res = await window.callApi('getHrSalaryReportData', {
          fy: selectedFy,
          compareFy: selectedFy,
          forceRefresh: Boolean(forceRefresh)
        }, 'POST');

        if (!res || !res.success || !res.data) {
          throw new Error(res?.message || 'HR Salary Report ရယူ၍ မရပါ။');
        }

        lastSalaryData = res.data;
        renderSalaryReport(repWrap, headerHtml, res.data);
      } else {
        const searchVal = (document.getElementById('hr-payroll-search')?.value || '').trim();
        const res = await window.callApi('getFundReportData', {
          searchVal,
          forceRefresh: Boolean(forceRefresh)
        }, 'POST');

        if (!res || !res.success) {
          throw new Error(res?.message || 'Bonus & Fund Report ရယူ၍ မရပါ။');
        }

        lastFundData = res.data || [];
        renderFundReport(repWrap, headerHtml, lastFundData);
      }
    } catch (err) {
      console.error('[HrReport] Load error:', err);
      repWrap.innerHTML = headerHtml + `
        <div class="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-rose-300 text-xs">
          <i class="fa-solid fa-triangle-exclamation mr-2"></i>Report Error: ${esc(err.message)}
        </div>
      `;
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  function moneyCell(val, colorHex = '#f8fafc', isCurrent = false, isTotalCol = false) {
    const n = Number(val || 0);
    const bgStyle = isCurrent ? 'background-color: rgba(99, 102, 241, 0.05) !important;' : '';
    if (n === 0) {
      return `<td class="text-right font-mono" style="${bgStyle} color: #475569 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 12px !important;">0</td>`;
    }
    const weight = isTotalCol ? 'font-weight: 800 !important;' : 'font-weight: 600 !important;';
    return `<td class="text-right font-mono" style="${bgStyle} color: ${colorHex} !important; ${weight} border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 12px !important;">${fmt(n)}</td>`;
  }

  function renderSalaryReport(container, headerHtml, data) {
    const { dropdownFy, currentFy, rows, totals } = data;
    const isSameFy = dropdownFy === currentFy;

    const thBase = 'position: static !important; padding: 9px 12px !important; font-size: 11px !important; border: 1px solid rgba(51, 65, 85, 0.45) !important;';
    const thDark = `${thBase} background-color: #0e172a !important; color: #94a3b8 !important;`;
    const thSel = `${thBase} background-color: #0f253a !important; color: #38bdf8 !important; text-align: center !important;`;
    const thCur = `${thBase} background-color: #181f42 !important; color: #a5b4fc !important; text-align: center !important;`;

    const infoBar = isSameFy ? `
      <div class="px-4 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[11px] text-amber-300 font-semibold">
        <i class="fa-solid fa-circle-info mr-1.5"></i>နှစ်တူညီနေပါသည် (${esc(currentFy)}) — နှိုင်းယှဉ်ကြည့်လိုပါက အပေါ် FY Dropdown မှ ယခင်နှစ်ကို ရွေးချယ်နိုင်ပါသည်။
      </div>
    ` : '';

    const rowsHtml = rows.map((r) => {
      const s = r.selected, c = r.current;
      return `
        <tr class="hover:bg-slate-800/30">
          <td class="text-center font-mono" style="color: #64748b !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 12px !important;">${r.no}</td>
          <td class="font-bold" style="color: #f1f5f9 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 12px !important;">${esc(r.month)}</td>
          ${moneyCell(s.ftSalary, '#e2e8f0')}
          ${moneyCell(s.ptSalary, '#e2e8f0')}
          ${moneyCell(s.bonusFund, '#34d399')}
          ${moneyCell(s.total, '#38bdf8', false, true)}
          ${moneyCell(c.ftSalary, '#e2e8f0', true)}
          ${moneyCell(c.ptSalary, '#e2e8f0', true)}
          ${moneyCell(c.bonusFund, '#34d399', true)}
          ${moneyCell(c.total, '#a5b4fc', true, true)}
        </tr>
      `;
    }).join('');

    const ts = totals.selected, tc = totals.current;
    const totalCell = (v, color = '#f8fafc') => {
      const n = Number(v || 0);
      return `<td class="text-right font-mono" style="background-color: #0e172a !important; color: ${n > 0 ? color : '#64748b'} !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 10px 12px !important; font-weight: 800 !important;">${fmt(n)}</td>`;
    };

    container.innerHTML = headerHtml + infoBar + `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div class="px-4 py-3 bg-[#0e172a] border-b border-slate-800 flex items-center justify-between">
          <h3 class="text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-2">
            <i class="fa-solid fa-money-check-dollar"></i> Summary HR Salary Report
          </h3>
          <span class="text-[11px] font-mono text-slate-400">Selected FY (${esc(dropdownFy)}) vs Current Year (${esc(currentFy)})</span>
        </div>
        <div class="overflow-x-auto">
          <table class="stu-rep-table w-full border-collapse min-w-[980px]">
            <thead>
              <tr>
                <th colspan="2" style="${thDark} text-align: left !important;">SUMMARY HR SALARY REPORT</th>
                <th colspan="4" style="${thSel}">Selected FY: ${esc(dropdownFy)}</th>
                <th colspan="4" style="${thCur}">Current Year: ${esc(currentFy)} (Auto)</th>
              </tr>
              <tr>
                <th class="w-14" style="${thDark} text-align: center !important;">NO</th>
                <th class="w-24" style="${thDark} text-align: left !important;">MONTH</th>
                <th style="${thSel}">FULL TIME</th>
                <th style="${thSel}">PART TIME</th>
                <th style="${thSel}">BONUS &amp; FUND</th>
                <th style="${thSel}">TOTAL</th>
                <th style="${thCur}">FULL TIME</th>
                <th style="${thCur}">PART TIME</th>
                <th style="${thCur}">BONUS &amp; FUND</th>
                <th style="${thCur}">TOTAL</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="2" style="background-color: #0e172a !important; color: #f8fafc !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 10px 12px !important; font-weight: 800 !important;">TOTAL</td>
                ${totalCell(ts.ftSalary)}
                ${totalCell(ts.ptSalary)}
                ${totalCell(ts.bonusFund, '#34d399')}
                ${totalCell(ts.total, '#38bdf8')}
                ${totalCell(tc.ftSalary)}
                ${totalCell(tc.ptSalary)}
                ${totalCell(tc.bonusFund, '#34d399')}
                ${totalCell(tc.total, '#a5b4fc')}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;
  }

  function renderFundReport(container, headerHtml, list) {
    let totBonus = 0, totFund = 0, totAll = 0;

    const rowsHtml = (list || []).map((r) => {
      const bonus = Number(r.bonusBalance || 0);
      const fund = Number(r.fundBalance || 0);
      const total = Number(r.totalBalances || 0);
      totBonus += bonus;
      totFund += fund;
      totAll += total;

      const isActive = String(r.status || 'Active').toLowerCase() === 'active';
      const statusHtml = isActive
        ? '<span class="inline-flex items-center justify-center gap-1.5 font-extrabold text-xs" style="color: #34d399 !important;"><span style="width:6px;height:6px;border-radius:9999px;background:#34d399;display:inline-block;"></span> Active</span>'
        : '<span class="inline-flex items-center justify-center gap-1.5 font-extrabold text-xs" style="color: #fb7185 !important;"><span style="width:6px;height:6px;border-radius:9999px;background:#fb7185;display:inline-block;"></span> Inactive</span>';

      return `
        <tr class="hover:bg-slate-800/30">
          <td class="text-center font-mono" style="color: #64748b !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${r.no}</td>
          <td class="font-mono" style="color: #cbd5e1 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.joinDate || '-')}</td>
          <td class="font-mono" style="color: #cbd5e1 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.fundDate || '-')}</td>
          <td class="text-center font-mono font-bold" style="color: #fbbf24 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.staffId)}</td>
          <td class="font-bold whitespace-nowrap" style="color: #f8fafc !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.name)}</td>
          <td style="color: #a5b4fc !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.position || '-')}</td>
          ${moneyCell(bonus, '#34d399')}
          ${moneyCell(fund, '#2dd4bf')}
          ${moneyCell(total, '#38bdf8', false, true)}
          <td class="text-center" style="border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${statusHtml}</td>
          <td class="font-mono" style="color: ${r.resignedDate && r.resignedDate !== '-' ? '#fb7185' : '#64748b'} !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 8px 12px !important;">${esc(r.resignedDate || '-')}</td>
        </tr>
      `;
    }).join('');

    const thStyle = 'position: static !important; padding: 10px 12px !important; font-size: 11px !important; border: 1px solid rgba(51, 65, 85, 0.45) !important; background-color: #0e172a !important; color: #94a3b8 !important;';
    const totalCell = (v, color) => `<td class="text-right font-mono" style="background-color: #0e172a !important; color: ${v > 0 ? color : '#64748b'} !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 10px 12px !important; font-weight: 800 !important;">${fmt(v)}</td>`;

    container.innerHTML = headerHtml + `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div class="px-4 py-3 bg-[#0e172a] border-b border-slate-800 flex items-center justify-between">
          <h3 class="text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-2">
            <i class="fa-solid fa-hand-holding-dollar"></i> Full Time Staff Bonus &amp; Fund Report
          </h3>
          <span class="text-[11px] font-mono text-slate-400">Total Staff: ${(list || []).length}</span>
        </div>
        <div class="overflow-x-auto">
          <table class="stu-rep-table w-full border-collapse min-w-[1150px]">
            <thead>
              <tr>
                <th class="w-12" style="${thStyle} text-align: center !important;">NO</th>
                <th class="w-28" style="${thStyle} text-align: left !important;">JOIN DATE</th>
                <th class="w-28" style="${thStyle} text-align: left !important;">FUND DATE</th>
                <th class="w-24" style="${thStyle} text-align: center !important;">STAFF ID</th>
                <th class="min-w-[170px]" style="${thStyle} text-align: left !important;">NAME</th>
                <th class="w-32" style="${thStyle} text-align: left !important;">POSITION</th>
                <th class="w-36" style="${thStyle} text-align: right !important; color: #34d399 !important;">BONUS BALANCE</th>
                <th class="w-36" style="${thStyle} text-align: right !important; color: #2dd4bf !important;">FUND BALANCE</th>
                <th class="w-36" style="${thStyle} text-align: right !important; color: #38bdf8 !important;">TOTAL</th>
                <th class="w-28" style="${thStyle} text-align: center !important;">STATUS</th>
                <th class="w-28" style="${thStyle} text-align: left !important; color: #fb7185 !important;">RESIGN DATE</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="11" class="text-center py-8 text-slate-500 text-xs">ဝန်ထမ်း စာရင်း မရှိသေးပါ။</td></tr>'}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="6" style="background-color: #0e172a !important; color: #f8fafc !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 10px 12px !important; font-weight: 800 !important;">TOTAL</td>
                ${totalCell(totBonus, '#34d399')}
                ${totalCell(totFund, '#2dd4bf')}
                ${totalCell(totAll, '#38bdf8')}
                <td colspan="2" style="background-color: #0e172a !important; border: 1px solid rgba(51, 65, 85, 0.6) !important;"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;
  }

  function exportCsv() {
    const safe = window.Utils?.safeCsvCell || (v => `"${String(v ?? '').replace(/"/g, '""')}"`);
    const today = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);

    if (activeSubTab === 'salary') {
      if (!lastSalaryData) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Salary Report ဒေတာ မရှိသေးပါ။');
        return;
      }
      const { dropdownFy, currentFy, rows, totals } = lastSalaryData;
      const ts = totals.selected, tc = totals.current;
      const lines = [
        [safe('Summary HR Salary Report'), '', safe(`Selected FY ${dropdownFy}`), '', '', '', safe(`Current Year ${currentFy}`), '', '', ''].join(','),
        ['NO', 'MONTH', 'FULL TIME', 'PART TIME', 'BONUS & FUND', 'TOTAL', 'FULL TIME', 'PART TIME', 'BONUS & FUND', 'TOTAL'].map(safe).join(',')
      ];
      rows.forEach((r) => {
        const s = r.selected, c = r.current;
        lines.push([r.no, r.month, s.ftSalary, s.ptSalary, s.bonusFund, s.total, c.ftSalary, c.ptSalary, c.bonusFund, c.total].map(safe).join(','));
      });
      lines.push(['Total', '', ts.ftSalary, ts.ptSalary, ts.bonusFund, ts.total, tc.ftSalary, tc.ptSalary, tc.bonusFund, tc.total].map(safe).join(','));

      if (window.Utils?.downloadCsvFile) {
        window.Utils.downloadCsvFile(`hr_salary_report_${dropdownFy}_vs_${currentFy}_${today}.csv`, lines.join('\n'));
      }
    } else {
      if (!lastFundData || lastFundData.length === 0) {
        if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Bonus & Fund Report ဒေတာ မရှိသေးပါ။');
        return;
      }
      let totBonus = 0, totFund = 0, totAll = 0;
      const lines = [
        ['NO', 'JOIN DATE', 'FUND DATE', 'STAFF ID', 'NAME', 'POSITION', 'BONUS BALANCE', 'FUND BALANCE', 'TOTAL', 'STATUS', 'RESIGN DATE'].map(safe).join(',')
      ];
      lastFundData.forEach((r) => {
        totBonus += Number(r.bonusBalance || 0);
        totFund += Number(r.fundBalance || 0);
        totAll += Number(r.totalBalances || 0);
        lines.push([r.no, r.joinDate, r.fundDate, r.staffId, r.name, r.position, r.bonusBalance, r.fundBalance, r.totalBalances, r.status, r.resignedDate].map(safe).join(','));
      });
      lines.push(['Total', '', '', '', '', '', totBonus, totFund, totAll, '', ''].map(safe).join(','));

      if (window.Utils?.downloadCsvFile) {
        window.Utils.downloadCsvFile(`hr_bonus_fund_report_${today}.csv`, lines.join('\n'));
      }
    }
  }

  window.HrReport = { isActive, toggle, switchSubTab, load, onSearchDebounced, exportCsv };

})(window);
