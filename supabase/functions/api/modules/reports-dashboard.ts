// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - EXECUTIVE DASHBOARD & FINANCIAL STATEMENTS (POSTGRESQL V2.4 PRO)
 * File: supabase/functions/api/modules/reports-dashboard.ts
 *
 * STRICT RULE:
 *   All financial reports read ONLY from Main Books:
 *   ('INCOME', 'BANK', 'CASH', 'OFFICE', 'KITCHEN', 'PAYROLL').
 *   Cashier mirror books (ca_*) and Student Money (Vault) are strictly EXCLUDED
 *   from Financial Statements (P&L, Balance Sheet, Income, Expense, Cash Flow).
 */

import {
  getMyanmarDateString,
  normalizeFyClean,
  getCurrentAcademicYear,
  autoDetectGender
} from "../core/utils.ts";

const MAIN_BOOK_SQL_LIST = `'INCOME', 'BANK', 'CASH', 'OFFICE', 'KITCHEN', 'PAYROLL'`;

const BOOK_META: Record<string, { order: number; name: string }> = {
  INCOME:  { order: 1, name: "Main Income Book" },
  BANK:    { order: 2, name: "Main Bank Book" },
  CASH:    { order: 3, name: "Main Cash Book" },
  OFFICE:  { order: 4, name: "Office Exp Book" },
  KITCHEN: { order: 5, name: "Kitchen Exp Book" },
  PAYROLL: { order: 6, name: "HR Payroll Book" }
};

const CLASS_ORDER = [
  "Pre School", "KG Student",
  "Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6",
  "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"
];

function round2(n: any): number {
  return Math.round((parseFloat(n || 0) || 0) * 100) / 100;
}

function getBookDisplayName(bookCode: string): string {
  const code = String(bookCode || "").trim().toUpperCase();
  return BOOK_META[code]?.name || code;
}

function getBookSortOrder(bookCode: string): number {
  const code = String(bookCode || "").trim().toUpperCase();
  return BOOK_META[code]?.order || 99;
}

function countUnknownGenderRows(rows: any[] = []) {
  let m = 0, f = 0;
  rows.forEach((r: any) => {
    const rawName = String(r.name || r.fyid_name || r.staff_idname || "").trim();
    const cleanName = rawName.replace(/^\[.*?\]\s*/, "").trim();
    if (autoDetectGender(cleanName) === "Female") f++;
    else m++;
  });
  return { m, f };
}

function buildPeriodFilters(body: any = {}, alias = "d") {
  const rawFy = String(body.fy || "").trim();
  const isAllFy = rawFy.toLowerCase() === "all";
  const activeFy = isAllFy ? "" : normalizeFyClean(rawFy || getCurrentAcademicYear());
  const fyPrefixed = isAllFy ? "" : `FY ${activeFy}`;
  const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
  const dateTo = String(body.dateTo || body.toDate || "").trim();
  const pfx = alias ? `${alias}.` : "";

  const clauses: string[] = [];
  const params: any[] = [];
  if (!isAllFy) {
    clauses.push(`${pfx}fy = ?`);
    params.push(fyPrefixed);
  }
  if (dateFrom) {
    clauses.push(`${pfx}date >= ?`);
    params.push(dateFrom);
  }
  if (dateTo) {
    clauses.push(`${pfx}date <= ?`);
    params.push(dateTo);
  }

  return {
    isAllFy,
    activeFy,
    fyPrefixed,
    dateFrom,
    dateTo,
    clauses,
    params
  };
}

