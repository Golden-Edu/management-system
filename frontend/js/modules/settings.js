/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM — SYSTEM SETTINGS & MAINTENANCE MODULE
 * File: frontend/js/modules/settings.js
 * 
 * Features:
 *   1. COA Manager: CRUD for Chart of Accounts (Categories & Sub-Categories),
 *      account_type & is_pl_impact guards, auto-busts COAUI cache.
 *   2. Balances Control: Opening balance maintenance and batch recalculation.
 *   3. Old Multi-Tab Excel Importer: Chunked batch uploads (150 rows/chunk)
 *      with SheetJS integration and live progress tracking.
 *   4. Yearly ZIP Backup & Restore: JSZip-powered full database export & restore.
 *   5. D1 Quota & System Health: Real-time DB stats and table row audits.
 * ==============================================================================
 */

(function (window) {
  'use strict';

  // Global Core Contracts
  const Utils = window.Utils || {};
  const UI = window.UI || {};

  /* ==========================================================================
   * 1. CHART OF ACCOUNTS (COA) MANAGER SUB-MODULE
   * ========================================================================== */
  const COAManager = {
    state: {
      page: 1,
      limit: 20,
      totalRows: 0,
      search: '',
      typeFilter: 'ALL',
      scopeFilter: 'ALL',
      statusFilter: 'ALL' // ALL, 1 (active), 0 (inactive)
    },

    init: function () {
      this.bindEvents();
      this.loadAccounts(1);
    },

    bindEvents: function () {
      const searchInput = document.getElementById('coa-search-input');
      if (searchInput) {
        let debounce;
        searchInput.addEventListener('input', (e) => {
          clearTimeout(debounce);
          debounce = setTimeout(() => {
            this.state.search = (e.target.value || '').trim();
            this.loadAccounts(1);
          }, 350);
        });
      }

      const typeFilter = document.getElementById('coa-type-filter');
      if (typeFilter) {
        typeFilter.addEventListener('change', (e) => {
          this.state.typeFilter = e.target.value;
          this.loadAccounts(1);
        });
      }

      const scopeFilter = document.getElementById('coa-scope-filter');
      if (scopeFilter) {
        scopeFilter.addEventListener('change', (e) => {
          this.state.scopeFilter = e.target.value;
          this.loadAccounts(1);
        });
      }

      const statusFilter = document.getElementById('coa-status-filter');
      if (statusFilter) {
        statusFilter.addEventListener('change', (e) => {
          this.state.statusFilter = e.target.value;
          this.loadAccounts(1);
        });
      }

      const addBtn = document.getElementById('coa-btn-add');
      if (addBtn) {
        addBtn.addEventListener('click', () => this.openModal(null));
      }

      const form = document.getElementById('coa-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.saveAccount();
        });
      }
    },

    loadAccounts: async function (targetPage = 1) {
      this.state.page = targetPage;
      const tbody = document.getElementById('coa-table-body');
      if (!tbody) return;

      tbody.innerHTML = `<tr><td colspan="9" class="text-center py-4 text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Loading Chart of Accounts...</td></tr>`;

      try {
        const payload = {
          search: this.state.search,
          accountType: this.state.typeFilter,
          bookScope: this.state.scopeFilter,
          status: this.state.statusFilter,
          page: this.state.page,
          limit: this.state.limit
        };

        const res = await window.callApi('getCoaAccountsList', payload, 'POST');
        if (!res || !res.success) {
          throw new Error(res ? res.message : 'Failed to retrieve COA accounts');
        }

        this.state.totalRows = Number(res.totalRows || 0);
        this.renderTable(res.data || []);
        this.renderPagination();
      } catch (err) {
        console.error('[Settings:COA] loadAccounts error:', err);
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-danger py-3">Error: ${Utils.escapeHtml(err.message)}</td></tr>`;
      }
    },

    renderTable: function (accounts) {
      const tbody = document.getElementById('coa-table-body');
      if (!tbody) return;

      if (!accounts || accounts.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-muted py-4">No Chart of Accounts found matching criteria.</td></tr>`;
        return;
      }

      const startIndex = (this.state.page - 1) * this.state.limit;
      let html = '';

      accounts.forEach((acc, idx) => {
        const displayNo = startIndex + idx + 1;
        const isLocked = Number(acc.is_system_locked) === 1;
        const isActive = Number(acc.is_active) === 1;
        const isPl = Number(acc.is_pl_impact) === 1;

        html += `
          <tr data-id="${acc.id}" class="${!isActive ? 'table-light opacity-75' : ''}">
            <td class="text-center text-muted">${displayNo}</td>
            <td class="fw-bold font-monospace text-primary">${Utils.escapeHtml(acc.account_code || '')}</td>
            <td>
              ${typeof window.formatAccountTypeBadgeHtml === 'function' 
                ? window.formatAccountTypeBadgeHtml(acc.account_type, acc.account_type) 
                : `<span class="badge bg-secondary">${Utils.escapeHtml(acc.account_type || '')}</span>`}
            </td>
            <td class="fw-semibold">${Utils.escapeHtml(acc.category || '')}</td>
            <td>${Utils.escapeHtml(acc.sub_category || '')}</td>
            <td><span class="badge bg-light text-dark border">${Utils.escapeHtml(acc.book_scope || 'GLOBAL')}</span></td>
            <td class="text-center">
              ${isPl 
                ? '<span class="badge bg-success-subtle text-success border border-success"><i class="bi bi-check-circle-fill me-1"></i>P&amp;L (1)</span>' 
                : '<span class="badge bg-light text-muted border">Excluded (0)</span>'}
            </td>
            <td class="text-center">
              ${isActive 
                ? '<span class="badge bg-success">Active</span>' 
                : '<span class="badge bg-secondary">Disabled</span>'}
              ${isLocked ? '<span class="badge bg-dark ms-1" title="System Locked"><i class="bi bi-lock-fill"></i></span>' : ''}
            </td>
            <td class="text-center text-nowrap">
              <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 me-1" onclick="SettingsModule.coa.openModal(${Utils.escapeJsAttr(JSON.stringify(acc))})">
                <i class="bi bi-pencil"></i>
              </button>
              ${!isLocked ? `
                <button type="button" class="btn btn-sm btn-outline-${isActive ? 'warning' : 'success'} py-0 px-2 me-1" onclick="SettingsModule.coa.toggleStatus(${acc.id}, ${isActive ? 0 : 1})" title="${isActive ? 'Deactivate' : 'Activate'}">
                  <i class="bi bi-${isActive ? 'pause-circle' : 'play-circle'}"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="SettingsModule.coa.deleteAccount(${acc.id})" title="Delete">
                  <i class="bi bi-trash"></i>
                </button>
              ` : `
                <button type="button" class="btn btn-sm btn-light py-0 px-2 disabled" title="System Locked Record"><i class="bi bi-shield-lock"></i></button>
              `}
            </td>
          </tr>
        `;
      });

      tbody.innerHTML = html;
    },

    renderPagination: function () {
      if (typeof UI.renderPaginationBar === 'function') {
        UI.renderPaginationBar({
          infoId: 'coa-pagination-info',
          prevId: 'coa-prev-page',
          nextId: 'coa-next-page',
          page: this.state.page,
          limit: this.state.limit,
          totalRows: this.state.totalRows,
          onPageChange: (newPage) => this.loadAccounts(newPage)
        });
      }
    },

    openModal: function (acc) {
      const modalElem = document.getElementById('coa-modal');
      const form = document.getElementById('coa-form');
      if (!modalElem || !form) return;

      form.reset();

      if (acc && acc.id) {
        document.getElementById('coa-modal-title').textContent = 'Edit Account / Sub-Category';
        document.getElementById('coa-account-id').value = acc.id;
        document.getElementById('coa-form-code').value = acc.account_code || '';
        document.getElementById('coa-form-code').readOnly = Number(acc.is_system_locked) === 1;
        document.getElementById('coa-form-type').value = acc.account_type || 'EXPENSE';
        document.getElementById('coa-form-category').value = acc.category || '';
        document.getElementById('coa-form-subcategory').value = acc.sub_category || '';
        document.getElementById('coa-form-scope').value = acc.book_scope || 'GLOBAL';
        document.getElementById('coa-form-reportgroup').value = acc.report_group || '';
        document.getElementById('coa-form-pl').checked = Number(acc.is_pl_impact) === 1;
        document.getElementById('coa-form-active').checked = Number(acc.is_active) === 1;
      } else {
        document.getElementById('coa-modal-title').textContent = 'Create New Chart of Account Entry';
        document.getElementById('coa-account-id').value = '';
        document.getElementById('coa-form-code').value = '';
        document.getElementById('coa-form-code').readOnly = false;
        document.getElementById('coa-form-type').value = 'EXPENSE';
        document.getElementById('coa-form-category').value = '';
        document.getElementById('coa-form-subcategory').value = '';
        document.getElementById('coa-form-scope').value = 'GLOBAL';
        document.getElementById('coa-form-reportgroup').value = '';
        document.getElementById('coa-form-pl').checked = true;
        document.getElementById('coa-form-active').checked = true;
      }

      if (window.bootstrap && window.bootstrap.Modal) {
        const modal = window.bootstrap.Modal.getOrCreateInstance(modalElem);
        modal.show();
      }
    },

    saveAccount: async function () {
      const id = document.getElementById('coa-account-id').value;
      const accountCode = (document.getElementById('coa-form-code').value || '').trim();
      const accountType = (document.getElementById('coa-form-type').value || '').trim();
      const category = (document.getElementById('coa-form-category').value || '').trim();
      const subCategory = (document.getElementById('coa-form-subcategory').value || '').trim();
      const bookScope = (document.getElementById('coa-form-scope').value || 'GLOBAL').trim();
      const reportGroup = (document.getElementById('coa-form-reportgroup').value || '').trim();
      const isPlImpact = document.getElementById('coa-form-pl').checked ? 1 : 0;
      const isActive = document.getElementById('coa-form-active').checked ? 1 : 0;

      if (!accountType || !category || !subCategory) {
        alert('Account Type, Category, and Sub-Category are strictly required.');
        return;
      }

      const payload = {
        id: id ? Number(id) : null,
        account_code: accountCode,
        account_type: accountType,
        category: category,
        sub_category: subCategory,
        book_scope: bookScope,
        report_group: reportGroup,
        is_pl_impact: isPlImpact,
        is_active: isActive
      };

      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const res = await window.callApi('saveCoaAccount', payload, 'POST');
        if (!res || !res.success) {
          throw new Error(res ? res.message : 'Failed to save COA account');
        }

        // Invalidate COA Caches so dropdown pickers update everywhere
        if (typeof window.clearAllApiCache === 'function') {
          window.clearAllApiCache();
        }

        if (typeof window.showToast === 'function') {
          window.showToast('success', 'Chart of Account entry saved successfully.');
        }

        const modalElem = document.getElementById('coa-modal');
        if (modalElem && window.bootstrap && window.bootstrap.Modal) {
          const modal = window.bootstrap.Modal.getInstance(modalElem);
          if (modal) modal.hide();
        }

        this.loadAccounts(this.state.page);
      } catch (err) {
        console.error('[Settings:COA] saveAccount error:', err);
        alert('Error saving account: ' + err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    },

    toggleStatus: async function (id, targetStatus) {
      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const res = await window.callApi('toggleCoaAccountStatus', { id: Number(id), is_active: targetStatus }, 'POST');
        if (!res || !res.success) throw new Error(res ? res.message : 'Failed to update account status');

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        if (typeof window.showToast === 'function') {
          window.showToast('success', targetStatus === 1 ? 'Account activated.' : 'Account disabled.');
        }

        this.loadAccounts(this.state.page);
      } catch (err) {
        console.error('[Settings:COA] toggleStatus error:', err);
        alert(err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    },

    deleteAccount: async function (id) {
      if (!confirm('Are you sure you want to delete this Sub-Category from Chart of Accounts? Ensure no existing ledger rows depend on it.')) {
        return;
      }

      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const res = await window.callApi('deleteCoaAccount', { id: Number(id) }, 'POST');
        if (!res || !res.success) throw new Error(res ? res.message : 'Cannot delete account');

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();
        if (typeof window.showToast === 'function') {
          window.showToast('success', 'Chart of Account deleted successfully.');
        }

        this.loadAccounts(this.state.page);
      } catch (err) {
        console.error('[Settings:COA] deleteAccount error:', err);
        alert(err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    }
  };


  /* ==========================================================================
   * 2. BALANCES CONTROL & RECALCULATION SUB-MODULE
   * ========================================================================== */
  const BalancesControl = {
    init: function () {
      this.bindEvents();
    },

    bindEvents: function () {
      const recalcBtn = document.getElementById('btn-recalculate-balances');
      if (recalcBtn) {
        recalcBtn.addEventListener('click', () => this.recalculateAllLedgers());
      }
    },

    recalculateAllLedgers: async function () {
      const proceed = confirm(
        'RECALCULATE LEDGER BALANCES:\n\n' +
        'This will verify and recompute cumulative balances and ledger meta statistics across Bank, Cash, Office, Kitchen, and SPMMS books.\n\n' +
        'Do you wish to proceed?'
      );
      if (!proceed) return;

      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const res = await window.callApi('recalculateAllBalances', {}, 'POST');
        if (!res || !res.success) {
          throw new Error(res ? res.message : 'Failed to recalculate balances');
        }

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();

        if (typeof window.showToast === 'function') {
          window.showToast('success', 'All ledger running balances and meta statistics verified successfully.');
        }

        alert('Recalculation Complete!\n\nAll ledger balances have been synchronized.');
      } catch (err) {
        console.error('[Settings:Balances] recalculate error:', err);
        alert('Balance Recalculation Error: ' + err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    }
  };


  /* ==========================================================================
   * 3. OLD MULTI-TAB EXCEL IMPORTER SUB-MODULE (13 Tabs / 5 Tabs)
   * ========================================================================== */
  const ExcelImporter = {
    state: {
      file: null,
      workbook: null,
      importing: false,
      batchSize: 150
    },

    init: function () {
      this.bindEvents();
    },

    bindEvents: function () {
      const fileInput = document.getElementById('excel-import-file');
      if (fileInput) {
        fileInput.addEventListener('change', (e) => {
          this.state.file = e.target.files[0] || null;
          const label = document.getElementById('excel-file-name-display');
          if (label) label.textContent = this.state.file ? this.state.file.name : 'No file chosen';
        });
      }

      const startBtn = document.getElementById('excel-btn-start-import');
      if (startBtn) {
        startBtn.addEventListener('click', () => this.startImport());
      }
    },

    startImport: async function () {
      if (this.state.importing) return;
      if (!this.state.file) {
        alert('Please choose an Excel (.xlsx) file first.');
        return;
      }
      if (!window.XLSX) {
        alert('Excel library (SheetJS) is not loaded. Please check your internet connection or script references.');
        return;
      }

      const confirmImport = confirm(
        'OLD EXCEL MULTI-TAB IMPORT:\n\n' +
        'This wizard will parse your workbook sheets, auto-map them to Chart of Accounts, and upload in batches of 150 rows.\n\n' +
        'Please do not close the browser tab until the upload finishes.'
      );
      if (!confirmImport) return;

      this.state.importing = true;
      this.updateProgress(1, 'Reading Excel file into memory...');

      try {
        const fileData = await this.readFileAsArrayBuffer(this.state.file);
        const workbook = window.XLSX.read(fileData, { type: 'array', cellDates: true });
        this.state.workbook = workbook;

        const sheetNames = workbook.SheetNames || [];
        this.logMessage(`Found ${sheetNames.length} sheets: ${sheetNames.join(', ')}`);

        // Process standard recognized sheets
        for (let i = 0; i < sheetNames.length; i++) {
          const sheetName = sheetNames[i];
          const worksheet = workbook.Sheets[sheetName];
          const rows = window.XLSX.utils.sheet_to_json(worksheet, { defval: '' });

          if (!rows || rows.length === 0) {
            this.logMessage(`Sheet "${sheetName}" is empty, skipping.`);
            continue;
          }

          const targetDomain = this.identifySheetDomain(sheetName);
          this.logMessage(`Processing sheet "${sheetName}" (${rows.length} rows) -> Target Domain: [${targetDomain}]`);

          await this.uploadSheetChunks(sheetName, targetDomain, rows);
        }

        this.updateProgress(100, 'All sheets successfully imported and mapped!');
        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();

        if (typeof window.showToast === 'function') {
          window.showToast('success', 'Excel migration completed successfully!');
        }
        alert('Excel Multi-Tab Data Migration completed successfully!');
      } catch (err) {
        console.error('[Settings:ExcelImporter] error:', err);
        this.logMessage(`CRITICAL ERROR: ${err.message}`, true);
        alert('Import Error: ' + err.message);
      } finally {
        this.state.importing = false;
      }
    },

    readFileAsArrayBuffer: function (file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = (e) => reject(new Error('Failed to read file'));
        reader.readAsArrayBuffer(file);
      });
    },

    identifySheetDomain: function (sheetName) {
      const s = sheetName.toLowerCase().trim();
      if (s.includes('bank')) return 'bank';
      if (s.includes('cash') && !s.includes('pm') && !s.includes('ca')) return 'cash';
      if (s.includes('office')) return 'office';
      if (s.includes('kitchen') || s.includes('kit')) return 'kitchen';
      if (s.includes('income') || s.includes('fee')) return 'income';
      if (s.includes('uniform')) return 'uniform';
      if (s.includes('payroll') || s.includes('salary')) return 'payroll';
      if (s.includes('student') && !s.includes('money')) return 'student';
      if (s.includes('pm') || s.includes('money') || s.includes('spmms')) return 'student_money';
      return 'generic_ledger';
    },

    uploadSheetChunks: async function (sheetName, domain, rows) {
      const totalRows = rows.length;
      const totalChunks = Math.ceil(totalRows / this.state.batchSize);

      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        const start = chunkIdx * this.state.batchSize;
        const end = Math.min(start + this.state.batchSize, totalRows);
        const chunkData = rows.slice(start, end);

        const pct = Math.round(((chunkIdx + 1) / totalChunks) * 100);
        this.updateProgress(pct, `Uploading ${sheetName}: batch ${chunkIdx + 1}/${totalChunks} (rows ${start + 1}-${end})...`);

        const payload = {
          sheetName: sheetName,
          targetDomain: domain,
          batchIndex: chunkIdx,
          totalBatches: totalChunks,
          rows: chunkData
        };

        const res = await window.callApi('importBatchLedgerData', payload, 'POST');
        if (!res || !res.success) {
          throw new Error(`Failed on ${sheetName} batch ${chunkIdx + 1}: ${res ? res.message : 'Unknown error'}`);
        }

        this.logMessage(`Uploaded ${sheetName} batch ${chunkIdx + 1}/${totalChunks} (${chunkData.length} rows inserted).`);
      }
    },

    updateProgress: function (pct, statusText) {
      const bar = document.getElementById('excel-import-progress-bar');
      const text = document.getElementById('excel-import-status-text');
      if (bar) {
        bar.style.width = `${pct}%`;
        bar.setAttribute('aria-valuenow', pct);
        bar.textContent = `${pct}%`;
      }
      if (text) text.textContent = statusText || '';
    },

    logMessage: function (msg, isErr = false) {
      const logArea = document.getElementById('excel-import-logs');
      if (!logArea) return;
      const line = document.createElement('div');
      line.className = isErr ? 'text-danger fw-bold' : 'text-muted small';
      line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
      logArea.appendChild(line);
      logArea.scrollTop = logArea.scrollHeight;
    }
  };


  /* ==========================================================================
   * 4. YEARLY ZIP BACKUP & RESTORE SUB-MODULE (JSZip)
   * ========================================================================== */
  const ZipBackupRestore = {
    init: function () {
      this.bindEvents();
    },

    bindEvents: function () {
      const backupBtn = document.getElementById('zip-btn-export-backup');
      if (backupBtn) {
        backupBtn.addEventListener('click', () => this.generateZipBackup());
      }

      const restoreBtn = document.getElementById('zip-btn-start-restore');
      if (restoreBtn) {
        restoreBtn.addEventListener('click', () => this.restoreZipBackup());
      }
    },

    generateZipBackup: async function () {
      if (!window.JSZip) {
        alert('JSZip library is not loaded. Cannot generate zip backup.');
        return;
      }

      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const fy = Utils.getCurrentAcademicYear ? Utils.getCurrentAcademicYear() : 'ALL';
        const res = await window.callApi('exportFullSystemBackup', { fy: fy }, 'POST');
        if (!res || !res.success || !res.data) {
          throw new Error(res ? res.message : 'Backend failed to package backup data');
        }

        const zip = new window.JSZip();
        const tables = res.data.tables || {};
        const meta = {
          exportDate: Utils.getMMTDateString ? Utils.getMMTDateString() : new Date().toISOString(),
          academicYear: fy,
          tableCounts: {},
          version: '2.0-modernized'
        };

        // Put each table JSON into the zip archive
        Object.keys(tables).forEach((tableName) => {
          const records = tables[tableName] || [];
          meta.tableCounts[tableName] = records.length;
          zip.file(`tables/${tableName}.json`, JSON.stringify(records, null, 2));
        });

        // Add manifest metadata file
        zip.file('backup_manifest.json', JSON.stringify(meta, null, 2));

        // Generate Zip File
        const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        const fileName = `Golden_ERP_Full_Backup_${fy}_${Utils.getMMTDateString ? Utils.getMMTDateString() : 'Export'}.zip`;

        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = fileName;
        link.click();

        if (typeof window.showToast === 'function') {
          window.showToast('success', `Yearly ZIP Backup created: ${fileName}`);
        }
      } catch (err) {
        console.error('[Settings:ZipBackup] error:', err);
        alert('ZIP Backup Failed: ' + err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    },

    restoreZipBackup: async function () {
      if (!window.JSZip) {
        alert('JSZip library is not loaded. Cannot read zip files.');
        return;
      }

      const fileInput = document.getElementById('zip-restore-file');
      const file = fileInput && fileInput.files ? fileInput.files[0] : null;

      if (!file) {
        alert('Please choose a valid .zip backup archive to restore.');
        return;
      }

      const confirmed = confirm(
        '⚠️ DANGER: FULL SYSTEM RESTORE ⚠️\n\n' +
        'Restoring this backup will insert or overwrite records from the selected archive.\n\n' +
        'Are you absolutely sure you want to proceed?'
      );
      if (!confirmed) return;

      try {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(true);

        const zip = new window.JSZip();
        const zipContent = await zip.loadAsync(file);

        const manifestFile = zipContent.file('backup_manifest.json');
        if (!manifestFile) {
          throw new Error('Invalid backup archive: missing backup_manifest.json');
        }

        const manifest = JSON.parse(await manifestFile.async('string'));
        const tablesFolder = zipContent.folder('tables');
        const restoredPayload = {
          manifest: manifest,
          tables: {}
        };

        const filePromises = [];
        tablesFolder.forEach((relativePath, fileObj) => {
          if (!fileObj.dir && relativePath.endsWith('.json')) {
            const tableName = relativePath.replace('.json', '');
            const p = fileObj.async('string').then((content) => {
              restoredPayload.tables[tableName] = JSON.parse(content);
            });
            filePromises.push(p);
          }
        });

        await Promise.all(filePromises);

        // Send to backend restore endpoint
        const res = await window.callApi('restoreSystemBackup', restoredPayload, 'POST');
        if (!res || !res.success) {
          throw new Error(res ? res.message : 'Backend restore process failed');
        }

        if (typeof window.clearAllApiCache === 'function') window.clearAllApiCache();

        if (typeof window.showToast === 'function') {
          window.showToast('success', 'System data restored successfully from backup.');
        }

        alert('Restoration Complete!\n\nThe backup data has been successfully imported.');
        window.location.reload();
      } catch (err) {
        console.error('[Settings:ZipRestore] error:', err);
        alert('Restore Failed: ' + err.message);
      } finally {
        if (typeof window.toggleLoading === 'function') window.toggleLoading(false);
      }
    }
  };


  /* ==========================================================================
   * 5. D1 MONITOR & SYSTEM HEALTH SUB-MODULE
   * ========================================================================== */
  const D1Monitor = {
    init: function () {
      this.bindEvents();
      this.loadHealthStats();
    },

    bindEvents: function () {
      const refreshBtn = document.getElementById('d1-btn-refresh-stats');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', () => this.loadHealthStats());
      }
    },

    loadHealthStats: async function () {
      const container = document.getElementById('d1-stats-container');
      if (!container) return;

      container.innerHTML = '<div class="text-center py-4 text-slate-500 text-xs"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Database statistics ဖတ်နေပါသည်...</div>';

      try {
        const res = await window.callApi('getDbUsageStats', { forceRefresh: true }, 'POST');
        if (!res || !res.success) throw new Error(res && res.message ? res.message : 'Failed to retrieve database stats');

        const stats = res.data || {};
        const tables = stats.tableStats || [];
        const fmt = (n) => (Utils.formatMoney ? Utils.formatMoney(Number(n || 0), 0) : String(n || 0));
        const sizeMb = (Number(stats.dbSizeBytes || 0) / (1024 * 1024)).toFixed(1);
        let totalRecords = 0;

        const rowsHtml = tables.map((t) => {
          const n = Number(t.total_rows || 0);
          totalRecords += n;
          return `<tr class="border-t border-slate-800/70">
            <td class="px-3 py-1.5 text-slate-200 font-semibold">${Utils.escapeHtml(t.table_name || '')}</td>
            <td class="px-3 py-1.5 text-right font-mono text-slate-200">${fmt(n)}</td>
            <td class="px-3 py-1.5 text-right text-slate-500">${Utils.escapeHtml(t.fy || 'All')}</td>
          </tr>`;
        }).join('');

        const card = (label, value, color) => `
          <div class="p-3 rounded-xl border border-slate-800 bg-slate-900/50">
            <p class="text-[10px] font-bold uppercase text-slate-500">${label}</p>
            <p class="text-base font-black mt-1 ${color}">${value}</p>
          </div>`;

        container.innerHTML = `
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            ${card('Total Indexed Records', fmt(totalRecords), 'text-sky-400')}
            ${card('Database Size', sizeMb + ' MB <span class="text-[10px] text-slate-500">(Free plan: 500 MB)</span>', 'text-emerald-400')}
            ${card('Database Engine', Utils.escapeHtml(stats.engine || 'Supabase Postgres'), 'text-white')}
          </div>
          <div class="overflow-x-auto rounded-lg border border-slate-800">
            <table class="w-full text-xs">
              <thead class="bg-slate-900/70"><tr>
                <th class="px-3 py-2 text-left text-[10px] font-extrabold uppercase text-slate-400">Table Name</th>
                <th class="px-3 py-2 text-right text-[10px] font-extrabold uppercase text-slate-400">Total Rows</th>
                <th class="px-3 py-2 text-right text-[10px] font-extrabold uppercase text-slate-400">Academic Year</th>
              </tr></thead>
              <tbody>${rowsHtml || '<tr><td colspan="3" class="px-3 py-6 text-center text-slate-500">Meta statistics မရှိသေးပါ</td></tr>'}</tbody>
            </table>
          </div>`;
      } catch (err) {
        console.error('[Settings:DbMonitor] loadHealthStats error:', err);
        container.innerHTML = `<div class="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs">Database stats ရယူရာတွင် အမှား: ${Utils.escapeHtml(err.message)}</div>`;
      }
    }
  };


  /* ==========================================================================
   * EXPOSE TO GLOBAL NAMESPACE
   * ========================================================================== */
  window.SettingsModule = {
    coa: COAManager,
    balances: BalancesControl,
    excel: ExcelImporter,
    backup: ZipBackupRestore,
    monitor: D1Monitor,
    initSettingsView: function () {
      COAManager.init();
      BalancesControl.init();
      ExcelImporter.init();
      ZipBackupRestore.init();
      D1Monitor.init();
    }
  };

})(window);