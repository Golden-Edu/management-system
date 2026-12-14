/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — CATALOG MODULE (Uniform Ledger + Promotion Rates)
 * File: frontend/js/modules/catalog.js
 *
 * Works with: views/uniform.html, views/promotion.html
 * Backend actions: getUniformData, saveUniformEntry, updateUniformEntry,
 *                  deleteUniformEntry, getPromotionData, savePromotionEntry,
 *                  updatePromotionEntry, deletePromotionEntry
 *
 * The views call global functions from inline handlers (loadUniformData,
 * openAddModalUniform, savePromotionForm ...). They are defined at the bottom.
 * ==============================================================================
 */
(function (window) {
  'use strict';

  const Utils = window.Utils || {};

  /* ------------------------------ helpers ---------------------------------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => {
    const v = String(s === null || s === undefined ? '' : s);
    if (Utils.escapeHtml) return Utils.escapeHtml(v);
    return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const fmt = (v) => {
    const n = num(v);
    if (!Utils.formatMoney) return n.toLocaleString();
    return Number.isInteger(n) ? Utils.formatMoney(n, 0) : Utils.formatMoney(n, 2);
  };
  const toast = (type, msg) => { if (typeof window.showToast === 'function') window.showToast(type, msg); };
  const loading = (on) => { if (typeof window.toggleLoading === 'function') window.toggleLoading(on); };
  const setText = (id, t) => { const el = $(id); if (el) el.textContent = t; };
  const setVal = (id, v) => { const el = $(id); if (el) el.value = v === null || v === undefined ? '' : v; };
  const getVal = (id) => { const el = $(id); return el ? String(el.value).trim() : ''; };
  const openModal = (id) => { const el = $(id); if (el) el.classList.remove('hidden'); };
  const closeModal = (id) => { const el = $(id); if (el) el.classList.add('hidden'); };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const csvCell = (v) => (Utils.safeCsvCell ? Utils.safeCsvCell(v) : `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`);
  const currentFy = () => (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '');
  const fiscalYears = () => (typeof window.getDynamicFiscalYears === 'function'
    ? window.getDynamicFiscalYears()
    : (Utils.getDynamicFiscalYears ? Utils.getDynamicFiscalYears() : ['2025-2026', '2026-2027', '2027-2028']));

  function cfgList(key, fallback) {
    const c = window.CONFIG && window.CONFIG.student && window.CONFIG.student[key];
    return Array.isArray(c) && c.length ? c : fallback;
  }

  function fillSelect(id, values, selected, withAll) {
    const el = $(id);
    if (!el) return;
    const opts = (withAll ? [['', 'All']] : []).concat(values.map((v) => [v, v]));
    if (selected && !opts.some((o) => o[0] === selected)) opts.push([selected, selected]);
    el.innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    el.value = selected || (withAll ? '' : (opts[0] ? opts[0][0] : ''));
  }

  function setPager(prefix, infoId, state) {
    const total = state.totalRows;
    const from = total === 0 ? 0 : (state.page - 1) * state.limit + 1;
    const to = Math.min(total, state.page * state.limit);
    const info = $(infoId);
    if (info) {
      info.innerHTML = `Showing <span class="text-indigo-400 font-extrabold">${from}</span> - <span class="text-indigo-400 font-extrabold">${to}</span> of <span class="text-indigo-400 font-extrabold">${total}</span>`;
    }
    const pages = Math.max(1, Math.ceil(total / state.limit));
    const prev = $(`${prefix}-btn-prev`), next = $(`${prefix}-btn-next`);
    if (prev) { prev.disabled = state.page <= 1; prev.classList.toggle('opacity-40', prev.disabled); }
    if (next) { next.disabled = state.page >= pages; next.classList.toggle('opacity-40', next.disabled); }
  }

  const ACTION_BTNS = (idx) => `
    <button type="button" data-act="edit" data-idx="${idx}" class="px-2 py-1 rounded-md text-[11px] font-bold bg-indigo-500/10 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/20 mr-1" title="Edit"><i class="fa-solid fa-pen-to-square"></i></button>
    <button type="button" data-act="delete" data-idx="${idx}" class="px-2 py-1 rounded-md text-[11px] font-bold bg-rose-500/10 text-rose-300 border border-rose-500/30 hover:bg-rose-500/20" title="Delete"><i class="fa-solid fa-trash"></i></button>`;

  /* ==========================================================================
   * 1. UNIFORM LEDGER
   * ========================================================================== */
  const Uniform = {
    state: { page: 1, limit: 20, totalRows: 0, search: '', rows: [] },

    init: async function () {
      this.state.page = 1;
      this.state.search = '';
      const tbody = $('uniform-table-body');
      if (tbody) {
        tbody.addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-act]');
          if (!btn) return;
          const row = this.state.rows[Number(btn.getAttribute('data-idx'))];
          if (!row) return;
          if (btn.getAttribute('data-act') === 'edit') this.openModal(row);
          else this.deleteRecord(row);
        });
      }
      await this.load(true);
    },

    load: async function (useCache) {
      const tbody = $('uniform-table-body');
      if (tbody) tbody.innerHTML = '<tr><td colspan="14" class="text-center py-8 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading...</td></tr>';
      try {
        const res = await window.callApi('getUniformData', {
          page: this.state.page, limit: this.state.limit, searchVal: this.state.search, forceRefresh: useCache !== true
        }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Uniform data ရယူ၍ မရပါ');
        this.state.rows = res.data || [];
        this.state.totalRows = num(res.totalRows);
        this.renderTable();
        const st = res.stats || {};
        setText('uni-selling-unit', fmt(st.sellingUnit));
        setText('uni-current-qty', fmt(st.currentQty));
        setText('uni-stock-value', fmt(st.totalStockValue));
        setText('uni-total-products', fmt(st.totalProduct));
        setPager('uni', 'uni-pagination-info', this.state);
      } catch (err) {
        console.error('[Catalog:Uniform] load error:', err);
        if (tbody) tbody.innerHTML = `<tr><td colspan="14" class="text-center py-6 text-rose-400 text-xs">Error: ${esc(err.message)}</td></tr>`;
        toast('ERROR', 'Uniform Ledger Error: ' + err.message);
      }
    },

    renderTable: function () {
      const tbody = $('uniform-table-body');
      if (!tbody) return;
      const offset = (this.state.page - 1) * this.state.limit;
      if (!this.state.rows.length) {
        tbody.innerHTML = '<tr><td colspan="14" class="text-center py-8 text-slate-500 text-xs">မှတ်တမ်း မရှိပါ။</td></tr>';
        return;
      }
      const td = 'px-3 py-2 text-xs whitespace-nowrap';
      tbody.innerHTML = this.state.rows.map((r, i) => `
        <tr class="border-t border-slate-800/70 hover:bg-slate-800/30">
          <td class="${td} text-center text-slate-500">${offset + i + 1}</td>
          <td class="${td} font-mono text-slate-400">${esc(r.product_id)}</td>
          <td class="${td} font-bold text-slate-100">${esc(r.product_name)}</td>
          <td class="${td} text-slate-300">${esc(r.type)}</td>
          <td class="${td} text-slate-300">${esc(r.size)}</td>
          <td class="${td} text-right font-mono">${fmt(r.opening_stock)}</td>
          <td class="${td} text-right font-mono text-rose-300">${fmt(r.unit_price)}</td>
          <td class="${td} text-right font-mono">${fmt(r.total_amount)}</td>
          <td class="${td} text-right font-mono text-emerald-300">${fmt(r.selling_price)}</td>
          <td class="${td} text-right font-mono">${fmt(r.profit_amount)}</td>
          <td class="${td} text-right font-mono">${fmt(r.selling_unit)}</td>
          <td class="${td} text-right font-mono font-bold text-sky-300">${fmt(r.current_qty)}</td>
          <td class="${td} text-right font-mono">${fmt(r.total_stock_value)}</td>
          <td class="${td} text-center">${ACTION_BTNS(i)}</td>
        </tr>`).join('');
    },

    openModal: function (row) {
      const isEdit = !!row;
      setText('uni-form-title', isEdit ? 'Edit Uniform Product' : 'Add Uniform Product');
      const nameSel = $('uni-name'), typeSel = $('uni-type');
      [[nameSel, row && row.product_name], [typeSel, row && row.type]].forEach(([sel, val]) => {
        if (sel && val && !Array.from(sel.options).some((o) => o.value === val)) {
          sel.add(new Option(val, val));
        }
      });
      setVal('uni-uniqueId', isEdit ? (row.uniqueid || '') : '');
      this.editingId = isEdit ? row.id : null;
      setVal('uni-pid', isEdit ? row.product_id : 'Auto (သိမ်းလျှင် ထုတ်ပေးမည်)');
      setVal('uni-name', isEdit ? row.product_name : (nameSel && nameSel.options[0] ? nameSel.options[0].value : ''));
      setVal('uni-type', isEdit ? row.type : (typeSel && typeSel.options[0] ? typeSel.options[0].value : ''));
      setVal('uni-size', isEdit ? row.size : '');
      setVal('uni-stock', isEdit ? num(row.opening_stock) : 0);
      setVal('uni-price', isEdit ? num(row.unit_price) : 0);
      setVal('uni-sellprice', isEdit ? num(row.selling_price) : 0);
      openModal('uniform-modal');
    },

    save: async function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      const uniqueId = getVal('uni-uniqueId');
      const isEdit = !!uniqueId || !!this.editingId;
      const payload = {
        productName: getVal('uni-name'),
        type: getVal('uni-type'),
        size: getVal('uni-size'),
        openingStock: num(getVal('uni-stock')),
        unitPrice: num(getVal('uni-price')),
        sellingPrice: num(getVal('uni-sellprice'))
      };
      if (!payload.productName || !payload.type || !payload.size) {
        toast('ERROR', 'Product Name, Type, Size ကို ဖြည့်ပါ။');
        return;
      }
      if (isEdit) { payload.uniqueId = uniqueId || undefined; payload.id = this.editingId || undefined; }
      loading(true);
      try {
        const res = await window.callApi(isEdit ? 'updateUniformEntry' : 'saveUniformEntry', payload, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'သိမ်းဆည်း၍ မရပါ');
        toast('SUCCESS', res.message || 'သိမ်းဆည်းပြီးပါပြီ။');
        closeModal('uniform-modal');
        await this.load(false);
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    },

    deleteRecord: async function (row) {
      if (!window.confirm(`"${row.product_name} (${row.size})" ကို ဖျက်မှာ သေချာပါသလား?`)) return;
      loading(true);
      try {
        const res = await window.callApi('deleteUniformEntry', { uniqueId: row.uniqueid || undefined, id: row.id }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'ဖျက်၍ မရပါ');
        toast('SUCCESS', res.message || 'ဖျက်ပြီးပါပြီ။');
        if (this.state.rows.length === 1 && this.state.page > 1) this.state.page -= 1;
        await this.load(false);
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    },

    exportCsv: async function () {
      loading(true);
      try {
        const res = await window.callApi('getUniformData', { isExport: true, limit: 5000, searchVal: this.state.search, forceRefresh: true }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Export data မရပါ');
        const headers = ['NO', 'PRODUCT ID', 'PRODUCT NAME', 'TYPE', 'SIZE', 'OPENING STOCK', 'UNIT PRICE', 'TOTAL AMOUNT', 'SELLING PRICE', 'PROFIT AMOUNT', 'SELLING UNIT', 'CURRENT QTY', 'TOTAL STOCK VALUE'];
        const lines = [headers.join(',')];
        (res.data || []).forEach((r, i) => lines.push([i + 1, r.product_id, r.product_name, r.type, r.size, r.opening_stock, r.unit_price, r.total_amount, r.selling_price, r.profit_amount, r.selling_unit, r.current_qty, r.total_stock_value].map(csvCell).join(',')));
        if (Utils.downloadCsvFile) Utils.downloadCsvFile(`uniform_ledger_${Utils.getMMTDateString ? Utils.getMMTDateString() : ''}.csv`, lines.join('\n'));
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    }
  };

  /* ==========================================================================
   * 2. PROMOTION RATES
   * ========================================================================== */
  const Promotion = {
    state: { page: 1, limit: 20, totalRows: 0, search: '', fy: '', category: '', rows: [] },

    init: async function () {
      this.state.page = 1;
      this.state.search = '';
      this.state.fy = currentFy();
      this.state.category = '';
      fillSelect('promo-filter-fy', fiscalYears(), this.state.fy, true);
      fillSelect('promo-filter-cat', cfgList('category', ['Boarder', 'Semi Boarder', 'Day Student']), '', true);
      const tbody = $('promo-table-body');
      if (tbody) {
        tbody.addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-act]');
          if (!btn) return;
          const row = this.state.rows[Number(btn.getAttribute('data-idx'))];
          if (!row) return;
          if (btn.getAttribute('data-act') === 'edit') this.openModal(row);
          else this.deleteRecord(row);
        });
      }
      await this.load(true);
    },

    load: async function (useCache) {
      const tbody = $('promo-table-body');
      if (tbody) tbody.innerHTML = '<tr><td colspan="15" class="text-center py-8 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading...</td></tr>';
      try {
        const res = await window.callApi('getPromotionData', {
          page: this.state.page, limit: this.state.limit, searchVal: this.state.search,
          fy: this.state.fy || 'all', category: this.state.category, forceRefresh: useCache !== true
        }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Promotion data ရယူ၍ မရပါ');
        this.state.rows = res.data || [];
        this.state.totalRows = num(res.totalRows);
        this.renderTable();
        const st = res.stats || {};
        setText('promo-total-income', fmt(st.totalIncome));
        setText('promo-total-refund', fmt(st.totalRefund));
        setText('promo-balance', fmt(st.balance));
        setText('promo-total-active-students', fmt(st.totalActiveStudents));
        setText('promo-total-count', fmt(this.state.totalRows));
        setPager('promo', 'promo-pagination-info', this.state);
      } catch (err) {
        console.error('[Catalog:Promotion] load error:', err);
        if (tbody) tbody.innerHTML = `<tr><td colspan="15" class="text-center py-6 text-rose-400 text-xs">Error: ${esc(err.message)}</td></tr>`;
        toast('ERROR', 'Promotion Error: ' + err.message);
      }
    },

    renderTable: function () {
      const tbody = $('promo-table-body');
      if (!tbody) return;
      const offset = (this.state.page - 1) * this.state.limit;
      if (!this.state.rows.length) {
        tbody.innerHTML = '<tr><td colspan="15" class="text-center py-8 text-slate-500 text-xs">မှတ်တမ်း မရှိပါ။</td></tr>';
        return;
      }
      const td = 'px-3 py-2 text-xs whitespace-nowrap';
      const money = (v) => `<td class="${td} text-right font-mono">${fmt(v)}</td>`;
      tbody.innerHTML = this.state.rows.map((r, i) => `
        <tr class="border-t border-slate-800/70 hover:bg-slate-800/30">
          <td class="${td} text-center text-slate-500">${offset + i + 1}</td>
          <td class="${td} font-mono text-slate-400">${esc(r.fy)}</td>
          <td class="${td} font-bold text-slate-100">${esc(r.class)}</td>
          <td class="${td} text-slate-300">${esc(r.category)}</td>
          ${money(r.registration)}${money(r.originalPrice)}${money(r.proA)}${money(r.proB)}${money(r.proC)}${money(r.proD)}${money(r.proE)}${money(r.halfScholar)}${money(r.fullScholar)}
          <td class="${td} text-slate-400">${esc(r.remark)}</td>
          <td class="${td} text-center">${ACTION_BTNS(i)}</td>
        </tr>`).join('');
    },

    openModal: function (row) {
      const isEdit = !!row;
      setText('promo-form-title', isEdit ? 'Edit Promotion Rate' : 'Add Promotion Rate');
      fillSelect('promo-fy', fiscalYears(), isEdit ? row.fy : (this.state.fy || currentFy()), false);
      fillSelect('promo-class', cfgList('class', ['Pre School', 'KG Student', 'Grade 1']), isEdit ? row.class : '', false);
      fillSelect('promo-category', cfgList('category', ['Boarder', 'Semi Boarder', 'Day Student']), isEdit ? row.category : '', false);
      setVal('promo-uniqueId', isEdit ? row.uniqueId : '');
      setVal('promo-registration', isEdit ? row.registration : 0);
      setVal('promo-original-price', isEdit ? row.originalPrice : 0);
      setVal('promo-pro-a', isEdit ? row.proA : 0);
      setVal('promo-pro-b', isEdit ? row.proB : 0);
      setVal('promo-pro-c', isEdit ? row.proC : 0);
      setVal('promo-pro-d', isEdit ? row.proD : 0);
      setVal('promo-pro-e', isEdit ? row.proE : 0);
      setVal('promo-half-scholar', isEdit ? row.halfScholar : 0);
      setVal('promo-full-scholar', isEdit ? row.fullScholar : 0);
      setVal('promo-remark', isEdit ? row.remark : '');
      openModal('promo-modal');
    },

    save: async function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      const uniqueId = getVal('promo-uniqueId');
      const payload = {
        fy: getVal('promo-fy'),
        class: getVal('promo-class'),
        category: getVal('promo-category'),
        registration: num(getVal('promo-registration')),
        originalPrice: num(getVal('promo-original-price')),
        proA: num(getVal('promo-pro-a')),
        proB: num(getVal('promo-pro-b')),
        proC: num(getVal('promo-pro-c')),
        proD: num(getVal('promo-pro-d')),
        proE: num(getVal('promo-pro-e')),
        halfScholar: num(getVal('promo-half-scholar')),
        fullScholar: num(getVal('promo-full-scholar')),
        remark: getVal('promo-remark')
      };
      if (!payload.fy || !payload.class || !payload.category) {
        toast('ERROR', 'FY, Class, Category ကို ရွေးပါ။');
        return;
      }
      if (uniqueId) payload.uniqueId = uniqueId;
      loading(true);
      try {
        const res = await window.callApi(uniqueId ? 'updatePromotionEntry' : 'savePromotionEntry', payload, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'သိမ်းဆည်း၍ မရပါ');
        toast('SUCCESS', res.message || 'သိမ်းဆည်းပြီးပါပြီ။');
        closeModal('promo-modal');
        await this.load(false);
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    },

    deleteRecord: async function (row) {
      if (!window.confirm(`"${row.fy} · ${row.class} · ${row.category}" နှုန်းထားကို ဖျက်မှာ သေချာပါသလား?`)) return;
      loading(true);
      try {
        const res = await window.callApi('deletePromotionEntry', { uniqueId: row.uniqueId }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'ဖျက်၍ မရပါ');
        toast('SUCCESS', res.message || 'ဖျက်ပြီးပါပြီ။');
        if (this.state.rows.length === 1 && this.state.page > 1) this.state.page -= 1;
        await this.load(false);
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    },

    exportCsv: async function () {
      loading(true);
      try {
        const res = await window.callApi('getPromotionData', {
          isExport: true, limit: 5000, searchVal: this.state.search, fy: this.state.fy || 'all', category: this.state.category, forceRefresh: true
        }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Export data မရပါ');
        const headers = ['NO', 'FY', 'CLASS', 'CATEGORY', 'REGISTRATION', 'ORIGINAL PRICE', 'PRO A', 'PRO B', 'PRO C', 'PRO D', 'PRO E', 'HALF SCHOLAR', 'FULL SCHOLAR', 'REMARK'];
        const lines = [headers.join(',')];
        (res.data || []).forEach((r, i) => lines.push([i + 1, r.fy, r.class, r.category, r.registration, r.originalPrice, r.proA, r.proB, r.proC, r.proD, r.proE, r.halfScholar, r.fullScholar, r.remark].map(csvCell).join(',')));
        if (Utils.downloadCsvFile) Utils.downloadCsvFile(`promotion_rates_${Utils.getMMTDateString ? Utils.getMMTDateString() : ''}.csv`, lines.join('\n'));
      } catch (err) {
        toast('ERROR', err.message);
      } finally {
        loading(false);
      }
    }
  };

  /* ==========================================================================
   * GLOBAL HANDLERS (called by inline onclick/oninput in views + app.js)
   * ========================================================================== */
  const reloadUniformSearch = debounce(() => {
    Uniform.state.search = getVal('uniform-search');
    Uniform.state.page = 1;
    Uniform.load(true);
  }, 350);
  const reloadPromoSearch = debounce(() => {
    Promotion.state.search = getVal('promo-search');
    Promotion.state.page = 1;
    Promotion.load(true);
  }, 350);

  // Uniform
  window.loadUniformData = function (force) { return Uniform.load(force !== true); };
  window.onSearchInputUniform = function () { reloadUniformSearch(); };
  window.changePageUniform = function (dir) {
    const pages = Math.max(1, Math.ceil(Uniform.state.totalRows / Uniform.state.limit));
    const next = Uniform.state.page + (Number(dir) || 0);
    if (next < 1 || next > pages) return;
    Uniform.state.page = next;
    return Uniform.load(true);
  };
  window.openAddModalUniform = function () { Uniform.openModal(null); };
  window.closeUniformModal = function () { closeModal('uniform-modal'); };
  window.saveUniformForm = function (ev) { return Uniform.save(ev); };
  window.exportToCSVUniform = function () { return Uniform.exportCsv(); };

  // Promotion
  window.loadPromotionData = function (force) { return Promotion.load(force !== true); };
  window.onSearchInputPromotion = function () { reloadPromoSearch(); };
  window.applyPromotionFilters = function () {
    Promotion.state.fy = getVal('promo-filter-fy');
    Promotion.state.category = getVal('promo-filter-cat');
    Promotion.state.page = 1;
    return Promotion.load(true);
  };
  window.changePagePromotion = function (dir) {
    const pages = Math.max(1, Math.ceil(Promotion.state.totalRows / Promotion.state.limit));
    const next = Promotion.state.page + (Number(dir) || 0);
    if (next < 1 || next > pages) return;
    Promotion.state.page = next;
    return Promotion.load(true);
  };
  window.openAddModalPromotion = function () { Promotion.openModal(null); };
  window.closePromotionModal = function () { closeModal('promo-modal'); };
  window.savePromotionForm = function (ev) { return Promotion.save(ev); };
  window.exportToCSVPromotion = function () { return Promotion.exportCsv(); };

  window.CatalogModule = {
    uniform: Uniform,
    promotion: Promotion,
    initUniformView: function () { return Uniform.init(); },
    initPromotionView: function () { return Promotion.init(); }
  };

})(window);
