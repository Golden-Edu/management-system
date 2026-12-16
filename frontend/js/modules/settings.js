// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SYSTEM SETTINGS & DATABASE USAGE CONTROLLER (V2.3 HARDENED)
 * File: supabase/functions/api/modules/settings.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getCurrentAcademicYear,
  normalizeFyStr,
  recalculateLedgerBalances
} from "../core/utils.ts";

export * from "./settings-backup.ts";

const MANAGED_LEDGER_TABLES = [
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "student_money", "canteen_book", "pos_cash_book"
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export async function getPgDatabaseUsage(db: any) {
  try {
    const [tablesRes, dbSizeRes] = await Promise.all([
      db.prepare(`
        SELECT
          relname as table_name,
          n_live_tup as row_count,
          pg_total_relation_size(relid) as total_bytes
        FROM pg_stat_user_tables
        ORDER BY pg_total_relation_size(relid) DESC
      `).all(),
      db.prepare(`
        SELECT pg_database_size(current_database()) as db_bytes
      `).first()
    ]);

    const rawRows = tablesRes?.results || [];
    let grandTotalRows = 0;
    let grandTotalBytes = 0;

    const tableStats = rawRows.map((r: any) => {
      const rows = Number(r.row_count || 0);
      const bytes = Number(r.total_bytes || 0);
      grandTotalRows += rows;
      grandTotalBytes += bytes;

      return {
        tableName: r.table_name,
        rowCount: rows,
        totalBytes: bytes,
        sizeFormatted: formatBytes(bytes)
      };
    });

    // 🛡️ NULL-SAFE NUMERIC SORT BUG FIX (Guarantees zero NaN comparison failures)
    tableStats.sort((a, b) => Number(b.rowCount || 0) - Number(a.rowCount || 0));

    const dbTotalBytes = Number(dbSizeRes?.db_bytes || grandTotalBytes);

    return {
      success: true,
      databaseType: "PostgreSQL (Supabase Cloud)",
      totalDatabaseSize: formatBytes(dbTotalBytes),
      totalDatabaseBytes: dbTotalBytes,
      totalTrackedRows: grandTotalRows,
      tableCount: tableStats.length,
      tables: tableStats
    };
  } catch (err: any) {
    console.error("[Settings] DB Usage Error:", err);
    return {
      success: false,
      message: err.message,
      tables: []
    };
  }
}

export async function getSettingsData(db: any, _body: any = {}) {
  try {
    const currentFy = getCurrentAcademicYear();
    const [usageStats, auditCountRow, rolesCountRow] = await Promise.all([
      getPgDatabaseUsage(db),
      db.prepare(`SELECT COUNT(id) as c FROM audit_logs`).first(),
      db.prepare(`SELECT COUNT(id) as c FROM app_role_permissions`).first()
    ]);

    return {
      success: true,
      currentAcademicYear: currentFy,
      systemStatus: "Operational",
      databaseUsage: usageStats,
      auditLogCount: parseInt(auditCountRow?.c || 0, 10),
      configuredRolesCount: parseInt(rolesCountRow?.c || 0, 10),
      serverTimestamp: new Date().toISOString()
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function recalculateBalances(db: any, body: any = {}) {
  try {
    const targetFy = body.fy ? normalizeFyStr(body.fy) : null;
    const cleanFy = targetFy ? targetFy.replace(/^FY\s*/i, "") : null;

    // 1. Force Full Heal across all 13 accounting ledger tables
    for (const tbl of MANAGED_LEDGER_TABLES) {
      try {
        await recalculateLedgerBalances(db, tbl, cleanFy || targetFy, null, { forceFullHeal: true });
      } catch (tblErr: any) {
        console.warn(`[Recalc Warning] Table (${tbl}):`, tblErr.message);
      }
    }

    // 2. Resync PostgreSQL Atomic Document Sequences (`doc_sequences`)
    try {
      await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
    } catch (seqErr: any) {
      console.warn("[Recalc Warning] fn_resync_doc_sequences:", seqErr.message);
    }

    return {
      success: true,
      fy: targetFy || "ALL FISCAL YEARS",
      tablesProcessed: MANAGED_LEDGER_TABLES.length,
      message: `စာအုပ် (${MANAGED_LEDGER_TABLES.length}) အုပ်၏ လက်ကျန်ရှင်းတမ်းများနှင့် နံပါတ်စဉ်များအား အောင်မြင်စွာ ပြန်လည်တွက်ချက်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function importBatchLedgerData(db: any, session: any, body: any = {}) {
  try {
    const tableName = String(body.tableName || body.table || "").trim().toLowerCase();
    const rows = Array.isArray(body.rows) ? body.rows : [];

    if (!tableName || rows.length === 0) {
      return { success: false, message: "Import လုပ်ရန် Table Name နှင့် စာရင်းဒေတာများ မပါဝင်ပါ။" };
    }

    const ALLOWED_IMPORT_TABLES = new Set([
      "bank", "cash", "office", "kitchen", "payroll",
      "student", "promotion", "uniform_ledger", "coa_accounts"
    ]);

    if (!ALLOWED_IMPORT_TABLES.has(tableName)) {
      return { success: false, message: `ဤ Table (${tableName}) အား တိုက်ရိုက် Batch Import လုပ်ခွင့် မပြုပါ။` };
    }

    const sql = getSqlClient();
    let importedCount = 0;

    await sql.begin(async (tx: any) => {
      for (const r of rows) {
        if (!r || typeof r !== "object") continue;
        const uid = r.uniqueid || r.uniqueId || `IMP_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

        // Dynamic key extraction
        const cleanRow: Record<string, any> = { ...r, uniqueid: uid };
        delete cleanRow.id;
        delete cleanRow.uniqueId;

        await tx`INSERT INTO ${tx(tableName)} ${tx(cleanRow)} ON CONFLICT (uniqueid) DO NOTHING`;
        importedCount++;
      }
    });

    // Resync atomic sequences and recalculate balances
    try {
      await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
    } catch (e) { }

    if (MANAGED_LEDGER_TABLES.includes(tableName)) {
      await recalculateLedgerBalances(db, tableName, null, null, { forceFullHeal: true });
    }

    return {
      success: true,
      tableName,
      importedCount,
      message: `Table (${tableName}) အတွင်းသို့ မှတ်တမ်းပေါင်း (${importedCount}) ခု အောင်မြင်စွာ Import သွင်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
