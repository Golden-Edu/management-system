/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - STUDENT LIST INTEGRATED DEMOGRAPHICS REPORT
 * File: frontend/js/modules/student-report.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  let lastComparisonData = null;

  const esc = (s) => (window.Utils?.escapeHtml ? window.Utils.escapeHtml(s) : String(s ?? ''));

  function isActive() {
    const wrap = document.getElementById('stu-report-view-wrap');
    return Boolean(wrap && !wrap.classList.contains('hidden'));
  }

  function syncButtonUI(active) {
    const btn = document.getElementById('stu-btn-reports');
    if (!btn) return;
    btn.className = active ? 'g-dep-btn is-active' : 'g-dep-btn';
    btn.innerHTML = `<i class="fa-solid fa-chart-column" style="font-size: 11px; color: ${active ? '#7dd3fc' : '#38bdf8'};"></i><span>Reports</span>`;
  }

  async function toggle() {
    const listWrap = document.getElementById('stu-list-view-wrap');
    const repWrap = document.getElementById('stu-report-view-wrap');
    if (!listWrap || !repWrap) return;

    const willShowReport = repWrap.classList.contains('hidden');
    listWrap.classList.toggle('hidden', willShowReport);
    repWrap.classList.toggle('hidden', !willShowReport);
    syncButtonUI(willShowReport);

    if (willShowReport) {
      await load(false);
    }
  }

  async function load(forceRefresh = false) {
    const repWrap = document.getElementById('stu-report-view-wrap');
    if (!repWrap) return;

    const fyEl = document.getElementById('student-filter-fy');
    const selectedFy = (fyEl && fyEl.value) ? fyEl.value.trim() : '';

    repWrap.innerHTML = `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-xs">
        <i class="fa-solid fa-spinner fa-spin mr-2 text-sky-400"></i> Student Report ဇယားများ ပြုစုနေပါသည်...
      </div>
    `;

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

      const res = await window.callApi('getStudentReportDetails', {
        fy: selectedFy,
        compareFy: selectedFy,
        forceRefresh: Boolean(forceRefresh)
      }, 'POST');

      if (!res || !res.success || !res.comparison) {
        throw new Error(res?.message || 'Student Report ဒေတာ ရယူ၍ မရပါ။');
      }

      lastComparisonData = res.comparison;
      renderComparisonTables(repWrap, res.comparison);
    } catch (err) {
      console.error('[StudentReport] Load error:', err);
      repWrap.innerHTML = `
        <div class="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-rose-300 text-xs">
          <i class="fa-solid fa-triangle-exclamation mr-2"></i>Report Error: ${esc(err.message)}
        </div>
      `;
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  function numCell(val, styleType = 'normal', isCurrent = false) {
    const n = Number(val || 0);
    const bgStyle = isCurrent ? 'background-color: rgba(99, 102, 241, 0.05) !important;' : '';

    if (n === 0) {
      return `<td class="text-right font-mono" style="${bgStyle} color: #475569 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">0</td>`;
    }

    let colorStyle = 'color: #f8fafc !important;';
    if (styleType === 'total-sel') colorStyle = 'color: #38bdf8 !important;';
    else if (styleType === 'total-cur') colorStyle = 'color: #a5b4fc !important;';
    else if (styleType === 'inact') colorStyle = 'color: #fb7185 !important;';

    return `<td class="text-right font-mono font-bold" style="${bgStyle} ${colorStyle} border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">${n.toLocaleString('en-US')}</td>`;
  }

  function totalRowCell(val, colorHex = '#f8fafc') {
    const n = Number(val || 0);
    return `<td class="text-right font-mono" style="background-color: #0e172a !important; color: ${n > 0 ? colorHex : '#64748b'} !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 9px 10px !important; font-weight: 800 !important;">${n.toLocaleString('en-US')}</td>`;
  }

  function renderComparisonTables(container, cmp) {
    const { dropdownFy, currentFy, rows, totals } = cmp;
    const isSameFy = dropdownFy === currentFy;

    const thBase = 'position: static !important; padding: 8px 10px !important; font-size: 10.5px !important; border: 1px solid rgba(51, 65, 85, 0.45) !important;';
    const thSel = `${thBase} background-color: #0f253a !important; color: #38bdf8 !important; text-align: center !important;`;
    const thCur = `${thBase} background-color: #181f42 !important; color: #a5b4fc !important; text-align: center !important;`;
    const thAct = `${thBase} background-color: #0b2922 !important; color: #34d399 !important; text-align: center !important;`;
    const thInact = `${thBase} background-color: #2b131d !important; color: #fb7185 !important; text-align: center !important;`;
    const thDark = `${thBase} background-color: #0e172a !important; color: #94a3b8 !important;`;

    // 🎯 ညာဘက်တွင် "← Back to Student List" ခလုတ် ထည့်သွင်းထားသော Banner
    const fyBanner = `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#0c1322] border border-slate-800 rounded-xl text-xs">
        <div class="flex flex-wrap items-center gap-4">
          <span class="flex items-center gap-2 font-bold" style="color: #38bdf8;">
            <span class="w-2.5 h-2.5 rounded-full" style="background-color: #38bdf8;"></span>
            Selected / Previous FY: <span class="font-mono font-black">FY ${esc(dropdownFy)}</span>
          </span>
          <span class="text-slate-600">|</span>
          <span class="flex items-center gap-2 font-bold" style="color: #a5b4fc;">
            <span class="w-2.5 h-2.5 rounded-full" style="background-color: #818cf8;"></span>
            Current Year (Auto): <span class="font-mono font-black">FY ${esc(currentFy)}</span>
          </span>
          ${isSameFy
            ? '<span class="text-[11px] text-amber-400 font-semibold">(<i class="fa-solid fa-circle-info mr-1"></i>နှစ်တူနေပါသည် — Dropdown မှ ယခင်နှစ် ရွေးချယ်နိုင်ပါသည်)</span>'
            : ''
          }
        </div>

        <button type="button" onclick="window.StudentReport && window.StudentReport.toggle()"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-bold text-xs transition cursor-pointer shadow-sm">
          <i class="fa-solid fa-arrow-left text-[10px] text-sky-400"></i>
          <span>Back to Student List</span>
        </button>
      </div>
    `;

    // ==================== TABLE 1: BY CATEGORY ====================
    const t1RowsHtml = rows.map(r => {
      const s = r.selected, c = r.current;
      return `
        <tr class="hover:bg-slate-800/30">
          <td class="text-center font-mono" style="color: #64748b !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">${r.no}</td>
          <td class="font-bold whitespace-nowrap" style="color: #f1f5f9 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">${esc(r.className)}</td>
          ${numCell(s.act_b)} ${numCell(s.act_sb)} ${numCell(s.act_ds)} ${numCell(s.act_cat_tot, 'total-sel')}
          ${numCell(s.inact_b, 'inact')} ${numCell(s.inact_sb, 'inact')} ${numCell(s.inact_ds, 'inact')} ${numCell(s.inact_cat_tot, 'inact')}
          ${numCell(c.act_b, 'normal', true)} ${numCell(c.act_sb, 'normal', true)} ${numCell(c.act_ds, 'normal', true)} ${numCell(c.act_cat_tot, 'total-cur', true)}
          ${numCell(c.inact_b, 'inact', true)} ${numCell(c.inact_sb, 'inact', true)} ${numCell(c.inact_ds, 'inact', true)} ${numCell(c.inact_cat_tot, 'inact', true)}
        </tr>
      `;
    }).join('');

    const ts = totals.selected, tc = totals.current;
    const table1Html = `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div class="px-4 py-3 bg-[#0e172a] border-b border-slate-800 flex items-center justify-between">
          <h3 class="text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-2">
            <i class="fa-solid fa-layer-group"></i> 1. Student Information by Category
          </h3>
          <span class="text-[11px] font-mono text-slate-400">Boarder · Semi Boarder · Day Student</span>
        </div>
        <div class="overflow-x-auto">
          <table class="stu-rep-table w-full border-collapse min-w-[1350px]">
            <thead>
              <tr>
                <th colspan="2" style="${thDark} text-align: left !important;">GRADE / CLASS</th>
                <th colspan="8" style="${thSel}">Selected FY: ${esc(dropdownFy)}</th>
                <th colspan="8" style="${thCur}">Current Year: ${esc(currentFy)} (Auto)</th>
              </tr>
              <tr>
                <th colspan="2" style="${thDark}"></th>
                <th colspan="4" style="${thAct}">Active</th>
                <th colspan="4" style="${thInact}">Inactive</th>
                <th colspan="4" style="${thAct}">Active</th>
                <th colspan="4" style="${thInact}">Inactive</th>
              </tr>
              <tr>
                <th class="w-12" style="${thDark} text-align: center !important;">NO</th>
                <th class="min-w-[130px]" style="${thDark} text-align: left !important;">CLASS</th>
                <th style="${thSel}">BOARDER</th><th style="${thSel}">SEMI BOARDER</th><th style="${thSel}">DAY STUDENT</th><th style="${thSel}">TOTAL</th>
                <th style="${thSel}">BOARDER</th><th style="${thSel}">SEMI BOARDER</th><th style="${thSel}">DAY STUDENT</th><th style="${thSel}">TOTAL</th>
                <th style="${thCur}">BOARDER</th><th style="${thCur}">SEMI BOARDER</th><th style="${thCur}">DAY STUDENT</th><th style="${thCur}">TOTAL</th>
                <th style="${thCur}">BOARDER</th><th style="${thCur}">SEMI BOARDER</th><th style="${thCur}">DAY STUDENT</th><th style="${thCur}">TOTAL</th>
              </tr>
            </thead>
            <tbody>${t1RowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="2" style="background-color: #0e172a !important; color: #f8fafc !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 9px 10px !important; font-weight: 800 !important;">TOTAL</td>
                ${totalRowCell(ts.act_b)} ${totalRowCell(ts.act_sb)} ${totalRowCell(ts.act_ds)} ${totalRowCell(ts.act_cat_tot, '#38bdf8')}
                ${totalRowCell(ts.inact_b, '#fb7185')} ${totalRowCell(ts.inact_sb, '#fb7185')} ${totalRowCell(ts.inact_ds, '#fb7185')} ${totalRowCell(ts.inact_cat_tot, '#fb7185')}
                ${totalRowCell(tc.act_b)} ${totalRowCell(tc.act_sb)} ${totalRowCell(tc.act_ds)} ${totalRowCell(tc.act_cat_tot, '#a5b4fc')}
                ${totalRowCell(tc.inact_b, '#fb7185')} ${totalRowCell(tc.inact_sb, '#fb7185')} ${totalRowCell(tc.inact_ds, '#fb7185')} ${totalRowCell(tc.inact_cat_tot, '#fb7185')}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;

    // ==================== TABLE 2: BY CLASS (GENDER) ====================
    const t2RowsHtml = rows.map(r => {
      const s = r.selected, c = r.current;
      return `
        <tr class="hover:bg-slate-800/30">
          <td class="text-center font-mono" style="color: #64748b !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">${r.no}</td>
          <td class="font-bold whitespace-nowrap" style="color: #f1f5f9 !important; border: 1px solid rgba(30, 41, 59, 0.45) !important; padding: 7px 10px !important;">${esc(r.className)}</td>
          ${numCell(s.act_m)} ${numCell(s.act_f)} ${numCell(s.act_gen_tot, 'total-sel')}
          ${numCell(s.inact_m, 'inact')} ${numCell(s.inact_f, 'inact')} ${numCell(s.inact_gen_tot, 'inact')}
          ${numCell(c.act_m, 'normal', true)} ${numCell(c.act_f, 'normal', true)} ${numCell(c.act_gen_tot, 'total-cur', true)}
          ${numCell(c.inact_m, 'inact', true)} ${numCell(c.inact_f, 'inact', true)} ${numCell(c.inact_gen_tot, 'inact', true)}
        </tr>
      `;
    }).join('');

    const table2Html = `
      <div class="bg-[#0c1322] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div class="px-4 py-3 bg-[#0e172a] border-b border-slate-800 flex items-center justify-between">
          <h3 class="text-xs font-black uppercase tracking-wider text-indigo-300 flex items-center gap-2">
            <i class="fa-solid fa-venus-mars"></i> 2. Student Information by Class (Gender)
          </h3>
          <span class="text-[11px] font-mono text-slate-400">Male · Female · Active &amp; Inactive</span>
        </div>
        <div class="overflow-x-auto">
          <table class="stu-rep-table w-full border-collapse min-w-[1050px]">
            <thead>
              <tr>
                <th colspan="2" style="${thDark} text-align: left !important;">GRADE / CLASS</th>
                <th colspan="6" style="${thSel}">Selected FY: ${esc(dropdownFy)}</th>
                <th colspan="6" style="${thCur}">Current Year: ${esc(currentFy)} (Auto)</th>
              </tr>
              <tr>
                <th colspan="2" style="${thDark}"></th>
                <th colspan="3" style="${thAct}">Active</th>
                <th colspan="3" style="${thInact}">Inactive</th>
                <th colspan="3" style="${thAct}">Active</th>
                <th colspan="3" style="${thInact}">Inactive</th>
              </tr>
              <tr>
                <th class="w-12" style="${thDark} text-align: center !important;">NO</th>
                <th class="min-w-[130px]" style="${thDark} text-align: left !important;">CLASS</th>
                <th style="${thSel}">MALE</th><th style="${thSel}">FEMALE</th><th style="${thSel}">TOTAL</th>
                <th style="${thSel}">MALE</th><th style="${thSel}">FEMALE</th><th style="${thSel}">TOTAL</th>
                <th style="${thCur}">MALE</th><th style="${thCur}">FEMALE</th><th style="${thCur}">TOTAL</th>
                <th style="${thCur}">MALE</th><th style="${thCur}">FEMALE</th><th style="${thCur}">TOTAL</th>
              </tr>
            </thead>
            <tbody>${t2RowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="2" style="background-color: #0e172a !important; color: #f8fafc !important; border: 1px solid rgba(51, 65, 85, 0.6) !important; padding: 9px 10px !important; font-weight: 800 !important;">TOTAL</td>
                ${totalRowCell(ts.act_m)} ${totalRowCell(ts.act_f)} ${totalRowCell(ts.act_gen_tot, '#38bdf8')}
                ${totalRowCell(ts.inact_m, '#fb7185')} ${totalRowCell(ts.inact_f, '#fb7185')} ${totalRowCell(ts.inact_gen_tot, '#fb7185')}
                ${totalRowCell(tc.act_m)} ${totalRowCell(tc.act_f)} ${totalRowCell(tc.act_gen_tot, '#a5b4fc')}
                ${totalRowCell(tc.inact_m, '#fb7185')} ${totalRowCell(tc.inact_f, '#fb7185')} ${totalRowCell(tc.inact_gen_tot, '#fb7185')}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    `;

    container.innerHTML = fyBanner + table1Html + table2Html;
  }

  function exportCsv() {
    if (!lastComparisonData) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'Export ထုတ်ရန် Report ဒေတာ မရှိသေးပါ။');
      return;
    }

    const safe = window.Utils?.safeCsvCell || (v => `"${String(v ?? '').replace(/"/g, '""')}"`);
    const { dropdownFy, currentFy, rows, totals } = lastComparisonData;
    const ts = totals.selected, tc = totals.current;
    const lines = [];

    lines.push([safe('Student information by Category'), '', safe(`FY ${dropdownFy} (Active)`), '', '', '', safe(`FY ${dropdownFy} (Inactive)`), '', '', '', safe(`Current Year ${currentFy} (Active)`), '', '', '', safe(`Current Year ${currentFy} (Inactive)`)].join(','));
    lines.push(['NO', 'CLASS', 'BOARDER', 'SEMI BOARDER', 'DAY STUDENT', 'TOTAL', 'BOARDER', 'SEMI BOARDER', 'DAY STUDENT', 'TOTAL', 'BOARDER', 'SEMI BOARDER', 'DAY STUDENT', 'TOTAL', 'BOARDER', 'SEMI BOARDER', 'DAY STUDENT', 'TOTAL'].map(safe).join(','));
    rows.forEach(r => {
      const s = r.selected, c = r.current;
      lines.push([r.no, r.className, s.act_b, s.act_sb, s.act_ds, s.act_cat_tot, s.inact_b, s.inact_sb, s.inact_ds, s.inact_cat_tot, c.act_b, c.act_sb, c.act_ds, c.act_cat_tot, c.inact_b, c.inact_sb, c.inact_ds, c.inact_cat_tot].map(safe).join(','));
    });
    lines.push(['Total', '', ts.act_b, ts.act_sb, ts.act_ds, ts.act_cat_tot, ts.inact_b, ts.inact_sb, ts.inact_ds, ts.inact_cat_tot, tc.act_b, tc.act_sb, tc.act_ds, tc.act_cat_tot, tc.inact_b, tc.inact_sb, tc.inact_ds, tc.inact_cat_tot].map(safe).join(','));

    lines.push('');

    lines.push([safe('Student information by Class (Gender)'), '', safe(`FY ${dropdownFy} (Active)`), '', '', safe(`FY ${dropdownFy} (Inactive)`), '', '', safe(`Current Year ${currentFy} (Active)`), '', '', safe(`Current Year ${currentFy} (Inactive)`)].join(','));
    lines.push(['NO', 'CLASS', 'MALE', 'FEMALE', 'TOTAL', 'MALE', 'FEMALE', 'TOTAL', 'MALE', 'FEMALE', 'TOTAL', 'MALE', 'FEMALE', 'TOTAL'].map(safe).join(','));
    rows.forEach(r => {
      const s = r.selected, c = r.current;
      lines.push([r.no, r.className, s.act_m, s.act_f, s.act_gen_tot, s.inact_m, s.inact_f, s.inact_gen_tot, c.act_m, c.act_f, c.act_gen_tot, c.inact_m, c.inact_f, c.inact_gen_tot].map(safe).join(','));
    });
    lines.push(['Total', '', ts.act_m, ts.act_f, ts.act_gen_tot, ts.inact_m, ts.inact_f, ts.inact_gen_tot, tc.act_m, tc.act_f, tc.act_gen_tot, tc.inact_m, tc.inact_f, tc.inact_gen_tot].map(safe).join(','));

    const today = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`student_report_${dropdownFy}_vs_${currentFy}_${today}.csv`, lines.join('\n'));
    }
  }

  window.StudentReport = { isActive, toggle, load, exportCsv };

})(window);
