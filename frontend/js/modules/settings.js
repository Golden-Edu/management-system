/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - SYSTEM SETTINGS, BACKUP, SUPABASE MONITOR & RBAC (V2.3)
 * File: frontend/js/modules/settings.js
 * ==============================================================================
 */

(function (window) {
  'use strict';

  let gCurrentSettingsTab = 'mindfulness';
  let gSettingsData = null;
  let gUsersList = [];
  let gRolePoliciesState = {
    pages: [],
    roles: [],
    policies: []
  };

  const esc = (s) => (window.Utils?.escapeHtml ? window.Utils.escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c])));
  const escAttr = (s) => (window.Utils?.escapeJsAttr ? window.Utils.escapeJsAttr(s) : String(s ?? '').replace(/'/g, "\\'"));
  const toast = (type, msg) => { if (typeof window.showToast === 'function') window.showToast(type, msg); };
  const loading = (on) => { if (typeof window.toggleLoading === 'function') window.toggleLoading(on); };

  // ============================================================================
  // 1. TAB NAVIGATION & INITIALIZATION
  // ============================================================================

  function switchSettingsSubTab(tabName) {
    const validTabs = ['mindfulness', 'export', 'supabase', 'users', 'permissions'];
    const target = validTabs.includes(tabName) ? tabName : 'mindfulness';
    gCurrentSettingsTab = target;

    validTabs.forEach((t) => {
      const btn = document.getElementById(`btn-settings-tab-${t}`);
      const panel = document.getElementById(`panel-settings-${t}`);
      const isActive = (t === target);

      if (panel) panel.classList.toggle('hidden', !isActive);
      if (btn) {
        btn.className = isActive
          ? 'px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 bg-sky-500/10 text-white shadow-sm whitespace-nowrap'
          : 'px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 text-slate-400 hover:text-white hover:bg-slate-800/30 whitespace-nowrap';
        btn.style.border = isActive ? '1.5px solid #38bdf8' : '1.5px solid transparent';
      }
    });

    if (target === 'supabase') {
      const dbUsage = gSettingsData?.dbUsage || gSettingsData?.databaseUsage;
      if (dbUsage) renderSupabaseUsage(dbUsage);
      else loadSettingsData(true);
    } else if (target === 'users') {
      loadUsers();
    } else if (target === 'permissions') {
      loadRolePolicies();
    }
  }

  async function initSettingsView() {
    bindSettingsStaticHandlers();
    switchSettingsSubTab(gCurrentSettingsTab || 'mindfulness');
    await loadSettingsData(false);
  }

  function bindSettingsStaticHandlers() {
    const btnRecalc = document.getElementById('btn-recalculate-balances');
    if (btnRecalc && !btnRecalc.dataset.bound) {
      btnRecalc.dataset.bound = '1';
      btnRecalc.addEventListener('click', recalculateAllBalances);
    }

    const btnZipExport = document.getElementById('zip-btn-export-backup');
    if (btnZipExport && !btnZipExport.dataset.bound) {
      btnZipExport.dataset.bound = '1';
      btnZipExport.addEventListener('click', exportZipBackup);
    }

    const excelInput = document.getElementById('excel-import-file');
    if (excelInput && !excelInput.dataset.bound) {
      excelInput.dataset.bound = '1';
      excelInput.addEventListener('change', handleExcelImport);
    }
  }

  async function loadSettingsData(forceRefresh = false) {
    const token = localStorage.getItem('golden_auth_token');
    if (!token) return;

    try {
      loading(true);
      const res = await window.callApi('getSettingsData', { forceRefresh: Boolean(forceRefresh) }, 'GET');
      if (!res || !res.success) {
        throw new Error(res?.message || 'Settings data ရယူ၍ မရပါ။');
      }

      gSettingsData = res;
      populateExportFySelect(res.availableFys || []);

      const emailEl = document.getElementById('set-admin-email-display');
      if (emailEl && res.adminEmail) {
        emailEl.textContent = res.adminEmail;
      }

      const dbUsage = res.dbUsage || res.databaseUsage;
      if (dbUsage) {
        renderSupabaseUsage(dbUsage);
      }
    } catch (err) {
      console.error('[Settings] loadSettingsData error:', err);
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  function populateExportFySelect(fys = []) {
    const sel = document.getElementById('set-export-fy');
    if (!sel) return;

    const curFy = window.Utils?.getCurrentAcademicYear ? window.Utils.getCurrentAcademicYear() : '2026-2027';
    const list = Array.isArray(fys) && fys.length > 0 ? fys : [curFy];
    const prevVal = sel.value;

    let html = '<option value="ALL">All Academic Years</option>';
    list.forEach((fy) => {
      const clean = String(fy).replace(/^FY\s*/i, '').trim();
      html += `<option value="${esc(clean)}">FY ${esc(clean)}</option>`;
    });

    sel.innerHTML = html;
    if (prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
      sel.value = prevVal;
    } else if (Array.from(sel.options).some(o => o.value === curFy)) {
      sel.value = curFy;
    }
  }

  // ============================================================================
  // 2. SYSTEM BALANCE RECALCULATION ENGINE
  // ============================================================================

  async function recalculateAllBalances() {
    if (!confirm('စာရင်းအုပ်အားလုံး၏ Running Balances နှင့် Summary Stats များကို အစအဆုံး ပြန်လည်တွက်ချက် ညှိယူမည်မှာ သေချာပါသလား?')) {
      return;
    }

    const btn = document.getElementById('btn-recalculate-balances');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-sm"></i> <span>Recalculating All Ledgers...</span>';
    }

    try {
      loading(true);
      const res = await window.callApi('recalculateAllBalances', { confirmAll: true }, 'POST');
      if (res && res.success) {
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        toast('SUCCESS', res.message || 'စာရင်းလက်ကျန်များ အားလုံး ပြန်လည်ညှိယူပြီးပါပြီ။');
      } else {
        throw new Error(res?.message || 'Recalculation မအောင်မြင်ပါ။');
      }
    } catch (err) {
      toast('ERROR', err.message);
    } finally {
      loading(false);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // ============================================================================
  // 3. 3-PACKAGE STYLED EXCEL EXPORT & ADMIN EMAIL BACKUP
  // ============================================================================

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function safeUniqueSheetName(rawName, usedNames) {
    let base = String(rawName || 'Sheet').replace(/[\\/?*\[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let candidate = base;
    let counter = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const suffix = `_${counter++}`;
      candidate = base.slice(0, 31 - suffix.length) + suffix;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  }

  async function buildStyledExcelBuffer(pkgRes) {
    const sheets = pkgRes.sheets || [];
    const fyLabel = pkgRes.fyLabel || pkgRes.fy || 'All FY';
    const exportedAt = window.Utils?.getMMTFullDateTimeString
      ? window.Utils.getMMTFullDateTimeString()
      : new Date().toISOString();

    if (typeof window.ExcelJS !== 'undefined') {
      const wb = new window.ExcelJS.Workbook();
      wb.creator = 'Golden ERP System';
      wb.created = new Date();

      const usedNames = new Set();

      sheets.forEach((s) => {
        const ws = wb.addWorksheet(safeUniqueSheetName(s.sheetName || s.title, usedNames), {
          views: [{ state: 'frozen', ySplit: 5 }]
        });

        const headers = Array.isArray(s.headers) && s.headers.length > 0 ? s.headers : ['INFO'];
        const colCount = headers.length;
        const numColSet = new Set(Array.isArray(s.numericCols) ? s.numericCols : []);

        const r1 = ws.addRow([s.title || s.sheetName || 'GOLDEN ERP REPORT']);
        ws.mergeCells(1, 1, 1, Math.max(1, colCount));
        r1.height = 26;
        r1.getCell(1).font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
        r1.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        r1.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

        const r2 = ws.addRow([`Academic Year: ${fyLabel}`]);
        ws.mergeCells(2, 1, 2, Math.max(1, colCount));
        r2.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };

        const r3 = ws.addRow([`Generated At: ${exportedAt}`]);
        ws.mergeCells(3, 1, 3, Math.max(1, colCount));
        r3.getCell(1).font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };

        ws.addRow([]);

        const headerRow = ws.addRow(headers);
        headerRow.height = 22;
        headerRow.eachCell((cell, colNumber) => {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFF8FAFC' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
          cell.alignment = {
            vertical: 'middle',
            horizontal: numColSet.has(colNumber - 1) ? 'right' : 'left'
          };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FF334155' } },
            bottom: { style: 'medium', color: { argb: 'FF38BDF8' } }
          };
        });

        const rows = Array.isArray(s.rows) ? s.rows : [];
        const colWidths = headers.map((h) => Math.max(12, String(h || '').length + 4));

        rows.forEach((rowArr, rIdx) => {
          const normalized = headers.map((_, cIdx) => {
            const val = Array.isArray(rowArr) ? rowArr[cIdx] : '';
            if (val === null || val === undefined) return '';
            if (numColSet.has(cIdx) && val !== '' && !isNaN(Number(val))) {
              return Number(val);
            }
            return val;
          });

          const exRow = ws.addRow(normalized);
          const firstCellStr = String(normalized[0] || '').toLowerCase();
          const isTotalRow = firstCellStr === 'total' || firstCellStr === 'page total' || firstCellStr.startsWith('total ');

          exRow.eachCell((cell, colNumber) => {
            const cIdx = colNumber - 1;
            const len = String(cell.value ?? '').length + 3;
            if (len > colWidths[cIdx]) colWidths[cIdx] = Math.min(44, len);

            cell.font = {
              name: 'Calibri',
              size: 10,
              bold: isTotalRow
            };
            if (numColSet.has(cIdx) && typeof cell.value === 'number') {
              cell.numFmt = '#,##0';
              cell.alignment = { horizontal: 'right', vertical: 'middle' };
            } else {
              cell.alignment = { vertical: 'middle' };
            }
            if (isTotalRow) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
              cell.border = {
                top: { style: 'thin', color: { argb: 'FF64748B' } },
                bottom: { style: 'double', color: { argb: 'FF0F172A' } }
              };
            } else if (rIdx % 2 === 1) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            }
          });
        });

        colWidths.forEach((w, idx) => {
          ws.getColumn(idx + 1).width = Math.min(44, Math.max(11, w));
        });
      });

      return await wb.xlsx.writeBuffer();
    }

    if (typeof window.XLSX !== 'undefined') {
      const wb = window.XLSX.utils.book_new();
      const usedNames = new Set();
      sheets.forEach((s) => {
        const aoa = [
          [s.title || s.sheetName || 'REPORT'],
          [`Academic Year: ${fyLabel}`],
          [`Generated At: ${exportedAt}`],
          [],
          s.headers || [],
          ...(s.rows || [])
        ];
        const ws = window.XLSX.utils.aoa_to_sheet(aoa);
        window.XLSX.utils.book_append_sheet(wb, ws, safeUniqueSheetName(s.sheetName || s.title, usedNames));
      });
      return window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    }

    throw new Error('ExcelJS / SheetJS library မရရှိပါ။');
  }

  async function exportPackageExcel(packageKey) {
    const fySel = document.getElementById('set-export-fy')?.value || 'ALL';
    const fyParam = fySel === 'ALL' ? 'all' : fySel;

    try {
      loading(true);
      const res = await window.callApi('exportBackupPackage', {
        packageKey,
        fy: fyParam,
        forceRefresh: true
      }, 'POST');

      if (!res || !res.success || !Array.isArray(res.sheets)) {
        throw new Error(res?.message || 'Excel Package ဒေတာ ထုတ်ယူ၍ မရပါ။');
      }

      const buffer = await buildStyledExcelBuffer(res);
      const today = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
      const fileName = `Golden_ERP_${packageKey}_FY_${String(fySel).replace(/\s+/g, '_')}_${today}.xlsx`;

      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      toast('SUCCESS', `${res.packageTitle || packageKey} (${res.totalRecords || 0} rows) Excel (.xlsx) ထုတ်ယူပြီးပါပြီ။`);
    } catch (err) {
      console.error('[Settings] exportPackageExcel error:', err);
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  async function sendPackageEmail(packageKey) {
    const fySel = document.getElementById('set-export-fy')?.value || 'ALL';
    const fyParam = fySel === 'ALL' ? 'all' : fySel;

    if (!confirm(`'${packageKey.toUpperCase()}' Backup Package (${fySel}) အား Admin Email သို့ ပို့ဆောင်မည်လား?`)) {
      return;
    }

    try {
      loading(true);
      const pkgRes = await window.callApi('exportBackupPackage', {
        packageKey,
        fy: fyParam,
        forceRefresh: true
      }, 'POST');

      if (!pkgRes || !pkgRes.success) {
        throw new Error(pkgRes?.message || 'Backup package ဖန်တီး၍ မရပါ။');
      }

      let excelBase64 = '';
      const today = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
      const fileName = `Golden_ERP_${packageKey}_FY_${String(fySel).replace(/\s+/g, '_')}_${today}.xlsx`;

      try {
        const buf = await buildStyledExcelBuffer(pkgRes);
        if (buf && buf.byteLength < 3.2 * 1024 * 1024) {
          excelBase64 = arrayBufferToBase64(buf);
        }
      } catch (exErr) {
        console.warn('[Settings] Falling back to server CSV email attachment:', exErr.message);
      }

      const mailRes = await window.callApi('sendGroupEmailBackupByFy', {
        packageKey,
        fy: fyParam,
        excelBase64,
        fileName
      }, 'POST');

      if (mailRes && mailRes.success) {
        toast('SUCCESS', mailRes.message || 'Admin Email သို့ Backup ပို့ဆောင်ပြီးပါပြီ။');
      } else {
        throw new Error(mailRes?.message || 'Email ပို့ဆောင်မှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      console.error('[Settings] sendPackageEmail error:', err);
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  // ============================================================================
  // 4. FULL ZIP ARCHIVE BACKUP, RESTORE & LEGACY EXCEL IMPORTER
  // ============================================================================

  async function exportZipBackup() {
    if (typeof window.JSZip === 'undefined') {
      toast('ERROR', 'JSZip library မရှိသဖြင့် ZIP Backup ထုတ်၍ မရပါ။');
      return;
    }

    try {
      loading(true);
      const res = await window.callApi('exportFullSystemBackup', { forceRefresh: true }, 'POST');
      const tables = res?.data?.tables || res?.tables;
      if (!res || !res.success || !tables) {
        throw new Error(res?.message || 'Full system backup data ရယူ၍ မရပါ။');
      }

      const zip = new window.JSZip();
      const summary = {};

      Object.keys(tables).forEach((tbl) => {
        const rows = Array.isArray(tables[tbl]) ? tables[tbl] : [];
        summary[tbl] = rows.length;
        zip.file(`${tbl}.json`, JSON.stringify(rows, null, 2));
      });

      zip.file('manifest.json', JSON.stringify({
        exportedAt: new Date().toISOString(),
        version: '2.3-supabase',
        tables: summary
      }, null, 2));

      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const today = window.Utils?.getMMTDateString ? window.Utils.getMMTDateString() : new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Golden_ERP_Full_Backup_${today}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      toast('SUCCESS', `Database Tables (${Object.keys(tables).length}) ခုလုံးအား ZIP Backup ထုတ်ယူပြီးပါပြီ။`);
    } catch (err) {
      console.error('[Settings] exportZipBackup error:', err);
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  async function restoreZipBackup() {
    const input = document.getElementById('zip-restore-file');
    const file = input?.files?.[0];
    if (!file) return;

    if (typeof window.JSZip === 'undefined') {
      toast('ERROR', 'JSZip library မရှိသဖြင့် ZIP Restore ပြုလုပ်၍ မရပါ။');
      input.value = '';
      return;
    }

    if (!confirm(`"${file.name}" Archive မှ ဒေတာများကို Database ထဲသို့ Restore ထည့်သွင်းမည်မှာ သေချာပါသလား?\n(ရှိပြီးသား uniqueid များကို ထပ်မသွင်းဘဲ ကျော်သွားပါမည်)`)) {
      input.value = '';
      return;
    }

    try {
      loading(true);
      const zip = await window.JSZip.loadAsync(file);
      const tables = {};

      const entries = Object.keys(zip.files).filter((name) => {
        return name.endsWith('.json') && !name.includes('manifest.json') && !name.startsWith('__MACOSX');
      });

      for (const entryName of entries) {
        const cleanName = entryName.split('/').pop().replace(/\.json$/i, '');
        const text = await zip.files[entryName].async('string');
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) {
            tables[cleanName] = parsed;
          }
        } catch (e) { }
      }

      if (Object.keys(tables).length === 0) {
        throw new Error('ZIP ဖိုင်ထဲတွင် Restore လုပ်နိုင်သော Table JSON ဖိုင် မတွေ့ပါ။');
      }

      const res = await window.callApi('restoreSystemBackup', { tables }, 'POST');
      if (res && res.success) {
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        toast('SUCCESS', res.message || 'Restore ပြုလုပ်ပြီးပါပြီ။');
        await loadSettingsData(true);
      } else {
        throw new Error(res?.message || 'Restore မအောင်မြင်ပါ။');
      }
    } catch (err) {
      console.error('[Settings] restoreZipBackup error:', err);
      toast('ERROR', err.message);
    } finally {
      if (input) input.value = '';
      loading(false);
    }
  }

  function mapSheetNameToImportDomain(sheetName) {
    const s = String(sheetName || '').trim().toLowerCase();
    if (/main\s*bank|bank\s*book|^bank$/.test(s)) return 'bank';
    if (/main\s*cash|cash\s*book|^cash$/.test(s)) return 'cash';
    if (/office/.test(s)) return 'office';
    if (/kitchen/.test(s)) return 'kitchen';
    if (/payroll|salary/.test(s)) return 'payroll';
    return '';
  }

  async function handleExcelImport(e) {
    const input = e?.target || document.getElementById('excel-import-file');
    const file = input?.files?.[0];
    if (!file) return;

    if (typeof window.XLSX === 'undefined') {
      toast('ERROR', 'SheetJS (XLSX) library မရှိပါ။');
      input.value = '';
      return;
    }

    if (!confirm(`"${file.name}" Excel ဖိုင်မှ Ledger စာရင်းများကို Import တင်သွင်းမည်လား?`)) {
      input.value = '';
      return;
    }

    try {
      loading(true);
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });

      let totalImported = 0;
      const skippedSheets = [];
      const CHUNK = 150;

      for (const sheetName of wb.SheetNames) {
        const domain = mapSheetNameToImportDomain(sheetName);
        if (!domain) {
          skippedSheets.push(sheetName);
          continue;
        }

        const ws = wb.Sheets[sheetName];
        const rows = window.XLSX.utils.sheet_to_json(ws, { defval: '' });
        if (!rows || rows.length === 0) continue;

        const totalBatches = Math.ceil(rows.length / CHUNK);
        for (let b = 0; b < totalBatches; b++) {
          const slice = rows.slice(b * CHUNK, (b + 1) * CHUNK);
          const res = await window.callApi('importBatchLedgerData', {
            targetDomain: domain,
            rows: slice,
            batchIndex: b,
            totalBatches
          }, 'POST');

          if (res && res.success) {
            totalImported += Number(res.insertedCount || res.importedCount || 0);
          }
        }
      }

      if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
      if (skippedSheets.length > 0 && totalImported === 0) {
        toast('WARNING', `Import မလုပ်နိုင်ပါ — Sheet အမည်များ (${skippedSheets.join(', ')}) ကို Main 5 Books (Bank, Cash, Office, Kitchen, Payroll) အဖြစ် မသတ်မှတ်နိုင်ပါ။`);
      } else if (skippedSheets.length > 0) {
        toast('WARNING', `စုစုပေါင်း (${totalImported}) ကြောင်း Import ပြီးပါပြီ။ မပံ့ပိုးသော Sheets (${skippedSheets.join(', ')}) ကို ကျော်သွားပါသည်။`);
      } else {
        toast('SUCCESS', `Excel Import ပြီးဆုံးပါပြီ — စုစုပေါင်း (${totalImported}) ကြောင်း စစ်ဆေးတင်သွင်းပြီးပါပြီ။`);
      }
    } catch (err) {
      console.error('[Settings] handleExcelImport error:', err);
      toast('ERROR', 'Excel Import အမှား: ' + err.message);
    } finally {
      if (input) input.value = '';
      loading(false);
    }
  }

  // ============================================================================
  // 5. SUPABASE 500MB MONITOR & BILLING HEALTH VIEW
  // ============================================================================

  function renderSupabaseUsage(usage) {
    const container = document.getElementById('supa-stats-container');
    const dot = document.getElementById('supa-tab-dot');
    if (!container) return;

    const st = usage.storage || {};
    const rec = usage.records || {};
    const hl = usage.health || {};

    const pct = st.available ? Number(st.usagePercentage || 0) : 0;
    const status = String(hl.status || 'UNKNOWN').toUpperCase();

    if (dot) {
      dot.className = status === 'CRITICAL'
        ? 'w-2 h-2 rounded-full bg-rose-400 animate-ping ml-0.5'
        : (status === 'WARNING'
          ? 'w-2 h-2 rounded-full bg-amber-400 animate-pulse ml-0.5'
          : 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse ml-0.5');
    }

    const barColor = status === 'CRITICAL' ? 'bg-rose-500' : (status === 'WARNING' ? 'bg-amber-500' : 'bg-emerald-500');
    const breakdownRows = (rec.breakdown || []).map((t, i) => `
      <tr class="border-t border-slate-800/60 hover:bg-slate-800/30 text-xs">
        <td class="py-2 px-3 text-center font-mono text-slate-500">${i + 1}</td>
        <td class="py-2 px-3 font-bold text-slate-200">${esc(t.tableName)}</td>
        <td class="py-2 px-3 font-mono text-slate-400">${esc(t.tableKey)}</td>
        <td class="py-2 px-3 text-right font-mono font-bold text-sky-300">
          ${t.rowCount === null || t.rowCount === undefined ? 'Unknown' : Number(t.rowCount).toLocaleString('en-US')}
        </td>
      </tr>
    `).join('');

    container.innerHTML = `
      <div class="space-y-4">
        <div class="p-5 rounded-2xl bg-[#0c1322] border border-slate-800 shadow-xl space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-2">
                <i class="fa-solid fa-database text-sky-400"></i> ${esc(usage.engine || 'Supabase PostgreSQL')}
              </h3>
              <p class="text-[11px] mt-1 ${esc(hl.statusColor || 'text-emerald-400')} font-semibold">${esc(hl.message || '')}</p>
            </div>
            <span class="px-3 py-1 rounded-full text-[10px] font-black uppercase ${esc(hl.badgeClass || 'bg-emerald-500/15 text-emerald-400')}">
              ${esc(status)}
            </span>
          </div>

          <div class="space-y-1.5">
            <div class="flex justify-between text-xs font-mono">
              <span class="text-slate-300 font-bold">
                Used: ${st.available ? `${st.usedMB} MB (${st.usedKB} KB)` : 'Unavailable'}
              </span>
              <span class="text-slate-400">
                Free Tier Cap: ${st.maxMB || 500} MB (${st.available ? `${pct}%` : '-'})
              </span>
            </div>
            <div class="w-full h-3 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
              <div class="h-full ${barColor} transition-all duration-500" style="width: ${Math.min(100, Math.max(2, pct))}%;"></div>
            </div>
            <div class="flex justify-between text-[10px] text-slate-500">
              <span>${esc(hl.billingNote || '')}</span>
              <span class="font-mono text-slate-400">Remaining: ${st.available ? `${st.remainingMB} MB` : '-'}</span>
            </div>
          </div>
        </div>

        <div class="bg-[#0c1322] border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
          <div class="px-4 py-3 bg-[#0e172a] border-b border-slate-800 flex items-center justify-between">
            <h4 class="text-xs font-black uppercase tracking-wider text-slate-200">Table Records Breakdown</h4>
            <span class="text-xs font-mono font-bold text-emerald-400">
              Total Rows: ${rec.totalRows !== null && rec.totalRows !== undefined ? Number(rec.totalRows).toLocaleString('en-US') : 'Unknown'} (${rec.totalTables || 0} Tables)
            </span>
          </div>
          <div class="overflow-x-auto max-h-[380px]">
            <table class="w-full text-left border-collapse">
              <thead class="bg-slate-900/90 text-[10px] uppercase text-slate-400 font-bold">
                <tr>
                  <th class="py-2.5 px-3 w-12 text-center">NO</th>
                  <th class="py-2.5 px-3">MODULE / TABLE</th>
                  <th class="py-2.5 px-3">SQL TABLE KEY</th>
                  <th class="py-2.5 px-3 text-right">ESTIMATED ROWS</th>
                </tr>
              </thead>
              <tbody>${breakdownRows || '<tr><td colspan="4" class="py-6 text-center text-slate-500 text-xs">No table stats available.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  // ============================================================================
  // 6. USER ACCOUNTS & ADMIN PASSWORD MANAGEMENT
  // ============================================================================

  async function loadUsers() {
    const tbody = document.getElementById('set-users-table-body');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-slate-500"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading user accounts...</td></tr>';
    }

    try {
      const res = await window.callApi('getUsersList', { forceRefresh: true }, 'GET');
      if (!res || !res.success) {
        throw new Error(res?.message || 'User စာရင်း ရယူ၍ မရပါ။');
      }

      gUsersList = res.data || [];
      renderUsersTable();
    } catch (err) {
      console.error('[Settings] loadUsers error:', err);
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-rose-400">${esc(err.message)}</td></tr>`;
      toast('ERROR', err.message);
    }
  }

  function renderUsersTable() {
    const tbody = document.getElementById('set-users-table-body');
    if (!tbody) return;

    if (!gUsersList.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-slate-500">User စာရင်း မရှိပါ။</td></tr>';
      return;
    }

    const currentUser = String(localStorage.getItem('golden_user_name') || '').toLowerCase();

    tbody.innerHTML = gUsersList.map((u, idx) => {
      const isSelf = String(u.username || '').toLowerCase() === currentUser;
      const isActive = Boolean(u.isActive);
      const isLocked = Boolean(u.isLocked);

      const statusBadge = isActive
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-400">ACTIVE</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-400">DISABLED</span>';

      const lockBadge = isLocked
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 animate-pulse">LOCKED (${u.failCount || 5})</span>`
        : (u.failCount > 0
          ? `<span class="text-[10px] font-mono text-amber-400">${u.failCount} fails</span>`
          : '<span class="text-[10px] text-slate-500">Normal</span>');

      return `
        <tr class="hover:bg-slate-800/30 border-b border-slate-800/40 text-xs">
          <td class="py-2.5 px-3 text-center font-mono text-slate-500">${idx + 1}</td>
          <td class="py-2.5 px-3 font-mono font-bold text-white">${esc(u.username)}</td>
          <td class="py-2.5 px-3 font-semibold text-slate-200">${esc(u.name || u.username)}</td>
          <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 font-bold text-[10px]">${esc(u.role)}</span></td>
          <td class="py-2.5 px-3 text-center">${statusBadge}</td>
          <td class="py-2.5 px-3 text-center">${lockBadge}</td>
          <td class="py-2.5 px-3 text-center">
            <div class="flex items-center justify-center gap-2">
              <button type="button" onclick="openUserPwdModal('${escAttr(u.username)}', '${escAttr(u.role)}')"
                class="px-2 py-1 rounded bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 text-[10px] font-bold transition" title="Reset Password">
                <i class="fa-solid fa-key mr-1"></i>Reset
              </button>
              <button type="button" onclick="toggleUserActiveStatus('${escAttr(u.username)}', ${isActive})"
                ${isSelf ? 'disabled style="opacity:0.35;pointer-events:none;"' : ''}
                class="px-2 py-1 rounded ${isActive ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300' : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300'} text-[10px] font-bold transition"
                title="${isSelf ? 'Current Admin cannot be disabled' : (isActive ? 'Disable Account' : 'Enable Account')}">
                ${isActive ? 'Disable' : 'Enable'}
              </button>
              ${(isLocked || u.failCount > 0)
                ? `<button type="button" onclick="unlockUserLockout('${escAttr(u.username)}')"
                    class="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[10px] font-bold transition" title="Unlock Account">
                    <i class="fa-solid fa-unlock"></i>
                  </button>`
                : ''
              }
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function openUserPwdModal(username, role) {
    const modal = document.getElementById('user-pwd-modal');
    if (!modal) return;
    document.getElementById('pwd-modal-username').value = username || '';
    document.getElementById('pwd-modal-user-display').textContent = username || '';
    document.getElementById('pwd-modal-role-display').textContent = role || '';
    document.getElementById('pwd-modal-input').value = '';
    modal.classList.remove('hidden');
    setTimeout(() => document.getElementById('pwd-modal-input')?.focus(), 80);
  }

  function closeUserPwdModal() {
    document.getElementById('user-pwd-modal')?.classList.add('hidden');
  }

  function generateRandomPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$';
    let pwd = '';
    const arr = new Uint32Array(12);
    crypto.getRandomValues(arr);
    for (let i = 0; i < 12; i++) {
      pwd += chars[arr[i] % chars.length];
    }
    const inp = document.getElementById('pwd-modal-input');
    if (inp) inp.value = pwd;
  }

  async function copyPasswordToClipboard() {
    const val = document.getElementById('pwd-modal-input')?.value || '';
    if (!val) return toast('ERROR', 'Copy လုပ်ရန် Password မရှိသေးပါ။');
    try {
      await navigator.clipboard.writeText(val);
      toast('SUCCESS', 'Password ကို Clipboard သို့ Copy ကူးပြီးပါပြီ။');
    } catch (e) {
      toast('ERROR', 'Clipboard Copy မရပါ — ကိုယ်တိုင် Select မှတ်ပြီး Copy ကူးပါ။');
    }
  }

  async function submitAdminUserPassword(e) {
    if (e && e.preventDefault) e.preventDefault();
    const username = document.getElementById('pwd-modal-username')?.value.trim();
    const newPassword = document.getElementById('pwd-modal-input')?.value.trim();

    if (!username || !newPassword || newPassword.length < 6) {
      toast('ERROR', 'Password အသစ်သည် အနည်းဆုံး ၆ လုံး ရှိရပါမည်။');
      return;
    }

    try {
      loading(true);
      const res = await window.callApi('adminResetUserPassword', { username, newPassword }, 'POST');
      if (res && res.success) {
        closeUserPwdModal();
        toast('SUCCESS', res.message || 'Password Reset ပြီးပါပြီ။');
        await loadUsers();
      } else {
        throw new Error(res?.message || 'Password Reset မအောင်မြင်ပါ။');
      }
    } catch (err) {
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  async function toggleUserActiveStatus(username, currentActive) {
    const actionLabel = currentActive ? 'ပိတ်သိမ်း (Disable)' : 'ပြန်ဖွင့် (Enable)';
    if (!confirm(`"${username}" အကောင့်အား ${actionLabel} မည်မှာ သေချာပါသလား?`)) return;

    try {
      loading(true);
      const res = await window.callApi('toggleUserActive', { username, isActive: !currentActive }, 'POST');
      if (res && res.success) {
        toast('SUCCESS', res.message);
        await loadUsers();
      } else {
        throw new Error(res?.message || 'Status ပြောင်းလဲမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  async function unlockUserLockout(username) {
    try {
      loading(true);
      const res = await window.callApi('unlockUserAccount', { username }, 'POST');
      if (res && res.success) {
        toast('SUCCESS', res.message);
        await loadUsers();
      } else {
        throw new Error(res?.message || 'Unlock မအောင်မြင်ပါ။');
      }
    } catch (err) {
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  // ============================================================================
  // 7. DYNAMIC ROLE PAGE PERMISSIONS MATRIX
  // ============================================================================

  async function loadRolePolicies() {
    const box = document.getElementById('set-perm-matrix-container');
    if (box) {
      box.innerHTML = '<div class="text-center py-8 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Loading role permissions...</div>';
    }

    try {
      const res = await window.callApi('getAllRolePolicies', { forceRefresh: true }, 'GET');
      if (!res || !res.success) {
        throw new Error(res?.message || 'Permission စာရင်း ရယူ၍ မရပါ။');
      }

      gRolePoliciesState = {
        pages: res.pages || [],
        roles: res.roles || [],
        policies: res.policies || []
      };

      const sel = document.getElementById('set-perm-role-select');
      if (sel && gRolePoliciesState.roles.length > 0) {
        const prev = sel.value;
        sel.innerHTML = gRolePoliciesState.roles.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
        if (prev && gRolePoliciesState.roles.includes(prev)) sel.value = prev;
      }

      renderRolePolicyMatrix();
    } catch (err) {
      console.error('[Settings] loadRolePolicies error:', err);
      if (box) box.innerHTML = `<div class="p-4 text-rose-400 text-xs text-center">${esc(err.message)}</div>`;
      toast('ERROR', err.message);
    }
  }

  function onRolePolicySelectChange() {
    renderRolePolicyMatrix();
  }

  function getSelectedRolePolicy() {
    const roleName = document.getElementById('set-perm-role-select')?.value || gRolePoliciesState.roles[0] || 'Viewer';
    return gRolePoliciesState.policies.find(p => String(p.role).toLowerCase() === String(roleName).toLowerCase()) || null;
  }

  function renderRolePolicyMatrix() {
    const box = document.getElementById('set-perm-matrix-container');
    if (!box) return;

    const policy = getSelectedRolePolicy();
    if (!policy) {
      box.innerHTML = '<div class="text-center py-6 text-slate-500 text-xs">Policy data မတွေ့ပါ။</div>';
      return;
    }

    const groups = new Map();
    (gRolePoliciesState.pages || []).forEach((p) => {
      const grp = p.group || 'General';
      if (!groups.has(grp)) groups.set(grp, []);
      groups.get(grp).push(p);
    });

    const capsHtml = `
      <div class="p-4 rounded-xl bg-[#080d1a] border border-slate-800 space-y-2.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase tracking-wider text-teal-400">Action Capabilities — ${esc(policy.role)}</span>
          <span class="text-[10px] text-slate-500 font-mono">Admin role always has full access</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <label class="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 cursor-pointer">
            <input type="checkbox" ${policy.canEdit ? 'checked' : ''} onchange="window.SettingsModule.permissions.toggleCap('canEdit', this.checked)"
              class="h-4 w-4 rounded accent-emerald-500 cursor-pointer">
            <span class="font-bold text-slate-200">Can Add &amp; Edit (ပြင်ဆင်/သွင်း)</span>
          </label>
          <label class="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 cursor-pointer">
            <input type="checkbox" ${policy.canDelete ? 'checked' : ''} onchange="window.SettingsModule.permissions.toggleCap('canDelete', this.checked)"
              class="h-4 w-4 rounded accent-rose-500 cursor-pointer">
            <span class="font-bold text-slate-200">Can Delete (ဖျက်သိမ်းခွင့်)</span>
          </label>
          <label class="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 cursor-pointer">
            <input type="checkbox" ${policy.canExport ? 'checked' : ''} onchange="window.SettingsModule.permissions.toggleCap('canExport', this.checked)"
              class="h-4 w-4 rounded accent-sky-500 cursor-pointer">
            <span class="font-bold text-slate-200">Can Export CSV (ထုတ်ယူခွင့်)</span>
          </label>
        </div>
      </div>
    `;

    let pagesHtml = '<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">';
    groups.forEach((items, grpName) => {
      pagesHtml += `
        <div class="p-4 rounded-xl bg-[#080d1a] border border-slate-800 space-y-2.5">
          <h4 class="text-[11px] font-black uppercase tracking-wider text-indigo-300 border-b border-slate-800 pb-1.5">${esc(grpName)}</h4>
          <div class="space-y-2">
            ${items.map((p) => {
              const checked = Boolean(policy.pages && policy.pages[p.key]);
              return `
                <label class="flex items-center justify-between gap-2 text-xs text-slate-200 hover:text-white cursor-pointer">
                  <span>${esc(p.label)}</span>
                  <input type="checkbox" ${checked ? 'checked' : ''}
                    onchange="window.SettingsModule.permissions.togglePage('${escAttr(p.key)}', this.checked)"
                    class="h-4 w-4 rounded accent-sky-400 cursor-pointer">
                </label>
              `;
            }).join('')}
          </div>
        </div>
      `;
    });
    pagesHtml += '</div>';

    box.innerHTML = capsHtml + pagesHtml;
  }

  function toggleCap(capKey, checked) {
    const policy = getSelectedRolePolicy();
    if (!policy) return;
    policy[capKey] = Boolean(checked);
  }

  function togglePage(pageKey, checked) {
    const policy = getSelectedRolePolicy();
    if (!policy) return;
    policy.pages = policy.pages || {};
    policy.pages[pageKey] = Boolean(checked);
  }

  async function saveCurrentRolePolicy() {
    const policy = getSelectedRolePolicy();
    if (!policy) {
      toast('ERROR', 'သိမ်းဆည်းမည့် Role Policy မတွေ့ပါ။');
      return;
    }

    try {
      loading(true);
      const res = await window.callApi('saveRolePolicies', { policies: [policy] }, 'POST');
      if (res && res.success) {
        toast('SUCCESS', `${policy.role} ၏ Page Permissions များကို သိမ်းဆည်းပြီးပါပြီ။`);
      } else {
        throw new Error(res?.message || 'Permission သိမ်းဆည်းမှု မအောင်မြင်ပါ။');
      }
    } catch (err) {
      toast('ERROR', err.message);
    } finally {
      loading(false);
    }
  }

  // ============================================================================
  // 8. MODULE & GLOBAL EXPORTS
  // ============================================================================

  window.SettingsModule = {
    initSettingsView,
    loadSettingsData,
    switchSettingsSubTab,
    backup: {
      exportZipBackup,
      restoreZipBackup
    },
    users: {
      loadUsers
    },
    permissions: {
      loadRolePolicies,
      onRolePolicySelectChange,
      toggleCap,
      togglePage,
      saveCurrentRolePolicy
    }
  };

  window.switchSettingsSubTab = switchSettingsSubTab;
  window.loadSettingsData = loadSettingsData;
  window.exportPackageExcel = exportPackageExcel;
  window.sendPackageEmail = sendPackageEmail;
  window.onRolePolicySelectChange = onRolePolicySelectChange;
  window.saveCurrentRolePolicy = saveCurrentRolePolicy;
  window.openUserPwdModal = openUserPwdModal;
  window.closeUserPwdModal = closeUserPwdModal;
  window.generateRandomPassword = generateRandomPassword;
  window.copyPasswordToClipboard = copyPasswordToClipboard;
  window.submitAdminUserPassword = submitAdminUserPassword;
  window.toggleUserActiveStatus = toggleUserActiveStatus;
  window.unlockUserLockout = unlockUserLockout;

})(window);
