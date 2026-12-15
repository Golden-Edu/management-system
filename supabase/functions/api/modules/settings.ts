// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SYSTEM SETTINGS, SUPABASE 500MB MONITOR & HEALTH (V2.1)
 * File: supabase/functions/api/modules/settings.ts
 */

import {
  normalizeFyClean,
  recalculateLedgerBalances
} from "../core/utils.ts";

export * from "./settings-backup.ts";

async function safeCountTable(db: any, tbl: string): Promise<number | null> {
  // This helper is retained for callers that need an exact count. Errors are
  // represented as unknown, never silently converted into a valid zero.
  try {
    const res = await db.prepare(`SELECT COUNT(*) as cnt FROM ${tbl}`).first();
    if (!res || res.cnt === undefined || res.cnt === null) return null;
    const value = Number(res.cnt);
    return Number.isFinite(value) ? value : null;
  } catch (e) {
    console.warn(`Unable to count table ${tbl}:`, e);
    return null;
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

  // Do not fan out across every ledger table during Settings initialization.
  // The current and adjacent fiscal years above remain available if metadata is
  // temporarily unavailable; the next successful metadata refresh fills history.
  return Array.from(fys).sort().reverse();
}

/**
 * Supabase Free Plan (500 MB Postgres Limit) Real-time Monitor & Billing Status
 */
export async function getPgDatabaseUsage(db: any) {
  try {
    let exactBytes = 0;
    let sizeAvailable = false;
    try {
      const sizeRes = await db.prepare(`SELECT pg_database_size(current_database())::BIGINT AS db_bytes`).first();
      if (sizeRes?.db_bytes !== undefined && sizeRes?.db_bytes !== null) {
        exactBytes = Number(sizeRes.db_bytes);
        sizeAvailable = Number.isFinite(exactBytes);
      }
    } catch (e) {
      console.warn("Database size query unavailable:", e);
    }

    const tablesTracked = [
      { name: "Income Book", key: "income" },
      { name: "Main Cash Book", key: "cash" },
      { name: "Main Bank Book", key: "bank" },
      { name: "Office Expense", key: "office" },
      { name: "Kitchen Expense", key: "kitchen" },
      { name: "HR Payroll Book", key: "payroll" },
      { name: "Student Directory", key: "student" },
      { name: "Student Money Ledger", key: "student_money" },
      { name: "Cashier Cash Book", key: "ca_cash" },
      { name: "Cashier Bank Book", key: "ca_bank" },
      { name: "Cashier Office Book", key: "ca_office" },
      { name: "Cashier Kitchen Book", key: "ca_kitchen" },
      { name: "Cashier Payroll Book", key: "ca_payroll" },
      { name: "Promotion List", key: "promotion" },
      { name: "Uniform Ledger", key: "uniform_ledger" },
      { name: "Full-Time Staff", key: "staff_fulltime" },
      { name: "Part-Time Staff", key: "staff_parttime" },
      { name: "Chart of Accounts (COA)", key: "coa_accounts" },
      { name: "Role Page Permissions", key: "app_role_permissions" },
      { name: "Salary Grade Matrix", key: "salary_grade_matrix" },
      { name: "User Accounts", key: "users" },
      { name: "Login Security Logs", key: "login_attempts" }
    ];

    const metaCountsMap = new Map<string, number>();
    let countsAvailable = false;
    try {
      const metaRes = await db.prepare(`
        SELECT table_name, COALESCE(SUM(total_rows), 0) as cnt
        FROM ledger_meta_stats
        WHERE table_name NOT LIKE '%:%'
        GROUP BY table_name
      `).all();
      countsAvailable = true;
      (metaRes?.results || []).forEach((r: any) => {
        if (r.table_name) metaCountsMap.set(r.table_name, Number(r.cnt || 0));
      });
    } catch (e) {
      console.warn("Database row-count metadata unavailable:", e);
    }

    // PostgreSQL catalog estimates are intentionally used instead of 22 COUNT(*)
    // scans. They are fast and suitable for a health dashboard, not accounting.
    if (!countsAvailable) {
      try {
        const estimateRows = await db.prepare(`
          SELECT relname AS table_name, GREATEST(n_live_tup, 0)::BIGINT AS cnt
          FROM pg_stat_user_tables
        `).all();
        countsAvailable = true;
        (estimateRows?.results || []).forEach((r: any) => {
          if (r.table_name) metaCountsMap.set(r.table_name, Number(r.cnt || 0));
        });
      } catch (e) {
        console.warn("PostgreSQL row estimates unavailable:", e);
      }
    }

    let totalRows = 0;
    const tableBreakdown = tablesTracked.map((t) => {
      const known = metaCountsMap.has(t.key);
      const rowCount = known ? metaCountsMap.get(t.key)! : null;
      if (rowCount !== null) totalRows += rowCount;
      return { tableName: t.name, tableKey: t.key, rowCount, countStatus: known ? "ESTIMATED_OR_CACHED" : "UNKNOWN" };
    });

    tableBreakdown.sort((a, b) => b.rowCount - a.rowCount);

    const sizeKB = Number((exactBytes / 1024).toFixed(2));
    const sizeMB = Number((exactBytes / (1024 * 1024)).toFixed(2));
    const MAX_STORAGE_MB = 500; // Supabase Free Tier 500 MB Database Cap
    const usagePercent = Number(((sizeMB / MAX_STORAGE_MB) * 100).toFixed(2));

    let healthStatus = sizeAvailable ? "HEALTHY" : "UNKNOWN";
    let statusMessage = sizeAvailable
      ? "Free Plan Safe — Bill ဆောင်ရန် မလိုသေးပါ (ပုံမှန် အသုံးပြုနိုင်ပါသည်)။"
      : "Database size မရရှိသေးပါ။ Health status ကို အတည်မပြုနိုင်ပါ။";
    let statusColor = sizeAvailable ? "text-emerald-400" : "text-slate-400";
    let badgeClass = sizeAvailable
      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
      : "bg-slate-500/15 text-slate-400 border border-slate-500/30";

    if (sizeAvailable && usagePercent >= 85) {
      healthStatus = "CRITICAL";
      statusMessage = "⚠️ Alert: Database သိုလှောင်မှု ၈၅% ကျော်လွန်နေပါပြီ။ Supabase Pro Plan ($25/mo for 8 GB) သို့ ပြောင်းရန် လိုအပ်လာပါပြီ။";
      statusColor = "text-rose-400";
      badgeClass = "bg-rose-500/20 text-rose-400 border border-rose-500/40 animate-pulse";
    } else if (sizeAvailable && usagePercent >= 70) {
      healthStatus = "WARNING";
      statusMessage = "သတိပေးချက်: Database သိုလှောင်မှု ၇၀% ကျော်လွန်လာပါပြီ။ စာရင်းဟောင်းများ Backup ထုတ်ယူရန် စဉ်းစားသင့်ပါသည်။";
      statusColor = "text-amber-400";
      badgeClass = "bg-amber-500/15 text-amber-400 border border-amber-500/30";
    }

    return {
      engine: "Supabase PostgreSQL (Cloud)",
      storage: {
        available: sizeAvailable,
        usedBytes: sizeAvailable ? exactBytes : null,
        usedKB: sizeAvailable ? sizeKB : null,
        usedMB: sizeAvailable ? sizeMB : null,
        maxMB: MAX_STORAGE_MB,
        usagePercentage: sizeAvailable ? usagePercent : null,
        remainingMB: sizeAvailable ? Number(Math.max(0, MAX_STORAGE_MB - sizeMB).toFixed(2)) : null
      },
      records: {
        totalRows,
        totalTables: tablesTracked.length,
        breakdown: tableBreakdown
      },
      health: {
        status: healthStatus,
        message: statusMessage,
        statusColor,
        badgeClass,
        isFreePlan: true,
        billingNote: "Supabase Free Plan includes 500 MB Database, 500,000 monthly Edge Invocations & 5 GB Bandwidth."
      }
    };
  } catch (err: any) {
    console.error("Error in getPgDatabaseUsage:", err);
    return {
      engine: "Supabase PostgreSQL",
      storage: { available: false, usedMB: null, maxMB: 500, usagePercentage: null, remainingMB: null },
      records: { totalRows: null, totalTables: 22, breakdown: [] },
      health: { status: "UNKNOWN", message: "Usage data unavailable; database statistics could not be read.", statusColor: "text-slate-400", isFreePlan: true }
    };
  }
}

export async function getSettingsData(db: any, _body: any = {}) {
  try {
    const [availableFys, dbUsage] = await Promise.all([
      getAvailableFysFromDb(db),
      getPgDatabaseUsage(db)
    ]);

    const adminEmail = Deno.env.get("BACKUP_EMAIL") || "goldeneduprivateschool@gmail.com";

    return {
      success: true,
      availableFys,
      adminEmail,
      dbUsage,
      d1Usage: dbUsage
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
