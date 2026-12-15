// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - DOUBLE-ENTRY JOURNAL & TRIAL BALANCE ENGINE (V2.2)
 * File: supabase/functions/api/modules/journal.ts
 */

import {
  getMyanmarDateString,
  normalizeFyStr,
  getCurrentAcademicYear,
  generateAtomicDocNo,
  parseAccountingNum
} from "../core/utils.ts";

const LIQUID_BOOK_ACCOUNTS: Record<string, { code: string; name: string; type: string }> = {
  BANK:    { code: "1001", name: "Main Bank Book",   type: "ASSET" },
  CASH:    { code: "1002", name: "Main Cash Book",   type: "ASSET" },
  OFFICE:  { code: "1003", name: "Office Exp Book",  type: "ASSET" },
  KITCHEN: { code: "1004", name: "Kitchen Exp Book", type: "ASSET" },
  PAYROLL: { code: "1005", name: "HR Payroll Book",  type: "ASSET" }
};

function round2(n: any): number {
  return Math.round((parseFloat(n || 0) || 0) * 100) / 100;
}

function isMissingJournalTable(err: any): boolean {
  const msg = String(err?.message || "");
  return msg.includes("journal_entries") || msg.includes("journal_lines");
}

export function buildDoubleEntryLinesForBookRow(bookCode: string, row: any) {
  const upperBook = String(bookCode || "").trim().toUpperCase();
  const debit = round2(parseAccountingNum(row.debit));
  const credit = round2(parseAccountingNum(row.credit));
  const coaId = parseInt(row.coa_id || 0, 10) || 0;
  const uid = String(row.uniqueid || "").trim();

  if (debit <= 0 && credit <= 0) return [];

  if (upperBook === "INCOME") {
    // Student Income Book: credit = Tuition Revenue received; debit = Refund issued
    const clearingCode = debit > 0 && credit === 0 ? "9003" : "9002";
    const accCode = String(row.account_code || "").trim() || "4100";
    const accType = String(row.account_type || "REVENUE").trim().toUpperCase();
    const desc = String(row.fyid_name || row.remark || row.sub_category || "Tuition Income").trim();

    if (credit > 0 && debit === 0) {
      return [
        { coaId: 0, accountCode: clearingCode, accountType: "TRANSFER", debit: credit, credit: 0, memo: desc },
        { coaId, accountCode: accCode, accountType: accType, debit: 0, credit: credit, memo: desc }
      ];
    }
    if (debit > 0 && credit === 0) {
      return [
        { coaId, accountCode: accCode, accountType: accType, debit: debit, credit: 0, memo: desc },
        { coaId: 0, accountCode: clearingCode, accountType: "TRANSFER", debit: 0, credit: debit, memo: desc }
      ];
    }
    const net = round2(credit - debit);
    if (net > 0) {
      return [
        { coaId: 0, accountCode: "9002", accountType: "TRANSFER", debit: net, credit: 0, memo: desc },
        { coaId, accountCode: accCode, accountType: accType, debit: 0, credit: net, memo: desc }
      ];
    }
    if (net < 0) {
      const absNet = Math.abs(net);
      return [
        { coaId, accountCode: accCode, accountType: accType, debit: absNet, credit: 0, memo: desc },
        { coaId: 0, accountCode: "9003", accountType: "TRANSFER", debit: 0, credit: absNet, memo: desc }
      ];
    }
    return [];
  }

  const liquid = LIQUID_BOOK_ACCOUNTS[upperBook];
  if (!liquid) return [];

  let accCode = String(row.account_code || "").trim();
  let accType = String(row.account_type || "").trim().toUpperCase();

  if (!accCode) {
    if (uid.startsWith("TRANS_")) { accCode = "9001"; accType = "TRANSFER"; }
    else if (uid.startsWith("DAILY_INC_") || uid.startsWith("INCMAIN_") && !uid.startsWith("INCMAIN_REFUND_")) { accCode = "9002"; accType = "TRANSFER"; }
    else if (uid.startsWith("INCMAIN_REFUND_")) { accCode = "9003"; accType = "TRANSFER"; }
    else if (uid.startsWith("UNIPROFIT_")) { accCode = "4201"; accType = "REVENUE"; }
    else { accCode = credit > debit ? "5603" : "4303"; accType = credit > debit ? "EXPENSE" : "REVENUE"; }
  }
  if (!accType) accType = credit > debit ? "EXPENSE" : "REVENUE";

  const desc = String(row.description || row.category || upperBook).trim();

  if (debit > 0 && credit === 0) {
    return [
      { coaId: 0, accountCode: liquid.code, accountType: liquid.type, debit: debit, credit: 0, memo: desc },
      { coaId, accountCode: accCode, accountType: accType, debit: 0, credit: debit, memo: desc }
    ];
  }
  if (credit > 0 && debit === 0) {
    return [
      { coaId, accountCode: accCode, accountType: accType, debit: credit, credit: 0, memo: desc },
      { coaId: 0, accountCode: liquid.code, accountType: liquid.type, debit: 0, credit: credit, memo: desc }
    ];
  }

  const net = round2(debit - credit);
  if (net > 0) {
    return [
      { coaId: 0, accountCode: liquid.code, accountType: liquid.type, debit: net, credit: 0, memo: desc },
      { coaId, accountCode: accCode, accountType: accType, debit: 0, credit: net, memo: desc }
    ];
  }
  if (net < 0) {
    const absNet = Math.abs(net);
    return [
      { coaId, accountCode: accCode, accountType: accType, debit: absNet, credit: 0, memo: desc },
      { coaId: 0, accountCode: liquid.code, accountType: liquid.type, debit: 0, credit: absNet, memo: desc }
    ];
  }
  return [];
}

