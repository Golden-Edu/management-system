// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - DOUBLE-ENTRY JOURNAL & TRIAL BALANCE ENGINE (V2.4 PRO)
 * Matches `0002_hardening_and_journal.sql` (`journal_entries` + `journal_lines`).
 * File: supabase/functions/api/modules/journal.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  normalizeFyStr,
  parseAccountingNum,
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
    await txOrDb`DELETE FROM journal_entries WHERE source_uniqueid = ${cleanUid}`;
  } else if (typeof txOrDb.prepare === "function") {
    await txOrDb.prepare(`DELETE FROM journal_entries WHERE source_uniqueid = ?`).bind(cleanUid).run();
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
      coaId?: number;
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
  const description = String(entry.narration || "").trim();
  const createdBy = String(entry.createdBy || "System").trim();
  const sourceBook = String(entry.sourceBook || "General").trim();

  await deleteJournalEntryBySourceUid(txOrDb, cleanUid);

  const compactDate = entryDate.replace(/-/g, "");
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  const entryNo = `JV-${compactDate}-${rand}`;

  const isRawTx = typeof txOrDb.unsafe === "function";
  let journalEntryId = 0;

  if (isRawTx) {
    const hdr = await txOrDb`
      INSERT INTO journal_entries (
        entry_no, entry_date, fy, source_book, source_uniqueid, description, status, created_by, created_at
      ) VALUES (
        ${entryNo}, ${entryDate}, ${fy}, ${sourceBook}, ${cleanUid}, ${description}, 'POSTED', ${createdBy}, NOW()
      )
      RETURNING id
    `;
    journalEntryId = Number(hdr[0]?.id || 0);
  } else {
    const hdrRes = await txOrDb.prepare(`
      INSERT INTO journal_entries (
        entry_no, entry_date, fy, source_book, source_uniqueid, description, status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'POSTED', ?, NOW())
      RETURNING id
    `).bind(entryNo, entryDate, fy, sourceBook, cleanUid, description, createdBy).first();
    journalEntryId = Number(hdrRes?.id || 0);
  }

  if (!journalEntryId) return;

  let lineNo = 1;
  for (const l of lines) {
    const d = Math.max(0, safeNum(l.debit));
    const c = Math.max(0, safeNum(l.credit));
    if (d === 0 && c === 0) continue;

    const coaId = parseInt(l.coaId || 0, 10) || 0;
    const accCode = String(l.accountCode || "").trim();
    const accType = String(l.accountType || "EXPENSE").toUpperCase().trim();
    const memo = String(l.accountName || "General").trim();

    if (isRawTx) {
      await txOrDb`
        INSERT INTO journal_lines (
          journal_entry_id, line_no, coa_id, account_code, account_type, debit, credit, memo
        ) VALUES (
          ${journalEntryId}, ${lineNo++}, ${coaId}, ${accCode}, ${accType}, ${d}, ${c}, ${memo}
        )
      `;
    } else {
      await txOrDb.prepare(`
        INSERT INTO journal_lines (
          journal_entry_id, line_no, coa_id, account_code, account_type, debit, credit, memo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(journalEntryId, lineNo++, coaId, accCode, accType, d, c, memo).run();
    }
  }
}

export async function getTrialBalanceData(db: any, body: any = {}) {
  try {
    const targetFy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();

    const countRow = await db.prepare(
      `SELECT COUNT(id) as c FROM journal_entries WHERE fy = ? AND status = 'POSTED'`
    ).bind(targetFy).first();
    const journalCount = parseInt(countRow?.c || 0, 10);

    if (journalCount === 0) {
      await syncJournalFromMainBooks(db, targetFy);
    }

    const where: string[] = [`je.fy = ?`, `je.status = 'POSTED'`];
    const params: any[] = [targetFy];

    if (dateFrom) { where.push(`je.entry_date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`je.entry_date <= ?`); params.push(dateTo); }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const rowsRes = await db.prepare(`
      SELECT
        COALESCE(NULLIF(c.account_code, ''), NULLIF(jl.account_code, ''), '9999') as account_code,
        COALESCE(NULLIF(c.sub_category, ''), NULLIF(jl.memo, ''), 'General Ledger') as account_name,
        COALESCE(NULLIF(c.account_type, ''), NULLIF(jl.account_type, ''), 'EXPENSE') as account_type,
        COALESCE(NULLIF(c.report_group, ''), 'Operating') as report_group,
        ROUND(COALESCE(SUM(jl.debit), 0)::numeric, 2) as total_debit,
        ROUND(COALESCE(SUM(jl.credit), 0)::numeric, 2) as total_credit
      FROM journal_lines jl
      INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
      LEFT JOIN coa_accounts c ON (
        (jl.coa_id > 0 AND c.id = jl.coa_id)
        OR (jl.coa_id = 0 AND jl.account_code <> '' AND c.account_code = jl.account_code)
      )
      ${whereSql}
      GROUP BY
        COALESCE(NULLIF(c.account_code, ''), NULLIF(jl.account_code, ''), '9999'),
        COALESCE(NULLIF(c.sub_category, ''), NULLIF(jl.memo, ''), 'General Ledger'),
        COALESCE(NULLIF(c.account_type, ''), NULLIF(jl.account_type, ''), 'EXPENSE'),
        COALESCE(NULLIF(c.report_group, ''), 'Operating')
      ORDER BY account_code ASC, account_name ASC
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
        isBalanced: diff < 0.01
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function syncJournalFromMainBooks(db: any, targetFy: string) {
  try {
    const fy = normalizeFyStr(targetFy || getCurrentAcademicYear());
    const sql = getSqlClient();

    const count = await sql.begin(async (tx: any) => {
      await tx`DELETE FROM journal_entries WHERE fy = ${fy}`;

      let entriesCount = 0;

      const insertPair = async (hdr: {
        entryNo: string;
        entryDate: string;
        sourceBook: string;
        sourceUid: string;
        desc: string;
        createdBy: string;
        lines: Array<{ coaId: number; code: string; type: string; debit: number; credit: number; memo: string }>;
      }) => {
        const resHdr = await tx`
          INSERT INTO journal_entries (
            entry_no, entry_date, fy, source_book, source_uniqueid, description, status, created_by, created_at
          ) VALUES (
            ${hdr.entryNo}, ${hdr.entryDate}, ${fy}, ${hdr.sourceBook}, ${hdr.sourceUid}, ${hdr.desc}, 'POSTED', ${hdr.createdBy}, NOW()
          )
          ON CONFLICT (source_uniqueid) DO NOTHING
          RETURNING id
        `;
        const jeId = Number(resHdr[0]?.id || 0);
        if (!jeId) return;

        let lineNo = 1;
        for (const l of hdr.lines) {
          await tx`
            INSERT INTO journal_lines (
              journal_entry_id, line_no, coa_id, account_code, account_type, debit, credit, memo
            ) VALUES (
              ${jeId}, ${lineNo++}, ${l.coaId || 0}, ${l.code}, ${l.type}, ${l.debit}, ${l.credit}, ${l.memo}
            )
          `;
        }
        entriesCount++;
      };

      // 1. Main Income Book (CREDIT = Revenue Inflow, DEBIT = Refund Outflow)
      const incomeRows = await tx`
        SELECT date, category, sub_category, method, debit, credit, coa_id, account_code, account_type, uniqueid, created_by, remark
        FROM income WHERE fy = ${fy}
      `;
      for (const r of incomeRows) {
        const creditAmt = parseFloat(r.credit || 0);
        const debitAmt = parseFloat(r.debit || 0);
        if (creditAmt <= 0 && debitAmt <= 0) continue;

        const isBank = String(r.method || "").toLowerCase().includes("bank");
        const assetCode = isBank ? "1010" : "1000";
        const assetName = isBank ? "Main Bank Balance" : "Main Cash Balance";
        const revName = r.sub_category || r.category || "Tuition & Fees";
        const revCode = r.account_code || "4101";
        const coaId = parseInt(r.coa_id || 0, 10) || 0;
        const docNo = `JV-INC-${String(r.date).replace(/-/g, "")}-${entriesCount + 1}`;
        const uid = String(r.uniqueid || docNo);

        if (creditAmt > 0) {
          await insertPair({
            entryNo: docNo,
            entryDate: r.date,
            sourceBook: "Main Income Book",
            sourceUid: uid,
            desc: r.remark || "Tuition Fee Income",
            createdBy: r.created_by || "System",
            lines: [
              { coaId: 0, code: assetCode, type: "ASSET", debit: creditAmt, credit: 0, memo: assetName },
              { coaId, code: revCode, type: "REVENUE", debit: 0, credit: creditAmt, memo: revName }
            ]
          });
        } else {
          await insertPair({
            entryNo: docNo,
            entryDate: r.date,
            sourceBook: "Main Income Book",
            sourceUid: uid,
            desc: r.remark || "Tuition Refund",
            createdBy: r.created_by || "System",
            lines: [
              { coaId, code: "5701", type: "EXPENSE", debit: debitAmt, credit: 0, memo: `${revName} Refund` },
              { coaId: 0, code: assetCode, type: "ASSET", debit: 0, credit: debitAmt, memo: assetName }
            ]
          });
        }
      }

      // 2. Expense Books (Office, Kitchen, Payroll) — CREDIT = Expense Outflow, DEBIT = Inflow/Refund
      const expBooks = [
        { table: "office", name: "Office Exp Book", codePrefix: "OFF", assetCode: "1003", assetName: "Office Exp Book Cash" },
        { table: "kitchen", name: "Kitchen Exp Book", codePrefix: "KIT", assetCode: "1004", assetName: "Kitchen Exp Book Cash" },
        { table: "payroll", name: "HR Payroll Exp Book", codePrefix: "SAL", assetCode: "1005", assetName: "HR Payroll Book Cash" }
      ];

      for (const eb of expBooks) {
        const rows = await tx`
          SELECT date, category, sub_category, method, debit, credit, coa_id, account_code, account_type, uniqueid, created_by, description
          FROM ${tx(eb.table)} WHERE fy = ${fy}
        `;
        for (const r of rows) {
          const debitAmt = parseFloat(r.debit || 0);
          const creditAmt = parseFloat(r.credit || 0);
          if (debitAmt <= 0 && creditAmt <= 0) continue;

          const catLower = String(r.category || "").trim().toLowerCase();
          if (catLower === "transfer") continue;

          const isBank = String(r.method || "").toLowerCase().includes("bank");
          const assetCode = isBank ? "1010" : "1000";
          const assetName = isBank ? "Main Bank Balance" : "Main Cash Balance";
          const expName = r.sub_category && r.sub_category.toLowerCase() !== "general"
            ? `${r.category} — ${r.sub_category}`
            : (r.category || eb.name);
          const expCode = r.account_code || "5301";
          const expType = r.account_type || "EXPENSE";
          const coaId = parseInt(r.coa_id || 0, 10) || 0;
          const docNo = `JV-${eb.codePrefix}-${String(r.date).replace(/-/g, "")}-${entriesCount + 1}`;
          const uid = String(r.uniqueid || docNo);

          if (creditAmt > 0) {
            await insertPair({
              entryNo: docNo,
              entryDate: r.date,
              sourceBook: eb.name,
              sourceUid: uid,
              desc: r.description || "Operating Expense",
              createdBy: r.created_by || "System",
              lines: [
                { coaId, code: expCode, type: expType, debit: creditAmt, credit: 0, memo: expName },
                { coaId: 0, code: assetCode, type: "ASSET", debit: 0, credit: creditAmt, memo: assetName }
              ]
            });
          } else if (debitAmt > 0) {
            await insertPair({
              entryNo: docNo,
              entryDate: r.date,
              sourceBook: eb.name,
              sourceUid: uid,
              desc: r.description || "Book Receipt / Refund",
              createdBy: r.created_by || "System",
              lines: [
                { coaId: 0, code: assetCode, type: "ASSET", debit: debitAmt, credit: 0, memo: assetName },
                { coaId, code: expCode, type: expType, debit: 0, credit: debitAmt, memo: expName }
              ]
            });
          }
        }
      }

      // 3. Main Bank & Cash Books (Direct non-transfer entries)
      const mainBooks = [
        { table: "bank", name: "Main Bank Book", codePrefix: "BNK", assetCode: "1010", assetName: "Main Bank Balance" },
        { table: "cash", name: "Main Cash Book", codePrefix: "CAH", assetCode: "1000", assetName: "Main Cash Balance" }
      ];
      for (const mb of mainBooks) {
        const rows = await tx`
          SELECT date, category, sub_category, debit, credit, coa_id, account_code, account_type, uniqueid, created_by, description
          FROM ${tx(mb.table)} WHERE fy = ${fy}
        `;
        for (const r of rows) {
          const catLower = String(r.category || "").trim().toLowerCase();
          if (["transfer", "student income", "student refund"].includes(catLower)) continue;

          const debitAmt = parseFloat(r.debit || 0);
          const creditAmt = parseFloat(r.credit || 0);
          if (debitAmt <= 0 && creditAmt <= 0) continue;

          const accName = r.sub_category && r.sub_category.toLowerCase() !== "general"
            ? `${r.category} — ${r.sub_category}`
            : (r.category || mb.name);
          const accCode = r.account_code || "4301";
          const accType = r.account_type || (debitAmt > 0 ? "REVENUE" : "EXPENSE");
          const coaId = parseInt(r.coa_id || 0, 10) || 0;
          const docNo = `JV-${mb.codePrefix}-${String(r.date).replace(/-/g, "")}-${entriesCount + 1}`;
          const uid = String(r.uniqueid || docNo);

          if (debitAmt > 0) {
            await insertPair({
              entryNo: docNo,
              entryDate: r.date,
              sourceBook: mb.name,
              sourceUid: uid,
              desc: r.description || "Direct Inflow",
              createdBy: r.created_by || "System",
              lines: [
                { coaId: 0, code: mb.assetCode, type: "ASSET", debit: debitAmt, credit: 0, memo: mb.assetName },
                { coaId, code: accCode, type: accType, debit: 0, credit: debitAmt, memo: accName }
              ]
            });
          } else {
            await insertPair({
              entryNo: docNo,
              entryDate: r.date,
              sourceBook: mb.name,
              sourceUid: uid,
              desc: r.description || "Direct Outflow",
              createdBy: r.created_by || "System",
              lines: [
                { coaId, code: accCode, type: accType, debit: creditAmt, credit: 0, memo: accName },
                { coaId: 0, code: mb.assetCode, type: "ASSET", debit: 0, credit: creditAmt, memo: mb.assetName }
              ]
            });
          }
        }
      }

      return entriesCount;
    });

    return {
      success: true,
      entriesSynced: count,
      message: `FY (${fy}) အတွက် Double-Entry Journal မှတ်တမ်းပေါင်း (${count}) ခု အောင်မြင်စွာ Reconcile လုပ်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
