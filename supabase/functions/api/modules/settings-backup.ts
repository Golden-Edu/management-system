// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SYSTEM BACKUP, 3-PACKAGE EXCEL EXPORT, CSV IMPORT, SAFE PURGE & RESTORE (V2.6 PRO)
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
  parseCleanIntId,
  autoDetectGender,
  sanitizeFyidStr,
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

const COA_BOOK_ALIASES: Record<string, string[]> = {
  CA_BANK:    ["CASHIER", "BANK"],
  CABANK:     ["CASHIER", "BANK"],
  CA_CASH:    ["CASHIER", "CASH"],
  CACASH:     ["CASHIER", "CASH"],
  CA_OFFICE:  ["CASHIER", "OFFICE"],
  CAOFFICE:   ["CASHIER", "OFFICE"],
  CA_KITCHEN: ["CASHIER", "KITCHEN"],
  CAKITCHEN:  ["CASHIER", "KITCHEN"],
  CA_PAYROLL: ["CASHIER", "PAYROLL"],
  CAPAYROLL:  ["CASHIER", "PAYROLL"],
  CASHIER:    ["CASHIER", "BANK", "CASH", "OFFICE", "KITCHEN", "PAYROLL"]
};

function normalizeScopeTokensLocal(rawScope: string): string[] {
  const clean = String(rawScope || "").trim().toUpperCase();
  if (!clean || clean === "ALL" || clean === "GLOBAL") return [];
  if (COA_BOOK_ALIASES[clean]) return COA_BOOK_ALIASES[clean];
  return clean.split(",").map((s) => s.trim()).filter(Boolean);
}

function matchesScopeLocal(rowScopeStr: any, requestedTokens: string[]): boolean {
  if (!requestedTokens || requestedTokens.length === 0) return true;
  const rowTokens = String(rowScopeStr || "ALL")
    .toUpperCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (rowTokens.includes("ALL") || rowTokens.includes("GLOBAL")) return true;
  return requestedTokens.some((req) => rowTokens.includes(req));
}

