// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SYSTEM BACKUP, CHUNKED EXPORT & RESTORE ENGINE (V2.3 HARDENED)
 * File: supabase/functions/api/modules/settings-backup.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import { getCurrentAcademicYear, getMyanmarDateString } from "../core/utils.ts";
import { recalculateBalances } from "./settings.ts";

const SYSTEM_ALL_TABLES = [
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "income", "student_money", "pm_cashier_book", "canteen_book", "pos_cash_book",
  "student", "promotion", "uniform_ledger", "staff_fulltime", "staff_parttime",
  "salary_grade_matrix", "coa_accounts", "pos_items_master", "pos_purchases",
  "pos_sales_orders", "pos_waste_records", "pos_surplus_records",
  "canteen_settlements", "canteen_day_closures", "pos_suppliers", "pos_settings",
  "app_role_permissions", "doc_sequences"
];

function sanitizeRowForExport(row: any) {
  if (!row || typeof row !== "object") return row;
  const out = { ...row };
  // Never export sensitive user password hashes in routine data dumps
  if ("password_hash" in out) delete out.password_hash;
  return out;
}

export async function exportFullSystemBackup(db: any, body: any = {}, session: any = null) {
  try {
    const backupTimestamp = new Date().toISOString();
    const backupMetadata = {
      system: "Golden ERP Supabase",
      version: "2.3-hardened",
      timestamp: backupTimestamp,
      exportedBy: session?.name || session?.username || "Admin",
      tablesCount: SYSTEM_ALL_TABLES.length
    };

    const sql = getSqlClient();
    const tablesData: Record<string, any[]> = {};
    let grandTotalRows = 0;

    // 🛡️ OOM DEFENSE: Table-by-Table Keyset Chunk Fetching
    for (const tableName of SYSTEM_ALL_TABLES) {
      const rows: any[] = [];
      let lastId = 0;
      const CHUNK_SIZE = 1000;

      while (true) {
        let chunk: any[] = [];
        try {
          chunk = await sql`
            SELECT * FROM ${sql(tableName)}
            WHERE id > ${lastId}
            ORDER BY id ASC
            LIMIT ${CHUNK_SIZE}
          `;
        } catch (e: any) {
          // If table has no numeric id primary key, fallback to simple limit query
          try {
            chunk = await sql`SELECT * FROM ${sql(tableName)} LIMIT 5000`;
          } catch (e2) {
            chunk = [];
          }
          rows.push(...chunk.map(sanitizeRowForExport));
          break;
        }

        if (!chunk || chunk.length === 0) break;

        for (const r of chunk) {
          rows.push(sanitizeRowForExport(r));
        }

        lastId = Number(chunk[chunk.length - 1].id || 0);
        if (chunk.length < CHUNK_SIZE) break;
      }

      tablesData[tableName] = rows;
      grandTotalRows += rows.length;
    }

    return {
      success: true,
      metadata: { ...backupMetadata, totalRecords: grandTotalRows },
      tables: tablesData
    };
  } catch (err: any) {
    console.error("[Backup Engine Error]:", err);
    return { success: false, message: "Backup ထုတ်ယူရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function exportBackupPackage(db: any, body: any = {}, session: any = null) {
  return exportFullSystemBackup(db, body, session);
}

export async function restoreSystemBackup(db: any, session: any, body: any = {}) {
  try {
    const backupPayload = body.backupData || body;
    const tablesData = backupPayload.tables;

    if (!tablesData || typeof tablesData !== "object") {
      return { success: false, message: "မှန်ကန်သော Backup Data Format မဟုတ်ပါ။" };
    }

    const sql = getSqlClient();
    let totalRestoredRecords = 0;

    await sql.begin(async (tx: any) => {
      for (const [tableName, rows] of Object.entries(tablesData)) {
        if (!SYSTEM_ALL_TABLES.includes(tableName) || !Array.isArray(rows) || rows.length === 0) {
          continue;
        }

        // Clean existing records before restoring table
        await tx`TRUNCATE TABLE ${tx(tableName)} RESTART IDENTITY CASCADE`;

        // Batch insert in chunks of 100
        const CHUNK_SIZE = 100;
        for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
          const chunk = rows.slice(i, i + CHUNK_SIZE);
          for (const item of chunk) {
            const clean = { ...item };
            delete clean.id; // Allow postgres identity to assign clean sequential IDs
            await tx`INSERT INTO ${tx(tableName)} ${tx(clean)}`;
            totalRestoredRecords++;
          }
        }
      }
    });

    // 🛡️ POST-RESTORE SEQUENCE RE-SEEDING & LEDGER BALANCES HEALING
    try {
      await db.prepare(`SELECT public.fn_resync_doc_sequences()`).first();
    } catch (seqErr: any) {
      console.warn("[Restore] fn_resync_doc_sequences:", seqErr.message);
    }

    await recalculateBalances(db, { fy: null });

    return {
      success: true,
      restoredRecords: totalRestoredRecords,
      message: `Database အား အောင်မြင်စွာ Restore ပြုလုပ်ပြီးပါပြီ။ (စုစုပေါင်းမှတ်တမ်း: ${totalRestoredRecords})`
    };
  } catch (err: any) {
    console.error("[Restore Error]:", err);
    return { success: false, message: "Restore လုပ်ဆောင်ရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function exportGroupDataByFy(db: any, body: any = {}, session: any = null) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const group = String(body.group || "main").toLowerCase();

    let targetTables: string[] = [];
    if (group === "main") {
      targetTables = ["income", "bank", "cash", "office", "kitchen", "payroll"];
    } else if (group === "cashier") {
      targetTables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll", "pm_cashier_book"];
    } else if (group === "spmms") {
      targetTables = ["student_money", "canteen_book", "pos_cash_book"];
    } else {
      targetTables = ["income", "bank", "cash"];
    }

    const data: Record<string, any[]> = {};
    for (const tbl of targetTables) {
      const res = await db.prepare(`SELECT * FROM ${tbl} WHERE fy = ? ORDER BY id ASC`).bind(fy).all();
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
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const emailTo = envObj.BACKUP_EMAIL || "goldeneduprivateschool@gmail.com";
    const apiKey = envObj.RESEND_API_KEY;

    if (!apiKey) {
      return { success: false, message: "RESEND_API_KEY မသတ်မှတ်ရသေးသဖြင့် အီးမေးလ် ပေးပို့၍ မရပါ။" };
    }

    const backupData = await exportGroupDataByFy(db, { fy, group: body.group || "main" }, session);
    const jsonStr = JSON.stringify(backupData, null, 2);
    const base64Content = btoa(unescape(encodeURIComponent(jsonStr)));

    const todayStr = getMyanmarDateString();
    const filename = `Golden_ERP_Backup_${fy}_${todayStr}.json`;

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: "Golden ERP Backup <onboarding@resend.dev>",
        to: [emailTo],
        subject: `[Daily Backup] Golden ERP - ${fy} (${todayStr})`,
        text: `Golden ERP စနစ်၏ (${fy}) ဘဏ္ဍာရေးနှစ် အချက်အလက် Backup အား ပူးတွဲဖိုင်အဖြစ် ပေးပို့ထားပါသည်။`,
        attachments: [
          {
            filename,
            content: base64Content
          }
        ]
      })
    });

    if (!resendRes.ok) {
      const errText = await resendRes.text();
      throw new Error(`Resend API Error: ${errText}`);
    }

    return {
      success: true,
      message: `Backup ဖိုင်အား (${emailTo}) သို့ အောင်မြင်စွာ ပေးပို့ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function runDailyMidnightBackup(db: any, body: any = {}, envObj: any = {}) {
  try {
    const currentFy = getCurrentAcademicYear();

    // 1. Dispatch Email Backup if Resend API key is configured
    if (envObj.RESEND_API_KEY) {
      await sendGroupEmailBackupByFy(db, null, { fy: currentFy, group: "main" }, envObj);
    }

    // 2. 🛡️ CLEANUP EXPIRED LOGINS & AUDIT LOGS OVER 180 DAYS
    try {
      await db.prepare(`SELECT public.fn_cleanup_security_logs(180)`).first();
    } catch (e) { }

    return {
      success: true,
      timestamp: new Date().toISOString(),
      message: "Daily Midnight Backup & Security Log Cleanup ပြီးဆုံးပါပြီ။"
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
