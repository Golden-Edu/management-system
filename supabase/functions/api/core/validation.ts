// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - INPUT VALIDATION, DIGIT NORMALIZATION & FORMULA DEFENSE ENGINE
 * File: supabase/functions/api/core/validation.ts
 */

const EXEMPT_FORMULA_FIELDS = new Set([
  "excelBase64",
  "token",
  "authToken",
  "password",
  "currentPassword",
  "newPassword",
  "password_hash",
  "uniqueId",
  "uniqueid",
  "csvText",
  "action"
]);

const ALLOWED_ACCOUNT_TYPES = new Set([
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "REVENUE",
  "EXPENSE",
  "TRANSFER"
]);

export function toEnglishDigits(str: any): any {
  if (typeof str !== "string") return str;
  if (!/[\u1040-\u1049]/.test(str)) return str;
  return str.replace(/[\u1040-\u1049]/g, (ch) => String(ch.charCodeAt(0) - 0x1040));
}

export function normalizeObjectDigits(obj: any, depth = 0): any {
  if (!obj || typeof obj !== "object" || depth > 6) return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      if (typeof obj[i] === "string") {
        obj[i] = toEnglishDigits(obj[i]);
      } else if (typeof obj[i] === "object" && obj[i] !== null) {
        normalizeObjectDigits(obj[i], depth + 1);
      }
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      delete obj[key];
      continue;
    }

    if (EXEMPT_FORMULA_FIELDS.has(key)) {
      continue;
    }

    if (typeof obj[key] === "string") {
      obj[key] = toEnglishDigits(obj[key]);
    } else if (typeof obj[key] === "object" && obj[key] !== null) {
      normalizeObjectDigits(obj[key], depth + 1);
    }
  }

  return obj;
}

export function sanitizeFormulaInput(str: any) {
  if (typeof str !== "string") return str;
  const trimmed = str.trim();
  if (!trimmed) return str;

  let cleanNumStr = trimmed.replace(/,/g, "");
  if (cleanNumStr.startsWith("(") && cleanNumStr.endsWith(")")) {
    cleanNumStr = "-" + cleanNumStr.slice(1, -1).trim();
  }
  if (!isNaN(Number(cleanNumStr)) && Number.isFinite(Number(cleanNumStr))) {
    return str;
  }

  if (/^\+[\d\s\-()]{6,25}$/.test(trimmed)) {
    return str;
  }

  if (/^[\-\+]\s+[^\=\+\-\@]/.test(trimmed)) {
    return str;
  }

  if (trimmed.startsWith("'")) {
    return str;
  }

  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }

  return str;
}

export function sanitizeObjectFormulas(obj: any, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      if (typeof obj[i] === "string") {
        obj[i] = sanitizeFormulaInput(obj[i]);
      } else if (typeof obj[i] === "object" && obj[i] !== null) {
        sanitizeObjectFormulas(obj[i], depth + 1);
      }
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      delete obj[key];
      continue;
    }

    if (EXEMPT_FORMULA_FIELDS.has(key)) {
      continue;
    }

    if (typeof obj[key] === "string") {
      obj[key] = sanitizeFormulaInput(obj[key]);
    } else if (typeof obj[key] === "object" && obj[key] !== null) {
      sanitizeObjectFormulas(obj[key], depth + 1);
    }
  }

  return obj;
}

export function validateDateStr(dateStr: any, fieldName = "Date") {
  if (!dateStr || typeof dateStr !== "string") {
    return { valid: false, message: `${fieldName} ဖြည့်သွင်းရန် လိုအပ်ပါသည်။` };
  }

  const cleanDateStr = toEnglishDigits(dateStr).trim().split("T")[0];
  const regex = /^\d{4}-\d{2}-\d{2}$/;
  if (!regex.test(cleanDateStr)) {
    return { valid: false, message: `${fieldName} ၏ ပုံစံမှာ YYYY-MM-DD ဖြစ်ရပါမည်။ (ဥပမာ - 2026-07-26)` };
  }

  const parts = cleanDateStr.split("-");
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);

  const dateObj = new Date(Date.UTC(y, m, d));

  if (
    isNaN(dateObj.getTime()) ||
    dateObj.getUTCFullYear() !== y ||
    dateObj.getUTCMonth() !== m ||
    dateObj.getUTCDate() !== d
  ) {
    return { valid: false, message: `မမှန်ကန်သော ပြက္ခဒိန်ရက်စွဲ (${cleanDateStr}) ဖြစ်နေပါသည်။` };
  }

  return { valid: true, cleanDate: cleanDateStr };
}

