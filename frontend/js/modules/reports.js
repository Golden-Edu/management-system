// reports.js ထဲရှိ renderPayables function ကို အောက်ပါအတိုင်း ပြင်ပေးပါ-
    renderPayables: function (liab, vaultBalance) {
      const tbody = document.getElementById('dash-payables-body');
      const tfoot = document.getElementById('dash-payables-foot');
      if (!tbody) return;

      const items = liab.items || [];
      tbody.innerHTML = items.map((it, idx) => {
        const isOffice = Boolean(it.isOfficePayable);
        return `
          <tr class="hover:bg-slate-800/30 transition text-xs">
            <td class="py-2 px-3 text-slate-200">
              <span class="text-slate-500 font-mono text-[10px] mr-1.5">${idx + 1}.</span>
              ${esc(it.label)}
              ${isOffice ? '<span class="text-[9px] text-slate-500 ml-1">(Office Exp Book)</span>' : ''}
            </td>
            <td class="py-2 px-3 text-right font-mono font-bold text-rose-400">${money(it.amount)}</td>
          </tr>
        `;
      }).join('');

      if (tfoot) {
        tfoot.innerHTML = `
          <tr class="bg-[#0e172a] font-extrabold border-t-2 border-slate-700 text-xs">
            <td class="py-2.5 px-3 text-rose-300">Total</td>
            <td class="py-2.5 px-3 text-right font-mono text-rose-300">${money(liab.total)}</td>
          </tr>
          <tr class="bg-amber-500/10 font-extrabold border-t border-amber-500/20 text-xs">
            <td class="py-2.5 px-3 text-amber-300 flex items-center gap-2">
              <i class="fa-solid fa-wallet text-amber-400 text-xs"></i>
              <span>Student Money Balances</span>
            </td>
            <td class="py-2.5 px-3 text-right font-mono text-amber-300">${money(vaultBalance)}</td>
          </tr>
        `;
      }
    }
