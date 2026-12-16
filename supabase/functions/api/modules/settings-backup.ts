// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SYSTEM BACKUP, 3-PACKAGE EXCEL EXPORT, EMAIL & RESTORE (V2.4 PRO)
 * File: supabase/functions/api/modules/settings-backup.ts
 */

import { getSqlClient, normalizeRow, normalizeValue } from "../core/pg-db.ts";
import {
  getCurrentAcademicYear,
  getMyanmarDateString,
  getMonthYearLabel,
  normalizeFyStr,
  normalizeFyClean,
  parseAccountingNum,
  generateUniqueId,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances
} from "../core/utils.ts";
import { recalculateBalances, rebuildSummaryTables } from "./settings.ts";
import { getDashboardData, getFinancialReportData } from "./reports-dashboard.ts";
import {
  getIncomeDetailReportData,
  getMonthlyIncomeReportData,
  getHrSalaryReportData,
  getFundReportData
} from "./reports-matrix.ts";
import { getTrialBalanceData } from "./journal.ts";

const TABLES_WITH_ID = [
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "income", "student_money", "pm_cashier_book", "canteen_book", "pos_cash_book",
  "student", "promotion", "uniform_ledger", "staff_fulltime", "staff_parttime",
  "salary_grade_matrix", "coa_accounts", "pos_items_master", "pos_purchases",
  "pos_sales_orders", "pos_waste_records", "pos_surplus_records",
  "canteen_settlements", "canteen_day_closures", "pos_suppliers",
  "journal_entries", "journal_lines"
];

const TABLES_WITHOUT_ID = [
  "pos_settings", "app_role_permissions", "doc_sequences",
  "student_wallet_balances", "ledger_meta_stats", "daily_coa_summary"
];

const SYSTEM_ALL_TABLES = [...TABLES_WITH_ID, ...TABLES_WITHOUT_ID];
const TABLES_WITH_ID_SET = new Set(TABLES_WITH_ID);

const TABLE_UNIQUE_CONFLICT_COL: Record<string, string> = {
  bank: "uniqueid",
  cash: "uniqueid",
  office: "uniqueid",
  kitchen: "uniqueid",
  payroll: "uniqueid",
  ca_bank: "uniqueid",
  ca_cash: "uniqueid",
  ca_office: "uniqueid",
  ca_kitchen: "uniqueid",
  ca_payroll: "uniqueid",
  income: "uniqueid",
  student_money: "uniqueid",
  pm_cashier_book: "uniqueid",
  canteen_book: "uniqueid",
  pos_cash_book: "uniqueid",
  student: "uniqueid",
  promotion: "uniqueid",
  uniform_ledger: "uniqueid",
  staff_fulltime: "uniqueid",
  staff_parttime: "uniqueid",
  coa_accounts: "account_code",
  pos_items_master: "barcode",
  pos_purchases: "purchase_no",
  pos_sales_orders: "uniqueid",
  pos_waste_records: "uniqueid",
  pos_surplus_records: "uniqueid",
  canteen_settlements: "uniqueid",
  canteen_day_closures: "date",
  pos_suppliers: "supplier_name",
  pos_settings: "setting_key",
  app_role_permissions: "role_key",
  doc_sequences: "seq_key",
  salary_grade_matrix: "id",
  journal_entries: "source_uniqueid"
};

function sanitizeRowForExport(row: any) {
  if (!row || typeof row !== "object") return normalizeValue(row);
  const out = normalizeRow(row);
  if ("password_hash" in out) delete out.password_hash;
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(binary);
}

function utf8ToBase64(str: string): string {
  return uint8ToBase64(new TextEncoder().encode(str));
}