// ==============================================================================
// 1. EXECUTIVE DASHBOARD DATA
// ==============================================================================
export async function getDashboardData(db: any, body: any = {}) {
  try {
    const rawFy = String(body.fy || "").trim();
    const isAllFy = rawFy.toLowerCase() === "all";
    const activeFy = isAllFy ? "" : normalizeFyClean(rawFy || getCurrentAcademicYear());
    const fyPrefixed = isAllFy ? "" : `FY ${activeFy}`;
    const demoFy = isAllFy ? normalizeFyClean(getCurrentAcademicYear()) : activeFy;
    const demoFyPrefixed = `FY ${demoFy}`;

    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const hasDateFilter = Boolean(dateFrom || dateTo);

    const todayMmt = getMyanmarDateString();
    const todayMs = new Date(`${todayMmt}T00:00:00Z`).getTime();
    const sevenDaysAgo = new Date(todayMs - 6 * 86400000).toISOString().slice(0, 10);

    const trendStart = dateFrom || sevenDaysAgo;
    const trendEnd = dateTo || todayMmt;

    const periodClauses: string[] = [`UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})`];
    const periodParams: any[] = [];
    if (!isAllFy) { periodClauses.push(`d.fy = ?`); periodParams.push(fyPrefixed); }
    if (dateFrom) { periodClauses.push(`d.date >= ?`); periodParams.push(dateFrom); }
    if (dateTo)   { periodClauses.push(`d.date <= ?`); periodParams.push(dateTo); }
    const periodWhereSql = `AND ${periodClauses.join(" AND ")}`;

    const asOfJoinClauses: string[] = [`UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})`];
    const asOfJoinParams: any[] = [];
    if (!isAllFy) { asOfJoinClauses.push(`d.fy = ?`); asOfJoinParams.push(fyPrefixed); }
    if (dateTo)   { asOfJoinClauses.push(`d.date <= ?`); asOfJoinParams.push(dateTo); }
    const asOfJoinSql = `AND ${asOfJoinClauses.join(" AND ")}`;

    const trendClauses: string[] = [
      `UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})`,
      `d.date >= ?`,
      `d.date <= ?`,
      `c.is_pl_impact = 1`
    ];
    const trendParams: any[] = [trendStart, trendEnd];
    if (!isAllFy) { trendClauses.push(`d.fy = ?`); trendParams.push(fyPrefixed); }

    const directClauses: string[] = [];
    const directParams: any[] = [];
    if (!isAllFy) { directClauses.push(`fy = ?`); directParams.push(fyPrefixed); }
    if (dateTo)   { directClauses.push(`date <= ?`); directParams.push(dateTo); }
    const directWhereSql = directClauses.length > 0 ? `WHERE ${directClauses.join(" AND ")}` : "";

    const ledgerTables = [
      "bank", "cash", "office", "kitchen", "payroll",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"
    ];

    const balanceBatchStmts: any[] = [];
    if (!hasDateFilter) {
      if (isAllFy) {
        balanceBatchStmts.push(
          db.prepare(`
            SELECT table_name,
                   COALESCE(SUM(total_rows), 0) as total_rows,
                   COALESCE(SUM(total_debit), 0) as total_debit,
                   COALESCE(SUM(total_credit), 0) as total_credit
            FROM ledger_meta_stats
            WHERE table_name IN ('income', 'bank', 'cash', 'office', 'kitchen', 'payroll', 'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll', 'student_money')
            GROUP BY table_name
          `)
        );
      } else {
        balanceBatchStmts.push(
          db.prepare(`
            SELECT table_name, total_rows, total_debit, total_credit
            FROM ledger_meta_stats
            WHERE (table_name IN ('income', 'bank', 'cash', 'office', 'kitchen', 'payroll', 'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll') AND fy = ?)
               OR (table_name = 'student_money' AND fy = ?)
          `).bind(fyPrefixed, activeFy)
        );
      }
    } else {
      for (const tbl of ledgerTables) {
        balanceBatchStmts.push(
          db.prepare(`SELECT '${tbl}' as table_name, COUNT(id) as cnt, COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred FROM ${tbl} ${directWhereSql}`).bind(...directParams)
        );
      }
      const smClauses: string[] = [];
      const smParams: any[] = [];
      if (!isAllFy) { smClauses.push(`fy = ?`); smParams.push(activeFy); }
      if (dateTo)   { smClauses.push(`date <= ?`); smParams.push(dateTo); }
      const smWhere = smClauses.length > 0 ? `WHERE ${smClauses.join(" AND ")}` : "";
      balanceBatchStmts.push(
        db.prepare(`SELECT 'student_money' as table_name, COUNT(id) as cnt, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN debit ELSE 0 END), 0) as deb, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN credit ELSE 0 END), 0) as cred FROM student_money ${smWhere}`).bind(...smParams)
      );
      const incClauses: string[] = [];
      const incParams: any[] = [];
      if (!isAllFy) { incClauses.push(`fy = ?`); incParams.push(fyPrefixed); }
      if (dateFrom) { incClauses.push(`date >= ?`); incParams.push(dateFrom); }
      if (dateTo)   { incClauses.push(`date <= ?`); incParams.push(dateTo); }
      const incWhere = incClauses.length > 0 ? `WHERE ${incClauses.join(" AND ")}` : "";
      balanceBatchStmts.push(
        db.prepare(`SELECT 'income' as table_name, COUNT(id) as cnt, COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred FROM income ${incWhere}`).bind(...incParams)
      );
    }

    const coreBatch = [
      db.prepare(`
        SELECT c.id, c.account_code, c.category, c.sub_category, c.report_group,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d ON d.coa_id = c.id ${asOfJoinSql}
        WHERE c.account_type = 'ASSET' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category, c.report_group
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...asOfJoinParams),

      db.prepare(`
        SELECT c.id, c.account_code, c.category, c.sub_category, c.report_group,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d ON d.coa_id = c.id ${asOfJoinSql}
        WHERE c.account_type = 'LIABILITY' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category, c.report_group
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...asOfJoinParams),

      db.prepare(`
        SELECT c.account_type,
               COALESCE(SUM(CASE WHEN UPPER(d.book_code) = 'INCOME' THEN (d.total_credit - d.total_debit) ELSE (d.total_debit - d.total_credit) END), 0) as rev_net,
               COALESCE(SUM(CASE WHEN UPPER(d.book_code) = 'INCOME' THEN (d.total_debit - d.total_credit) ELSE (d.total_credit - d.total_debit) END), 0) as exp_net
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE c.is_pl_impact = 1 ${periodWhereSql}
        GROUP BY c.account_type
      `).bind(...periodParams),

      db.prepare(`
        SELECT d.date,
               COALESCE(SUM(CASE WHEN c.account_type = 'REVENUE' AND UPPER(d.book_code) = 'INCOME' THEN (d.total_credit - d.total_debit)
                                 WHEN c.account_type = 'REVENUE' THEN (d.total_debit - d.total_credit)
                                 ELSE 0 END), 0) as revenue,
               COALESCE(SUM(CASE WHEN c.account_type = 'EXPENSE' AND UPPER(d.book_code) = 'INCOME' THEN (d.total_debit - d.total_credit)
                                 WHEN c.account_type = 'EXPENSE' THEN (d.total_credit - d.total_debit)
                                 ELSE 0 END), 0) as expense
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE ${trendClauses.join(" AND ")}
        GROUP BY d.date
        ORDER BY d.date ASC
        LIMIT 31
      `).bind(...trendParams),

      db.prepare(`SELECT COALESCE(SUM(COALESCE(liabilities, 0)), 0) as "allLiab" FROM office ${directWhereSql}`).bind(...directParams),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) = 'opening' THEN (debit - credit) ELSE 0 END), 0) as opening,
          COALESCE(SUM(COALESCE(unpaid_bonus, 0)), 0) as "unpaidBonus",
          COALESCE(SUM(COALESCE(unpaid_fund, 0)), 0) as "unpaidFund",
          COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) LIKE '%interest%' THEN (debit - credit) ELSE 0 END), 0) as "bankInterest",
          COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) IN ('other', 'others') THEN (debit - credit) ELSE 0 END), 0) as others
        FROM payroll
        ${directWhereSql}
      `).bind(...directParams),

      db.prepare(`
        SELECT
          COUNT(id) as "totalCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' THEN 1 ELSE 0 END), 0) as "activeCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "semiCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "boarderCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) NOT LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "dayCnt",
          COALESCE(SUM(CASE
            WHEN status = 'Active' AND COALESCE(transfer_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%')
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN status = 'Active' AND COALESCE(transfer_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM student
        WHERE fy IN (?, ?)
      `).bind(demoFy, demoFyPrefixed),

      db.prepare(`
        SELECT
          COUNT(id) as "activeCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%'
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM staff_fulltime
        WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
      `),

      db.prepare(`
        SELECT
          COUNT(id) as "activeCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%'
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM staff_parttime
        WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
      `)
    ];

    const allResults = await db.batch([...coreBatch, ...balanceBatchStmts]);
    const coreCount = coreBatch.length;
    const firstRow = (idx: number) => (allResults[idx]?.results?.[0] || {});

    const balMap = new Map<string, { deb: number; cred: number; rows: number }>();
    if (!hasDateFilter) {
      (allResults[coreCount]?.results || []).forEach((r: any) => {
        balMap.set(r.table_name, {
          deb: parseFloat(r.total_debit || 0),
          cred: parseFloat(r.total_credit || 0),
          rows: parseInt(r.total_rows || 0, 10)
        });
      });

      if (balMap.size === 0) {
        const fbStmts = [
          ...ledgerTables.map((tbl) =>
            db.prepare(`SELECT '${tbl}' as table_name, COUNT(id) as cnt, COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred FROM ${tbl} ${directWhereSql}`).bind(...directParams)
          ),
          db.prepare(`SELECT 'student_money' as table_name, COUNT(id) as cnt, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN debit ELSE 0 END), 0) as deb, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN credit ELSE 0 END), 0) as cred FROM student_money ${!isAllFy ? "WHERE fy = ?" : ""}`).bind(...(!isAllFy ? [activeFy] : [])),
          db.prepare(`SELECT 'income' as table_name, COUNT(id) as cnt, COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred FROM income ${directWhereSql}`).bind(...directParams)
        ];
        const fbRes = await db.batch(fbStmts);
        fbRes.forEach((resItem: any) => {
          const r = resItem?.results?.[0];
          if (r && r.table_name) {
            balMap.set(r.table_name, {
              deb: parseFloat(r.deb || 0),
              cred: parseFloat(r.cred || 0),
              rows: parseInt(r.cnt || 0, 10)
            });
          }
        });
      }
    } else {
      for (let i = coreCount; i < allResults.length; i++) {
        const r = allResults[i]?.results?.[0];
        if (r && r.table_name) {
          balMap.set(r.table_name, {
            deb: parseFloat(r.deb || 0),
            cred: parseFloat(r.cred || 0),
            rows: parseInt(r.cnt || 0, 10)
          });
        }
      }
    }

    const getBal = (tbl: string) => {
      const m = balMap.get(tbl);
      return m ? round2(m.deb - m.cred) : 0;
    };
    const getExp = (tbl: string) => {
      const m = balMap.get(tbl);
      return m ? m.cred : 0;
    };

    const bankBal = getBal("bank");
    const cashBal = getBal("cash");
    const officeBal = getBal("office");
    const kitchenBal = getBal("kitchen");
    const payrollBal = getBal("payroll");
    const vaultBal = getBal("student_money");

    const caBankBal = getBal("ca_bank");
    const caCashBal = getBal("ca_cash");
    const caOfficeBal = getBal("ca_office");
    const caKitchenBal = getBal("ca_kitchen");
    const caPayrollBal = getBal("ca_payroll");

    const dailyBalances = [
      { key: "bank",    label: "1. Main Bank Book",    account: bankBal,    cashier: caBankBal,    diff: round2(bankBal - caBankBal) },
      { key: "cash",    label: "2. Main Cash Book",    account: cashBal,    cashier: caCashBal,    diff: round2(cashBal - caCashBal) },
      { key: "office",  label: "3. Office Exp Book",  account: officeBal,  cashier: caOfficeBal,  diff: round2(officeBal - caOfficeBal) },
      { key: "kitchen", label: "4. Kitchen Exp Book", account: kitchenBal, cashier: caKitchenBal, diff: round2(kitchenBal - caKitchenBal) },
      { key: "payroll", label: "5. HR Exp Book",      account: payrollBal, cashier: caPayrollBal, diff: round2(payrollBal - caPayrollBal) }
    ];
    const dailyBalancesTotal = {
      account: round2(bankBal + cashBal + officeBal + kitchenBal + payrollBal),
      cashier: round2(caBankBal + caCashBal + caOfficeBal + caKitchenBal + caPayrollBal),
      diff: round2((bankBal + cashBal + officeBal + kitchenBal + payrollBal) - (caBankBal + caCashBal + caOfficeBal + caKitchenBal + caPayrollBal))
    };

    const incMeta = balMap.get("income");
    const totalIncome = incMeta ? round2(incMeta.cred - incMeta.deb) : 0;
    const totalExpense = round2(getExp("office") + getExp("kitchen") + getExp("payroll"));
    const netProfit = round2(totalIncome - totalExpense);

    let plRevenue = 0;
    let plExpense = 0;
    (allResults[2]?.results || []).forEach((r: any) => {
      if (r.account_type === "REVENUE") plRevenue += parseFloat(r.rev_net || 0);
      if (r.account_type === "EXPENSE") plExpense += parseFloat(r.exp_net || 0);
    });
    plRevenue = round2(plRevenue);
    plExpense = round2(plExpense);

    const receivableItems = (allResults[0]?.results || []).map((r: any) => {
      const amt = round2(parseFloat(r.cred || 0) - parseFloat(r.deb || 0));
      const sub = String(r.sub_category || "").trim();
      const label = (sub && sub.toLowerCase() !== "general" && sub.toLowerCase() !== String(r.category || "").toLowerCase())
        ? `${r.category} — ${sub}`
        : r.category;
      return {
        id: r.id,
        accountCode: r.account_code,
        category: r.category,
        subCategory: sub,
        reportGroup: r.report_group || "",
        label,
        amount: amt
      };
    });
    const receivablesTotal = round2(receivableItems.reduce((acc: number, it: any) => acc + it.amount, 0));

    const officeLiabilities = round2(parseFloat(firstRow(4).allLiab || 0));
    const payableItems = (allResults[1]?.results || []).map((r: any) => {
      const amt = round2(parseFloat(r.deb || 0) - parseFloat(r.cred || 0));
      const sub = String(r.sub_category || "").trim();
      const label = (sub && sub.toLowerCase() !== "general" && sub.toLowerCase() !== String(r.category || "").toLowerCase())
        ? `${r.category} — ${sub}`
        : r.category;
      return {
        id: r.id,
        accountCode: r.account_code,
        category: r.category,
        subCategory: sub,
        reportGroup: r.report_group || "",
        label,
        amount: amt
      };
    });
    payableItems.push({
      id: 0,
      accountCode: "",
      category: "Office Payables",
      subCategory: "Unpaid Liabilities",
      reportGroup: "OFFICE_LIABILITIES",
      label: "Office Payables",
      amount: officeLiabilities,
      isOfficePayable: true
    });
    const payablesTotal = round2(payableItems.reduce((acc: number, it: any) => acc + it.amount, 0));

    const hrRow = firstRow(5);
    const hrOpening = round2(hrRow.opening);
    const hrUnpaidBonus = round2(hrRow.unpaidBonus);
    const hrUnpaidFund = round2(hrRow.unpaidFund);
    const hrBankInterest = round2(hrRow.bankInterest);
    const hrOthers = round2(hrRow.others);
    const hrBreakdownTotal = round2(hrOpening + hrUnpaidBonus + hrUnpaidFund + hrBankInterest + hrOthers);

    const hrPayrollBreakdown = {
      opening: hrOpening,
      unpaidBonus: hrUnpaidBonus,
      unpaidFund: hrUnpaidFund,
      bankInterest: hrBankInterest,
      others: hrOthers,
      total: hrBreakdownTotal
    };

    const hrBreakdownRows = [
      { category: "Opening", amount: hrOpening },
      { category: "Unpaid Bonus", amount: hrUnpaidBonus },
      { category: "Unpaid Fund", amount: hrUnpaidFund },
      { category: "Bank Interest", amount: hrBankInterest },
      { category: "Others", amount: hrOthers }
    ];

    const getGroupSum = (items: any[], groupName: string) =>
      round2(items.filter((x) => x.reportGroup === groupName).reduce((s, x) => s + x.amount, 0));

    const stuRow = firstRow(6);
    const ftRow = firstRow(7);
    const ptRow = firstRow(8);

    const stuTotal = parseInt(stuRow.activeCnt || 0, 10);
    let stuMale = parseInt(stuRow.maleCnt || 0, 10);
    let stuFemale = parseInt(stuRow.femaleCnt || 0, 10);
    const stuUnknown = Math.max(0, stuTotal - stuMale - stuFemale);

    const ftTotal = parseInt(ftRow.activeCnt || 0, 10);
    let ftMale = parseInt(ftRow.maleCnt || 0, 10);
    let ftFemale = parseInt(ftRow.femaleCnt || 0, 10);
    const ftUnknown = Math.max(0, ftTotal - ftMale - ftFemale);

    const ptTotal = parseInt(ptRow.activeCnt || 0, 10);
    let ptMale = parseInt(ptRow.maleCnt || 0, 10);
    let ptFemale = parseInt(ptRow.femaleCnt || 0, 10);
    const ptUnknown = Math.max(0, ptTotal - ptMale - ptFemale);

    if (stuUnknown > 0 || ftUnknown > 0 || ptUnknown > 0) {
      const fbTasks: any[] = [];
      const fbTags: string[] = [];
      if (stuUnknown > 0) {
        fbTags.push("stu");
        fbTasks.push(db.prepare(`
          SELECT name, fyid_name FROM student
          WHERE fy IN (?, ?) AND status = 'Active' AND COALESCE(transfer_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `).bind(demoFy, demoFyPrefixed));
      }
      if (ftUnknown > 0) {
        fbTags.push("ft");
        fbTasks.push(db.prepare(`
          SELECT name, staff_idname FROM staff_fulltime
          WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `));
      }
      if (ptUnknown > 0) {
        fbTags.push("pt");
        fbTasks.push(db.prepare(`
          SELECT name, staff_idname FROM staff_parttime
          WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `));
      }
      const fbRes = await db.batch(fbTasks);
      fbTags.forEach((tag, idx) => {
        const c = countUnknownGenderRows(fbRes[idx]?.results || []);
        if (tag === "stu") { stuMale += c.m; stuFemale += c.f; }
        else if (tag === "ft") { ftMale += c.m; ftFemale += c.f; }
        else if (tag === "pt") { ptMale += c.m; ptFemale += c.f; }
      });
    }

    const last7Days = (allResults[3]?.results || []).map((r: any) => ({
      date: r.date,
      revenue: round2(r.revenue),
      expense: round2(r.expense)
    }));

    return {
      success: true,
      fy: isAllFy ? "all" : activeFy,
      dateRange: { dateFrom, dateTo },
      stats: {
        cashAndBank: dailyBalancesTotal.account,
        totalCashAndBank: dailyBalancesTotal.account,
        totalRevenue: totalIncome,
        totalExpenses: totalExpense,
        netProfit,
        activeStudents: stuTotal,
        activeStaff: ftTotal + ptTotal
      },
      dailyBalances,
      receivables: receivableItems,
      payables: payableItems,
      hrBreakdown: hrBreakdownRows,
      data: {
        financials: {
          totalIncome,
          totalExpense,
          netProfit,
          plRevenue,
          plExpense,
          plNetProfit: round2(plRevenue - plExpense)
        },
        balances: {
          bank: bankBal,
          cash: cashBal,
          office: officeBal,
          kitchen: kitchenBal,
          payroll: payrollBal,
          vault: vaultBal,
          total: dailyBalancesTotal.account
        },
        dailyBalances,
        dailyBalancesTotal,
        hrPayrollBreakdown,
        receivables: {
          items: receivableItems,
          advanceSnack: getGroupSum(receivableItems, "ADV_SNACK"),
          advanceUniform: getGroupSum(receivableItems, "ADV_UNIFORM"),
          otherAdvance: getGroupSum(receivableItems, "ADV_OTHER"),
          total: receivablesTotal
        },
        liabilities: {
          items: payableItems,
          bankLoan: getGroupSum(payableItems, "BANK_LOAN"),
          cashLoan: getGroupSum(payableItems, "CASH_LOAN"),
          officeLiabilities,
          hrUnpaidTotal: round2(hrUnpaidBonus + hrUnpaidFund),
          hrBankInterestAndOther: round2(hrBankInterest + hrOthers),
          total: payablesTotal
        },
        demographics: {
          students: {
            male: stuMale, female: stuFemale, total: stuTotal,
            boarder: parseInt(stuRow.boarderCnt || 0, 10),
            semiBoarder: parseInt(stuRow.semiCnt || 0, 10),
            dayStudent: parseInt(stuRow.dayCnt || 0, 10)
          },
          fullTimeStaff: { male: ftMale, female: ftFemale, total: ftTotal },
          partTimeStaff: { male: ptMale, female: ptFemale, total: ptTotal },
          totalActive: stuTotal + ftTotal + ptTotal,
          totalMale: stuMale + ftMale + ptMale,
          totalFemale: stuFemale + ftFemale + ptFemale
        },
        last7Days
      }
    };
  } catch (err: any) {
    console.error("Error in getDashboardData:", err);
    return { success: false, message: err.message };
  }
}

// ==============================================================================
// 2. FINANCIAL STATEMENT REPORT (COA PROFIT & LOSS + FULL EQUITY BALANCE SHEET)
//    Strictly Main Books Only (NO Cashier Books, NO Student Money Vault)
// ==============================================================================
export async function getFinancialReportData(db: any, body: any = {}) {
  try {
    const f = buildPeriodFilters(body, "d");
    const periodClauses = [`UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})`, ...f.clauses];
    const periodWhereSql = `WHERE ${periodClauses.join(" AND ")}`;

    const bsJoinClauses: string[] = [`UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})`];
    const bsJoinParams: any[] = [];
    if (!f.isAllFy) { bsJoinClauses.push(`d.fy = ?`); bsJoinParams.push(f.fyPrefixed); }
    if (f.dateTo)   { bsJoinClauses.push(`d.date <= ?`); bsJoinParams.push(f.dateTo); }
    const bsJoinSql = `AND ${bsJoinClauses.join(" AND ")}`;

    const bsDirectClauses: string[] = [];
    const bsDirectParams: any[] = [];
    if (!f.isAllFy) { bsDirectClauses.push(`fy = ?`); bsDirectParams.push(f.fyPrefixed); }
    if (f.dateTo)   { bsDirectClauses.push(`date <= ?`); bsDirectParams.push(f.dateTo); }
    const bsDirectWhere = bsDirectClauses.length > 0 ? `WHERE ${bsDirectClauses.join(" AND ")}` : "";

    const [
      plRes,
      bsAssetRes,
      bsLiabRes,
      bsEquityRes,
      bankSum,
      cashSum,
      officeSum,
      kitchenSum,
      payrollSum,
      officeLiabRes,
      hrAccrualRes
    ] = await db.batch([
      db.prepare(`
        SELECT
          UPPER(d.book_code) as book_code,
          COALESCE(c.account_type, '') as account_type,
          COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized') as category,
          COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
          COALESCE(SUM(d.total_debit), 0) as deb,
          COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        ${periodWhereSql}
          AND c.is_pl_impact = 1
          AND c.account_type IN ('REVENUE', 'EXPENSE')
        GROUP BY UPPER(d.book_code), c.account_type, COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized'),
                 COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General')
      `).bind(...f.params),

      db.prepare(`
        SELECT c.account_code,
               COALESCE(NULLIF(TRIM(c.category), ''), 'Other Assets') as category,
               COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d ON d.coa_id = c.id ${bsJoinSql}
        WHERE c.account_type = 'ASSET' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...bsJoinParams),

      db.prepare(`
        SELECT c.account_code,
               COALESCE(NULLIF(TRIM(c.category), ''), 'Other Liabilities') as category,
               COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d ON d.coa_id = c.id ${bsJoinSql}
        WHERE c.account_type = 'LIABILITY' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...bsJoinParams),

      db.prepare(`
        SELECT c.account_code,
               COALESCE(NULLIF(TRIM(c.category), ''), 'Other Equity') as category,
               COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d ON d.coa_id = c.id ${bsJoinSql}
        WHERE c.account_type = 'EQUITY' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...bsJoinParams),

      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM bank ${bsDirectWhere}`).bind(...bsDirectParams),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM cash ${bsDirectWhere}`).bind(...bsDirectParams),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM office ${bsDirectWhere}`).bind(...bsDirectParams),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM kitchen ${bsDirectWhere}`).bind(...bsDirectParams),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM payroll ${bsDirectWhere}`).bind(...bsDirectParams),

      db.prepare(`SELECT COALESCE(SUM(COALESCE(liabilities, 0)), 0) as "officeLiab" FROM office ${bsDirectWhere}`).bind(...bsDirectParams),

      db.prepare(`
        SELECT
          COALESCE(SUM(COALESCE(unpaid_bonus, 0)), 0) as "hrBonus",
          COALESCE(SUM(COALESCE(unpaid_fund, 0)), 0) as "hrFund"
        FROM payroll ${bsDirectWhere}
      `).bind(...bsDirectParams)
    ]);

    const revBookMap = new Map<string, Map<string, number>>();
    const expBookMap = new Map<string, Map<string, number>>();

    for (const r of (plRes?.results || [])) {
      const bookCode = String(r.book_code || "").toUpperCase();
      const accType = String(r.account_type || "").toUpperCase();
      const category = String(r.category || "Uncategorized").trim();
      const deb = parseFloat(r.deb || 0);
      const cred = parseFloat(r.cred || 0);

      if (accType === "REVENUE") {
        const amt = round2(bookCode === "INCOME" ? (cred - deb) : (deb - cred));
        if (amt === 0) continue;
        if (!revBookMap.has(bookCode)) revBookMap.set(bookCode, new Map());
        const catMap = revBookMap.get(bookCode)!;
        catMap.set(category, round2((catMap.get(category) || 0) + amt));
      } else if (accType === "EXPENSE") {
        const amt = round2(bookCode === "INCOME" ? (deb - cred) : (cred - deb));
        if (amt === 0) continue;
        if (!expBookMap.has(bookCode)) expBookMap.set(bookCode, new Map());
        const catMap = expBookMap.get(bookCode)!;
        catMap.set(category, round2((catMap.get(category) || 0) + amt));
      }
    }

    const toBookSectionList = (bookMap: Map<string, Map<string, number>>) => {
      return Array.from(bookMap.entries())
        .sort(([a], [b]) => getBookSortOrder(a) - getBookSortOrder(b))
        .map(([bookCode, catMap]) => {
          const items = Array.from(catMap.entries()).map(([category, amount], idx) => ({
            no: idx + 1,
            category,
            amount: round2(amount)
          }));
          return {
            bookCode,
            bookName: getBookDisplayName(bookCode),
            items,
            total: round2(items.reduce((s, it) => s + it.amount, 0))
          };
        });
    };

    const revenueBooks = toBookSectionList(revBookMap);
    const expenseBooks = toBookSectionList(expBookMap);
    const totalRevenue = round2(revenueBooks.reduce((s, b) => s + b.total, 0));
    const totalExpense = round2(expenseBooks.reduce((s, b) => s + b.total, 0));
    const netSurplus = round2(totalRevenue - totalExpense);

    const bankBal = round2(bankSum?.results?.[0]?.bal);
    const cashBal = round2(cashSum?.results?.[0]?.bal);
    const officeBal = round2(officeSum?.results?.[0]?.bal);
    const kitchenBal = round2(kitchenSum?.results?.[0]?.bal);
    const payrollBal = round2(payrollSum?.results?.[0]?.bal);
    const totalLiquid = round2(bankBal + cashBal + officeBal + kitchenBal + payrollBal);

    const assetCatMap = new Map<string, Array<{ accountCode: string; subCategory: string; amount: number }>>();
    assetCatMap.set("Liquid Balances (Cash & Bank)", [
      { accountCode: "", subCategory: "Main Bank Book", amount: bankBal },
      { accountCode: "", subCategory: "Main Cash Book", amount: cashBal },
      { accountCode: "", subCategory: "Office Exp Book", amount: officeBal },
      { accountCode: "", subCategory: "Kitchen Exp Book", amount: kitchenBal },
      { accountCode: "", subCategory: "HR Payroll Book", amount: payrollBal }
    ]);

    for (const r of (bsAssetRes?.results || [])) {
      const amt = round2(parseFloat(r.cred || 0) - parseFloat(r.deb || 0));
      const cat = String(r.category || "Other Assets").trim();
      const sub = String(r.sub_category || "General").trim();
      if (!assetCatMap.has(cat)) assetCatMap.set(cat, []);
      assetCatMap.get(cat)!.push({
        accountCode: r.account_code || "",
        subCategory: sub,
        amount: amt
      });
    }

    const assetCategories = Array.from(assetCatMap.entries()).map(([category, items]) => ({
      category,
      items,
      total: round2(items.reduce((s, it) => s + it.amount, 0))
    }));
    const totalAssets = round2(assetCategories.reduce((s, c) => s + c.total, 0));

    const liabCatMap = new Map<string, Array<{ accountCode: string; subCategory: string; amount: number }>>();
    for (const r of (bsLiabRes?.results || [])) {
      const amt = round2(parseFloat(r.deb || 0) - parseFloat(r.cred || 0));
      const cat = String(r.category || "Other Liabilities").trim();
      const sub = String(r.sub_category || "General").trim();
      if (!liabCatMap.has(cat)) liabCatMap.set(cat, []);
      liabCatMap.get(cat)!.push({
        accountCode: r.account_code || "",
        subCategory: sub,
        amount: amt
      });
    }

    const officeLiab = round2(officeLiabRes?.results?.[0]?.officeLiab);
    if (officeLiab !== 0 || !liabCatMap.has("Office Payables")) {
      if (!liabCatMap.has("Office Payables")) liabCatMap.set("Office Payables", []);
      liabCatMap.get("Office Payables")!.push({
        accountCode: "",
        subCategory: "Unpaid Office Liabilities",
        amount: officeLiab
      });
    }

    const hrBonus = round2(hrAccrualRes?.results?.[0]?.hrBonus);
    const hrFund = round2(hrAccrualRes?.results?.[0]?.hrFund);
    if (hrBonus !== 0 || hrFund !== 0) {
      const hrCat = "HR Staff Payables";
      if (!liabCatMap.has(hrCat)) liabCatMap.set(hrCat, []);
      const existingSubs = new Set(liabCatMap.get(hrCat)!.map((x) => x.subCategory.toLowerCase()));
      if (!existingSubs.has("unpaid bonus (full-time)")) {
        liabCatMap.get(hrCat)!.push({ accountCode: "", subCategory: "Unpaid Bonus (Full-Time)", amount: hrBonus });
      }
      if (!existingSubs.has("unpaid fund (full-time)")) {
        liabCatMap.get(hrCat)!.push({ accountCode: "", subCategory: "Unpaid Fund (Full-Time)", amount: hrFund });
      }
    }

    const liabilityCategories = Array.from(liabCatMap.entries()).map(([category, items]) => ({
      category,
      items,
      total: round2(items.reduce((s, it) => s + it.amount, 0))
    }));
    const totalLiabilities = round2(liabilityCategories.reduce((s, c) => s + c.total, 0));
    const netPosition = round2(totalAssets - totalLiabilities);

    const equityCatMap = new Map<string, Array<{ accountCode: string; subCategory: string; amount: number }>>();
    for (const r of (bsEquityRes?.results || [])) {
      const amt = round2(parseFloat(r.cred || 0) - parseFloat(r.deb || 0));
      const cat = String(r.category || "Equity").trim();
      const sub = String(r.sub_category || "General").trim();
      if (!equityCatMap.has(cat)) equityCatMap.set(cat, []);
      equityCatMap.get(cat)!.push({
        accountCode: r.account_code || "",
        subCategory: sub,
        amount: amt
      });
    }

    if (!equityCatMap.has("Retained Earnings")) {
      equityCatMap.set("Retained Earnings", []);
    }
    equityCatMap.get("Retained Earnings")!.push({
      accountCode: "RE-SURPLUS",
      subCategory: "Current Period Net Surplus / (Deficit)",
      amount: netSurplus
    });

    const equityCategories = Array.from(equityCatMap.entries()).map(([category, items]) => ({
      category,
      items,
      total: round2(items.reduce((s, it) => s + it.amount, 0))
    }));
    const totalEquity = round2(equityCategories.reduce((s, c) => s + c.total, 0));
    const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);
    const balanceDifference = round2(totalAssets - totalLiabilitiesAndEquity);

    const flatAssets = assetCategories.flatMap((c: any) =>
      (c.items || []).map((it: any) => ({
        name: it.subCategory ? `${c.category} — ${it.subCategory}` : c.category,
        category: c.category,
        amount: it.amount
      }))
    );
    const flatLiabilities = liabilityCategories.flatMap((c: any) =>
      (c.items || []).map((it: any) => ({
        name: it.subCategory ? `${c.category} — ${it.subCategory}` : c.category,
        category: c.category,
        amount: it.amount
      }))
    );

    return {
      success: true,
      fy: f.isAllFy ? "all" : f.activeFy,
      totalRevenue,
      totalExpenses: totalExpense,
      netProfit: netSurplus,
      totalCashAndBank: totalLiquid,
      totalAssets,
      totalLiabilities,
      totalEquity,
      assets: flatAssets,
      liabilities: flatLiabilities,
      data: {
        fy: f.isAllFy ? "all" : f.activeFy,
        dateRange: { dateFrom: f.dateFrom, dateTo: f.dateTo },
        totalRevenue,
        totalExpenses: totalExpense,
        netProfit: netSurplus,
        totalCashAndBank: totalLiquid,
        totalAssets,
        totalLiabilities,
        totalEquity,
        assets: flatAssets,
        liabilities: flatLiabilities,
        kpis: {
          totalRevenue,
          totalExpense,
          netSurplus,
          totalAssets,
          totalLiabilities,
          totalEquity,
          totalLiabilitiesAndEquity,
          netPosition,
          totalLiquid,
          isBalanced: Math.abs(balanceDifference) < 0.01,
          balanceDifference
        },
        pl: {
          revenueBooks,
          totalRevenue,
          expenseBooks,
          totalExpense,
          netSurplus
        },
        bs: {
          assetCategories,
          totalAssets,
          liabilityCategories,
          totalLiabilities,
          equityCategories,
          totalEquity,
          totalLiabilitiesAndEquity,
          netPosition,
          isBalanced: Math.abs(balanceDifference) < 0.01,
          balanceDifference
        }
      }
    };
  } catch (err: any) {
    console.error("Error in getFinancialReportData:", err);
    return { success: false, message: "ဘဏ္ဍာရေး အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 3. INCOME REPORT (ALL MAIN BOOKS: 1. Book->Cat->Sub, 2. Cat/Sub Summary, 3. By Class)
// ==============================================================================
export async function getIncomeReportData(db: any, body: any = {}) {
  try {
    const f = buildPeriodFilters(body, "d");
    const periodWhereSql = `WHERE UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})${f.clauses.length ? " AND " + f.clauses.join(" AND ") : ""}`;

    const incClauses: string[] = [];
    const incParams: any[] = [];
    if (!f.isAllFy) { incClauses.push(`fy = ?`); incParams.push(f.fyPrefixed); }
    if (f.dateFrom) { incClauses.push(`date >= ?`); incParams.push(f.dateFrom); }
    if (f.dateTo)   { incClauses.push(`date <= ?`); incParams.push(f.dateTo); }
    const incWhereSql = incClauses.length ? `WHERE ${incClauses.join(" AND ")}` : "";

    const [coaIncRes, classRes] = await db.batch([
      db.prepare(`
        SELECT
          UPPER(d.book_code) as book_code,
          COALESCE(c.account_code, '') as account_code,
          COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized') as category,
          COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
          COALESCE(SUM(d.total_debit), 0) as deb,
          COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        ${periodWhereSql}
          AND c.is_pl_impact = 1
          AND c.account_type = 'REVENUE'
        GROUP BY UPPER(d.book_code), c.account_code,
                 COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized'),
                 COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General')
        ORDER BY UPPER(d.book_code) ASC, c.account_code ASC
      `).bind(...f.params),

      db.prepare(`
        SELECT
          COALESCE(NULLIF(TRIM(class), ''), 'Other / Unassigned') as class_name,
          COALESCE(sub_category, '') as sub_category,
          COALESCE(SUM(credit - debit), 0) as net_amt
        FROM income
        ${incWhereSql}
        GROUP BY COALESCE(NULLIF(TRIM(class), ''), 'Other / Unassigned'), COALESCE(sub_category, '')
      `).bind(...incParams)
    ]);

    const bookMap = new Map<string, Map<string, Array<{ accountCode: string; subCategory: string; amount: number }>>>();
    const catSubMap = new Map<string, { category: string; subCategory: string; amount: number }>();
    const catSumMap = new Map<string, number>();
    const subSumMap = new Map<string, number>();

    for (const r of (coaIncRes?.results || [])) {
      const bookCode = String(r.book_code || "").toUpperCase();
      const deb = parseFloat(r.deb || 0);
      const cred = parseFloat(r.cred || 0);
      const amt = round2(bookCode === "INCOME" ? (cred - deb) : (deb - cred));
      if (amt === 0) continue;

      const category = String(r.category || "Uncategorized").trim();
      const subCategory = String(r.sub_category || "General").trim();
      const accountCode = String(r.account_code || "").trim();

      if (!bookMap.has(bookCode)) bookMap.set(bookCode, new Map());
      const cMap = bookMap.get(bookCode)!;
      if (!cMap.has(category)) cMap.set(category, []);
      cMap.get(category)!.push({ accountCode, subCategory, amount: amt });

      const csKey = `${category}|||${subCategory}`;
      const prevCs = catSubMap.get(csKey) || { category, subCategory, amount: 0 };
      prevCs.amount = round2(prevCs.amount + amt);
      catSubMap.set(csKey, prevCs);

      catSumMap.set(category, round2((catSumMap.get(category) || 0) + amt));
      subSumMap.set(subCategory, round2((subSumMap.get(subCategory) || 0) + amt));
    }

    const byBook = Array.from(bookMap.entries())
      .sort(([a], [b]) => getBookSortOrder(a) - getBookSortOrder(b))
      .map(([bookCode, cMap]) => {
        const categories = Array.from(cMap.entries()).map(([category, items]) => ({
          category,
          items,
          total: round2(items.reduce((s, it) => s + it.amount, 0))
        }));
        return {
          bookCode,
          bookName: getBookDisplayName(bookCode),
          categories,
          total: round2(categories.reduce((s, c) => s + c.total, 0))
        };
      });

    const byCategory = Array.from(catSumMap.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);

    const bySubCategory = Array.from(subSumMap.entries())
      .map(([subCategory, amount]) => ({ subCategory, amount }))
      .sort((a, b) => b.amount - a.amount);

    const byCategorySub = Array.from(catSubMap.values());

    const classMap = new Map<string, any>();
    for (const r of (classRes?.results || [])) {
      const cls = String(r.class_name || "Other / Unassigned").trim();
      const subLow = String(r.sub_category || "").toLowerCase().trim();
      const amt = round2(r.net_amt);
      if (amt === 0) continue;

      if (!classMap.has(cls)) {
        classMap.set(cls, { className: cls, registration: 0, services: 0, ferry: 0, nightStudy: 0, others: 0, total: 0 });
      }
      const entry = classMap.get(cls);
      if (subLow.includes("registration")) entry.registration = round2(entry.registration + amt);
      else if (subLow.includes("service")) entry.services = round2(entry.services + amt);
      else if (subLow.includes("ferry")) entry.ferry = round2(entry.ferry + amt);
      else if (subLow.includes("night")) entry.nightStudy = round2(entry.nightStudy + amt);
      else entry.others = round2(entry.others + amt);
      entry.total = round2(entry.total + amt);
    }

    const byClass = Array.from(classMap.values()).sort((a, b) => {
      const ia = CLASS_ORDER.indexOf(a.className);
      const ib = CLASS_ORDER.indexOf(b.className);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    const totalIncome = round2(byBook.reduce((s, b) => s + b.total, 0));
    const totalClassIncome = round2(byClass.reduce((s, c) => s + c.total, 0));

    return {
      success: true,
      data: {
        fy: f.isAllFy ? "all" : f.activeFy,
        dateRange: { dateFrom: f.dateFrom, dateTo: f.dateTo },
        totalIncome,
        totalClassIncome,
        byBook,
        byCategory,
        bySubCategory,
        byCategorySub,
        byClass
      }
    };
  } catch (err: any) {
    console.error("Error in getIncomeReportData:", err);
    return { success: false, message: "ဝင်ငွေ အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 4. EXPENSE REPORT (PER MAIN BOOK -> FLAT NUMBERED SUB-CATEGORY LIST)
// ==============================================================================
export async function getExpenseReportData(db: any, body: any = {}) {
  try {
    const f = buildPeriodFilters(body, "d");
    const periodWhereSql = `WHERE UPPER(d.book_code) IN (${MAIN_BOOK_SQL_LIST})${f.clauses.length ? " AND " + f.clauses.join(" AND ") : ""}`;

    const expRes = await db.prepare(`
      SELECT
        UPPER(d.book_code) as book_code,
        COALESCE(c.account_code, '') as account_code,
        COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized') as category,
        COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
        COALESCE(SUM(d.total_debit), 0) as deb,
        COALESCE(SUM(d.total_credit), 0) as cred
      FROM daily_coa_summary d
      INNER JOIN coa_accounts c ON d.coa_id = c.id
      ${periodWhereSql}
        AND c.is_pl_impact = 1
        AND c.account_type = 'EXPENSE'
      GROUP BY UPPER(d.book_code), c.account_code,
               COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized'),
               COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General')
      ORDER BY UPPER(d.book_code) ASC, c.account_code ASC
    `).bind(...f.params).all();

    const bookMap = new Map<string, Array<{ accountCode: string; category: string; subCategory: string; label: string; amount: number }>>();

    for (const r of (expRes?.results || [])) {
      const bookCode = String(r.book_code || "").toUpperCase();
      const deb = parseFloat(r.deb || 0);
      const cred = parseFloat(r.cred || 0);
      const amt = round2(bookCode === "INCOME" ? (deb - cred) : (cred - deb));
      if (amt === 0) continue;

      const category = String(r.category || "Uncategorized").trim();
      const subCategory = String(r.sub_category || "General").trim();
      const accountCode = String(r.account_code || "").trim();
      const isGenericSub = !subCategory || subCategory.toLowerCase() === "general" || subCategory.toLowerCase() === category.toLowerCase();
      const label = isGenericSub ? category : `${category} — ${subCategory}`;

      if (!bookMap.has(bookCode)) bookMap.set(bookCode, []);
      bookMap.get(bookCode)!.push({ accountCode, category, subCategory, label, amount: amt });
    }

    const byBook = Array.from(bookMap.entries())
      .sort(([a], [b]) => getBookSortOrder(a) - getBookSortOrder(b))
      .map(([bookCode, items]) => ({
        bookCode,
        bookName: getBookDisplayName(bookCode),
        items: items.map((it, idx) => ({ no: idx + 1, ...it })),
        total: round2(items.reduce((s, it) => s + it.amount, 0))
      }));

    const totalExpense = round2(byBook.reduce((s, b) => s + b.total, 0));

    return {
      success: true,
      data: {
        fy: f.isAllFy ? "all" : f.activeFy,
        dateRange: { dateFrom: f.dateFrom, dateTo: f.dateTo },
        totalExpense,
        byBook
      }
    };
  } catch (err: any) {
    console.error("Error in getExpenseReportData:", err);
    return { success: false, message: "အသုံးစရိတ် အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 5. CASH FLOW STATEMENT REPORT
//    Strictly 5 Main Books (bank, cash, office, kitchen, payroll) — NO ca_*, NO Vault
// ==============================================================================
export async function getCashFlowReportData(db: any, body: any = {}) {
  try {
    const f = buildPeriodFilters(body, "");

    const cashBooks = [
      { key: "bank",    name: "Main Bank Book" },
      { key: "cash",    name: "Main Cash Book" },
      { key: "office",  name: "Office Exp Book" },
      { key: "kitchen", name: "Kitchen Exp Book" },
      { key: "payroll", name: "HR Payroll Book" }
    ];

    const stmts: any[] = [];
    for (const b of cashBooks) {
      const buildWhere = (extra: string[] = [], extraParams: any[] = []) => {
        const w: string[] = [];
        const p: any[] = [];
        if (!f.isAllFy) { w.push(`fy = ?`); p.push(f.fyPrefixed); }
        w.push(...extra);
        p.push(...extraParams);
        return {
          sql: w.length ? `WHERE ${w.join(" AND ")}` : "",
          params: p
        };
      };

      if (f.dateFrom) {
        const openW = buildWhere([`date < ?`], [f.dateFrom]);
        const periodWParts = [`date >= ?`];
        const periodP = [f.dateFrom];
        if (f.dateTo) { periodWParts.push(`date <= ?`); periodP.push(f.dateTo); }
        const periodW = buildWhere(periodWParts, periodP);

        stmts.push(
          db.prepare(`SELECT '${b.key}' as book_key, COALESCE(SUM(debit - credit), 0) as opening FROM ${b.key} ${openW.sql}`).bind(...openW.params),
          db.prepare(`SELECT '${b.key}' as book_key, COALESCE(SUM(debit), 0) as inflow, COALESCE(SUM(credit), 0) as outflow FROM ${b.key} ${periodW.sql}`).bind(...periodW.params)
        );
      } else {
        const extra = f.dateTo ? [`date <= ?`] : [];
        const extraP = f.dateTo ? [f.dateTo] : [];
        const allW = buildWhere(extra, extraP);
        stmts.push(
          db.prepare(`
            SELECT '${b.key}' as book_key,
              COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) = 'opening' THEN (debit - credit) ELSE 0 END), 0) as opening,
              COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) != 'opening' THEN debit ELSE 0 END), 0) as inflow,
              COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(category, ''))) != 'opening' THEN credit ELSE 0 END), 0) as outflow
            FROM ${b.key} ${allW.sql}
          `).bind(...allW.params)
        );
      }
    }

    const cfClauses: string[] = [`UPPER(d.book_code) IN ('BANK', 'CASH', 'OFFICE', 'KITCHEN', 'PAYROLL')`];
    const cfParams: any[] = [];
    if (!f.isAllFy) { cfClauses.push(`d.fy = ?`); cfParams.push(f.fyPrefixed); }
    if (f.dateFrom) { cfClauses.push(`d.date >= ?`); cfParams.push(f.dateFrom); }
    if (f.dateTo)   { cfClauses.push(`d.date <= ?`); cfParams.push(f.dateTo); }

    stmts.push(
      db.prepare(`
        SELECT
          UPPER(d.book_code) as book_code,
          COALESCE(c.account_type, 'OTHER') as account_type,
          COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized') as category,
          COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General') as sub_category,
          COALESCE(SUM(d.total_debit), 0) as deb,
          COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        LEFT JOIN coa_accounts c ON d.coa_id = c.id
        WHERE ${cfClauses.join(" AND ")}
          AND LOWER(TRIM(COALESCE(c.category, ''))) != 'opening'
        GROUP BY UPPER(d.book_code), COALESCE(c.account_type, 'OTHER'),
                 COALESCE(NULLIF(TRIM(c.category), ''), 'Uncategorized'),
                 COALESCE(NULLIF(TRIM(c.sub_category), ''), 'General')
        ORDER BY UPPER(d.book_code) ASC, COALESCE(c.account_type, 'OTHER') ASC
      `).bind(...cfParams)
    );

    const results = await db.batch(stmts);
    const bookSummary: any[] = [];

    if (f.dateFrom) {
      for (let i = 0; i < cashBooks.length; i++) {
        const b = cashBooks[i];
        const opening = round2(results[i * 2]?.results?.[0]?.opening);
        const inflow = round2(results[i * 2 + 1]?.results?.[0]?.inflow);
        const outflow = round2(results[i * 2 + 1]?.results?.[0]?.outflow);
        const netChange = round2(inflow - outflow);
        const closing = round2(opening + netChange);
        bookSummary.push({ bookKey: b.key, bookName: b.name, opening, inflow, outflow, netChange, closing });
      }
    } else {
      for (let i = 0; i < cashBooks.length; i++) {
        const b = cashBooks[i];
        const row = results[i]?.results?.[0] || {};
        const opening = round2(row.opening);
        const inflow = round2(row.inflow);
        const outflow = round2(row.outflow);
        const netChange = round2(inflow - outflow);
        const closing = round2(opening + netChange);
        bookSummary.push({ bookKey: b.key, bookName: b.name, opening, inflow, outflow, netChange, closing });
      }
    }

    const summary = bookSummary.reduce((acc, r) => ({
      totalOpening: round2(acc.totalOpening + r.opening),
      totalInflow: round2(acc.totalInflow + r.inflow),
      totalOutflow: round2(acc.totalOutflow + r.outflow),
      netCashFlow: round2(acc.netCashFlow + r.netChange),
      totalClosing: round2(acc.totalClosing + r.closing)
    }), { totalOpening: 0, totalInflow: 0, totalOutflow: 0, netCashFlow: 0, totalClosing: 0 });

    const activityRows = results[results.length - 1]?.results || [];
    const inflows: any[] = [];
    const outflows: any[] = [];

    for (const r of activityRows) {
      const deb = round2(r.deb);
      const cred = round2(r.cred);
      const bookName = getBookDisplayName(r.book_code);
      if (deb > 0) {
        inflows.push({
          bookCode: r.book_code,
          bookName,
          accountType: r.account_type,
          category: r.category,
          subCategory: r.sub_category,
          amount: deb
        });
      }
      if (cred > 0) {
        outflows.push({
          bookCode: r.book_code,
          bookName,
          accountType: r.account_type,
          category: r.category,
          subCategory: r.sub_category,
          amount: cred
        });
      }
    }

    return {
      success: true,
      data: {
        fy: f.isAllFy ? "all" : f.activeFy,
        dateRange: { dateFrom: f.dateFrom, dateTo: f.dateTo },
        summary,
        bookSummary,
        inflows,
        outflows
      }
    };
  } catch (err: any) {
    console.error("Error in getCashFlowReportData:", err);
    return { success: false, message: "Cash Flow အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
