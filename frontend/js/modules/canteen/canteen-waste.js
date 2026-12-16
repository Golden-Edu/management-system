/**
 * ==============================================================================
 * GOLDEN ERP CANTEEN - WASTE & SURPLUS INVENTORY CONTROLLER (V2.3)
 * File: frontend/js/modules/canteen/canteen-waste.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : String(s || ''));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmt = (v) => (typeof Utils.formatMoney === 'function' ? Utils.formatMoney(num(v), 0) : num(v).toLocaleString('en-US'));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));

  let activeSubTab = 'waste'; // 'waste' | 'surplus'
  let wastePage = 1;
  let surplusPage = 1;
  const pageLimit = 20;

  // ==============================================================================
  // 1. VIEW INITIALIZER & TAB SWITCHER
  // ==============================================================================

  async function loadWasteView(subTab = null) {
    if (subTab) activeSubTab = subTab;
    const container = document.getElementById('view-waste');
    if (!container) return;

    const isWaste = activeSubTab === 'waste';

    container.innerHTML = `
      <div class="space-y-4">
        <!-- Sub-Tabs Header & Action Bar -->
        <div class="flex flex-wrap items-center justify-between gap-3 p-4 bg-[#0c1424] border border-slate-800 rounded-2xl shadow-xl">
          <div class="flex items-center gap-2 bg-[#060c18] p-1 border border-slate-800 rounded-xl">
            <button type="button" onclick="switchWasteSubTab('waste')"
              class="px-4 py-2 rounded-lg text-xs font-black transition flex items-center gap-2 cursor-pointer ${
                isWaste
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-900/30'
                  : 'text-slate-400 hover:text-white'
              }">
              <i class="fa-solid fa-dumpster-fire text-[11px]"></i>
              <span>Waste / Expired (အပျက်စာရင်း)</span>
            </button>

            <button type="button" onclick="switchWasteSubTab('surplus')"
              class="px-4 py-2 rounded-lg text-xs font-black transition flex items-center gap-2 cursor-pointer ${
                !isWaste
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/30'
                  : 'text-slate-400 hover:text-white'
              }">
              <i class="fa-solid fa-boxes-packing text-[11px]"></i>
              <span>Stock Surplus (အပိုစာရင်း)</span>
            </button>
          </div>

          <div class="flex items-center gap-2">
            <button type="button" onclick="exportWasteOrSurplusCsv()" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition">
              <i class="fa-solid fa-file-csv mr-1.5 text-emerald-400"></i>Export CSV
            </button>
            <button type="button" onclick="openAddWasteOrSurplusModal()" class="px-4 py-2 rounded-xl ${
              isWaste ? 'bg-rose-600 hover:bg-rose-500' : 'bg-indigo-600 hover:bg-indigo-500'
            } text-white text-xs font-black shadow-lg transition flex items-center gap-1.5 cursor-pointer">
              <i class="fa-solid fa-plus text-xs"></i>
              <span>${isWaste ? 'အပျက်စာရင်း အသစ်သွင်းမည်' : 'အပိုစာရင်း အသစ်သွင်းမည်'}</span>
            </button>
          </div>
        </div>

        <!-- Table Container -->
        <div class="bg-[#0c1424] border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-left text-xs">
              <thead>
                <tr class="bg-[#080d18] text-slate-400 border-b border-slate-800 font-bold">
                  <th class="p-3 text-center w-12">NO</th>
                  <th class="p-3">DATE</th>
                  <th class="p-3">VOUCHER NO</th>
                  <th class="p-3">PRODUCT NAME</th>
                  <th class="p-3 text-right">QTY</th>
                  <th class="p-3 text-right">UNIT COST</th>
                  <th class="p-3 text-right">TOTAL COST</th>
                  <th class="p-3">REASON / NOTE</th>
                  <th class="p-3 text-center w-20">ACTION</th>
                </tr>
              </thead>
              <tbody id="waste-table-body" class="divide-y divide-slate-800 text-slate-300">
                <tr><td colspan="9" class="text-center py-8 text-slate-500">ဒေတာများကို ဆွဲယူနေပါသည်...</td></tr>
              </tbody>
            </table>
          </div>
          <div id="waste-pagination" class="p-3 bg-[#080d18] border-t border-slate-800 flex justify-between items-center text-xs text-slate-400 font-mono"></div>
        </div>
      </div>
    `;

    if (isWaste) {
      await fetchWasteHistory();
    } else {
      await fetchSurplusHistory();
    }
  }

  function switchWasteSubTab(subTab) {
    activeSubTab = subTab;
    loadWasteView(subTab);
  }

  // ==============================================================================
  // 2. WASTE RECORDS CONTROLLER
  // ==============================================================================

  async function fetchWasteHistory() {
    const tbody = document.getElementById('waste-table-body');
    if (!tbody) return;

    try {
      const res = await window.callApi('getPosWasteHistory', { page: wastePage, limit: pageLimit });
      if (!res || !res.success) throw new Error(res?.message || 'အပျက်စာရင်း ဆွဲယူ၍ မရပါ။');

      const rows = res.data || [];
      const totalRows = res.totalRows || rows.length;

      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center py-8 text-slate-500">အပျက်စာရင်း မှတ်တမ်း မရှိသေးပါ။</td></tr>';
        return;
      }

      const offset = (wastePage - 1) * pageLimit;
      tbody.innerHTML = rows.map((r, i) => `
        <tr class="hover:bg-slate-800/40 transition">
          <td class="p-3 text-center text-slate-500 font-mono">${offset + i + 1}</td>
          <td class="p-3 font-mono">${esc(r.date)}</td>
          <td class="p-3 font-mono font-bold text-rose-300">${esc(r.wasteNo || r.waste_no)}</td>
          <td class="p-3 font-bold text-slate-100">${esc(r.itemName || r.item_name)}</td>
          <td class="p-3 text-right font-mono font-bold text-rose-400">${fmt(r.qty)}</td>
          <td class="p-3 text-right font-mono">${fmt(r.costPrice || r.cost_price)}</td>
          <td class="p-3 text-right font-mono font-bold text-slate-200">${fmt(r.totalCost || r.total_cost)} MMK</td>
          <td class="p-3 text-slate-400">${esc(r.reason || '-')}</td>
          <td class="p-3 text-center">
            <button type="button" onclick="deleteWasteRecord('${esc(r.uniqueId || r.uniqueid)}', '${esc(r.wasteNo || r.waste_no)}')"
              class="px-2 py-1 rounded bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 text-[11px] font-bold transition cursor-pointer" title="Delete & Revert Stock">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </td>
        </tr>
      `).join('');

      renderPagination('waste-pagination', totalRows, wastePage, (newPage) => {
        wastePage = newPage;
        fetchWasteHistory();
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-center py-6 text-rose-400">Error: ${esc(err.message)}</td></tr>`;
    }
  }

  // ==============================================================================
  // 3. SURPLUS RECORDS CONTROLLER
  // ==============================================================================

  async function fetchSurplusHistory() {
    const tbody = document.getElementById('waste-table-body');
    if (!tbody) return;

    try {
      const res = await window.callApi('getPosSurplusHistory', { page: surplusPage, limit: pageLimit });
      if (!res || !res.success) throw new Error(res?.message || 'အပိုစာရင်း ဆွဲယူ၍ မရပါ။');

      const rows = res.data || [];
      const totalRows = res.totalRows || rows.length;

      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center py-8 text-slate-500">အပိုစာရင်း မှတ်တမ်း မရှိသေးပါ။</td></tr>';
        return;
      }

      const offset = (surplusPage - 1) * pageLimit;
      tbody.innerHTML = rows.map((r, i) => `
        <tr class="hover:bg-slate-800/40 transition">
          <td class="p-3 text-center text-slate-500 font-mono">${offset + i + 1}</td>
          <td class="p-3 font-mono">${esc(r.date)}</td>
          <td class="p-3 font-mono font-bold text-indigo-300">${esc(r.surplusNo || r.surplus_no)}</td>
          <td class="p-3 font-bold text-slate-100">${esc(r.itemName || r.item_name)}</td>
          <td class="p-3 text-right font-mono font-bold text-emerald-400">+${fmt(r.qty)}</td>
          <td class="p-3 text-right font-mono">${fmt(r.costPrice || r.cost_price)}</td>
          <td class="p-3 text-right font-mono font-bold text-slate-200">${fmt(r.totalCost || r.total_cost)} MMK</td>
          <td class="p-3 text-slate-400">${esc(r.reason || '-')}</td>
          <td class="p-3 text-center">
            <button type="button" onclick="deleteSurplusRecord('${esc(r.uniqueId || r.uniqueid)}', '${esc(r.surplusNo || r.surplus_no)}')"
              class="px-2 py-1 rounded bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 text-[11px] font-bold transition cursor-pointer" title="Delete & Deduct Stock">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </td>
        </tr>
      `).join('');

      renderPagination('waste-pagination', totalRows, surplusPage, (newPage) => {
        surplusPage = newPage;
        fetchSurplusHistory();
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-center py-6 text-rose-400">Error: ${esc(err.message)}</td></tr>`;
    }
  }

  // ==============================================================================
  // 4. MODALS & SUBMISSIONS
  // ==============================================================================

  async function populateProductSelect(selectId) {
    const sel = document.getElementById(selectId);
    if (!sel) return;

    let items = window.gItemsCache || [];
    if (items.length === 0 && typeof window.dbGetAllItems === 'function') {
      items = await window.dbGetAllItems();
    }
    if (items.length === 0) {
      const res = await window.callApi('getPosItems', { limit: 500 });
      if (res && res.success) items = res.data || [];
    }

    sel.innerHTML = '<option value="">-- ပစ္စည်း ရွေးချယ်ပါ --</option>' +
      items.map(it => `<option value="${esc(it.barcode)}">[${esc(it.barcode)}] ${esc(it.itemName)} (လက်ကျန်: ${it.currentStock})</option>`).join('');
  }

  async function openAddWasteOrSurplusModal() {
    if (activeSubTab === 'waste') {
      const modal = document.getElementById('canteen-waste-modal');
      const dateInp = document.getElementById('m-waste-date');
      if (dateInp) dateInp.value = getTodayMMT();
      await populateProductSelect('m-waste-barcode');
      if (modal) modal.classList.remove('hidden');
    } else {
      // Surplus modal reuse or dynamically open
      let modal = document.getElementById('canteen-waste-modal');
      const dateInp = document.getElementById('m-waste-date');
      if (dateInp) dateInp.value = getTodayMMT();
      await populateProductSelect('m-waste-barcode');
      if (modal) modal.classList.remove('hidden');
    }
  }

  async function saveCanteenWasteForm(e) {
    if (e && e.preventDefault) e.preventDefault();
    const barcode = document.getElementById('m-waste-barcode')?.value;
    const qty = parseInt(document.getElementById('m-waste-qty')?.value, 10) || 1;
    const date = document.getElementById('m-waste-date')?.value || getTodayMMT();
    const reason = document.getElementById('m-waste-reason')?.value || 'Expired / Damaged';

    if (!barcode) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', 'ပစ္စည်း ရွေးချယ်ပေးပါ။');
      return;
    }

    const isSurplus = activeSubTab === 'surplus';
    const action = isSurplus ? 'savePosSurplusEntry' : 'savePosWasteEntry';
    const payload = { barcode, qty, date, reason };

    if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

    try {
      const res = await window.callApi(action, payload);
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'စာရင်းသွင်းပြီးပါပြီ။');
        document.getElementById('canteen-waste-modal')?.classList.add('hidden');
        if (isSurplus) await fetchSurplusHistory();
        else await fetchWasteHistory();
      } else {
        throw new Error(res?.message || 'စာရင်းသွင်း၍ မရပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function deleteWasteRecord(uniqueId, wasteNo) {
    if (!confirm(`အပျက်စာရင်း (${wasteNo}) အား ဖျက်သိမ်းပြီး စတော့ ပြန်လည်ဖြည့်သွင်းမည်မှာ သေချာပါသလား?`)) return;

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('deletePosWasteEntry', { uniqueId });
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'ဖျက်သိမ်းပြီးပါပြီ။');
        await fetchWasteHistory();
      } else {
        throw new Error(res?.message || 'ဖျက်သိမ်း၍ မရပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  async function deleteSurplusRecord(uniqueId, surplusNo) {
    if (!confirm(`အပိုစာရင်း (${surplusNo}) အား ဖျက်သိမ်းပြီး စတော့ ပြန်လည်နုတ်ယူမည်မှာ သေချာပါသလား?`)) return;

    try {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(true);
      const res = await window.callApi('deletePosSurplusEntry', { uniqueId });
      if (res && res.success) {
        if (typeof window.showToast === 'function') window.showToast('SUCCESS', res.message || 'ဖျက်သိမ်းပြီးပါပြီ။');
        await fetchSurplusHistory();
      } else {
        throw new Error(res?.message || 'ဖျက်သိမ်း၍ မရပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('ERROR', err.message);
    } finally {
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
    }
  }

  function renderPagination(containerId, totalRows, currentPage, onPageChange) {
    const el = document.getElementById(containerId);
    if (!el) return;

    const totalPages = Math.ceil(totalRows / pageLimit) || 1;
    el.innerHTML = `
      <span>Total: <strong class="text-white">${totalRows}</strong> (Page ${currentPage} of ${totalPages})</span>
      <div class="flex items-center gap-1">
        <button type="button" ${currentPage <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-white transition" id="pg-prev-btn">Prev</button>
        <button type="button" ${currentPage >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-white transition" id="pg-next-btn">Next</button>
      </div>
    `;

    document.getElementById('pg-prev-btn')?.addEventListener('click', () => onPageChange(currentPage - 1));
    document.getElementById('pg-next-btn')?.addEventListener('click', () => onPageChange(currentPage + 1));
  }

  // Global Exports
  window.loadWasteView = loadWasteView;
  window.switchWasteSubTab = switchWasteSubTab;
  window.openAddWasteOrSurplusModal = openAddWasteOrSurplusModal;
  window.saveCanteenWasteForm = saveCanteenWasteForm;
  window.deleteWasteRecord = deleteWasteRecord;
  window.deleteSurplusRecord = deleteSurplusRecord;

})(window);
