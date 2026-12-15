/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - STUDENT DIRECTORY MODULE (V2.0 QUOTA-SHIELD)
 * File: js/modules/student.js (Location: frontend/js/modules/student.js)
 *
 * 💡 Architecture Parity:
 *   Direct frontend counterpart to Backend student handlers in `src/modules/directory.js`.
 *   Powers `views/student.html`.
 *
 * 💡 Features:
 *   - True Server-Side 20-Row Pagination (`limit: 20` saves 99% D1 Read Quota)
 *   - Multi-Filter Support (Fiscal Year + Grade/Class + Instant Text Search)
 *   - Smart Old Student Lookup & Auto Class Promotion Map (KG -> Grade 1 -> ...)
 *   - Automatic Inactive Status Conversion on Transfer Date Input
 *   - Myanmar Honorifics Gender Auto-Detection (Mg/Ko/U -> Male, Ma/Daw/May -> Female)
 *   - Display No Formula `(page - 1) * limit + idx + 1` (Zero `no` rewrites on delete)
 *   - On-Demand Chunked CSV Export (`isExport: true`, max 5,000 rows per chunk)
 * ==============================================================================
 */

window.StudentState = {
  page: 1,
  limit: 20,
  totalRows: 0,
  activeData: [],
  searchVal: '',
  fyFilter: '',
  gradeFilter: '',
  stats: { totalActive: 0, totalInactive: 0, total: 0 }
};

var searchTimeoutStudent = null;
var lookupTimeoutStudent = null;
var isStudentSubmitting = false;

const CLASS_PROMOTION_MAP = {
  'Pre School': 'KG Student',
  'KG Student': 'Grade 1',
  'Grade 1': 'Grade 2',
  'Grade 2': 'Grade 3',
  'Grade 3': 'Grade 4',
  'Grade 4': 'Grade 5',
  'Grade 5': 'Grade 6',
  'Grade 6': 'Grade 7',
  'Grade 7': 'Grade 8',
  'Grade 8': 'Grade 9',
  'Grade 9': 'Grade 10',
  'Grade 10': 'Grade 11',
  'Grade 11': 'Grade 12',
  'Grade 12': 'Grade 12'
};

// ------------------------------------------------------------------------------
// 🚀 1. LOAD STUDENT DATA (SERVER-SIDE 20-ROW PAGINATION)
// ------------------------------------------------------------------------------

async function loadStudentData(forceRefresh = false, isSilent = false) {
  const token = localStorage.getItem('golden_auth_token');
  if (!token) return;

  const state = window.StudentState;
  const searchInput = document.getElementById('student-search');
  const searchVal = searchInput ? searchInput.value.trim() : (state.searchVal || '');
  const fyFilter = document.getElementById('student-filter-fy')?.value || state.fyFilter || '';
  const gradeFilter = document.getElementById('student-filter-grade')?.value || state.gradeFilter || '';

  try {
    const reqPayload = {
      page: state.page,
      limit: state.limit,
      searchVal,
      fy: fyFilter,
      class: gradeFilter,
      grade: gradeFilter,
      forceRefresh: Boolean(forceRefresh)
    };

    const cacheKey = `getStudentData_${JSON.stringify(reqPayload)}`;
    const hasCache = !forceRefresh && typeof window.getApiCache === 'function' && Boolean(window.getApiCache(cacheKey));

    if (!isSilent && !hasCache && typeof window.toggleLoading === 'function') {
      window.toggleLoading(true);
    }

    const res = await window.callApi('getStudentData', reqPayload, 'GET');

    if (res && res.data) {
      state.activeData = res.data;
      state.totalRows = Number(res.totalRows ?? res.data.length ?? 0);
      state.stats = res.stats || { totalActive: 0, totalInactive: 0, total: state.totalRows };

      populateMainFYFilterStudent();
      updateStatsStudent();
      renderStudentTable();
    } else {
      throw new Error(res?.message || "ကျောင်းသားစာရင်းများ ခေါ်ယူခြင်း မအောင်မြင်ပါ။");
    }
  } catch (err) {
    console.error("Student Data Load Error:", err);
    if (!isSilent && typeof window.showToast === 'function') {
      window.showToast("ERROR", "ကျောင်းသားစာရင်းများ ရယူ၍ မရပါ: " + err.message);
    }
  } finally {
    if (!isSilent && typeof window.toggleLoading === 'function') {
      window.toggleLoading(false);
    }
  }
}

