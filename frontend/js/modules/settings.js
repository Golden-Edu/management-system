/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — SYSTEM SETTINGS & MAINTENANCE MODULE (V2.2 ADMIN CENTER)
 * File: frontend/js/modules/settings.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  const Utils = window.Utils || {};
  const UI = window.UI || {};

  const esc = (s) => (Utils.escapeHtml ? Utils.escapeHtml(String(s || '')) : String(s || ''));
  const toast = (type, msg) => { if (typeof window.showToast === 'function') window.showToast(type, msg); };
  const loading = (on) => { if (typeof window.toggleLoading === 'function') window.toggleLoading(on); };
  const currentFy = () => (Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : '2026-2027');

  /* ==========================================================================
   * 🌟 GLOBAL TAB SWITCHER (Accessible from HTML onclick and app.js)
   * ========================================================================== */
  window.switchSettingsSubTab = function (tabName) {
    const validTabs = ['mindfulness', 'export', 'supabase', 'users', 'permissions'];
    const activeTab = validTabs.includes(tabName) ? tabName : 'mindfulness';

    validTabs.forEach((k) => {
      const panel = document.getElementById('panel-settings-' + k);
      const btn = document.getElementById('btn-settings-tab-' + k);
      const isActive = (k === activeTab);

      if (panel) panel.classList.toggle('hidden', !isActive);
      if (btn) {
        btn.className = `px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap ${
          isActive
            ? 'bg-sky-500/10 text-white shadow-sm'
            : 'text-slate-400 hover:text-white hover:bg-slate-800/30'
        }`;
        btn.style.border = isActive ? '1.5px solid #38bdf8' : '1.5px solid transparent';
      }
    });

    if (activeTab === 'users' && window.SettingsModule?.users?.loadUsers) {
      window.SettingsModule.users.loadUsers();
    }
    if (activeTab === 'permissions' && window.SettingsModule?.permissions?.loadPolicies) {
      window.SettingsModule.permissions.loadPolicies();
    }
    if (activeTab === 'supabase' && window.SettingsModule?.monitor?.loadHealthStats) {
      window.SettingsModule.monitor.loadHealthStats();
    }
  };

  /* ==========================================================================
   * 1. BALANCES & RECALCULATION ENGINE SUB-MODULE
   * ========================================================================== */
  const BalancesControl = {
    init: function () {
      const recalcBtn = document.getElementById('btn-recalculate-balances');
      if (recalcBtn) {
        recalcBtn.onclick = () => this.recalculateAllLedgers();
      }
    },

    recalculateAllLedgers: async function () {
      const proceed = confirm(
        'RECALCULATE ALL LEDGER BALANCES:\n\n' +
        'စနစ်တစ်ခုလုံးရှိ Main Bank, Cash, Income, Office, Kitchen, HR Payroll နှင့် SPMMS စာအုပ်များ၏ Running Balances နှင့် Summary Stats များကို အစမှအဆုံး ပြန်လည်ညှိယူပါမည်။\n\n' +
        'ဆက်လက်လုပ်ဆောင်လိုပါသလား?'
      );
      if (!proceed) return;

      try {
        loading(true);
        const res = await window.callApi('recalculateAllBalances', { confirmAll: true }, 'POST');
        if (!res || !res.success) throw new Error(res?.message || 'Failed to recalculate balances');

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        toast('SUCCESS', 'စာအုပ်များအားလုံး၏ Running Balances များကို အောင်မြင်စွာ ပြန်လည်ညှိယူပြီးပါပြီ။');
        alert('Recalculation Complete!\n\nAll ledger balances have been synchronized.');
      } catch (err) {
        console.error('[Settings:Balances] recalculate error:', err);
        toast('ERROR', 'Recalculation Error: ' + err.message);
      } finally {
        loading(false);
      }
    }
  };

  /* ==========================================================================
   * 2. 3-PACKAGE EXCELJS EXPORT & ADMIN EMAIL DISPATCH
   * ========================================================================== */
  const ExportManager = {
    state: {
      availableFys: [],
      adminEmail: 'goldeneduprivateschool@gmail.com'
    },

    init: async function () {
      await this.loadInitialSettings();
      this.bindZipAndImportEvents();
    },

    loadInitialSettings: async function () {
      try {
        const res = await window.callApi('getSettingsData', {}, 'POST');
        if (res && res.success) {
          this.state.availableFys = res.availableFys || [];
          this.state.adminEmail = res.adminEmail || 'goldeneduprivateschool@gmail.com';

          const emailEl = document.getElementById('set-admin-email-display');
          if (emailEl) emailEl.textContent = this.state.adminEmail;

          const fySelect = document.getElementById('set-export-fy');
          if (fySelect) {
            const cur = currentFy();
            fySelect.innerHTML = `<option value="ALL">All Academic Years</option>` +
              this.state.availableFys.map((f) => `<option value="${esc(f)}" ${f === cur ? 'selected' : ''}>FY ${esc(f)}</option>`).join('');
          }
        }
      } catch (e) {
        console.warn('[Settings:Export] loadInitialSettings warning:', e);
      }
    },

    getSelectedFy: function () {
      const el = document.getElementById('set-export-fy');
      return el?.value || currentFy();
    },

    buildExcelWorkbook: async function (pkgData) {
      if (!window.ExcelJS) {
        throw new Error('ExcelJS library is loading. Please wait a moment and try again.');
      }

      const workbook = new window.ExcelJS.Workbook();
      workbook.creator = 'Golden ERP System';
      workbook.created = new Date();

      const sheets = pkgData.sheets || [];
      const fyLabel = pkgData.fyLabel || pkgData.fy || 'All FY';
      const nowStr = new Date().toLocaleDateString('en-GB') + ' ' + new Date().toLocaleTimeString('en-US');

      sheets.forEach((s) => {
        const sheetName = String(s.sheetName || s.title || 'Sheet').slice(0, 31);
        const ws = workbook.addWorksheet(sheetName, {
          views: [{ state: 'frozen', ySplit: 5 }]
        });

        // Row 1: Title
        ws.mergeCells('A1', 'E1');
        const titleCell = ws.getCell('A1');
        titleCell.value = String(s.title || sheetName).toUpperCase();
        titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FF0F172A' } };

        // Row 2: Subtitle / Export Metadata
        ws.mergeCells('A2', 'E2');
        const metaCell = ws.getCell('A2');
        metaCell.value = `Export Date: ${nowStr} | Academic Year: ${fyLabel} | System: Golden Education ERP`;
        metaCell.font = { name: 'Arial', size: 9, italic: true, color: { argb: 'FF64748B' } };

        // Row 3 & 4: Blank spacing
        ws.getRow(3).height = 8;
        ws.getRow(4).height = 8;

        // Row 5: Table Header
        const headerRow = ws.getRow(5);
        headerRow.values = s.headers || [];
        headerRow.height = 25;

        headerRow.eachCell((cell, colNum) => {
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF0E172A' }
          };
          cell.alignment = {
            vertical: 'middle',
            horizontal: (s.numericCols || []).includes(colNum - 1) ? 'right' : 'left'
          };
          cell.border = {
            top: { style: 'medium', color: { argb: 'FF334155' } },
            bottom: { style: 'medium', color: { argb: 'FF334155' } }
          };
        });

        // Data Rows starting from Row 6
        const numCols = s.numericCols || [];
        (s.rows || []).forEach((rowVals, rIdx) => {
          const row = ws.addRow(rowVals);
          row.height = 19;
          const isEven = rIdx % 2 === 0;

          row.eachCell((cell, colNum) => {
            cell.font = { name: 'Arial', size: 9.5 };
            cell.border = {
              bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }
            };

            const isNumeric = numCols.includes(colNum - 1) || typeof cell.value === 'number';
            if (isNumeric && typeof cell.value === 'number') {
              cell.alignment = { vertical: 'middle', horizontal: 'right' };
              cell.numFmt = '#,##0.00;[Red]-#,##0.00;"-"';
            } else {
              cell.alignment = { vertical: 'middle', horizontal: 'left' };
            }

            if (isEven) {
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFF8FAFC' }
              };
            }
          });
        });

        // Auto-fit column widths
        ws.columns.forEach((col, idx) => {
          const headerText = s.headers && s.headers[idx] ? String(s.headers[idx]) : '';
          let maxLen = headerText.length + 4;
          col.width = Math.min(42, Math.max(12, maxLen));
        });
      });

      return workbook;
    },

    exportPackageExcel: async function (packageKey) {
      const fy = this.getSelectedFy();
      loading(true);
      try {
        const res = await window.callApi('exportBackupPackage', { packageKey, fy }, 'POST');
        if (!res || !res.success) throw new Error(res?.message || 'Package export failed');

        const workbook = await this.buildExcelWorkbook(res);
        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

        const todayStr = Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
        const cleanFy = String(fy).replace(/\s+/g, '_');
        const filename = `Golden_ERP_${packageKey}_${cleanFy}_${todayStr}.xlsx`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);

        toast('SUCCESS', `${res.packageTitle || packageKey} (.xlsx) အောင်မြင်စွာ ဒေါင်းလုဒ်ဆွဲပြီးပါပြီ။`);
      } catch (err) {
        console.error('[Settings:Export] exportPackageExcel error:', err);
        toast('ERROR', 'Excel Export Error: ' + err.message);
      } finally {
        loading(false);
      }
    },

    sendPackageEmail: async function (packageKey) {
      const fy = this.getSelectedFy();
      const targetEmail = this.state.adminEmail;

      const confirmed = confirm(
        `SEND BACKUP TO ADMIN EMAIL:\n\n` +
        `Package: ${packageKey.toUpperCase()}\n` +
        `Fiscal Year: ${fy}\n` +
        `Recipient: ${targetEmail}\n\n` +
        `Styled Excel (.xlsx) Backup ကို Admin Email သို့ ပို့ဆောင်လိုပါသလား?`
      );
      if (!confirmed) return;

      loading(true);
      try {
        const res = await window.callApi('exportBackupPackage', { packageKey, fy }, 'POST');
        if (!res || !res.success) throw new Error(res?.message || 'Package export failed');

        const workbook = await this.buildExcelWorkbook(res);
        const buffer = await workbook.xlsx.writeBuffer();

        let binary = '';
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const excelBase64 = btoa(binary);

        const todayStr = Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
        const fileName = `Golden_ERP_${packageKey}_${String(fy).replace(/\s+/g, '_')}_${todayStr}.xlsx`;

        const emailRes = await window.callApi('sendGroupEmailBackupByFy', {
          packageKey,
          fy,
          excelBase64,
          fileName
        }, 'POST');

        if (!emailRes || !emailRes.success) throw new Error(emailRes?.message || 'Email dispatch failed');
        toast('SUCCESS', emailRes.message || 'Admin Email သို့ အောင်မြင်စွာ ပို့ဆောင်ပြီးပါပြီ။');
      } catch (err) {
        console.error('[Settings:Export] sendPackageEmail error:', err);
        toast('ERROR', 'Email Send Error: ' + err.message);
      } finally {
        loading(false);
      }
    },

    bindZipAndImportEvents: function () {
      const zipBtn = document.getElementById('zip-btn-export-backup');
      if (zipBtn) zipBtn.onclick = () => window.SettingsModule?.backup?.generateZipBackup();

      const importInput = document.getElementById('excel-import-file');
      if (importInput) {
        importInput.onchange = (e) => {
          const file = e.target.files[0];
          if (file && window.SettingsModule?.excel) {
            window.SettingsModule.excel.state.file = file;
            window.SettingsModule.excel.startImport();
          }
        };
      }
    }
  };

  /* ==========================================================================
   * 3. SUPABASE 500 MB POSTGRES MONITOR & BILLING ALERT
   * ========================================================================== */
  const SupabaseMonitor = {
    loadHealthStats: async function () {
      const container = document.getElementById('supa-stats-container');
      if (!container) return;

      container.innerHTML = '<div class="text-center py-10 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading Supabase PostgreSQL usage metrics...</div>';

      try {
        const res = await window.callApi('getDbUsageStats', { forceRefresh: true }, 'POST');
        if (!res || !res.success) throw new Error(res?.message || 'Failed to retrieve database stats');

        const d = res.data || {};
        const storage = d.storage || {};
        const health = d.health || {};
        const records = d.records || {};
        const tables = records.breakdown || [];

        const usedMb = Number(storage.usedMB || 0);
        const maxMb = Number(storage.maxMB || 500);
        const pct = Math.min(100, Number(storage.usagePercentage || ((usedMb / maxMb) * 100).toFixed(1)));
        const remainMb = Number(storage.remainingMB || Math.max(0, maxMb - usedMb).toFixed(1));
        const totalRows = Number(records.totalRows || 0).toLocaleString('en-US');

        const progressColor = pct >= 85 ? 'bg-rose-500' : (pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500');
        const statusIcon = pct >= 85 ? 'fa-triangle-exclamation text-rose-400' : (pct >= 70 ? 'fa-circle-exclamation text-amber-400' : 'fa-circle-check text-emerald-400');

        const rowsHtml = tables.map((t) => {
          const count = Number(t.rowCount || 0);
          return `
            <tr class="border-t border-slate-800/60 hover:bg-slate-800/25 transition">
              <td class="py-2 px-3 text-slate-200 font-semibold">${esc(t.tableName)}</td>
              <td class="py-2 px-3 font-mono text-slate-400 text-xs">${esc(t.tableKey)}</td>
              <td class="py-2 px-3 text-right font-mono font-bold text-slate-100">${count.toLocaleString('en-US')}</td>
            </tr>
          `;
        }).join('');

        container.innerHTML = `
          <!-- Top 4 Summary Cards -->
          <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div class="p-4 rounded-xl border border-slate-800 bg-[#0c1322]">
              <p class="text-[10px] font-bold uppercase text-slate-500">Storage Used</p>
              <h3 class="text-base font-black font-mono text-white mt-1">${usedMb} MB <span class="text-[10px] text-slate-500 font-normal">/ 500 MB</span></h3>
            </div>
            <div class="p-4 rounded-xl border border-slate-800 bg-[#0c1322]">
              <p class="text-[10px] font-bold uppercase text-slate-500">Free Tier Usage</p>
              <h3 class="text-base font-black font-mono ${health.statusColor || 'text-emerald-400'} mt-1">${pct}%</h3>
            </div>
            <div class="p-4 rounded-xl border border-slate-800 bg-[#0c1322]">
              <p class="text-[10px] font-bold uppercase text-slate-500">Remaining Free Space</p>
              <h3 class="text-base font-black font-mono text-sky-400 mt-1">${remainMb} MB</h3>
            </div>
            <div class="p-4 rounded-xl border border-slate-800 bg-[#0c1322]">
              <p class="text-[10px] font-bold uppercase text-slate-500">Total Indexed Rows</p>
              <h3 class="text-base font-black font-mono text-indigo-300 mt-1">${totalRows}</h3>
            </div>
          </div>

          <!-- Billing Status Alert Box -->
          <div class="p-4 rounded-xl border ${pct >= 85 ? 'border-rose-500/40 bg-rose-500/10' : (pct >= 70 ? 'border-amber-500/40 bg-amber-500/10' : 'border-emerald-500/30 bg-emerald-50/5')} space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-black uppercase flex items-center gap-2 ${health.statusColor || 'text-emerald-400'}">
                <i class="fa-solid ${statusIcon}"></i>
                <span>Billing Status: ${esc(health.status || 'HEALTHY')}</span>
              </span>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black ${health.badgeClass || 'bg-emerald-500/15 text-emerald-400'}">
                ${pct < 70 ? 'Bill ဆောင်ရန် မလိုသေးပါ (Free Safe)' : (pct < 85 ? 'သတိပြုရန် (Warning)' : 'Upgrade လိုအပ်သည်')}
              </span>
            </div>

            <!-- Progress Bar -->
            <div class="w-full bg-slate-800/80 rounded-full h-3 overflow-hidden border border-slate-700">
              <div class="h-full ${progressColor} text-[9px] font-black text-center text-white transition-all duration-500" style="width: ${pct}%;"></div>
            </div>

            <p class="text-xs text-slate-300 leading-relaxed pt-1">
              ${esc(health.message || '')}
            </p>
            <p class="text-[10px] text-slate-500 font-mono">
              💡 ${esc(health.billingNote || 'Supabase Free Plan: 500 MB DB storage cap. When reaching 100%, upgrade to Pro ($25/mo for 8 GB).')}
            </p>
          </div>

          <!-- Table Breakdown -->
          <div class="space-y-2 pt-1">
            <div class="flex justify-between items-center px-1">
              <span class="text-xs font-black uppercase text-slate-300">Database Tables Row Count (${tables.length} Tables)</span>
              <button type="button" onclick="window.SettingsModule?.monitor?.loadHealthStats()" class="g-act-btn border border-slate-700 text-[11px] h-7 px-2">
                <i class="fa-solid fa-rotate text-[10px]"></i> Refresh Metrics
              </button>
            </div>

            <div class="overflow-x-auto rounded-xl border border-slate-800 bg-[#0c1322]">
              <table class="w-full text-xs">
                <thead class="bg-[#0e172a]">
                  <tr>
                    <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">TABLE NAME</th>
                    <th class="py-2.5 px-3 text-left text-[10px] font-extrabold uppercase text-slate-400">DATABASE KEY</th>
                    <th class="py-2.5 px-3 text-right text-[10px] font-extrabold uppercase text-slate-400">TOTAL RECORDS</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/40 text-slate-200">
                  ${rowsHtml}
                </tbody>
              </table>
            </div>
          </div>
        `;
      } catch (err) {
        console.error('[Settings:Monitor] error:', err);
        container.innerHTML = `<div class="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">Database metrics ရယူရာတွင် အမှား: ${esc(err.message)}</div>`;
      }
    }
  };

  /* ==========================================================================
   * 4. USERS & PASSWORD MANAGEMENT SUB-MODULE
   * ========================================================================== */
  const UsersManager = {
    state: {
      users: []
    },

    loadUsers: async function () {
      const tbody = document.getElementById('set-users-table-body');
      if (!tbody) return;

      tbody.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading users...</td></tr>';

      try {
        const res = await window.callApi('getUsersList', {}, 'GET');
        if (!res || !res.success) throw new Error(res?.message || 'Failed to load users');

        this.state.users = res.data || [];
        this.renderUsersTable();
      } catch (err) {
        console.error('[Settings:Users] loadUsers error:', err);
        tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-rose-400 text-xs">Error: ${esc(err.message)}</td></tr>`;
      }
    },

    renderUsersTable: function () {
      const tbody = document.getElementById('set-users-table-body');
      if (!tbody) return;

      if (!this.state.users || this.state.users.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-slate-500 text-xs">အသုံးပြုသူ မရှိပါ။</td></tr>';
        return;
      }

      tbody.innerHTML = this.state.users.map((u, idx) => {
        const isActive = Number(u.is_active ?? 1) === 1;
        const isLocked = Boolean(u.is_locked || u.locked);
        const isAdmin = String(u.role || '').toLowerCase() === 'admin';

        return `
          <tr class="hover:bg-slate-800/30 transition text-xs border-b border-slate-800/40">
            <td class="text-center font-mono text-slate-500 py-2.5 px-3">${idx + 1}</td>
            <td class="font-bold text-white py-2.5 px-3 font-mono">${esc(u.username)}</td>
            <td class="text-slate-200 py-2.5 px-3">${esc(u.name || u.username)}</td>
            <td class="py-2.5 px-3">
              <span class="px-2 py-0.5 rounded text-[10px] font-bold font-mono ${isAdmin ? 'bg-indigo-500/20 text-indigo-300' : 'bg-slate-800 text-slate-300'}">
                ${esc(u.role)}
              </span>
            </td>
            <td class="text-center py-2.5 px-3">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${isActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}">
                ${isActive ? 'Active' : 'Disabled'}
              </span>
            </td>
            <td class="text-center py-2.5 px-3">
              ${isLocked
                ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 animate-pulse">Locked</span>'
                : '<span class="text-slate-500 text-[10px] font-mono">OK</span>'}
            </td>
            <td class="text-center py-2.5 px-3">
              <div class="flex items-center justify-center gap-1.5">
                <button type="button" onclick="openUserPwdModal('${esc(u.username)}', '${esc(u.role)}')"
                  class="px-2 py-1 bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 rounded text-[11px] font-bold transition flex items-center gap-1"
                  title="Change / Reset Password">
                  <i class="fa-solid fa-key text-[10px]"></i> Password
                </button>

                ${!isAdmin ? `
                  <button type="button" onclick="toggleUserStatus('${esc(u.username)}', ${isActive ? 1 : 0})"
                    class="px-2 py-1 ${isActive ? 'bg-rose-500/10 text-rose-400 hover:bg-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'} rounded text-[11px] font-bold transition"
                    title="${isActive ? 'Disable Account' : 'Activate Account'}">
                    ${isActive ? 'Disable' : 'Enable'}
                  </button>
                  ${isLocked ? `
                    <button type="button" onclick="unlockUserAccount('${esc(u.username)}')"
                      class="px-2 py-1 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 rounded text-[11px] font-bold transition"
                      title="Unlock Login">Unlock</button>
                  ` : ''}
                ` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    }
  };

  /* Password Modal Functions */
  window.openUserPwdModal = function (username, role) {
    const modal = document.getElementById('user-pwd-modal');
    if (!modal) return;
    document.getElementById('pwd-modal-username').value = username;
    document.getElementById('pwd-modal-user-display').textContent = username;
    document.getElementById('pwd-modal-role-display').textContent = role || 'User';
    document.getElementById('pwd-modal-input').value = '';
    modal.classList.remove('hidden');
  };

  window.closeUserPwdModal = function () {
    document.getElementById('user-pwd-modal')?.classList.add('hidden');
  };

  window.generateRandomPassword = function () {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789#@!';
    let pwd = '';
    for (let i = 0; i < 8; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const input = document.getElementById('pwd-modal-input');
    if (input) input.value = pwd;
    toast('INFO', `Password အသစ်ထုတ်ပေးပြီးပါပြီ: ${pwd}`);
  };

  window.copyPasswordToClipboard = function () {
    const val = document.getElementById('pwd-modal-input')?.value;
    if (!val) return;
    navigator.clipboard.writeText(val).then(() => {
      toast('SUCCESS', 'Password အား Clipboard သို့ ကူးယူပြီးပါပြီ။');
    });
  };

  window.submitAdminUserPassword = async function (e) {
    if (e && e.preventDefault) e.preventDefault();
    const username = document.getElementById('pwd-modal-username')?.value;
    const newPassword = document.getElementById('pwd-modal-input')?.value;
    if (!username || !newPassword) return;

    loading(true);
    try {
      const res = await window.callApi('adminResetUserPassword', { username, newPassword }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Password reset failed');

      closeUserPwdModal();
      toast('SUCCESS', `'${username}' ၏ Password အား အောင်မြင်စွာ ပြောင်းလဲပြီးပါပြီ။`);
    } catch (err) {
      toast('ERROR', 'Password Error: ' + err.message);
    } finally {
      loading(false);
    }
  };

  window.toggleUserStatus = async function (username, currentActive) {
    const targetStatus = currentActive === 1 ? 0 : 1;
    if (!confirm(`'${username}' အကောင့်အား ${targetStatus === 1 ? 'ဖွင့် (Enable)' : 'ပိတ် (Disable)'} ပြုလုပ်လိုပါသလား?`)) return;

    loading(true);
    try {
      const res = await window.callApi('toggleUserActive', { username, is_active: targetStatus }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Toggle failed');

      toast('SUCCESS', `'${username}' အား ${targetStatus === 1 ? 'ဖွင့်လှစ်ပြီးပါပြီ။' : 'ပိတ်သိမ်းပြီးပါပြီ။'}`);
      UsersManager.loadUsers();
    } catch (err) {
      toast('ERROR', 'Error: ' + err.message);
    } finally {
      loading(false);
    }
  };

  window.unlockUserAccount = async function (username) {
    loading(true);
    try {
      const res = await window.callApi('unlockUserAccount', { username }, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Unlock failed');

      toast('SUCCESS', `'${username}' အား Login Lock ဖြည်ပေးပြီးပါပြီ။`);
      UsersManager.loadUsers();
    } catch (err) {
      toast('ERROR', 'Unlock Error: ' + err.message);
    } finally {
      loading(false);
    }
  };

  /* ==========================================================================
   * 5. DYNAMIC ROLE PAGE PERMISSIONS MATRIX SUB-MODULE
   * ========================================================================== */
  const PermissionsManager = {
    state: {
      pages: [],
      roles: [],
      policies: [],
      currentRole: 'Accountant'
    },

    loadPolicies: async function () {
      const container = document.getElementById('set-perm-matrix-container');
      if (!container) return;

      container.innerHTML = '<div class="text-center py-8 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading permissions matrix...</div>';

      try {
        const res = await window.callApi('getAllRolePolicies', {}, 'GET');
        if (!res || !res.success) throw new Error(res?.message || 'Failed to load permissions');

        this.state.pages = res.pages || [];
        this.state.roles = res.roles || [];
        this.state.policies = res.policies || [];

        const sel = document.getElementById('set-perm-role-select');
        if (sel && sel.value) this.state.currentRole = sel.value;

        this.renderMatrix();
      } catch (err) {
        console.error('[Settings:Permissions] error:', err);
        container.innerHTML = `<div class="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">Permissions Error: ${esc(err.message)}</div>`;
      }
    },

    getCurrentPolicy: function () {
      const r = this.state.currentRole;
      return this.state.policies.find((p) => p.role === r) || {
        role: r,
        pages: {},
        canEdit: true,
        canDelete: true,
        canExport: true
      };
    },

    renderMatrix: function () {
      const container = document.getElementById('set-perm-matrix-container');
      if (!container) return;

      const policy = this.getCurrentPolicy();
      const pages = this.state.pages || [];
      const roleName = this.state.currentRole;

      const groups = {};
      pages.forEach((p) => {
        const g = p.group || 'General';
        if (!groups[g]) groups[g] = [];
        groups[g].push(p);
      });

      let groupsHtml = '';
      Object.keys(groups).forEach((gName) => {
        const pageItems = groups[gName];
        const pageChecks = pageItems.map((p) => {
          const isAllowed = Boolean(policy.pages && policy.pages[p.key]);
          return `
            <label class="flex items-center justify-between p-2.5 rounded-xl bg-[#080d1a] border border-slate-800/80 hover:border-slate-700 cursor-pointer transition">
              <span class="text-xs font-semibold text-slate-200">${esc(p.label)}</span>
              <input type="checkbox" data-page-key="${esc(p.key)}" ${isAllowed ? 'checked' : ''}
                class="perm-page-cb h-4 w-4 rounded accent-teal-400 cursor-pointer">
            </label>
          `;
        }).join('');

        groupsHtml += `
          <div class="space-y-2">
            <h4 class="text-[11px] font-black uppercase tracking-wider text-teal-400">${esc(gName)}</h4>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              ${pageChecks}
            </div>
          </div>
        `;
      });

      container.innerHTML = `
        <div class="space-y-5">
          <!-- Role Summary Header -->
          <div class="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span class="font-bold text-white text-sm">Role: <span class="text-teal-300 font-mono">${esc(roleName)}</span></span>
              <p class="text-[11px] text-slate-400 mt-0.5">ဤ Role ဝင်ရောက်ခွင့်ရမည့် စာမျက်နှာ (၁၅ ခု) နှင့် လုပ်ဆောင်ချက်များကို သတ်မှတ်ပါ။</p>
            </div>
            <div class="flex gap-2">
              <button type="button" onclick="toggleAllPagesForCurrentRole(true)" class="g-act-btn border border-slate-700 text-[11px] h-7 px-2">
                <i class="fa-solid fa-check-double text-emerald-400"></i> Select All
              </button>
              <button type="button" onclick="toggleAllPagesForCurrentRole(false)" class="g-act-btn border border-slate-700 text-[11px] h-7 px-2">
                <i class="fa-solid fa-xmark text-rose-400"></i> Uncheck All
              </button>
            </div>
          </div>

          <!-- Page Checkboxes by Category -->
          <div class="space-y-4">
            ${groupsHtml}
          </div>

          <!-- Global Action Permissions Strip -->
          <div class="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
            <span class="text-xs font-bold text-slate-300 uppercase block">Global Action Permissions (ဤ Role အတွက် လုပ်ပိုင်ခွင့်များ):</span>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <label class="flex items-center gap-2.5 p-2 rounded-lg bg-[#080d1a] border border-slate-800 cursor-pointer text-xs">
                <input type="checkbox" id="perm-can-edit" ${policy.canEdit !== false ? 'checked' : ''} class="h-4 w-4 rounded accent-indigo-500 cursor-pointer">
                <span class="font-bold text-slate-200">Can Add / Edit (စာရင်းသွင်း/ပြင်ဆင်ခွင့်)</span>
              </label>
              <label class="flex items-center gap-2.5 p-2 rounded-lg bg-[#080d1a] border border-slate-800 cursor-pointer text-xs">
                <input type="checkbox" id="perm-can-delete" ${policy.canDelete !== false ? 'checked' : ''} class="h-4 w-4 rounded accent-rose-500 cursor-pointer">
                <span class="font-bold text-rose-300">Can Delete (စာရင်းဖျက်သိမ်းခွင့်)</span>
              </label>
              <label class="flex items-center gap-2.5 p-2 rounded-lg bg-[#080d1a] border border-slate-800 cursor-pointer text-xs">
                <input type="checkbox" id="perm-can-export" ${policy.canExport !== false ? 'checked' : ''} class="h-4 w-4 rounded accent-sky-500 cursor-pointer">
                <span class="font-bold text-sky-300">Can Export CSV / Excel (ဒေါင်းလုဒ်ခွင့်)</span>
              </label>
            </div>
          </div>
        </div>
      `;
    }
  };

  window.onRolePolicySelectChange = function () {
    const sel = document.getElementById('set-perm-role-select');
    if (!sel) return;
    PermissionsManager.state.currentRole = sel.value;
    PermissionsManager.renderMatrix();
  };

  window.toggleAllPagesForCurrentRole = function (selectOn) {
    document.querySelectorAll('.perm-page-cb').forEach((cb) => {
      cb.checked = Boolean(selectOn);
    });
  };

  window.saveCurrentRolePolicy = async function () {
    const role = PermissionsManager.state.currentRole;
    if (!role) return;

    const pages = {};
    document.querySelectorAll('.perm-page-cb').forEach((cb) => {
      const key = cb.getAttribute('data-page-key');
      if (key) pages[key] = cb.checked;
    });

    const canEdit = Boolean(document.getElementById('perm-can-edit')?.checked);
    const canDelete = Boolean(document.getElementById('perm-can-delete')?.checked);
    const canExport = Boolean(document.getElementById('perm-can-export')?.checked);

    const updatedPolicy = { role, pages, canEdit, canDelete, canExport };

    loading(true);
    try {
      const res = await window.callApi('saveRolePolicies', updatedPolicy, 'POST');
      if (!res || !res.success) throw new Error(res?.message || 'Save failed');

      const idx = PermissionsManager.state.policies.findIndex((p) => p.role === role);
      if (idx !== -1) PermissionsManager.state.policies[idx] = updatedPolicy;
      else PermissionsManager.state.policies.push(updatedPolicy);

      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      toast('SUCCESS', `'${role}' Permissions များကို အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။`);
    } catch (err) {
      toast('ERROR', 'Permissions Save Error: ' + err.message);
    } finally {
      loading(false);
    }
  };

  // Global Action Helpers for HTML inline onclick
  window.exportPackageExcel = (pkg) => ExportManager.exportPackageExcel(pkg);
  window.sendPackageEmail = (pkg) => ExportManager.sendPackageEmail(pkg);

  /* ==========================================================================
   * EXPOSE TO GLOBAL NAMESPACE
   * ========================================================================== */
  window.SettingsModule = {
    balances: BalancesControl,
    export: ExportManager,
    monitor: SupabaseMonitor,
    users: UsersManager,
    permissions: PermissionsManager,
    backup: window.ZipBackupRestore || {},
    excel: window.ExcelImporter || {},
    initSettingsView: function () {
      BalancesControl.init();
      ExportManager.init();
      if (typeof window.switchSettingsSubTab === 'function') {
        window.switchSettingsSubTab('mindfulness');
      }
    }
  };

  window.loadSettingsData = function () {
    return ExportManager.loadInitialSettings();
  };

})(window);