export function validateAmount(val: any, fieldName = "Amount", allowNegative = false) {
  if (val === undefined || val === null || val === "") {
    return { valid: true, value: 0 };
  }

  let cleanStr = toEnglishDigits(String(val)).replace(/\u101D/g, "0").trim().replace(/,/g, "");
  if (cleanStr.startsWith("(") && cleanStr.endsWith(")")) {
    cleanStr = "-" + cleanStr.slice(1, -1).trim();
  }

  const num = Number(cleanStr);
  if (!Number.isFinite(num)) {
    return { valid: false, message: `${fieldName} တွင် ဂဏန်းသန့်သန့်သာ ရေးသွင်းရပါမည်။` };
  }

  if (!allowNegative && num < 0) {
    return { valid: false, message: `${fieldName} သည် ၀ ထက် ငယ်၍ မရပါ။` };
  }

  const exactValue = Math.round((num + Number.EPSILON) * 100) / 100;
  return { valid: true, value: exactValue };
}

export function validateRequiredText(str: any, fieldName = "Field", minLen = 1, maxLen = 500) {
  const cleanStr = String(str || "").trim();

  if (!cleanStr || cleanStr.length < minLen) {
    return { valid: false, message: `${fieldName} ဖြည့်သွင်းရန် လိုအပ်ပါသည်။` };
  }

  if (cleanStr.length > maxLen) {
    return { valid: false, message: `${fieldName} သည် စာလုံးရေ ${maxLen} လုံးထက် မကျော်လွန်ရပါ။` };
  }

  const safeValue = sanitizeFormulaInput(cleanStr);
  return { valid: true, cleanValue: safeValue };
}

export function validateLedgerPayload(body: any = {}) {
  const dateCheck = validateDateStr(body.date, "Transaction Date (ရက်စွဲ)");
  if (!dateCheck.valid) return dateCheck;

  const descCheck = validateRequiredText(body.description, "Description (အကြောင်းအရာ)", 1, 1000);
  if (!descCheck.valid) return descCheck;

  const debitCheck = validateAmount(body.debit, "Debit Amount (ဝင်ငွေ)", false);
  if (!debitCheck.valid) return debitCheck;

  const creditCheck = validateAmount(body.credit, "Credit Amount (ထွက်ငွေ)", false);
  if (!creditCheck.valid) return creditCheck;

  if (body.liabilities !== undefined && body.liabilities !== null && body.liabilities !== "") {
    const liabCheck = validateAmount(body.liabilities, "Liabilities (ပေးရန်ကျန်ငွေ)", true);
    if (!liabCheck.valid) return liabCheck;
  }

  return { valid: true };
}

export function validateCOAPayload(body: any = {}) {
  const rawType = String(body.account_type || body.accountType || "").trim().toUpperCase();
  if (!ALLOWED_ACCOUNT_TYPES.has(rawType)) {
    return {
      valid: false,
      message: `မမှန်ကန်သော Account Type (${rawType}) ဖြစ်နေပါသည်။ (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE, TRANSFER သာ ဖြစ်ရပါမည်။)`
    };
  }

  const catCheck = validateRequiredText(body.category, "Category (အမျိုးအစားခေါင်းစဉ်)", 1, 100);
  if (!catCheck.valid) return catCheck;

  const subCat = String(body.sub_category || body.subCategory || "General").trim();
  if (subCat.length > 100) {
    return { valid: false, message: "Sub-Category သည် စာလုံးရေ ၁၀၀ ထက် မကျော်လွန်ရပါ။" };
  }

  return { valid: true, cleanAccountType: rawType, cleanCategory: catCheck.cleanValue, cleanSubCategory: subCat || "General" };
}

export function validateStudentPayload(body: any = {}) {
  const nameCheck = validateRequiredText(body.name, "Student Name (ကျောင်းသားအမည်)", 1, 150);
  if (!nameCheck.valid) return nameCheck;

  if (body.date) {
    const dateCheck = validateDateStr(body.date, "Registration Date (စာရင်းသွင်းရက်စွဲ)");
    if (!dateCheck.valid) return dateCheck;
  }

  if (body.transferDate || body.transfer_date) {
    const transCheck = validateDateStr(body.transferDate || body.transfer_date, "Transfer Date (နုတ်ထွက်ရက်စွဲ)");
    if (!transCheck.valid) return transCheck;
  }

  return { valid: true };
}