function updateStatsStudent() {
  const stats = window.StudentState.stats;

  const actEl = document.getElementById('stu-total-active');
  if (actEl) actEl.innerText = Number(stats.totalActive || 0).toLocaleString('en-US');

  const inactEl = document.getElementById('stu-total-inactive');
  if (inactEl) inactEl.innerText = Number(stats.totalInactive || 0).toLocaleString('en-US');

  const totEl = document.getElementById('stu-total-students');
  if (totEl) totEl.innerText = Number(stats.total || (stats.totalActive + stats.totalInactive) || 0).toLocaleString('en-US');

  const countEl = document.getElementById('stu-entries-count');
  if (countEl) countEl.innerText = Number(window.StudentState.totalRows || 0).toLocaleString('en-US');
}

function populateMainFYFilterStudent() {
  const select = document.getElementById('student-filter-fy');
  if (!select) return;

  const currentFy = (typeof window.getCurrentAcademicYear === 'function')
    ? window.getCurrentAcademicYear()
    : '2026-2027';

  const startYear = parseInt(String(currentFy).split('-')[0], 10) || 2026;
  const options = [
    `${startYear - 1}-${startYear}`,
    `${startYear}-${startYear + 1}`,
    `${startYear + 1}-${startYear + 2}`
  ];

  const currentSelected = select.value !== undefined ? select.value : (window.StudentState.fyFilter || '');
  let html = `<option value="" ${!currentSelected ? 'selected' : ''}>-- All FY --</option>`;
  options.forEach(fy => {
    html += `<option value="${fy}" ${fy === currentSelected ? 'selected' : ''}>FY ${fy}</option>`;
  });

  select.innerHTML = html;
  if (currentSelected) select.value = currentSelected;
}

function onFyFilterChangeStudent() {
  const select = document.getElementById('student-filter-fy');
  if (select) {
    window.StudentState.fyFilter = select.value;
    window.StudentState.page = 1;
    loadStudentData(false);
  }
}

function onGradeFilterChangeStudent() {
  const select = document.getElementById('student-filter-grade');
  if (select) {
    window.StudentState.gradeFilter = select.value;
    window.StudentState.page = 1;
    loadStudentData(false);
  }
}

function onSearchInputStudent() {
  clearTimeout(searchTimeoutStudent);
  searchTimeoutStudent = setTimeout(() => {
    const searchInput = document.getElementById('student-search');
    window.StudentState.searchVal = searchInput ? searchInput.value.trim() : '';
    window.StudentState.page = 1;
    loadStudentData(false);
  }, 350);
}

// ------------------------------------------------------------------------------
// 📋 2. RENDER STUDENT TABLE ROWS
// ------------------------------------------------------------------------------