function n(v: any): number {
  const num = Number(v);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function s(v: any, fallback = ""): string {
  if (v === null || v === undefined) return fallback;
  return String(v);
}

// ==============================================================================
// 1. FULL SYSTEM ZIP BACKUP (BIGINT-SAFE + KEYSET PAGINATED)
// ==============================================================================

export async function exportFullSystemBackup(db: any, _body: any = {}, session: any = null) {
  try {
    const backupTimestamp = new Date().toISOString();
    const tablesData: Record<string, any[]> = {};
    let grandTotalRows = 0;

    for (const tableName of SYSTEM_ALL_TABLES) {
      const rows: any[] = [];

      if (TABLES_WITH_ID_SET.has(tableName)) {
        let lastId = 0;
        const CHUNK_SIZE = 1000;
        while (true) {
          const res = await db.prepare(
            `SELECT * FROM ${tableName} WHERE id > ? ORDER BY id ASC LIMIT ?`
          ).bind(lastId, CHUNK_SIZE).all();

          const chunk = res?.results || [];
          if (chunk.length === 0) break;

          for (const r of chunk) {
            rows.push(sanitizeRowForExport(r));
          }
          lastId = Number(chunk[chunk.length - 1].id || 0);
          if (chunk.length < CHUNK_SIZE) break;
        }
      } else {
        const res = await db.prepare(`SELECT * FROM ${tableName} LIMIT 5000`).all();
        for (const r of (res?.results || [])) {
          rows.push(sanitizeRowForExport(r));
        }
      }

      tablesData[tableName] = rows;
      grandTotalRows += rows.length;
    }

    return {
      success: true,
      metadata: {
        system: "Golden ERP Supabase",
        version: "2.4-pro",
        timestamp: backupTimestamp,
        exportedBy: session?.name || session?.username || "Admin",
        tablesCount: SYSTEM_ALL_TABLES.length,
        totalRecords: grandTotalRows
      },
      tables: tablesData
    };
  } catch (err: any) {
    console.error("[Backup Engine Error]:", err);
    return { success: false, message: "Backup ထုတ်ယူရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 2. 3-PACKAGE STYLED EXCEL BUILDER (`main` 20 sheets | `cashier` 9 | `pos` 8)
// ==============================================================================

async function buildLedgerSheet(db: any, cfg: {
  sheetName: string;
  title: string;
  table: string;
  fyWhere: string;
  fyParams: any[];
  hasResp?: boolean;
  hasUnit?: boolean;
  hasStaff?: boolean;
  hasCoa?: boolean;
  orderCol?: string;
}) {
  const orderBy = cfg.orderCol || "id ASC";
  const res = await db.prepare(
    `SELECT * FROM ${cfg.table} ${cfg.fyWhere} ORDER BY ${orderBy} LIMIT 10000`
  ).bind(...cfg.fyParams).all();
  const data = res?.results || [];

  const headers: string[] = ["NO", "DATE"];
  if (cfg.hasResp) headers.push("CASHIER / PERSON");
  headers.push("CATEGORY");
  if (cfg.hasCoa) headers.push("SUB CATEGORY");
  if (cfg.hasStaff) headers.push("STAFF ID");
  headers.push("DESCRIPTION");
  if (cfg.hasUnit) headers.push("QTY", "PRICE");
  headers.push("METHOD", "DEBIT", "CREDIT", "BALANCES");
  if (cfg.hasUnit) headers.push("LIABILITIES");
  if (cfg.hasStaff) headers.push("UNPAID BONUS", "UNPAID FUND");
  if (cfg.hasCoa) headers.push("TRANSFER");
  headers.push("VR NO", "MY", "FY");
  if (cfg.hasCoa) headers.push("ACCOUNT CODE", "ACCOUNT TYPE");
  headers.push("CREATED BY");

  const numericCols: number[] = [];
  const debIdx = headers.indexOf("DEBIT");
  const credIdx = headers.indexOf("CREDIT");
  const balIdx = headers.indexOf("BALANCES");
  const qtyIdx = headers.indexOf("QTY");
  const priceIdx = headers.indexOf("PRICE");
  const liabIdx = headers.indexOf("LIABILITIES");
  const bonIdx = headers.indexOf("UNPAID BONUS");
  const fndIdx = headers.indexOf("UNPAID FUND");

  [qtyIdx, priceIdx, debIdx, credIdx, balIdx, liabIdx, bonIdx, fndIdx].forEach((idx) => {
    if (idx >= 0) numericCols.push(idx);
  });

  let sumDeb = 0;
  let sumCred = 0;
  let lastBal = 0;

  const rows = data.map((r: any, idx: number) => {
    const d = n(r.debit);
    const c = n(r.credit);
    const b = n(r.balances);
    sumDeb += d;
    sumCred += c;
    lastBal = b;

    const row: any[] = [Number(r.no || idx + 1), s(r.date)];
    if (cfg.hasResp) row.push(s(r.responsibility_person, "-"));
    row.push(s(r.category));
    if (cfg.hasCoa) row.push(s(r.sub_category));
    if (cfg.hasStaff) row.push(s(r.staff_id, "Normal"));
    row.push(s(r.description));
    if (cfg.hasUnit) row.push(n(r.unit), n(r.unit_price));
    row.push(s(r.method), d, c, b);
    if (cfg.hasUnit) row.push(n(r.liabilities));
    if (cfg.hasStaff) row.push(n(r.unpaid_bonus), n(r.unpaid_fund));
    if (cfg.hasCoa) row.push(s(r.transfer));
    row.push(s(r.vr_no), s(r.my), s(r.fy));
    if (cfg.hasCoa) row.push(s(r.account_code), s(r.account_type));
    row.push(s(r.created_by));
    return row;
  });

  if (rows.length > 0) {
    const totalRow = new Array(headers.length).fill("");
    totalRow[0] = "Total";
    if (debIdx >= 0) totalRow[debIdx] = n(sumDeb);
    if (credIdx >= 0) totalRow[credIdx] = n(sumCred);
    if (balIdx >= 0) totalRow[balIdx] = n(lastBal);
    rows.push(totalRow);
  }

  return {
    sheetName: cfg.sheetName,
    title: cfg.title,
    headers,
    rows,
    numericCols
  };
}

export async function exportBackupPackage(db: any, body: any = {}, _session: any = null) {
  try {
    const packageKey = String(body.packageKey || body.group || "main").trim().toLowerCase();
    const rawFy = String(body.fy || "").trim();
    const isAllFy = !rawFy || rawFy.toLowerCase() === "all";
    const cleanFy = isAllFy ? "" : normalizeFyClean(rawFy);
    const prefixedFy = isAllFy ? "" : `FY ${cleanFy}`;
    const reportFy = cleanFy || getCurrentAcademicYear();
    const fyLabel = isAllFy ? "All Academic Years" : `FY ${cleanFy}`;

    const fyPrefWhere = isAllFy ? "" : "WHERE fy = ?";
    const fyPrefParams = isAllFy ? [] : [prefixedFy];
    const fyCleanWhere = isAllFy ? "" : "WHERE fy IN (?, ?)";
    const fyCleanParams = isAllFy ? [] : [cleanFy, prefixedFy];

    const startYr = cleanFy ? (parseInt(cleanFy.split("-")[0], 10) || 2026) : 2026;
    const dateRangeWhere = isAllFy ? "" : "WHERE date >= ? AND date <= ?";
    const dateRangeParams = isAllFy ? [] : [`${startYr}-03-01`, `${startYr + 1}-02-29`];

    const sheets: any[] = [];
    let packageTitle = "Finance, Lists, COA & Reports";

    if (packageKey === "main") {
      packageTitle = "Package 1: Finance, Lists, COA & Reports";

      // 1. Dashboard Summary
      const dashRes = await getDashboardData(db, { fy: isAllFy ? "all" : reportFy });
      const dashDaily = dashRes?.dailyBalances || dashRes?.data?.dailyBalances || [];
      const dashStats = dashRes?.stats || dashRes?.data?.financials || {};
      sheets.push({
        sheetName: "Dashboard Summary",
        title: "EXECUTIVE FINANCIAL DASHBOARD SUMMARY",
        headers: ["SECTION / BOOK", "ACCOUNT BALANCE", "CASHIER BALANCE", "DIFFERENCE"],
        rows: [
          ...dashDaily.map((d: any) => [d.label, n(d.account), n(d.cashier), n(d.diff)]),
          ["Total Revenue", n(dashStats.totalRevenue ?? dashStats.totalIncome), "", ""],
          ["Total Expenses", n(dashStats.totalExpenses ?? dashStats.totalExpense), "", ""],
          ["Net Surplus / (Deficit)", n(dashStats.netProfit), "", ""]
        ],
        numericCols: [1, 2, 3]
      });

      // 2. Main Income Book
      const incRes = await db.prepare(
        `SELECT * FROM income ${fyPrefWhere} ORDER BY id ASC LIMIT 10000`
      ).bind(...fyPrefParams).all();
      const incRows = incRes?.results || [];
      let incDeb = 0, incCred = 0;
      const incFormatted = incRows.map((r: any, idx: number) => {
        const d = n(r.debit), c = n(r.credit);
        incDeb += d; incCred += c;
        return [
          Number(r.no || idx + 1), s(r.effect_date), s(r.date), s(r.fy),
          Number(r.student_id || 0), s(r.fyid), s(r.fyid_name), s(r.class),
          s(r.category), s(r.sub_category), s(r.method), d, c, n(r.aut_amount),
          s(r.promo), s(r.my), s(r.vr_no), s(r.remark), s(r.account_code), s(r.account_type)
        ];
      });
      if (incFormatted.length > 0) {
        incFormatted.push(["Total", "", "", "", "", "", "", "", "", "", "", n(incDeb), n(incCred), "", "", "", "", "", "", ""]);
      }
      sheets.push({
        sheetName: "Main Income Book",
        title: "MAIN INCOME BOOK (TUITION & FEES)",
        headers: ["NO", "EFFECT DATE", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "CATEGORY", "SUB CATEGORY", "METHOD", "DEBIT", "CREDIT", "AUT AMOUNT", "PROMO", "MY", "VR NO", "REMARK", "ACCOUNT CODE", "ACCOUNT TYPE"],
        rows: incFormatted,
        numericCols: [11, 12, 13]
      });

      // 3-7. Main Books (Bank, Cash, Office, Kitchen, HR Payroll)
      sheets.push(await buildLedgerSheet(db, { sheetName: "Main Bank Book", title: "MAIN BANK BOOK", table: "bank", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Main Cash Book", title: "MAIN CASH BOOK", table: "cash", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Office Exp Book", title: "OFFICE EXPENSE BOOK", table: "office", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasUnit: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Kitchen Exp Book", title: "KITCHEN EXPENSE BOOK", table: "kitchen", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "HR Payroll Book", title: "HR PAYROLL EXPENSE BOOK", table: "payroll", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasStaff: true, hasCoa: true }));

      // 8. Student List
      const stuRes = await db.prepare(`SELECT * FROM student ${fyCleanWhere} ORDER BY fy DESC, no ASC LIMIT 10000`).bind(...fyCleanParams).all();
      sheets.push({
        sheetName: "Student List",
        title: "STUDENT DIRECTORY LIST",
        headers: ["NO", "STU STATUS", "DATE", "FY", "ID", "FYID", "NAME", "GENDER", "CLASS", "CATEGORY", "PROMO", "STATUS", "TRANSFER DATE", "PARENTS NAME", "PHONE NO", "ADDRESS"],
        rows: (stuRes?.results || []).map((r: any, idx: number) => [
          Number(r.no || idx + 1), s(r.stu_status), s(r.date), s(r.fy), Number(r.student_id || 0),
          s(r.fyid), s(r.name), s(r.gender), s(r.class), s(r.category), s(r.promo), s(r.status),
          s(r.transfer_date), s(r.parents_name), s(r.phone_no), s(r.address)
        ]),
        numericCols: []
      });

      // 9. Full Time Staff
      const ftRes = await db.prepare(`SELECT * FROM staff_fulltime ORDER BY staff_id ASC LIMIT 5000`).all();
      sheets.push({
        sheetName: "Full Time Staff",
        title: "FULL TIME STAFF LIST",
        headers: ["STAFF ID", "JOIN DATE", "NAME", "EDUCATION", "POSITION", "GRADE", "DAYS", "BASIC", "EXTRA", "TOTAL SALARY", "BONUS", "FUND", "NET AMT", "UNPAID BONUS", "UNPAID FUND", "STATUS", "PHONE"],
        rows: (ftRes?.results || []).map((r: any) => [
          Number(r.staff_id || 0), s(r.join_date), s(r.name), s(r.education), s(r.position), s(r.salary_grade),
          n(r.working_days), n(r.basic_amt), n(r.extra_amt), n(r.total_salary), n(r.bonus), n(r.fund),
          n(r.total_net_amt), n(r.unpaid_bonus), n(r.unpaid_fund), s(r.status), s(r.phone_no)
        ]),
        numericCols: [7, 8, 9, 10, 11, 12, 13, 14]
      });

      // 10. Part Time Staff
      const ptRes = await db.prepare(`SELECT * FROM staff_parttime ORDER BY staff_id ASC LIMIT 5000`).all();
      sheets.push({
        sheetName: "Part Time Staff",
        title: "PART TIME STAFF LIST",
        headers: ["STAFF ID", "JOIN DATE", "NAME", "EDUCATION", "POSITION", "TOTAL SALARY", "NET AMT", "STATUS", "PHONE"],
        rows: (ptRes?.results || []).map((r: any) => [
          Number(r.staff_id || 0), s(r.join_date), s(r.name), s(r.education), s(r.position),
          n(r.total_salary), n(r.total_net_amt), s(r.status), s(r.phone_no)
        ]),
        numericCols: [5, 6]
      });

      // 11. Salary Grade Matrix
      const grdRes = await db.prepare(`SELECT * FROM salary_grade_matrix LIMIT 10`).all();
      sheets.push({
        sheetName: "Salary Grade Matrix",
        title: "SALARY GRADE MATRIX SETTINGS",
        headers: ["GRADE A", "GRADE B", "GRADE C", "GRADE D", "GRADE E", "GRADE F", "GRADE G", "GRADE H", "GRADE I", "GRADE J", "GRADE K", "GRADE L", "BONUS RATE", "FUND RATE"],
        rows: (grdRes?.results || []).map((r: any) => [
          n(r.grade_a), n(r.grade_b), n(r.grade_c), n(r.grade_d), n(r.grade_e), n(r.grade_f),
          n(r.grade_g), n(r.grade_h), n(r.grade_i), n(r.grade_j), n(r.grade_k), n(r.grade_l),
          n(r.bonus_rate), n(r.fund_rate)
        ]),
        numericCols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
      });

      // 12. Uniform Ledger
      const uniRes = await db.prepare(`SELECT * FROM uniform_ledger ORDER BY id ASC LIMIT 5000`).all();
      sheets.push({
        sheetName: "Uniform Ledger",
        title: "UNIFORM INVENTORY LEDGER",
        headers: ["NO", "PRODUCT ID", "PRODUCT NAME", "TYPE", "SIZE", "OPENING STOCK", "UNIT PRICE", "TOTAL AMOUNT", "SELLING PRICE", "PROFIT AMT", "SELLING UNIT", "CURRENT QTY", "STOCK VALUE"],
        rows: (uniRes?.results || []).map((r: any, idx: number) => [
          Number(r.no || idx + 1), s(r.product_id), s(r.product_name), s(r.type), s(r.size),
          n(r.opening_stock), n(r.unit_price), n(r.total_amount), n(r.selling_price), n(r.profit_amount),
          n(r.selling_unit), n(r.current_qty), n(r.total_stock_value)
        ]),
        numericCols: [5, 6, 7, 8, 9, 10, 11, 12]
      });

      // 13. Promotion List
      const proRes = await db.prepare(`SELECT * FROM promotion ${fyCleanWhere} ORDER BY fy DESC, id ASC LIMIT 5000`).bind(...fyCleanParams).all();
      sheets.push({
        sheetName: "Promotion List",
        title: "PROMOTION FEE RATE MATRIX",
        headers: ["NO", "FY", "CLASS", "CATEGORY", "REGISTRATION", "ORIGINAL PRICE", "PRO A", "PRO B", "PRO C", "PRO D", "PRO E", "HALF SCHOLAR", "FULL SCHOLAR", "REMARK"],
        rows: (proRes?.results || []).map((r: any, idx: number) => [
          Number(r.no || idx + 1), s(r.fy), s(r.class), s(r.category), n(r.registration), n(r.original_price),
          n(r.pro_a), n(r.pro_b), n(r.pro_c), n(r.pro_d), n(r.pro_e), n(r.half_scholar), n(r.full_scholar), s(r.remark)
        ]),
        numericCols: [4, 5, 6, 7, 8, 9, 10, 11, 12]
      });

      // 14. Chart of Accounts
      const coaRes = await db.prepare(`SELECT * FROM coa_accounts ORDER BY account_code ASC LIMIT 5000`).all();
      sheets.push({
        sheetName: "Chart of Accounts",
        title: "CHART OF ACCOUNTS (COA MASTER)",
        headers: ["CODE", "TYPE", "CATEGORY", "SUB CATEGORY", "BOOK SCOPE", "REPORT GROUP", "P&L IMPACT", "ACTIVE"],
        rows: (coaRes?.results || []).map((r: any) => [
          s(r.account_code), s(r.account_type), s(r.category), s(r.sub_category),
          s(r.book_scope), s(r.report_group), Number(r.is_pl_impact || 0), Number(r.is_active || 0)
        ]),
        numericCols: []
      });

      // 15 & 16. P&L Statement + Balance Sheet
      const finRes = await getFinancialReportData(db, { fy: isAllFy ? "all" : reportFy });
      const pl = finRes?.data?.pl || {};
      const plRows: any[] = [];
      (pl.revenueBooks || []).forEach((b: any) => {
        (b.items || []).forEach((it: any) => plRows.push(["REVENUE", b.bookName, it.category, n(it.amount)]));
      });
      plRows.push(["Total Revenue", "", "", n(finRes?.totalRevenue ?? finRes?.data?.kpis?.totalRevenue)]);
      (pl.expenseBooks || []).forEach((b: any) => {
        (b.items || []).forEach((it: any) => plRows.push(["EXPENSE", b.bookName, it.category, n(it.amount)]));
      });
      plRows.push(["Total Expenses", "", "", n(finRes?.totalExpenses ?? finRes?.data?.kpis?.totalExpense)]);
      plRows.push(["Net Surplus / (Profit)", "", "", n(finRes?.netProfit ?? finRes?.data?.kpis?.netSurplus)]);
      sheets.push({
        sheetName: "P&L Statement",
        title: "PROFIT & LOSS STATEMENT",
        headers: ["SECTION", "BOOK NAME", "CATEGORY", "AMOUNT (MMK)"],
        rows: plRows,
        numericCols: [3]
      });

      const flatAssets = finRes?.assets || [];
      const flatLiab = finRes?.liabilities || [];
      const bsRows: any[] = [
        ...flatAssets.map((a: any) => ["ASSET", a.name, n(a.amount)]),
        ["Total Assets", "", n(finRes?.totalAssets ?? finRes?.data?.kpis?.totalAssets)],
        ...flatLiab.map((l: any) => ["LIABILITY", l.name, n(l.amount)]),
        ["Total Liabilities", "", n(finRes?.totalLiabilities ?? finRes?.data?.kpis?.totalLiabilities)],
        ["EQUITY", "Total Equity (incl. Current Net Profit)", n(finRes?.totalEquity ?? finRes?.data?.kpis?.totalEquity)]
      ];
      sheets.push({
        sheetName: "Balance Sheet",
        title: "STATEMENT OF FINANCIAL POSITION (BALANCE SHEET)",
        headers: ["ACCOUNT TYPE", "ACCOUNT NAME", "AMOUNT (MMK)"],
        rows: bsRows,
        numericCols: [2]
      });

      // 17. Trial Balance
      const tbRes = await getTrialBalanceData(db, { fy: reportFy });
      const tbRows = (tbRes?.data || []).map((r: any, i: number) => [
        i + 1, s(r.accountCode), s(r.accountName), s(r.accountType),
        n(r.totalDebit), n(r.totalCredit), n(r.netDebit), n(r.netCredit)
      ]);
      if (tbRes?.totals) {
        tbRows.push(["Total", "", "", "", n(tbRes.totals.totalDebit), n(tbRes.totals.totalCredit), n(tbRes.totals.netDebit), n(tbRes.totals.netCredit)]);
      }
      sheets.push({
        sheetName: "Trial Balance",
        title: "GENERAL LEDGER TRIAL BALANCE",
        headers: ["NO", "CODE", "ACCOUNT NAME", "TYPE", "TOTAL DEBIT", "TOTAL CREDIT", "NET DEBIT", "NET CREDIT"],
        rows: tbRows,
        numericCols: [4, 5, 6, 7]
      });

      // 18. Income Detail
      const indRes = await getIncomeDetailReportData(db, { fy: reportFy });
      sheets.push({
        sheetName: "Income Detail",
        title: "STUDENT TUITION INCOME DETAIL",
        headers: ["NO", "CLASS", "FYID", "STUDENT NAME", "CATEGORY", "PROMO", "TOTAL TUITION", "PAID AMOUNT", "BALANCE DUE"],
        rows: (indRes?.data || []).map((r: any, i: number) => [
          i + 1, s(r.class), s(r.fyid), s(r.studentName), s(r.category), s(r.promo),
          n(r.totalTuition), n(r.paidAmount), n(r.balanceDue)
        ]),
        numericCols: [6, 7, 8]
      });

      // 19. Monthly Income
      const monRes = await getMonthlyIncomeReportData(db, { fy: reportFy });
      sheets.push({
        sheetName: "Monthly Income",
        title: "MONTHLY INCOME SUMMARY (INREP)",
        headers: ["NO", "MONTH", "REGISTRATION", "SERVICES", "FERRY", "NIGHT STUDY", "OTHERS", "TOTAL INCOME"],
        rows: (monRes?.data || []).map((r: any, i: number) => [
          i + 1, s(r.month), n(r.registration), n(r.services), n(r.ferry), n(r.nightStudy), n(r.others), n(r.total)
        ]),
        numericCols: [2, 3, 4, 5, 6, 7]
      });

      // 20. HR Salary & Fund Report
      const [hrSalRes, fundRes] = await Promise.all([
        getHrSalaryReportData(db, { fy: reportFy }),
        getFundReportData(db, {})
      ]);
      const hrFundRows: any[] = [];
      (hrSalRes?.data?.rows || []).forEach((r: any) => {
        hrFundRows.push(["MONTHLY SALARY", r.month, n(r.selected?.ftSalary), n(r.selected?.ptSalary), n(r.selected?.bonusFund), n(r.selected?.total)]);
      });
      hrFundRows.push(["", "", "", "", "", ""]);
      hrFundRows.push(["STAFF ID", "STAFF NAME", "POSITION", "UNPAID BONUS", "UNPAID FUND", "TOTAL BALANCE"]);
      (fundRes?.data || []).forEach((r: any) => {
        hrFundRows.push([r.staffId, s(r.name), s(r.position), n(r.bonusBalance), n(r.fundBalance), n(r.totalBalances)]);
      });
      sheets.push({
        sheetName: "HR Salary & Fund",
        title: "HR SALARY SUMMARY & UNPAID BONUS/FUND REPORT",
        headers: ["TYPE / ID", "MONTH / NAME", "FT SALARY / POS", "PT SALARY / BONUS", "BONUS-FUND / FUND", "TOTAL (MMK)"],
        rows: hrFundRows,
        numericCols: [3, 4, 5]
      });
    } else if (packageKey === "cashier") {
      packageTitle = "Package 2: Cashier Books & Student Money";

      // 1-5. Cashier Sub-Books
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Bank (CABank)", title: "CASHIER BANK BOOK", table: "ca_bank", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Cash (CACash)", title: "CASHIER CASH BOOK", table: "ca_cash", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Office (CAOffice)", title: "CASHIER OFFICE BOOK", table: "ca_office", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Kitchen (CAKitchen)", title: "CASHIER KITCHEN BOOK", table: "ca_kitchen", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Payroll (CAPayroll)", title: "CASHIER PAYROLL BOOK", table: "ca_payroll", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));

      // 6. Student Money Ledger
      const smRes = await db.prepare(`SELECT * FROM student_money ${fyCleanWhere} ORDER BY id ASC LIMIT 10000`).bind(...fyCleanParams).all();
      let smDeb = 0, smCred = 0;
      const smRows = (smRes?.results || []).map((r: any, idx: number) => {
        const d = n(r.debit), c = n(r.credit);
        smDeb += d; smCred += c;
        return [
          Number(r.no || idx + 1), s(r.date), s(r.fy), Number(r.student_id || 0), s(r.fyid),
          s(r.fyid_name), s(r.class), s(r.method), d, c, n(r.balances), s(r.remark), s(r.created_by)
        ];
      });
      if (smRows.length > 0) smRows.push(["Total", "", "", "", "", "", "", "", n(smDeb), n(smCred), n(smDeb - smCred), "", ""]);
      sheets.push({
        sheetName: "Student Money",
        title: "STUDENT MONEY LEDGER & TRUST WALLET",
        headers: ["NO", "DATE", "FY", "STUDENT ID", "FYID", "STUDENT NAME", "CLASS", "METHOD", "DEPOSIT", "WITHDRAW", "BALANCES", "REMARK", "CREATED BY"],
        rows: smRows,
        numericCols: [8, 9, 10]
      });

      // 7. PM Cashier Book
      sheets.push(await buildLedgerSheet(db, { sheetName: "PM Cashier Book", title: "PM CASHIER BOOK", table: "pm_cashier_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true }));

      // 8. Canteen Book
      sheets.push(await buildLedgerSheet(db, { sheetName: "Canteen Book", title: "CANTEEN CLEARING BOOK", table: "canteen_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams }));

      // 9. Evening Settlements
      const setRes = await db.prepare(`SELECT * FROM canteen_settlements ${dateRangeWhere} ORDER BY id ASC LIMIT 5000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "Evening Settlement",
        title: "CANTEEN EVENING SETTLEMENTS",
        headers: ["SETTLEMENT NO", "DATE", "TYPE", "TOTAL SALES", "POCKET MONEY SHARE", "CASH SHARE", "NET PAYOUT", "HANDED OVER BY", "RECEIVED BY", "REMARK"],
        rows: (setRes?.results || []).map((r: any) => [
          s(r.settlement_no), s(r.date), s(r.settlement_type), n(r.total_sales_amount),
          n(r.pocket_money_share), n(r.cash_sales_share), n(r.net_payout_amount),
          s(r.handed_over_by), s(r.received_by), s(r.remark)
        ]),
        numericCols: [3, 4, 5, 6]
      });
    } else if (packageKey === "pos") {
      packageTitle = "Package 3: Canteen POS System";

      // 1. POS Cash Book
      sheets.push(await buildLedgerSheet(db, { sheetName: "POS Cash Book", title: "CANTEEN POS CASH BOOK", table: "pos_cash_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams }));

      // 2. Items & Stock Master
      const itemsRes = await db.prepare(`SELECT * FROM pos_items_master ORDER BY item_name ASC LIMIT 5000`).all();
      sheets.push({
        sheetName: "Items & Stock Master",
        title: "POS ITEMS & STOCK MASTER",
        headers: ["BARCODE", "ITEM NAME", "CATEGORY", "COST PRICE", "MARKUP %", "SELLING PRICE", "WHOLESALE PRICE", "CURRENT STOCK", "SURPLUS STOCK", "ACTIVE"],
        rows: (itemsRes?.results || []).map((r: any) => [
          s(r.barcode), s(r.item_name), s(r.category), n(r.cost_price), n(r.markup_percent),
          n(r.selling_price), n(r.wholesale_price), n(r.current_stock), n(r.surplus_stock), Number(r.is_active || 0)
        ]),
        numericCols: [3, 4, 5, 6, 7, 8]
      });

      // 3. POS Purchases
      const purRes = await db.prepare(`SELECT * FROM pos_purchases ${dateRangeWhere} ORDER BY id ASC LIMIT 10000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "POS Purchases",
        title: "POS STOCK PURCHASES",
        headers: ["NO", "PURCHASE NO", "DATE", "METHOD", "SUPPLIER", "BARCODE", "ITEM NAME", "QTY", "COST PRICE", "TOTAL COST", "SELLING PRICE", "REMARK"],
        rows: (purRes?.results || []).map((r: any, idx: number) => [
          Number(r.no || idx + 1), s(r.purchase_no), s(r.date), s(r.method), s(r.supplier_name),
          s(r.item_barcode), s(r.item_name), n(r.qty), n(r.cost_price), n(r.total_cost), n(r.selling_price), s(r.remark)
        ]),
        numericCols: [7, 8, 9, 10]
      });

      // 4. POS Sales Orders
      const ordRes = await db.prepare(`SELECT * FROM pos_sales_orders ${dateRangeWhere} ORDER BY id ASC LIMIT 10000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "POS Sales Orders",
        title: "POS SALES ORDERS",
        headers: ["INVOICE NO", "DATE", "PAYMENT METHOD", "STUDENT ID", "ITEMS SUMMARY", "TOTAL AMOUNT", "TOTAL COST", "NET PROFIT", "CREATED BY"],
        rows: (ordRes?.results || []).map((r: any) => [
          s(r.invoice_no), s(r.date), s(r.payment_method), r.student_id ?? "",
          s(r.items_summary), n(r.total_amount), n(r.total_cost), n(r.net_profit), s(r.created_by)
        ]),
        numericCols: [5, 6, 7]
      });

      // 5. Waste Records
      const wstRes = await db.prepare(`SELECT * FROM pos_waste_records ${dateRangeWhere} ORDER BY id ASC LIMIT 5000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "Waste Records",
        title: "POS WASTE & DAMAGED RECORDS",
        headers: ["WASTE NO", "DATE", "REASON", "TOTAL QTY", "TOTAL LOSS COST", "ITEMS SUMMARY", "REMARK", "REPORTED BY"],
        rows: (wstRes?.results || []).map((r: any) => [
          s(r.waste_no), s(r.date), s(r.reason), n(r.total_items_qty), n(r.total_loss_cost),
          s(r.items_summary), s(r.remark), s(r.reported_by)
        ]),
        numericCols: [3, 4]
      });

      // 6. Surplus Records
      const surRes = await db.prepare(`SELECT * FROM pos_surplus_records ${dateRangeWhere} ORDER BY id ASC LIMIT 5000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "Surplus Records",
        title: "POS AUDIT SURPLUS RECORDS",
        headers: ["SURPLUS NO", "DATE", "REASON", "TOTAL QTY", "TOTAL SURPLUS VALUE", "ITEMS SUMMARY", "REMARK", "REPORTED BY"],
        rows: (surRes?.results || []).map((r: any) => [
          s(r.surplus_no), s(r.date), s(r.reason), n(r.total_items_qty), n(r.total_surplus_value),
          s(r.items_summary), s(r.remark), s(r.reported_by)
        ]),
        numericCols: [3, 4]
      });

      // 7. POS Suppliers
      const supRes = await db.prepare(`SELECT * FROM pos_suppliers ORDER BY id ASC LIMIT 2000`).all();
      sheets.push({
        sheetName: "POS Suppliers",
        title: "POS SUPPLIERS DIRECTORY",
        headers: ["ID", "SUPPLIER NAME", "SHOP NAME", "CONTACT PERSON", "PHONE NO", "ADDRESS", "ACTIVE"],
        rows: (supRes?.results || []).map((r: any) => [
          Number(r.id || 0), s(r.supplier_name), s(r.shop_name), s(r.contact_person),
          s(r.phone_no), s(r.address), Number(r.is_active || 0)
        ]),
        numericCols: []
      });

      // 8. Day Closures
      const clsRes = await db.prepare(`SELECT * FROM canteen_day_closures ${dateRangeWhere} ORDER BY date DESC LIMIT 2000`).bind(...dateRangeParams).all();
      sheets.push({
        sheetName: "Day Closures",
        title: "CANTEEN DAILY CLOSURES",
        headers: ["DATE", "CLOSED BY", "TOTAL ORDERS", "TOTAL SALES", "CASH SALES", "WALLET SALES", "STATUS", "REMARK"],
        rows: (clsRes?.results || []).map((r: any) => [
          s(r.date), s(r.closed_by), Number(r.total_orders || 0), n(r.total_sales),
          n(r.cash_sales), n(r.wallet_sales), s(r.status), s(r.remark)
        ]),
        numericCols: [2, 3, 4, 5]
      });
    } else {
      return { success: false, message: `မမှန်ကန်သော Package Key (${packageKey}) ဖြစ်ပါသည်။` };
    }

    const totalRecords = sheets.reduce((sum, sh) => sum + (Array.isArray(sh.rows) ? sh.rows.length : 0), 0);

    return {
      success: true,
      packageKey,
      packageTitle,
      fy: isAllFy ? "all" : cleanFy,
      fyLabel,
      totalRecords,
      sheets
    };
  } catch (err: any) {
    console.error("[exportBackupPackage Error]:", err);
    return { success: false, message: "Excel Package ထုတ်ယူရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 3. GROUP EXPORT, ADMIN EMAIL BACKUP (RESEND), RESTORE & BATCH EXCEL IMPORT
// ==============================================================================

export async function exportGroupDataByFy(db: any, body: any = {}, _session: any = null) {
  try {
    const rawFy = String(body.fy || "").trim();
    const isAllFy = !rawFy || rawFy.toLowerCase() === "all";
    const fy = isAllFy ? "ALL" : normalizeFyStr(rawFy || getCurrentAcademicYear());
    const group = String(body.packageKey || body.group || "main").toLowerCase();

    let targetTables: string[] = [];
    if (group === "main") {
      targetTables = ["income", "bank", "cash", "office", "kitchen", "payroll"];
    } else if (group === "cashier") {
      targetTables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll", "pm_cashier_book", "canteen_book"];
    } else if (group === "pos") {
      targetTables = ["pos_cash_book", "pos_items_master", "pos_purchases", "pos_sales_orders"];
    } else if (group === "spmms") {
      targetTables = ["student_money", "canteen_book", "pos_cash_book"];
    } else {
      targetTables = ["income", "bank", "cash"];
    }

    const data: Record<string, any[]> = {};
    for (const tbl of targetTables) {
      const hasFy = !["pos_items_master", "pos_purchases", "pos_sales_orders"].includes(tbl);
      const res = (!isAllFy && hasFy)
        ? await db.prepare(`SELECT * FROM ${tbl} WHERE fy = ? ORDER BY id ASC LIMIT 10000`).bind(fy).all()
        : await db.prepare(`SELECT * FROM ${tbl} ORDER BY id ASC LIMIT 10000`).all();
      data[tbl] = (res.results || []).map(sanitizeRowForExport);
    }

    return {
      success: true,
      fy,
      group,
      tables: data
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function sendGroupEmailBackupByFy(db: any, session: any, body: any = {}, envObj: any = {}) {
  try {
    const rawFy = String(body.fy || "").trim();
    const isAllFy = !rawFy || rawFy.toLowerCase() === "all";
    const fyLabel = isAllFy ? "ALL" : normalizeFyClean(rawFy);
    const packageKey = String(body.packageKey || body.group || "main").trim().toLowerCase();

    const emailTo = envObj.BACKUP_EMAIL || Deno.env.get("BACKUP_EMAIL") || "goldeneduprivateschool@gmail.com";
    const apiKey = envObj.RESEND_API_KEY || Deno.env.get("RESEND_API_KEY") || "";
    const fromAddr = envObj.RESEND_FROM_EMAIL || Deno.env.get("RESEND_FROM_EMAIL") || "Golden ERP Backup <onboarding@resend.dev>";

    if (!apiKey) {
      return {
        success: false,
        message: "RESEND_API_KEY မသတ်မှတ်ရသေးသဖြင့် အီးမေးလ် ပေးပို့၍ မရပါ။ Supabase Dashboard -> Edge Functions -> Secrets တွင် RESEND_API_KEY ထည့်သွင်းပါ။"
      };
    }

    const todayStr = getMyanmarDateString();
    const incomingBase64 = String(body.excelBase64 || "").trim();

    let attachmentFilename = String(body.fileName || "").trim();
    let attachmentBase64 = "";

    if (incomingBase64) {
      attachmentBase64 = incomingBase64.replace(/^data:[^;]+;base64,/, "");
      if (!attachmentFilename) {
        attachmentFilename = `Golden_ERP_${packageKey}_FY_${fyLabel}_${todayStr}.xlsx`;
      }
    } else {
      const backupData = await exportGroupDataByFy(db, { fy: isAllFy ? "all" : fyLabel, packageKey }, session);
      const jsonStr = JSON.stringify(backupData, null, 2);
      attachmentBase64 = utf8ToBase64(jsonStr);
      attachmentFilename = `Golden_ERP_${packageKey}_FY_${fyLabel}_${todayStr}.json`;
    }

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [emailTo],
        subject: `[Golden ERP Backup] Package: ${packageKey.toUpperCase()} - FY ${fyLabel} (${todayStr})`,
        text: `Golden Education Financial Management System ၏ ${packageKey.toUpperCase()} Package (FY ${fyLabel}) Backup ဖိုင်အား ပူးတွဲပေးပို့အပ်ပါသည်။`,
        attachments: [
          {
            filename: attachmentFilename,
            content: attachmentBase64
          }
        ]
      })
    });

    if (!resendRes.ok) {
      const errText = await resendRes.text();
      return {
        success: false,
        message: `Email ပေးပို့မှု မအောင်မြင်ပါ (${resendRes.status}): ${errText}`
      };
    }

    return {
      success: true,
      message: `${attachmentFilename} အား (${emailTo}) သို့ အောင်မြင်စွာ ပေးပို့ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: "Email ပေးပို့ရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function restoreSystemBackup(db: any, _session: any, body: any = {}) {
  try {
    const backupPayload = body.backupData || body;
    const tablesData = backupPayload.tables;
    const replaceAll = body.replaceAll === true;

    if (!tablesData || typeof tablesData !== "object") {
      return { success: false, message: "မှန်ကန်သော Backup Data Format မဟုတ်ပါ။" };
    }

    const sql = getSqlClient();
    let totalRestoredRecords = 0;

    // Exclude derived summary/journal tables on merge-restore so FK/summary triggers rebuild cleanly
    const RESTORE_SAFE_TABLES = SYSTEM_ALL_TABLES.filter(
      (t) => !["journal_entries", "journal_lines", "student_wallet_balances", "ledger_meta_stats", "daily_coa_summary"].includes(t)
    );

    const orderedTables = RESTORE_SAFE_TABLES.filter(
      (t) => Array.isArray(tablesData[t]) && tablesData[t].length > 0
    );

    await sql.begin(async (tx: any) => {
      if (replaceAll) {
        const reversed = [...orderedTables].reverse();
        for (const tbl of reversed) {
          await tx`TRUNCATE TABLE ${tx(tbl)} RESTART IDENTITY CASCADE`;
        }
      }

      for (const tableName of orderedTables) {
        const rows = tablesData[tableName];
        const conflictCol = TABLE_UNIQUE_CONFLICT_COL[tableName] || "";

        for (const item of rows) {
          if (!item || typeof item !== "object") continue;
          const clean: Record<string, any> = {};
          for (const [k, v] of Object.entries(item)) {
            if (k === "id" && TABLES_WITH_ID_SET.has(tableName) && tableName !== "salary_grade_matrix") {
              continue;
            }
            if (tableName === "pos_purchases" && k === "supplier_id") {
              clean[k] = null;
              continue;
            }
            clean[k] = v === undefined ? null : v;
          }

          if (Object.keys(clean).length === 0) continue;

          if (conflictCol && clean[conflictCol] !== undefined && clean[conflictCol] !== null && clean[conflictCol] !== "") {
            const res = await tx`
              INSERT INTO ${tx(tableName)} ${tx(clean)}
              ON CONFLICT (${tx(conflictCol)}) DO NOTHING
              RETURNING 1
            `;
            totalRestoredRecords += res.length;
          } else {
            await tx`INSERT INTO ${tx(tableName)} ${tx(clean)}`;
            totalRestoredRecords++;
          }
        }
      }
    });

    try {
      await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
    } catch (seqErr: any) {
      console.warn("[Restore] fn_resync_doc_sequences:", seqErr.message);
    }

    await recalculateBalances(db, { confirmAll: true, fy: null });

    return {
      success: true,
      restoredRecords: totalRestoredRecords,
      message: `Database အား အောင်မြင်စွာ Restore ပြုလုပ်ပြီးပါပြီ။ (ထည့်သွင်းပြီး မှတ်တမ်း: ${totalRestoredRecords})`
    };
  } catch (err: any) {
    console.error("[Restore Error]:", err);
    return { success: false, message: "Restore လုပ်ဆောင်ရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function importBatchLedgerData(db: any, session: any, body: any = {}) {
  try {
    const domain = String(body.targetDomain || "").trim().toLowerCase();
    const ALLOWED = new Set(["bank", "cash", "office", "kitchen", "payroll"]);
    if (!ALLOWED.has(domain)) {
      return { success: false, message: `မမှန်ကန်သော Import Domain (${domain}) ဖြစ်ပါသည်။` };
    }

    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (rows.length === 0) {
      return { success: true, insertedCount: 0, message: "Import လုပ်ရန် Row မရှိပါ။" };
    }

    const prefixMap: Record<string, string> = {
      bank: "BNK", cash: "CAH", office: "OFF", kitchen: "KIT", payroll: "SAL"
    };
    const bookNameMap: Record<string, string> = {
      bank: "Main Bank Book",
      cash: "Main Cash Book",
      office: "Office Exp Book",
      kitchen: "Kitchen Exp Book",
      payroll: "HR Payroll Exp Book"
    };
    const prefix = prefixMap[domain];
    const bookTitle = bookNameMap[domain];
    const createdBy = session?.name || session?.username || "Import";

    const pick = (r: any, keys: string[]) => {
      for (const k of keys) {
        if (r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== "") return r[k];
      }
      const lowerMap = new Map(Object.keys(r).map((k) => [k.toLowerCase().trim(), r[k]]));
      for (const k of keys) {
        const val = lowerMap.get(k.toLowerCase());
        if (val !== undefined && val !== null && String(val).trim() !== "") return val;
      }
      return "";
    };

    const stmts: any[] = [];
    const affectedFys = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || typeof r !== "object") continue;

      const rawDate = pick(r, ["DATE", "date"]);
      if (!rawDate || String(rawDate).toLowerCase() === "total") continue;

      const entryDate = getMyanmarDateString(String(rawDate));
      const fy = normalizeFyStr(pick(r, ["FY", "fy"]) || entryDate);
      const my = String(pick(r, ["MY", "my"]) || getMonthYearLabel(entryDate));
      const category = String(pick(r, ["CATEGORY", "category"]) || "General").trim();
      const subCategory = String(pick(r, ["SUB CATEGORY", "sub_category", "subCategory"]) || "General").trim();
      const description = String(pick(r, ["DESCRIPTION", "description"]) || "").trim();
      const method = String(pick(r, ["METHOD", "method"]) || (domain === "bank" ? "Bank" : "Cash")).trim();
      const debit = parseAccountingNum(pick(r, ["DEBIT", "debit"]));
      const credit = parseAccountingNum(pick(r, ["CREDIT", "credit"]));
      const transfer = String(pick(r, ["TRANSFER", "transfer"]) || "").trim();
      const accCode = String(pick(r, ["ACCOUNT CODE", "account_code", "accountCode"]) || "").trim();
      const accType = String(pick(r, ["ACCOUNT TYPE", "account_type", "accountType"]) || (credit > debit ? "EXPENSE" : "REVENUE")).trim();

      if (debit === 0 && credit === 0 && !description) continue;

      const noVal = parseInt(pick(r, ["NO", "no"]), 10) || (await generateFyNo(db, domain, fy));
      const vrNo = String(pick(r, ["VR NO", "vr_no", "vrNo"]) || await generateVoucherNo(db, domain, prefix, entryDate));
      const uniqueid = String(pick(r, ["UNIQUEID", "uniqueid", "uniqueId"]) || generateUniqueId(prefix));

      affectedFys.add(fy);

      if (domain === "office") {
        const unit = parseAccountingNum(pick(r, ["QTY", "UNIT", "unit"]));
        const unitPrice = parseAccountingNum(pick(r, ["PRICE", "UNIT PRICE", "unit_price"]));
        const liab = parseAccountingNum(pick(r, ["LIABILITIES", "liabilities"]));
        stmts.push(
          db.prepare(`
            INSERT INTO office (
              no, date, category, sub_category, description, unit, unit_price, method,
              debit, credit, balances, liabilities, transfer, vr_no, my, fy, book_name,
              created_by, created_at, uniqueid, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, description, unit, unitPrice, method,
            debit, credit, liab, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, accCode, accType
          )
        );
      } else if (domain === "payroll") {
        const staffId = String(pick(r, ["STAFF ID", "staff_id", "staffId"]) || "Normal").trim();
        const uBonus = parseAccountingNum(pick(r, ["UNPAID BONUS", "unpaid_bonus"]));
        const uFund = parseAccountingNum(pick(r, ["UNPAID FUND", "unpaid_fund"]));
        stmts.push(
          db.prepare(`
            INSERT INTO payroll (
              no, date, category, sub_category, staff_id, description, method,
              debit, credit, balances, unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy,
              book_name, created_by, created_at, uniqueid, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, staffId, description, method,
            debit, credit, uBonus, uFund, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, accCode, accType
          )
        );
      } else {
        stmts.push(
          db.prepare(`
            INSERT INTO ${domain} (
              no, date, category, sub_category, description, method,
              debit, credit, balances, transfer, vr_no, my, fy, book_name,
              created_by, created_at, uniqueid, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, description, method,
            debit, credit, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, accCode, accType
          )
        );
      }
    }

    let insertedCount = 0;
    if (stmts.length > 0) {
      const results = await db.batch(stmts);
      insertedCount = results.reduce((sum: number, r: any) => sum + Number(r?.meta?.changes || 0), 0);
    }

    const batchIndex = Number(body.batchIndex || 0);
    const totalBatches = Number(body.totalBatches || 1);
    if (batchIndex + 1 >= totalBatches) {
      for (const fyVal of affectedFys) {
        await recalculateLedgerBalances(db, domain, fyVal, null, { forceFullHeal: true });
      }
      await rebuildSummaryTables(db, [domain]);
      try {
        await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
      } catch (_e) { }
    }

    return {
      success: true,
      insertedCount,
      importedCount: insertedCount,
      message: `${domain.toUpperCase()} batch import completed (${insertedCount} inserted).`
    };
  } catch (err: any) {
    console.error("[importBatchLedgerData Error]:", err);
    return { success: false, message: "Excel Import အမှား: " + err.message };
  }
}

export async function runDailyMidnightBackup(db: any, _body: any = {}, envObj: any = {}) {
  try {
    const currentFy = getCurrentAcademicYear();

    if (envObj.RESEND_API_KEY) {
      await sendGroupEmailBackupByFy(db, null, { fy: currentFy, packageKey: "main" }, envObj);
    }

    try {
      await db.prepare(`SELECT public.fn_cleanup_security_logs(180)`).first();
    } catch (_e) { }

    return {
      success: true,
      timestamp: new Date().toISOString(),
      message: "Daily Midnight Backup & Security Log Cleanup ပြီးဆုံးပါပြီ။"
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
