// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - DOUBLE-ENTRY JOURNAL & TRIAL BALANCE ENGINE (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/modules/journal.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  normalizeFyStr,
  parseAccountingNum,
  generateAtomicDocNo,
  getCurrentAcademicYear
} from "../core/utils.ts";

function safeNum(val: any): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : 0;
}

export async function deleteJournalEntryBySourceUid(txOrDb: any, sourceUid: string) {
  if (!sourceUid) return;
  const cleanUid = String(sourceUid).trim();
  if (typeof txOrDb.unsafe === "function") {
    // raw postgres.js client or transaction
    await txOrDb`DELETE FROM journal_entries WHERE source_uid = ${cleanUid}`;
  } else if (typeof txOrDb.prepare === "function") {
    // wrapped db adapter
    await txOrDb.prepare(`DELETE FROM journal_entries WHERE source_uid = ?`).bind(cleanUid).run();
  }
}

export async function postBalancedJournalEntry(
  txOrDb: any,
  entry: {
    entryDate: string;
    fy: string;
    sourceBook: string;
    sourceUid: string;
    narration?: string;
    createdBy?: string;
    lines: Array<{
      accountCode?: string;
      accountType?: string;
      accountName: string;
      debit: number;
      credit: number;
    }>;
  }
) {
  const cleanUid = String(entry.sourceUid || "").trim();
  if (!cleanUid) return;

  const lines = Array.isArray(entry.lines) ? entry.lines : [];
  if (lines.length === 0) return;

  const entryDate = getMyanmarDateString(entry.entryDate);
  const fy = normalizeFyStr(entry.fy);
  const narration = String(entry.narration || "").trim();
  const createdBy = String(entry.createdBy || "System").trim();
  const sourceBook = String(entry.sourceBook || "General").trim();

  // Delete previous journal lines for this sourceUid to prevent duplicates
  await deleteJournalEntryBySourceUid(txOrDb, cleanUid);

  const isRawTx = typeof txOrDb.unsafe === "function";
  const docSeqHelper = async () => {
    const compactDate = entryDate.replace(/-/g, "");
    const basePrefix = `JV-${compactDate}-`;
    const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `${basePrefix}${rand}`;
  };

  const entryNo = await docSeqHelper();

  for (const l of lines) {
    const d = Math.max(0, safeNum(l.debit));
    const c = Math.max(0, safeNum(l.credit));
    if (d === 0 && c === 0) continue;

    const accCode = String(l.accountCode || "").trim();
    const accType = String(l.accountType || "EXPENSE").toUpperCase().trim();
    const accName = String(l.accountName || "General").trim();

    if (isRawTx) {
      await txOrDb`
        INSERT INTO journal_entries (
          entry_no, entry_date, fy, account_code, account_type, account_name,
          debit, credit, source_book, source_uid, narration, created_by, created_at
        ) VALUES (
          ${entryNo}, ${entryDate}, ${fy}, ${accCode}, ${accType}, ${accName},
          ${d}, ${c}, ${sourceBook}, ${cleanUid}, ${narration}, ${createdBy}, NOW()
        )
      `;
    } else {
      await txOrDb.prepare(`
        INSERT INTO journal_entries (
          entry_no, entry_date, fy, account_code, account_type, account_name,
          debit, credit, source_book, source_uid, narration, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
      `).bind(
        entryNo, entryDate, fy, accCode, accType, accName,
        d, c, sourceBook, cleanUid, narration, createdBy
      ).run();
    }
  }
}

