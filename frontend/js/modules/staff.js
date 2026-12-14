/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - STAFF DIRECTORY & SALARY MATRIX MODULE (V2.0 QUOTA-SHIELD)
 * File: js/modules/staff.js (Location: frontend/js/modules/staff.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend staff & payroll handlers.
 *   Powers `views/staff.html`.
 *
 * 💡 Features:
 *   - True Server-Side 20-Row Pagination (`limit: 20` saves 99% D1 Read Quota)
 *   - Category Switcher (Full Time Staff 'FID' vs Part Time Staff 'PID')
 *   - Live Dynamic Salary & Benefits Calculation (Basic + Extra * Days / 26)
 *   - Accrued Unpaid Bonus & Fund Preservation Engine on Edit
 *   - Myanmar Honorifics Gender Auto-Detection (Daw/မေ/နန်း/ဒေါ် -> Female)
 *   - Auto Status & Benefit Cut on Resigned Date Input
 *   - On-Demand Chunked CSV Export (`isExport: true`, max 5,000 rows per chunk)
 * ==============================================================================
 */

var gStaffCategory = 'Full Time'; // 'Full Time' | 'Part Time'
var gStaffPage = 1;
var gStaffLimit = 20;
var gStaffTotalRows = 0;
var gStaffSearch = '';
var gStaffData = [];
var isStaffSubmitting = false;
var searchTimeoutStaff = null;

var gPayrollSettings = {
  grades: {},
  bonus: 0,
  fundRate: 0.05
};

async function fetchPayrollSettings() {
  try {
    const res = await window.callApi('getPayrollSettings', { forceRefresh: false }, 'GET');
    const d = (res && res.data) ? res.data : null;
    if (d) {
      const gradesMap = {
        'GRADE A': Number(d.grade_a ?? d.gradeA ?? 0),
        'GRADE B': Number(d.grade_b ?? d.gradeB ?? 0),
        'GRADE C': Number(d.grade_c ?? d.gradeC ?? 0),
        'GRADE D': Number(d.grade_d ?? d.gradeD ?? 0),
        'GRADE E': Number(d.grade_e ?? d.gradeE ?? 0),
        'GRADE F': Number(d.grade_f ?? d.gradeF ?? 0),
        'GRADE G': Number(d.grade_g ?? d.gradeG ?? 0),
        'GRADE H': Number(d.grade_h ?? d.gradeH ?? 0),
        'GRADE I': Number(d.grade_i ?? d.gradeI ?? 0),
        'GRADE J': Number(d.grade_j ?? d.gradeJ ?? 0),
        'GRADE K': Number(d.grade_k ?? d.gradeK ?? 0),
        'GRADE L': Number(d.grade_l ?? d.gradeL ?? 0)
      };

      gPayrollSettings = {
        grades: gradesMap,
        bonus: Number(d.bonus_rate ?? d.bonusRate ?? 0),
        fundRate: Number(d.fund_rate ?? d.fundRate ?? 0.05)
      };
    }
  } catch (err) {
    console.warn("Could not load payroll settings from API:", err);
  }
  return gPayrollSettings;
}

// ------------------------------------------------------------------------------
// 🔄 1. CATEGORY SWITCHING & HEADER SETUP
// ------------------------------------------------------------------------------

async function switchStaffCategory(category) {
  gStaffCategory = category || 'Full Time';
  gStaffPage = 1;

  const btnFT = document.getElementById('staff-tab-ft');
  const btnPT = document.getElementById('staff-tab-pt');
  const btnEditGrade = document.getElementById('btn-edit-grade');

  if (gStaffCategory === 'Full Time') {
    if (btnFT) btnFT.className = 'g-qdate-btn is-active';
    if (btnPT) btnPT.className = 'g-qdate-btn';
    if (btnEditGrade) btnEditGrade.style.display = 'inline-flex';
  } else {
    if (btnFT) btnFT.className = 'g-qdate-btn';
    if (btnPT) btnPT.className = 'g-qdate-btn is-active';
    if (btnEditGrade) btnEditGrade.style.display = 'none';
  }

  renderStaffTableHead();
  await loadStaffData(false);
}

function renderStaffTableHead() {
  const thead = document.getElementById('staff-table-head');
  if (!thead) return;

  if (gStaffCategory === 'Full Time') {
    thead.innerHTML = `
      <tr class="bg-[#0e172a] text-slate-400 text-xs font-bold uppercase border-b border-slate-800">
        <th scope="col" class="w-12 text-center text-slate-500 py-3 px-2">NO</th>
        <th scope="col" class="w-28 py-3 px-2">JOIN DATE</th>
        <th scope="col" class="min-w-[200px] py-3 px-2 text-slate-200">STAFF IDNAME</th>
        <th scope="col" class="w-28 py-3 px-2">EDUCATION</th>
        <th scope="col" class="w-36 py-3 px-2">POSITION</th>
        <th scope="col" class="w-28 py-3 px-2 text-amber-400">SALARY GRADE</th>
        <th scope="col" class="w-24 text-right py-3 px-2">WORKING DAYS</th>
        <th scope="col" class="w-28 text-right py-3 px-2">BASIC AMT</th>
        <th scope="col" class="w-28 text-right py-3 px-2">EXTRA AMT</th>
        <th scope="col" class="w-32 text-right py-3 px-2">TOTAL SALARY</th>
        <th scope="col" class="w-24 text-right text-emerald-400 py-3 px-2">BONUS</th>
        <th scope="col" class="w-24 text-right text-teal-400 py-3 px-2">FUND</th>
        <th scope="col" class="w-32 text-right text-indigo-400 py-3 px-2 leading-tight min-w-[120px]">TOTAL<br>NET AMT</th>
        <th scope="col" class="w-24 text-center py-3 px-2">STATUS</th>
        <th scope="col" class="w-24 py-3 px-2">GENDER</th>
        <th scope="col" class="w-36 py-3 px-2">NRC NO</th>
        <th scope="col" class="w-36 py-3 px-2">BANK ACCOUNT</th>
        <th scope="col" class="w-36 py-3 px-2">PHONE NO</th>
        <th scope="col" class="w-44 py-3 px-2">EMAIL</th>
        <th scope="col" class="w-28 py-3 px-2">FUND DATE</th>
        <th scope="col" class="w-32 text-right text-emerald-400 py-3 px-2">UNPAID BONUS</th>
        <th scope="col" class="w-32 text-right text-teal-400 py-3 px-2">UNPAID FUND</th>
        <th scope="col" class="w-24 text-center py-3 px-2 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-slate-400">ACTION</th>
      </tr>`;
  } else {
    thead.innerHTML = `
      <tr class="bg-[#0e172a] text-slate-400 text-xs font-bold uppercase border-b border-slate-800">
        <th scope="col" class="w-12 text-center text-slate-500 py-3 px-2">NO</th>
        <th scope="col" class="w-28 py-3 px-2">JOIN DATE</th>
        <th scope="col" class="min-w-[200px] py-3 px-2 text-slate-200">STAFF IDNAME</th>
        <th scope="col" class="w-28 py-3 px-2">EDUCATION</th>
        <th scope="col" class="w-36 py-3 px-2">POSITION</th>
        <th scope="col" class="w-32 text-right text-indigo-400 py-3 px-2">TOTAL SALARY</th>
        <th scope="col" class="w-36 text-right text-indigo-400 py-3 px-2 leading-tight min-w-[120px]">TOTAL<br>NET AMT</th>
        <th scope="col" class="w-24 text-center py-3 px-2">STATUS</th>
        <th scope="col" class="w-24 py-3 px-2">GENDER</th>
        <th scope="col" class="w-36 py-3 px-2">NRC NO</th>
        <th scope="col" class="w-36 py-3 px-2">BANK ACCOUNT</th>
        <th scope="col" class="w-36 py-3 px-2">PHONE NO</th>
        <th scope="col" class="w-44 py-3 px-2">EMAIL</th>
        <th scope="col" class="w-24 text-center py-3 px-2 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-slate-400">ACTION</th>
      </tr>`;
  }
}

// ------------------------------------------------------------------------------
// 🚀 2. LOAD STAFF DATA (SERVER-SIDE 20-ROW PAGINATION)
// ------------------------------------------------------------------------------

async function loadStaffData(useCache = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  try {
    const searchVal = (document.getElementById('staff-search-input')?.value || gStaffSearch || '').trim();

    const reqPayload = {
      category: gStaffCategory,
      page: gStaffPage,
      limit: gStaffLimit,
      searchVal,
      forceRefresh: !useCache
    };

    const cacheKey = `getStaffData_${JSON.stringify(reqPayload)}`;
    const hasCache = useCache && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    renderStaffTableHead();
    const res = await window.callApi('getStaffData', reqPayload, 'GET');

    if (res && res.success) {
      gStaffData = res.data || [];
      window.gStaffData = gStaffData;
      gStaffTotalRows = Number(res.totalRows ?? gStaffData.length ?? 0);

      const stats = res.stats || {};
      renderStaffKpis({
        activeCount: stats.activeCount || 0,
        totalNetAmt: stats.totalNetAmt || 0,
        maleCount: stats.maleCount || 0,
        femaleCount: stats.femaleCount || 0
      });

      renderStaffTable();
    } else {
      throw new Error(res?.message || "Staff စာရင်း ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }
  } catch (err) {
    console.error("Staff Data Load Error:", err);
    if (typeof window.showToast === 'function') {
      window.showToast("ERROR", "ဆာဗာ ချိတ်ဆက်မှု အမှား: " + err.message);
    }
  } finally {
    if (typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function renderStaffKpis(stats = {}) {
  const grid = document.getElementById('staff-kpi-grid');
  if (!grid) return;

  grid.style.cssText = "display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px;";

  grid.innerHTML = `
    <div class="stats-card p-3 sm:p-3.5 rounded-xl flex items-center gap-3 bg-[#0c1322] border border-slate-800 shadow-md">
      <div class="p-2.5 rounded-lg bg-indigo-500/10 text-indigo-400 shrink-0"><i class="fa-solid fa-users text-base"></i></div>
      <div class="min-w-0">
        <p class="text-[10px] uppercase font-bold tracking-wider text-slate-500 truncate">Active Force</p>
        <h3 class="text-sm sm:text-base font-extrabold text-white mt-0.5">${(stats.activeCount || 0).toLocaleString()}</h3>
      </div>
    </div>
    <div class="stats-card p-3 sm:p-3.5 rounded-xl flex items-center gap-3 bg-[#0c1322] border border-slate-800 shadow-md">
      <div class="p-2.5 rounded-lg bg-emerald-500/10 text-emerald-400 shrink-0"><i class="fa-solid fa-money-bill-wave text-base"></i></div>
      <div class="min-w-0">
        <p class="text-[10px] uppercase font-bold tracking-wider text-slate-500 truncate">Total Net Payroll</p>
        <h3 class="text-sm sm:text-base font-extrabold text-white mt-0.5 truncate">${window.Utils ? window.Utils.formatMoney(stats.totalNetAmt || 0) : Number(stats.totalNetAmt || 0).toLocaleString()}</h3>
      </div>
    </div>
    <div class="stats-card p-3 sm:p-3.5 rounded-xl flex items-center gap-3 bg-[#0c1322] border border-slate-800 shadow-md">
      <div class="p-2.5 rounded-lg bg-sky-500/10 text-sky-400 shrink-0"><i class="fa-solid fa-mars text-base"></i></div>
      <div class="min-w-0">
        <p class="text-[10px] uppercase font-bold tracking-wider text-slate-500 truncate">Male Staff</p>
        <h3 class="text-sm sm:text-base font-extrabold text-white mt-0.5">${(stats.maleCount || 0).toLocaleString()}</h3>
      </div>
    </div>
    <div class="stats-card p-3 sm:p-3.5 rounded-xl flex items-center gap-3 bg-[#0c1322] border border-slate-800 shadow-md">
      <div class="p-2.5 rounded-lg bg-rose-500/10 text-rose-400 shrink-0"><i class="fa-solid fa-venus text-base"></i></div>
      <div class="min-w-0">
        <p class="text-[10px] uppercase font-bold tracking-wider text-slate-500 truncate">Female Staff</p>
        <h3 class="text-sm sm:text-base font-extrabold text-white mt-0.5">${(stats.femaleCount || 0).toLocaleString()}</h3>
      </div>
    </div>
  `;
}

// ------------------------------------------------------------------------------
// 📋 3. RENDER STAFF TABLE ROWS
// ------------------------------------------------------------------------------

function renderStaffTable() {
  const tbody = document.getElementById('staff-table-body');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (!gStaffData || gStaffData.length === 0) {
    const colSpan = (gStaffCategory === 'Full Time') ? 23 : 14;
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော Staff စာရင်း မရှိပါ။</td></tr>`;
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'staff-pagination-info', prevId: 'staff-btn-prev', nextId: 'staff-btn-next',
        page: gStaffPage, limit: gStaffLimit, totalRows: 0
      });
    }
    return;
  }

  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  if (gStaffCategory === 'Full Time') {
    tbody.innerHTML = gStaffData.map((item, idx) => {
      const uid = String(item.uniqueid || item.uniqueId || '');
      const joinDate = String(item.join_date || item.joinDate || '');

      let staffIdName = String(item.staff_idname || item.staffIdName || '');
      if (!staffIdName || staffIdName === 'undefined') {
        const pId = String(item.staff_id || item.staffId || item.id || (idx + 1)).padStart(3, '0');
        staffIdName = `FID ${pId} ${item.name || ''}`;
      }
      staffIdName = staffIdName.replace(/\.0/g, '');

      const salaryGrade = String(item.salary_grade || item.salaryGrade || 'Non');
      const displayNo = (gStaffPage - 1) * gStaffLimit + idx + 1;
      const workingDays = parseInt(item.working_days ?? item.workingDays ?? 26, 10);

      const basicAmt = Number(item.basic_amt ?? item.basicAmt ?? 0);
      const extraAmt = Number(item.extra_amt ?? item.extraAmt ?? 0);
      const totalSalary = Number(item.total_salary ?? item.totalSalary ?? 0);
      const bonus = Number(item.bonus ?? 0);
      const fund = Number(item.fund ?? 0);
      const totalNetAmt = Number(item.total_net_amt ?? item.totalNetAmt ?? 0);
      const nrcNo = String(item.nrc_no || item.nrcNo || '');
      const bankAccount = String(item.bank_account || item.bankAccount || '');
      const phoneNo = String(item.phone_no || item.phoneNo || '');
      const fundDate = String(item.fund_date || item.fundDate || '');
      const unpaidBonus = Number(item.unpaid_bonus ?? item.unpaidBonus ?? 0);
      const unpaidFund = Number(item.unpaid_fund ?? item.unpaidFund ?? 0);

      const isResigned = Boolean(item.resigned_date || item.resignedDate);
      const isInactive = String(item.status || '').toLowerCase() === 'inactive' || isResigned;
      const statusBadge = isInactive
        ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/10 text-rose-400">Inactive</span>'
        : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400">Active</span>';

      const detectedGender = String(item.gender || (window.Utils ? window.Utils.autoDetectGender(item.name || staffIdName) : 'Male'));

      return `
        <tr class="hover:bg-slate-800/40 transition">
          <td class="text-center text-slate-400 py-3">${displayNo}</td>
          <td class="font-mono text-slate-300 py-3">${esc(joinDate)}</td>
          <td class="font-bold text-white py-3">${esc(staffIdName)}</td>
          <td class="text-slate-300 py-3">${esc(item.education || '')}</td>
          <td class="text-indigo-300 font-semibold py-3">${esc(item.position || '')}</td>
          <td class="font-bold text-amber-400 py-3">${esc(salaryGrade)}</td>
          <td class="text-right font-bold text-slate-200 py-3">${workingDays}</td>
          <td class="text-right font-bold text-emerald-400 py-3">${basicAmt.toLocaleString('en-US')}</td>
          <td class="text-right font-bold text-rose-400 py-3">${extraAmt.toLocaleString('en-US')}</td>
          <td class="text-right font-bold text-slate-200 py-3">${totalSalary.toLocaleString('en-US')}</td>
          <td class="text-right font-bold text-emerald-400 py-3">${bonus.toLocaleString('en-US')}</td>
          <td class="text-right font-bold text-teal-400 py-3">${fund.toLocaleString('en-US')}</td>
          <td class="text-right font-extrabold text-indigo-400 py-3">${totalNetAmt.toLocaleString('en-US')}</td>
          <td class="text-center py-3">${statusBadge}</td>
          <td class="text-slate-300 py-3">${esc(detectedGender)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(nrcNo)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(bankAccount)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(phoneNo)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(item.email || '')}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(fundDate)}</td>
          <td class="text-right font-bold text-emerald-400 py-3">${unpaidBonus.toLocaleString('en-US')}</td>
          <td class="text-right font-bold text-teal-400 py-3">${unpaidFund.toLocaleString('en-US')}</td>
          <td class="text-center py-3 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg">
            <div class="flex items-center justify-center gap-2">
              <button onclick="editStaffEntry('${escAttr(uid)}')" class="p-1.5 bg-slate-800 hover:bg-slate-700 text-indigo-400 rounded transition" title="Edit Profile"><i class="fa-solid fa-pen-to-square text-xs"></i></button>
              <button onclick="deleteStaffEntry('${escAttr(uid)}')" class="p-1.5 bg-slate-800 hover:bg-slate-700 text-rose-400 rounded transition btn-delete" title="Delete Profile"><i class="fa-solid fa-trash-can text-xs"></i></button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  } else {
    tbody.innerHTML = gStaffData.map((item, idx) => {
      const uid = String(item.uniqueid || item.uniqueId || '');
      const joinDate = String(item.join_date || item.joinDate || '');

      let staffIdName = String(item.staff_idname || item.staffIdName || '');
      if (!staffIdName || staffIdName === 'undefined') {
        const pId = String(item.staff_id || item.staffId || item.id || (idx + 1)).padStart(3, '0');
        staffIdName = `PID ${pId} ${item.name || ''}`;
      }
      staffIdName = staffIdName.replace(/\.0/g, '');

      const totalSalary = Number(item.total_salary ?? item.totalSalary ?? 0);
      const totalNetAmt = Number(item.total_net_amt ?? item.totalNetAmt ?? totalSalary);
      const nrcNo = String(item.nrc_no || item.nrcNo || '');
      const bankAccount = String(item.bank_account || item.bankAccount || '');
      const phoneNo = String(item.phone_no || item.phoneNo || '');
      const displayNo = (gStaffPage - 1) * gStaffLimit + idx + 1;

      const isResigned = Boolean(item.resigned_date || item.resignedDate);
      const isInactive = String(item.status || '').toLowerCase() === 'inactive' || isResigned;
      const statusBadge = isInactive
        ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/10 text-rose-400">Inactive</span>'
        : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400">Active</span>';

      const detectedGender = String(item.gender || (window.Utils ? window.Utils.autoDetectGender(item.name || staffIdName) : 'Male'));

      return `
        <tr class="hover:bg-slate-800/40 transition">
          <td class="text-center text-slate-400 py-3">${displayNo}</td>
          <td class="font-mono text-slate-300 py-3">${esc(joinDate)}</td>
          <td class="font-bold text-white py-3">${esc(staffIdName)}</td>
          <td class="text-slate-300 py-3">${esc(item.education || '')}</td>
          <td class="text-indigo-300 font-semibold py-3">${esc(item.position || '')}</td>
          <td class="text-right font-bold text-indigo-400 py-3">${totalSalary.toLocaleString('en-US')}</td>
          <td class="text-right font-extrabold text-indigo-400 py-3">${totalNetAmt.toLocaleString('en-US')}</td>
          <td class="text-center py-3">${statusBadge}</td>
          <td class="text-slate-300 py-3">${esc(detectedGender)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(nrcNo)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(bankAccount)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(phoneNo)}</td>
          <td class="font-mono text-xs text-slate-300 py-3">${esc(item.email || '')}</td>
          <td class="text-center py-3 right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg">
            <div class="flex items-center justify-center gap-2">
              <button onclick="editStaffEntry('${escAttr(uid)}')" class="p-1.5 bg-slate-800 hover:bg-slate-700 text-indigo-400 rounded transition" title="Edit Profile"><i class="fa-solid fa-pen-to-square text-xs"></i></button>
              <button onclick="deleteStaffEntry('${escAttr(uid)}')" class="p-1.5 bg-slate-800 hover:bg-slate-700 text-rose-400 rounded transition btn-delete" title="Delete Profile"><i class="fa-solid fa-trash-can text-xs"></i></button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'staff-pagination-info',
      prevId: 'staff-btn-prev',
      nextId: 'staff-btn-next',
      page: gStaffPage,
      limit: gStaffLimit,
      totalRows: gStaffTotalRows
    });
  }
}

function changePageStaff(dir) {
  const totalPages = Math.ceil(gStaffTotalRows / gStaffLimit) || 1;
  const newPage = gStaffPage + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    gStaffPage = newPage;
    loadStaffData(false);
  }
}

function onSearchInputStaff() {
  clearTimeout(searchTimeoutStaff);
  searchTimeoutStaff = setTimeout(() => {
    const input = document.getElementById('staff-search-input');
    gStaffSearch = input ? input.value.trim() : '';
    gStaffPage = 1;
    loadStaffData(false);
  }, 350);
}

// ------------------------------------------------------------------------------
// 💰 4. SALARY CALCULATION & BENEFIT PREVIEW LOGIC
// ------------------------------------------------------------------------------

function renderGradeDropdownOptions(selectedValue = 'Non') {
  const gradeSelect = document.getElementById('staff-grade');
  if (!gradeSelect) return;

  const currentVal = selectedValue || gradeSelect.value || 'Non';
  let html = '<option value="Non">Non-Grade</option>';

  const grades = gPayrollSettings.grades || {};
  Object.keys(grades).forEach(g => {
    const keyName = g.startsWith('GRADE') ? g : `GRADE ${g}`;
    const amt = Number(grades[g] || 0);
    html += `<option value="${keyName}">${keyName} (${amt.toLocaleString('en-US')} MMK)</option>`;
  });

  gradeSelect.innerHTML = html;
  gradeSelect.value = currentVal;
}

async function populateDropdownsStaff(selectedValue = 'Non', selectedEdu = '', selectedPos = '') {
  await fetchPayrollSettings();
  renderGradeDropdownOptions(selectedValue);

  const eduSelect = document.getElementById('staff-education');
  if (eduSelect) {
    let edus = [...(window.CONFIG?.DROPDOWNS?.staffCommon?.education || ["Non", "Phd", "Master", "Degree", "High Graduate", "Middle", "Primary", "High School"])];
    const cleanEdu = String(selectedEdu || '').trim();
    if (cleanEdu && cleanEdu !== 'Non' && !edus.some(e => e.toLowerCase() === cleanEdu.toLowerCase())) {
      edus.push(cleanEdu);
    }
    eduSelect.innerHTML = edus.map(e => `<option value="${e}">${e}</option>`).join('');
    eduSelect.value = cleanEdu || 'Non';
  }

  const posSelect = document.getElementById('staff-position');
  if (posSelect) {
    let positions = [];
    if (gStaffCategory === 'Full Time') {
      positions = [...(window.CONFIG?.DROPDOWNS?.staffCommon?.fullTimePositions || ["Non", "Admin", "Teacher", "Finance", "Chef"])];
    } else {
      positions = [...(window.CONFIG?.DROPDOWNS?.staffCommon?.partTimePositions || ["Non", "သင်ကြားရေး", "အခြား နည်းပြဆရာ"])];
    }
    const cleanPos = String(selectedPos || '').trim();
    if (cleanPos && cleanPos !== 'Non' && !positions.some(p => p.toLowerCase() === cleanPos.toLowerCase())) {
      positions.push(cleanPos);
    }
    posSelect.innerHTML = positions.map(p => `<option value="${p}">${p}</option>`).join('');
    posSelect.value = cleanPos || 'Non';
  }
}

function onSalaryGradeChangeStaff() {
  const gradeVal = document.getElementById('staff-grade')?.value || 'Non';
  const basicInput = document.getElementById('staff-basic');

  let basicAmt = 0;
  if (gradeVal !== 'Non' && gPayrollSettings.grades) {
    if (gPayrollSettings.grades[gradeVal] !== undefined) {
      basicAmt = gPayrollSettings.grades[gradeVal];
    } else {
      const cleanKey = gradeVal.replace('GRADE ', '').trim();
      Object.keys(gPayrollSettings.grades).forEach(k => {
        if (k.includes(cleanKey)) basicAmt = gPayrollSettings.grades[k];
      });
    }
  }

  if (basicInput) {
    basicInput.value = (gradeVal === 'Non') ? 0 : basicAmt;
  }

  calculateLiveStaffSalary();
}

function calculateLiveStaffSalary() {
  const basic = parseFloat(document.getElementById('staff-basic')?.value || 0);
  const extra = parseFloat(document.getElementById('staff-extra')?.value || 0);
  const daysVal = parseFloat(document.getElementById('staff-working-days')?.value);
  const days = isNaN(daysVal) ? 26 : Math.max(0, daysVal);
  const isResigned = Boolean(document.getElementById('staff-resigned')?.value?.trim());

  const bonusConfig = gPayrollSettings.bonus || 0;
  const fundRateConfig = gPayrollSettings.fundRate || 0.05;

  const totalSalary = isResigned ? 0 : Math.round((basic + extra) * (days / 26));
  const bonus = isResigned ? 0 : bonusConfig;
  const fund = isResigned ? 0 : Math.round(totalSalary * fundRateConfig);
  const totalNet = totalSalary + bonus + fund;

  const pSalary = document.getElementById('preview-total-salary');
  const pBonus = document.getElementById('preview-bonus');
  const pFund = document.getElementById('preview-fund');
  const pNet = document.getElementById('preview-total-net');

  if (pSalary) pSalary.textContent = `${totalSalary.toLocaleString('en-US')} MMK`;
  if (pBonus) pBonus.textContent = `${bonus.toLocaleString('en-US')} MMK`;
  if (pFund) pFund.textContent = `${fund.toLocaleString('en-US')} MMK`;
  if (pNet) pNet.textContent = `${totalNet.toLocaleString('en-US')} MMK`;
}

// ------------------------------------------------------------------------------
// 📝 5. MODAL FORM CONTROLS (ADD, EDIT, DELETE)
// ------------------------------------------------------------------------------

async function openAddModalStaff() {
  const form = document.getElementById('staff-form');
  if (form) form.reset();

  const uid = document.getElementById('staff-uniqueId');
  if (uid) uid.value = '';

  // Reset Preservation Fields
  if (document.getElementById('staff-unpaid-bonus')) document.getElementById('staff-unpaid-bonus').value = 0;
  if (document.getElementById('staff-unpaid-fund')) document.getElementById('staff-unpaid-fund').value = 0;
  if (document.getElementById('staff-existing-bonus')) document.getElementById('staff-existing-bonus').value = 0;
  if (document.getElementById('staff-existing-fund')) document.getElementById('staff-existing-fund').value = 0;

  const joinDate = document.getElementById('staff-joindate');
  if (joinDate) {
    joinDate.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const title = document.getElementById('staff-form-title');
  if (title) title.textContent = "Add New Entry";

  const ftFields = document.getElementById('staff-fulltime-fields');
  const ptFields = document.getElementById('staff-parttime-fields');

  if (gStaffCategory === 'Full Time') {
    if (ftFields) ftFields.classList.remove('hidden');
    if (ptFields) ptFields.classList.add('hidden');
  } else {
    if (ftFields) ftFields.classList.add('hidden');
    if (ptFields) ptFields.classList.remove('hidden');
  }

  document.getElementById('staff-modal')?.classList.remove('hidden');
  await populateDropdownsStaff('Non');
  calculateLiveStaffSalary();
}

function closeStaffModal() {
  document.getElementById('staff-modal')?.classList.add('hidden');
}

async function editStaffEntry(uniqueId) {
  const item = gStaffData.find(s => (s.uniqueid === uniqueId || s.uniqueId === uniqueId));
  if (!item) return;

  await openAddModalStaff();

  const title = document.getElementById('staff-form-title');
  if (title) title.textContent = `Edit Entry (${gStaffCategory})`;

  if (document.getElementById('staff-uniqueId')) document.getElementById('staff-uniqueId').value = item.uniqueid || item.uniqueId || '';
  if (document.getElementById('staff-joindate')) document.getElementById('staff-joindate').value = item.join_date || item.joinDate || '';
  if (document.getElementById('staff-name')) document.getElementById('staff-name').value = item.name || '';

  // Preserve accumulated bonus and fund balances
  if (document.getElementById('staff-unpaid-bonus')) document.getElementById('staff-unpaid-bonus').value = Number(item.unpaid_bonus ?? item.unpaidBonus ?? 0);
  if (document.getElementById('staff-unpaid-fund')) document.getElementById('staff-unpaid-fund').value = Number(item.unpaid_fund ?? item.unpaidFund ?? 0);
  if (document.getElementById('staff-existing-bonus')) document.getElementById('staff-existing-bonus').value = Number(item.bonus ?? 0);
  if (document.getElementById('staff-existing-fund')) document.getElementById('staff-existing-fund').value = Number(item.fund ?? 0);

  const gradeVal = item.salary_grade || item.salaryGrade || 'Non';
  const eduVal = item.education || '';
  const posVal = item.position || '';

  await populateDropdownsStaff(gradeVal, eduVal, posVal);

  if (document.getElementById('staff-education')) document.getElementById('staff-education').value = eduVal || 'Non';
  if (document.getElementById('staff-position')) document.getElementById('staff-position').value = posVal || 'Non';

  if (gStaffCategory === 'Full Time') {
    if (document.getElementById('staff-grade')) document.getElementById('staff-grade').value = gradeVal;
    if (document.getElementById('staff-working-days')) document.getElementById('staff-working-days').value = item.working_days ?? item.workingDays ?? 26;
    if (document.getElementById('staff-basic')) document.getElementById('staff-basic').value = item.basic_amt ?? item.basicAmt ?? 0;
    if (document.getElementById('staff-extra')) document.getElementById('staff-extra').value = item.extra_amt ?? item.extraAmt ?? 0;
  } else {
    if (document.getElementById('staff-total-salary')) document.getElementById('staff-total-salary').value = item.total_salary ?? item.totalSalary ?? 0;
  }

  if (document.getElementById('staff-nrc')) document.getElementById('staff-nrc').value = item.nrc_no || item.nrcNo || '';
  if (document.getElementById('staff-bank')) document.getElementById('staff-bank').value = item.bank_account || item.bankAccount || '';
  if (document.getElementById('staff-phone')) document.getElementById('staff-phone').value = item.phone_no || item.phoneNo || '';
  if (document.getElementById('staff-email')) document.getElementById('staff-email').value = item.email || '';
  if (document.getElementById('staff-resigned')) document.getElementById('staff-resigned').value = item.resigned_date || item.resignedDate || '';

  calculateLiveStaffSalary();
}

async function saveStaffForm(event) {
  if (event && event.preventDefault) event.preventDefault();
  if (isStaffSubmitting) return;
  isStaffSubmitting = true;

  const staffName = document.getElementById('staff-name')?.value?.trim();
  if (!staffName) {
    isStaffSubmitting = false;
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဝန်ထမ်းအမည် ဖြည့်သွင်းရန် လိုအပ်ပါသည်။");
    return;
  }

  if (gStaffCategory === 'Full Time') {
    const gradeVal = document.getElementById('staff-grade')?.value || 'Non';
    if (gradeVal === 'Non') {
      isStaffSubmitting = false;
      if (typeof window.showToast === 'function') window.showToast("ERROR", "Salary Grade (လစာအဆင့်) ရွေးချယ်ရန် လိုအပ်ပါသည်။");
      return;
    }
  }

  const uid = document.getElementById('staff-uniqueId')?.value || '';
  const actionName = uid ? 'updateStaffEntry' : 'saveStaffEntry';

  const basic = parseFloat(document.getElementById('staff-basic')?.value || 0);
  const extra = parseFloat(document.getElementById('staff-extra')?.value || 0);
  const daysVal = parseFloat(document.getElementById('staff-working-days')?.value);
  const days = isNaN(daysVal) ? 26 : Math.max(0, daysVal);

  const resignedDate = document.getElementById('staff-resigned')?.value?.trim() || '';
  const isResigned = Boolean(resignedDate);
  const calculatedStatus = isResigned ? 'Inactive' : 'Active';

  const bonusConfig = gPayrollSettings.bonus || 0;
  const fundRateConfig = gPayrollSettings.fundRate || 0.05;

  let totalSalary = 0;
  let bonus = 0;
  let fund = 0;
  let totalNetAmt = 0;

  if (gStaffCategory === 'Full Time') {
    totalSalary = isResigned ? 0 : Math.round((basic + extra) * (days / 26));
    bonus = isResigned ? 0 : bonusConfig;
    fund = isResigned ? 0 : Math.round(totalSalary * fundRateConfig);
    totalNetAmt = totalSalary + bonus + fund;
  } else {
    totalSalary = parseFloat(document.getElementById('staff-total-salary')?.value || 0);
    totalNetAmt = totalSalary;
  }

  const existingUnpaidBonus = parseFloat(document.getElementById('staff-unpaid-bonus')?.value || 0);
  const existingUnpaidFund = parseFloat(document.getElementById('staff-unpaid-fund')?.value || 0);
  const existingBonus = parseFloat(document.getElementById('staff-existing-bonus')?.value || 0);
  const existingFund = parseFloat(document.getElementById('staff-existing-fund')?.value || 0);

  if (bonus === 0 && existingBonus > 0 && !isResigned) bonus = existingBonus;
  if (fund === 0 && existingFund > 0 && !isResigned) fund = existingFund;
  totalNetAmt = totalSalary + bonus + fund;

  const genderVal = window.Utils ? window.Utils.autoDetectGender(staffName) : 'Male';

  const payload = {
    category: gStaffCategory,
    uniqueId: uid,
    joinDate: document.getElementById('staff-joindate')?.value || '',
    name: staffName,
    gender: genderVal,
    education: document.getElementById('staff-education')?.value || '',
    position: document.getElementById('staff-position')?.value || '',
    salaryGrade: (gStaffCategory === 'Full Time') ? (document.getElementById('staff-grade')?.value || 'Non') : 'Non',
    workingDays: (gStaffCategory === 'Full Time') ? days : 0,
    basicAmt: (gStaffCategory === 'Full Time') ? basic : 0,
    extraAmt: (gStaffCategory === 'Full Time') ? extra : 0,
    totalSalary: totalSalary,
    bonus: bonus,
    fund: fund,
    totalNetAmt: totalNetAmt,
    unpaidBonus: existingUnpaidBonus,
    unpaidFund: existingUnpaidFund,
    nrcNo: document.getElementById('staff-nrc')?.value?.trim() || '',
    bankAccount: document.getElementById('staff-bank')?.value?.trim() || '',
    phoneNo: document.getElementById('staff-phone')?.value?.trim() || '',
    email: document.getElementById('staff-email')?.value?.trim() || '',
    resignedDate: resignedDate,
    status: calculatedStatus
  };

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi(actionName, payload);

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "ဝန်ထမ်း အချက်အလက်များ အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။");
      closeStaffModal();
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      localStorage.removeItem('golden_master_staff');
      loadStaffData(false);
    } else {
      throw new Error(res?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဆာဗာ ချိတ်ဆက်မှု အမှား: " + err.message);
  } finally {
    isStaffSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function deleteStaffEntry(uniqueId) {
  if (!confirm("ဤဝန်ထမ်း မှတ်တမ်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const res = await window.callApi('deleteStaffEntry', {
      uniqueId,
      category: gStaffCategory
    });

    if (res && res.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "ဝန်ထမ်း မှတ်တမ်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      localStorage.removeItem('golden_master_staff');
      loadStaffData(false);
    } else {
      throw new Error(res?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "ဆာဗာ ချိတ်ဆက်မှု အမှား: " + err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

// ------------------------------------------------------------------------------
// 📊 6. CHUNKED FULL CSV EXPORTER
// ------------------------------------------------------------------------------

async function exportToCSVStaff() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const isFT = (gStaffCategory === 'Full Time');
    const searchVal = (document.getElementById('staff-search-input')?.value || gStaffSearch || '').trim();

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getStaffData', {
        category: gStaffCategory,
        page,
        limit: chunkSize,
        isExport: true,
        searchVal,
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
      if (typeof window.showToast === 'function') window.showToast("ERROR", "ထုတ်ယူရန် မည်သည့် အချက်အလက်မျှ မရှိပါ။");
      return;
    }

    const safe = window.Utils ? window.Utils.safeCsvCell : (s => `"${String(s || '').replace(/"/g, '""')}"`);
    let csv = "";

    if (isFT) {
      csv = "NO,JOIN DATE,CATEGORY,STAFF ID,NAME,STAFF IDNAME,EDUCATION,POSITION,SALARY GRADE,WORKING DAYS,BASIC AMT,EXTRA AMT,TOTAL SALARY,BONUS,FUND,TOTAL NET AMT,RESIGNED DATE,STATUS,GENDER,NRC NO,BANK ACCOUNT,PHONE NO,EMAIL,FUND DATE,UNPAID BONUS,UNPAID FUND\n";
      allExportRows.forEach((r, idx) => {
        const rawStaffIdName = r.staff_idname || r.staffIdName || r.name || '';
        const cleanStaffIdName = rawStaffIdName.replace(/\.0/g, '').replace(/[\[\]]/g, '').trim();

        csv += `${idx + 1},` +
          `${safe(r.join_date || r.joinDate || '')},` +
          `"Full Time",` +
          `${safe(r.staff_id || r.staffId || '')},` +
          `${safe(r.name || '')},` +
          `${safe(cleanStaffIdName)},` +
          `${safe(r.education || '')},` +
          `${safe(r.position || '')},` +
          `${safe(r.salary_grade || r.salaryGrade || '')},` +
          `${r.working_days || r.workingDays || 26},` +
          `${r.basic_amt || r.basicAmt || 0},` +
          `${r.extra_amt || r.extraAmt || 0},` +
          `${r.total_salary || r.totalSalary || 0},` +
          `${r.bonus || 0},` +
          `${r.fund || 0},` +
          `${r.total_net_amt || r.totalNetAmt || 0},` +
          `${safe(r.resigned_date || r.resignedDate || '')},` +
          `${safe(r.status || 'Active')},` +
          `${safe(r.gender || 'Male')},` +
          `${safe(r.nrc_no || r.nrcNo || '')},` +
          `${safe(r.bank_account || r.bankAccount || '')},` +
          `${safe(r.phone_no || r.phoneNo || '')},` +
          `${safe(r.email || '')},` +
          `${safe(r.fund_date || r.fundDate || '')},` +
          `${r.unpaid_bonus || r.unpaidBonus || 0},` +
          `${r.unpaid_fund || r.unpaidFund || 0}\n`;
      });
    } else {
      csv = "NO,JOIN DATE,CATEGORY,STAFF ID,NAME,STAFF IDNAME,EDUCATION,POSITION,TOTAL SALARY,TOTAL NET AMT,RESIGNED DATE,STATUS,GENDER,NRC NO,BANK ACCOUNT,PHONE NO,EMAIL\n";
      allExportRows.forEach((r, idx) => {
        const rawStaffIdName = r.staff_idname || r.staffIdName || r.name || '';
        const cleanStaffIdName = rawStaffIdName.replace(/\.0/g, '');

        csv += `${idx + 1},` +
          `${safe(r.join_date || r.joinDate || '')},` +
          `"Part Time",` +
          `${safe(r.staff_id || r.staffId || '')},` +
          `${safe(r.name || '')},` +
          `${safe(cleanStaffIdName)},` +
          `${safe(r.education || '')},` +
          `${safe(r.position || '')},` +
          `${r.total_salary || r.totalSalary || 0},` +
          `${r.total_net_amt || r.totalNetAmt || 0},` +
          `${safe(r.resigned_date || r.resignedDate || '')},` +
          `${safe(r.status || 'Active')},` +
          `${safe(r.gender || 'Male')},` +
          `${safe(r.nrc_no || r.nrcNo || '')},` +
          `${safe(r.bank_account || r.bankAccount || '')},` +
          `${safe(r.phone_no || r.phoneNo || '')},` +
          `${safe(r.email || '')}\n`;
      });
    }

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`Staff_${gStaffCategory.replace(/\s+/g, '_')}_Export_${window.Utils.getMMTDateString()}.csv`, csv);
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

window.switchStaffCategory = switchStaffCategory;
window.loadStaffData = loadStaffData;
window.renderStaffKpis = renderStaffKpis;
window.renderStaffTable = renderStaffTable;
window.changePageStaff = changePageStaff;
window.onSearchInputStaff = onSearchInputStaff;

window.fetchPayrollSettings = fetchPayrollSettings;
window.renderGradeDropdownOptions = renderGradeDropdownOptions;
window.populateDropdownsStaff = populateDropdownsStaff;
window.onSalaryGradeChangeStaff = onSalaryGradeChangeStaff;
window.calculateLiveStaffSalary = calculateLiveStaffSalary;

window.openAddModalStaff = openAddModalStaff;
window.closeStaffModal = closeStaffModal;
window.editStaffEntry = editStaffEntry;
window.saveStaffForm = saveStaffForm;
window.deleteStaffEntry = deleteStaffEntry;
window.exportToCSVStaff = exportToCSVStaff;