async function buildBatchCoaResolver(db: any) {
  let coaRows: any[] = [];
  try {
    const res = await db.prepare(`
      SELECT id, account_code, account_type, category, sub_category, book_scope, is_pl_impact, is_active
      FROM coa_accounts
      ORDER BY is_active DESC, id ASC
    `).all();
    coaRows = res?.results || [];
  } catch (_e) {
    coaRows = [];
  }

  return function resolve(input: {
    uniqueId?: string;
    coaId?: number;
    accountCode?: string;
    accountType?: string;
    category?: string;
    subCategory?: string;
    bookScope?: string;
    debit?: number;
    credit?: number;
  }) {
    const uid = String(input.uniqueId || "").trim().toUpperCase();
    const debit = Number(input.debit || 0);
    const credit = Number(input.credit || 0);

    let forcedCode: string | null = null;
    if (uid.startsWith("TRANS_")) forcedCode = "9001";
    else if (uid.startsWith("DAILY_INC_") || (uid.startsWith("INCMAIN_") && !uid.startsWith("INCMAIN_REFUND_"))) forcedCode = "9002";
    else if (uid.startsWith("INCCASHIER_") && !uid.startsWith("INCCASHIER_REFUND_")) forcedCode = "9002";
    else if (uid.startsWith("INCMAIN_REFUND_") || uid.startsWith("INCCASHIER_REFUND_")) forcedCode = "9003";
    else if (uid.startsWith("UNICASHIER_") && !uid.startsWith("UNICASHIER_OFF_")) forcedCode = "9004";
    else if (uid.startsWith("UNIPROFIT_")) forcedCode = "4201";

    if (forcedCode) {
      const f = coaRows.find((r) => String(r.account_code || "").trim() === forcedCode);
      if (f) {
        return {
          coaId: Number(f.id),
          accountCode: String(f.account_code || ""),
          accountType: String(f.account_type || "TRANSFER")
        };
      }
    }

    const explicitId = Number(input.coaId || 0);
    if (explicitId > 0) {
      const byId = coaRows.find((r) => Number(r.id) === explicitId);
      if (byId) {
        return {
          coaId: Number(byId.id),
          accountCode: String(byId.account_code || ""),
          accountType: String(byId.account_type || "EXPENSE")
        };
      }
    }

    const explicitCode = String(input.accountCode || "").trim();
    if (explicitCode) {
      const byCode = coaRows.find((r) => String(r.account_code || "").trim() === explicitCode);
      if (byCode) {
        return {
          coaId: Number(byCode.id),
          accountCode: String(byCode.account_code || ""),
          accountType: String(byCode.account_type || "EXPENSE")
        };
      }
    }

    let searchCat = String(input.category || "").trim();
    if (searchCat.toLowerCase() === "advance unifrom") searchCat = "Advance Uniform";
    if (searchCat.toLowerCase() === "adv/ref") searchCat = "Adv / Ref";
    const rawSub = String(input.subCategory || "").trim();
    const explicitType = String(input.accountType || "").trim().toUpperCase();
    const scopeTokens = normalizeScopeTokensLocal(input.bookScope || "");

    if (searchCat && rawSub) {
      const catLow = searchCat.toLowerCase();
      const subLow = rawSub.toLowerCase();
      const candidates = coaRows.filter(
        (r) =>
          String(r.category || "").trim().toLowerCase() === catLow &&
          String(r.sub_category || "").trim().toLowerCase() === subLow
      );
      if (candidates.length > 0) {
        const picked =
          candidates.find((r) => (!explicitType || r.account_type === explicitType) && matchesScopeLocal(r.book_scope, scopeTokens)) ||
          candidates.find((r) => !explicitType || r.account_type === explicitType) ||
          candidates[0];
        return {
          coaId: Number(picked.id),
          accountCode: String(picked.account_code || ""),
          accountType: String(picked.account_type || "EXPENSE")
        };
      }
    }

    if (searchCat) {
      const catLow = searchCat.toLowerCase();
      const catCandidates = coaRows
        .filter((r) => String(r.category || "").trim().toLowerCase() === catLow)
        .sort((a, b) => {
          const actDiff = Number(b.is_active ?? 1) - Number(a.is_active ?? 1);
          if (actDiff !== 0) return actDiff;
          const aGen = String(a.sub_category || "").trim().toLowerCase() === "general" ? 0 : 1;
          const bGen = String(b.sub_category || "").trim().toLowerCase() === "general" ? 0 : 1;
          if (aGen !== bGen) return aGen - bGen;
          return Number(a.id) - Number(b.id);
        });

      if (catCandidates.length > 0) {
        const picked =
          catCandidates.find((r) => (!explicitType || r.account_type === explicitType) && matchesScopeLocal(r.book_scope, scopeTokens)) ||
          catCandidates.find((r) => matchesScopeLocal(r.book_scope, scopeTokens)) ||
          catCandidates[0];
        return {
          coaId: Number(picked.id),
          accountCode: String(picked.account_code || ""),
          accountType: String(picked.account_type || "EXPENSE")
        };
      }
    }

    return {
      coaId: 0,
      accountCode: explicitCode,
      accountType: explicitType || (credit > debit ? "EXPENSE" : "REVENUE")
    };
  };
}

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
        version: "2.5-pro",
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

      // 3-7. Main Books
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
      const allIndRows: any[] = [];
      let indHeaders: string[] = [];
      let indPage = 1;
      while (indPage <= 25) {
        const indRes = await getIncomeDetailReportData(db, { fy: reportFy, page: indPage, limit: 500 });
        if (indPage === 1 && Array.isArray(indRes?.headers)) {
          indHeaders = indRes.headers;
        }
        const chunk = Array.isArray(indRes?.data) ? indRes.data : [];
        if (chunk.length === 0) break;
        allIndRows.push(...chunk);
        if (allIndRows.length >= Number(indRes?.totalRows || 0) || chunk.length < 500) break;
        indPage++;
      }

      if (indHeaders.length > 0) {
        const indNumCols: number[] = [];
        for (let c = 10; c < indHeaders.length; c++) indNumCols.push(c);
        const formattedIndRows = allIndRows.map((arr: any) => Array.isArray(arr) ? arr : Object.values(arr));
        if (formattedIndRows.length > 0) {
          const grandRow = new Array(indHeaders.length).fill("");
          grandRow[0] = "Total";
          for (const c of indNumCols) {
            grandRow[c] = n(formattedIndRows.reduce((sum, r) => sum + (typeof r[c] === "number" ? r[c] : 0), 0));
          }
          formattedIndRows.push(grandRow);
        }
        sheets.push({
          sheetName: "Income Detail",
          title: "STUDENT TUITION INCOME DETAIL (INDETAIL)",
          headers: indHeaders,
          rows: formattedIndRows,
          numericCols: indNumCols
        });
      } else {
        sheets.push({
          sheetName: "Income Detail",
          title: "STUDENT TUITION INCOME DETAIL",
          headers: ["NO", "FY", "ID", "FYID", "STUDENT NAME", "CLASS", "TOTAL"],
          rows: [],
          numericCols: [6]
        });
      }

      // 19. Monthly Income
      const monRes = await getMonthlyIncomeReportData(db, { fy: reportFy });
      const t1 = monRes?.table1 || {};
      const t2 = monRes?.table2 || {};
      const monHeaders = Array.isArray(t1.headers) ? t1.headers : ["ACCOUNT / CATEGORY", "TOTAL"];
      const monNumCols: number[] = [];
      for (let c = 1; c < monHeaders.length; c++) monNumCols.push(c);

      const monRows: any[] = [];
      if (Array.isArray(t1.data)) {
        monRows.push(["1. BY SUB-CATEGORY", ...new Array(monHeaders.length - 1).fill("")]);
        monRows.push(...t1.data);
        if (Array.isArray(t1.totalRow)) monRows.push(t1.totalRow);
      }
      if (Array.isArray(t2.data)) {
        monRows.push(new Array(monHeaders.length).fill(""));
        monRows.push(["2. BY STUDENT CATEGORY", ...new Array(monHeaders.length - 1).fill("")]);
        monRows.push(...t2.data);
        if (Array.isArray(t2.totalRow)) monRows.push(t2.totalRow);
      }
      sheets.push({
        sheetName: "Monthly Income",
        title: "MONTHLY INCOME SUMMARY (INREP)",
        headers: monHeaders,
        rows: monRows,
        numericCols: monNumCols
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

      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Bank (CABank)", title: "CASHIER BANK BOOK", table: "ca_bank", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Cash (CACash)", title: "CASHIER CASH BOOK", table: "ca_cash", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Office (CAOffice)", title: "CASHIER OFFICE BOOK", table: "ca_office", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Kitchen (CAKitchen)", title: "CASHIER KITCHEN BOOK", table: "ca_kitchen", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Cashier Payroll (CAPayroll)", title: "CASHIER PAYROLL BOOK", table: "ca_payroll", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true, hasCoa: true }));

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

      sheets.push(await buildLedgerSheet(db, { sheetName: "PM Cashier Book", title: "PM CASHIER BOOK", table: "pm_cashier_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams, hasResp: true }));
      sheets.push(await buildLedgerSheet(db, { sheetName: "Canteen Book", title: "CANTEEN CLEARING BOOK", table: "canteen_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams }));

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

      sheets.push(await buildLedgerSheet(db, { sheetName: "POS Cash Book", title: "CANTEEN POS CASH BOOK", table: "pos_cash_book", fyWhere: fyPrefWhere, fyParams: fyPrefParams }));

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
// 3. GROUP EXPORT, ADMIN EMAIL BACKUP (RESEND), RESTORE & LEGACY BATCH IMPORT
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
    const resolveCoa = await buildBatchCoaResolver(db);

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
      const rawCode = String(pick(r, ["ACCOUNT CODE", "account_code", "accountCode"]) || "").trim();
      const rawType = String(pick(r, ["ACCOUNT TYPE", "account_type", "accountType"]) || "").trim();

      if (debit === 0 && credit === 0 && !description) continue;

      const noVal = parseInt(pick(r, ["NO", "no"]), 10) || (await generateFyNo(db, domain, fy));
      const vrNo = String(pick(r, ["VR NO", "vr_no", "vrNo"]) || await generateVoucherNo(db, domain, prefix, entryDate));
      const uniqueid = String(pick(r, ["UNIQUEID", "uniqueid", "uniqueId"]) || generateUniqueId(prefix));

      const coaResolved = resolveCoa({
        uniqueId: uniqueid,
        accountCode: rawCode,
        accountType: rawType,
        category,
        subCategory,
        bookScope: domain.toUpperCase(),
        debit,
        credit
      });
      const coaId = coaResolved.coaId;
      const accCode = coaResolved.accountCode || rawCode;
      const accType = coaResolved.accountType || rawType || (credit > debit ? "EXPENSE" : "REVENUE");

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
              created_by, created_at, uniqueid, coa_id, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, description, unit, unitPrice, method,
            debit, credit, liab, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, coaId, accCode, accType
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
              book_name, created_by, created_at, uniqueid, coa_id, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, staffId, description, method,
            debit, credit, uBonus, uFund, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, coaId, accCode, accType
          )
        );
      } else {
        stmts.push(
          db.prepare(`
            INSERT INTO ${domain} (
              no, date, category, sub_category, description, method,
              debit, credit, balances, transfer, vr_no, my, fy, book_name,
              created_by, created_at, uniqueid, coa_id, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(
            noVal, entryDate, category, subCategory, description, method,
            debit, credit, transfer, vrNo, my, fy, bookTitle, createdBy, uniqueid, coaId, accCode, accType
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

// ==============================================================================
// 4. ALL-SYSTEM CSV IMPORT REGISTRY, TEMPLATE ENGINE & SAFE DATA PURGE (ADMIN ONLY)
// ==============================================================================

interface CsvFieldSpec {
  header: string;
  dbCol: string;
  type: "str" | "num" | "int" | "date" | "bool";
  required?: boolean;
  example?: string | number;
  aliases?: string[];
}

interface TableRegistrySpec {
  key: string;
  label: string;
  group: string;
  hasFy: boolean;
  fyStyle: "prefixed" | "clean" | "none";
  hasBalances: boolean;
  vrPrefix?: string;
  bookTitle?: string;
  orderBy: string;
  allowImport: boolean;
  allowDelete: boolean;
  deleteNote?: string;
  fields: CsvFieldSpec[];
}

const DATA_TABLE_REGISTRY: TableRegistrySpec[] = [
  {
    key: "bank",
    label: "Main Bank Book (bank)",
    group: "Main Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "BNK",
    bookTitle: "Main Bank Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    deleteNote: "Main Bank Book စာရင်းများနှင့် ဆက်စပ် Summary / Journal များကို ရှင်းလင်းပါမည်။",
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Other Income" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General Other Income", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Bank Deposit" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Bank" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 500000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "4301", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "REVENUE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "cash",
    label: "Main Cash Book (cash)",
    group: "Main Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAH",
    bookTitle: "Main Cash Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    deleteNote: "Main Cash Book စာရင်းများနှင့် ဆက်စပ် Summary / Journal များကို ရှင်းလင်းပါမည်။",
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Other Income" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General Other Income", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Cash Receipt" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 250000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "4301", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "REVENUE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "income",
    label: "Main Income Book (income)",
    group: "Main Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: false,
    vrPrefix: "INC",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    deleteNote: "Main Income Book (ကျောင်းလခ) စာရင်းများနှင့် Summary များကို ရှင်းလင်းပါမည်။",
    fields: [
      { header: "EFFECT DATE", dbCol: "effect_date", type: "date", example: "2026-04-01", aliases: ["EFFECT_DATE"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "STUDENT ID", dbCol: "student_id", type: "int", required: true, example: 1001, aliases: ["ID", "STUDENT_ID"] },
      { header: "FYID", dbCol: "fyid", type: "str", example: "2627-STU-1001" },
      { header: "STUDENT NAME", dbCol: "fyid_name", type: "str", required: true, example: "2627-STU-1001 - Mg Aung", aliases: ["FYID NAME", "FYID_NAME", "NAME"] },
      { header: "CLASS", dbCol: "class", type: "str", example: "Grade 10" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Boarder" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", required: true, example: "Registration", aliases: ["SUB_CATEGORY"] },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 500000 },
      { header: "AUT AMOUNT", dbCol: "aut_amount", type: "num", example: 500000, aliases: ["AUT_AMOUNT"] },
      { header: "PROMO", dbCol: "promo", type: "str", example: "Original price" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "April Tuition" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "4101", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "REVENUE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "office",
    label: "Office Exp Book (office)",
    group: "Expense Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "OFF",
    bookTitle: "Office Exp Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Admin Exp" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General Admin", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "A4 Paper & Stationery" },
      { header: "QTY", dbCol: "unit", type: "num", example: 5, aliases: ["UNIT"] },
      { header: "PRICE", dbCol: "unit_price", type: "num", example: 12000, aliases: ["UNIT PRICE", "UNIT_PRICE"] },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 60000 },
      { header: "LIABILITIES", dbCol: "liabilities", type: "num", example: 0 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5301", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "kitchen",
    label: "Kitchen Exp Book (kitchen)",
    group: "Expense Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "KIT",
    bookTitle: "Kitchen Exp Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Rice & Oil" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Rice 5 Bags" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 350000 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5201", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "payroll",
    label: "HR Payroll Book (payroll)",
    group: "Expense Books",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "SAL",
    bookTitle: "HR Payroll Exp Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Full Time Salary" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "Monthly Salary", aliases: ["SUB_CATEGORY"] },
      { header: "STAFF ID", dbCol: "staff_id", type: "str", example: "1", aliases: ["STAFF_ID"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "April Salary - Daw Mya" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 450000 },
      { header: "UNPAID BONUS", dbCol: "unpaid_bonus", type: "num", example: 20000, aliases: ["UNPAID_BONUS"] },
      { header: "UNPAID FUND", dbCol: "unpaid_fund", type: "num", example: 22500, aliases: ["UNPAID_FUND"] },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5101", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "student",
    label: "Student List (student)",
    group: "List & Inventory",
    hasFy: true,
    fyStyle: "clean",
    hasBalances: false,
    vrPrefix: "STU",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "STU STATUS", dbCol: "stu_status", type: "str", example: "New Student", aliases: ["STU_STATUS"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "FY", dbCol: "fy", type: "str", example: "2026-2027" },
      { header: "STUDENT ID", dbCol: "student_id", type: "int", example: 1001, aliases: ["ID", "STUDENT_ID"] },
      { header: "FYID", dbCol: "fyid", type: "str", example: "2627-STU-1001" },
      { header: "NAME", dbCol: "name", type: "str", required: true, example: "Mg Kyaw Zin" },
      { header: "GENDER", dbCol: "gender", type: "str", example: "Male" },
      { header: "CLASS", dbCol: "class", type: "str", required: true, example: "Grade 10" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Boarder" },
      { header: "PROMO", dbCol: "promo", type: "str", example: "Original price" },
      { header: "STATUS", dbCol: "status", type: "str", example: "Active" },
      { header: "TRANSFER DATE", dbCol: "transfer_date", type: "str", example: "", aliases: ["TRANSFER_DATE"] },
      { header: "NFC TAG ID", dbCol: "nfc_tag_id", type: "str", example: "", aliases: ["NFC_TAG_ID"] },
      { header: "PARENTS NAME", dbCol: "parents_name", type: "str", example: "U Ba + Daw Hla", aliases: ["PARENTS_NAME"] },
      { header: "PHONE NO", dbCol: "phone_no", type: "str", example: "09123456789", aliases: ["PHONE_NO", "PHONE"] },
      { header: "ADDRESS", dbCol: "address", type: "str", example: "Yangon" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "staff_fulltime",
    label: "Full Time Staff (staff_fulltime)",
    group: "List & Inventory",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "STF",
    orderBy: "staff_id ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "JOIN DATE", dbCol: "join_date", type: "date", required: true, example: "2026-03-01", aliases: ["JOIN_DATE"] },
      { header: "STAFF ID", dbCol: "staff_id", type: "int", example: 101, aliases: ["STAFF_ID"] },
      { header: "NAME", dbCol: "name", type: "str", required: true, example: "Daw Aye Aye" },
      { header: "GENDER", dbCol: "gender", type: "str", example: "Female" },
      { header: "EDUCATION", dbCol: "education", type: "str", example: "B.Ed" },
      { header: "POSITION", dbCol: "position", type: "str", required: true, example: "Senior Teacher" },
      { header: "GRADE", dbCol: "salary_grade", type: "str", example: "Grade A", aliases: ["SALARY GRADE", "SALARY_GRADE"] },
      { header: "DAYS", dbCol: "working_days", type: "num", example: 26, aliases: ["WORKING DAYS", "WORKING_DAYS"] },
      { header: "BASIC", dbCol: "basic_amt", type: "num", example: 400000, aliases: ["BASIC AMT", "BASIC_AMT"] },
      { header: "EXTRA", dbCol: "extra_amt", type: "num", example: 50000, aliases: ["EXTRA AMT", "EXTRA_AMT"] },
      { header: "TOTAL SALARY", dbCol: "total_salary", type: "num", example: 450000, aliases: ["TOTAL_SALARY"] },
      { header: "BONUS", dbCol: "bonus", type: "num", example: 20000 },
      { header: "FUND", dbCol: "fund", type: "num", example: 22500 },
      { header: "NET AMT", dbCol: "total_net_amt", type: "num", example: 407500, aliases: ["TOTAL NET AMT", "TOTAL_NET_AMT"] },
      { header: "UNPAID BONUS", dbCol: "unpaid_bonus", type: "num", example: 0, aliases: ["UNPAID_BONUS"] },
      { header: "UNPAID FUND", dbCol: "unpaid_fund", type: "num", example: 0, aliases: ["UNPAID_FUND"] },
      { header: "STATUS", dbCol: "status", type: "str", example: "Active" },
      { header: "NRC NO", dbCol: "nrc_no", type: "str", example: "", aliases: ["NRC_NO"] },
      { header: "BANK ACCOUNT", dbCol: "bank_account", type: "str", example: "", aliases: ["BANK_ACCOUNT"] },
      { header: "PHONE", dbCol: "phone_no", type: "str", example: "09111222333", aliases: ["PHONE NO", "PHONE_NO"] },
      { header: "EMAIL", dbCol: "email", type: "str", example: "" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "staff_parttime",
    label: "Part Time Staff (staff_parttime)",
    group: "List & Inventory",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "STP",
    orderBy: "staff_id ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "JOIN DATE", dbCol: "join_date", type: "date", required: true, example: "2026-03-01", aliases: ["JOIN_DATE"] },
      { header: "STAFF ID", dbCol: "staff_id", type: "int", example: 201, aliases: ["STAFF_ID"] },
      { header: "NAME", dbCol: "name", type: "str", required: true, example: "U Zaw Zaw" },
      { header: "GENDER", dbCol: "gender", type: "str", example: "Male" },
      { header: "EDUCATION", dbCol: "education", type: "str", example: "M.Sc" },
      { header: "POSITION", dbCol: "position", type: "str", required: true, example: "Part-Time Lecturer" },
      { header: "TOTAL SALARY", dbCol: "total_salary", type: "num", example: 250000, aliases: ["TOTAL_SALARY"] },
      { header: "NET AMT", dbCol: "total_net_amt", type: "num", example: 250000, aliases: ["TOTAL NET AMT", "TOTAL_NET_AMT"] },
      { header: "STATUS", dbCol: "status", type: "str", example: "Active" },
      { header: "NRC NO", dbCol: "nrc_no", type: "str", example: "", aliases: ["NRC_NO"] },
      { header: "BANK ACCOUNT", dbCol: "bank_account", type: "str", example: "", aliases: ["BANK_ACCOUNT"] },
      { header: "PHONE", dbCol: "phone_no", type: "str", example: "09444555666", aliases: ["PHONE NO", "PHONE_NO"] },
      { header: "EMAIL", dbCol: "email", type: "str", example: "" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "uniform_ledger",
    label: "Uniform Ledger (uniform_ledger)",
    group: "List & Inventory",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "UNI",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "PRODUCT ID", dbCol: "product_id", type: "str", required: true, example: "UNI-001", aliases: ["PRODUCT_ID"] },
      { header: "PRODUCT NAME", dbCol: "product_name", type: "str", required: true, example: "School Shirt", aliases: ["PRODUCT_NAME"] },
      { header: "TYPE", dbCol: "type", type: "str", example: "Shirt" },
      { header: "SIZE", dbCol: "size", type: "str", example: "M" },
      { header: "OPENING STOCK", dbCol: "opening_stock", type: "num", example: 100, aliases: ["OPENING_STOCK"] },
      { header: "UNIT PRICE", dbCol: "unit_price", type: "num", example: 8000, aliases: ["UNIT_PRICE"] },
      { header: "TOTAL AMOUNT", dbCol: "total_amount", type: "num", example: 800000, aliases: ["TOTAL_AMOUNT"] },
      { header: "SELLING PRICE", dbCol: "selling_price", type: "num", example: 10000, aliases: ["SELLING_PRICE"] },
      { header: "PROFIT AMT", dbCol: "profit_amount", type: "num", example: 2000, aliases: ["PROFIT AMOUNT", "PROFIT_AMOUNT"] },
      { header: "SELLING UNIT", dbCol: "selling_unit", type: "num", example: 0, aliases: ["SELLING_UNIT"] },
      { header: "CURRENT QTY", dbCol: "current_qty", type: "num", example: 100, aliases: ["CURRENT_QTY"] },
      { header: "STOCK VALUE", dbCol: "total_stock_value", type: "num", example: 800000, aliases: ["TOTAL STOCK VALUE", "TOTAL_STOCK_VALUE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "promotion",
    label: "Promotion List (promotion)",
    group: "List & Inventory",
    hasFy: true,
    fyStyle: "clean",
    hasBalances: false,
    vrPrefix: "PRO",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "FY", dbCol: "fy", type: "str", required: true, example: "2026-2027" },
      { header: "CLASS", dbCol: "class", type: "str", required: true, example: "Grade 10" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Boarder" },
      { header: "REGISTRATION", dbCol: "registration", type: "num", example: 300000 },
      { header: "ORIGINAL PRICE", dbCol: "original_price", type: "num", example: 3500000, aliases: ["ORIGINAL_PRICE"] },
      { header: "PRO A", dbCol: "pro_a", type: "num", example: 3200000, aliases: ["PRO_A"] },
      { header: "PRO B", dbCol: "pro_b", type: "num", example: 3000000, aliases: ["PRO_B"] },
      { header: "PRO C", dbCol: "pro_c", type: "num", example: 2800000, aliases: ["PRO_C"] },
      { header: "PRO D", dbCol: "pro_d", type: "num", example: 2500000, aliases: ["PRO_D"] },
      { header: "PRO E", dbCol: "pro_e", type: "num", example: 2200000, aliases: ["PRO_E"] },
      { header: "HALF SCHOLAR", dbCol: "half_scholar", type: "num", example: 1750000, aliases: ["HALF_SCHOLAR"] },
      { header: "FULL SCHOLAR", dbCol: "full_scholar", type: "num", example: 0, aliases: ["FULL_SCHOLAR"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "2026-2027 Fee Matrix" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "ca_bank",
    label: "Cashier Bank Book (ca_bank)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAB",
    bookTitle: "Cashier Bank Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", example: "Cashier 1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Income" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Cashier Bank Receipt" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Bank" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 100000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "REVENUE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "ca_cash",
    label: "Cashier Cash Book (ca_cash)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAC",
    bookTitle: "Cashier Cash Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", example: "Cashier 1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Income" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Cashier Cash Receipt" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 100000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "REVENUE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "ca_office",
    label: "Cashier Office Book (ca_office)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAO",
    bookTitle: "Cashier Office Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", example: "Cashier 1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Admin Exp" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General Admin", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Office Petty Cash" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 15000 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5301", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "ca_kitchen",
    label: "Cashier Kitchen Book (ca_kitchen)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAK",
    bookTitle: "Cashier Kitchen Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", example: "Cashier 1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Vegetables" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "General", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Daily Market" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 50000 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5204", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "ca_payroll",
    label: "Cashier Payroll Book (ca_payroll)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAP",
    bookTitle: "Cashier Payroll Book",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", example: "Cashier 1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Full Time Salary" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "Monthly Salary", aliases: ["SUB_CATEGORY"] },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Salary Advance" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 0 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 100000 },
      { header: "TRANSFER", dbCol: "transfer", type: "str", example: "" },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "ACCOUNT CODE", dbCol: "account_code", type: "str", example: "5101", aliases: ["ACCOUNT_CODE"] },
      { header: "ACCOUNT TYPE", dbCol: "account_type", type: "str", example: "EXPENSE", aliases: ["ACCOUNT_TYPE"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "student_money",
    label: "Student Money Ledger (student_money)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "clean",
    hasBalances: true,
    vrPrefix: "STM",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    deleteNote: "Student Money မှတ်တမ်းများနှင့် Student Wallet Balances Summary များကို ရှင်းလင်းပါမည်။",
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "FY", dbCol: "fy", type: "str", example: "2026-2027" },
      { header: "STUDENT ID", dbCol: "student_id", type: "int", required: true, example: 1001, aliases: ["ID", "STUDENT_ID"] },
      { header: "FYID", dbCol: "fyid", type: "str", example: "2627-STU-1001" },
      { header: "STUDENT NAME", dbCol: "fyid_name", type: "str", required: true, example: "Mg Kyaw Zin", aliases: ["FYID NAME", "FYID_NAME", "NAME"] },
      { header: "CLASS", dbCol: "class", type: "str", example: "Grade 10" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEPOSIT", dbCol: "debit", type: "num", example: 50000, aliases: ["DEBIT"] },
      { header: "WITHDRAW", dbCol: "credit", type: "num", example: 0, aliases: ["CREDIT"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "Pocket Money Deposit" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "pm_cashier_book",
    label: "PM Cashier Book (pm_cashier_book)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "PMC",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CASHIER / PERSON", dbCol: "responsibility_person", type: "str", required: true, example: "pm_cashier1", aliases: ["RESPONSIBILITY PERSON", "RESPONSIBILITY_PERSON"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Float Receive" },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Daily Float" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 100000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "canteen_book",
    label: "Canteen Clearing Book (canteen_book)",
    group: "Cashier & Student Money",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "CAN",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "POS Sales" },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Canteen Clearing" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Transfer" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 80000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "pos_cash_book",
    label: "POS Cash Book (pos_cash_book)",
    group: "Canteen POS System",
    hasFy: true,
    fyStyle: "prefixed",
    hasBalances: true,
    vrPrefix: "POS",
    orderBy: "no ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "POS Sales" },
      { header: "DESCRIPTION", dbCol: "description", type: "str", required: true, example: "Daily Cash Sales" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "DEBIT", dbCol: "debit", type: "num", example: 150000 },
      { header: "CREDIT", dbCol: "credit", type: "num", example: 0 },
      { header: "REF", dbCol: "ref", type: "str", example: "" },
      { header: "REF NO", dbCol: "ref_no", type: "str", example: "", aliases: ["REF_NO"] },
      { header: "SURPLUS DEFICIT", dbCol: "surplus_deficit", type: "num", example: 0, aliases: ["SURPLUS_DEFICIT"] },
      { header: "VR NO", dbCol: "vr_no", type: "str", example: "", aliases: ["VR_NO"] },
      { header: "FY", dbCol: "fy", type: "str", example: "FY 2026-2027" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "pos_items_master",
    label: "POS Items & Stock Master (pos_items_master)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "BARCODE", dbCol: "barcode", type: "str", required: true, example: "8850001001" },
      { header: "ITEM NAME", dbCol: "item_name", type: "str", required: true, example: "Mineral Water 500ml", aliases: ["ITEM_NAME"] },
      { header: "CATEGORY", dbCol: "category", type: "str", example: "Drink" },
      { header: "COST PRICE", dbCol: "cost_price", type: "num", required: true, example: 300, aliases: ["COST_PRICE"] },
      { header: "MARKUP %", dbCol: "markup_percent", type: "num", example: 20, aliases: ["MARKUP_PERCENT"] },
      { header: "SELLING PRICE", dbCol: "selling_price", type: "num", required: true, example: 500, aliases: ["SELLING_PRICE"] },
      { header: "WHOLESALE MARKUP", dbCol: "wholesale_markup", type: "num", example: 10, aliases: ["WHOLESALE_MARKUP"] },
      { header: "WHOLESALE PRICE", dbCol: "wholesale_price", type: "num", example: 400, aliases: ["WHOLESALE_PRICE"] },
      { header: "CURRENT STOCK", dbCol: "current_stock", type: "num", example: 50, aliases: ["CURRENT_STOCK"] },
      { header: "SURPLUS STOCK", dbCol: "surplus_stock", type: "num", example: 0, aliases: ["SURPLUS_STOCK"] },
      { header: "ACTIVE", dbCol: "is_active", type: "int", example: 1, aliases: ["IS_ACTIVE"] }
    ]
  },
  {
    key: "pos_suppliers",
    label: "POS Suppliers (pos_suppliers)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "SUPPLIER NAME", dbCol: "supplier_name", type: "str", required: true, example: "Ko Aung", aliases: ["SUPPLIER_NAME"] },
      { header: "SHOP NAME", dbCol: "shop_name", type: "str", example: "Aung Mingalar Wholesale", aliases: ["SHOP_NAME"] },
      { header: "CONTACT PERSON", dbCol: "contact_person", type: "str", example: "Ko Aung", aliases: ["CONTACT_PERSON"] },
      { header: "PHONE NO", dbCol: "phone_no", type: "str", example: "09777888999", aliases: ["PHONE_NO", "PHONE"] },
      { header: "ADDRESS", dbCol: "address", type: "str", example: "Mandalay" },
      { header: "ACTIVE", dbCol: "is_active", type: "int", example: 1, aliases: ["IS_ACTIVE"] }
    ]
  },
  {
    key: "pos_purchases",
    label: "POS Purchases (pos_purchases)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "PUR",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "PURCHASE NO", dbCol: "purchase_no", type: "str", required: true, example: "PUR-20260401-0001", aliases: ["PURCHASE_NO"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "METHOD", dbCol: "method", type: "str", example: "Cash" },
      { header: "SUPPLIER", dbCol: "supplier_name", type: "str", example: "Ko Aung", aliases: ["SUPPLIER NAME", "SUPPLIER_NAME"] },
      { header: "BARCODE", dbCol: "item_barcode", type: "str", required: true, example: "8850001001", aliases: ["ITEM BARCODE", "ITEM_BARCODE"] },
      { header: "ITEM NAME", dbCol: "item_name", type: "str", required: true, example: "Mineral Water 500ml", aliases: ["ITEM_NAME"] },
      { header: "QTY", dbCol: "qty", type: "num", required: true, example: 24 },
      { header: "COST PRICE", dbCol: "cost_price", type: "num", required: true, example: 300, aliases: ["COST_PRICE"] },
      { header: "SELLING PRICE", dbCol: "selling_price", type: "num", example: 500, aliases: ["SELLING_PRICE"] },
      { header: "TOTAL COST", dbCol: "total_cost", type: "num", required: true, example: 7200, aliases: ["TOTAL_COST"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "Restock" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "pos_sales_orders",
    label: "POS Sales Orders (pos_sales_orders)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "INV",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "INVOICE NO", dbCol: "invoice_no", type: "str", required: true, example: "INV-20260401-0001", aliases: ["INVOICE_NO"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "PAYMENT METHOD", dbCol: "payment_method", type: "str", required: true, example: "Cash", aliases: ["PAYMENT_METHOD"] },
      { header: "STUDENT ID", dbCol: "student_id", type: "int", example: "", aliases: ["STUDENT_ID"] },
      { header: "ITEMS SUMMARY", dbCol: "items_summary", type: "str", required: true, example: "Mineral Water x2", aliases: ["ITEMS_SUMMARY"] },
      { header: "TOTAL AMOUNT", dbCol: "total_amount", type: "num", required: true, example: 1000, aliases: ["TOTAL_AMOUNT"] },
      { header: "TOTAL COST", dbCol: "total_cost", type: "num", required: true, example: 600, aliases: ["TOTAL_COST"] },
      { header: "NET PROFIT", dbCol: "net_profit", type: "num", required: true, example: 400, aliases: ["NET_PROFIT"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "canteen_settlements",
    label: "Canteen Evening Settlements (canteen_settlements)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "STL",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "SETTLEMENT NO", dbCol: "settlement_no", type: "str", required: true, example: "STL-20260401-001", aliases: ["SETTLEMENT_NO"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "TYPE", dbCol: "settlement_type", type: "str", example: "Evening Cash Out", aliases: ["SETTLEMENT_TYPE"] },
      { header: "TOTAL SALES", dbCol: "total_sales_amount", type: "num", required: true, example: 200000, aliases: ["TOTAL_SALES_AMOUNT"] },
      { header: "POCKET MONEY SHARE", dbCol: "pocket_money_share", type: "num", example: 120000, aliases: ["POCKET_MONEY_SHARE"] },
      { header: "CASH SHARE", dbCol: "cash_sales_share", type: "num", example: 80000, aliases: ["CASH_SALES_SHARE"] },
      { header: "NET PAYOUT", dbCol: "net_payout_amount", type: "num", required: true, example: 200000, aliases: ["NET_PAYOUT_AMOUNT"] },
      { header: "HANDED OVER BY", dbCol: "handed_over_by", type: "str", required: true, example: "canteen_cashier", aliases: ["HANDED_OVER_BY"] },
      { header: "RECEIVED BY", dbCol: "received_by", type: "str", required: true, example: "Cashier", aliases: ["RECEIVED_BY"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "" },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "canteen_day_closures",
    label: "Canteen Day Closures (canteen_day_closures)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    orderBy: "date ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "CLOSED BY", dbCol: "closed_by", type: "str", required: true, example: "canteen_admin", aliases: ["CLOSED_BY"] },
      { header: "TOTAL ORDERS", dbCol: "total_orders", type: "int", example: 45, aliases: ["TOTAL_ORDERS"] },
      { header: "TOTAL SALES", dbCol: "total_sales", type: "num", example: 200000, aliases: ["TOTAL_SALES"] },
      { header: "CASH SALES", dbCol: "cash_sales", type: "num", example: 80000, aliases: ["CASH_SALES"] },
      { header: "WALLET SALES", dbCol: "wallet_sales", type: "num", example: 120000, aliases: ["WALLET_SALES"] },
      { header: "STATUS", dbCol: "status", type: "str", example: "CLOSED" },
      { header: "REMARK", dbCol: "remark", type: "str", example: "" }
    ]
  },
  {
    key: "pos_waste_records",
    label: "POS Waste Records (pos_waste_records)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "WST",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "WASTE NO", dbCol: "waste_no", type: "str", required: true, example: "WST-20260401-001", aliases: ["WASTE_NO"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "REASON", dbCol: "reason", type: "str", required: true, example: "Expired" },
      { header: "TOTAL QTY", dbCol: "total_items_qty", type: "num", required: true, example: 5, aliases: ["TOTAL_ITEMS_QTY"] },
      { header: "TOTAL LOSS COST", dbCol: "total_loss_cost", type: "num", required: true, example: 1500, aliases: ["TOTAL_LOSS_COST"] },
      { header: "ITEMS SUMMARY", dbCol: "items_summary", type: "str", required: true, example: "Bread x5", aliases: ["ITEMS_SUMMARY"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "" },
      { header: "REPORTED BY", dbCol: "reported_by", type: "str", example: "canteen_cashier", aliases: ["REPORTED_BY"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "pos_surplus_records",
    label: "POS Surplus Records (pos_surplus_records)",
    group: "Canteen POS System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    vrPrefix: "SUR",
    orderBy: "id ASC",
    allowImport: true,
    allowDelete: true,
    fields: [
      { header: "SURPLUS NO", dbCol: "surplus_no", type: "str", required: true, example: "SUR-20260401-001", aliases: ["SURPLUS_NO"] },
      { header: "DATE", dbCol: "date", type: "date", required: true, example: "2026-04-01" },
      { header: "REASON", dbCol: "reason", type: "str", required: true, example: "Audit Count Gain" },
      { header: "TOTAL QTY", dbCol: "total_items_qty", type: "num", required: true, example: 3, aliases: ["TOTAL_ITEMS_QTY"] },
      { header: "TOTAL SURPLUS VALUE", dbCol: "total_surplus_value", type: "num", required: true, example: 1200, aliases: ["TOTAL_SURPLUS_VALUE"] },
      { header: "ITEMS SUMMARY", dbCol: "items_summary", type: "str", required: true, example: "Snack x3", aliases: ["ITEMS_SUMMARY"] },
      { header: "REMARK", dbCol: "remark", type: "str", example: "" },
      { header: "REPORTED BY", dbCol: "reported_by", type: "str", example: "canteen_admin", aliases: ["REPORTED_BY"] },
      { header: "UNIQUEID", dbCol: "uniqueid", type: "str", example: "" }
    ]
  },
  {
    key: "coa_accounts",
    label: "Chart of Accounts (coa_accounts)",
    group: "Reporting & System",
    hasFy: false,
    fyStyle: "none",
    hasBalances: false,
    orderBy: "account_code ASC, id ASC",
    allowImport: true,
    allowDelete: true,
    deleteNote: "Custom COA Account များကို ရှင်းလင်းပါမည် (System-locked COA များပါ ဖျက်မည်ဆိုပါက ဦးစွာ Backup ယူပါ)။",
    fields: [
      { header: "CODE", dbCol: "account_code", type: "str", required: true, example: "5901", aliases: ["ACCOUNT CODE", "ACCOUNT_CODE"] },
      { header: "TYPE", dbCol: "account_type", type: "str", required: true, example: "EXPENSE", aliases: ["ACCOUNT TYPE", "ACCOUNT_TYPE"] },
      { header: "CATEGORY", dbCol: "category", type: "str", required: true, example: "Utilities" },
      { header: "SUB CATEGORY", dbCol: "sub_category", type: "str", example: "Electricity", aliases: ["SUB_CATEGORY"] },
      { header: "BOOK SCOPE", dbCol: "book_scope", type: "str", example: "OFFICE", aliases: ["BOOK_SCOPE"] },
      { header: "REPORT GROUP", dbCol: "report_group", type: "str", example: "OFFICE_ADMIN", aliases: ["REPORT_GROUP"] },
      { header: "P&L IMPACT", dbCol: "is_pl_impact", type: "int", example: 1, aliases: ["IS_PL_IMPACT"] },
      { header: "ACTIVE", dbCol: "is_active", type: "int", example: 1, aliases: ["IS_ACTIVE"] }
    ]
  }
];

const TABLE_SPEC_MAP = new Map<string, TableRegistrySpec>(
  DATA_TABLE_REGISTRY.map((spec) => [spec.key, spec])
);

function assertAdminSession(session: any): { ok: boolean; message?: string } {
  const role = String(session?.role || "").trim().toLowerCase();
  if (role !== "admin") {
    return { ok: false, message: "Admin တစ်ဦးတည်းသာ Data Import & Delete စနစ်ကို အသုံးပြုခွင့် ရှိပါသည်။" };
  }
  return { ok: true };
}

function buildFyWhereClause(spec: TableRegistrySpec, rawFy: string): { whereSql: string; params: any[]; fyLabel: string } {
  const clean = String(rawFy || "").trim();
  if (!spec.hasFy || !clean || clean.toUpperCase() === "ALL") {
    return { whereSql: "", params: [], fyLabel: "ALL" };
  }
  const cleanFy = normalizeFyClean(clean);
  const prefFy = `FY ${cleanFy}`;
  return {
    whereSql: "WHERE fy IN (?, ?)",
    params: [cleanFy, prefFy],
    fyLabel: prefFy
  };
}

function pickFieldValue(rowObj: Record<string, any>, field: CsvFieldSpec): any {
  const keysToTry = [field.header, field.dbCol, ...(field.aliases || [])];
  for (const k of keysToTry) {
    if (rowObj[k] !== undefined && rowObj[k] !== null && String(rowObj[k]).trim() !== "") {
      return rowObj[k];
    }
  }
  const lowerMap = new Map<string, any>();
  for (const [k, v] of Object.entries(rowObj)) {
    lowerMap.set(k.replace(/^\uFEFF/, "").toLowerCase().trim(), v);
  }
  for (const k of keysToTry) {
    const val = lowerMap.get(k.toLowerCase().trim());
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return val;
    }
  }
  return "";
}

function formatFyByStyle(style: "prefixed" | "clean" | "none", rawFy: any, fallbackDate: string): string {
  const baseDate = fallbackDate || getMyanmarDateString();
  if (style === "clean") return normalizeFyClean(rawFy || "", baseDate);
  if (style === "prefixed") return normalizeFyStr(rawFy || "", baseDate);
  return "";
}

async function signBackupProofToken(payloadObj: Record<string, any>): Promise<string> {
  const secret = Deno.env.get("AUTH_SECRET") || "golden-erp-secret";
  const payloadB64 = utf8ToBase64(JSON.stringify(payloadObj));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  const sigB64 = uint8ToBase64(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

async function verifyBackupProofToken(tokenStr: string): Promise<{ valid: boolean; payload?: any; reason?: string }> {
  try {
    const parts = String(tokenStr || "").split(".");
    if (parts.length !== 2) return { valid: false, reason: "Invalid backup proof token." };
    const [payloadB64, sigB64] = parts;
    const secret = Deno.env.get("AUTH_SECRET") || "golden-erp-secret";
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const expectedBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
    const expectedB64 = uint8ToBase64(new Uint8Array(expectedBuf));
    if (expectedB64 !== sigB64) {
      return { valid: false, reason: "Backup token signature mismatch." };
    }
    const binary = atob(payloadB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const decoded = JSON.parse(new TextDecoder().decode(bytes));
    if (!decoded || Number(decoded.exp || 0) < Date.now()) {
      return { valid: false, reason: "Backup confirmation expired (15 mins). Please download backup again." };
    }
    return { valid: true, payload: decoded };
  } catch (_e) {
    return { valid: false, reason: "Invalid backup verification token." };
  }
}

export async function getDataManagementSpecs(db: any, session: any) {
  const auth = assertAdminSession(session);
  if (!auth.ok) return { success: false, message: auth.message };

  const countMap: Record<string, number> = {};
  try {
    const res = await db.prepare(`
      SELECT relname AS table_name, GREATEST(n_live_tup, 0)::BIGINT AS cnt
      FROM pg_stat_user_tables
    `).all();
    (res?.results || []).forEach((r: any) => {
      if (r.table_name) countMap[r.table_name] = Number(r.cnt || 0);
    });
  } catch (_e) { }

  return {
    success: true,
    tables: DATA_TABLE_REGISTRY.map((spec) => ({
      key: spec.key,
      label: spec.label,
      group: spec.group,
      hasFy: spec.hasFy,
      fyStyle: spec.fyStyle,
      hasBalances: spec.hasBalances,
      allowImport: spec.allowImport,
      allowDelete: spec.allowDelete,
      deleteNote: spec.deleteNote || "",
      estimatedRows: countMap[spec.key] ?? null,
      fields: spec.fields
    }))
  };
}

export async function importTableCsvBatch(db: any, session: any, body: any = {}) {
  const auth = assertAdminSession(session);
  if (!auth.ok) return { success: false, message: auth.message };

  try {
    const tableKey = String(body.tableKey || body.targetDomain || "").trim().toLowerCase();
    const spec = TABLE_SPEC_MAP.get(tableKey);
    if (!spec || !spec.allowImport) {
      return { success: false, message: `မမှန်ကန်သော Table Key (${tableKey}) ဖြစ်ပါသည်။` };
    }

    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (rows.length === 0) {
      return { success: true, insertedCount: 0, skippedCount: 0, message: "Import လုပ်ရန် Row မရှိပါ။" };
    }

    const createdBy = session?.name || session?.username || "Admin CSV Import";
    const sql = getSqlClient();
    const affectedFys = new Set<string>();
    const preparedRows: Record<string, any>[] = [];

    const needsCoa = [
      "bank", "cash", "office", "kitchen", "payroll",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
      "income"
    ].includes(tableKey);
    const resolveCoa = needsCoa ? await buildBatchCoaResolver(db) : null;

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      if (!raw || typeof raw !== "object") continue;

      const firstVal = String(Object.values(raw)[0] ?? "").trim().toLowerCase();
      if (firstVal === "total" || firstVal === "page total") continue;

      const parsed: Record<string, any> = {};
      let hasAnyValue = false;
      for (const f of spec.fields) {
        const rawVal = pickFieldValue(raw, f);
        if (rawVal !== "" && rawVal !== null && rawVal !== undefined) hasAnyValue = true;
        if (f.type === "num") {
          parsed[f.dbCol] = parseAccountingNum(rawVal);
        } else if (f.type === "int") {
          parsed[f.dbCol] = rawVal === "" ? null : parseCleanIntId(rawVal);
        } else if (f.type === "date") {
          parsed[f.dbCol] = rawVal ? getMyanmarDateString(String(rawVal)) : "";
        } else {
          parsed[f.dbCol] = String(rawVal ?? "").trim();
        }
      }
      if (!hasAnyValue) continue;

      if (["bank", "cash", "office", "kitchen", "payroll", "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"].includes(tableKey)) {
        const entryDate = parsed.date || getMyanmarDateString();
        const fy = formatFyByStyle("prefixed", parsed.fy, entryDate);
        const my = getMonthYearLabel(entryDate);
        const debit = n(parsed.debit);
        const credit = n(parsed.credit);
        if (debit === 0 && credit === 0 && !parsed.description) continue;

        const noVal = await generateFyNo(db, tableKey, fy);
        const vrNo = parsed.vr_no || await generateVoucherNo(db, tableKey, spec.vrPrefix || "TX", entryDate);
        const uniqueid = parsed.uniqueid || generateUniqueId(spec.vrPrefix || "TX");
        const defaultMethod = tableKey.includes("bank") ? "Bank" : "Cash";
        const cat = parsed.category || "General";
        const subCat = parsed.sub_category || "General";

        const coaResolved = resolveCoa!({
          uniqueId: uniqueid,
          accountCode: parsed.account_code || "",
          accountType: parsed.account_type || "",
          category: cat,
          subCategory: subCat,
          bookScope: tableKey.toUpperCase(),
          debit,
          credit
        });

        const rec: Record<string, any> = {
          no: noVal,
          date: entryDate,
          category: cat,
          sub_category: subCat,
          description: parsed.description || "",
          method: parsed.method || defaultMethod,
          debit,
          credit,
          balances: 0,
          transfer: parsed.transfer || "",
          vr_no: vrNo,
          my,
          fy,
          book_name: spec.bookTitle || tableKey,
          created_by: createdBy,
          uniqueid,
          coa_id: coaResolved.coaId,
          account_code: coaResolved.accountCode || parsed.account_code || "",
          account_type: coaResolved.accountType || parsed.account_type || (credit > debit ? "EXPENSE" : "REVENUE")
        };

        if (tableKey.startsWith("ca_")) {
          rec.responsibility_person = parsed.responsibility_person || "Cashier";
        }
        if (tableKey === "office") {
          rec.unit = n(parsed.unit);
          rec.unit_price = n(parsed.unit_price);
          rec.liabilities = n(parsed.liabilities);
        }
        if (tableKey === "payroll") {
          rec.staff_id = parsed.staff_id || "Normal";
          rec.unpaid_bonus = n(parsed.unpaid_bonus);
          rec.unpaid_fund = n(parsed.unpaid_fund);
        }

        affectedFys.add(fy);
        preparedRows.push(rec);
      } else if (tableKey === "income") {
        const entryDate = parsed.date || getMyanmarDateString();
        const effDate = parsed.effect_date || entryDate;
        const fy = formatFyByStyle("prefixed", parsed.fy, entryDate);
        const noVal = await generateFyNo(db, "income", fy);
        const vrNo = parsed.vr_no || await generateVoucherNo(db, "income", "INC", entryDate);
        const uniqueid = parsed.uniqueid || generateUniqueId("INC");
        const cat = parsed.category || "Boarder";
        const subCat = parsed.sub_category || "Registration";
        const debit = n(parsed.debit);
        const credit = n(parsed.credit);

        const coaResolved = resolveCoa!({
          uniqueId: uniqueid,
          accountCode: parsed.account_code || "",
          accountType: parsed.account_type || "",
          category: cat,
          subCategory: subCat,
          bookScope: "INCOME",
          debit,
          credit
        });

        affectedFys.add(fy);
        preparedRows.push({
          no: noVal,
          effect_date: effDate,
          date: entryDate,
          fy,
          student_id: parsed.student_id || 0,
          fyid: sanitizeFyidStr(parsed.fyid),
          fyid_name: parsed.fyid_name || "",
          class: parsed.class || "",
          category: cat,
          sub_category: subCat,
          method: parsed.method || "Cash",
          debit,
          credit,
          aut_amount: n(parsed.aut_amount),
          promo: parsed.promo || "Original price",
          my: getMonthYearLabel(entryDate),
          vr_no: vrNo,
          remark: parsed.remark || "",
          created_by: createdBy,
          uniqueid,
          coa_id: coaResolved.coaId,
          account_code: coaResolved.accountCode || parsed.account_code || "",
          account_type: coaResolved.accountType || parsed.account_type || "REVENUE"
        });
      } else if (tableKey === "student") {
        const entryDate = parsed.date || getMyanmarDateString();
        const fy = formatFyByStyle("clean", parsed.fy, entryDate);
        const noVal = await generateFyNo(db, "student", fy);
        const stuId = parsed.student_id || noVal;
        const fyParts = fy.split("-");
        const shortFy = (fyParts[0]?.slice(-2) || "26") + (fyParts[1]?.slice(-2) || "27");
        const fyid = sanitizeFyidStr(parsed.fyid) || `${shortFy}-STU-${String(stuId).padStart(4, "0")}`;
        const name = parsed.name || "Unknown Student";

        affectedFys.add(fy);
        preparedRows.push({
          no: noVal,
          stu_status: parsed.stu_status || "New Student",
          date: entryDate,
          fy,
          student_id: stuId,
          fyid,
          name,
          fyid_name: `${fyid} - ${name}`,
          class: parsed.class || "",
          category: parsed.category || "Boarder",
          promo: parsed.promo || "Original price",
          transfer_date: parsed.transfer_date || "",
          status: parsed.status || "Active",
          gender: parsed.gender || autoDetectGender(name),
          nfc_tag_id: parsed.nfc_tag_id || null,
          parents_name: parsed.parents_name || "",
          phone_no: parsed.phone_no || "",
          address: parsed.address || "",
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("STU")
        });
      } else if (tableKey === "staff_fulltime" || tableKey === "staff_parttime") {
        const joinDate = parsed.join_date || getMyanmarDateString();
        const name = parsed.name || "Staff";
        const staffId = parsed.staff_id || (1000 + i + 1);
        const rec: Record<string, any> = {
          no: i + 1,
          join_date: joinDate,
          category: tableKey === "staff_fulltime" ? "Full Time" : "Part Time",
          staff_id: staffId,
          name,
          staff_idname: `${staffId} - ${name}`,
          education: parsed.education || "",
          position: parsed.position || "",
          total_salary: n(parsed.total_salary),
          total_net_amt: n(parsed.total_net_amt || parsed.total_salary),
          status: parsed.status || "Active",
          gender: parsed.gender || autoDetectGender(name),
          nrc_no: parsed.nrc_no || "",
          bank_account: parsed.bank_account || "",
          phone_no: parsed.phone_no || "",
          email: parsed.email || "",
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId(tableKey === "staff_fulltime" ? "STF" : "STP")
        };
        if (tableKey === "staff_fulltime") {
          rec.salary_grade = parsed.salary_grade || "Non";
          rec.working_days = n(parsed.working_days || 26);
          rec.basic_amt = n(parsed.basic_amt);
          rec.extra_amt = n(parsed.extra_amt);
          rec.bonus = n(parsed.bonus);
          rec.fund = n(parsed.fund);
          rec.unpaid_bonus = n(parsed.unpaid_bonus);
          rec.unpaid_fund = n(parsed.unpaid_fund);
        }
        preparedRows.push(rec);
      } else if (tableKey === "uniform_ledger") {
        const openQty = n(parsed.opening_stock);
        const unitPrice = n(parsed.unit_price);
        const sellPrice = n(parsed.selling_price);
        const curQty = parsed.current_qty !== undefined && parsed.current_qty !== "" ? n(parsed.current_qty) : openQty;
        preparedRows.push({
          no: i + 1,
          product_id: parsed.product_id || `UNI-${Date.now()}-${i + 1}`,
          product_name: parsed.product_name || "Uniform Item",
          type: parsed.type || "",
          size: parsed.size || "",
          opening_stock: openQty,
          unit_price: unitPrice,
          total_amount: n(parsed.total_amount || openQty * unitPrice),
          selling_price: sellPrice,
          profit_amount: n(parsed.profit_amount || (sellPrice - unitPrice)),
          selling_unit: n(parsed.selling_unit),
          current_qty: curQty,
          total_stock_value: n(parsed.total_stock_value || curQty * unitPrice),
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("UNI")
        });
      } else if (tableKey === "promotion") {
        const fy = formatFyByStyle("clean", parsed.fy, getMyanmarDateString());
        const noVal = await generateFyNo(db, "promotion", fy);
        affectedFys.add(fy);
        preparedRows.push({
          no: noVal,
          fy,
          class: parsed.class || "",
          category: parsed.category || "Boarder",
          registration: n(parsed.registration),
          original_price: n(parsed.original_price),
          pro_a: n(parsed.pro_a),
          pro_b: n(parsed.pro_b),
          pro_c: n(parsed.pro_c),
          pro_d: n(parsed.pro_d),
          pro_e: n(parsed.pro_e),
          half_scholar: n(parsed.half_scholar),
          full_scholar: n(parsed.full_scholar),
          remark: parsed.remark || "",
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("PRO")
        });
      } else if (tableKey === "student_money") {
        const entryDate = parsed.date || getMyanmarDateString();
        const fy = formatFyByStyle("clean", parsed.fy, entryDate);
        const noVal = await generateFyNo(db, "student_money", fy);
        affectedFys.add(fy);
        preparedRows.push({
          no: noVal,
          date: entryDate,
          fy,
          student_id: parsed.student_id || 0,
          fyid: sanitizeFyidStr(parsed.fyid),
          fyid_name: parsed.fyid_name || "",
          class: parsed.class || "",
          method: parsed.method || "Cash",
          debit: n(parsed.debit),
          credit: n(parsed.credit),
          balances: 0,
          remark: parsed.remark || "",
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("STM")
        });
      } else if (tableKey === "pm_cashier_book" || tableKey === "canteen_book" || tableKey === "pos_cash_book") {
        const entryDate = parsed.date || getMyanmarDateString();
        const fy = formatFyByStyle("prefixed", parsed.fy, entryDate);
        const noVal = await generateFyNo(db, tableKey, fy);
        const vrNo = parsed.vr_no || await generateVoucherNo(db, tableKey, spec.vrPrefix || "CB", entryDate);
        const uniqueid = parsed.uniqueid || generateUniqueId(spec.vrPrefix || "CB");
        affectedFys.add(fy);

        const rec: Record<string, any> = {
          no: noVal,
          date: entryDate,
          category: parsed.category || "General",
          description: parsed.description || "",
          method: tableKey === "pos_cash_book"
            ? (/bank/i.test(parsed.method) ? "Bank" : "Cash")
            : (parsed.method || "Cash"),
          debit: Math.max(0, n(parsed.debit)),
          credit: Math.max(0, n(parsed.credit)),
          balances: 0,
          vr_no: vrNo,
          my: getMonthYearLabel(entryDate),
          fy,
          created_by: createdBy,
          uniqueid
        };
        if (tableKey === "pm_cashier_book") {
          rec.responsibility_person = parsed.responsibility_person || "pm_cashier1";
        }
        if (tableKey === "pos_cash_book") {
          rec.ref = parsed.ref || "";
          rec.ref_no = parsed.ref_no || "";
          rec.surplus_deficit = n(parsed.surplus_deficit);
        }
        preparedRows.push(rec);
      } else if (tableKey === "pos_items_master") {
        if (!parsed.barcode || !parsed.item_name) continue;
        preparedRows.push({
          barcode: parsed.barcode,
          item_name: parsed.item_name,
          category: parsed.category || "Snack",
          cost_price: Math.max(0, n(parsed.cost_price)),
          markup_percent: Math.max(0, n(parsed.markup_percent || 8)),
          selling_price: Math.max(0, n(parsed.selling_price)),
          wholesale_markup: Math.max(0, n(parsed.wholesale_markup || 5)),
          wholesale_price: Math.max(0, n(parsed.wholesale_price)),
          current_stock: Math.max(0, n(parsed.current_stock)),
          surplus_stock: Math.max(0, n(parsed.surplus_stock)),
          is_active: parsed.is_active === 0 ? 0 : 1
        });
      } else if (tableKey === "pos_suppliers") {
        if (!parsed.supplier_name) continue;
        preparedRows.push({
          supplier_name: parsed.supplier_name,
          shop_name: parsed.shop_name || "",
          contact_person: parsed.contact_person || "",
          phone_no: parsed.phone_no || "",
          address: parsed.address || "",
          is_active: parsed.is_active === 0 ? 0 : 1
        });
      } else if (tableKey === "pos_purchases") {
        const entryDate = parsed.date || getMyanmarDateString();
        const qty = Math.max(0.01, n(parsed.qty || 1));
        const costPrice = Math.max(0, n(parsed.cost_price));
        preparedRows.push({
          no: i + 1,
          purchase_no: parsed.purchase_no || `PUR-${entryDate.replace(/-/g, "")}-${Date.now().toString().slice(-4)}-${i + 1}`,
          date: entryDate,
          method: parsed.method || "Cash",
          supplier_name: parsed.supplier_name || "",
          item_barcode: parsed.item_barcode || "",
          item_name: parsed.item_name || "",
          qty,
          cost_price: costPrice,
          selling_price: Math.max(0, n(parsed.selling_price)),
          total_cost: Math.max(0, n(parsed.total_cost || qty * costPrice)),
          remark: parsed.remark || "",
          created_by: createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("PUR")
        });
      } else if (tableKey === "pos_sales_orders") {
        const entryDate = parsed.date || getMyanmarDateString();
        const payMethod = /pocket|wallet|pm/i.test(parsed.payment_method) ? "Student Pocket Money" : "Cash";
        preparedRows.push({
          invoice_no: parsed.invoice_no || `INV-${entryDate.replace(/-/g, "")}-${Date.now().toString().slice(-4)}-${i + 1}`,
          date: entryDate,
          payment_method: payMethod,
          student_id: parsed.student_id || null,
          items_summary: parsed.items_summary || "POS Items",
          total_amount: Math.max(0, n(parsed.total_amount)),
          total_cost: Math.max(0, n(parsed.total_cost)),
          net_profit: n(parsed.net_profit),
          uniqueid: parsed.uniqueid || generateUniqueId("INV"),
          created_by: createdBy
        });
      } else if (tableKey === "canteen_settlements") {
        const entryDate = parsed.date || getMyanmarDateString();
        preparedRows.push({
          settlement_no: parsed.settlement_no || `STL-${entryDate.replace(/-/g, "")}-${i + 1}`,
          date: entryDate,
          settlement_type: parsed.settlement_type || "Evening Cash Out",
          total_sales_amount: Math.max(0, n(parsed.total_sales_amount)),
          pocket_money_share: Math.max(0, n(parsed.pocket_money_share)),
          cash_sales_share: Math.max(0, n(parsed.cash_sales_share)),
          net_payout_amount: Math.max(0, n(parsed.net_payout_amount)),
          handed_over_by: parsed.handed_over_by || "canteen_cashier",
          received_by: parsed.received_by || "Cashier",
          remark: parsed.remark || "",
          uniqueid: parsed.uniqueid || generateUniqueId("STL")
        });
      } else if (tableKey === "canteen_day_closures") {
        const entryDate = parsed.date || getMyanmarDateString();
        preparedRows.push({
          date: entryDate,
          closed_by: parsed.closed_by || createdBy,
          total_orders: Math.max(0, parseCleanIntId(parsed.total_orders)),
          total_sales: Math.max(0, n(parsed.total_sales)),
          cash_sales: Math.max(0, n(parsed.cash_sales)),
          wallet_sales: Math.max(0, n(parsed.wallet_sales)),
          status: parsed.status || "CLOSED",
          remark: parsed.remark || ""
        });
      } else if (tableKey === "pos_waste_records") {
        const entryDate = parsed.date || getMyanmarDateString();
        preparedRows.push({
          waste_no: parsed.waste_no || `WST-${entryDate.replace(/-/g, "")}-${i + 1}`,
          date: entryDate,
          reason: parsed.reason || "Expired",
          total_items_qty: Math.max(0.01, n(parsed.total_items_qty || 1)),
          total_loss_cost: Math.max(0, n(parsed.total_loss_cost)),
          items_summary: parsed.items_summary || "Waste Items",
          remark: parsed.remark || "",
          reported_by: parsed.reported_by || createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("WST")
        });
      } else if (tableKey === "pos_surplus_records") {
        const entryDate = parsed.date || getMyanmarDateString();
        preparedRows.push({
          surplus_no: parsed.surplus_no || `SUR-${entryDate.replace(/-/g, "")}-${i + 1}`,
          date: entryDate,
          reason: parsed.reason || "Audit Count Gain",
          total_items_qty: Math.max(0.01, n(parsed.total_items_qty || 1)),
          total_surplus_value: Math.max(0, n(parsed.total_surplus_value)),
          items_summary: parsed.items_summary || "Surplus Items",
          remark: parsed.remark || "",
          reported_by: parsed.reported_by || createdBy,
          uniqueid: parsed.uniqueid || generateUniqueId("SUR")
        });
      } else if (tableKey === "coa_accounts") {
        const validTypes = new Set(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE", "TRANSFER"]);
        const accType = String(parsed.account_type || "EXPENSE").toUpperCase();
        if (!parsed.account_code || !parsed.category || !validTypes.has(accType)) continue;
        const defaultPl = (accType === "REVENUE" || accType === "EXPENSE") ? 1 : 0;
        const resolvedPl = (parsed.is_pl_impact === null || parsed.is_pl_impact === undefined)
          ? defaultPl
          : (Number(parsed.is_pl_impact) ? 1 : 0);
        preparedRows.push({
          account_code: parsed.account_code,
          account_type: accType,
          category: parsed.category,
          sub_category: parsed.sub_category || "General",
          book_scope: parsed.book_scope || "ALL",
          report_group: parsed.report_group || `CUSTOM_${accType}`,
          is_pl_impact: resolvedPl,
          is_system_locked: 0,
          is_active: parsed.is_active === 0 ? 0 : 1,
          created_by: createdBy
        });
      }
    }

    let insertedCount = 0;
    if (preparedRows.length > 0) {
      await sql.begin(async (tx: any) => {
        for (const rec of preparedRows) {
          const res = await tx`
            INSERT INTO ${tx(tableKey)} ${tx(rec)}
            ON CONFLICT DO NOTHING
            RETURNING 1
          `;
          insertedCount += res.length;
        }
      });
    }

    const skippedCount = Math.max(0, preparedRows.length - insertedCount);
    const batchIndex = Number(body.batchIndex || 0);
    const totalBatches = Number(body.totalBatches || 1);
    let autoRecalculated = false;

    if (batchIndex + 1 >= totalBatches) {
      if (spec.hasBalances) {
        for (const fyVal of affectedFys) {
          await recalculateLedgerBalances(db, tableKey, fyVal, null, { forceFullHeal: true });
        }
      }
      await rebuildSummaryTables(db, [tableKey]);
      try {
        await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
      } catch (_e) { }
      autoRecalculated = true;
    }

    return {
      success: true,
      tableKey,
      insertedCount,
      skippedCount,
      autoRecalculated,
      affectedFys: Array.from(affectedFys),
      message: `${spec.label} ထဲသို့ (${insertedCount}) ကြောင်း ထည့်သွင်းပြီးပါပြီ (Duplicate ကျော်သွား: ${skippedCount})။`
    };
  } catch (err: any) {
    console.error("[importTableCsvBatch Error]:", err);
    return { success: false, message: "CSV Import အမှား: " + err.message };
  }
}

export async function exportTableSnapshotForPurge(db: any, session: any, body: any = {}) {
  const auth = assertAdminSession(session);
  if (!auth.ok) return { success: false, message: auth.message };

  try {
    const tableKey = String(body.tableKey || "").trim().toLowerCase();
    const spec = TABLE_SPEC_MAP.get(tableKey);
    if (!spec || !spec.allowDelete) {
      return { success: false, message: `မမှန်ကန်သော သို့မဟုတ် ဖျက်ခွင့်မရှိသော Table (${tableKey}) ဖြစ်ပါသည်။` };
    }

    const { whereSql, params, fyLabel } = buildFyWhereClause(spec, String(body.fy || "ALL"));
    const countRow = await db.prepare(`SELECT COUNT(id)::BIGINT AS cnt FROM ${tableKey} ${whereSql}`).bind(...params).first();
    const totalCount = Number(countRow?.cnt || 0);

    const rowsRes = await db.prepare(
      `SELECT * FROM ${tableKey} ${whereSql} ORDER BY ${spec.orderBy} LIMIT 50000`
    ).bind(...params).all();

    const rows = (rowsRes?.results || []).map(sanitizeRowForExport);
    const headers = rows.length > 0
      ? Object.keys(rows[0])
      : spec.fields.map((f) => f.dbCol);

    const backupToken = await signBackupProofToken({
      username: session?.username || "Admin",
      tableKey,
      fyScope: fyLabel,
      rowCount: totalCount,
      exp: Date.now() + 15 * 60 * 1000
    });

    return {
      success: true,
      tableKey,
      label: spec.label,
      fyScope: fyLabel,
      rowCount: totalCount,
      headers,
      rows,
      backupToken
    };
  } catch (err: any) {
    console.error("[exportTableSnapshotForPurge Error]:", err);
    return { success: false, message: "Pre-Delete Backup ထုတ်ယူရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function purgeTableData(db: any, session: any, body: any = {}) {
  const auth = assertAdminSession(session);
  if (!auth.ok) return { success: false, message: auth.message };

  try {
    const tableKey = String(body.tableKey || "").trim().toLowerCase();
    const spec = TABLE_SPEC_MAP.get(tableKey);
    if (!spec || !spec.allowDelete) {
      return { success: false, message: `မမှန်ကန်သော Table (${tableKey}) ဖြစ်ပါသည်။` };
    }

    const confirmText = String(body.confirmText || "").trim();
    if (confirmText !== tableKey) {
      return { success: false, message: `အတည်ပြုရန် Table key '${tableKey}' ကို တိကျစွာ ရိုက်ထည့်ပေးပါ။` };
    }

    const { whereSql, params, fyLabel } = buildFyWhereClause(spec, String(body.fy || "ALL"));
    const verify = await verifyBackupProofToken(String(body.backupToken || ""));
    if (!verify.valid) {
      return { success: false, message: verify.reason || "မဖျက်မီ Backup Download ဦးစွာ ပြုလုပ်ရပါမည်။" };
    }
    if (
      String(verify.payload.username || "").toLowerCase() !== String(session?.username || "").toLowerCase() ||
      verify.payload.tableKey !== tableKey ||
      verify.payload.fyScope !== fyLabel
    ) {
      return { success: false, message: "Backup Proof Token သည် ယခုရွေးချယ်ထားသော Table/Scope နှင့် မကိုက်ညီပါ။" };
    }

    const sql = getSqlClient();
    let deletedCount = 0;

    await sql.begin(async (tx: any) => {
      if (["bank", "cash", "office", "kitchen", "payroll", "income"].includes(tableKey)) {
        if (whereSql) {
          await tx.unsafe(
            `DELETE FROM journal_entries WHERE source_uniqueid IN (SELECT uniqueid FROM ${tableKey} WHERE fy IN ($1, $2) AND uniqueid IS NOT NULL)`,
            params
          );
        } else {
          await tx.unsafe(
            `DELETE FROM journal_entries WHERE source_uniqueid IN (SELECT uniqueid FROM ${tableKey} WHERE uniqueid IS NOT NULL)`
          );
        }
      }

      if (whereSql) {
        const res = await tx.unsafe(`DELETE FROM ${tableKey} WHERE fy IN ($1, $2) RETURNING 1`, params);
        deletedCount = res.length;
      } else {
        const countRes = await tx`SELECT COUNT(*)::BIGINT AS cnt FROM ${tx(tableKey)}`;
        deletedCount = Number(countRes[0]?.cnt || 0);
        await tx`DELETE FROM ${tx(tableKey)}`;
      }
    });

    await rebuildSummaryTables(db, [tableKey]);
    if (!whereSql) {
      try {
        await db.prepare(`DELETE FROM doc_sequences WHERE seq_key LIKE ?`).bind(`fy_no:${tableKey}:%`).run();
      } catch (_e) { }
    }
    try {
      await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
    } catch (_e) { }

    return {
      success: true,
      tableKey,
      fyScope: fyLabel,
      deletedCount,
      message: `${spec.label} (${fyLabel}) မှ စာရင်း (${deletedCount}) ကြောင်းအား လုံခြုံစွာ ဖျက်သိမ်းပြီး Summary Stats များကို Reset ပြုလုပ်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("[purgeTableData Error]:", err);
    return { success: false, message: "ဒေတာဖျက်သိမ်းရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