export function assertBalancedLines(lines: any[]) {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error("Double-entry journal requires at least 2 balanced lines.");
  }
  let sumD = 0;
  let sumC = 0;
  for (const l of lines) {
    const d = round2(l.debit);
    const c = round2(l.credit);
    if (d < 0 || c < 0) throw new Error("Journal line amounts cannot be negative.");
    if (d > 0 && c > 0) throw new Error("A single journal line cannot have both Debit and Credit.");
    sumD = round2(sumD + d);
    sumC = round2(sumC + c);
  }
  if (Math.abs(sumD - sumC) >= 0.01) {
    throw new Error(`Unbalanced Journal Entry! Total Debit (${sumD}) != Total Credit (${sumC}).`);
  }
}

export async function postBalancedJournalEntry(db: any, input: any) {
  try {
    const lines = Array.isArray(input.lines) ? input.lines : [];
    if (lines.length === 0) return { success: true, skipped: true };

    assertBalancedLines(lines);

    const entryDate = getMyanmarDateString(input.entryDate || input.date);
    const fy = normalizeFyStr(input.fy, entryDate);
    const sourceBook = String(input.sourceBook || "GENERAL").toUpperCase();
    const sourceUniqueId = String(input.sourceUniqueId || "").trim();
    const description = String(input.description || "").slice(0, 500);
    const createdBy = String(input.createdBy || "System");

    if (!sourceUniqueId) throw new Error("sourceUniqueId is required for journal posting.");

    const existing = await db.prepare(
      `SELECT id, entry_no FROM journal_entries WHERE source_uniqueid = ? LIMIT 1`
    ).bind(sourceUniqueId).first();

    let entryId = existing?.id || null;
    let entryNo = existing?.entry_no || "";

    if (existing) {
      await db.batch([
        db.prepare(`
          UPDATE journal_entries
          SET entry_date = ?, fy = ?, source_book = ?, description = ?, status = 'POSTED'
          WHERE id = ?
        `).bind(entryDate, fy, sourceBook, description, existing.id),
        db.prepare(`DELETE FROM journal_lines WHERE journal_entry_id = ?`).bind(existing.id)
      ]);
    } else {
      entryNo = await generateAtomicDocNo(db, "JRN", entryDate, "journal_entries", "entry_no", 4);
      const ins = await db.prepare(`
        INSERT INTO journal_entries (entry_no, entry_date, fy, source_book, source_uniqueid, description, status, created_by)
        VALUES (?, ?, ?, ?, ?, ?, 'POSTED', ?)
        RETURNING id
      `).bind(entryNo, entryDate, fy, sourceBook, sourceUniqueId, description, createdBy).run();
      entryId = ins?.meta?.last_row_id || ins?.results?.[0]?.id;
    }

    if (entryId) {
      const lineStmts = lines.map((l: any, idx: number) =>
        db.prepare(`
          INSERT INTO journal_lines (journal_entry_id, line_no, coa_id, account_code, account_type, debit, credit, memo)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          entryId,
          idx + 1,
          parseInt(l.coaId || 0, 10) || 0,
          String(l.accountCode || ""),
          String(l.accountType || "EXPENSE"),
          round2(l.debit),
          round2(l.credit),
          String(l.memo || "").slice(0, 300)
        )
      );
      await db.batch(lineStmts);
    }

    return { success: true, entryId, entryNo };
  } catch (err: any) {
    if (isMissingJournalTable(err)) {
      return { success: true, skipped: true };
    }
    throw err;
  }
}

export async function deleteJournalEntryBySourceUid(db: any, sourceUniqueId: string) {
  if (!sourceUniqueId) return;
  try {
    await db.prepare(`DELETE FROM journal_entries WHERE source_uniqueid = ?`).bind(sourceUniqueId).run();
  } catch (err: any) {
    if (!isMissingJournalTable(err)) {
      console.warn("[Journal Delete Warning]:", err.message);
    }
  }
}

export async function syncJournalFromMainBooks(db: any, targetFy: any = null) {
  const isAll = !targetFy || String(targetFy).toLowerCase() === "all";
  const normFy = isAll ? null : normalizeFyStr(targetFy);

  const books = [
    { table: "bank",    code: "BANK",    descCol: "description" },
    { table: "cash",    code: "CASH",    descCol: "description" },
    { table: "office",  code: "OFFICE",  descCol: "description" },
    { table: "kitchen", code: "KITCHEN", descCol: "description" },
    { table: "payroll", code: "PAYROLL", descCol: "description" },
    { table: "income",  code: "INCOME",  descCol: "fyid_name" }
  ];

  let syncedCount = 0;

  if (normFy) {
    await db.prepare(`DELETE FROM journal_entries WHERE fy = ?`).bind(normFy).run();
  } else {
    await db.prepare(`DELETE FROM journal_entries`).run();
  }

  let seqCounter = 0;
  for (const b of books) {
    const whereSql = normFy ? `WHERE fy = ?` : "";
    const params = normFy ? [normFy] : [];
    const res = await db.prepare(`
      SELECT id, date, fy, debit, credit, coa_id, account_code, account_type, uniqueid,
             ${b.descCol} as desc_text, category, sub_category
      FROM ${b.table}
      ${whereSql}
      ORDER BY date ASC, id ASC
    `).bind(...params).all();

    const rows = res?.results || [];
    for (let i = 0; i < rows.length; i += 80) {
      const chunk = rows.slice(i, i + 80);
      const stmts: any[] = [];

      for (const r of chunk) {
        const lines = buildDoubleEntryLinesForBookRow(b.code, {
          ...r,
          description: r.desc_text
        });
        if (lines.length < 2) continue;

        assertBalancedLines(lines);
        seqCounter += 1;
        const srcUid = r.uniqueid ? `${b.code}:${r.uniqueid}` : `${b.code}:ROW_${r.id}`;
        const entryDate = getMyanmarDateString(r.date);
        const rowFy = normalizeFyStr(r.fy || getCurrentAcademicYear());
        const entryNo = `JRN-${entryDate.replace(/-/g, "")}-${String(seqCounter).padStart(5, "0")}`;
        const desc = String(r.desc_text || r.category || b.code).slice(0, 300);

        stmts.push(
          db.prepare(`
            WITH hdr AS (
              INSERT INTO journal_entries (entry_no, entry_date, fy, source_book, source_uniqueid, description, status, created_by)
              VALUES (?, ?, ?, ?, ?, ?, 'POSTED', 'JournalSync')
              ON CONFLICT (source_uniqueid) DO UPDATE SET
                entry_date = EXCLUDED.entry_date,
                fy = EXCLUDED.fy,
                description = EXCLUDED.description
              RETURNING id
            )
            INSERT INTO journal_lines (journal_entry_id, line_no, coa_id, account_code, account_type, debit, credit, memo)
            SELECT hdr.id, v.line_no, v.coa_id, v.account_code, v.account_type, v.debit, v.credit, v.memo
            FROM hdr
            CROSS JOIN (
              VALUES
                (1, ?::int, ?, ?, ?::numeric, ?::numeric, ?),
                (2, ?::int, ?, ?, ?::numeric, ?::numeric, ?)
            ) AS v(line_no, coa_id, account_code, account_type, debit, credit, memo)
          `).bind(
            entryNo, entryDate, rowFy, b.code, srcUid, desc,
            lines[0].coaId, lines[0].accountCode, lines[0].accountType, round2(lines[0].debit), round2(lines[0].credit), String(lines[0].memo || "").slice(0, 200),
            lines[1].coaId, lines[1].accountCode, lines[1].accountType, round2(lines[1].debit), round2(lines[1].credit), String(lines[1].memo || "").slice(0, 200)
          )
        );
        syncedCount++;
      }

      if (stmts.length > 0) {
        await db.batch(stmts);
      }
    }
  }

  return { success: true, syncedCount };
}

export async function getTrialBalanceData(db: any, body: any = {}) {
  try {
    const rawFy = String(body.fy || "").trim();
    const isAllFy = rawFy.toLowerCase() === "all";
    const activeFy = isAllFy ? "all" : normalizeFyStr(rawFy || `FY ${getCurrentAcademicYear()}`);
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const forceResync = Boolean(body.resync === true || body.forceResync === true);

    if (forceResync) {
      await syncJournalFromMainBooks(db, isAllFy ? "all" : activeFy);
    } else {
      const cntRow = await db.prepare(
        isAllFy
          ? `SELECT COUNT(id) as cnt FROM journal_entries`
          : `SELECT COUNT(id) as cnt FROM journal_entries WHERE fy = ?`
      ).bind(...(isAllFy ? [] : [activeFy])).first();

      if (!cntRow || Number(cntRow.cnt || 0) === 0) {
        await syncJournalFromMainBooks(db, isAllFy ? "all" : activeFy);
      }
    }

    const where: string[] = [`je.status = 'POSTED'`];
    const params: any[] = [];
    if (!isAllFy) { where.push(`je.fy = ?`); params.push(activeFy); }
    if (dateFrom) { where.push(`je.entry_date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`je.entry_date <= ?`); params.push(dateTo); }

    const res = await db.prepare(`
      SELECT
        jl.account_code as "accountCode",
        MAX(jl.account_type) as "accountType",
        COALESCE(MAX(c.category), '') as category,
        COALESCE(MAX(c.sub_category), '') as "subCategory",
        ROUND(COALESCE(SUM(jl.debit), 0)::numeric, 2) as "totalDebit",
        ROUND(COALESCE(SUM(jl.credit), 0)::numeric, 2) as "totalCredit"
      FROM journal_lines jl
      INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
      LEFT JOIN coa_accounts c ON c.account_code = jl.account_code
      WHERE ${where.join(" AND ")}
      GROUP BY jl.account_code
      ORDER BY jl.account_code ASC
    `).bind(...params).all();

    const accounts = (res?.results || []).map((r: any) => {
      const deb = round2(r.totalDebit);
      const cred = round2(r.totalCredit);
      const net = round2(deb - cred);
      const liquidMeta = Object.values(LIQUID_BOOK_ACCOUNTS).find((l) => l.code === r.accountCode);
      return {
        accountCode: r.accountCode,
        accountType: r.accountType,
        category: r.category || (liquidMeta ? "Liquid Balances" : "System Clearing"),
        subCategory: r.subCategory || (liquidMeta ? liquidMeta.name : r.accountCode),
        totalDebit: deb,
        totalCredit: cred,
        netDebit: net > 0 ? net : 0,
        netCredit: net < 0 ? Math.abs(net) : 0
      };
    });

    let totalDebit = 0;
    let totalCredit = 0;
    let totalNetDebit = 0;
    let totalNetCredit = 0;
    let clearingVariance = 0;

    for (const a of accounts) {
      totalDebit = round2(totalDebit + a.totalDebit);
      totalCredit = round2(totalCredit + a.totalCredit);
      totalNetDebit = round2(totalNetDebit + a.netDebit);
      totalNetCredit = round2(totalNetCredit + a.netCredit);
      if (["9001", "9002", "9003"].includes(a.accountCode)) {
        clearingVariance = round2(clearingVariance + (a.totalDebit - a.totalCredit));
      }
    }

    const difference = round2(totalDebit - totalCredit);
    return {
      success: true,
      data: {
        fy: activeFy,
        dateRange: { dateFrom, dateTo },
        accounts,
        totals: {
          totalDebit,
          totalCredit,
          totalNetDebit,
          totalNetCredit,
          difference,
          clearingVariance,
          isBalanced: Math.abs(difference) < 0.01,
          isClearingZero: Math.abs(clearingVariance) < 0.01
        }
      }
    };
  } catch (err: any) {
    if (isMissingJournalTable(err)) {
      return {
        success: false,
        message: "Journal tables (0002_hardening_and_journal.sql) ကို Database တွင် Run ရန် လိုအပ်နေပါသေးသည်။"
      };
    }
    console.error("Error in getTrialBalanceData:", err);
    return { success: false, message: "Trial Balance တွက်ချက်ရာတွင် အမှားဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
