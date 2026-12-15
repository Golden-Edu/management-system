// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - 3-PACKAGE EXCEL EXPORT, ADMIN EMAIL BACKUP & IMPORTER (V2.2)
 * File: supabase/functions/api/modules/settings-backup.ts
 */

import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  normalizeFyClean,
  parseAccountingNum,
  generateUniqueId,
  recalculateLedgerBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { resolveCoaForEntry } from "./coa.ts";
import {
  getDashboardData,
  getFinancialReportData,
  getIncomeReportData,
  getExpenseReportData,
  getCashFlowReportData
} from "./reports-dashboard.ts";
import {
  getIncomeDetailReportData,
  getMonthlyIncomeReportData,
  getIncomeStudentReportData
} from "./reports-matrix.ts";
import { rebuildSummaryTables } from "./settings.ts";

function safeBase64Encode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function safeCsvCell(val: any): string {
  const s = String(val !== null && val !== undefined ? val : "");
  const escaped = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${escaped.replace(/"/g, '""')}"`;
}

function sanitizeSheetName(name: string): string {
  return String(name || "Sheet")
    .replace(/[\\/?*\[\]:]/g, " ")
    .trim()
    .slice(0, 31) || "Sheet";
}

function getFyDateBounds(fyClean: string): { start: string; end: string } | null {
  const parts = String(fyClean || "").split("-");
  const y1 = parseInt(parts[0], 10);
  const y2 = parseInt(parts[1], 10);
  if (!y1 || !y2) return null;
  return { start: `${y1}-03-01`, end: `${y2}-02-29` };
}

async function queryTableForExport(db: any, tDef: any, fyFilter: string, canSeeSensitive: boolean) {
  let rows: any[] = [];
  try {
    const conditions: string[] = [];
    const params: any[] = [];

    if (fyFilter && tDef.hasFy) {
      const cleanOnly = ["student", "student_money", "promotion"].includes(tDef.key);
      conditions.push(`fy = ?`);
      params.push(cleanOnly ? fyFilter : `FY ${fyFilter}`);
    }

    let q = `SELECT ${tDef.columns} FROM ${tDef.key}`;
    if (conditions.length > 0) q += ` WHERE ${conditions.join(" AND ")}`;
    q += ` ORDER BY id ASC`;

    const res = await db.prepare(q).bind(...params).all();
    rows = (res && res.results) ? res.results : [];
  } catch (e) {
    console.error(`Backup export failed for table ${tDef.key}:`, e);
    throw new Error(`Backup မပြည့်စုံပါ။ ${tDef.key} table ကို ဖတ်မရပါ။`);
  }

  const isStaffTable = (tDef.key === "staff_fulltime" || tDef.key === "staff_parttime");
  const sanitized = rows.map((r: any) => {
    if (!isStaffTable || canSeeSensitive) return r;
    return {
      ...r,
      basic_amt: 0, extra_amt: 0, total_salary: 0, bonus: 0, fund: 0,
      total_net_amt: 0, unpaid_bonus: 0, unpaid_fund: 0,
      nrc_no: "***", bank_account: "***", phone_no: "***", email: "***"
    };
  });

  const matrixRows = sanitized.map((r: any, idx: number) => {
    return tDef.headers.map((h: string) => {
      const hKey = h.toLowerCase().replace(/\s+/g, "_");
      if (r[hKey] !== undefined) return r[hKey];
      if (r[h] !== undefined) return r[h];
      if (h === "NO") return idx + 1;
      return "";
    });
  });

  return {
    sheetName: sanitizeSheetName(tDef.sheetName || tDef.title),
    title: tDef.title,
    headers: tDef.headers,
    rows: matrixRows,
    numericCols: tDef.numericCols || [],
    rawObjects: sanitized
  };
}

async function queryGenericPosTable(db: any, tblKey: string, title: string, sheetName: string, fyFilter: string) {
  let rows: any[] = [];
  try {
    const res = await db.prepare(`SELECT * FROM ${tblKey} ORDER BY 1 ASC`).all();
    rows = res?.results || [];
  } catch (e) {
    console.error(`Backup export failed for table ${tblKey}:`, e);
    throw new Error(`Backup မပြည့်စုံပါ။ ${tblKey} table ကို ဖတ်မရပါ။`);
  }

  if (fyFilter && rows.length > 0) {
    const bounds = getFyDateBounds(fyFilter);
    if (bounds) {
      rows = rows.filter((r: any) => {
        if (r.fy) {
          return normalizeFyClean(r.fy) === fyFilter;
        }
        const d = String(r.date || r.sale_date || r.purchase_date || r.closure_date || r.settlement_date || r.waste_date || r.surplus_date || r.created_at || "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          return d >= bounds.start && d <= bounds.end;
        }
        return true;
      });
    }
  }

  if (rows.length === 0) {
    return {
      sheetName: sanitizeSheetName(sheetName),
      title,
      headers: ["INFO"],
      rows: [["No records found for selected Fiscal Year"]],
      numericCols: []
    };
  }

  const keys = Object.keys(rows[0]).filter((k) => k !== "password_hash");
  const headers = ["NO", ...keys.map((k) => k.toUpperCase().replace(/_/g, " "))];
  const numericCols: number[] = [];
  keys.forEach((k, idx) => {
    if (/(amount|price|cost|total|debit|credit|balance|qty|stock|surplus|share|payout|loss|profit|cap)/i.test(k) && !/id|no|phone|barcode/i.test(k)) {
      numericCols.push(idx + 1);
    }
  });

  const matrixRows = rows.map((r: any, idx: number) => [
    idx + 1,
    ...keys.map((k) => (r[k] === null || r[k] === undefined ? "" : r[k]))
  ]);

  return {
    sheetName: sanitizeSheetName(sheetName),
    title,
    headers,
    rows: matrixRows,
    numericCols
  };
}

function buildReportSheetsFromData(fyLabel: string, dashRes: any, finRes: any, incRes: any, expRes: any, cfRes: any, detailRes: any, sumRes: any, stuIncRes: any) {
  const sheets: any[] = [];

  // 1. Dashboard Summary Sheet
  const d = dashRes?.data || {};
  const fin = d.financials || {};
  const dashRows: any[][] = [
    ["EXECUTIVE SUMMARY", "", "", ""],
    ["Operating Revenue (P&L)", "", "", Number(fin.plRevenue || fin.totalIncome || 0)],
    ["Operating Expense (P&L)", "", "", Number(fin.plExpense || fin.totalExpense || 0)],
    ["Net Surplus / (Deficit)", "", "", Number(fin.plNetProfit || fin.netProfit || 0)],
    ["Total Cash & Bank Balance", "", "", Number((d.balances || {}).total || 0)],
    ["", "", "", ""],
    ["DAILY BALANCES (BOOK vs CASHIER)", "Accountant (MMK)", "Cashier (MMK)", "Difference (MMK)"]
  ];
  (d.dailyBalances || []).forEach((r: any) => {
    dashRows.push([r.label, Number(r.account || 0), Number(r.cashier || 0), Number(r.diff || 0)]);
  });
  if (d.dailyBalancesTotal) {
    dashRows.push(["Total Daily Balances", Number(d.dailyBalancesTotal.account || 0), Number(d.dailyBalancesTotal.cashier || 0), Number(d.dailyBalancesTotal.diff || 0)]);
  }
  dashRows.push(["", "", "", ""], ["RECEIVABLE ACCOUNTS (COA ASSET)", "", "", "Amount (MMK)"]);
  ((d.receivables || {}).items || []).forEach((it: any, i: number) => {
    dashRows.push([`${i + 1}. ${it.label}`, "", "", Number(it.amount || 0)]);
  });
  dashRows.push(["Total Receivables", "", "", Number((d.receivables || {}).total || 0)]);
  dashRows.push(["", "", "", ""], ["PAYABLE LIABILITIES (COA LIABILITY)", "", "", "Amount (MMK)"]);
  ((d.liabilities || {}).items || []).forEach((it: any, i: number) => {
    dashRows.push([`${i + 1}. ${it.label}`, "", "", Number(it.amount || 0)]);
  });
  dashRows.push(["Total Liabilities", "", "", Number((d.liabilities || {}).total || 0)]);

  sheets.push({
    sheetName: "Dashboard Summary",
    title: `EXECUTIVE DASHBOARD SUMMARY (${fyLabel})`,
    headers: ["ITEM / DESCRIPTION", "COL 1", "COL 2", "AMOUNT (MMK)"],
    rows: dashRows,
    numericCols: [1, 2, 3]
  });

  // 2. Profit & Loss Sheet
  const pl = finRes?.data?.pl || {};
  const plRows: any[][] = [["I. REVENUE (ဝင်ငွေများ)", "", ""]];
  (pl.revenueBooks || []).forEach((b: any) => {
    plRows.push([b.bookName, "", Number(b.total || 0)]);
    (b.items || []).forEach((it: any, i: number) => plRows.push([`    ${i + 1}. ${it.category}`, Number(it.amount || 0), ""]));
  });
  plRows.push(["Total Revenue", "", Number(pl.totalRevenue || 0)]);
  plRows.push(["", "", ""], ["II. EXPENSE (အသုံးစရိတ်များ)", "", ""]);
  (pl.expenseBooks || []).forEach((b: any) => {
    plRows.push([b.bookName, "", Number(b.total || 0)]);
    (b.items || []).forEach((it: any, i: number) => plRows.push([`    ${i + 1}. ${it.category}`, Number(it.amount || 0), ""]));
  });
  plRows.push(["Total Expense", "", Number(pl.totalExpense || 0)]);
  plRows.push(["", "", ""], ["III. NET SURPLUS / (DEFICIT)", "", Number(pl.netSurplus || 0)]);

  sheets.push({
    sheetName: "Profit & Loss",
    title: `PROFIT & LOSS STATEMENT (${fyLabel})`,
    headers: ["BOOK / CATEGORY", "DETAIL (MMK)", "TOTAL (MMK)"],
    rows: plRows,
    numericCols: [1, 2]
  });

  // 3. Balance Sheet
  const bs = finRes?.data?.bs || {};
  const bsRows: any[][] = [["I. ASSETS (ပိုင်ဆိုင်မှုများ)", "", "", ""]];
  (bs.assetCategories || []).forEach((c: any) => {
    bsRows.push([c.category, "", "", Number(c.total || 0)]);
    (c.items || []).forEach((it: any, i: number) => bsRows.push([`    ${i + 1}. ${it.subCategory}`, it.accountCode || "", Number(it.amount || 0), ""]));
  });
  bsRows.push(["Total Assets", "", "", Number(bs.totalAssets || 0)]);
  bsRows.push(["", "", "", ""], ["II. LIABILITIES (ပေးရန်တာဝန်များ)", "", "", ""]);
  (bs.liabilityCategories || []).forEach((c: any) => {
    bsRows.push([c.category, "", "", Number(c.total || 0)]);
    (c.items || []).forEach((it: any, i: number) => bsRows.push([`    ${i + 1}. ${it.subCategory}`, it.accountCode || "", Number(it.amount || 0), ""]));
  });
  bsRows.push(["Total Liabilities", "", "", Number(bs.totalLiabilities || 0)]);

  if (Array.isArray(bs.equityCategories) && bs.equityCategories.length > 0) {
    bsRows.push(["", "", "", ""], ["III. EQUITY & RETAINED EARNINGS", "", "", ""]);
    bs.equityCategories.forEach((c: any) => {
      bsRows.push([c.category, "", "", Number(c.total || 0)]);
      (c.items || []).forEach((it: any, i: number) => bsRows.push([`    ${i + 1}. ${it.subCategory}`, it.accountCode || "", Number(it.amount || 0), ""]));
    });
    bsRows.push(["Total Equity", "", "", Number(bs.totalEquity || 0)]);
    bsRows.push(["", "", "", ""], ["TOTAL LIABILITIES & EQUITY", "", "", Number(bs.totalLiabilitiesAndEquity || (num(bs.totalLiabilities) + num(bs.totalEquity)))]);
  } else {
    bsRows.push(["", "", "", ""], ["III. NET POSITION (ASSETS - LIABILITIES)", "", "", Number(bs.netPosition || 0)]);
  }

  sheets.push({
    sheetName: "Balance Sheet",
    title: `BALANCE SHEET (${fyLabel})`,
    headers: ["CATEGORY / SUB-CATEGORY", "CODE", "DETAIL (MMK)", "TOTAL (MMK)"],
    rows: bsRows,
    numericCols: [2, 3]
  });

  // 4. Income Report (3 Views)
  const ir = incRes?.data || {};
  const irRows: any[][] = [["1. BY BOOK -> CATEGORY -> SUB-CATEGORY", "", "", ""]];
  (ir.byBook || []).forEach((b: any) => {
    irRows.push([b.bookName, "", "", Number(b.total || 0)]);
    (b.categories || []).forEach((c: any) => {
      (c.items || []).forEach((it: any, idx: number) => {
        irRows.push([`    ${idx + 1}. ${c.category} — ${it.subCategory}`, it.accountCode || "", Number(it.amount || 0), ""]);
      });
    });
  });
  irRows.push(["", "", "", ""], ["2. BY CATEGORY SUMMARY", "", "", "Amount (MMK)"]);
  (ir.byCategory || []).forEach((r: any, i: number) => irRows.push([`${i + 1}. ${r.category}`, "", "", Number(r.amount || 0)]));
  irRows.push(["", "", "", ""], ["3. BY CLASS (MAIN INCOME BOOK)", "Registration", "Services + Ferry + Night + Others", "Total (MMK)"]);
  (ir.byClass || []).forEach((r: any) => {
    const otherAll = Number(r.services || 0) + Number(r.ferry || 0) + Number(r.nightStudy || 0) + Number(r.others || 0);
    irRows.push([r.className, Number(r.registration || 0), otherAll, Number(r.total || 0)]);
  });

  sheets.push({
    sheetName: "Income Report",
    title: `INCOME REPORT (${fyLabel})`,
    headers: ["ITEM / CLASS", "COL 1", "DETAIL / COL 2", "TOTAL (MMK)"],
    rows: irRows,
    numericCols: [1, 2, 3]
  });

  // 5. Expense Report
  const er = expRes?.data || {};
  const erRows: any[][] = [];
  (er.byBook || []).forEach((b: any) => {
    erRows.push([b.bookName, "", "", Number(b.total || 0)]);
    (b.items || []).forEach((it: any, idx: number) => {
      erRows.push([`    ${idx + 1}. ${it.label}`, it.accountCode || "", Number(it.amount || 0), ""]);
    });
  });
  erRows.push(["Total Expense", "", "", Number(er.totalExpense || 0)]);

  sheets.push({
    sheetName: "Expense Report",
    title: `EXPENSE REPORT BY BOOK (${fyLabel})`,
    headers: ["BOOK / EXPENSE ACCOUNT", "CODE", "DETAIL (MMK)", "TOTAL (MMK)"],
    rows: erRows,
    numericCols: [2, 3]
  });

  // 6. Cash Flow
  const cf = cfRes?.data || {};
  const cfRows: any[][] = [];
  (cf.bookSummary || []).forEach((r: any) => {
    cfRows.push([r.bookName, Number(r.opening || 0), Number(r.inflow || 0), Number(r.outflow || 0), Number(r.netChange || 0), Number(r.closing || 0)]);
  });
  if (cf.summary) {
    cfRows.push([
      "Total",
      Number(cf.summary.totalOpening || 0),
      Number(cf.summary.totalInflow || 0),
      Number(cf.summary.totalOutflow || 0),
      Number(cf.summary.netCashFlow || 0),
      Number(cf.summary.totalClosing || 0)
    ]);
  }
  sheets.push({
    sheetName: "Cash Flow",
    title: `CASH FLOW STATEMENT (${fyLabel})`,
    headers: ["BOOK NAME", "OPENING", "INFLOW (+)", "OUTFLOW (-)", "NET CHANGE", "CLOSING BALANCE"],
    rows: cfRows,
    numericCols: [1, 2, 3, 4, 5]
  });

  // 7. Income Detail
  if (detailRes && detailRes.success) {
    const detRows = [...(detailRes.data || [])];
    if (detailRes.grandTotalRow) detRows.push(detailRes.grandTotalRow);
    const detNumCols: number[] = [];
    (detailRes.headers || []).forEach((_: any, i: number) => { if (i >= 10) detNumCols.push(i); });
    sheets.push({
      sheetName: "Income Detail",
      title: `INCOME DETAIL REPORT (${fyLabel})`,
      headers: detailRes.headers || [],
      rows: detRows,
      numericCols: detNumCols
    });
  }

  // 8. Income Summary (Monthly)
  if (sumRes && sumRes.success) {
    const t1 = sumRes.table1 || {};
    const t2 = sumRes.table2 || {};
    const sumRows: any[][] = [["1. BY ACCOUNT (SUB-CATEGORY)", ...new Array(Math.max(0, (t1.headers || []).length - 1)).fill("")]];
    (t1.data || []).forEach((r: any) => sumRows.push(r));
    if (t1.totalRow) sumRows.push(t1.totalRow);
    sumRows.push([""], ["2. BY STUDENT CATEGORY", ...new Array(Math.max(0, (t1.headers || []).length - 1)).fill("")]);
    (t2.data || []).forEach((r: any) => sumRows.push(r));
    if (t2.totalRow) sumRows.push(t2.totalRow);

    const sumNumCols: number[] = [];
    (t1.headers || []).forEach((_: any, i: number) => { if (i >= 1) sumNumCols.push(i); });
    sheets.push({
      sheetName: "Income Summary",
      title: `MONTHLY INCOME SUMMARY (${fyLabel})`,
      headers: t1.headers || [],
      rows: sumRows,
      numericCols: sumNumCols
    });
  }

  // 9. Income Student Comparison
  if (stuIncRes && stuIncRes.success && stuIncRes.comparison) {
    const comp = stuIncRes.comparison;
    const sFy = comp.dropdownFy || "";
    const cFy = comp.currentFy || "";
    const stuRows: any[][] = [];
    (comp.rows || []).forEach((r: any) => {
      const s = r.selected || {}, c = r.current || {};
      stuRows.push([
        r.no, r.className,
        s.act_b, s.act_sb, s.act_ds, s.act_cat_tot,
        s.inact_b, s.inact_sb, s.inact_ds, s.inact_cat_tot,
        c.act_b, c.act_sb, c.act_ds, c.act_cat_tot,
        c.inact_b, c.inact_sb, c.inact_ds, c.inact_cat_tot
      ]);
    });
    const ts = comp.totals?.selected || {}, tc = comp.totals?.current || {};
    stuRows.push([
      "Total", "",
      ts.act_b || 0, ts.act_sb || 0, ts.act_ds || 0, ts.act_cat_tot || 0,
      ts.inact_b || 0, ts.inact_sb || 0, ts.inact_ds || 0, ts.inact_cat_tot || 0,
      tc.act_b || 0, tc.act_sb || 0, tc.act_ds || 0, tc.act_cat_tot || 0,
      tc.inact_b || 0, tc.inact_sb || 0, tc.inact_ds || 0, tc.inact_cat_tot || 0
    ]);

    sheets.push({
      sheetName: "Income Student",
      title: `INCOME STUDENT COMPARISON (FY ${sFy} vs FY ${cFy})`,
      headers: [
        "NO", "CLASS",
        `${sFy} Act Boarder`, `${sFy} Act Semi`, `${sFy} Act Day`, `${sFy} Act Total`,
        `${sFy} Inact Boarder`, `${sFy} Inact Semi`, `${sFy} Inact Day`, `${sFy} Inact Total`,
        `${cFy} Act Boarder`, `${cFy} Act Semi`, `${cFy} Act Day`, `${cFy} Act Total`,
        `${cFy} Inact Boarder`, `${cFy} Inact Semi`, `${cFy} Inact Day`, `${cFy} Inact Total`
      ],
      rows: stuRows,
      numericCols: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
    });
  }

  return sheets;
}

const MAIN_FINANCE_DEFS = [
  { key: "bank", sheetName: "Main Bank Book", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, created_by, uniqueid", title: "MAIN BANK BOOK", hasFy: true, numericCols: [6, 7, 8], headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "UNIQUEID"] },
  { key: "cash", sheetName: "Main Cash Book", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, created_by, uniqueid", title: "MAIN CASH BOOK", hasFy: true, numericCols: [6, 7, 8], headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "UNIQUEID"] },
  { key: "income", sheetName: "Main Income Book", columns: "no, effect_date, date, fy, student_id as id, fyid, fyid_name, class, category, sub_category, method, debit, credit, aut_amount, promo, my, vr_no, remark, account_code, account_type, uniqueid", title: "MAIN INCOME BOOK", hasFy: true, numericCols: [11, 12, 13], headers: ["NO", "EFFECT DATE", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "CATEGORY", "SUB CATEGORY", "METHOD", "DEBIT", "CREDIT", "AUT AMOUNT", "PROMO", "MY", "VR NO", "REMARK", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "office", sheetName: "Office Exp Book", columns: "no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances, liabilities, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "OFFICE EXP BOOK", hasFy: true, numericCols: [5, 6, 8, 9, 10, 11], headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "UNIT", "UNIT PRICE", "METHOD", "DEBIT", "CREDIT", "BALANCES", "LIABILITIES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "kitchen", sheetName: "Kitchen Exp Book", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "KITCHEN EXP BOOK", hasFy: true, numericCols: [6, 7, 8], headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "payroll", sheetName: "HR Payroll Book", columns: "no, date, category, sub_category, staff_id, description, method, debit, credit, balances, unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "HR PAYROLL EXP BOOK", hasFy: true, numericCols: [7, 8, 9, 10, 11], headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "STAFF ID", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "UNPAID BONUS", "UNPAID FUND", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "student", sheetName: "Student List", columns: "no, stu_status, date, fy, student_id as id, fyid, name, gender, class, category, promo, status, transfer_date, parents_name, phone_no, address, uniqueid", title: "STUDENT LIST", hasFy: true, numericCols: [], headers: ["NO", "STU STATUS", "DATE", "FY", "ID", "FYID", "NAME", "GENDER", "CLASS", "CATEGORY", "PROMO", "STATUS", "TRANSFER DATE", "PARENTS NAME", "PHONE NO", "ADDRESS", "UNIQUEID"] },
  { key: "staff_fulltime", sheetName: "Staff Full-Time", columns: "no, join_date, category, staff_id, name, education, position, salary_grade, working_days, basic_amt, extra_amt, total_salary, bonus, fund, total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no, email, unpaid_bonus, unpaid_fund, uniqueid", title: "FULL TIME STAFF LIST", hasFy: false, numericCols: [9, 10, 11, 12, 13, 14, 22, 23], headers: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "EDUCATION", "POSITION", "SALARY GRADE", "WORKING DAYS", "BASIC AMT", "EXTRA AMT", "TOTAL SALARY", "BONUS", "FUND", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "UNPAID BONUS", "UNPAID FUND", "UNIQUEID"] },
  { key: "staff_parttime", sheetName: "Staff Part-Time", columns: "no, join_date, category, staff_id, name, education, position, total_salary, total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no, email, uniqueid", title: "PART TIME STAFF LIST", hasFy: false, numericCols: [7, 8], headers: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "EDUCATION", "POSITION", "TOTAL SALARY", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "UNIQUEID"] },
  { key: "uniform_ledger", sheetName: "Uniform Ledger", columns: "no, product_id, product_name, type, size, opening_stock, unit_price, total_amount, selling_price, profit_amount, selling_unit, current_qty, total_stock_value, uniqueid", title: "UNIFORM LEDGER", hasFy: false, numericCols: [5, 6, 7, 8, 9, 10, 11, 12], headers: ["NO", "PRODUCT ID", "PRODUCT NAME", "TYPE", "SIZE", "OPENING STOCK", "UNIT PRICE", "TOTAL AMOUNT", "SELLING PRICE", "PROFIT AMOUNT", "SELLING UNIT", "CURRENT QTY", "TOTAL STOCK VALUE", "UNIQUEID"] },
  { key: "promotion", sheetName: "Promotion List", columns: "no, fy, class, category, registration, original_price, pro_a, pro_b, pro_c, pro_d, pro_e, half_scholar, full_scholar, remark, uniqueid", title: "PROMOTION LIST", hasFy: true, numericCols: [4, 5, 6, 7, 8, 9, 10, 11, 12], headers: ["NO", "FY", "CLASS", "CATEGORY", "REGISTRATION", "ORIGINAL PRICE", "PRO A", "PRO B", "PRO C", "PRO D", "PRO E", "HALF SCHOLAR", "FULL SCHOLAR", "REMARK", "UNIQUEID"] },
  { key: "coa_accounts", sheetName: "Chart of Accounts", columns: "id, account_code, account_type, category, sub_category, book_scope, report_group, is_pl_impact, is_system_locked, is_active", title: "CHART OF ACCOUNTS (COA)", hasFy: false, numericCols: [], headers: ["ID", "ACCOUNT CODE", "ACCOUNT TYPE", "CATEGORY", "SUB CATEGORY", "BOOK SCOPE", "REPORT GROUP", "IS PL IMPACT", "IS SYSTEM LOCKED", "IS ACTIVE"] }
];

const CASHIER_WALLET_DEFS = [
  { key: "ca_bank", sheetName: "Cashier Bank", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "CASHIER BANK BOOK (CABANK)", hasFy: true, numericCols: [7, 8, 9], headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "ca_cash", sheetName: "Cashier Cash", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "CASHIER CASH BOOK (CACASH)", hasFy: true, numericCols: [7, 8, 9], headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "ca_office", sheetName: "Cashier Office", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "CASHIER OFFICE BOOK (CAOFFICE)", hasFy: true, numericCols: [7, 8, 9], headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "ca_kitchen", sheetName: "Cashier Kitchen", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "CASHIER KITCHEN BOOK (CAKITCHEN)", hasFy: true, numericCols: [7, 8, 9], headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "ca_payroll", sheetName: "Cashier Payroll", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, account_code, account_type, uniqueid", title: "CASHIER PAYROLL BOOK (CAPAYROLL)", hasFy: true, numericCols: [7, 8, 9], headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "ACCOUNT CODE", "ACCOUNT TYPE", "UNIQUEID"] },
  { key: "student_money", sheetName: "Student Money", columns: "no, date, fy, student_id as id, fyid, fyid_name, class, method, debit, credit, balances, remark, uniqueid", title: "STUDENT MONEY LEDGER", hasFy: true, numericCols: [8, 9, 10], headers: ["NO", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "METHOD", "DEBIT", "CREDIT", "BALANCES", "REMARK", "UNIQUEID"] },
  { key: "pm_cashier_book", sheetName: "PM Cashier", columns: "no, date, responsibility_person, category, description, method, debit, credit, balances, vr_no, my, fy, uniqueid", title: "PM CASHIER BOOK", hasFy: true, numericCols: [6, 7, 8], headers: ["NO", "DATE", "CASHIER", "CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "VR NO", "MY", "FY", "UNIQUEID"] },
  { key: "canteen_book", sheetName: "Canteen Book", columns: "no, date, category, description, method, debit, credit, balances, vr_no, my, fy, uniqueid", title: "CANTEEN BOOK", hasFy: true, numericCols: [5, 6, 7], headers: ["NO", "DATE", "CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "VR NO", "MY", "FY", "UNIQUEID"] }
];

export async function exportBackupPackage(db: any, body: any = {}, userSession: any = null) {
  try {
    const pkg = String(body.packageKey || body.groupKey || "main").toLowerCase().trim();
    const rawFy = String(body.fy || getCurrentAcademicYear()).trim();
    const isAllFy = rawFy.toLowerCase() === "all" || rawFy.toLowerCase() === "all fy";
    const fyFilter = isAllFy ? "" : normalizeFyClean(rawFy);
    const fyLabel = fyFilter ? `FY ${fyFilter}` : "All Fiscal Years";
    const role = userSession?.role || "Admin";
    const canSeeSensitive = ["Owner", "Admin", "Finance", "HR"].includes(role);

    let packageTitle = "";
    let sheets: any[] = [];

    if (pkg === "cashier" || pkg === "cashier_wallet") {
      packageTitle = "Package 2 — Cashier Cash Books & Student Money";
      const tableSheets = [];
      for (const tDef of CASHIER_WALLET_DEFS) {
        tableSheets.push(await queryTableForExport(db, tDef, fyFilter, canSeeSensitive));
      }
      const settleSheet = await queryGenericPosTable(db, "canteen_settlements", "EVENING CANTEEN SETTLEMENTS", "Evening Settlement", fyFilter);
      sheets = [...tableSheets, settleSheet];
    } else if (pkg === "pos" || pkg === "canteen_pos") {
      packageTitle = "Package 3 — Canteen POS System";
      const posTables = [
        { key: "pos_cash_book", title: "POS CASH BOOK", sheet: "POS Cash Book" },
        { key: "pos_items_master", title: "POS ITEMS & STOCK MASTER", sheet: "POS Items & Stock" },
        { key: "pos_purchases", title: "POS PURCHASES HISTORY", sheet: "POS Purchases" },
        { key: "pos_sales_orders", title: "POS SALES ORDERS", sheet: "POS Sales Orders" },
        { key: "pos_waste_records", title: "POS WASTE RECORDS", sheet: "POS Waste" },
        { key: "pos_surplus_records", title: "POS SURPLUS RECORDS", sheet: "POS Surplus" },
        { key: "pos_suppliers", title: "POS SUPPLIERS", sheet: "POS Suppliers" },
        { key: "canteen_day_closures", title: "CANTEEN DAY CLOSURES", sheet: "POS Day Closures" }
      ];
      sheets = [];
      for (const t of posTables) {
        sheets.push(await queryGenericPosTable(db, t.key, t.title, t.sheet, fyFilter));
      }
    } else {
      packageTitle = "Package 1 — Finance, Lists, COA & All Reports";
      const repFyArg = { fy: fyFilter || "all" };
      const [
        tableSheets,
        dashRes,
        finRes,
        incRes,
        expRes,
        cfRes,
        detailRes,
        sumRes,
        stuIncRes
      ] = await Promise.all([
        (async () => {
          const out = [];
          for (const tDef of MAIN_FINANCE_DEFS) out.push(await queryTableForExport(db, tDef, fyFilter, canSeeSensitive));
          return out;
        })(),
        getDashboardData(db, repFyArg),
        getFinancialReportData(db, repFyArg),
        getIncomeReportData(db, repFyArg),
        getExpenseReportData(db, repFyArg),
        getCashFlowReportData(db, repFyArg),
        getIncomeDetailReportData(db, { fy: fyFilter || getCurrentAcademicYear(), page: 1, limit: 5000 }),
        getMonthlyIncomeReportData(db, { fy: fyFilter || getCurrentAcademicYear() }),
        getIncomeStudentReportData(db, { fy: fyFilter || "" })
      ]);

      const reportSheets = buildReportSheetsFromData(fyLabel, dashRes, finRes, incRes, expRes, cfRes, detailRes, sumRes, stuIncRes);
      sheets = [...reportSheets, ...tableSheets];
    }

    let totalRecords = 0;
    sheets.forEach((s) => { totalRecords += Array.isArray(s.rows) ? s.rows.length : 0; });

    const cleanSheets = sheets.map(({ rawObjects, ...rest }) => rest);

    return {
      success: true,
      packageKey: pkg,
      packageTitle,
      fy: fyFilter || "All FY",
      fyLabel,
      totalRecords,
      sheets: cleanSheets
    };
  } catch (err: any) {
    console.error("Error in exportBackupPackage:", err);
    return { success: false, message: "Excel Package ထုတ်ယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function exportGroupDataByFy(db: any, body: any = {}, userSession: any = null) {
  const pkg = await exportBackupPackage(db, body, userSession);
  if (!pkg.success) return pkg;

  let csvContent = "";
  (pkg.sheets || []).forEach((s: any) => {
    csvContent += `\n==================================================\n`;
    csvContent += `=== ${s.title} (${pkg.fyLabel}) ===\n`;
    csvContent += `==================================================\n`;
    csvContent += (s.headers || []).map(safeCsvCell).join(",") + "\n";
    (s.rows || []).forEach((r: any[]) => {
      csvContent += r.map(safeCsvCell).join(",") + "\n";
    });
  });

  return {
    ...pkg,
    groupTitle: pkg.packageTitle,
    groupKey: pkg.packageKey,
    dateRangeTitle: pkg.fyLabel,
    csvText: csvContent
  };
}

export async function exportBookDataByFy(db: any, body: any, userSession: any = null) {
  return await exportGroupDataByFy(db, body, userSession);
}

export async function sendGroupEmailBackupByFy(db: any, userSession: any, body: any = {}, env: any = {}) {
  try {
    const packageKey = String(body.packageKey || body.groupKey || body.bookKey || "main").toLowerCase().trim();
    const fyFilter = String(body.fy || getCurrentAcademicYear()).trim();
    const targetEmail = env?.BACKUP_EMAIL || Deno.env.get("BACKUP_EMAIL") || "goldeneduprivateschool@gmail.com";
    const senderName = userSession?.name || userSession?.username || "Admin";

    const nowMmt = new Date(Date.now() + 6.5 * 3600 * 1000);
    const timestampStr = nowMmt.toISOString().replace("T", " ").slice(0, 19) + " MMT";

    const resendKey = env?.RESEND_API_KEY || Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      return {
        success: false,
        message: `⚠️ Supabase Secrets တွင် RESEND_API_KEY မသတ်မှတ်ရသေးပါသဖြင့် ${targetEmail} သို့ အီးမေးလ် မပို့နိုင်ပါ။`
      };
    }

    const pkgLabels: Record<string, string> = {
      main: "Package 1 — Finance, Lists, COA & All Reports",
      finance_reports: "Package 1 — Finance, Lists, COA & All Reports",
      cashier: "Package 2 — Cashier Cash Books & Student Money",
      cashier_wallet: "Package 2 — Cashier Cash Books & Student Money",
      pos: "Package 3 — Canteen POS System",
      canteen_pos: "Package 3 — Canteen POS System"
    };
    const groupTitle = pkgLabels[packageKey] || "Golden ERP Backup";
    const dateSuffix = `FY_${String(fyFilter || "ALL").replace(/\s+/g, "_")}`;

    let attachmentPayload: any = null;
    let fileFormatName = "Styled Multi-Sheet Excel (.xlsx)";

    if (body.excelBase64 && String(body.excelBase64).trim().length > 0) {
      const fileName = body.fileName || `Golden_ERP_${packageKey}_${dateSuffix}_${nowMmt.toISOString().slice(0, 10)}.xlsx`;
      attachmentPayload = { filename: fileName, content: body.excelBase64 };
    } else {
      const exportRes = await exportGroupDataByFy(db, { packageKey, fy: fyFilter }, userSession);
      const rawCsvText = exportRes.csvText || "NO DATA";
      const fileName = `Golden_ERP_${packageKey}_${dateSuffix}_${nowMmt.toISOString().slice(0, 10)}.csv`;
      attachmentPayload = {
        filename: fileName,
        content: safeBase64Encode("\uFEFF" + rawCsvText)
      };
      fileFormatName = "Multi-Section CSV (.csv)";
    }

    const emailPayload = {
      from: "Golden ERP Backup <onboarding@resend.dev>",
      to: [targetEmail],
      subject: `[GOLDEN ERP BACKUP] ${groupTitle} (${fyFilter})`,
      html: `
        <div style="font-family: sans-serif; padding: 20px; background-color: #0c1322; color: #e2e8f0; border-radius: 12px; border: 1px solid #1e293b;">
          <h2 style="color: #38bdf8; border-bottom: 1px solid #334155; padding-bottom: 8px;">GOLDEN ERP SYSTEM — ADMIN BACKUP</h2>
          <p><strong>Package:</strong> ${groupTitle}</p>
          <p><strong>Fiscal Year:</strong> ${fyFilter}</p>
          <p><strong>Format:</strong> ${fileFormatName}</p>
          <p><strong>Dispatched At:</strong> ${timestampStr}</p>
          <p><strong>Dispatched By:</strong> ${senderName}</p>
          <hr style="border-color: #334155;" />
          <p style="font-size: 11px; color: #94a3b8;">* Sent exclusively to registered Admin Email (${targetEmail}).</p>
        </div>
      `,
      attachments: [attachmentPayload]
    };

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(emailPayload)
    });

    if (!resendRes.ok) {
      const errTxt = await resendRes.text();
      throw new Error(`Resend Email API Error: ${resendRes.status} - ${errTxt}`);
    }

    return {
      success: true,
      message: `'${groupTitle}' (${fileFormatName}) Backup အား Admin Email (${targetEmail}) သို့ အောင်မြင်စွာ ပို့ဆောင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in sendGroupEmailBackupByFy:", err);
    return { success: false, message: "အီးမေးလ် ပေးပို့ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function sendEmailBackupByFy(db: any, userSession: any, body: any, env: any) {
  return await sendGroupEmailBackupByFy(db, userSession, body, env);
}

export async function runDailyMidnightBackup(db: any, body: any = {}, env: any = {}) {
  try {
    const activeFy = normalizeFyClean(body.fy || getCurrentAcademicYear());
    const targetEmail = env?.BACKUP_EMAIL || Deno.env.get("BACKUP_EMAIL") || "goldeneduprivateschool@gmail.com";
    const resendKey = env?.RESEND_API_KEY || Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      return { success: false, message: "RESEND_API_KEY မသတ်မှတ်ရသေးပါ။" };
    }

    const adminSession = { username: "system-cron", name: "Daily 12:00 AM Auto-Backup", role: "Admin" };
    const [p1, p2, p3] = await Promise.all([
      exportGroupDataByFy(db, { packageKey: "main", fy: activeFy }, adminSession),
      exportGroupDataByFy(db, { packageKey: "cashier", fy: activeFy }, adminSession),
      exportGroupDataByFy(db, { packageKey: "pos", fy: activeFy }, adminSession)
    ]);

    const todayStr = getMyanmarDateString();
    const attachments = [
      { filename: `1_Finance_Reports_FY${activeFy}_${todayStr}.csv`, content: safeBase64Encode("\uFEFF" + (p1.csvText || "")) },
      { filename: `2_Cashier_StudentMoney_FY${activeFy}_${todayStr}.csv`, content: safeBase64Encode("\uFEFF" + (p2.csvText || "")) },
      { filename: `3_POS_System_FY${activeFy}_${todayStr}.csv`, content: safeBase64Encode("\uFEFF" + (p3.csvText || "")) }
    ];

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: "Golden ERP Daily Auto-Backup <onboarding@resend.dev>",
        to: [targetEmail],
        subject: `[GOLDEN ERP DAILY 12AM BACKUP] FY ${activeFy} — ${todayStr}`,
        html: `
          <div style="font-family: sans-serif; padding: 20px; background-color: #0c1322; color: #e2e8f0; border-radius: 12px;">
            <h2 style="color: #38bdf8;">GOLDEN ERP — DAILY MIDNIGHT BACKUP</h2>
            <p><strong>Fiscal Year:</strong> FY ${activeFy}</p>
            <p><strong>Date (MMT):</strong> ${todayStr}</p>
            <ul>
              <li>1. Finance, Lists, COA &amp; All Reports: ${p1.totalRecords || 0} rows</li>
              <li>2. Cashier Cash Books &amp; Student Money: ${p2.totalRecords || 0} rows</li>
              <li>3. Canteen POS System: ${p3.totalRecords || 0} rows</li>
            </ul>
          </div>
        `,
        attachments
      })
    });

    if (!resendRes.ok) {
      const errTxt = await resendRes.text();
      throw new Error(`Resend API Error: ${resendRes.status} - ${errTxt}`);
    }

    return {
      success: true,
      message: `Daily Backup (3 Packages) အား Admin Email (${targetEmail}) သို့ အောင်မြင်စွာ ပို့ဆောင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in runDailyMidnightBackup:", err);
    return { success: false, message: "Daily Backup Error: " + err.message };
  }
}

// ==============================================================================
// EXCEL BATCH IMPORTER & FULL ZIP BACKUP / RESTORE
// ==============================================================================

function pickCol(row: any, keys: string[], fallback: any = "") {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== "") {
      return row[k];
    }
  }
  const lowerMap = new Map(Object.keys(row).map((rk) => [rk.toLowerCase().trim(), row[rk]]));
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase().trim());
    if (val !== undefined && val !== null && String(val).trim() !== "") return val;
  }
  return fallback;
}

export async function importBatchLedgerData(db: any, userSession: any, body: any = {}) {
  try {
    const domain = String(body.targetDomain || "").toLowerCase().trim();
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const createdBy = userSession?.name || userSession?.username || "Import";
    if (rows.length === 0) return { success: true, insertedCount: 0 };

    const ledgerDomains = ["bank", "cash", "office", "kitchen", "payroll"];
    if (!ledgerDomains.includes(domain)) {
      return { success: true, insertedCount: 0, message: `Skipped unsupported import domain: ${domain}` };
    }

    const stmts: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const dateStr = getMyanmarDateString(pickCol(r, ["DATE", "date"], getMyanmarDateString()));
      const category = String(pickCol(r, ["CATEGORY", "category"], "General")).trim();
      const subCategory = String(pickCol(r, ["SUB CATEGORY", "SUB_CATEGORY", "sub_category"], "General")).trim();
      const description = String(pickCol(r, ["DESCRIPTION", "description"], "")).trim();
      const method = String(pickCol(r, ["METHOD", "method"], domain === "bank" ? "Bank" : "Cash")).trim();
      const debit = parseAccountingNum(pickCol(r, ["DEBIT", "debit"], 0));
      const credit = parseAccountingNum(pickCol(r, ["CREDIT", "credit"], 0));
      const vrNo = String(pickCol(r, ["VR NO", "VR_NO", "vr_no"], "")).trim();
      const my = String(pickCol(r, ["MY", "my"], getMonthYearLabel(dateStr))).trim();
      const fy = normalizeFyStr(pickCol(r, ["FY", "fy"], calculateAcademicFyFromDate(dateStr)));
      const no = parseInt(String(pickCol(r, ["NO", "no"], i + 1)), 10) || (i + 1);
      const uniqueid = String(pickCol(r, ["UNIQUEID", "uniqueid", "uniqueId"], "")).trim() || generateUniqueId("IMP");

      const coa = await resolveCoaForEntry(db, {
        category,
        subCategory,
        bookScope: domain.toUpperCase(),
        uniqueId: uniqueid,
        debit,
        credit
      });

      if (domain === "office") {
        const unit = parseAccountingNum(pickCol(r, ["UNIT", "unit"], 0));
        const unitPrice = parseAccountingNum(pickCol(r, ["UNIT PRICE", "unit_price"], 0));
        const liabilities = parseAccountingNum(pickCol(r, ["LIABILITIES", "liabilities"], 0));
        stmts.push(
          db.prepare(`
            INSERT INTO office (no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances, liabilities, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'Office Exp Book', ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, description, unit, unitPrice, method, debit, credit, liabilities, vrNo, my, fy, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      } else if (domain === "payroll") {
        const staffId = String(pickCol(r, ["STAFF ID", "staff_id"], "Normal")).trim();
        const unpaidBonus = parseAccountingNum(pickCol(r, ["UNPAID BONUS", "unpaid_bonus"], 0));
        const unpaidFund = parseAccountingNum(pickCol(r, ["UNPAID FUND", "unpaid_fund"], 0));
        stmts.push(
          db.prepare(`
            INSERT INTO payroll (no, date, category, sub_category, staff_id, description, method, debit, credit, balances, unpaid_bonus, unpaid_fund, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'HR Payroll Exp Book', ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, staffId, description, method, debit, credit, unpaidBonus, unpaidFund, vrNo, my, fy, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      } else {
        stmts.push(
          db.prepare(`
            INSERT INTO ${domain} (no, date, category, sub_category, description, method, debit, credit, balances, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, description, method, debit, credit, vrNo, my, fy, domain, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      }
    }

    if (stmts.length > 0) {
      await db.batch(stmts);
    }
    if (Number(body.batchIndex) >= Number(body.totalBatches) - 1) {
      await recalculateLedgerBalances(db, domain, null, null, { forceFullHeal: true });
    }

    return { success: true, insertedCount: stmts.length };
  } catch (err: any) {
    console.error("Error in importBatchLedgerData:", err);
    return { success: false, message: err.message };
  }
}

export async function exportFullSystemBackup(db: any, _body: any = {}, userSession: any = null) {
  try {
    const role = userSession?.role || "Viewer";
    const canSeeSensitive = ["Owner", "Admin", "Finance", "HR"].includes(role);

    const backupTables = [
      "coa_accounts", "bank", "cash", "office", "kitchen", "payroll",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
      "income", "student", "student_money", "pm_cashier_book", "canteen_book",
      "promotion", "uniform_ledger", "staff_fulltime", "staff_parttime",
      "salary_grade_matrix", "pos_items_master", "pos_suppliers", "pos_purchases",
      "pos_sales_orders", "pos_cash_book", "canteen_settlements", "canteen_day_closures",
      "pos_waste_records", "pos_surplus_records", "pos_settings", "app_role_permissions"
    ];

    const tables: Record<string, any[]> = {};
    for (const tbl of backupTables) {
      let rows: any[] = [];
      try {
        const result = await db.prepare(`SELECT * FROM ${tbl} ORDER BY 1 ASC`).all();
        rows = result?.results || [];
      } catch (e) {
        console.warn(`[Backup Table Skip] Table ${tbl}:`, e.message);
        rows = [];
      }

      if ((tbl === "staff_fulltime" || tbl === "staff_parttime") && !canSeeSensitive) {
        rows = rows.map((r: any) => ({
          ...r, basic_amt: 0, extra_amt: 0, total_salary: 0, bonus: 0, fund: 0,
          total_net_amt: 0, nrc_no: "***", bank_account: "***", phone_no: "***", email: "***"
        }));
      }
      tables[tbl] = rows;
    }

    return { success: true, data: { tables } };
  } catch (err: any) {
    console.error("Error in exportFullSystemBackup:", err);
    return { success: false, message: "ZIP Backup ထုတ်ယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

const ALLOWED_RESTORE_COLS: Record<string, { cols: string[]; conflictKey: string }> = {
  coa_accounts: {
    cols: ["account_code", "account_type", "category", "sub_category", "book_scope", "report_group", "is_pl_impact", "is_system_locked", "is_active", "created_by"],
    conflictKey: "account_code"
  },
  bank: {
    cols: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  cash: {
    cols: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  office: {
    cols: ["no", "date", "category", "sub_category", "description", "unit", "unit_price", "method", "debit", "credit", "balances", "liabilities", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  kitchen: {
    cols: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  payroll: {
    cols: ["no", "date", "category", "sub_category", "staff_id", "description", "method", "debit", "credit", "balances", "unpaid_bonus", "unpaid_fund", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  ca_bank: {
    cols: ["no", "date", "responsibility_person", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  ca_cash: {
    cols: ["no", "date", "responsibility_person", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  ca_office: {
    cols: ["no", "date", "responsibility_person", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  ca_kitchen: {
    cols: ["no", "date", "responsibility_person", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  ca_payroll: {
    cols: ["no", "date", "responsibility_person", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  income: {
    cols: ["no", "effect_date", "date", "fy", "student_id", "fyid", "fyid_name", "class", "category", "sub_category", "method", "debit", "credit", "aut_amount", "promo", "my", "vr_no", "remark", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
    conflictKey: "uniqueid"
  },
  student: {
    cols: ["no", "stu_status", "date", "fy", "student_id", "fyid", "name", "fyid_name", "class", "category", "promo", "transfer_date", "status", "gender", "nfc_tag_id", "parents_name", "phone_no", "address", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  student_money: {
    cols: ["no", "date", "fy", "student_id", "fyid", "fyid_name", "class", "method", "debit", "credit", "balances", "remark", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  pm_cashier_book: {
    cols: ["no", "date", "responsibility_person", "category", "description", "method", "debit", "credit", "balances", "vr_no", "my", "fy", "created_by", "uniqueid", "is_locked"],
    conflictKey: "uniqueid"
  },
  canteen_book: {
    cols: ["no", "date", "category", "description", "method", "debit", "credit", "balances", "vr_no", "my", "fy", "created_by", "uniqueid", "is_locked"],
    conflictKey: "uniqueid"
  },
  promotion: {
    cols: ["no", "fy", "class", "category", "registration", "original_price", "pro_a", "pro_b", "pro_c", "pro_d", "pro_e", "half_scholar", "full_scholar", "remark", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  uniform_ledger: {
    cols: ["no", "product_id", "product_name", "type", "size", "opening_stock", "unit_price", "total_amount", "selling_price", "profit_amount", "selling_unit", "current_qty", "total_stock_value", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  staff_fulltime: {
    cols: ["no", "join_date", "category", "staff_id", "name", "staff_idname", "education", "position", "salary_grade", "working_days", "basic_amt", "extra_amt", "total_salary", "bonus", "fund", "total_net_amt", "resigned_date", "status", "gender", "nrc_no", "bank_account", "phone_no", "email", "fund_date", "unpaid_bonus", "unpaid_fund", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  staff_parttime: {
    cols: ["no", "join_date", "category", "staff_id", "name", "staff_idname", "education", "position", "total_salary", "total_net_amt", "resigned_date", "status", "gender", "nrc_no", "bank_account", "phone_no", "email", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  salary_grade_matrix: {
    cols: ["id", "grade_a", "grade_b", "grade_c", "grade_d", "grade_e", "grade_f", "grade_g", "grade_h", "grade_i", "grade_j", "grade_k", "grade_l", "bonus_rate", "fund_rate", "updated_at"],
    conflictKey: "id"
  },
  pos_cash_book: {
    cols: ["no", "date", "category", "description", "method", "debit", "credit", "balances", "ref", "ref_no", "surplus_deficit", "vr_no", "my", "fy", "created_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  pos_items_master: {
    cols: ["barcode", "item_name", "category", "cost_price", "markup_percent", "selling_price", "wholesale_markup", "wholesale_price", "current_stock", "surplus_stock", "is_active", "updated_at"],
    conflictKey: "barcode"
  },
  pos_suppliers: {
    cols: ["supplier_name", "shop_name", "contact_person", "phone_no", "address", "is_active"],
    conflictKey: "supplier_name"
  },
  pos_purchases: {
    cols: ["no", "purchase_no", "voucher_no", "vr_no", "ref", "ref_no", "date", "method", "supplier_name", "shop_name", "phone_no", "address", "category", "item_barcode", "item_name", "qty", "cost_price", "markup_percent", "selling_price", "wholesale_markup", "wholesale_price", "total_cost", "voucher_amount", "surplus_deficit", "remark", "created_by", "uniqueid"],
    conflictKey: "purchase_no"
  },
  pos_sales_orders: {
    cols: ["invoice_no", "date", "payment_method", "student_id", "total_amount", "total_cost", "net_profit", "items_summary", "canteen_vr_no", "uniqueid", "created_by"],
    conflictKey: "uniqueid"
  },
  canteen_settlements: {
    cols: ["settlement_no", "date", "settlement_type", "total_sales_amount", "pocket_money_share", "cash_sales_share", "net_payout_amount", "handed_over_by", "received_by", "remark", "uniqueid"],
    conflictKey: "uniqueid"
  },
  canteen_day_closures: {
    cols: ["date", "closed_at", "closed_by", "total_sales", "cash_sales", "wallet_sales", "total_orders", "status", "remark"],
    conflictKey: "date"
  },
  pos_waste_records: {
    cols: ["waste_no", "date", "reason", "total_loss_cost", "total_items_qty", "items_summary", "items_json", "remark", "reported_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  pos_surplus_records: {
    cols: ["surplus_no", "date", "reason", "total_surplus_value", "total_items_qty", "items_summary", "items_json", "remark", "reported_by", "uniqueid"],
    conflictKey: "uniqueid"
  },
  pos_settings: {
    cols: ["setting_key", "setting_value", "description", "updated_at"],
    conflictKey: "setting_key"
  },
  app_role_permissions: {
    cols: ["role_key", "pages_json", "can_edit", "can_delete", "can_export", "updated_by", "updated_at"],
    conflictKey: "role_key"
  }
};

export async function restoreSystemBackup(db: any, _userSession: any, body: any = {}) {
  try {
    const tables = body.tables || {};
    let restoredCount = 0;
    const restoredTableList: string[] = [];

    for (const [tbl, def] of Object.entries(ALLOWED_RESTORE_COLS)) {
      const rows = Array.isArray(tables[tbl]) ? tables[tbl] : [];
      if (rows.length === 0) continue;

      const allowedCols = def.cols;
      const conflictTarget = def.conflictKey;
      const placeholders = allowedCols.map(() => "?").join(", ");
      const colList = allowedCols.join(", ");

      for (let i = 0; i < rows.length; i += 80) {
        const chunk = rows.slice(i, i + 80);
        const stmts = chunk.map((r: any) => {
          const vals = allowedCols.map((c) => (r[c] === undefined ? null : r[c]));
          return db.prepare(`
            INSERT INTO ${tbl} (${colList}) VALUES (${placeholders})
            ON CONFLICT (${conflictTarget}) DO NOTHING
          `).bind(...vals);
        });
        const batchResults = await db.batch(stmts);
        restoredCount += batchResults.reduce((sum: number, item: any) => sum + Number(item?.meta?.changes || 0), 0);
      }
      restoredTableList.push(tbl);
    }

    // Auto-heal all ledger running balances and summary tables after restore
    const ledgerTablesToHeal = [
      "bank", "cash", "office", "kitchen", "payroll",
      "student_money", "canteen_book", "pm_cashier_book", "pos_cash_book",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"
    ];
    for (const tbl of ledgerTablesToHeal) {
      await recalculateLedgerBalances(db, tbl, null, null, { forceFullHeal: true });
    }
    await rebuildSummaryTables(db, [...ledgerTablesToHeal, "income"]);

    return {
      success: true,
      restoredCount,
      restoredTables: restoredTableList.length,
      message: `Backup Archive မှ Table (${restoredTableList.length}) ခု၊ မှတ်တမ်း (${restoredCount}) ခုအား စစ်ဆေးထည့်သွင်းပြီး စာရင်းလက်ကျန်များ ပြန်လည်ညှိယူပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in restoreSystemBackup:", err);
    return { success: false, message: "Restore ပြုလုပ်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
