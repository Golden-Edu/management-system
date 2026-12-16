/**
 * ==============================================================================
 * GOLDEN ERP CANTEEN — OFFLINE SYNC CONTROLLER & DAILY CLOSING ENGINE (V2.3)
 * File: frontend/js/modules/canteen/canteen-closing.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : String(s || ''));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10));

  let isSyncingPending = false;
  let isClosingDay = false;

  // ==============================================================================
  // 1. RESILIENT OFFLINE SYNC (PREVENTS PERMANENT DATA LOSS)
  // ==============================================================================

  async function updatePendingBadgeCount() {
    const btn = document.getElementById('canteen-pending-sync-btn');
    const badge = document.getElementById('canteen-pending-count');
    if (!btn || !badge) return;

    let pendingOrders = [];
    if (typeof window.dbGetPendingOrders === 'function') {
      try {
        pendingOrders = await window.dbGetPendingOrders();
      } catch (e) {
        pendingOrders = [];
      }
    }

    const count = Array.isArray(pendingOrders) ? pendingOrders.length : 0;
    badge.textContent = String(count);

    if (count > 0) {
      btn.classList.remove('hidden');
      btn.classList.add('flex', 'animate-pulse');
    } else {
      btn.classList.add('hidden');
      btn.classList.remove('flex', 'animate-pulse');
    }
  }

  async function syncCanteenPendingOrders() {
    if (isSyncingPending) return;

    if (!navigator.onLine) {
      if (typeof window.showToast === 'function') {
        window.showToast('WARNING', 'အင်တာနက်လိုင်း မရှိသေးသဖြင့် အော့ဖ်လိုင်းအရောင်းများ Sync မလုပ်နိုင်သေးပါ။');
      }
      return;
    }

    if (typeof window.dbGetPendingOrders !== 'function') return;

    const pendingOrders = await window.dbGetPendingOrders();
    if (!Array.isArray(pendingOrders) || pendingOrders.length === 0) {
      if (typeof window.showToast === 'function') {
        window.showToast('INFO', 'Sync ပြုလုပ်ရန် အော့ဖ်လိုင်းအရောင်းစာရင်း မရှိပါ။');
      }
      await updatePendingBadgeCount();
      return;
    }

    isSyncingPending = true;
    const btn = document.getElementById('canteen-pending-sync-btn');
    if (btn) btn.disabled = true;

    if (typeof window.toggleLoading === 'function') {
      window.toggleLoading(true, `အော့ဖ်လိုင်းအရောင်း (${pendingOrders.length}) ခုအား Sync လုပ်နေပါသည်...`);
    }

    try {
      const res = await window.callApi('syncOfflinePosOrders', { orders: pendingOrders });

      if (res && res.success) {
        const syncedIds = Array.isArray(res.syncedUniqueIds) ? res.syncedUniqueIds : [];
        const failedOrders = Array.isArray(res.failedOrders) ? res.failedOrders : [];

        // 🛡️ DATA-LOSS SAFEGUARD: Only delete orders that the server confirmed as synced!
        for (const uid of syncedIds) {
          if (typeof window.dbDeletePendingOrder === 'function') {
            await window.dbDeletePendingOrder(uid);
          }
        }

        await updatePendingBadgeCount();

        if (syncedIds.length > 0) {
          if (typeof window.showToast === 'function') {
            window.showToast('SUCCESS', `အော့ဖ်လိုင်းအရောင်း (${syncedIds.length}) ခုအား အောင်မြင်စွာ Sync ပြုလုပ်ပြီးပါပြီ။`);
          }
        }

        if (failedOrders.length > 0) {
          console.warn('[Sync Warning] Some orders failed to sync:', failedOrders);
          const firstErr = failedOrders[0]?.error || 'Unknown business validation error';
          if (typeof window.showToast === 'function') {
            window.showToast('ERROR', `အရောင်း (${failedOrders.length}) ခု Sync မအောင်မြင်သေးပါ: ${firstErr}`);
          }
        }
      } else {
        throw new Error(res?.message || 'Server rejected offline orders batch.');
      }
    } catch (err) {
      console.error('[CanteenSync Error]:', err);
      if (typeof window.showToast === 'function') {
        window.showToast('ERROR', 'Sync လုပ်ဆောင်ရာတွင် အမှားဖြစ်ပေါ်ခဲ့သည်: ' + err.message);
      }
    } finally {
      isSyncingPending = false;
      if (btn) btn.disabled = false;
      if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      await updatePendingBadgeCount();
    }
  }

  // ==============================================================================
  // 2. DAILY CLOSING ENGINE (DAY CLOSURE VIEW & SUBMISSION)
  // ==============================================================================

  async function loadClosingView(targetDate = null) {
    const dateInput = document.getElementById('closing-date-filter');
    const selectedDate = targetDate || (dateInput && dateInput.value) || getTodayMMT();
    if (dateInput) dateInput.value = selectedDate;

    const container = document.getElementById('view-closing');
    if (!container) return;

    container.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 p-4 bg-[#0c1424] border border-slate-800 rounded-2xl shadow-xl">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <i class="fa-solid fa-lock text-lg"></i>
            </div>
            <div>
              <h2 class="text-sm font-black text-white">Daily Canteen Closing (နေ့စဉ်ဆိုင်ပိတ်သိမ်းခြင်း)</h2>
              <p class="text-xs text-slate-400">အရောင်းရှင်းတမ်းနှင့် အမြတ်ငွေ အတည်ပြုပိတ်သိမ်းခြင်း</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <input type="date" id="closing-date-input" value="${selectedDate}" onchange="loadClosingView(this.value)"
              class="bg-[#060c18] border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white font-mono font-bold outline-none">
            <button type="button" onclick="loadClosingView()" class="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition">
              <i class="fa-solid fa-arrows-rotate mr-1"></i>Refresh
            </button>
          </div>
        </div>

        <div id="closing-summary-content" class="p-8 text-center text-slate-500 text-xs bg-[#0c1424] border border-slate-800 rounded-2xl">
          <i class="fa-solid fa-spinner fa-spin text-xl text-sky-400 mb-2"></i>
          <p>နေ့စဉ်ရှင်းတမ်း အချက်အလက်များအား တွက်ချက်နေပါသည်...</p>
        </div>
      </div>
    `;

    try {
      const res = await window.callApi('getCanteenDailySummary', { date: selectedDate });
      const contentEl = document.getElementById('closing-summary-content');
      if (!contentEl) return;

      if (!res || !res.success || !res.summary) {
        throw new Error(res?.message || 'ဆိုင်ပိတ်စာရင်း အချက်အလက် ဆွဲယူ၍ မရပါ။');
      }

      const s = res.summary;
      const isClosed = Boolean(res.isClosed);
      const closeInfo = res.closureInfo;

      const fmt = (n) => Number(n || 0).toLocaleString();

      contentEl.className = 'bg-[#0c1424] border border-slate-800 rounded-2xl p-6 space-y-6';
      contentEl.innerHTML = `
        <!-- Status Banner -->
        <div class="p-3.5 rounded-xl border flex items-center justify-between gap-3 text-xs ${
          isClosed
            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
            : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
        }">
          <div class="flex items-center gap-2.5 font-bold">
            <i class="fa-solid ${isClosed ? 'fa-circle-check text-base' : 'fa-clock text-base'}"></i>
            <span>${isClosed ? `ဤရက်စွဲ (${selectedDate}) အတွက် ဆိုင်ပိတ်စာရင်း ချုပ်ပြီးပါပြီ။` : `ဤရက်စွဲ (${selectedDate}) အတွက် ဆိုင်ပိတ်စာရင်း မချုပ်ရသေးပါ။`}</span>
          </div>
          ${isClosed && closeInfo ? `<span class="text-[11px] font-mono opacity-80">Closed by: ${esc(closeInfo.closed_by)} (${esc(closeInfo.closed_at).slice(0, 16)})</span>` : ''}
        </div>

        <!-- 4 Metrics KPI Grid -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-left">
          <div class="p-4 bg-[#080d18] border border-slate-800 rounded-xl">
            <span class="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">CASH SALES</span>
            <strong class="text-base font-black font-mono text-emerald-400 mt-1 block">${fmt(s.cashSales)} MMK</strong>
            <span class="text-[10px] text-slate-500">ငွေသားရောင်းရငွေ</span>
          </div>
          <div class="p-4 bg-[#080d18] border border-slate-800 rounded-xl">
            <span class="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">WALLET SALES</span>
            <strong class="text-base font-black font-mono text-indigo-400 mt-1 block">${fmt(s.walletSales)} MMK</strong>
            <span class="text-[10px] text-slate-500">မုန့်ဖိုးကတ်ဖြတ်ငွေ</span>
          </div>
          <div class="p-4 bg-[#080d18] border border-slate-800 rounded-xl">
            <span class="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">TOTAL COGS (ကုန်ကျစရိတ်)</span>
            <strong class="text-base font-black font-mono text-rose-400 mt-1 block">${fmt(s.totalCost)} MMK</strong>
            <span class="text-[10px] text-slate-500">ရောင်းချလိုက်သောပစ္စည်းရင်းနှီးငွေ</span>
          </div>
          <div class="p-4 bg-[#080d18] border border-slate-800 rounded-xl">
            <span class="text-[10px] text-slate-400 font-bold block uppercase tracking-wider">NET PROFIT (အမြတ်)</span>
            <strong class="text-base font-black font-mono text-sky-400 mt-1 block">${fmt(s.netProfit)} MMK</strong>
            <span class="text-[10px] text-slate-500">ရောင်းရငွေ - အရင်းစရိတ်</span>
          </div>
        </div>

        <!-- Breakdown List -->
        <div class="bg-[#080d18] border border-slate-800 rounded-xl p-4 text-xs space-y-2 font-medium text-slate-300 text-left">
          <div class="flex justify-between py-1 border-b border-slate-800">
            <span>စုစုပေါင်း ဘောက်ချာ/အော်ဒါ အရေအတွက်:</span>
            <strong class="font-mono text-white">${fmt(s.totalOrders)} Orders</strong>
          </div>
          <div class="flex justify-between py-1 border-b border-slate-800">
            <span>စုစုပေါင်း အရောင်းပမာဏ (Total Sales):</span>
            <strong class="font-mono text-emerald-400">${fmt(s.totalSales)} MMK</strong>
          </div>
        </div>

        <!-- Submit Closing Action -->
        <div class="pt-2 flex justify-end">
          <button type="button" id="btn-submit-closing" onclick="submitCanteenClosing('${selectedDate}')"
            ${isClosed ? 'disabled' : ''}
            class="px-6 py-3 rounded-xl font-black text-xs tracking-wider transition flex items-center gap-2 cursor-pointer shadow-lg ${
              isClosed
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                : 'bg-gradient-to-r from-amber-600 to-rose-600 hover:from-amber-500 hover:to-rose-500 text-white shadow-amber-900/30 active:scale-98'
            }">
            <i class="fa-solid fa-lock"></i>
            <span>${isClosed ? 'ဆိုင်ပိတ်သိမ်းပြီးပါပြီ' : 'နေ့စဉ်အရောင်း ရှင်းတမ်းပိတ်သိမ်းမည် (CLOSE DAY)'}</span>
          </button>
        </div>
      `;
    } catch (err) {
      const contentEl = document.getElementById('closing-summary-content');
      if (contentEl) {
        contentEl.innerHTML = `
          <div class="text-rose-400 py-4">
            <i class="fa-solid fa-triangle-exclamation text-xl mb-1"></i>
            <p class="font-bold">ရှင်းတမ်းဆွဲယူမှု အမှားဖြစ်ပေါ်ခဲ့သည်: ${esc(err.message)}</p>
          </div>
        `;
      }
    }
  }

  async function submitCanteenClosing(targetDate) {
    if (isClosingDay) return;

    // 1. Guard against un-synced offline orders
    if (typeof window.dbGetPendingOrders === 'function') {
      const pendings = await window.dbGetPendingOrders();
      if (Array.isArray(pendings) && pendings.length > 0) {
        alert(`သတိပြုရန်: စက်တွင်း၌ မပြီးပြတ်သေးသော အော့ဖ်လိုင်းအရောင်း (${pendings.length}) ခု ကျန်ရှိနေပါသည်။ ဆိုင်မပိတ်သိမ်းမီ အပေါ်ဘက်ရှိ "Pending Sync" ခလုတ်အား နှိပ်၍ အရင်ဆုံး Sync ပြုလုပ်ပေးပါ။`);
        return;
      }
    }

    if (!confirm(`(${targetDate}) ရက်စွဲအတွက် ဆိုင်ပိတ်သိမ်းမည်မှာ သေချာပါသလား?\n\nဆိုင်ပိတ်သိမ်းပြီးပါက အဆိုပါရက်စွဲအတွက် အရောင်းစာရင်းသစ်များ ထပ်မံဖြတ်တောက်ခွင့် ပိတ်သွားပါမည်။`)) {
      return;
    }

    isClosingDay = true;
    const btn = document.getElementById('btn-submit-closing');
    if (btn) btn.disabled = true;

    try {
      const res = await window.callApi('closeCanteenDay', { date: targetDate });
      if (res && res.success) {
        if (typeof window.showToast === 'function') {
          window.showToast('SUCCESS', res.message || 'ဆိုင်ပိတ်သိမ်းမှု အောင်မြင်ပါပြီ။');
        }
        await loadClosingView(targetDate);
      } else {
        throw new Error(res?.message || 'ဆိုင်ပိတ်သိမ်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast('ERROR', err.message);
      }
    } finally {
      isClosingDay = false;
      if (btn) btn.disabled = false;
    }
  }

  // Auto-sync pending count on reconnect
  window.addEventListener('online', () => {
    updatePendingBadgeCount();
    syncCanteenPendingOrders();
  });

  window.addEventListener('offline', () => {
    updatePendingBadgeCount();
  });

  // Global Exports
  window.updatePendingBadgeCount = updatePendingBadgeCount;
  window.syncCanteenPendingOrders = syncCanteenPendingOrders;
  window.loadClosingView = loadClosingView;
  window.submitCanteenClosing = submitCanteenClosing;

})(window);
