// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SETTINGS, POSTGRES QUOTA MONITOR & SUMMARY REBUILD (V2.0)
 * File: supabase/functions/api/modules/settings.ts
 */

import {
  getCurrentAcademicYear,
  normalizeFyClean,
  recalculateLedgerBalances
} from "../core/utils.ts";

export * from "./settings-backup.ts";

async function safeSumBal(db: any, tableName: string, activeFyFilter: any = null): Promise<number> {
  try {
    let query = `SELECT COALESCE(SUM(debit - credit), 0) as bal FROM ${tableName}`;
    const params: any[] = [];
    if (activeFyFilter) {
      const fyClean = normalizeFyClean(activeFyFilter);
      query += ` WHERE fy = ?`;
      params.push(`FY ${fyClean}`);
    }
    const res = await db.prepare(query).bind(...params).first("bal");
    return parseFloat(res || 0);
  } catch (e) {
    return 0;
  }
}

async function safeCountTable(db: any, tbl: string): Promise<number> {
  try {
    const res = await db.prepare(`SELECT COUNT(*) as cnt FROM ${tbl}`).first();
    const val = res ? (res.cnt !== undefined ? res.cnt : Object.values(res)[0]) : 0;
    return parseInt(String(val || 0), 10);
  } catch (e) {
    return 0;
  }
}

async function getAvailableFysFromDb(db: any): Promise<string[]> {
  const now = new Date(Date.now() + 6.5 * 3600 * 1000);
  let y = now.getFullYear();
  if (now.getMonth() < 2) y -= 1;

  const fys = new Set([
    `${y - 2}-${y - 1}`,
    `${y - 1}-${y}`,
    `${y}-${y + 1}`,
    `${y + 1}-${y + 2}`
  ]);

  try {
    const [metaRes, stuRes] = await db.batch([
      db.prepare(`SELECT DISTINCT fy FROM ledger_meta_stats WHERE fy IS NOT NULL AND fy != ''`),
      db.prepare(`SELECT DISTINCT fy FROM student WHERE fy IS NOT NULL AND fy != ''`)
    ]);
    const addRows = (rows: any[]) => {
      (rows || []).forEach((r: any) => {
        if (r.fy) {
          const cleanFy = String(r.fy).trim().replace(/^FY\s*/i, "");
          if (cleanFy) fys.add(cleanFy);
        }
      });
    };
    addRows(metaRes?.results);
    addRows(stuRes?.results);

    if ((metaRes?.results || []).length > 0) {
      return Array.from(fys).sort().reverse();
    }
  } catch (e) { }

  const tables = ["bank", "cash", "office", "kitchen", "payroll", "income", "student", "student_money"];
  await Promise.all(tables.map(async (tbl) => {
    try {
      const res = await db.prepare(`SELECT DISTINCT fy FROM ${tbl} WHERE fy IS NOT NULL AND fy != ''`).all();
      (res?.results || []).forEach((r: any) => {
        if (r.fy) {
          const cleanFy = String(r.fy).trim().replace(/^FY\s*/i, "");
          if (cleanFy) fys.add(cleanFy);
        }
      });
    } catch (e) { }
  }));
  return Array.from(fys).sort().reverse();
}

