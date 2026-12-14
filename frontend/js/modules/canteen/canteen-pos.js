/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — CANTEEN POS TERMINAL & CHECKOUT ENGINE
 * File: frontend/js/modules/canteen/canteen-pos.js
 * 
 * Modernized V2.0 Features:
 *   1. Aligns with window.Utils & css/theme.css (zero duplicate helpers).
 *   2. Dual-Layer Resilient Scanner (RAM Cache + IndexedDB Fallback - 0 D1 Read).
 *   3. Offline-Aware Student Wallet Radar with Dynamic Daily Cap Protection.
 *   4. Offline Pending Queue Commit (Zero Data Loss on Network Drop).
 *   5. XSS-Hardened 80mm Thermal Receipt Printer with Strict MMT Timestamp.
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const esc = (s) => (typeof Utils.escapeHtml === 'function' ? Utils.escapeHtml(s) : (window.esc ? window.esc(s) : String(s || '')));
  const escAttr = (s) => (typeof Utils.escapeJsAttr === 'function' ? Utils.escapeJsAttr(s) : (window.escAttr ? window.escAttr(s) : String(s || '')));
  const getTodayMMT = () => (typeof Utils.getMMTDateString === 'function' ? Utils.getMMTDateString() : (window.getMMTDateString ? window.getMMTDateString() : new Date().toISOString().slice(0, 10)));

  // ----------------------------------------------------------------------------
  // 1. PAYMENT MODE CONTROLLER
  // ----------------------------------------------------------------------------
  function setPaymentMode(mode) {
    window.gPaymentMode = mode;
    const btnWallet = document.getElementById('btn-mode-wallet');
    const btnCash = document.getElementById('btn-mode-cash');
    const radar = document.getElementById('pos-student-radar');
    const checkoutLabel = document.getElementById('btn-checkout-label');

    if (mode === 'Student Pocket Money') {
      if (btnWallet) {
        btnWallet.className = 'py-1.5 px-3 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 bg-indigo-600 text-white shadow-lg shadow-indigo-600/30';
      }
      if (btnCash) {
        btnCash.className = 'py-1.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 text-slate-400 hover:text-[var(--text-main)]';
      }
      if (radar) radar.classList.remove('opacity-40', 'pointer-events-none');
      if (checkoutLabel) checkoutLabel.textContent = 'မုန့်ဖိုးဖြင့် ရှင်းမည် (CHECKOUT - F8)';
    } else {
      if (btnCash) {
        btnCash.className = 'py-1.5 px-3 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 bg-emerald-600 text-white shadow-lg shadow-emerald-600/30';
      }
      if (btnWallet) {
        btnWallet.className = 'py-1.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 text-slate-400 hover:text-[var(--text-main)]';
      }
      if (radar) radar.classList.add('opacity-40', 'pointer-events-none');
      if (checkoutLabel) checkoutLabel.textContent = 'ငွေသားဖြင့် ရှင်းမည် (CHECKOUT - F8)';
    }
  }

  // ----------------------------------------------------------------------------
  // 2. STUDENT POCKET MONEY RADAR (ONLINE WITH OFFLINE DB FALLBACK)
  // ----------------------------------------------------------------------------
  async function lookupStudentRadar() {
    const input = document.getElementById('pos-student-input');
    const val = (input?.value || '').trim();
    if (!val) return;

    // 1. Online Lookup
    if (navigator.onLine) {
      try {
        const res = await window.callApi('lookupStudentForPos', { studentId: val, _t: Date.now() }, 'POST');
        if (res && res.success && res.data) {
          window.gCurrentStudent = res.data;
          if (res.data.dailyCap) window.gDailySpendingCap = Number(res.data.dailyCap);
          if (typeof window.dbSaveStudents === 'function') await window.dbSaveStudents([res.data]);

          renderStudentCard();
          window.showToast('SUCCESS', `ကျောင်းသား: ${window.gCurrentStudent.name}`);
          if (typeof window.focusScanner === 'function') window.focusScanner();
          return;
        }
      } catch (err) {
        console.warn('[StudentRadar] Online lookup failed, trying offline DB fallback...', err.message);
      }
    }

    // 2. Offline Fallback (IndexedDB)
    if (typeof window.dbGetStudent === 'function') {
      const offlineStu = await window.dbGetStudent(val);
      if (offlineStu) {
        window.gCurrentStudent = {
          studentId: offlineStu.studentId,
          name: offlineStu.name,
          studentClass: offlineStu.studentClass,
          fyid: offlineStu.fyid,
          currentBalance: Number(offlineStu.currentBalance || 0),
          todaySpent: Number(offlineStu.todaySpent || 0),
          dailyCap: window.gDailySpendingCap || 10000
        };
        renderStudentCard();
        window.showToast('SUCCESS', `ကျောင်းသား (Offline): ${window.gCurrentStudent.name}`);
        if (typeof window.focusScanner === 'function') window.focusScanner();
        return;
      }
    }

    window.gCurrentStudent = null;
    resetStudentCard();
    window.showToast('ERROR', 'ကျောင်းသား ရှာမတွေ့ပါ။ (Offline စက်တွင်းစာရင်းတွင်လည်း မရှိပါ)');
  }

  function renderStudentCard() {
    const stu = window.gCurrentStudent;
    if (!stu) return resetStudentCard();
    const cap = window.gDailySpendingCap || stu.dailyCap || 10000;

    const elName = document.getElementById('radar-student-name');
    if (elName) elName.textContent = stu.name || '-';

    const elInfo = document.getElementById('radar-student-info');
    if (elInfo) elInfo.textContent = `Class: ${stu.studentClass || '-'} | FYID: ${stu.fyid || '-'}`;

    const elBal = document.getElementById('radar-wallet-bal');
    if (elBal) elBal.textContent = `${Number(stu.currentBalance || 0).toLocaleString()} MMK`;

    const elSpent = document.getElementById('radar-today-spent');
    if (elSpent) elSpent.textContent = `${Number(stu.todaySpent || 0).toLocaleString()} / ${Number(cap).toLocaleString()}`;

    const elBadge = document.getElementById('radar-badge-status');
    if (elBadge) {
      elBadge.textContent = 'ACTIVE WALLET';
      elBadge.className = 'px-2 py-0.5 rounded text-[9px] font-black bg-indigo-500/20 text-indigo-500 dark:text-indigo-300 border border-indigo-500/30 font-mono';
    }

    const capHeader = document.getElementById('radar-cap-header');
    if (capHeader) capHeader.textContent = `DAILY ${Number(cap).toLocaleString()} MMK CAP:`;

    evaluateStudentCapWarning(getCartTotalAmount());
  }

  function resetStudentCard() {
    const cap = window.gDailySpendingCap || 10000;

    const elName = document.getElementById('radar-student-name');
    if (elName) elName.textContent = 'ကျောင်းသား ရွေးချယ်ပါ';

    const elInfo = document.getElementById('radar-student-info');
    if (elInfo) elInfo.textContent = 'Class: - | ID: -';

    const elBal = document.getElementById('radar-wallet-bal');
    if (elBal) elBal.textContent = '0 MMK';

    const elSpent = document.getElementById('radar-today-spent');
    if (elSpent) elSpent.textContent = `0 / ${Number(cap).toLocaleString()}`;

    const elCapText = document.getElementById('radar-cap-text');
    if (elCapText) elCapText.textContent = `ကျန်ခွဲတမ်း: ${Number(cap).toLocaleString()} MMK`;

    const pBar = document.getElementById('radar-progress-bar');
    if (pBar) {
      pBar.style.width = '0%';
      pBar.className = 'h-full bg-emerald-500';
    }

    const elBadge = document.getElementById('radar-badge-status');
    if (elBadge) {
      elBadge.textContent = 'STANDBY';
      elBadge.className = 'px-2 py-0.5 rounded text-[9px] font-black bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 font-mono';
    }
  }

  function evaluateStudentCapWarning(currentBillAmount) {
    const stu = window.gCurrentStudent;
    if (!stu || window.gPaymentMode !== 'Student Pocket Money') return;

    const spent = Number(stu.todaySpent || 0);
    const cap = Number(window.gDailySpendingCap || stu.dailyCap || 10000);
    const combined = spent + currentBillAmount;
    const percentage = Math.min(100, (combined / cap) * 100);
    const remainingQuota = Math.max(0, cap - spent);

    const pBar = document.getElementById('radar-progress-bar');
    const capText = document.getElementById('radar-cap-text');

    if (pBar) pBar.style.width = `${percentage}%`;

    if (combined > cap) {
      if (pBar) pBar.className = 'h-full bg-rose-500 animate-pulse';
      if (capText) capText.innerHTML = `<span class="text-rose-500 font-black">ကန့်သတ်ချက် ကျော်လွန်နေပါသည်! (ကျန်: ${remainingQuota.toLocaleString()} MMK)</span>`;
    } else if (percentage >= 80) {
      if (pBar) pBar.className = 'h-full bg-amber-500';
      if (capText) capText.textContent = `ကျန်ခွဲတမ်း: ${(cap - combined).toLocaleString()} MMK`;
    } else {
      if (pBar) pBar.className = 'h-full bg-emerald-500';
      if (capText) capText.textContent = `ကျန်ခွဲတမ်း: ${(cap - combined).toLocaleString()} MMK`;
    }
  }

  // ----------------------------------------------------------------------------
  // 3. RESILIENT BARCODE SCANNER (RAM + INDEXED-DB DUAL-LAYER LOOKUP)
  // ----------------------------------------------------------------------------
  function handleBarcodeInput(e) {
    const val = (e.target.value || '').trim();
    const dropdown = document.getElementById('pos-search-dropdown');

    if (e.key === 'Enter') {
      e.preventDefault();
      searchAndAddItem(val);
      return;
    }

    if (val.length >= 2) {
      const cache = window.gItemsCache || [];
      const valLower = val.toLowerCase();
      const matches = cache.filter((it) =>
        String(it.itemName || '').toLowerCase().includes(valLower) ||
        String(it.barcode || '').toLowerCase().includes(valLower)
      );

      if (matches.length > 0 && dropdown) {
        dropdown.innerHTML = matches.map((m) => `
          <div onclick="selectDropdownItem('${escAttr(m.barcode)}')" class="p-2.5 hover:bg-slate-500/10 cursor-pointer border-b border-[var(--border-color)] flex items-center justify-between text-xs transition">
            <div>
              <span class="font-bold">${esc(m.itemName)}</span>
              <span class="text-[10px] font-mono text-slate-400 block">${esc(m.barcode)}</span>
            </div>
            <span class="font-mono font-bold text-emerald-500">${Number(m.sellingPrice || 0).toLocaleString()} MMK</span>
          </div>
        `).join('');
        dropdown.classList.remove('hidden');
      } else if (dropdown) {
        dropdown.classList.add('hidden');
      }
    } else if (dropdown) {
      dropdown.classList.add('hidden');
    }
  }

  function selectDropdownItem(barcode) {
    const dropdown = document.getElementById('pos-search-dropdown');
    if (dropdown) dropdown.classList.add('hidden');
    searchAndAddItem(barcode);
  }

  async function searchAndAddItem(targetCode) {
    const input = document.getElementById('pos-barcode-input');
    const code = (targetCode || input?.value || '').trim();
    if (!code) return;

    if (!window.gItemsCache || window.gItemsCache.length === 0) {
      if (typeof window.dbGetAllItems === 'function') {
        window.gItemsCache = await window.dbGetAllItems();
      }
      if ((!window.gItemsCache || window.gItemsCache.length === 0) && typeof window.loadItemsCatalog === 'function') {
        await window.loadItemsCatalog(false);
      }
    }

    const cache = window.gItemsCache || [];
    const codeLower = code.toLowerCase();

    let item = cache.find((it) => String(it.barcode || '').trim().toLowerCase() === codeLower);
    if (!item) {
      item = cache.find((it) => String(it.itemName || '').trim().toLowerCase() === codeLower) ||
             cache.find((it) => String(it.itemName || '').trim().toLowerCase().includes(codeLower));
    }

    if (!item && typeof window.dbGetItem === 'function') {
      const dbItem = await window.dbGetItem(code);
      if (dbItem) {
        item = dbItem;
        if (!cache.some((ci) => ci.barcode === item.barcode)) cache.push(item);
      }
    }

    if (!item) {
      window.showToast('ERROR', `ပစ္စည်း ရှာမတွေ့ပါ: ${code}`);
      return;
    }

    const cart = window.gCart || (window.gCart = []);
    const existing = cart.find((ci) => ci.barcode === item.barcode);
    const currentStock = Number(item.currentStock || 0);

    if (existing) {
      if (currentStock > 0 && (existing.qty + 1) > currentStock) {
        window.showToast('ERROR', `လက်ကျန် Stock (${currentStock}) သာ ရှိသဖြင့် ထပ်တိုး၍ မရပါ!`);
        return;
      }
      existing.qty += 1;
    } else {
      if (currentStock <= 0) {
        window.showToast('ERROR', 'ဤပစ္စည်းတွင် လက်ကျန် Stock (0) ဖြစ်နေပါသည်။');
        return;
      }
      cart.push({
        barcode: item.barcode,
        name: item.itemName,
        price: Number(item.sellingPrice || 0),
        cost: Number(item.costPrice || 0),
        maxStock: currentStock || 9999,
        qty: 1
      });
    }

    if (input) input.value = '';
    const dropdown = document.getElementById('pos-search-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    renderCart();
    if (typeof window.focusScanner === 'function') window.focusScanner();
  }

  // ----------------------------------------------------------------------------
  // 4. THEME-ADAPTIVE CART RENDERER & BILL CALCULATIONS
  // ----------------------------------------------------------------------------
  function renderCart() {
    const list = document.getElementById('pos-cart-list');
    const emptyBox = document.getElementById('pos-cart-empty');
    const badge = document.getElementById('pos-cart-badge');
    const cart = window.gCart || [];

    if (!list) return;

    if (cart.length === 0) {
      list.innerHTML = '';
      if (emptyBox) list.appendChild(emptyBox);
      if (badge) badge.textContent = '0 Items';
      updateBillTotals();
      return;
    }

    let html = '';
    cart.forEach((item, idx) => {
      const subtotal = item.qty * item.price;
      html += `
        <div class="p-2.5 bg-[var(--bg-card-inner,#0f172a)] border border-[var(--border-color,#1e293b)] rounded-xl flex items-center justify-between gap-3 text-xs transition shadow-sm">
          <div class="min-w-0 flex-1">
            <h4 class="font-bold text-[var(--text-main)] truncate">${esc(item.name)}</h4>
            <span class="text-[10px] font-mono text-slate-500 dark:text-slate-400">${Number(item.price).toLocaleString()} MMK</span>
          </div>

          <div class="flex items-center gap-1 shrink-0 bg-slate-100 dark:bg-[#060c18] border border-[var(--border-color,#1e293b)] rounded-lg p-0.5">
            <button type="button" onclick="changeCartQty(${idx}, -1)" class="w-6 h-6 rounded bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center font-bold text-xs shadow-sm transition active:scale-95">-</button>
            <input type="number" value="${item.qty}" min="1" max="${item.maxStock}" onchange="setCartQty(${idx}, this.value)" class="w-8 bg-transparent text-center font-mono font-bold text-[var(--text-main)] text-xs outline-none">
            <button type="button" onclick="changeCartQty(${idx}, 1)" class="w-6 h-6 rounded bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center font-bold text-xs shadow-sm transition active:scale-95">+</button>
          </div>

          <div class="text-right shrink-0 min-w-[75px]">
            <strong class="font-mono text-emerald-600 dark:text-emerald-400 font-bold text-xs block">${Number(subtotal).toLocaleString()}</strong>
            <button type="button" onclick="removeCartItem(${idx})" class="text-[10px] text-slate-400 hover:text-rose-500 p-0.5 transition" title="ဖယ်ရှားမည်">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    });

    list.innerHTML = html;
    if (badge) badge.textContent = `${cart.length} Items`;
    updateBillTotals();
  }

  function changeCartQty(idx, delta) {
    const cart = window.gCart || [];
    if (!cart[idx]) return;
    const target = cart[idx].qty + delta;
    if (target <= 0) return removeCartItem(idx);
    if (target > cart[idx].maxStock) {
      window.showToast('ERROR', `လက်ကျန် Stock (${cart[idx].maxStock}) ကျော်လွန်၍ မရပါ!`);
      return;
    }
    cart[idx].qty = target;
    renderCart();
  }

  function setCartQty(idx, val) {
    const cart = window.gCart || [];
    if (!cart[idx]) return;
    const q = parseInt(val, 10) || 1;
    if (q <= 0) return removeCartItem(idx);
    cart[idx].qty = Math.min(q, cart[idx].maxStock);
    renderCart();
  }

  function removeCartItem(idx) {
    if (!window.gCart) return;
    window.gCart.splice(idx, 1);
    renderCart();
  }

  function clearCart(showAlert) {
    if (!window.gCart || window.gCart.length === 0) return;
    if (showAlert && !confirm('Cart ထဲရှိ ပစ္စည်းများကို ပယ်ဖျက်မည်မှာ သေချာပါသလား?')) return;
    window.gCart = [];
    renderCart();
  }

  function updateBillTotals() {
    let totQty = 0, totAmt = 0, totCost = 0;
    (window.gCart || []).forEach((ci) => {
      totQty += ci.qty;
      totAmt += (ci.qty * ci.price);
      totCost += (ci.qty * ci.cost);
    });

    const netProfit = Math.max(0, totAmt - totCost);

    const setVal = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    setVal('pos-cart-total-qty', totQty);
    setVal('pos-cart-subtotal', `${totAmt.toLocaleString()} MMK`);
    setVal('sum-qty', totQty);
    setVal('sum-cost', `${totCost.toLocaleString()} MMK`);
    setVal('sum-profit', `+${netProfit.toLocaleString()} MMK`);
    setVal('pos-items-count-label', `${totQty} items in cart`);

    const elGrandTotal = document.getElementById('pos-grand-total');
    if (elGrandTotal) elGrandTotal.innerHTML = `${totAmt.toLocaleString()} <span class="text-sm font-bold">MMK</span>`;

    evaluateStudentCapWarning(totAmt);
  }

  function getCartTotalAmount() {
    return (window.gCart || []).reduce((acc, ci) => acc + (ci.qty * ci.price), 0);
  }

  // ----------------------------------------------------------------------------
  // 5. CHECKOUT EXECUTION (ONLINE WITH OFFLINE PENDING QUEUE COMMIT)
  // ----------------------------------------------------------------------------
  async function executeCheckout() {
    if (window.isSubmitting) return;
    const cart = window.gCart || [];
    if (cart.length === 0) return window.showToast('ERROR', 'Cart ထဲတွင် ပစ္စည်းများ မရှိသေးပါ!');

    const totalAmount = getCartTotalAmount();
    let totalCost = 0;
    const stockDeductions = [];
    const itemsListText = [];

    cart.forEach((ci) => {
      totalCost += (ci.qty * ci.cost);
      stockDeductions.push({ barcode: ci.barcode, qty: ci.qty });
      itemsListText.push(`${ci.name} x ${ci.qty}`);
    });

    const itemsSummary = itemsListText.join(', ');
    const stu = window.gCurrentStudent;

    if (window.gPaymentMode === 'Student Pocket Money') {
      if (!stu) return window.showToast('ERROR', 'မုန့်ဖိုးဖြတ်တောက်ရန် ကျောင်းသား ID Scan အရင်ဖတ်ပေးပါ!');

      if (totalAmount > stu.currentBalance) {
        return window.showToast('ERROR', `ကျောင်းသားတွင် မုန့်ဖိုး (${stu.currentBalance.toLocaleString()} MMK) သာ ကျန်သဖြင့် မလုံလောက်ပါ!`);
      }

      const spent = Number(stu.todaySpent || 0);
      const cap = Number(window.gDailySpendingCap || stu.dailyCap || 10000);
      if ((spent + totalAmount) > cap) {
        const remaining = Math.max(0, cap - spent);
        return window.showToast('ERROR', `တစ်ရက် ${Number(cap).toLocaleString()} ကျပ် ကန့်သတ်ချက် ကျော်လွန်နေပါသည်! (ကျန်ခွဲတမ်း: ${remaining.toLocaleString()} MMK)`);
      }
    }

    const todayStr = getTodayMMT();
    const rawUniqueId = 'CAN_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const invoiceNo = `INV-${todayStr.replace(/-/g, '')}-${rawUniqueId.slice(-4).toUpperCase()}`;

    const payload = {
      invoiceNo,
      date: todayStr,
      paymentMethod: window.gPaymentMode,
      studentId: (window.gPaymentMode === 'Student Pocket Money') ? stu.studentId : null,
      studentName: (window.gPaymentMode === 'Student Pocket Money') ? stu.name : '',
      fyid: (window.gPaymentMode === 'Student Pocket Money') ? stu.fyid : '',
      studentClass: (window.gPaymentMode === 'Student Pocket Money') ? stu.studentClass : '',
      totalAmount,
      totalCost,
      itemsSummary,
      stockDeductions,
      uniqueId: rawUniqueId,
      createdBy: (window.gSession && window.gSession.name) || 'Cashier'
    };

    window.isSubmitting = true;
    const btn = document.getElementById('btn-checkout');
    if (btn) btn.disabled = true;

    try {
      let orderSuccess = false;

      if (navigator.onLine) {
        try {
          const res = await window.callApi('checkoutPosSale', payload);
          if (res && res.success) {
            orderSuccess = true;
            window.showToast('SUCCESS', `အရောင်း အောင်မြင်ပါပြီ! Invoice: ${res.invoiceNo || invoiceNo}`);
          } else if (res && res.message && (res.message.includes('ဆိုင်ပိတ်') || res.message.includes('မလုံလောက်') || res.message.includes('လက်ကျန်'))) {
            window.showToast('ERROR', res.message);
            return;
          }
        } catch (netErr) {
          console.warn('[Checkout] Online attempt failed, committing to offline pending queue:', netErr.message);
        }
      }

      if (!orderSuccess) {
        payload.uniqueId = `OFF_${rawUniqueId}`;
        payload.isOffline = true;
        payload.created_at = new Date().toISOString();

        if (typeof window.dbSavePendingOrder === 'function') await window.dbSavePendingOrder(payload);
        if (window.gPaymentMode === 'Student Pocket Money' && stu && typeof window.dbDeductStudentWallet === 'function') {
          await window.dbDeductStudentWallet(stu.studentId, totalAmount);
        }

        window.showToast('SUCCESS', `အရောင်း မှတ်တမ်းတင်ပြီးပါပြီ (Offline Pending: ${invoiceNo})`);
        if (typeof window.updatePendingBadgeCount === 'function') await window.updatePendingBadgeCount();
      }

      // Deduct stocks locally in both RAM Cache and IndexedDB
      for (const sd of stockDeductions) {
        const item = (window.gItemsCache || []).find((it) => it.barcode === sd.barcode);
        if (item) item.currentStock = Math.max(0, Number(item.currentStock || 0) - sd.qty);
        if (typeof window.dbUpdateItemStock === 'function') await window.dbUpdateItemStock(sd.barcode, sd.qty);
      }

      window.gCart = [];
      window.gCurrentStudent = null;
      const stuInp = document.getElementById('pos-student-input');
      if (stuInp) stuInp.value = '';

      resetStudentCard();
      renderCart();
    } catch (err) {
      window.showToast('ERROR', 'အရောင်း အမှားဖြစ်ပေါ်ခဲ့သည်: ' + err.message);
    } finally {
      window.isSubmitting = false;
      if (btn) btn.disabled = false;
      if (typeof window.focusScanner === 'function') window.focusScanner();
    }
  }

  // ----------------------------------------------------------------------------
  // 6. POS THERMAL RECEIPT PRINTER (XSS-SAFE & STRICT MMT TIMESTAMP)
  // ----------------------------------------------------------------------------
  function printPosReceipt(invoiceNo, totalAmt, itemsSummary, method, student) {
    const formattedDateTime = typeof window.getMMTFullDateTimeString === 'function' ? window.getMMTFullDateTimeString() : getTodayMMT();
    const cashierName = (window.gSession && window.gSession.name) || 'Cashier';

    const studentInfoRow = student
      ? `<tr><td colspan="2">Student: [${esc(student.fyid || student.studentId)}] ${esc(student.name)}</td></tr>`
      : '';

    const slipHtml = `
      <!DOCTYPE html><html><head><title>Receipt - ${esc(invoiceNo)}</title>
      <style>
        @page { size: 80mm auto; margin: 0; }
        body { font-family: -apple-system, sans-serif; font-size: 11px; width: 72mm; margin: 0 auto; padding: 10px 0; color: #000; }
        .center { text-align: center; }
        .line { border-top: 1px dashed #000; margin: 6px 0; }
        table { width: 100%; border-collapse: collapse; font-size: 11px; }
        td { padding: 2px 0; vertical-align: top; }
      </style></head><body>
        <div class="center">
          <h3 style="margin:0; font-size:14px; font-weight:900;">GOLDEN SCHOOL CANTEEN</h3>
          <p style="margin:2px 0;">Official Sales Receipt</p>
        </div>
        <div class="line"></div>
        <table>
          <tr><td>Inv: ${esc(invoiceNo)}</td><td style="text-align:right;">${esc(formattedDateTime)}</td></tr>
          <tr><td>Cashier: ${esc(cashierName)}</td><td style="text-align:right;">${method === 'Cash' ? 'Cash' : 'Wallet'}</td></tr>
          ${studentInfoRow}
        </table>
        <div class="line"></div>
        <p style="margin:4px 0; font-size:11px;"><strong>Items:</strong> ${esc(itemsSummary)}</p>
        <div class="line"></div>
        <table>
          <tr style="font-size:13px; font-weight:900;">
            <td>TOTAL PAID:</td>
            <td style="text-align:right;">${Number(totalAmt).toLocaleString()} MMK</td>
          </tr>
        </table>
        <div class="line"></div>
        <div class="center" style="font-size:10px; margin-top:8px;">
          <p style="margin:0;">ကျေးဇူးတင်ပါသည် / Thank You!</p>
        </div>
      </body></html>
    `;

    const w = window.open('', '_blank', 'width=350,height=500');
    if (!w) return;
    w.document.write(slipHtml);
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); w.close(); }, 350);
  }

  // ----------------------------------------------------------------------------
  // 7. WINDOW GLOBAL EXPORTS
  // ----------------------------------------------------------------------------
  window.setPaymentMode = setPaymentMode;
  window.lookupStudentRadar = lookupStudentRadar;
  window.renderStudentCard = renderStudentCard;
  window.resetStudentCard = resetStudentCard;
  window.handleBarcodeInput = handleBarcodeInput;
  window.selectDropdownItem = selectDropdownItem;
  window.searchAndAddItem = searchAndAddItem;
  window.clearCart = clearCart;
  window.changeCartQty = changeCartQty;
  window.setCartQty = setCartQty;
  window.removeCartItem = removeCartItem;
  window.executeCheckout = executeCheckout;
  window.printPosReceipt = printPosReceipt;

})(window);