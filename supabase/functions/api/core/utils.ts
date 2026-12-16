// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - BACKEND CORE UTILITIES (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/core/utils.ts
 */

const ALLOWED_SEQ_TABLES = new Set([
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "income", "student_money", "pm_cashier_book", "canteen_book",
  "pos_cash_book", "pos_purchases", "pos_sales_orders",
  "pos_waste_records", "pos_surplus_records", "canteen_settlements",
  "journal_entries", "student", "promotion"
]);

const ALLOWED_RECALC_TABLES = new Set([
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "income", "student_money", "pm_cashier_book", "canteen_book", "pos_cash_book"
]);

function assertAllowedTable(tableName: string, allowedSet: Set<string>): string {
  const clean = String(tableName || "").trim();
  if (!allowedSet.has(clean)) {
    throw new Error(`Invalid ledger table identifier: ${clean}`);
  }
  return clean;
}

function assertSafeColumn(colName: string): string {
  const clean = String(colName || "").trim();
  if (!/^[a-z][a-z0-9_]*$/.test(clean)) {
    throw new Error(`Invalid column identifier: ${clean}`);
  }
  return clean;
}

export function getMyanmarDateString(inputDate: any = null): string {
  if (inputDate && typeof inputDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(inputDate.trim())) {
    return inputDate.trim();
  }
  const d = inputDate ? new Date(inputDate) : new Date();
  const targetMs = isNaN(d.getTime()) ? Date.now() : d.getTime();
  const mmt = new Date(targetMs + 6.5 * 3600 * 1000);
  return mmt.toISOString().slice(0, 10);
}

export function getCurrentAcademicYear(dateInput: any = null): string {
  const mmtDateStr = getMyanmarDateString(dateInput);
  const parts = mmtDateStr.split("-");
  let y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (!y || !m) {
    const fallbackMmt = new Date(Date.now() + 6.5 * 3600 * 1000);
    y = fallbackMmt.getUTCFullYear();
    if (fallbackMmt.getUTCMonth() < 2) y -= 1;
    return `${y}-${y + 1}`;
  }
  // Academic Year starts in March (month 3). Jan (1) and Feb (2) belong to previous FY.
  if (m < 3) {
    y -= 1;
  }
  return `${y}-${y + 1}`;
}

export function calculateAcademicFyFromDate(dateStr: string): string {
  return `FY ${getCurrentAcademicYear(dateStr)}`;
}