export async function getPgDatabaseUsage(db: any) {
  try {
    let exactBytes = 0;
    try {
      const sizeRes = await db.prepare(`SELECT pg_database_size(current_database())::BIGINT AS db_bytes`).first();
      exactBytes = Number(sizeRes?.db_bytes || 0);
    } catch (e) { }

    const tablesTracked = [
      { name: "Income Book", key: "income" },
      { name: "Cashier Cash Book", key: "ca_cash" },
      { name: "Main Cash Book", key: "cash" },
      { name: "Office Expense", key: "office" },
      { name: "Student Directory", key: "student" },
      { name: "Cashier Bank Book", key: "ca_bank" },
      { name: "Cashier Office Book", key: "ca_office" },
      { name: "Kitchen Expense", key: "kitchen" },
      { name: "Main Bank Book", key: "bank" },
      { name: "HR Payroll Book", key: "payroll" },
      { name: "Cashier Kitchen Book", key: "ca_kitchen" },
      { name: "Promotion List", key: "promotion" },
      { name: "Full-Time Staff", key: "staff_fulltime" },
      { name: "Part-Time Staff", key: "staff_parttime" },
      { name: "Uniform Ledger", key: "uniform_ledger" },
      { name: "Cashier Payroll Book", key: "ca_payroll" },
      { name: "Student Money Ledger", key: "student_money" },
      { name: "Chart of Accounts (COA)", key: "coa_accounts" },
      { name: "Salary Grade Matrix", key: "salary_grade_matrix" },
      { name: "User Accounts", key: "users" },
      { name: "Login Security Logs", key: "login_attempts" }
    ];

    const metaCountsMap = new Map<string, number>();
    try {
      const metaRes = await db.prepare(`
        SELECT table_name, COALESCE(SUM(total_rows), 0) as cnt
        FROM ledger_meta_stats
        WHERE table_name NOT LIKE '%:%'
        GROUP BY table_name
      `).all();
      (metaRes?.results || []).forEach((r: any) => {
        if (r.table_name) metaCountsMap.set(r.table_name, parseInt(r.cnt || 0, 10));
      });
    } catch (e) { }

    const counts = await Promise.all(
      tablesTracked.map((t) => metaCountsMap.has(t.key) ? Promise.resolve(metaCountsMap.get(t.key)!) : safeCountTable(db, t.key))
    );

    let totalRows = 0;
    const tableBreakdown = tablesTracked.map((t, idx) => {
      const rowCount = counts[idx] || 0;
      totalRows += rowCount;
      return { tableName: t.name, tableKey: t.key, rowCount };
    });

    tableBreakdown.sort((a, b) => b.rowCount - a.rowCount);

    const sizeKB = Number((exactBytes / 1024).toFixed(2));
    const sizeMB = Number((exactBytes / (1024 * 1024)).toFixed(2));
    const MAX_STORAGE_MB = 500; // Supabase Free Tier 500 MB Database Limit
    const MAX_STORAGE_GB = 0.5;
    const usagePercent = Number(((sizeMB / MAX_STORAGE_MB) * 100).toFixed(2));

    let healthStatus = "HEALTHY";
    let statusMessage = "Supabase Free Plan (500 MB) သတ်မှတ်ချက်အတွင်း လုံလောက်စွာ သုံးစွဲနိုင်သော အခြေအနေ ဖြစ်ပါသည်။";

    if (usagePercent >= 90) {
      healthStatus = "CRITICAL";
      statusMessage = "⚠️ သတိပေးချက်: Database သိုလှောင်မှု ၉၀% ကျော်လွန်နေပါပြီ။ Supabase Pro Plan သို့ Upgrade ပြုလုပ်ရန် စဉ်းစားပါ။";
    } else if (usagePercent >= 75) {
      healthStatus = "WARNING";
      statusMessage = "သတိပေးချက်: Database သိုလှောင်မှု ၇၅% ကျော်လွန်လာပါပြီ။";
    }

    return {
      engine: "Supabase PostgreSQL",
      storage: { usedBytes: exactBytes, usedKB: sizeKB, usedMB: sizeMB, maxMB: MAX_STORAGE_MB, maxGB: MAX_STORAGE_GB, usagePercentage: usagePercent },
      records: { totalRows, totalTables: tablesTracked.length, breakdown: tableBreakdown },
      health: { status: healthStatus, message: statusMessage, isFreePlan: true }
    };
  } catch (err: any) {
    console.error("Error in getPgDatabaseUsage:", err);
    return {
      engine: "Supabase PostgreSQL",
      storage: { usedMB: 0, maxMB: 500, usagePercentage: 0 },
      records: { totalRows: 0, totalTables: 21, breakdown: [] },
      health: { status: "UNKNOWN", message: "Usage data unavailable" }
    };
  }
}