export function validateStaffPayload(body: any = {}) {
  const nameCheck = validateRequiredText(body.name, "Staff Name (ဝန်ထမ်းအမည်)", 1, 150);
  if (!nameCheck.valid) return nameCheck;

  if (body.joinDate || body.join_date) {
    const joinCheck = validateDateStr(body.joinDate || body.join_date, "Join Date (စတင်ဝင်ရောက်သည့်ရက်)");
    if (!joinCheck.valid) return joinCheck;
  }

  if (body.resignedDate || body.resigned_date) {
    const resCheck = validateDateStr(body.resignedDate || body.resigned_date, "Resigned Date (နုတ်ထွက်ရက်)");
    if (!resCheck.valid) return resCheck;
  }

  return { valid: true };
}

export function validateUniformPayload(body: any = {}) {
  const nameCheck = validateRequiredText(body.productName || body.product_name, "Product Name (ပစ္စည်းအမည်)", 1, 150);
  if (!nameCheck.valid) return nameCheck;

  const stockCheck = validateAmount(body.openingStock ?? body.opening_stock, "Opening Stock (အဖွင့်လက်ကျန်)", false);
  if (!stockCheck.valid) return stockCheck;

  const priceCheck = validateAmount(body.unitPrice ?? body.unit_price, "Unit Price (ဝယ်ရင်းဈေး)", false);
  if (!priceCheck.valid) return priceCheck;

  return { valid: true };
}

export function validateLedgerInput(body: any = {}) {
  if (!body || typeof body !== "object") {
    return { success: false, message: "Request Payload မမှန်ကန်ပါ။" };
  }

  normalizeObjectDigits(body);
  sanitizeObjectFormulas(body);

  const action = String(body.action || "").trim();

  const isLedgerMutation = /^(save|update)(BankCash|Expense|Cashier)Entry$/i.test(action);
  if (isLedgerMutation) {
    const check = validateLedgerPayload(body);
    if (!check.valid) {
      return { success: false, message: check.message };
    }
  }

  if (/^(save|create)COAAccount$/i.test(action)) {
    const coaCheck = validateCOAPayload(body);
    if (!coaCheck.valid) {
      return { success: false, message: coaCheck.message };
    }
  }

  if (body.date && String(body.date).trim() !== "") {
    const dateCheck = validateDateStr(body.date, "Date (ရက်စွဲ)");
    if (!dateCheck.valid) return { success: false, message: dateCheck.message };
  }

  if (body.effDate && String(body.effDate).trim() !== "") {
    const effDateCheck = validateDateStr(body.effDate, "Effect Date (ကျသင့်လရက်စွဲ)");
    if (!effDateCheck.valid) return { success: false, message: effDateCheck.message };
  }

  const isIncomeOrMoney = /^(save|update)(Income|StudentMoney)Entry$/i.test(action);
  if (isIncomeOrMoney) {
    if (body.debit !== undefined && body.debit !== null && body.debit !== "") {
      const debCheck = validateAmount(body.debit, "Debit Amount (ဝင်ငွေ/ပြန်အမ်းငွေ)", false);
      if (!debCheck.valid) return { success: false, message: debCheck.message };
    }
    if (body.credit !== undefined && body.credit !== null && body.credit !== "") {
      const credCheck = validateAmount(body.credit, "Credit Amount (ထွက်ငွေ/ပေးချေငွေ)", false);
      if (!credCheck.valid) return { success: false, message: credCheck.message };
    }
  }

  if (action.includes("Student") && (action.startsWith("save") || action.startsWith("update")) && !action.includes("Money")) {
    const stuCheck = validateStudentPayload(body);
    if (!stuCheck.valid) return { success: false, message: stuCheck.message };
  }

  if (action.includes("Staff") && (action.startsWith("save") || action.startsWith("update"))) {
    const staffCheck = validateStaffPayload(body);
    if (!staffCheck.valid) return { success: false, message: staffCheck.message };
  }

  if (action.includes("Uniform") && (action.startsWith("save") || action.startsWith("update"))) {
    const uniCheck = validateUniformPayload(body);
    if (!uniCheck.valid) return { success: false, message: uniCheck.message };
  }

  return { success: true };
}