function renderStudentTable() {
  const tableBody = document.getElementById('student-table-body');
  if (!tableBody) return;

  const state = window.StudentState;
  tableBody.innerHTML = '';

  if (!state.activeData || state.activeData.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="16" class="text-center py-8 text-slate-500 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော ကျောင်းသား စာရင်း မရှိပါ။</td></tr>`;
    if (window.UI?.renderPaginationBar) {
      window.UI.renderPaginationBar({
        infoId: 'stu-pagination-info', prevId: 'stu-btn-prev', nextId: 'stu-btn-next',
        page: state.page, limit: state.limit, totalRows: 0
      });
    }
    return;
  }

  const isViewer = (window.AppState ? window.AppState.currentUserRole : '') === 'Viewer';
  const esc = window.Utils ? window.Utils.escapeHtml : (s => String(s || ''));
  const escAttr = window.Utils ? window.Utils.escapeJsAttr : (s => String(s || ''));

  tableBody.innerHTML = state.activeData.map((row, idx) => {
    let displayDate = row.date || "";
    if (displayDate && displayDate.includes('-')) {
      const parts = displayDate.split('-');
      if (parts.length === 3) displayDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    const transDateVal = row.transfer_date || row.transferDate || "";
    let displayTransDate = transDateVal;
    if (displayTransDate && displayTransDate.includes('-')) {
      const parts = displayTransDate.split('-');
      if (parts.length === 3) displayTransDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    const isTransferred = Boolean(transDateVal);
    const finalStatus = isTransferred ? "Inactive" : (row.status || "Active");
    const isInactive = (finalStatus.toLowerCase() === "inactive");

    const uniqueIdVal = row.uniqueid || row.uniqueId || "";
    const stuStatusVal = row.stu_status || row.stuStatus || "New Student";
    const parentsNameVal = row.parents_name || row.parentsName || "-";
    const phoneNoVal = row.phone_no || row.phoneNo || "-";

    const autoGen = window.Utils ? window.Utils.autoDetectGender(row.name) : 'Male';
    let detectedGender = String(row.gender || '').trim();
    if (!detectedGender || detectedGender.toLowerCase() === 'non' || (detectedGender.toLowerCase() === 'male' && autoGen === 'Female')) {
      detectedGender = autoGen;
    }

    const displayFyid = window.Utils ? window.Utils.sanitizeFyidStr(row.fyid || '-') : (row.fyid || '-');
    const displayNo = (state.page - 1) * state.limit + idx + 1;

    return `
      <tr class="hover:bg-slate-800/20 text-slate-300">
        <td class="text-center font-mono font-bold text-slate-400 py-3 px-2">${displayNo}</td>
        <td class="py-3 px-2"><span class="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/10 text-indigo-300">${esc(stuStatusVal)}</span></td>
        <td class="font-mono text-xs py-3 px-2">${esc(displayDate || '-')}</td>
        <td class="font-mono font-bold text-indigo-300 py-3 px-2">${esc(row.fy || '-')}</td>
        <td class="font-bold text-slate-200 font-mono py-3 px-2">${esc(displayFyid)}</td>
        <td class="font-bold text-slate-100 py-3 px-2 whitespace-nowrap">${esc(row.name || '-')}</td>
        <td class="py-3 px-2">${esc(row.class || '-')}</td>
        <td class="py-3 px-2"><span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-400">${esc(row.category || '-')}</span></td>
        <td class="py-3 px-2">${esc(row.promo || '-')}</td>
        <td class="py-3 px-2">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${!isInactive ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}">
            ${esc(finalStatus)}
          </span>
        </td>
        <td class="font-semibold py-3 px-2">${esc(detectedGender)}</td>
        <td class="font-mono text-xs py-3 px-2">${esc(displayTransDate || '-')}</td>
        <td class="py-3 px-2">${esc(parentsNameVal)}</td>
        <td class="font-mono text-xs whitespace-normal max-w-xs py-3 px-2">${esc(phoneNoVal)}</td>
        <td class="max-w-xs truncate py-3 px-2" title="${esc(row.address || '')}">${esc(row.address || '-')}</td>
        <td class="right-0 sticky bg-[#0c1322] border-l border-slate-800 shadow-lg text-center py-3 px-2">
          <div class="flex items-center justify-center gap-3 ${isViewer ? 'hidden' : ''}">
            <button onclick="editStudentEntry('${escAttr(uniqueIdVal)}')" class="text-indigo-400 hover:text-indigo-300 transition" title="Edit Profile">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button onclick="deleteStudentEntry('${escAttr(uniqueIdVal)}')" class="text-rose-400 hover:text-rose-300 transition btn-delete" title="Delete Profile">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  if (window.UI?.renderPaginationBar) {
    window.UI.renderPaginationBar({
      infoId: 'stu-pagination-info',
      prevId: 'stu-btn-prev',
      nextId: 'stu-btn-next',
      page: state.page,
      limit: state.limit,
      totalRows: state.totalRows
    });
  }
}

function changePageStudent(dir) {
  const state = window.StudentState;
  const totalPages = Math.ceil(state.totalRows / state.limit) || 1;
  const newPage = state.page + dir;
  if (newPage >= 1 && newPage <= totalPages) {
    state.page = newPage;
    loadStudentData(false);
  }
}

// ------------------------------------------------------------------------------
// 🎓 3. OLD STUDENT LOOKUP & CLASS AUTO-PROMOTION
// ------------------------------------------------------------------------------

function populateDynamicFYDropdownStudent(selectId) {
  const select = document.getElementById(selectId);
  if (!select) return;

  const currentFY = (typeof window.getCurrentAcademicYear === 'function')
    ? window.getCurrentAcademicYear()
    : '2026-2027';

  const startYear = parseInt(String(currentFY).split('-')[0], 10) || 2026;
  const options = [
    `${startYear - 1}-${startYear}`,
    `${startYear}-${startYear + 1}`,
    `${startYear + 1}-${startYear + 2}`
  ];

  const currentVal = select.value || currentFY;
  select.innerHTML = options.map(fy => `<option value="${fy}" ${fy === currentVal ? 'selected' : ''}>${fy}</option>`).join('');
}

function onStudentStatusChange() {
  const statusEl = document.getElementById('stu-stustatus');
  const idInput = document.getElementById('stu-id-input');
  const idLabel = document.getElementById('stu-id-label');

  if (!statusEl || !idInput) return;

  const isOld = (statusEl.value === 'Old Student');
  if (isOld) {
    idInput.readOnly = false;
    idInput.placeholder = "Type Student ID (e.g. 1)...";
    if (idLabel) idLabel.innerHTML = 'Student ID <span class="text-indigo-400 text-[10px]">(Lookup ID)</span>';
  } else {
    idInput.readOnly = true;
    idInput.value = '';
    idInput.placeholder = "Auto Generated";
    if (idLabel) idLabel.innerHTML = 'Student ID';
  }
}

function onOldStudentIdLookup() {
  clearTimeout(lookupTimeoutStudent);
  lookupTimeoutStudent = setTimeout(async () => {
    const statusEl = document.getElementById('stu-stustatus');
    const idInput = document.getElementById('stu-id-input');
    if (!statusEl || statusEl.value !== 'Old Student' || !idInput) return;

    const lookupId = idInput.value.trim();
    if (!lookupId) return;

    let match = null;
    try {
      const res = await window.callApi('lookupStudentById', { studentId: lookupId }, 'GET');
      if (res && res.success && res.data) {
        match = res.data;
      }
    } catch (err) {
      console.warn("Student lookup notice:", err.message);
    }

    if (match) {
      const nameEl = document.getElementById('stu-name');
      if (nameEl) nameEl.value = match.name || '';

      const oldClass = match.class || "Pre School";
      const promotedClass = CLASS_PROMOTION_MAP[oldClass] || oldClass;
      const classEl = document.getElementById('stu-class');
      if (classEl) classEl.value = promotedClass;

      const catEl = document.getElementById('stu-category');
      if (catEl) catEl.value = match.category || "Boarder";

      const promoEl = document.getElementById('stu-promo');
      if (promoEl) promoEl.value = "Original price";

      const parentsEl = document.getElementById('stu-parents');
      if (parentsEl) parentsEl.value = match.parentsName || match.parents_name || '';

      const phoneEl = document.getElementById('stu-phone');
      if (phoneEl) phoneEl.value = match.phoneNo || match.phone_no || '';

      const addrEl = document.getElementById('stu-address');
      if (addrEl) addrEl.value = match.address || '';

      const hiddenIdEl = document.getElementById('stu-id');
      if (hiddenIdEl) hiddenIdEl.value = match.studentId || match.id || lookupId;

      if (typeof window.showToast === 'function') {
        window.showToast("SUCCESS", `ကျောင်းသားဟောင်း "${match.name}" ၏ အချက်အလက်များကို ရှာဖွေတွေ့ရှိပါသည်။ အတန်းကို "${promotedClass}" သို့ တိုးမြှင့်ပေးထားပါသည်။`);
      }
    }
  }, 350);
}

// ------------------------------------------------------------------------------
// 📝 4. MODAL CONTROLS & FORM ACTIONS
// ------------------------------------------------------------------------------

function openAddModalStudent() {
  const form = document.getElementById('student-form');
  if (form) form.reset();

  const uidEl = document.getElementById('stu-uniqueId');
  if (uidEl) uidEl.value = '';

  const idEl = document.getElementById('stu-id');
  if (idEl) idEl.value = '';

  const dateEl = document.getElementById('stu-date');
  if (dateEl) {
    dateEl.value = window.Utils ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
  }

  const title = document.getElementById('stu-form-title');
  if (title) title.textContent = 'Add New Entry';

  populateDynamicFYDropdownStudent('stu-fy');
  onStudentStatusChange();

  document.getElementById('student-modal')?.classList.remove('hidden');
}

function closeStudentModal() {
  document.getElementById('student-modal')?.classList.add('hidden');
}

function editStudentEntry(uniqueId) {
  const row = window.StudentState.activeData.find(item => (item.uniqueid === uniqueId || item.uniqueId === uniqueId));
  if (!row) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", "မူရင်း အချက်အလက် ရှာမတွေ့ပါ။");
    return;
  }

  openAddModalStudent();

  const title = document.getElementById('stu-form-title');
  if (title) title.textContent = 'Edit Student Entry';

  const uidEl = document.getElementById('stu-uniqueId');
  if (uidEl) uidEl.value = row.uniqueid || row.uniqueId || '';

  const dateEl = document.getElementById('stu-date');
  if (dateEl) dateEl.value = row.date || '';

  const fyEl = document.getElementById('stu-fy');
  if (fyEl) fyEl.value = row.fy || '';

  const stuStatusEl = document.getElementById('stu-stustatus');
  if (stuStatusEl) {
    stuStatusEl.value = row.stu_status || row.stuStatus || "New Student";
    onStudentStatusChange();
  }

  const stuIdVal = row.student_id || row.studentId || row.id || '';
  const hiddenIdEl = document.getElementById('stu-id');
  if (hiddenIdEl) hiddenIdEl.value = stuIdVal;

  const idInputEl = document.getElementById('stu-id-input');
  if (idInputEl) idInputEl.value = stuIdVal;

  const nameEl = document.getElementById('stu-name');
  if (nameEl) nameEl.value = row.name || '';

  const classEl = document.getElementById('stu-class');
  if (classEl) classEl.value = row.class || '';

  const catEl = document.getElementById('stu-category');
  if (catEl) catEl.value = row.category || 'Boarder';

  const promoEl = document.getElementById('stu-promo');
  if (promoEl) promoEl.value = row.promo || 'Original price';

  const transDateEl = document.getElementById('stu-transferdate');
  if (transDateEl) transDateEl.value = row.transfer_date || row.transferDate || '';

  const parentsEl = document.getElementById('stu-parents');
  if (parentsEl) parentsEl.value = row.parents_name || row.parentsName || '';

  const phoneEl = document.getElementById('stu-phone');
  if (phoneEl) phoneEl.value = row.phone_no || row.phoneNo || '';

  const addrEl = document.getElementById('stu-address');
  if (addrEl) addrEl.value = row.address || '';
}

async function saveStudentForm(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isStudentSubmitting) return;
  isStudentSubmitting = true;

  const uniqueId = document.getElementById('stu-uniqueId')?.value || '';
  const isAdd = (!uniqueId);

  const transferDateVal = document.getElementById('stu-transferdate')?.value || '';
  const calculatedStatus = transferDateVal ? 'Inactive' : 'Active';

  const fyVal = document.getElementById('stu-fy')?.value || (window.Utils ? window.Utils.getCurrentAcademicYear() : '2026-2027');
  const nameVal = document.getElementById('stu-name')?.value?.trim() || '';

  const detectedGender = window.Utils ? window.Utils.autoDetectGender(nameVal) : 'Male';
  const fyShort = window.Utils ? window.Utils.getFyShortCode(fyVal) : '2627';

  const inputStudentId = document.getElementById('stu-id-input')?.value.trim();
  const hiddenStudentId = document.getElementById('stu-id')?.value.trim();
  const studentIdVal = inputStudentId || hiddenStudentId || '';

  const payload = {
    uniqueId,
    id: studentIdVal,
    studentId: studentIdVal,
    date: document.getElementById('stu-date')?.value || '',
    fy: fyVal,
    fyShort,
    name: nameVal,
    gender: detectedGender,
    class: document.getElementById('stu-class')?.value || '',
    category: document.getElementById('stu-category')?.value || 'Boarder',
    promo: document.getElementById('stu-promo')?.value || 'Original price',
    stuStatus: document.getElementById('stu-stustatus')?.value || 'New Student',
    status: calculatedStatus,
    transferDate: transferDateVal,
    parentsName: document.getElementById('stu-parents')?.value || '',
    phoneNo: document.getElementById('stu-phone')?.value || '',
    address: document.getElementById('stu-address')?.value || '',
    createdBy: (window.AppState ? window.AppState.currentUser : '') || 'Admin'
  };

  closeStudentModal();
  if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

  try {
    const action = isAdd ? 'saveStudentEntry' : 'updateStudentEntry';
    const response = await window.callApi(action, payload);

    if (response && response.success) {
      if (typeof window.showToast === 'function') {
        const msg = response.message || (isAdd ? "ကျောင်းသားသစ် မှတ်တမ်း သိမ်းဆည်းပြီးပါပြီ။" : "ကျောင်းသား မှတ်တမ်း ပြင်ဆင်ပြီးပါပြီ။");
        window.showToast("SUCCESS", msg);
      }

      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      window.studentsByFyCache = {};
      window.gStudentCacheForMoney = {};

      await loadStudentData(true);
    } else {
      throw new Error(response?.message || "သိမ်းဆည်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", err.message);
  } finally {
    isStudentSubmitting = false;
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

async function deleteStudentEntry(uniqueId) {
  if (!confirm("ဤ ကျောင်းသား မှတ်တမ်းအား အပြီးတိုင် ဖျက်သိမ်းလိုပါသလား။")) return;

  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
    const response = await window.callApi('deleteStudentEntry', { uniqueId });

    if (response && response.success) {
      if (typeof window.showToast === 'function') window.showToast("SUCCESS", "ကျောင်းသား စာရင်း ဖျက်သိမ်းပြီးပါပြီ။");
      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      window.studentsByFyCache = {};
      window.gStudentCacheForMoney = {};
      await loadStudentData(true);
    } else {
      throw new Error(response?.message || "ဖျက်သိမ်းမှု မအောင်မြင်ပါ။");
    }
  } catch (err) {
    if (typeof window.showToast === 'function') window.showToast("ERROR", err.message);
  } finally {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
  }
}

// ------------------------------------------------------------------------------
// 📊 5. CHUNKED FULL CSV EXPORTER
// ------------------------------------------------------------------------------

async function exportToCSVStudent() {
  try {
    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    const searchInput = document.getElementById('student-search');
    const searchVal = searchInput ? searchInput.value.trim() : (window.StudentState.searchVal || '');
    const fyFilter = document.getElementById('student-filter-fy')?.value || window.StudentState.fyFilter || '';
    const gradeFilter = document.getElementById('student-filter-grade')?.value || window.StudentState.gradeFilter || '';

    let allExportRows = [];
    let page = 1;
    const chunkSize = 5000;
    let totalRows = 0;

    while (true) {
      const res = await window.callApi('getStudentData', {
        page,
        limit: chunkSize,
        isExport: true,
        searchVal,
        fy: fyFilter,
        class: gradeFilter,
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
    let csv = "NO,STU STATUS,DATE,FY,ID,FYID,NAME,CLASS,CATEGORY,PROMO,STATUS,GENDER,TRANSFER DATE,PARENTS NAME,PHONE NO,ADDRESS,UNIQUEID\n";

    allExportRows.forEach((row, idx) => {
      const transDate = row.transfer_date || row.transferDate || '';
      const stat = transDate ? 'Inactive' : (row.status || 'Active');
      const genderVal = row.gender || (window.Utils ? window.Utils.autoDetectGender(row.name) : 'Male');
      const fyidClean = window.Utils ? window.Utils.sanitizeFyidStr(row.fyid || '') : (row.fyid || '');

      csv += `${idx + 1},` +
        `${safe(row.stu_status || row.stuStatus || '')},` +
        `${safe(row.date || '')},` +
        `${safe(row.fy || '')},` +
        `${safe(row.student_id || row.id || '')},` +
        `${safe(fyidClean)},` +
        `${safe(row.name || '')},` +
        `${safe(row.class || '')},` +
        `${safe(row.category || '')},` +
        `${safe(row.promo || '')},` +
        `${safe(stat)},` +
        `${safe(genderVal)},` +
        `${safe(transDate)},` +
        `${safe(row.parents_name || row.parentsName || '')},` +
        `${safe(row.phone_no || row.phoneNo || '')},` +
        `${safe(row.address || '')},` +
        `${safe(row.uniqueid || row.uniqueId || '')}\n`;
    });

    if (window.Utils?.downloadCsvFile) {
      window.Utils.downloadCsvFile(`student_list_${window.Utils.getMMTDateString()}.csv`, csv);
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

window.loadStudentData = loadStudentData;
window.updateStatsStudent = updateStatsStudent;
window.populateMainFYFilterStudent = populateMainFYFilterStudent;
window.onFyFilterChangeStudent = onFyFilterChangeStudent;
window.onGradeFilterChangeStudent = onGradeFilterChangeStudent;
window.onSearchInputStudent = onSearchInputStudent;
window.renderStudentTable = renderStudentTable;
window.changePageStudent = changePageStudent;

window.populateDynamicFYDropdownStudent = populateDynamicFYDropdownStudent;
window.onStudentStatusChange = onStudentStatusChange;
window.onOldStudentIdLookup = onOldStudentIdLookup;

window.openAddModalStudent = openAddModalStudent;
window.closeStudentModal = closeStudentModal;
window.editStudentEntry = editStudentEntry;
window.saveStudentForm = saveStudentForm;
window.deleteStudentEntry = deleteStudentEntry;
window.exportToCSVStudent = exportToCSVStudent;