export function getMonthYearLabel(dateStr: string): string {
  const cleanDate = getMyanmarDateString(dateStr);
  const parts = cleanDate.split("-");
  if (parts.length !== 3) return "";
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (!y || m < 1 || m > 12) return "";
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${monthNames[m - 1]}-${y}`;
}

export function normalizeFyStr(fy: any, dateInput: any = null): string {
  let s = fy ? String(fy).trim() : `FY ${getCurrentAcademicYear(dateInput)}`;
  if (!s) s = `FY ${getCurrentAcademicYear(dateInput)}`;
  if (!s.toUpperCase().startsWith("FY ")) {
    s = "FY " + s.replace(/^FY\s*/i, "").trim();
  }
  return s;
}

export function normalizeFyClean(fy: any, dateInput: any = null): string {
  let s = fy ? String(fy).trim() : getCurrentAcademicYear(dateInput);
  if (!s) s = getCurrentAcademicYear(dateInput);
  return s.replace(/^FY\s*/i, "").trim();
}

export function getFyShortCode(fyStr: any): string {
  if (fyStr) {
    const clean = String(fyStr).replace(/^FY\s*/i, "").trim();
    const parts = clean.split(/[-/]/);
    if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
      return parts[0].trim().slice(-2) + parts[1].trim().slice(-2);
    }
    if (/^\d{4}$/.test(clean)) return clean;
  }
  const currentFy = getCurrentAcademicYear();
  const p = currentFy.split("-");
  return p[0].slice(-2) + p[1].slice(-2);
}

export function sanitizeFyidStr(fyidStr: any): string {
  const s = String(fyidStr || "").trim();
  if (!s) return s;
  if (s.indexOf(".0") === -1) return s;
  const cleaned = s.replace(/\.0/g, "");
  const parts = cleaned.split("-STU-");
  if (parts.length === 2) {
    const numPart = parseInt(parts[1], 10) || 0;
    return `${parts[0]}-STU-${String(numPart).padStart(4, "0")}`;
  }
  return cleaned;
}

export function parseCleanIntId(val: any): number {
  if (val === undefined || val === null || val === "") return 0;
  if (typeof val === "number") return isNaN(val) ? 0 : Math.trunc(val);
  const n = parseInt(String(val).trim(), 10);
  return isNaN(n) ? 0 : n;
}

export function parseAccountingNum(val: any): number {
  if (val === undefined || val === null || val === "") return 0;
  if (typeof val === "number") {
    return isNaN(val) ? 0 : Math.round((val + Number.EPSILON) * 100) / 100;
  }
  let s = String(val).trim().replace(/,/g, "");
  if (s.startsWith("(") && s.endsWith(")")) {
    s = "-" + s.slice(1, -1).trim();
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : Math.round((n + Number.EPSILON) * 100) / 100;
}

export function autoDetectGender(nameStr: any): string {
  if (!nameStr) return "Male";
  const clean = String(nameStr).trim();

  if (
    clean.startsWith("မောင်") || clean.startsWith("ကို") || clean.startsWith("ဦး") ||
    clean.startsWith("မင်း") || clean.startsWith("စော") || clean.startsWith("ဆရာ") ||
    /^(Mg|Ko|U|Min|Saw|Saya|Mr)\b/i.test(clean)
  ) {
    return "Male";
  }

  if (
    clean.startsWith("မေ") || clean.startsWith("ဒေါ်") || clean.startsWith("နန်း") ||
    clean.startsWith("နော်") || clean.startsWith("ဆရာမ") || clean.startsWith("တီချာ") ||
    clean.startsWith("ခင်") || clean.startsWith("နှင်း") || clean.startsWith("နွယ်") ||
    /^(May|Daw|Nang|Naw|Khin|Hnin|Nwe|Miss|Mrs|Teacher|Sayama)\b/i.test(clean)
  ) {
    return "Female";
  }

  if ((clean.startsWith("မ") && !clean.startsWith("မောင်") && !clean.startsWith("မင်း")) || /^(Ma)\b/i.test(clean)) {
    return "Female";
  }

  return "Male";
}

export function generateUniqueId(prefix = "TX"): string {
  const cleanPrefix = String(prefix || "TX").replace(/[^A-Za-z0-9_]/g, "").toUpperCase();
  const uuid = crypto.randomUUID().replace(/-/g, "").substring(0, 8);
  return `${cleanPrefix}_${Date.now()}_${uuid}`;
}

/**
 * Race-condition-free atomic sequence allocator backed by `doc_sequences`.
 * Falls back cleanly if `doc_sequences` has not yet been migrated.
 */
export async function allocateAtomicSeq(db: any, seqKey: string, getCurrentMaxFn: () => Promise<number>): Promise<number> {
  try {
    const incRow = await db.prepare(`
      UPDATE doc_sequences
      SET last_val = last_val + 1,
          updated_at = NOW()
      WHERE seq_key = ?
      RETURNING last_val
    `).bind(seqKey).first();

    if (incRow && incRow.last_val !== undefined && incRow.last_val !== null) {
      return Number(incRow.last_val);
    }

    const seedMax = Math.max(0, Number(await getCurrentMaxFn()) || 0);
    const seedRow = await db.prepare(`
      INSERT INTO doc_sequences (seq_key, last_val, updated_at)
      VALUES (?, ?, NOW())
      ON CONFLICT (seq_key) DO UPDATE SET
        last_val = GREATEST(doc_sequences.last_val, EXCLUDED.last_val - 1) + 1,
        updated_at = NOW()
      RETURNING last_val
    `).bind(seqKey, seedMax + 1).first();

    if (seedRow && seedRow.last_val !== undefined && seedRow.last_val !== null) {
      return Number(seedRow.last_val);
    }
  } catch (e: any) {
    if (!String(e?.message || "").includes("doc_sequences")) {
      console.warn(`[Sequence Warning] (${seqKey}):`, e.message);
    }
  }

  const fallbackMax = Math.max(0, Number(await getCurrentMaxFn()) || 0);
  return fallbackMax + 1;
}

export async function generateAtomicDocNo(db: any, docPrefix: string, entryDate: string, seedTable: string, seedCol: string, padLen = 4): Promise<string> {
  const safeTable = assertAllowedTable(seedTable, ALLOWED_SEQ_TABLES);
  const safeCol = assertSafeColumn(seedCol);
  const cleanDate = getMyanmarDateString(entryDate);
  const compactDate = cleanDate.replace(/-/g, "");
  const basePrefix = `${docPrefix}-${compactDate}-`;
  const seqKey = `doc:${basePrefix}`;

  const dateCol = safeTable === "journal_entries" ? "entry_date" : "date";

  const nextSeq = await allocateAtomicSeq(db, seqKey, async () => {
    const row = await db.prepare(
      `SELECT ${safeCol} as val FROM ${safeTable}
       WHERE ${dateCol} = ? AND ${safeCol} LIKE ?
       ORDER BY ${safeCol} COLLATE "C" DESC
       LIMIT 1`
    ).bind(cleanDate, `${basePrefix}%`).first();

    if (row && row.val) {
      const suffix = String(row.val).slice(basePrefix.length);
      const parsed = parseInt(suffix, 10);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  });

  return `${basePrefix}${String(nextSeq).padStart(padLen, "0")}`;
}

export async function generateVoucherNo(db: any, tableName: string, prefix: string, entryDate: string): Promise<string> {
  const safeTable = assertAllowedTable(tableName, ALLOWED_SEQ_TABLES);
  const cleanDate = getMyanmarDateString(entryDate);
  const parts = cleanDate.split("-");
  const ddmmyy = `${parts[2]}${parts[1]}${parts[0].slice(-2)}`;
  const basePrefix = `${prefix}-${ddmmyy}-`;
  const seqKey = `vr:${safeTable}:${basePrefix}`;

  const nextSeq = await allocateAtomicSeq(db, seqKey, async () => {
    const lastVrRow = await db.prepare(
      `SELECT vr_no FROM ${safeTable}
       WHERE date = ? AND vr_no LIKE ?
       ORDER BY vr_no COLLATE "C" DESC
       LIMIT 1`
    ).bind(cleanDate, `${basePrefix}%`).first();

    if (lastVrRow && lastVrRow.vr_no) {
      const suffix = String(lastVrRow.vr_no).slice(basePrefix.length);
      const parsed = parseInt(suffix, 10);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  });

  return `${basePrefix}${String(nextSeq).padStart(3, "0")}`;
}

export async function generateFyNo(db: any, tableName: string, fy: string): Promise<number> {
  const safeTable = assertAllowedTable(tableName, ALLOWED_SEQ_TABLES);
  const normFy = normalizeFyStr(fy);
  const cleanFy = normFy.replace(/^FY\s*/i, "");
  const targetFy = (safeTable === "student_money" || safeTable === "student" || safeTable === "promotion")
    ? cleanFy
    : normFy;

  const seqKey = `fy_no:${safeTable}:${targetFy}`;

  return await allocateAtomicSeq(db, seqKey, async () => {
    const lastNoRow = await db.prepare(
      `SELECT no FROM ${safeTable} WHERE fy = ? ORDER BY no DESC LIMIT 1`
    ).bind(targetFy).first();

    const maxNo = lastNoRow && lastNoRow.no ? parseInt(lastNoRow.no, 10) : 0;
    return isNaN(maxNo) ? 0 : maxNo;
  });
}

async function runWithRecalcLock(db: any, lockKey: string, fn: (runner: any) => Promise<void>) {
  if (typeof db?.withTransaction === "function") {
    await db.withTransaction(async (txDb: any) => {
      await txDb.prepare("SELECT pg_advisory_xact_lock(hashtext(?))").bind(lockKey).first();
      await fn(txDb);
    });
  } else {
    await fn(db);
  }
}

export async function recalculateLedgerBalances(db: any, tableName: string, targetFy: any = null, fromDate: any = null, options: any = {}) {
  if (!tableName || !ALLOWED_RECALC_TABLES.has(tableName)) return;
  if (tableName === "income") return;

  const explicitStudentId = (options && options.studentId) ? parseInt(options.studentId, 10) : null;
  const explicitFromNo = (options && options.fromNo) ? parseInt(options.fromNo, 10) : null;
  const forceFullHeal = Boolean(options && options.forceFullHeal);

  const deltaExpr = (tableName === "canteen_book")
    ? "CASE WHEN method = 'Cash' THEN 0 ELSE debit END - credit"
    : "debit - credit";

  try {
    const normFy = targetFy ? normalizeFyStr(targetFy) : null;
    const cleanFy = normFy ? normFy.replace(/^FY\s*/i, "") : null;
    const unifiedFy = (tableName === "student_money") ? cleanFy : normFy;

    const lockScope = (tableName === "student_money" && explicitStudentId && explicitStudentId > 0 && !forceFullHeal)
      ? `recalc:student_money:${unifiedFy || "ALL"}:${explicitStudentId}`
      : `recalc:${tableName}:${unifiedFy || "ALL"}`;

    await runWithRecalcLock(db, lockScope, async (runner: any) => {
      // PATH A: INCREMENTAL FAST-PATH
      if (unifiedFy && (fromDate || explicitFromNo || explicitStudentId) && !forceFullHeal) {
        let startNo: number | null = null;
        if (explicitFromNo && !isNaN(explicitFromNo)) {
          startNo = explicitFromNo;
        } else if (fromDate) {
          const startRow = await runner.prepare(`
            SELECT MIN(no) as "minNo"
            FROM ${tableName}
            WHERE fy = ? AND date >= ?
          `).bind(unifiedFy, fromDate).first();

          startNo = (startRow && startRow.minNo !== null && startRow.minNo !== undefined)
            ? parseInt(startRow.minNo, 10)
            : null;
        }

        if (tableName === "student_money") {
          let affectedStudentIds: number[] = [];
          if (explicitStudentId && explicitStudentId > 0) {
            affectedStudentIds = [explicitStudentId];
          } else if (fromDate) {
            const stuRes = await runner.prepare(`
              SELECT DISTINCT student_id
              FROM student_money
              WHERE fy = ? AND date >= ? AND student_id IS NOT NULL AND student_id > 0
            `).bind(unifiedFy, fromDate).all();

            affectedStudentIds = (stuRes.results || [])
              .map((r: any) => parseInt(r.student_id, 10))
              .filter((id: number) => Number.isInteger(id) && id > 0);
          }

          if (affectedStudentIds.length === 0) return;

          const CHUNK_SIZE = 50;
          for (let i = 0; i < affectedStudentIds.length; i += CHUNK_SIZE) {
            const chunk = affectedStudentIds.slice(i, i + CHUNK_SIZE);
            const placeholders = chunk.map(() => "?").join(", ");

            await runner.prepare(`
              WITH calculated AS (
                SELECT id,
                       SUM(debit - credit) OVER (
                         PARTITION BY student_id
                         ORDER BY no ASC, id ASC
                         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                       ) as calc_bal
                FROM student_money
                WHERE fy = ? AND student_id IN (${placeholders})
              )
              UPDATE student_money
              SET balances = ROUND((calculated.calc_bal)::numeric, 2)
              FROM calculated
              WHERE student_money.id = calculated.id
                AND ROUND((student_money.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
            `).bind(unifiedFy, ...chunk).run();
          }
          return;
        }

        if (!startNo || isNaN(startNo)) return;

        const prevRow = await runner.prepare(`
          SELECT balances
          FROM ${tableName}
          WHERE fy = ? AND no < ?
          ORDER BY no DESC, id DESC
          LIMIT 1
        `).bind(unifiedFy, startNo).first();

        const baseBal = prevRow ? parseFloat(prevRow.balances || 0) : 0;

        await runner.prepare(`
          WITH calculated AS (
            SELECT id,
                   ?::numeric + SUM(${deltaExpr}) OVER (
                         ORDER BY no ASC, id ASC
                         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                       ) as calc_bal
            FROM ${tableName}
            WHERE fy = ? AND no >= ?
          )
          UPDATE ${tableName}
          SET balances = ROUND((calculated.calc_bal)::numeric, 2)
          FROM calculated
          WHERE ${tableName}.id = calculated.id
            AND ROUND((${tableName}.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
        `).bind(baseBal, unifiedFy, startNo).run();

        await syncLedgerMetaLatestStats(runner, tableName, unifiedFy);
        return;
      }

      // PATH B: SINGLE-FY FULL HEAL
      if (unifiedFy) {
        if (tableName === "student_money") {
          await runner.prepare(`
            WITH calculated AS (
              SELECT id,
                     SUM(debit - credit) OVER (
                       PARTITION BY student_id
                       ORDER BY no ASC, id ASC
                       ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                     ) as calc_bal
              FROM student_money
              WHERE fy = ? AND student_id IS NOT NULL AND student_id > 0
            )
            UPDATE student_money
            SET balances = ROUND((calculated.calc_bal)::numeric, 2)
            FROM calculated
            WHERE student_money.id = calculated.id
              AND ROUND((student_money.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
          `).bind(unifiedFy).run();
        } else {
          await runner.prepare(`
            WITH calculated AS (
              SELECT id,
                     SUM(${deltaExpr}) OVER (
                       ORDER BY no ASC, id ASC
                       ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                     ) as calc_bal
              FROM ${tableName}
              WHERE fy = ?
            )
            UPDATE ${tableName}
            SET balances = ROUND((calculated.calc_bal)::numeric, 2)
            FROM calculated
            WHERE ${tableName}.id = calculated.id
              AND ROUND((${tableName}.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
          `).bind(unifiedFy).run();

          await syncLedgerMetaLatestStats(runner, tableName, unifiedFy);
        }
        return;
      }

      // PATH C: ALL-FY GLOBAL FULL HEAL
      if (tableName === "student_money") {
        await runner.prepare(`
          WITH calculated AS (
            SELECT id,
                   SUM(debit - credit) OVER (
                     PARTITION BY fy, student_id
                     ORDER BY no ASC, id ASC
                     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                   ) as calc_bal
            FROM student_money
            WHERE student_id IS NOT NULL AND student_id > 0
          )
          UPDATE student_money
          SET balances = ROUND((calculated.calc_bal)::numeric, 2)
          FROM calculated
          WHERE student_money.id = calculated.id
            AND ROUND((student_money.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
        `).run();
      } else {
        await runner.prepare(`
          WITH calculated AS (
            SELECT id,
                   SUM(${deltaExpr}) OVER (
                     PARTITION BY fy
                     ORDER BY no ASC, id ASC
                     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                   ) as calc_bal
            FROM ${tableName}
          )
          UPDATE ${tableName}
          SET balances = ROUND((calculated.calc_bal)::numeric, 2)
          FROM calculated
          WHERE ${tableName}.id = calculated.id
            AND ROUND((${tableName}.balances)::numeric, 2) IS DISTINCT FROM ROUND((calculated.calc_bal)::numeric, 2)
        `).run();
      }
    });
  } catch (e: any) {
    console.warn(`[Utils] Running Balance Recalculation Warning (${tableName}):`, e.message);
  }
}

async function syncLedgerMetaLatestStats(db: any, tableName: string, fy: string) {
  try {
    const lastRow = await db.prepare(`
      SELECT balances, no
      FROM ${tableName}
      WHERE fy = ?
      ORDER BY no DESC, id DESC
      LIMIT 1
    `).bind(fy).first();

    if (lastRow) {
      await db.prepare(`
        UPDATE ledger_meta_stats
        SET last_balance = ROUND(?::numeric, 2),
            max_no = GREATEST(COALESCE(max_no, 0), ?),
            updated_at = NOW()
        WHERE table_name = ? AND fy = ?
      `).bind(
        parseFloat(lastRow.balances || 0),
        parseInt(lastRow.no || 0, 10),
        tableName,
        fy
      ).run();
    }
  } catch (e) { }
}

export async function recalculateCanteenBookBalances(db: any, fy: string, fromDate: any = null) {
  return recalculateLedgerBalances(db, "canteen_book", fy, fromDate);
}
