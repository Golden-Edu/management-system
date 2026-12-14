/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - FRONTEND CORE PURE UTILITIES (V2.0 SINGLE SOURCE OF TRUTH)
 * File: js/core/utils.js (Location: frontend/js/core/utils.js)
 *
 * 💡 Features:
 *   1. Zero-Dependency Pure Helpers (Eliminates Copy-Paste across 12+ module files)
 *   2. XSS-Safe DOM & Inline Attribute Escapers + CSV Formula Injection Defense
 *   3. Strict Myanmar Standard Time (MMT UTC+06:30) & Academic Fiscal Year Engine
 *   4. Accounting & Currency Formatters / Parsers (Parentheses & 2-Decimal Safe)
 *   5. Myanmar & English Gender Auto-Detector (100% Parity with Backend Core)
 *   6. Global I18n Myanmar-to-English Digit Auto-Normalizer (၀-၉ -> 0-9)
 * ==============================================================================
 */

(function (window) {
  'use strict';

  // ============================================================================
  // 1. XSS, ATTRIBUTE & CSV FORMULA INJECTION SANITIZERS
  // ============================================================================

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function escapeJsAttr(str) {
    if (str === null || str === undefined) return '';
    const jsEscaped = String(str)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/"/g, '&quot;');
    return escapeHtml(jsEscaped);
  }

  function safeCsvCell(val) {
    if (val === null || val === undefined) return '""';
    if (typeof val === 'number') return isNaN(val) ? '0' : String(val);

    let str = String(val).trim();
    if (str === '') return '""';

    let cleanNumStr = str.replace(/,/g, '');
    if (cleanNumStr.startsWith('(') && cleanNumStr.endsWith(')')) {
      cleanNumStr = '-' + cleanNumStr.slice(1, -1).trim();
    }
    if (!isNaN(Number(cleanNumStr)) && cleanNumStr !== '') {
      return `"${str.replace(/"/g, '""')}"`;
    }

    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  function downloadCsvFile(filename, csvText) {
    const blob = new Blob(["\uFEFF" + (csvText || '')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || `export_${getMMTDateString()}.csv`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ============================================================================
  // 1.5. MYANMAR-TO-ENGLISH DIGIT NORMALIZER (I18N STANDARD)
  // ============================================================================

  const MYANMAR_DIGIT_REGEX = /[\u1040-\u1049]/g;

  // ဂဏန်း '၀-၉' (\u1040-\u1049) ကိုသာ '0-9' ပြောင်းပေးသည် (ဝလုံး '\u101D' ကို မထိပါ)
  function toEnglishDigits(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (!/[\u1040-\u1049]/.test(str)) return str;
    return str.replace(MYANMAR_DIGIT_REGEX, (ch) => String(ch.charCodeAt(0) - 0x1040));
  }

  // ဂဏန်းသီးသန့် (Debit, Credit, Amount, ID) အတွက် မှားရိုက်မိသော 'ဝ' ကိုပါ '0' ပြောင်းပေးသည်
  function toEnglishNumericDigits(val) {
    if (val === null || val === undefined) return '';
    return toEnglishDigits(val).replace(/\u101D/g, '0');
  }

  function normalizeObjectDigits(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 6) return obj;
    const EXEMPT = new Set([
      'password', 'currentPassword', 'newPassword', 'password_hash',
      'token', 'authToken', 'excelBase64', 'uniqueId', 'uniqueid', 'action'
    ]);

    if (Array.isArray(obj)) {
      return obj.map((item) => (typeof item === 'string' ? toEnglishDigits(item) : normalizeObjectDigits(item, depth + 1)));
    }

    const out = { ...obj };
    for (const key of Object.keys(out)) {
      if (EXEMPT.has(key)) continue;
      if (typeof out[key] === 'string') {
        out[key] = toEnglishDigits(out[key]);
      } else if (typeof out[key] === 'object' && out[key] !== null) {
        out[key] = normalizeObjectDigits(out[key], depth + 1);
      }
    }
    return out;
  }

  function initGlobalDigitNormalizer() {
    if (window._globalDigitNormalizerBound || typeof document === 'undefined') return;
    window._globalDigitNormalizerBound = true;

    const handleConvert = (el) => {
      if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return;
      const type = String(el.type || '').toLowerCase();
      if (['password', 'file', 'date', 'datetime-local', 'checkbox', 'radio', 'hidden'].includes(type)) return;

      const raw = el.value;
      if (!raw || !/[\u1040-\u1049]/.test(raw)) return;

      const start = el.selectionStart;
      const end = el.selectionEnd;
      el.value = toEnglishDigits(raw);

      if (typeof start === 'number' && typeof end === 'number') {
        try { el.setSelectionRange(start, end); } catch (e) { }
      }
    };

    document.addEventListener('input', (e) => {
      if (e.isComposing) return;
      handleConvert(e.target);
    }, true);

    document.addEventListener('change', (e) => {
      handleConvert(e.target);
    }, true);

    document.addEventListener('beforeinput', (e) => {
      const el = e.target;
      if (!el || el.tagName !== 'INPUT' || el.type !== 'number') return;
      if (e.data && /[\u1040-\u1049]/.test(e.data)) {
        e.preventDefault();
        const converted = toEnglishDigits(e.data);
        let inserted = false;
        try {
          inserted = document.execCommand('insertText', false, converted);
        } catch (err) {
          inserted = false;
        }
        if (!inserted) {
          el.value = String(el.value || '') + converted;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }, true);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initGlobalDigitNormalizer);
    } else {
      initGlobalDigitNormalizer();
    }
  }

  // ============================================================================
  // 2. NUMBER & ACCOUNTING PARSERS / FORMATTERS
  // ============================================================================

  function parseCleanNum(val) {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    const str = toEnglishNumericDigits(val).replace(/,/g, '').trim();
    const num = parseFloat(str);
    return isNaN(num) ? 0 : num;
  }

  function parseCleanIntId(val) {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : Math.trunc(val);
    const n = parseInt(toEnglishNumericDigits(val).trim(), 10);
    return isNaN(n) ? 0 : n;
  }

  function parseAccountingNum(val) {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') {
      return isNaN(val) ? 0 : Math.round((val + Number.EPSILON) * 100) / 100;
    }
    let s = toEnglishNumericDigits(val).trim().replace(/,/g, '');
    if (s.startsWith('(') && s.endsWith(')')) {
      s = '-' + s.slice(1, -1).trim();
    }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function cleanNumber(val) {
    if (val === undefined || val === null || val === '') return 0;
    const strVal = toEnglishNumericDigits(val).trim();
    const isNegative = (strVal.includes('(') && strVal.includes(')')) || strVal.indexOf('-') === 0;
    const cleaned = strVal.replace(/[^0-9.]/g, '');
    const num = parseFloat(cleaned);
    if (isNaN(num)) return 0;
    return isNegative ? -num : num;
  }

  function cleanIntegerStr(val) {
    if (val === null || val === undefined || val === '') return '-';
    return toEnglishDigits(val).trim().replace(/\.0+$/, '');
  }

  function formatMoney(val, decimals = 0) {
    const num = parseAccountingNum(val);
    if (decimals > 0) {
      return num.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    }
    return num.toLocaleString('en-US');
  }

  function formatCurrency2(val) {
    return formatMoney(val, 2);
  }

  // ============================================================================
  // 3. STRICT MMT (UTC+06:30) DATE & ACADEMIC FISCAL YEAR ENGINE
  // ============================================================================

  function getMMTDateString(dInput = null) {
    if (dInput && typeof dInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(toEnglishDigits(dInput).trim())) {
      return toEnglishDigits(dInput).trim();
    }
    const d = dInput ? new Date(dInput) : new Date();
    const targetMs = isNaN(d.getTime()) ? Date.now() : d.getTime();
    const mmt = new Date(targetMs + (6.5 * 3600 * 1000));
    return mmt.toISOString().slice(0, 10);
  }

  function getMMTFullDateTimeString(dInput = null) {
    const d = dInput ? new Date(dInput) : new Date();
    const targetMs = isNaN(d.getTime()) ? Date.now() : d.getTime();
    const mmt = new Date(targetMs + (6.5 * 3600 * 1000));
    const y = mmt.getUTCFullYear();
    const m = String(mmt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(mmt.getUTCDate()).padStart(2, '0');
    let hours = mmt.getUTCHours();
    const minutes = String(mmt.getUTCMinutes()).padStart(2, '0');
    const seconds = String(mmt.getUTCSeconds()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${y}-${m}-${day} | ${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${ampm} (MMT)`;
  }

  function getCurrentAcademicYear(dateInput = null) {
    const d = dateInput ? new Date(dateInput) : new Date(Date.now() + (6.5 * 3600 * 1000));
    const validDate = isNaN(d.getTime()) ? new Date() : d;
    let y = validDate.getFullYear();
    if (validDate.getMonth() < 2) {
      y -= 1;
    }
    return `${y}-${y + 1}`;
  }

  function getDynamicFiscalYears() {
    const cur = getCurrentAcademicYear();
    const startYear = parseInt(cur.split('-')[0], 10) || new Date().getFullYear();
    return [
      `${startYear - 1}-${startYear}`,
      `${startYear}-${startYear + 1}`,
      `${startYear + 1}-${startYear + 2}`
    ];
  }

  function getFyShortCode(fyStr) {
    if (fyStr) {
      const clean = toEnglishDigits(fyStr).replace(/^FY\s*/i, '').trim();
      const parts = clean.split(/[-/]/);
      if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
        return parts[0].trim().slice(-2) + parts[1].trim().slice(-2);
      }
      if (/^\d{4}$/.test(clean)) return clean;
    }
    const p = getCurrentAcademicYear().split('-');
    return p[0].slice(-2) + p[1].slice(-2);
  }

  function sanitizeFyidStr(fyidStr) {
    const s = toEnglishDigits(fyidStr || '').trim();
    if (!s) return s;
    if (s.indexOf('.0') === -1) return s;
    const cleaned = s.replace(/\.0/g, '');
    const parts = cleaned.split(/-STU-/i);
    if (parts.length === 2) {
      const numPart = parseInt(parts[1], 10) || 0;
      return `${parts[0]}-STU-${String(numPart).padStart(4, '0')}`;
    }
    return cleaned;
  }

  function parseIsoDate(dStr) {
    if (!dStr) return null;
    const str = toEnglishDigits(dStr).split('T')[0].trim();
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(str)) {
      const parts = str.split(/[-/]/);
      return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    }
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}/.test(str)) {
      const parts2 = str.split(/[-/]/);
      return new Date(parseInt(parts2[2], 10), parseInt(parts2[1], 10) - 1, parseInt(parts2[0], 10));
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
  }

  function isDateInRange(rowDateStr, fromDateStr, toDateStr) {
    if (!fromDateStr && !toDateStr) return true;
    if (!rowDateStr) return false;
    const rowDate = parseIsoDate(rowDateStr);
    if (!rowDate) return true;

    if (fromDateStr) {
      const fromDate = new Date(`${fromDateStr}T00:00:00`);
      if (rowDate < fromDate) return false;
    }
    if (toDateStr) {
      const toDate = new Date(`${toDateStr}T23:59:59`);
      if (rowDate > toDate) return false;
    }
    return true;
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return '-';
    const clean = toEnglishDigits(dateStr).split('T')[0].trim();
    const parts = clean.split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return clean;
  }

  // ============================================================================
  // 4. MYANMAR & ENGLISH GENDER AUTO-DETECTOR
  // ============================================================================

  function autoDetectGender(nameStr) {
    if (!nameStr) return 'Male';
    const clean = String(nameStr).trim();

    if (
      clean.startsWith('မောင်') || clean.startsWith('ကို') || clean.startsWith('ဦး') ||
      clean.startsWith('မင်း') || clean.startsWith('စော') || clean.startsWith('ဆရာ') ||
      /^(Mg|Ko|U|Min|Saw|Saya|Mr)\b/i.test(clean)
    ) {
      return 'Male';
    }

    if (
      clean.startsWith('မေ') || clean.startsWith('ဒေါ်') || clean.startsWith('နန်း') ||
      clean.startsWith('နော်') || clean.startsWith('ဆရာမ') || clean.startsWith('တီချာ') ||
      clean.startsWith('ခင်') || clean.startsWith('နှင်း') || clean.startsWith('နွယ်') ||
      /^(May|Daw|Nang|Naw|Khin|Hnin|Nwe|Miss|Mrs|Teacher|Sayama)\b/i.test(clean)
    ) {
      return 'Female';
    }

    if ((clean.startsWith('မ') && !clean.startsWith('မောင်') && !clean.startsWith('မင်း')) || /^(Ma)\b/i.test(clean)) {
      return 'Female';
    }

    return 'Male';
  }

  // ============================================================================
  // 5. GENERAL HELPERS
  // ============================================================================

  function normalizeRole(roleStr) {
    return String(roleStr || localStorage.getItem('golden_user_role') || 'Viewer')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, '');
  }

  function debounce(fn, delay = 300) {
    let timer = null;
    return function (...args) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  // Namespace + Backward-Compatible Global Exports
  const Utils = {
    escapeHtml,
    escapeJsAttr,
    safeCsvCell,
    downloadCsvFile,
    toEnglishDigits,
    toEnglishNumericDigits,
    normalizeObjectDigits,
    initGlobalDigitNormalizer,
    parseCleanNum,
    parseCleanIntId,
    parseAccountingNum,
    cleanNumber,
    cleanIntegerStr,
    formatMoney,
    formatCurrency2,
    getMMTDateString,
    getMMTFullDateTimeString,
    getCurrentAcademicYear,
    getDynamicFiscalYears,
    getFyShortCode,
    sanitizeFyidStr,
    parseIsoDate,
    isDateInRange,
    formatDisplayDate,
    autoDetectGender,
    normalizeRole,
    debounce
  };

  window.Utils = Utils;
  Object.keys(Utils).forEach((key) => {
    window[key] = Utils[key];
  });

})(window);
