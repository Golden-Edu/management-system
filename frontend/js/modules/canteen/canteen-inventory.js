/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — CANTEEN INVENTORY, CASHBOOK & PURCHASES CONTROLLER
 * File: frontend/js/modules/canteen/canteen-inventory.js
 * 
 * Modernized V2.0 Features:
 *   1. Aligns with window.Utils, window.callApi, & css/theme.css.
 *   2. POS Cash Book (Admin: Jan-Dec | Others: Daily) + CSV Export.
 *   3. Multi-Item Purchase Voucher (#pos-purchase-voucher-modal) & Single-Item
 *      compatibility (#pos-item-modal) with 8% Smart Pricing (50-Step Rounding).
 *   4. Paginated Stock Auditor (limit: 20) & Capital Invariance CSV Export.
 *   5. Supplier Master & Quick Stock/Price Edit (Role-Protected).
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : (window.esc ? window.esc(s) : String(s || '')));
  const escAttr = (s) => (typeof Utils.escapeJsAttr === 'function' ? Utils.escapeJsAttr(s) : (window.escAttr ? window.escAttr(s) : String(s || '')));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : (window.getMMTDateString ? window.getMMTDateString() : new Date().toISOString().slice(0, 10)));
  const getRole = () => (typeof window.getNormalizedRole === 'function' ? window.getNormalizedRole() : 'cashier');
  const safeCell = (s) => (typeof Utils.safeCsvCell === 'function' ? Utils.safeCsvCell(s) : `"${String(s || '').replace(/"/g, '""')}"`);

  function exportCsvHelper(filename, csvContent) {
    if (typeof Utils.downloadCsvFile === 'function') {
      Utils.downloadCsvFile(filename, csvContent);
    } else {
      const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
    }
  }

  // Local module state
  window.gPosCashBookPage = 1;
  window.gPosCashBookLimit = 20;
  let gPosCashBookTotalRows = 0;
  let gPcbSearchTimeout = null;
  let gPosCashBookData = [];
  let gPurModalRowIndex = 0;

  // ============================================================================
  // 1. POS CASH BOOK CONTROLLER (ADMIN: JAN-DEC | OTHERS: DAILY ONLY)
  // ============================================================================
  function onSearchPosCashBookDebounced() {
    clearTimeout(gPcbSearchTimeout);
    gPcbSearchTimeout = setTimeout(() => loadPosCashBook(1), 250);
  }

  function clearPosCashBookFilter() {
    ['pcb-search', 'pcb-date-from', 'pcb-date-to'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    loadPosCashBook(1);
  }

  function changePosCashBookPage(delta) {
    loadPosCashBook((window.gPosCashBookPage || 1) + delta);
  }

  async function loadPosCashBook(page = 1) {
    window.gPosCashBookPage = Math.max(1, page);
    const role = getRole();
    const isAdmin = role.includes('admin') || role.includes('owner') || role.includes('finance');

    const filterBox = document.getElementById('pcb-date-filter-box');
    if (filterBox) filterBox.style.display = isAdmin ? 'flex' : 'none';

    const searchVal = document.getElementById('pcb-search')?.value.trim() || '';
    const dateFrom = document.getElementById('pcb-date-from')?.value || '';
    const dateTo = document.getElementById('pcb-date-to')?.value || '';

    try {
      const res = await window.callApi('getPosCashBookData', {
        searchVal,
        dateFrom,
        dateTo,
        page: window.gPosCashBookPage,
        limit: window.gPosCashBookLimit,
        _t: Date.now()
      }, 'POST');

      if (res && res.success) {
        gPosCashBookData = res.data || [];
        gPosCashBookTotalRows = res.totalRows || 0;
        const stats = res.stats || {};
        const scopeTag = isAdmin ? `(${res.year || new Date().getFullYear()} Jan-Dec)` : '(Today)';

        const setEl = (id, text) => {
          const el = document.getElementById(id);
          if (el) el.textContent = text;
        };

        setEl('pcb-kpi-label-bank', `Bank Balance ${scopeTag}`);
        setEl('pcb-kpi-label-cash', `Cash Balance ${scopeTag}`);
        setEl('pcb-kpi-label-total', `Total Balance ${scopeTag}`);
        setEl('pcb-kpi-label-entries', `Total Entries ${scopeTag}`);

        setEl('pcb-bank-balance', `${Number(stats.bankBalance || 0).toLocaleString()} MMK`);
        setEl('pcb-cash-balance', `${Number(stats.cashBalance || 0).toLocaleString()} MMK`);
        setEl('pcb-total-balance', `${Number(stats.totalBalance || 0).toLocaleString()} MMK`);
        setEl('pcb-entries-count', Number(stats.totalEntries || 0).toLocaleString());

        const tbody = document.getElementById('pcb-table-body');
        if (!tbody) return;

        if (gPosCashBookData.length === 0) {
          tbody.innerHTML = `<tr><td colspan="11" class="text-center py-8 text-slate-500 font-bold">No transactions found.</td></tr>`;
        } else {
          let html = '';
          gPosCashBookData.forEach((r, idx) => {
            const displayNo = r.no || (gPosCashBookTotalRows - ((window.gPosCashBookPage - 1) * window.gPosCashBookLimit + idx));
            const sd = Number(r.surplusDeficit || 0);
            const sdColor = sd > 0 ? 'text-emerald-400' : (sd < 0 ? 'text-rose-400' : 'text-slate-500');
            const sdText = sd > 0 ? `+${sd.toLocaleString()}` : (sd < 0 ? sd.toLocaleString() : '0');

            html += `
              <tr class="hover:bg-slate-800/30 border-b border-[var(--border-color,#1e293b)]">
                <td class="text-center font-mono py-3 px-2 text-slate-400">${displayNo}</td>
                <td class="font-mono py-3 px-2">${esc(r.date)}</td>
                <td class="font-bold text-[var(--text-main)] py-3 px-2">${esc(r.category)}</td>
                <td class="py-3 px-2">${esc(r.description)}</td>
                <td class="py-3 px-2 font-bold ${r.method === 'Bank' ? 'text-amber-400' : 'text-emerald-400'}">${esc(r.method)}</td>
                <td class="text-right font-mono font-bold text-emerald-400 py-3 px-2">${r.debit > 0 ? Number(r.debit).toLocaleString() : '-'}</td>
                <td class="text-right font-mono font-bold text-rose-400 py-3 px-2">${r.credit > 0 ? Number(r.credit).toLocaleString() : '-'}</td>
                <td class="text-right font-mono font-bold text-indigo-400 py-3 px-2">${Number(r.balances || 0).toLocaleString()}</td>
                <td class="font-mono text-slate-400 py-3 px-2">${esc(r.ref || r.vrNo || '-')}</td>
                <td class="text-right font-mono font-bold ${sdColor} py-3 px-2">${sdText}</td>
                <td class="text-center py-3 px-2 right-0 sticky bg-[var(--bg-sidebar,#0c1322)] border-l border-[var(--border-color,#1e293b)]">
                  ${isAdmin ? `<button type="button" onclick="deletePosCashBookEntry('${escAttr(r.uniqueId)}')" class="text-rose-400 hover:text-rose-300 p-1"><i class="fa-solid fa-trash"></i></button>` : '-'}
                </td>
              </tr>
            `;
          });
          tbody.innerHTML = html;
        }

        const start = (window.gPosCashBookPage - 1) * window.gPosCashBookLimit + 1;
        const end = Math.min(start + window.gPosCashBookLimit - 1, gPosCashBookTotalRows);
        setEl('pcb-pagination-info', gPosCashBookTotalRows === 0 ? 'Showing 0 entries' : `Showing ${start} to ${end} of ${gPosCashBookTotalRows} entries`);

        const prevBtn = document.getElementById('pcb-btn-prev');
        const nextBtn = document.getElementById('pcb-btn-next');
        if (prevBtn) prevBtn.disabled = (window.gPosCashBookPage <= 1);
        if (nextBtn) nextBtn.disabled = (end >= gPosCashBookTotalRows);
      }
    } catch (err) {
      console.error('[CanteenInventory] POS Cash Book Load Error:', err);
    }
  }

  function openPosCashBookModal() {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('pcb-m-date', getTodayMMT());
    setVal('pcb-m-debit', 0);
    setVal('pcb-m-credit', 0);
    setVal('pcb-m-surplus', 0);
    setVal('pcb-m-ref', '');
    setVal('pcb-m-desc', '');
    document.getElementById('pos-cashbook-modal')?.classList.remove('hidden');
  }

  async function submitPosCashBookForm(e) {
    if (e && e.preventDefault) e.preventDefault();
    const debit = Math.max(0, parseFloat(document.getElementById('pcb-m-debit')?.value || 0));
    const credit = Math.max(0, parseFloat(document.getElementById('pcb-m-credit')?.value || 0));
    const surplusDeficit = parseFloat(document.getElementById('pcb-m-surplus')?.value || 0) || 0;

    if (debit <= 0 && credit <= 0 && surplusDeficit === 0) {
      return window.showToast('ERROR', 'Please enter a valid Debit, Credit, or Surplus/Deficit amount.');
    }

    const payload = {
      date: document.getElementById('pcb-m-date')?.value || getTodayMMT(),
      category: document.getElementById('pcb-m-category')?.value || 'POS Sales',
      method: document.getElementById('pcb-m-method')?.value || 'Cash',
      debit,
      credit,
      surplusDeficit,
      ref: document.getElementById('pcb-m-ref')?.value.trim() || '',
      description: document.getElementById('pcb-m-desc')?.value.trim() || ''
    };

    try {
      const res = await window.callApi('savePosCashBookEntry', payload);
      if (res && res.success) {
        window.showToast('SUCCESS', 'POS Cash Book entry saved.');
        window.closeModal('pos-cashbook-modal');
        loadPosCashBook(1);
      } else {
        window.showToast('ERROR', res?.message || 'Failed to save entry.');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  async function deletePosCashBookEntry(uniqueId) {
    if (!confirm('Are you sure you want to delete this POS Cash Book entry?')) return;
    try {
      const res = await window.callApi('deletePosCashBookEntry', { uniqueId });
      if (res && res.success) {
        window.showToast('SUCCESS', res.message || 'Entry deleted.');
        loadPosCashBook(window.gPosCashBookPage);
      } else {
        window.showToast('ERROR', res?.message || 'Failed to delete entry.');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  async function exportPosCashBookCSV() {
    try {
      const res = await window.callApi('getPosCashBookData', { page: 1, limit: 5000, _t: Date.now() }, 'POST');
      const rows = res?.data || gPosCashBookData;
      if (!rows || rows.length === 0) return window.showToast('ERROR', 'No records to export.');

      const csvRows = ['NO,DATE,CATEGORY,DESCRIPTION,METHOD,DEBIT,CREDIT,BALANCE,REF,SURPLUS_DEFICIT'];
      rows.forEach((r, idx) => {
        csvRows.push([
          r.no || (idx + 1),
          safeCell(r.date),
          safeCell(r.category),
          safeCell(r.description),
          safeCell(r.method),
          r.debit || 0,
          r.credit || 0,
          r.balances || 0,
          safeCell(r.ref || r.vrNo),
          r.surplusDeficit || 0
        ].join(','));
      });

      exportCsvHelper(`POS_Cash_Book_${getTodayMMT()}.csv`, csvRows.join('\r\n'));
      window.showToast('SUCCESS', 'POS Cash Book CSV exported.');
    } catch (err) {
      window.showToast('ERROR', 'CSV Export failed: ' + err.message);
    }
  }

  // ============================================================================
  // 2. CATALOG PRELOAD & CACHE CONTROLLER (D1 QUOTA-SHIELD)
  // ============================================================================
  async function loadItemsCatalog(isManualRefresh) {
    if (navigator.onLine) {
      try {
        const res = await window.callApi('getPosItems', { onlyActive: true, _t: Date.now() }, 'POST');
        if (res && res.success) {
          window.gItemsCache = res.data || [];
          if (typeof window.dbSaveItems === 'function') await window.dbSaveItems(window.gItemsCache);
          if (isManualRefresh) {
            window.showToast('SUCCESS', `ပစ္စည်း (${window.gItemsCache.length}) မျိုး အသစ်ရယူပြီးပါပြီ။`);
          }
          return;
        }
      } catch (e) {
        console.warn('[Catalog] Online load failed, falling back to IndexedDB...');
      }
    }

    if (typeof window.dbGetAllItems === 'function') {
      window.gItemsCache = await window.dbGetAllItems();
    }
  }

  // ============================================================================
  // 3. REAL-TIME STOCK INVENTORY AUDITOR (PAGINATED 20 ROWS)
  // ============================================================================
  function onSearchStockDebounced() {
    clearTimeout(window.gStockSearchTimeout);
    window.gStockSearchTimeout = setTimeout(() => loadStockInventory(1), 250);
  }

  function changeStockPage(delta) {
    loadStockInventory((window.gStockPage || 1) + delta);
  }

  async function loadStockInventory(page = 1) {
    window.gStockPage = Math.max(1, page);
    const searchVal = document.getElementById('stock-search')?.value.trim() || '';
    const category = document.getElementById('stock-category-filter')?.value || '';
    const stockStatus = document.getElementById('stock-status-filter')?.value || 'all';

    try {
      const res = await window.callApi('getPosStockInventory', {
        searchVal,
        category,
        stockStatus,
        page: window.gStockPage,
        limit: window.gStockLimit,
        _t: Date.now()
      }, 'POST');

      if (res && res.success) {
        const items = res.data || [];
        const summary = res.summary || {};
        window.gStockInventoryData = items;
        window.gStockTotalRows = res.totalRows || 0;

        const setEl = (id, text) => {
          const el = document.getElementById(id);
          if (el) el.textContent = text;
        };

        setEl('stock-total-items', `${summary.totalItems || 0} မျိုး`);
        setEl('stock-total-qty', `${Number(summary.totalStockQty || 0).toLocaleString()} ခု`);
        setEl('stock-total-val', `${Number(summary.totalStockValue || 0).toLocaleString()} MMK`);
        setEl('stock-alert-count', `${(summary.outOfStockCount || 0) + (summary.lowStockCount || 0)} မျိုး`);

        const tbody = document.getElementById('stock-table-body');
        if (!tbody) return;

        if (items.length === 0) {
          tbody.innerHTML = `<tr><td colspan="9" class="text-center py-8 text-slate-400 font-bold">ရှာဖွေမှုနှင့် ကိုက်ညီသော ပစ္စည်း မရှိပါ။</td></tr>`;
        } else {
          const role = getRole();
          const canManageStock = role.includes('admin') || role.includes('owner');
          let html = '';

          items.forEach((item, idx) => {
            const displayNo = window.gStockTotalRows - ((window.gStockPage - 1) * window.gStockLimit + idx);

            let badgeHtml = '<span class="px-2 py-0.5 rounded text-[9px] font-black bg-emerald-500/20 text-emerald-500 border border-emerald-500/30">HEALTHY</span>';
            if (item.currentStock <= 0) {
              badgeHtml = '<span class="px-2 py-0.5 rounded text-[9px] font-black bg-rose-500/20 text-rose-500 border border-rose-500/30">OUT OF STOCK</span>';
            } else if (item.currentStock <= 10) {
              badgeHtml = '<span class="px-2 py-0.5 rounded text-[9px] font-black bg-amber-500/20 text-amber-500 border border-amber-500/30">LOW STOCK</span>';
            }

            const actionHtml = canManageStock
              ? `<button type="button" onclick="openQuickEditModal('${escAttr(item.barcode)}')" class="p-1.5 text-teal-500 hover:bg-teal-500/10 rounded-lg transition" title="Edit Price & Stock"><i class="fa-solid fa-pen-to-square"></i></button>`
              : '<span class="text-slate-400">-</span>';

            html += `
              <tr class="hover:bg-slate-500/10 text-xs border-b border-[var(--border-color)]">
                <td class="text-center font-mono py-2.5 px-3 text-slate-400">${displayNo}</td>
                <td class="font-mono text-slate-400 py-2.5 px-3 font-bold">${esc(item.barcode)}</td>
                <td class="font-bold py-2.5 px-3">${esc(item.itemName)}</td>
                <td class="text-slate-400 py-2.5 px-3">${esc(item.category)}</td>
                <td class="text-right font-mono text-slate-400 py-2.5 px-3">${Number(item.costPrice || 0).toLocaleString()}</td>
                <td class="text-right font-mono font-bold text-emerald-500 py-2.5 px-3">${Number(item.sellingPrice || 0).toLocaleString()} MMK</td>
                <td class="text-center font-mono font-black py-2.5 px-3 text-sm ${item.currentStock <= 0 ? 'text-rose-500' : (item.currentStock <= 10 ? 'text-amber-500' : '')}">${item.currentStock}</td>
                <td class="text-center py-2.5 px-3">${badgeHtml}</td>
                <td class="text-center py-2.5 px-3">${actionHtml}</td>
              </tr>
            `;
          });
          tbody.innerHTML = html;
        }

        const start = (window.gStockPage - 1) * window.gStockLimit + 1;
        const end = Math.min(start + window.gStockLimit - 1, window.gStockTotalRows);
        setEl('stock-pagination-info', window.gStockTotalRows === 0 ? 'Showing 0 entries' : `Showing ${start} to ${end} of ${window.gStockTotalRows} entries`);

        const prevBtn = document.getElementById('stock-btn-prev');
        const nextBtn = document.getElementById('stock-btn-next');
        if (prevBtn) prevBtn.disabled = (window.gStockPage <= 1);
        if (nextBtn) nextBtn.disabled = (end >= window.gStockTotalRows);
      }
    } catch (err) {
      console.error('[CanteenInventory] Stock Inventory Load Error:', err);
    }
  }

  async function exportStockInventoryCSV() {
    try {
      const res = await window.callApi('getPosStockInventory', { page: 1, limit: 1000, _t: Date.now() }, 'POST');
      const items = res?.data || window.gItemsCache;
      if (!items || items.length === 0) return window.showToast('ERROR', 'ထုတ်ယူရန် Stock စာရင်း မရှိပါ။');

      const csvRows = ['NO,BARCODE,ITEM_NAME,CATEGORY,COST_PRICE,SELLING_PRICE,CURRENT_STOCK,STOCK_VALUE,STATUS'];

      items.forEach((item, idx) => {
        let statusText = 'HEALTHY';
        if (item.currentStock <= 0) statusText = 'OUT OF STOCK';
        else if (item.currentStock <= 10) statusText = 'LOW STOCK';

        const sValue = item.stockValue !== undefined
          ? item.stockValue
          : (Number(item.costPrice || 0) * Math.max(0, Number(item.currentStock || 0) - Number(item.surplusStock || 0)));

        csvRows.push([
          idx + 1,
          safeCell(item.barcode),
          safeCell(item.itemName),
          safeCell(item.category),
          item.costPrice || 0,
          item.sellingPrice || 0,
          item.currentStock || 0,
          sValue,
          safeCell(statusText)
        ].join(','));
      });

      exportCsvHelper(`Canteen_Stock_Inventory_${getTodayMMT()}.csv`, csvRows.join('\r\n'));
      window.showToast('SUCCESS', 'Stock စာရင်း CSV ထုတ်ယူမှု အောင်မြင်ပါသည်။');
    } catch (err) {
      window.showToast('ERROR', 'CSV ထုတ်ယူရာတွင် အမှားဖြစ်ပေါ်ခဲ့သည်: ' + err.message);
    }
  }

  // ============================================================================
  // 4. QUICK STOCK & PRICE EDIT (ADMIN ONLY)
  // ============================================================================
  function openQuickEditModal(barcode) {
    const role = getRole();
    if (role === 'canteencashier' || role === 'cashier') {
      return window.showToast('ERROR', 'ငွေကိုင် (Cashier) အနေဖြင့် လက်ကျန်စာရင်းအား တိုက်ရိုက်ပြင်ဆင်ခွင့် မရှိပါ။ Admin ထံ တင်ပြပါ။');
    }

    const item = (window.gItemsCache || []).find((it) => it.barcode === barcode) ||
                 (window.gStockInventoryData || []).find((it) => it.barcode === barcode);
    if (!item) return;

    const setElText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const setElVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };

    setElText('qe-item-name', item.itemName);
    setElText('qe-barcode', item.barcode);
    setElVal('qe-stock', item.currentStock || 0);
    setElVal('qe-cost', item.costPrice || 0);
    setElVal('qe-price', item.sellingPrice || 0);

    document.getElementById('pos-quick-edit-modal')?.classList.remove('hidden');
  }

  async function submitQuickEdit() {
    const barcode = document.getElementById('qe-barcode')?.textContent.trim();
    const currentStock = parseFloat(document.getElementById('qe-stock')?.value || 0);
    const costPrice = parseFloat(document.getElementById('qe-cost')?.value || 0);
    const sellingPrice = parseFloat(document.getElementById('qe-price')?.value || 0);

    if (!barcode) return;
    try {
      const res = await window.callApi('updatePosItemQuick', { barcode, currentStock, costPrice, sellingPrice });
      if (res && res.success) {
        window.showToast('SUCCESS', 'ပစ္စည်းအချက်အလက် ပြင်ဆင်ပြီးပါပြီ။');
        window.closeModal('pos-quick-edit-modal');
        await Promise.all([loadStockInventory(window.gStockPage), loadItemsCatalog(false)]);
      } else {
        window.showToast('ERROR', res?.message || 'ပြင်ဆင်မှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  // ============================================================================
  // 5. PURCHASES AUDITOR WITH LIVE KPIS & QUICK DATE SHORTCUTS
  // ============================================================================
  function setFilterPurchasesToday() {
    const today = getTodayMMT();
    const dFrom = document.getElementById('pur-date-from');
    const dTo = document.getElementById('pur-date-to');
    if (dFrom) dFrom.value = today;
    if (dTo) dTo.value = today;
    loadPurchasesHistory(1);
  }

  function setFilterPurchasesThisMonth() {
    const today = getTodayMMT();
    const monthPrefix = today.slice(0, 7);
    const [y, m] = monthPrefix.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const dFrom = document.getElementById('pur-date-from');
    const dTo = document.getElementById('pur-date-to');
    if (dFrom) dFrom.value = `${monthPrefix}-01`;
    if (dTo) dTo.value = `${monthPrefix}-${String(lastDay).padStart(2, '0')}`;
    loadPurchasesHistory(1);
  }

  function onSearchPurchasesDebounced() {
    clearTimeout(window.gPurSearchTimeout);
    window.gPurSearchTimeout = setTimeout(() => loadPurchasesHistory(1), 250);
  }

  function clearPurchasesFilter() {
    ['pur-search', 'pur-supplier-filter', 'pur-date-from', 'pur-date-to'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    loadPurchasesHistory(1);
  }

  function changePurchasesPage(delta) {
    loadPurchasesHistory((window.gPurchasesPage || 1) + delta);
  }

  async function loadPurchasesHistory(page = 1) {
    window.gPurchasesPage = Math.max(1, page);
    const searchVal = document.getElementById('pur-search')?.value.trim() || '';
    const supplierId = document.getElementById('pur-supplier-filter')?.value || '';
    const dateFrom = document.getElementById('pur-date-from')?.value || '';
    const dateTo = document.getElementById('pur-date-to')?.value || '';

    try {
      const res = await window.callApi('getPosPurchasesHistory', {
        searchVal,
        supplierId,
        dateFrom,
        dateTo,
        page: window.gPurchasesPage,
        limit: window.gPurchasesLimit,
        _t: Date.now()
      }, 'POST');

      if (res && res.success) {
        const records = res.data || [];
        window.gPurchasesData = records;
        window.gPurchasesTotalRows = res.totalRows || 0;

        const setEl = (id, text) => {
          const el = document.getElementById(id);
          if (el) el.textContent = text;
        };

        setEl('pur-kpi-today', `${Number(res.todayPurchasesTotal || 0).toLocaleString()} MMK`);
        setEl('pur-kpi-month', `${Number(res.thisMonthPurchasesTotal || 0).toLocaleString()} MMK`);
        setEl('pur-kpi-all', `${Number(res.allTimePurchasesTotal || 0).toLocaleString()} MMK`);
        setEl('pur-kpi-stock-bal', `${Number(res.stocksBalanceTotal || 0).toLocaleString()} MMK`);

        const tbody = document.getElementById('pur-table-body');
        if (!tbody) return;

        if (records.length === 0) {
          tbody.innerHTML = `<tr><td colspan="18" class="text-center py-8 text-slate-500 font-bold">No purchase records found.</td></tr>`;
        } else {
          const role = getRole();
          const canManagePurchases = role.includes('admin') || role.includes('owner') || role.includes('finance');
          let html = '';

          records.forEach((r, idx) => {
            const displayNo = r.no || (window.gPurchasesTotalRows - ((window.gPurchasesPage - 1) * window.gPurchasesLimit + idx));

            const actionHtml = canManagePurchases ? `
              <div class="flex items-center justify-center gap-1.5">
                <button type="button" onclick="openEditPurchaseModal('${escAttr(r.id)}')" class="p-1 text-indigo-400 hover:text-indigo-300 transition" title="Edit">
                  <i class="fa-solid fa-pen-to-square"></i>
                </button>
                <button type="button" onclick="deletePurchaseEntry('${escAttr(r.id)}', '${escAttr(r.purchaseNo)}')" class="p-1 text-rose-400 hover:text-rose-300 transition" title="Delete">
                  <i class="fa-solid fa-trash"></i>
                </button>
              </div>
            ` : '<span class="text-slate-500">-</span>';

            html += `
              <tr class="hover:bg-slate-800/30 border-b border-[var(--border-color,#1e293b)]">
                <td class="text-center font-mono py-3 px-2 text-slate-400">${displayNo}</td>
                <td class="font-mono font-bold text-slate-300 py-3 px-2">${esc(r.barcode)}</td>
                <td class="py-3 px-2 text-slate-300">${esc(r.category || 'Snack')}</td>
                <td class="font-bold text-[var(--text-main)] py-3 px-2">${esc(r.itemName)}</td>
                <td class="py-3 px-2 font-bold ${r.method === 'Bank' ? 'text-amber-400' : 'text-emerald-400'}">${esc(r.method || 'Cash')}</td>
                <td class="text-right font-mono font-bold py-3 px-2">${Number(r.qty || 0).toLocaleString()}</td>
                <td class="text-right font-mono text-slate-300 py-3 px-2">${Number(r.costPrice || 0).toLocaleString()}</td>
                <td class="text-right font-mono font-bold text-amber-400 py-3 px-2">${Number(r.totalCost || 0).toLocaleString()}</td>
                <td class="text-right font-mono font-bold text-emerald-400 py-3 px-2">${Number(r.sellingPrice || 0).toLocaleString()}</td>
                <td class="text-right font-mono font-bold text-sky-400 py-3 px-2">${Number(r.wholesalePrice || 0).toLocaleString()}</td>
                <td class="py-3 px-2 text-slate-200">${esc(r.supplierName || '-')}</td>
                <td class="py-3 px-2 text-slate-300">${esc(r.shopName || '-')}</td>
                <td class="font-mono py-3 px-2 text-slate-400">${esc(r.supplierPhone || '-')}</td>
                <td class="py-3 px-2 text-slate-400 truncate max-w-[160px]" title="${escAttr(r.supplierAddress)}">${esc(r.supplierAddress || '-')}</td>
                <td class="font-mono py-3 px-2 text-slate-400">${esc(r.ref || '-')}</td>
                <td class="font-mono font-bold text-indigo-300 py-3 px-2">${esc(r.voucherNo || r.purchaseNo)}</td>
                <td class="py-3 px-2 text-slate-400 truncate max-w-[160px]" title="${escAttr(r.remark)}">${esc(r.remark || '-')}</td>
                <td class="text-center py-3 px-2 right-0 sticky bg-[var(--bg-sidebar,#0c1322)] border-l border-[var(--border-color,#1e293b)]">${actionHtml}</td>
              </tr>
            `;
          });
          tbody.innerHTML = html;
        }

        const start = (window.gPurchasesPage - 1) * window.gPurchasesLimit + 1;
        const end = Math.min(start + window.gPurchasesLimit - 1, window.gPurchasesTotalRows);
        setEl('pur-pagination-info', window.gPurchasesTotalRows === 0 ? 'Showing 0 entries' : `Showing ${start} to ${end} of ${window.gPurchasesTotalRows} entries`);

        const prevBtn = document.getElementById('pur-btn-prev');
        const nextBtn = document.getElementById('pur-btn-next');
        if (prevBtn) prevBtn.disabled = (window.gPurchasesPage <= 1);
        if (nextBtn) nextBtn.disabled = (end >= window.gPurchasesTotalRows);
      }
    } catch (err) {
      console.error('[CanteenInventory] Purchases History Load Error:', err);
    }
  }

  // ============================================================================
  // 6. MULTI-ITEM VOUCHER & SINGLE-ITEM PURCHASE CONTROLLERS
  // ============================================================================
  function triggerSmartPriceCalc() {
    const cost = parseFloat(document.getElementById('m-cost-price')?.value || 0);
    const markupInput = document.getElementById('m-markup-percent');
    const markup = parseFloat(markupInput?.value !== undefined && markupInput.value !== '' ? markupInput.value : 8);

    if (cost <= 0) {
      const elSug = document.getElementById('m-suggested-price');
      if (elSug) elSug.textContent = '0 MMK';
      return;
    }

    const rounded = Math.ceil((cost * (1 + markup / 100)) / 50) * 50;
    const elSug = document.getElementById('m-suggested-price');
    if (elSug) elSug.textContent = `${rounded.toLocaleString()} MMK`;

    const sellingInput = document.getElementById('m-selling-price');
    if (sellingInput) sellingInput.value = rounded;
  }

  function openItemModal() {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('m-pur-date', getTodayMMT());
    setVal('m-pur-method', 'Cash');
    setVal('m-pur-ref', '');
    setVal('m-sup-name', '');
    setVal('m-shop-name', '');
    setVal('m-sup-phone', '');
    setVal('m-sup-address', '');
    setVal('m-pur-remark', '');
    setVal('m-pur-calc-total', '0');
    setVal('m-pur-voucher-amt', '');
    setVal('m-pur-diff', '0');

    const tbody = document.getElementById('m-pur-items-tbody');
    if (tbody) tbody.innerHTML = '';
    gPurModalRowIndex = 0;
    addPurchaseItemRow();
    loadSuppliersList();

    // Open cleaned Multi-Item Purchase Voucher Modal (fallback to pos-item-modal if legacy)
    const voucherModal = document.getElementById('pos-purchase-voucher-modal') || document.getElementById('pos-item-modal');
    if (voucherModal) voucherModal.classList.remove('hidden');
  }

  function onSelectPurchaseSupplier() {
    const supId = document.getElementById('m-supplier-id')?.value;
    const sup = (window.gSuppliersCache || []).find((s) => String(s.id) === String(supId));
    if (sup) {
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setVal('m-sup-name', sup.contactPerson || sup.supplierName || '');
      setVal('m-shop-name', sup.shopName || sup.supplierName || '');
      setVal('m-sup-phone', sup.phoneNo || '');
      setVal('m-sup-address', sup.address || '');
    }
  }

  function addPurchaseItemRow() {
    const tbody = document.getElementById('m-pur-items-tbody');
    if (!tbody) return;
    gPurModalRowIndex++;
    const idx = gPurModalRowIndex;

    const tr = document.createElement('tr');
    tr.id = `pur-row-${idx}`;
    tr.className = 'hover:bg-slate-800/30 text-xs';
    tr.innerHTML = `
      <td class="p-2 text-center font-mono text-slate-400">${tbody.children.length + 1}</td>
      <td class="p-2"><input type="text" id="pr-bar-${idx}" required placeholder="Barcode" oninput="onPurRowBarcode(${idx})" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 font-mono text-white"></td>
      <td class="p-2">
        <select id="pr-cat-${idx}" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-white">
          <option value="Snack">Snack</option>
          <option value="Drink">Drink</option>
          <option value="Meal">Meal</option>
          <option value="Stationery">Stationery</option>
        </select>
      </td>
      <td class="p-2"><input type="text" id="pr-name-${idx}" required placeholder="Item Name" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-white"></td>
      <td class="p-2"><input type="number" id="pr-qty-${idx}" min="1" step="any" value="1" required oninput="onPurRowCalc(${idx})" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-right font-mono text-white"></td>
      <td class="p-2"><input type="number" id="pr-cost-${idx}" min="0" step="any" value="0" required oninput="onPurRowCalc(${idx})" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-right font-mono text-white"></td>
      <td class="p-2"><input type="text" id="pr-amt-${idx}" readonly value="0" class="w-full bg-[#080e1c] border border-slate-800 rounded p-1.5 text-right font-mono font-bold text-amber-400"></td>
      <td class="p-2"><input type="number" id="pr-rmk-${idx}" min="0" step="any" value="8" oninput="onPurRowCalc(${idx})" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-center font-mono text-emerald-400"></td>
      <td class="p-2"><input type="number" id="pr-rpr-${idx}" min="0" step="any" value="0" required class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-emerald-500/40 rounded p-1.5 text-right font-mono font-bold text-emerald-400"></td>
      <td class="p-2"><input type="number" id="pr-wmk-${idx}" min="0" step="any" value="5" oninput="onPurRowCalc(${idx})" class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-slate-700 rounded p-1.5 text-center font-mono text-sky-400"></td>
      <td class="p-2"><input type="number" id="pr-wpr-${idx}" min="0" step="any" value="0" required class="w-full bg-[var(--bg-card-inner,#0f172a)] border border-sky-500/40 rounded p-1.5 text-right font-mono font-bold text-sky-400"></td>
      <td class="p-2 text-center">
        <button type="button" onclick="removePurchaseItemRow(${idx})" class="text-rose-400 hover:text-rose-300 p-1"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    `;
    tbody.appendChild(tr);
  }

  function removePurchaseItemRow(idx) {
    const tbody = document.getElementById('m-pur-items-tbody');
    if (tbody && tbody.children.length > 1) {
      document.getElementById(`pur-row-${idx}`)?.remove();
      calcPurchaseVoucherTotals();
    }
  }

  function onPurRowBarcode(idx) {
    const bCode = document.getElementById(`pr-bar-${idx}`)?.value.trim();
    const existing = (window.gItemsCache || []).find((it) => it.barcode === bCode);
    if (existing) {
      document.getElementById(`pr-name-${idx}`).value = existing.itemName || '';
      document.getElementById(`pr-cat-${idx}`).value = existing.category || 'Snack';
      document.getElementById(`pr-cost-${idx}`).value = existing.costPrice || 0;
      onPurRowCalc(idx);
    }
  }

  function onPurRowCalc(idx) {
    const qty = Math.max(0, parseFloat(document.getElementById(`pr-qty-${idx}`)?.value || 0));
    const cost = Math.max(0, parseFloat(document.getElementById(`pr-cost-${idx}`)?.value || 0));
    const rMarkup = Math.max(0, parseFloat(document.getElementById(`pr-rmk-${idx}`)?.value || 0));
    const wMarkup = Math.max(0, parseFloat(document.getElementById(`pr-wmk-${idx}`)?.value || 0));

    const amt = Math.round(qty * cost * 100) / 100;
    document.getElementById(`pr-amt-${idx}`).value = amt;

    if (cost > 0) {
      document.getElementById(`pr-rpr-${idx}`).value = Math.ceil((cost * (1 + rMarkup / 100)) / 50) * 50;
      document.getElementById(`pr-wpr-${idx}`).value = Math.ceil((cost * (1 + wMarkup / 100)) / 50) * 50;
    }
    calcPurchaseVoucherTotals();
  }

  function calcPurchaseVoucherTotals() {
    const tbody = document.getElementById('m-pur-items-tbody');
    let calcTotal = 0;
    if (tbody) {
      Array.from(tbody.children).forEach((tr) => {
        const idx = tr.id.replace('pur-row-', '');
        calcTotal += parseFloat(document.getElementById(`pr-amt-${idx}`)?.value || 0);
      });
    }
    calcTotal = Math.round(calcTotal * 100) / 100;
    const calcEl = document.getElementById('m-pur-calc-total');
    if (calcEl) calcEl.value = calcTotal.toLocaleString();

    const voucherInput = document.getElementById('m-pur-voucher-amt');
    const voucherAmt = voucherInput && voucherInput.value !== '' ? parseFloat(voucherInput.value) : calcTotal;
    const diff = Math.round((calcTotal - voucherAmt) * 100) / 100;

    const diffEl = document.getElementById('m-pur-diff');
    if (diffEl) diffEl.value = (diff > 0 ? `+${diff}` : diff);
  }

  function lookupExistingBarcode() {
    const bCode = document.getElementById('m-barcode')?.value.trim();
    if (!bCode) return;

    const existing = (window.gItemsCache || []).find((it) => it.barcode === bCode);
    if (existing) {
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setVal('m-item-name', existing.itemName);
      setVal('m-category', existing.category || 'Snack');
      setVal('m-cost-price', existing.costPrice);
      setVal('m-markup-percent', existing.markupPercent !== undefined ? existing.markupPercent : 8);
      triggerSmartPriceCalc();
    }
  }

  async function submitPosPurchaseVoucher(e) {
    if (e && e.preventDefault) e.preventDefault();

    // Support Single-Item Modal fallback if submitted from #pos-item-modal
    if (e && e.target && e.target.closest('#pos-item-modal')) {
      return submitSinglePosPurchase(e);
    }

    const tbody = document.getElementById('m-pur-items-tbody');
    if (!tbody || tbody.children.length === 0) {
      return window.showToast('ERROR', 'Please add at least 1 item row.');
    }

    const items = [];
    let calcTotal = 0;

    Array.from(tbody.children).forEach((tr) => {
      const idx = tr.id.replace('pur-row-', '');
      const barcode = document.getElementById(`pr-bar-${idx}`)?.value.trim() || '';
      const category = document.getElementById(`pr-cat-${idx}`)?.value || 'Snack';
      const itemName = document.getElementById(`pr-name-${idx}`)?.value.trim() || '';
      const qty = parseFloat(document.getElementById(`pr-qty-${idx}`)?.value || 0);
      const costPrice = parseFloat(document.getElementById(`pr-cost-${idx}`)?.value || 0);
      const markupPercent = parseFloat(document.getElementById(`pr-rmk-${idx}`)?.value || 8);
      const sellingPrice = parseFloat(document.getElementById(`pr-rpr-${idx}`)?.value || 0);
      const wholesaleMarkup = parseFloat(document.getElementById(`pr-wmk-${idx}`)?.value || 5);
      const wholesalePrice = parseFloat(document.getElementById(`pr-wpr-${idx}`)?.value || 0);

      if (barcode && itemName && qty > 0 && costPrice > 0) {
        calcTotal += (qty * costPrice);
        items.push({ barcode, category, itemName, qty, costPrice, markupPercent, sellingPrice, wholesaleMarkup, wholesalePrice });
      }
    });

    if (items.length === 0) {
      return window.showToast('ERROR', 'Please enter valid Barcode, Item Name, Qty (>0), and Buy Price (>0).');
    }

    calcTotal = Math.round(calcTotal * 100) / 100;
    const voucherAmtInput = document.getElementById('m-pur-voucher-amt')?.value;
    const voucherAmount = (voucherAmtInput !== undefined && voucherAmtInput !== '') ? parseFloat(voucherAmtInput) : calcTotal;
    const surplusDeficit = Math.round((calcTotal - voucherAmount) * 100) / 100;

    const payload = {
      date: document.getElementById('m-pur-date')?.value || getTodayMMT(),
      method: document.getElementById('m-pur-method')?.value || 'Cash',
      ref: document.getElementById('m-pur-ref')?.value.trim() || '',
      supplierId: parseInt(document.getElementById('m-supplier-id')?.value, 10) || null,
      supplierName: document.getElementById('m-sup-name')?.value.trim() || '',
      shopName: document.getElementById('m-shop-name')?.value.trim() || '',
      phoneNo: document.getElementById('m-sup-phone')?.value.trim() || '',
      address: document.getElementById('m-sup-address')?.value.trim() || '',
      remark: document.getElementById('m-pur-remark')?.value.trim() || '',
      voucherAmount,
      surplusDeficit,
      items
    };

    try {
      const res = await window.callApi('savePosPurchase', payload);
      if (res && res.success) {
        window.showToast('SUCCESS', res.message || `Voucher (${res.voucherNo}) saved & posted to POS Cash Book.`);
        window.closeModal('pos-purchase-voucher-modal');
        window.closeModal('pos-item-modal');
        await Promise.all([
          loadItemsCatalog(false),
          loadPurchasesHistory(1),
          loadStockInventory(1),
          loadPosCashBook(1),
          typeof window.loadCanteenDashboard === 'function' ? window.loadCanteenDashboard() : Promise.resolve()
        ]);
      } else {
        window.showToast('ERROR', res?.message || 'Failed to save purchase voucher.');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  async function submitSinglePosPurchase(e) {
    if (e && e.preventDefault) e.preventDefault();
    const barcode = document.getElementById('m-barcode')?.value.trim() || '';
    const category = document.getElementById('m-category')?.value || 'Snack';
    const itemName = document.getElementById('m-item-name')?.value.trim() || '';
    const qty = parseFloat(document.getElementById('m-qty')?.value || 1);
    const costPrice = parseFloat(document.getElementById('m-cost-price')?.value || 0);
    const markupPercent = parseFloat(document.getElementById('m-markup-percent')?.value || 8);
    const sellingPrice = parseFloat(document.getElementById('m-selling-price')?.value || 0);

    if (!barcode || !itemName || qty <= 0 || costPrice <= 0) {
      return window.showToast('ERROR', 'Please enter valid item details.');
    }

    const totalAmt = Math.round(qty * costPrice * 100) / 100;
    const payload = {
      date: getTodayMMT(),
      method: 'Cash',
      voucherAmount: totalAmt,
      surplusDeficit: 0,
      items: [{ barcode, category, itemName, qty, costPrice, markupPercent, sellingPrice, wholesaleMarkup: markupPercent, wholesalePrice: sellingPrice }]
    };

    try {
      const res = await window.callApi('savePosPurchase', payload);
      if (res && res.success) {
        window.showToast('SUCCESS', res.message || 'Purchase saved.');
        window.closeModal('pos-item-modal');
        await Promise.all([loadItemsCatalog(false), loadPurchasesHistory(1), loadStockInventory(1)]);
      } else {
        window.showToast('ERROR', res?.message || 'Failed to save purchase.');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  // ============================================================================
  // 7. EDIT / DELETE PURCHASE ENTRY
  // ============================================================================
  function openEditPurchaseModal(id) {
    const role = getRole();
    if (role === 'canteencashier' || role === 'cashier') {
      return window.showToast('ERROR', 'ငွေကိုင် (Cashier) အနေဖြင့် အဝယ်စာရင်းဟောင်းများအား ပြင်ဆင်ခွင့် မရှိပါ။ Admin ထံ တင်ပြပါ။');
    }

    const item = (window.gPurchasesData || []).find((p) => String(p.id) === String(id));
    if (!item) return window.showToast('ERROR', 'အဝယ်စာရင်း အချက်အလက် မတွေ့ပါ။');

    const setElVal = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v; };
    const setElText = (elId, v) => { const el = document.getElementById(elId); if (el) el.textContent = v; };

    setElVal('edit-pur-id', item.id);
    setElText('edit-pur-no', item.purchaseNo);
    setElText('edit-pur-item-name', `${item.itemName} (${item.barcode})`);
    setElVal('edit-pur-date', item.date);
    setElVal('edit-pur-supplier', item.supplierId || '');
    setElVal('edit-pur-qty', item.qty);
    setElVal('edit-pur-cost', item.costPrice);
    setElVal('edit-pur-markup', item.markupPercent !== undefined ? item.markupPercent : 8);
    setElVal('edit-pur-selling', item.sellingPrice);
    setElVal('edit-pur-remark', item.remark || '');

    document.getElementById('pos-edit-purchase-modal')?.classList.remove('hidden');
  }

  function triggerEditPurSmartPriceCalc() {
    const cost = parseFloat(document.getElementById('edit-pur-cost')?.value || 0);
    const markupInput = document.getElementById('edit-pur-markup');
    const markup = parseFloat(markupInput?.value !== undefined && markupInput.value !== '' ? markupInput.value : 8);

    if (cost <= 0) return;
    const rounded = Math.ceil((cost * (1 + markup / 100)) / 50) * 50;
    const sellingInput = document.getElementById('edit-pur-selling');
    if (sellingInput) sellingInput.value = rounded;
  }

  async function submitEditPurchase(e) {
    if (e && e.preventDefault) e.preventDefault();

    const id = parseInt(document.getElementById('edit-pur-id')?.value, 10);
    const purchaseNo = document.getElementById('edit-pur-no')?.textContent.trim();
    const date = document.getElementById('edit-pur-date')?.value;
    const supplierId = parseInt(document.getElementById('edit-pur-supplier')?.value, 10) || null;
    const qty = parseFloat(document.getElementById('edit-pur-qty')?.value || 1);
    const costPrice = parseFloat(document.getElementById('edit-pur-cost')?.value || 0);
    const markupInput = document.getElementById('edit-pur-markup');
    const markupPercent = parseFloat(markupInput?.value !== undefined && markupInput.value !== '' ? markupInput.value : 8);
    const sellingPrice = parseFloat(document.getElementById('edit-pur-selling')?.value || 0);
    const remark = document.getElementById('edit-pur-remark')?.value.trim();

    try {
      const res = await window.callApi('updatePosPurchase', { id, purchaseNo, date, supplierId, qty, costPrice, markupPercent, sellingPrice, remark });
      if (res && res.success) {
        window.showToast('SUCCESS', res.message || 'အဝယ်စာရင်း ပြင်ဆင်ပြီးပါပြီ။');
        window.closeModal('pos-edit-purchase-modal');
        await Promise.all([loadPurchasesHistory(window.gPurchasesPage), loadItemsCatalog(false), loadStockInventory(window.gStockPage)]);
      } else {
        window.showToast('ERROR', res?.message || 'ပြင်ဆင်မှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  async function deletePurchaseEntry(id, purchaseNo) {
    const role = getRole();
    if (role === 'canteencashier' || role === 'cashier') {
      return window.showToast('ERROR', 'ငွေကိုင် (Cashier) အနေဖြင့် အဝယ်စာရင်းဟောင်းများအား ဖျက်သိမ်းခွင့် မရှိပါ။ Admin ထံ တင်ပြပါ။');
    }

    if (!confirm(`အဝယ်ဘောက်ချာ (${purchaseNo}) အား ဖျက်သိမ်းမည်မှာ သေချာပါသလား?\n\nသတိပြုရန်: စတော့လက်ကျန်ထဲမှ ဝယ်ယူထားသော အရေအတွက်ကို အလိုအလျောက် ပြန်လည်နုတ်ယူပါမည်။`)) {
      return;
    }

    try {
      const res = await window.callApi('deletePosPurchase', { id: parseInt(id, 10), purchaseNo });
      if (res && res.success) {
        window.showToast('SUCCESS', res.message || 'အဝယ်စာရင်း ဖျက်သိမ်းပြီးပါပြီ။');
        await Promise.all([loadPurchasesHistory(window.gPurchasesPage), loadItemsCatalog(false), loadStockInventory(window.gStockPage)]);
      } else {
        window.showToast('ERROR', res?.message || 'ဖျက်သိမ်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  async function exportPurchasesCSV() {
    try {
      const res = await window.callApi('getPosPurchasesHistory', { page: 1, limit: 5000, _t: Date.now() }, 'POST');
      const rows = res?.data || window.gPurchasesData;
      if (!rows || rows.length === 0) return window.showToast('ERROR', 'No purchase records to export.');

      const csvRows = ['NO,BARCODE,CATEGORY,ITEM_NAME,METHOD,QTY,PRICE,AMOUNT,RETAIL_PRICE,WHOLESALE_PRICE,SUPPLIER_NAME,SHOP_NAME,PH_NO,ADDRESS,REF,VOUCHER_NO,REMARK'];
      rows.forEach((r, idx) => {
        csvRows.push([
          r.no || (idx + 1),
          safeCell(r.barcode),
          safeCell(r.category),
          safeCell(r.itemName),
          safeCell(r.method),
          r.qty || 0,
          r.costPrice || 0,
          r.totalCost || 0,
          r.sellingPrice || 0,
          r.wholesalePrice || 0,
          safeCell(r.supplierName),
          safeCell(r.shopName),
          safeCell(r.supplierPhone),
          safeCell(r.supplierAddress),
          safeCell(r.ref),
          safeCell(r.voucherNo),
          safeCell(r.remark)
        ].join(','));
      });

      exportCsvHelper(`POS_Purchases_${getTodayMMT()}.csv`, csvRows.join('\r\n'));
      window.showToast('SUCCESS', 'Purchases CSV exported.');
    } catch (err) {
      window.showToast('ERROR', 'CSV Export failed: ' + err.message);
    }
  }

  // ============================================================================
  // 8. SUPPLIERS MASTER CONTROLLER
  // ============================================================================
  async function loadSuppliersList() {
    try {
      const res = await window.callApi('getPosSuppliers', { _t: Date.now() }, 'POST');
      if (res && res.success) {
        window.gSuppliersCache = res.data || [];
        const options = window.gSuppliersCache
          .map((s) => `<option value="${s.id}">${esc(s.supplierName)}${s.phoneNo ? ' (' + esc(s.phoneNo) + ')' : ''}</option>`)
          .join('');

        const filterSelect = document.getElementById('pur-supplier-filter');
        if (filterSelect) filterSelect.innerHTML = '<option value="">All Suppliers (ကုန်သည်အားလုံး)</option>' + options;

        document.querySelectorAll('#m-supplier-id').forEach((sel) => {
          sel.innerHTML = '<option value="">-- ရွေးချယ်ပါ (အထွေထွေ) --</option>' + options;
        });

        const editPurSupplier = document.getElementById('edit-pur-supplier');
        if (editPurSupplier) editPurSupplier.innerHTML = '<option value="">-- ရွေးချယ်ပါ (အထွေထွေ) --</option>' + options;
      }
    } catch (e) {
      console.warn('[Suppliers] Failed to load suppliers list:', e.message);
    }
  }

  function openSupplierModal() {
    ['sup-name', 'sup-contact', 'sup-phone', 'sup-address'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    document.getElementById('pos-supplier-modal')?.classList.remove('hidden');
  }

  async function submitNewSupplier() {
    const name = document.getElementById('sup-name')?.value.trim();
    const contactPerson = document.getElementById('sup-contact')?.value.trim();
    const phoneNo = document.getElementById('sup-phone')?.value.trim();
    const address = document.getElementById('sup-address')?.value.trim();

    if (!name) return window.showToast('ERROR', 'ကုန်သည်အမည် ထည့်သွင်းပါ။');

    try {
      const res = await window.callApi('savePosSupplier', { supplierName: name, contactPerson, phoneNo, address });
      if (res && res.success) {
        window.showToast('SUCCESS', 'ကုန်သည်အသစ် ထည့်သွင်းပြီးပါပြီ။');
        window.closeModal('pos-supplier-modal');
        await loadSuppliersList();
      } else {
        window.showToast('ERROR', res?.message || 'မအောင်မြင်ပါ။');
      }
    } catch (err) {
      window.showToast('ERROR', err.message);
    }
  }

  // ============================================================================
  // 9. WINDOW GLOBAL EXPORTS
  // ============================================================================
  window.loadPosCashBook = loadPosCashBook;
  window.onSearchPosCashBookDebounced = onSearchPosCashBookDebounced;
  window.clearPosCashBookFilter = clearPosCashBookFilter;
  window.changePosCashBookPage = changePosCashBookPage;
  window.openPosCashBookModal = openPosCashBookModal;
  window.submitPosCashBookForm = submitPosCashBookForm;
  window.deletePosCashBookEntry = deletePosCashBookEntry;
  window.exportPosCashBookCSV = exportPosCashBookCSV;

  window.loadItemsCatalog = loadItemsCatalog;
  window.loadStockInventory = loadStockInventory;
  window.onSearchStockDebounced = onSearchStockDebounced;
  window.changeStockPage = changeStockPage;
  window.exportStockInventoryCSV = exportStockInventoryCSV;
  window.openQuickEditModal = openQuickEditModal;
  window.submitQuickEdit = submitQuickEdit;

  window.setFilterPurchasesToday = setFilterPurchasesToday;
  window.setFilterPurchasesThisMonth = setFilterPurchasesThisMonth;
  window.loadPurchasesHistory = loadPurchasesHistory;
  window.onSearchPurchasesDebounced = onSearchPurchasesDebounced;
  window.clearPurchasesFilter = clearPurchasesFilter;
  window.changePurchasesPage = changePurchasesPage;

  window.triggerSmartPriceCalc = triggerSmartPriceCalc;
  window.openItemModal = openItemModal;
  window.onSelectPurchaseSupplier = onSelectPurchaseSupplier;
  window.addPurchaseItemRow = addPurchaseItemRow;
  window.removePurchaseItemRow = removePurchaseItemRow;
  window.onPurRowBarcode = onPurRowBarcode;
  window.onPurRowCalc = onPurRowCalc;
  window.calcPurchaseVoucherTotals = calcPurchaseVoucherTotals;
  window.lookupExistingBarcode = lookupExistingBarcode;
  window.submitPosPurchaseVoucher = submitPosPurchaseVoucher;
  window.submitPosPurchase = submitPosPurchaseVoucher;

  window.openEditPurchaseModal = openEditPurchaseModal;
  window.triggerEditPurSmartPriceCalc = triggerEditPurSmartPriceCalc;
  window.submitEditPurchase = submitEditPurchase;
  window.deletePurchaseEntry = deletePurchaseEntry;
  window.exportPurchasesCSV = exportPurchasesCSV;

  window.loadSuppliersList = loadSuppliersList;
  window.openSupplierModal = openSupplierModal;
  window.submitNewSupplier = submitNewSupplier;

})(window);