export async function getSettingsData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyClean(body.fy || getCurrentAcademicYear());
    const fyPrefixed = `FY ${activeFy}`;

    let bAcc = 0, cAcc = 0, oAcc = 0, kAcc = 0, pAcc = 0;
    let bCas = 0, cCas = 0, oCas = 0, kCas = 0, pCas = 0;
    let usedMeta = false;

    try {
      const [metaCheckRes, metaBalRes] = await db.batch([
        db.prepare(`SELECT 1 as ok FROM ledger_meta_stats WHERE table_name IN ('bank', 'cash', 'office', 'kitchen', 'payroll') LIMIT 1`),
        db.prepare(`
          SELECT table_name, total_debit, total_credit
          FROM ledger_meta_stats
          WHERE fy = ? AND table_name IN (
            'bank', 'cash', 'office', 'kitchen', 'payroll',
            'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll'
          )
        `).bind(fyPrefixed)
      ]);

      if (metaCheckRes?.results?.[0]?.ok) {
        usedMeta = true;
        const map = new Map((metaBalRes?.results || []).map((r: any) => [
          r.table_name,
          Math.round((parseFloat(r.total_debit || 0) - parseFloat(r.total_credit || 0)) * 100) / 100
        ]));
        bAcc = Number(map.get("bank") || 0);
        cAcc = Number(map.get("cash") || 0);
        oAcc = Number(map.get("office") || 0);
        kAcc = Number(map.get("kitchen") || 0);
        pAcc = Number(map.get("payroll") || 0);
        bCas = Number(map.get("ca_bank") || 0);
        cCas = Number(map.get("ca_cash") || 0);
        oCas = Number(map.get("ca_office") || 0);
        kCas = Number(map.get("ca_kitchen") || 0);
        pCas = Number(map.get("ca_payroll") || 0);
      }
    } catch (e) { }

    if (!usedMeta) {
      [bAcc, cAcc, oAcc, kAcc, pAcc, bCas, cCas, oCas, kCas, pCas] = await Promise.all([
        safeSumBal(db, "bank", activeFy),
        safeSumBal(db, "cash", activeFy),
        safeSumBal(db, "office", activeFy),
        safeSumBal(db, "kitchen", activeFy),
        safeSumBal(db, "payroll", activeFy),
        safeSumBal(db, "ca_bank", activeFy),
        safeSumBal(db, "ca_cash", activeFy),
        safeSumBal(db, "ca_office", activeFy),
        safeSumBal(db, "ca_kitchen", activeFy),
        safeSumBal(db, "ca_payroll", activeFy)
      ]);
    }

    const dataRows = [
      ["Bank Book", bAcc, bCas, bAcc - bCas],
      ["Cash Book", cAcc, cCas, cAcc - cCas],
      ["Office Book", oAcc, oCas, oAcc - oCas],
      ["Kitchen Book", kAcc, kCas, kAcc - kCas],
      ["HR Payroll Book", pAcc, pCas, pAcc - pCas]
    ];

    const totAcc = bAcc + cAcc + oAcc + kAcc + pAcc;
    const totCas = bCas + cCas + oCas + kCas + pCas;
    const totalRow = ["Total", totAcc, totCas, totAcc - totCas];

    const [availableFys, dbUsage] = await Promise.all([
      getAvailableFysFromDb(db),
      getPgDatabaseUsage(db)
    ]);

    return {
      success: true,
      balancesControl: { data: dataRows, total: totalRow },
      availableFys,
      d1Usage: dbUsage,
      dbUsage
    };
  } catch (err: any) {
    console.error("Error in getSettingsData:", err);
    return { success: false, message: "Settings Data ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

const COA_SUMMARY_BOOK_CODE_MAP: Record<string, string> = {
  bank: "BANK",
  cash: "CASH",
  office: "OFFICE",
  kitchen: "KITCHEN",
  payroll: "PAYROLL",
  income: "INCOME"
};

const STANDARD_META_TABLES = [
  "income", "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"
];

export async function rebuildSummaryTables(db: any, tablesToRebuild: string[] = []) {
  const uniqueTables = Array.from(new Set(tablesToRebuild));
  const stmts: any[] = [];

  for (const tbl of uniqueTables) {
    if (STANDARD_META_TABLES.includes(tbl)) {
      const lastBalExpr = (tbl === "income")
        ? "0"
        : `COALESCE((SELECT t2.balances FROM ${tbl} t2 WHERE t2.fy = t1.fy ORDER BY t2.no DESC, t2.id DESC LIMIT 1), 0)`;

      stmts.push(
        db.prepare(`DELETE FROM ledger_meta_stats WHERE table_name = ?`).bind(tbl),
        db.prepare(`
          INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, last_balance, max_no, updated_at)
          SELECT ?, t1.fy, COUNT(t1.id),
                 ROUND(COALESCE(SUM(t1.debit), 0)::numeric, 2),
                 ROUND(COALESCE(SUM(t1.credit), 0)::numeric, 2),
                 ${lastBalExpr},
                 COALESCE(MAX(t1.no), 0),
                 NOW()
          FROM ${tbl} t1
          GROUP BY t1.fy
        `).bind(tbl)
      );

      const bookCode = COA_SUMMARY_BOOK_CODE_MAP[tbl];
      if (bookCode) {
        stmts.push(
          db.prepare(`DELETE FROM daily_coa_summary WHERE book_code = ?`).bind(bookCode),
          db.prepare(`
            INSERT INTO daily_coa_summary (date, fy, book_code, coa_id, tx_count, total_debit, total_credit, updated_at)
            SELECT date, fy, ?, COALESCE(coa_id, 0), COUNT(id),
                   ROUND(COALESCE(SUM(debit), 0)::numeric, 2),
                   ROUND(COALESCE(SUM(credit), 0)::numeric, 2),
                   NOW()
            FROM ${tbl}
            GROUP BY date, fy, COALESCE(coa_id, 0)
          `).bind(bookCode)
        );
      }
    } else if (tbl === "student_money") {
      stmts.push(
        db.prepare(`DELETE FROM ledger_meta_stats WHERE table_name = 'student_money'`),
        db.prepare(`
          INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, last_balance, max_no, updated_at)
          SELECT
            'student_money',
            fy,
            COUNT(id),
            ROUND(COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN debit ELSE 0 END), 0)::numeric, 2),
            ROUND(COALESCE(SUM(CASE WHEN COALESCE(student_id, 0) > 0 THEN credit ELSE 0 END), 0)::numeric, 2),
            0,
            COALESCE(MAX(no), 0),
            NOW()
          FROM student_money
          GROUP BY fy
        `),
        db.prepare(`DELETE FROM student_wallet_balances`),
        db.prepare(`
          INSERT INTO student_wallet_balances (
            fy, student_id, fyid, fyid_name, class, total_deposit, total_withdraw, net_balance, tx_count, updated_at
          )
          SELECT
            fy,
            student_id,
            COALESCE(MAX(NULLIF(fyid, '')), ''),
            COALESCE(MAX(NULLIF(fyid_name, '')), ''),
            COALESCE(MAX(NULLIF(class, '')), ''),
            ROUND(COALESCE(SUM(debit), 0)::numeric, 2),
            ROUND(COALESCE(SUM(credit), 0)::numeric, 2),
            ROUND(COALESCE(SUM(debit - credit), 0)::numeric, 2),
            COUNT(id),
            NOW()
          FROM student_money
          WHERE student_id > 0
          GROUP BY fy, student_id
        `)
      );
    } else if (tbl === "pm_cashier_book") {
      stmts.push(
        db.prepare(`DELETE FROM ledger_meta_stats WHERE table_name = 'pm_cashier_book' OR table_name LIKE 'pm_cashier_book:%'`),
        db.prepare(`
          INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, last_balance, max_no, updated_at)
          SELECT 'pm_cashier_book', t1.fy, COUNT(t1.id),
                 ROUND(COALESCE(SUM(t1.debit), 0)::numeric, 2),
                 ROUND(COALESCE(SUM(t1.credit), 0)::numeric, 2),
                 COALESCE((SELECT t2.balances FROM pm_cashier_book t2 WHERE t2.fy = t1.fy ORDER BY t2.no DESC, t2.id DESC LIMIT 1), 0),
                 COALESCE(MAX(t1.no), 0),
                 NOW()
          FROM pm_cashier_book t1
          GROUP BY t1.fy
        `),
        db.prepare(`
          INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, last_balance, max_no, updated_at)
          SELECT 'pm_cashier_book:' || COALESCE(responsibility_person, ''), fy, COUNT(id),
                 ROUND(COALESCE(SUM(debit), 0)::numeric, 2),
                 ROUND(COALESCE(SUM(credit), 0)::numeric, 2),
                 0,
                 COALESCE(MAX(no), 0),
                 NOW()
          FROM pm_cashier_book
          GROUP BY fy, COALESCE(responsibility_person, '')
        `)
      );
    }
  }

  if (stmts.length > 0) {
    try {
      await db.batch(stmts);
    } catch (e: any) {
      console.warn("[Summary Rebuild Warning]:", e.message);
    }
  }
}

export async function recalculateBalances(db: any, body: any = {}) {
  const rawBook = body.bookName || body.tableName || body.book || "";
  const targetFy = body.fy ? String(body.fy).trim().replace(/^FY\s*/i, "") : null;
  const fromDate = body.fromDate ? String(body.fromDate).trim() : null;
  const isExplicitAll = Boolean(body.confirmAll === true || body.all === true || body.action === "recalculateAllBalances" || (!rawBook && Object.keys(body).length <= 2));

  const tableMap: Record<string, string> = {
    "bank": "bank", "main bank book": "bank",
    "cash": "cash", "main cash book": "cash",
    "office": "office", "office exp book": "office",
    "kitchen": "kitchen", "kitchen exp book": "kitchen",
    "payroll": "payroll", "hr payroll exp book": "payroll",
    "student_money": "student_money", "student money ledger": "student_money",
    "canteen_book": "canteen_book", "canteen book": "canteen_book",
    "pm_cashier_book": "pm_cashier_book", "pm cashier book": "pm_cashier_book",
    "pos_cash_book": "pos_cash_book", "pos cash book": "pos_cash_book",
    "income": "income", "main income book": "income",
    "ca_bank": "ca_bank", "cabank": "ca_bank",
    "ca_cash": "ca_cash", "cacash": "ca_cash",
    "ca_office": "ca_office", "caoffice": "ca_office",
    "ca_kitchen": "ca_kitchen", "cakitchen": "ca_kitchen",
    "ca_payroll": "ca_payroll", "capayroll": "ca_payroll"
  };

  let targetTables: string[] = [];
  if (rawBook && tableMap[rawBook.toLowerCase().trim()]) {
    targetTables = [tableMap[rawBook.toLowerCase().trim()]];
  } else if (isExplicitAll) {
    targetTables = [
      "bank", "cash", "office", "kitchen", "payroll",
      "student_money", "canteen_book", "pm_cashier_book", "pos_cash_book",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"
    ];
  } else {
    return { success: false, message: "Target table name is required for recalculation." };
  }

  const updatedTables: string[] = [];
  for (const tbl of targetTables) {
    await recalculateLedgerBalances(db, tbl, targetFy, fromDate, { forceFullHeal: !fromDate });
    updatedTables.push(tbl);
  }

  const summaryTargets = isExplicitAll ? [...updatedTables, "income"] : updatedTables;
  await rebuildSummaryTables(db, summaryTargets);

  return {
    success: true,
    message: `စာရင်းအုပ် (${updatedTables.length}) ခု၏ Running Balances နှင့် Summary Stats များကို အောင်မြင်စွာ ပြန်လည်ညှိယူပြီးပါပြီ။`,
    updatedTables
  };
}