export async function getTrialBalanceData(db: any, body: any = {}) {
  try {
    const targetFy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();

    // 1. Check if journal entries exist for this FY
    const countRow = await db.prepare(
      `SELECT COUNT(id) as c FROM journal_entries WHERE fy = ?`
    ).bind(targetFy).first();
    const journalCount = parseInt(countRow?.c || 0, 10);

    // If no journal entries exist, auto-sync from main books
    if (journalCount === 0) {
      await syncJournalFromMainBooks(db, targetFy);
    }

    // 2. Build where filter
    const where: string[] = [`j.fy = ?`];
    const params: any[] = [targetFy];

    if (dateFrom) { where.push(`j.entry_date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`j.entry_date <= ?`); params.push(dateTo); }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    // 3. Aggregate debit and credit grouped by account code & name
    const rowsRes = await db.prepare(`
      SELECT
        COALESCE(c.account_code, j.account_code, '9999') as account_code,
        COALESCE(c.sub_category, j.account_name, 'General Ledger') as account_name,
        COALESCE(c.account_type, j.account_type, 'EXPENSE') as account_type,
        COALESCE(c.report_group, 'Operating') as report_group,
        ROUND(COALESCE(SUM(j.debit), 0)::numeric, 2) as total_debit,
        ROUND(COALESCE(SUM(j.credit), 0)::numeric, 2) as total_credit
      FROM journal_entries j
      LEFT JOIN coa_accounts c ON (
        (c.account_code = j.account_code AND c.account_code <> '')
        OR LOWER(TRIM(c.sub_category)) = LOWER(TRIM(j.account_name))
      )
      ${whereSql}
      GROUP BY
        COALESCE(c.account_code, j.account_code, '9999'),
        COALESCE(c.sub_category, j.account_name, 'General Ledger'),
        COALESCE(c.account_type, j.account_type, 'EXPENSE'),
        COALESCE(c.report_group, 'Operating')
      ORDER BY account_code ASC
    `).bind(...params).all();

    let grandDebit = 0;
    let grandCredit = 0;
    let grandNetDebit = 0;
    let grandNetCredit = 0;

    const list = (rowsRes.results || []).map((r: any) => {
      const d = parseFloat(r.total_debit || 0);
      const c = parseFloat(r.total_credit || 0);
      grandDebit += d;
      grandCredit += c;

      const net = d - c;
      const netDebit = net > 0 ? net : 0;
      const netCredit = net < 0 ? Math.abs(net) : 0;

      grandNetDebit += netDebit;
      grandNetCredit += netCredit;

      return {
        accountCode: r.account_code,
        accountName: r.account_name,
        accountType: r.account_type,
        reportGroup: r.report_group,
        totalDebit: d,
        totalCredit: c,
        netDebit: Math.round(netDebit * 100) / 100,
        netCredit: Math.round(netCredit * 100) / 100
      };
    });

    const diff = Math.round(Math.abs(grandDebit - grandCredit) * 100) / 100;
    const isBalanced = diff < 0.01;

    return {
      success: true,
      fy: targetFy,
      dateRange: { dateFrom, dateTo },
      data: list,
      totals: {
        totalDebit: Math.round(grandDebit * 100) / 100,
        totalCredit: Math.round(grandCredit * 100) / 100,
        netDebit: Math.round(grandNetDebit * 100) / 100,
        netCredit: Math.round(grandNetCredit * 100) / 100,
        difference: diff,
        isBalanced
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function syncJournalFromMainBooks(db: any, targetFy: string) {
  try {
    const fy = normalizeFyStr(targetFy || getCurrentAcademicYear());
    const cleanFy = fy.replace(/^FY\s*/i, "");

    const sql = getSqlClient();
    const count = await sql.begin(async (tx: any) => {
      // 1. Purge existing journal entries for this FY
      await tx`DELETE FROM journal_entries WHERE fy = ${fy}`;

      let entriesCount = 0;

      // 2. Sync Income Book
      const incomeRows = await tx`
        SELECT date, category, sub_category, method, debit, credit, account_code, account_type, uniqueid, created_by, remark
        FROM income WHERE fy = ${fy}
      `;
      for (const r of incomeRows) {
        const amt = parseFloat(r.credit || r.debit || 0);
        if (amt <= 0) continue;

        const isBank = String(r.method || "").toLowerCase().includes("bank");
        const assetAccount = isBank ? "Bank Current Account" : "Cash on Hand";
        const assetCode = isBank ? "1010" : "1000";
        const revenueName = r.sub_category || r.category || "Tuition & Fees";
        const revCode = r.account_code || "4000";

        const docNo = `JV-INC-${r.date.replace(/-/g, "")}-${entriesCount + 1}`;

        // Debit Asset
        await tx`
          INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
          VALUES (${docNo}, ${r.date}, ${fy}, ${assetCode}, 'ASSET', ${assetAccount}, ${amt}, 0, 'Main Income Book', ${r.uniqueid}, ${r.remark || 'Tuition Fee Income'}, ${r.created_by || 'System'}, NOW())
        `;
        // Credit Revenue
        await tx`
          INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
          VALUES (${docNo}, ${r.date}, ${fy}, ${revCode}, 'REVENUE', ${revenueName}, 0, ${amt}, 'Main Income Book', ${r.uniqueid}, ${r.remark || 'Tuition Fee Income'}, ${r.created_by || 'System'}, NOW())
        `;
        entriesCount++;
      }

      // 3. Sync Expense Books (Office, Kitchen, Payroll)
      const expBooks = [
        { table: "office", name: "Office Exp Book" },
        { table: "kitchen", name: "Kitchen Exp Book" },
        { table: "payroll", name: "HR Payroll Exp Book" }
      ];

      for (const eb of expBooks) {
        const rows = await tx`
          SELECT date, category, sub_category, method, debit, credit, account_code, account_type, uniqueid, created_by, description
          FROM ${tx(eb.table)} WHERE fy = ${fy}
        `;
        for (const r of rows) {
          const debitAmt = parseFloat(r.debit || 0);
          const creditAmt = parseFloat(r.credit || 0);
          const amt = debitAmt > 0 ? debitAmt : creditAmt;
          if (amt <= 0) continue;

          const isBank = String(r.method || "").toLowerCase().includes("bank");
          const assetAccount = isBank ? "Bank Current Account" : "Cash on Hand";
          const assetCode = isBank ? "1010" : "1000";
          const expName = r.sub_category || r.category || eb.name;
          const expCode = r.account_code || "5000";

          const docNo = `JV-${eb.table.toUpperCase().slice(0, 3)}-${r.date.replace(/-/g, "")}-${entriesCount + 1}`;

          if (debitAmt > 0) {
            // Debit Expense, Credit Asset
            await tx`
              INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
              VALUES (${docNo}, ${r.date}, ${fy}, ${expCode}, 'EXPENSE', ${expName}, ${amt}, 0, ${eb.name}, ${r.uniqueid}, ${r.description || 'Operating Expense'}, ${r.created_by || 'System'}, NOW())
            `;
            await tx`
              INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
              VALUES (${docNo}, ${r.date}, ${fy}, ${assetCode}, 'ASSET', ${assetAccount}, 0, ${amt}, ${eb.name}, ${r.uniqueid}, ${r.description || 'Operating Expense'}, ${r.created_by || 'System'}, NOW())
            `;
          } else {
            // Refund / Adjustment: Debit Asset, Credit Expense
            await tx`
              INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
              VALUES (${docNo}, ${r.date}, ${fy}, ${assetCode}, 'ASSET', ${assetAccount}, ${amt}, 0, ${eb.name}, ${r.uniqueid}, ${r.description || 'Expense Refund'}, ${r.created_by || 'System'}, NOW())
            `;
            await tx`
              INSERT INTO journal_entries (entry_no, entry_date, fy, account_code, account_type, account_name, debit, credit, source_book, source_uid, narration, created_by, created_at)
              VALUES (${docNo}, ${r.date}, ${fy}, ${expCode}, 'EXPENSE', ${expName}, 0, ${amt}, ${eb.name}, ${r.uniqueid}, ${r.description || 'Expense Refund'}, ${r.created_by || 'System'}, NOW())
            `;
          }
          entriesCount++;
        }
      }

      return entriesCount;
    });

    return {
      success: true,
      entriesSynced: count,
      message: `FY (${fy}) အတွက် Double-Entry Journal မှတ်တမ်းပေါင်း (${count}) ခု အောင်မြင်စွာ ပြန်လည် Reconcile လုပ်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
