// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - EXECUTIVE DASHBOARD & FINANCIAL STATEMENT (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/reports-dashboard.ts
 */

import {
  getMyanmarDateString,
  normalizeFyStr,
  normalizeFyClean,
  getCurrentAcademicYear,
  autoDetectGender
} from "../core/utils.ts";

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

export async function getDashboardData(db: any, body: any = {}) {
  try {
    const rawFy = String(body.fy || "").trim();
    const isAllFy = rawFy.toLowerCase() === "all";
    const activeFy = isAllFy ? "" : normalizeFyClean(rawFy || getCurrentAcademicYear());
    const fyPrefixed = isAllFy ? "" : `FY ${activeFy}`;
    const demoFy = isAllFy ? normalizeFyClean(getCurrentAcademicYear()) : activeFy;

    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const hasDateFilter = Boolean(dateFrom || dateTo);

    const todayMmt = getMyanmarDateString();
    const todayMs = new Date(`${todayMmt}T00:00:00Z`).getTime();
    const sevenDaysAgo = new Date(todayMs - 6 * 86400000).toISOString().slice(0, 10);

    const trendStart = dateFrom || sevenDaysAgo;
    const trendEnd = dateTo || todayMmt;

    // 1. Period Flow Filters (for Revenue, Expense, Chart)
    const periodClauses: string[] = [];
    const periodParams: any[] = [];
    if (!isAllFy) {
      periodClauses.push(`d.fy = ?`);
      periodParams.push(fyPrefixed);
    }
    if (dateFrom) {
      periodClauses.push(`d.date >= ?`);
      periodParams.push(dateFrom);
    }
    if (dateTo) {
      periodClauses.push(`d.date <= ?`);
      periodParams.push(dateTo);
    }
    const periodWhereSql = periodClauses.length > 0 ? `AND ${periodClauses.join(" AND ")}` : "";

    // 2. As-Of Balance Filters (for Receivables & Payables up to dateTo)
    const asOfJoinClauses: string[] = [];
    const asOfJoinParams: any[] = [];
    if (!isAllFy) {
      asOfJoinClauses.push(`d.fy = ?`);
      asOfJoinParams.push(fyPrefixed);
    }
    if (dateTo) {
      asOfJoinClauses.push(`d.date <= ?`);
      asOfJoinParams.push(dateTo);
    }
    const asOfJoinSql = asOfJoinClauses.length > 0 ? `AND ${asOfJoinClauses.join(" AND ")}` : "";

    // 3. Trend Chart Filters
    const trendClauses: string[] = [`d.date >= ?`, `d.date <= ?`, `c.is_pl_impact = 1`];
    const trendParams: any[] = [trendStart, trendEnd];
    if (!isAllFy) {
      trendClauses.push(`d.fy = ?`);
      trendParams.push(fyPrefixed);
    }

    // 4. Direct Table Filters for HR Breakdown & Office Liabilities (As-Of dateTo)
    const directClauses: string[] = [];
    const directParams: any[] = [];
    if (!isAllFy) {
      directClauses.push(`fy = ?`);
      directParams.push(fyPrefixed);
    }
    if (dateTo) {
      directClauses.push(`date <= ?`);
      directParams.push(dateTo);
    }
    const directWhereSql = directClauses.length > 0 ? `WHERE ${directClauses.join(" AND ")}` : "";

    // 5. Ledger Balances Query (Fast Meta Stats when no dateTo, or Direct Sum As-Of dateTo)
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
      // As-Of Date Balances directly on ledgers
      for (const tbl of ledgerTables) {
        balanceBatchStmts.push(
          db.prepare(`SELECT '${tbl}' as table_name, COUNT(id) as cnt, COALESCE(SUM(debit), 0) as deb, COALESCE(SUM(credit), 0) as cred FROM ${tbl} ${directWhereSql}`).bind(...directParams)
        );
      }
      // Student Money As-Of Date
      const smClauses: string[] = [];
      const smParams: any[] = [];
      if (!isAllFy) { smClauses.push(`fy = ?`); smParams.push(activeFy); }
      if (dateTo)   { smClauses.push(`date <= ?`); smParams.push(dateTo); }
      const smWhere = smClauses.length > 0 ? `WHERE ${smClauses.join(" AND ")}` : "";
      balanceBatchStmts.push(
        db.prepare(`SELECT 'student_money' as table_name, COUNT(id) as cnt, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN debit ELSE 0 END), 0) as deb, COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN credit ELSE 0 END), 0) as cred FROM student_money ${smWhere}`).bind(...smParams)
      );
      // Period Income (for fallback)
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
      // [0] Dynamic COA Receivables (account_type = 'ASSET' -> Credit - Debit)
      db.prepare(`
        SELECT c.id, c.account_code, c.category, c.sub_category, c.report_group,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d
          ON d.coa_id = c.id
          ${asOfJoinSql}
        WHERE c.account_type = 'ASSET' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category, c.report_group
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...asOfJoinParams),

      // [1] Dynamic COA Payables (account_type = 'LIABILITY' -> Debit - Credit)
      db.prepare(`
        SELECT c.id, c.account_code, c.category, c.sub_category, c.report_group,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM coa_accounts c
        LEFT JOIN daily_coa_summary d
          ON d.coa_id = c.id
          ${asOfJoinSql}
        WHERE c.account_type = 'LIABILITY' AND c.is_active = 1
        GROUP BY c.id, c.account_code, c.category, c.sub_category, c.report_group
        ORDER BY c.account_code ASC, c.id ASC
      `).bind(...asOfJoinParams),

      // [2] Period P&L Impact Summary via `daily_coa_summary`
      db.prepare(`
        SELECT c.account_type,
               COALESCE(SUM(CASE WHEN d.book_code = 'INCOME' THEN (d.total_credit - d.total_debit) ELSE (d.total_debit - d.total_credit) END), 0) as rev_net,
               COALESCE(SUM(d.total_credit - d.total_debit), 0) as exp_net
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE c.is_pl_impact = 1 ${periodWhereSql}
        GROUP BY c.account_type
      `).bind(...periodParams),

      // [3] Cashflow Trend Chart via `daily_coa_summary`
      db.prepare(`
        SELECT d.date,
               COALESCE(SUM(CASE WHEN c.account_type = 'REVENUE' AND d.book_code = 'INCOME' THEN (d.total_credit - d.total_debit)
                                 WHEN c.account_type = 'REVENUE' THEN (d.total_debit - d.total_credit)
                                 ELSE 0 END), 0) as revenue,
               COALESCE(SUM(CASE WHEN c.account_type = 'EXPENSE' THEN (d.total_credit - d.total_debit) ELSE 0 END), 0) as expense
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE ${trendClauses.join(" AND ")}
        GROUP BY d.date
        ORDER BY d.date ASC
        LIMIT 31
      `).bind(...trendParams),

      // [4] Office Unpaid Liabilities Column Aggregate
      db.prepare(`SELECT COALESCE(SUM(COALESCE(liabilities, 0)), 0) as "allLiab" FROM office ${directWhereSql}`).bind(...directParams),

      // [5] HR Payroll 5-Item Breakdown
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

      // [6] Student Active Demographics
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
        WHERE fy = ?
      `).bind(demoFy),

      // [7] Staff Full-Time Demographics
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

      // [8] Staff Part-Time Demographics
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

    // Map Ledger Balances
    const balMap = new Map<string, { deb: number; cred: number; rows: number }>();
    if (!hasDateFilter) {
      (allResults[coreCount]?.results || []).forEach((r: any) => {
        balMap.set(r.table_name, {
          deb: parseFloat(r.total_debit || 0),
          cred: parseFloat(r.total_credit || 0),
          rows: parseInt(r.total_rows || 0, 10)
        });
      });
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
      return m ? Math.round((m.deb - m.cred) * 100) / 100 : 0;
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
      { key: "bank",    label: "1. Main Bank Book",    account: bankBal,    cashier: caBankBal,    diff: Math.round((bankBal - caBankBal) * 100) / 100 },
      { key: "cash",    label: "2. Main Cash Book",    account: cashBal,    cashier: caCashBal,    diff: Math.round((cashBal - caCashBal) * 100) / 100 },
      { key: "office",  label: "3. Office Exp Book",  account: officeBal,  cashier: caOfficeBal,  diff: Math.round((officeBal - caOfficeBal) * 100) / 100 },
      { key: "kitchen", label: "4. Kitchen Exp Book", account: kitchenBal, cashier: caKitchenBal, diff: Math.round((kitchenBal - caKitchenBal) * 100) / 100 },
      { key: "payroll", label: "5. HR Exp Book",      account: payrollBal, cashier: caPayrollBal, diff: Math.round((payrollBal - caPayrollBal) * 100) / 100 }
    ];
    const dailyBalancesTotal = {
      account: Math.round((bankBal + cashBal + officeBal + kitchenBal + payrollBal) * 100) / 100,
      cashier: Math.round((caBankBal + caCashBal + caOfficeBal + caKitchenBal + caPayrollBal) * 100) / 100,
      diff: Math.round(((bankBal + cashBal + officeBal + kitchenBal + payrollBal) - (caBankBal + caCashBal + caOfficeBal + caKitchenBal + caPayrollBal)) * 100) / 100
    };

    // Income & Expense Fallback + P&L Impact
    const incMeta = balMap.get("income");
    const totalIncome = incMeta ? Math.round((incMeta.cred - incMeta.deb) * 100) / 100 : 0;
    const totalExpense = Math.round((getExp("office") + getExp("kitchen") + getExp("payroll")) * 100) / 100;
    const netProfit = Math.round((totalIncome - totalExpense) * 100) / 100;

    let plRevenue = 0;
    let plExpense = 0;
    (allResults[2]?.results || []).forEach((r: any) => {
      if (r.account_type === "REVENUE") plRevenue += parseFloat(r.rev_net || 0);
      if (r.account_type === "EXPENSE") plExpense += parseFloat(r.exp_net || 0);
    });
    plRevenue = Math.round(plRevenue * 100) / 100;
    plExpense = Math.round(plExpense * 100) / 100;

    // Dynamic COA Receivables (account_type = 'ASSET' -> Credit - Debit)
    const receivableItems = (allResults[0]?.results || []).map((r: any) => {
      const amt = Math.round((parseFloat(r.cred || 0) - parseFloat(r.deb || 0)) * 100) / 100;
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
    const receivablesTotal = Math.round(receivableItems.reduce((acc: number, it: any) => acc + it.amount, 0) * 100) / 100;

    // Dynamic COA Payables (account_type = 'LIABILITY' -> Debit - Credit) + Office Payables
    const officeLiabilities = Math.round(parseFloat(firstRow(4).allLiab || 0) * 100) / 100;
    const payableItems = (allResults[1]?.results || []).map((r: any) => {
      const amt = Math.round((parseFloat(r.deb || 0) - parseFloat(r.cred || 0)) * 100) / 100;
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
    const payablesTotal = Math.round(payableItems.reduce((acc: number, it: any) => acc + it.amount, 0) * 100) / 100;

    // HR Payroll 5-Item Breakdown
    const hrRow = firstRow(5);
    const hrOpening = Math.round(parseFloat(hrRow.opening || 0) * 100) / 100;
    const hrUnpaidBonus = Math.round(parseFloat(hrRow.unpaidBonus || 0) * 100) / 100;
    const hrUnpaidFund = Math.round(parseFloat(hrRow.unpaidFund || 0) * 100) / 100;
    const hrBankInterest = Math.round(parseFloat(hrRow.bankInterest || 0) * 100) / 100;
    const hrOthers = Math.round(parseFloat(hrRow.others || 0) * 100) / 100;
    const hrBreakdownTotal = Math.round((hrOpening + hrUnpaidBonus + hrUnpaidFund + hrBankInterest + hrOthers) * 100) / 100;

    const hrPayrollBreakdown = {
      opening: hrOpening,
      unpaidBonus: hrUnpaidBonus,
      unpaidFund: hrUnpaidFund,
      bankInterest: hrBankInterest,
      others: hrOthers,
      total: hrBreakdownTotal
    };

    // Legacy summary fields preserved for compatibility
    const getGroupSum = (items: any[], groupName: string) =>
      Math.round(items.filter((x) => x.reportGroup === groupName).reduce((s, x) => s + x.amount, 0) * 100) / 100;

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
          WHERE fy = ? AND status = 'Active' AND COALESCE(transfer_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `).bind(demoFy));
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
      revenue: Math.round(parseFloat(r.revenue || 0) * 100) / 100,
      expense: Math.round(parseFloat(r.expense || 0) * 100) / 100
    }));

    return {
      success: true,
      fy: isAllFy ? "all" : activeFy,
      dateRange: { dateFrom, dateTo },
      data: {
        financials: {
          totalIncome,
          totalExpense,
          netProfit,
          plRevenue,
          plExpense,
          plNetProfit: Math.round((plRevenue - plExpense) * 100) / 100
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
          hrUnpaidTotal: Math.round((hrUnpaidBonus + hrUnpaidFund) * 100) / 100,
          hrBankInterestAndOther: Math.round((hrBankInterest + hrOthers) * 100) / 100,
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

export async function getFinancialReportData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);

    const [summaryRes, hrAccrualRes] = await db.batch([
      db.prepare(`
        SELECT
          d.book_code,
          d.coa_id,
          COALESCE(c.account_code, '') as account_code,
          COALESCE(c.account_type, '') as account_type,
          COALESCE(c.category, '') as category,
          COALESCE(c.sub_category, '') as sub_category,
          COALESCE(c.report_group, '') as report_group,
          COALESCE(c.is_pl_impact, 1) as is_pl_impact,
          COALESCE(SUM(d.total_debit), 0) as deb,
          COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        LEFT JOIN coa_accounts c ON d.coa_id = c.id
        WHERE d.fy = ?
        GROUP BY d.book_code, d.coa_id, c.account_code, c.account_type, c.category, c.sub_category, c.report_group, c.is_pl_impact
      `).bind(activeFy),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN COALESCE(unpaid_bonus, 0) != 0 THEN unpaid_bonus ELSE 0 END), 0) as "hrBonus",
          COALESCE(SUM(CASE WHEN COALESCE(unpaid_fund, 0) != 0 THEN unpaid_fund ELSE 0 END), 0) as "hrFund"
        FROM payroll
        WHERE fy = ?
      `).bind(activeFy)
    ]);

    const rows = summaryRes?.results || [];
    const hrAccrual = hrAccrualRes?.results?.[0] || {};

    let boarder = 0, semiBoarder = 0, dayStudent = 0;
    let registration = 0, services = 0, ferry = 0, nightStudy = 0, incomeOthers = 0;

    const office = {
      adminExp: 0, vehicleExp: 0, donationSocial: 0, assetsMaterials: 0,
      construction: 0, hrStaffBenefit: 0, studentRefund: 0, ferryPayment: 0,
      drawingAcc1: 0, drawingAcc2: 0, total: 0
    };
    const kitchen = {
      riceOil: 0, fishMeatEggs: 0, beansVegetables: 0, home1Exp: 0,
      home2Exp: 0, others: 0, total: 0
    };
    const payroll = {
      fullTimeSalary: 0, partTimeSalary: 0, fullTimeBonus: 0, fullTimeFund: 0, total: 0
    };
    let hrBankInterest = 0;
    let hrOther = 0;
    let uniformProfit = 0;
    let otherIncome = 0;
    const customAccounts: any[] = [];

    for (const r of rows) {
      const book = String(r.book_code || "").toUpperCase();
      const rg = String(r.report_group || "").toUpperCase();
      const cat = String(r.category || "").trim();
      const subCat = String(r.sub_category || "").trim();
      const deb = parseFloat(r.deb || 0);
      const cred = parseFloat(r.cred || 0);

      if (book === "INCOME") {
        const net = cred - deb;
        const catLow = cat.toLowerCase();
        if (catLow.includes("semi")) semiBoarder += net;
        else if (catLow.includes("boarder")) boarder += net;
        else if (catLow.includes("day")) dayStudent += net;

        const subLow = subCat.toLowerCase();
        if (subLow.includes("registration")) registration += net;
        else if (subLow.includes("service")) services += net;
        else if (subLow.includes("ferry")) ferry += net;
        else if (subLow.includes("night")) nightStudy += net;
        else incomeOthers += net;
        continue;
      }

      if (book === "OFFICE") {
        office.total += cred;
        switch (rg) {
          case "OFFICE_ADMIN":    office.adminExp += cred; break;
          case "OFFICE_VEHICLE":  office.vehicleExp += cred; break;
          case "OFFICE_DONATION": office.donationSocial += cred; break;
          case "OFFICE_ASSETS":   office.assetsMaterials += cred; break;
          case "OFFICE_CONST":    office.construction += cred; break;
          case "OFFICE_BENEFIT":  office.hrStaffBenefit += cred; break;
          case "STUDENT_REFUND":  office.studentRefund += cred; break;
          case "OFFICE_FERRY":    office.ferryPayment += cred; break;
          case "DRAWING_1":       office.drawingAcc1 += cred; break;
          case "DRAWING_2":       office.drawingAcc2 += cred; break;
          default: break;
        }
      } else if (book === "KITCHEN") {
        kitchen.total += cred;
        switch (rg) {
          case "KIT_RICE":   kitchen.riceOil += cred; break;
          case "KIT_MEAT":   kitchen.fishMeatEggs += cred; break;
          case "KIT_VEG":    kitchen.beansVegetables += cred; break;
          case "KIT_HOME1":  kitchen.home1Exp += cred; break;
          case "KIT_HOME2":  kitchen.home2Exp += cred; break;
          default:           kitchen.others += cred; break;
        }
      } else if (book === "PAYROLL") {
        payroll.total += cred;
        switch (rg) {
          case "PAYROLL_FT_SAL": payroll.fullTimeSalary += cred; break;
          case "PAYROLL_PT_SAL": payroll.partTimeSalary += cred; break;
          case "PAYROLL_FT_BON": payroll.fullTimeBonus += cred; break;
          case "PAYROLL_FT_FND": payroll.fullTimeFund += cred; break;
          case "HR_INTEREST":    hrBankInterest += deb; break;
          case "HR_OTHER":       hrOther += (deb - cred); break;
          default: break;
        }
      } else if (book === "BANK" || book === "CASH") {
        if (rg === "UNIFORM_PROFIT") uniformProfit += (deb - cred);
        else if (rg === "OTHER_INCOME") otherIncome += (deb - cred);
      }

      if (Number(r.is_pl_impact) === 1 && rg.startsWith("CUSTOM_")) {
        customAccounts.push({
          bookCode: book,
          accountCode: r.account_code,
          accountType: r.account_type,
          category: cat,
          subCategory: subCat,
          debit: deb,
          credit: cred
        });
      }
    }

    const hrBonus = parseFloat(hrAccrual.hrBonus || 0);
    const hrFund = parseFloat(hrAccrual.hrFund || 0);
    const totalHrLiabilities = hrBonus + hrFund + hrBankInterest + hrOther;

    return {
      success: true,
      data: {
        fy: activeFy,
        categories: { boarder, semiBoarder, dayStudent, total: boarder + semiBoarder + dayStudent },
        accounts: { registration, services, ferry, nightStudy, others: incomeOthers, total: registration + services + ferry + nightStudy + incomeOthers },
        otherRevenue: { uniformProfit, otherIncome, total: uniformProfit + otherIncome },
        office,
        kitchen,
        payroll,
        hrPayroll: {
          fullTimeBonus: hrBonus,
          fullTimeFund: hrFund,
          bankInterest: hrBankInterest,
          other: hrOther,
          total: totalHrLiabilities
        },
        customAccounts
      }
    };
  } catch (err: any) {
    console.error("Error in getFinancialReportData:", err);
    return { success: false, message: "ဘဏ္ဍာရေး အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
