// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - STUDENT POCKET MONEY & WALLET ENGINE (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/modules/spmms-money.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  getFyShortCode,
  sanitizeFyidStr,
  parseAccountingNum,
  generateUniqueId,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";

const gCarriedForwardVerifiedFys = new Set<string>();

class SpmmsMoneyBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpmmsMoneyBusinessError";
  }
}

function safeAmount(val: any): number {
  const num = parseAccountingNum(val);
  return num > 0 ? num : 0;
}

function invalidateNextFyCarryCache(cleanFy: string) {
  const startYr = parseInt(String(cleanFy || "").split("-")[0], 10);
  if (!isNaN(startYr)) {
    gCarriedForwardVerifiedFys.delete(`${startYr + 1}-${startYr + 2}`);
  }
}

export async function readLedgerMetaRow(db: any, tableName: string, fy: string) {
  try {
    const row = await db.prepare(
      `SELECT total_rows, total_debit, total_credit FROM ledger_meta_stats WHERE table_name = ? AND fy = ?`
    ).bind(tableName, fy).first();
    if (row) {
      return {
        found: true,
        totalRows: parseInt(row.total_rows || 0, 10),
        totalDebit: parseFloat(row.total_debit || 0),
        totalCredit: parseFloat(row.total_credit || 0)
      };
    }
    const baseTable = String(tableName || "").split(":")[0];
    if (baseTable) {
      const existsCheck = await db.prepare(
        `SELECT 1 as ok FROM ledger_meta_stats WHERE table_name = ? OR table_name LIKE ? LIMIT 1`
      ).bind(baseTable, `${baseTable}:%`).first();
      if (existsCheck) {
        return { found: true, totalRows: 0, totalDebit: 0, totalCredit: 0 };
      }
    }
  } catch (e) { }
  return { found: false, totalRows: 0, totalDebit: 0, totalCredit: 0 };
}

export async function readStudentWalletRow(db: any, cleanFy: string, studentId: number) {
  try {
    const row = await db.prepare(`
      SELECT fy, student_id, fyid, fyid_name, class, total_deposit, total_withdraw, net_balance, tx_count
      FROM student_wallet_balances
      WHERE fy = ? AND student_id = ?
    `).bind(cleanFy, studentId).first();
    if (row) {
      return {
        found: true,
        fy: row.fy,
        studentId: parseInt(row.student_id, 10),
        fyid: sanitizeFyidStr(row.fyid || ""),
        fyidName: row.fyid_name || "",
        class: row.class || "",
        totalDeposit: parseFloat(row.total_deposit || 0),
        totalWithdraw: parseFloat(row.total_withdraw || 0),
        netBalance: parseFloat(row.net_balance || 0),
        txCount: parseInt(row.tx_count || 0, 10)
      };
    }
    const tableExists = await db.prepare(`SELECT 1 as ok FROM student_wallet_balances LIMIT 1`).first();
    if (tableExists) {
      return {
        found: true, fy: cleanFy, studentId, fyid: "", fyidName: "", class: "",
        totalDeposit: 0, totalWithdraw: 0, netBalance: 0, txCount: 0
      };
    }
  } catch (e) { }
  return { found: false, totalDeposit: 0, totalWithdraw: 0, netBalance: 0, txCount: 0 };
}

export async function getSchoolAndPmBalancesFast(db: any, cleanFy: string) {
  const pmFy = `FY ${cleanFy}`;
  try {
    const res = await db.prepare(`
      SELECT table_name, total_rows, total_debit, total_credit
      FROM ledger_meta_stats
      WHERE (table_name = 'student_money' AND fy = ?)
         OR (table_name = 'pm_cashier_book' AND fy = ?)
    `).bind(cleanFy, pmFy).all();

    const rows = res?.results || [];
    if (rows.length > 0) {
      const sm = rows.find((r: any) => r.table_name === "student_money");
      const pm = rows.find((r: any) => r.table_name === "pm_cashier_book");
      const schoolDeposit = parseFloat(sm?.total_debit || 0);
      const schoolWithdraw = parseFloat(sm?.total_credit || 0);
      const schoolTrustBal = Math.round((schoolDeposit - schoolWithdraw) * 100) / 100;
      const pmCashierCash = Math.round((parseFloat(pm?.total_debit || 0) - parseFloat(pm?.total_credit || 0)) * 100) / 100;
      return {
        found: true,
        totalRows: parseInt(sm?.total_rows || 0, 10),
        schoolDeposit,
        schoolWithdraw,
        schoolTrustBal,
        pmCashierCash
      };
    }
  } catch (e) { }

  const [stuRes, pmRes] = await db.batch([
    db.prepare(`
      SELECT COUNT(id) as cnt,
             COALESCE(SUM(CASE WHEN student_id > 0 THEN debit ELSE 0 END), 0) as d,
             COALESCE(SUM(CASE WHEN student_id > 0 THEN credit ELSE 0 END), 0) as c
      FROM student_money WHERE fy = ?
    `).bind(cleanFy),
    db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as bal FROM pm_cashier_book WHERE fy = ?`).bind(pmFy)
  ]);

  const sRow = stuRes?.results?.[0] || {};
  const schoolDeposit = parseFloat(sRow.d || 0);
  const schoolWithdraw = parseFloat(sRow.c || 0);
  const schoolTrustBal = Math.round((schoolDeposit - schoolWithdraw) * 100) / 100;
  const pmCashierCash = parseFloat(pmRes?.results?.[0]?.bal || 0);
  return {
    found: false,
    totalRows: parseInt(sRow.cnt || 0, 10),
    schoolDeposit,
    schoolWithdraw,
    schoolTrustBal,
    pmCashierCash
  };
}

export async function ensureStudentMoneyOpeningCarriedForward(db: any, targetCleanFy: string) {
  try {
    if (!targetCleanFy || gCarriedForwardVerifiedFys.has(targetCleanFy)) return;

    const currentAcademicFy = getCurrentAcademicYear();
    const targetStartYear = parseInt(String(targetCleanFy).split("-")[0], 10);
    const currentStartYear = parseInt(String(currentAcademicFy).split("-")[0], 10);

    if (isNaN(targetStartYear) || isNaN(currentStartYear) || targetStartYear > currentStartYear) {
      return;
    }

    const prevCleanFy = `${targetStartYear - 1}-${targetStartYear}`;
    const prevPmFy = `FY ${prevCleanFy}`;
    const targetPmFy = `FY ${targetCleanFy}`;
    const targetFyShort = getFyShortCode(targetCleanFy);
    const openingDate = `${targetStartYear}-03-01`;
    const openingMy = `Mar-${targetStartYear}`;

    let unrolledStudents: any[] = [];
    try {
      const res = await db.prepare(`
        SELECT swb.student_id, swb.fyid, swb.fyid_name, swb.class, swb.net_balance,
               s_new.fyid as new_fyid, s_new.name as new_name, s_new.class as new_class
        FROM student_wallet_balances swb
        LEFT JOIN student s_new ON s_new.student_id = swb.student_id AND s_new.fy IN (?, ?)
        WHERE swb.fy = ? AND ROUND(swb.net_balance, 2) > 0
          AND NOT EXISTS (
            SELECT 1 FROM student_money sm
            WHERE sm.fy = ? AND sm.uniqueid = ('STM_OPEN_' || ? || '_STU_' || swb.student_id)
          )
        ORDER BY swb.student_id ASC
      `).bind(targetCleanFy, targetPmFy, prevCleanFy, targetCleanFy, targetFyShort).all();
      unrolledStudents = res?.results || [];
    } catch (e) {
      const fbRes = await db.prepare(`
        SELECT sm.student_id, MAX(sm.fyid) as fyid, MAX(sm.fyid_name) as fyid_name, MAX(sm.class) as class,
               ROUND(SUM(sm.debit - sm.credit), 2) as net_balance
        FROM student_money sm
        WHERE sm.fy = ? AND sm.student_id > 0
        GROUP BY sm.student_id
        HAVING ROUND(SUM(sm.debit - sm.credit), 2) > 0
      `).bind(prevCleanFy).all();
      const candidates = fbRes?.results || [];
      if (candidates.length > 0) {
        const existingOpenRes = await db.prepare(
          `SELECT uniqueid FROM student_money WHERE fy = ? AND uniqueid LIKE ?`
        ).bind(targetCleanFy, `STM_OPEN_${targetFyShort}_STU_%`).all();
        const existingSet = new Set((existingOpenRes?.results || []).map((r: any) => r.uniqueid));
        unrolledStudents = candidates.filter((c: any) => !existingSet.has(`STM_OPEN_${targetFyShort}_STU_${c.student_id}`));
      }
    }

    const cashierCandidates: any[] = [];
    const pmFb = await db.prepare(`
      SELECT responsibility_person, ROUND(COALESCE(SUM(debit - credit), 0), 2) as bal
      FROM pm_cashier_book
      WHERE fy = ? AND responsibility_person IN ('Cashier 1', 'Cashier 2')
      GROUP BY responsibility_person
      HAVING ROUND(COALESCE(SUM(debit - credit), 0), 2) > 0
    `).bind(prevPmFy).all();
    (pmFb?.results || []).forEach((r: any) => {
      const code = r.responsibility_person === "Cashier 2" ? "C2" : "C1";
      cashierCandidates.push({ person: r.responsibility_person, code, balance: parseFloat(r.bal || 0) });
    });

    const unrolledCashiers: any[] = [];
    for (const c of cashierCandidates) {
      const pmOpenUid = `PMC_OPEN_${targetFyShort}_${c.code}`;
      const existsPm = await db.prepare(
        `SELECT 1 as ok FROM pm_cashier_book WHERE fy = ? AND uniqueid = ? LIMIT 1`
      ).bind(targetPmFy, pmOpenUid).first();
      if (!existsPm) {
        unrolledCashiers.push({
          ...c,
          pmOpenUid,
          stmOpenUid: `STM_OPEN_${targetFyShort}_PMC_${c.code}`
        });
      }
    }

    if (unrolledStudents.length === 0 && unrolledCashiers.length === 0) {
      gCarriedForwardVerifiedFys.add(targetCleanFy);
      return;
    }

    let nextStmNo = await generateFyNo(db, "student_money", targetCleanFy);
    let nextPmNo = unrolledCashiers.length > 0 ? await generateFyNo(db, "pm_cashier_book", targetPmFy) : 1;
    const pmStartNo = nextPmNo;

    const allStmts: any[] = [];
    const carriedStudentIds: number[] = [];
    const seenStuIds = new Set<number>();

    for (const stu of unrolledStudents) {
      const sid = parseInt(stu.student_id, 10);
      const bal = Math.round(parseFloat(stu.net_balance || 0) * 100) / 100;
      if (!sid || sid <= 0 || bal <= 0 || seenStuIds.has(sid)) continue;
      seenStuIds.add(sid);

      const paddedId = String(sid).padStart(4, "0");
      const resolvedFyid = sanitizeFyidStr(stu.new_fyid || `${targetFyShort}-STU-${paddedId}`);
      const rawName = String(stu.new_name || stu.fyid_name || "").replace(/^(\[[^\]]+\]\s*)+/, "").trim();
      const resolvedFyidName = rawName ? `[${resolvedFyid}] ${rawName}` : `[${resolvedFyid}]`;
      const resolvedClass = stu.new_class || stu.class || "";
      const openUid = `STM_OPEN_${targetFyShort}_STU_${sid}`;
      const openRemark = `[Opening Balance] FY ${prevCleanFy} မှ မုန့်ဖိုးလက်ကျန် သယ်ယူခြင်း`;

      allStmts.push(
        db.prepare(`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Cash', ?, 0, ?, ?, 'System Auto-Open', ?)
          ON CONFLICT (uniqueid) DO NOTHING
        `).bind(
          nextStmNo++, openingDate, targetCleanFy, sid, resolvedFyid, resolvedFyidName,
          resolvedClass, bal, bal, openRemark, openUid
        )
      );
      carriedStudentIds.push(sid);
    }

    for (const c of unrolledCashiers) {
      const vrNo = `PMC-${openingDate.slice(8, 10)}${openingDate.slice(5, 7)}${openingDate.slice(2, 4)}-OPEN-${c.code}`;
      const pmDesc = `[Opening Balance] FY ${prevCleanFy} မှ ${c.person} လက်ကျန်အရင်းငွေ သယ်ယူခြင်း`;
      const stmDesc = `[Finance Transfer] ${c.person} သို့ နှစ်ကူးလက်ကျန် အရင်းလွှဲ: ${pmDesc}`;

      allStmts.push(
        db.prepare(`
          INSERT INTO pm_cashier_book (
            no, date, responsibility_person, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
          ) VALUES (?, ?, ?, 'Float Receive', ?, 'Cash', ?, 0, ?, ?, ?, ?, 'System Auto-Open', ?)
          ON CONFLICT (uniqueid) DO NOTHING
        `).bind(
          nextPmNo++, openingDate, c.person, pmDesc, c.balance, c.balance, vrNo, openingMy, targetPmFy, c.pmOpenUid
        ),
        db.prepare(`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (?, ?, ?, NULL, 'TRANSFER', ?, 'Vault Transfer', 'Cash', 0, ?, 0, ?, 'System Auto-Open', ?)
          ON CONFLICT (uniqueid) DO NOTHING
        `).bind(
          nextStmNo++, openingDate, targetCleanFy, `[Transfer] PM Cashier (${c.person})`, c.balance, stmDesc, c.stmOpenUid
        )
      );
    }

    const BATCH_CHUNK = 80;
    for (let i = 0; i < allStmts.length; i += BATCH_CHUNK) {
      await db.batch(allStmts.slice(i, i + BATCH_CHUNK));
    }

    if (carriedStudentIds.length > 0) {
      await recalculateLedgerBalances(db, "student_money", targetCleanFy, openingDate);
    }
    if (unrolledCashiers.length > 0) {
      await recalculateLedgerBalances(db, "pm_cashier_book", targetPmFy, openingDate, { fromNo: pmStartNo });
    }

    gCarriedForwardVerifiedFys.add(targetCleanFy);
  } catch (err: any) {
    console.warn("[SPMMS Auto Opening Carry-Forward Warning]:", err.message);
  }
}

export async function getStudentWalletBalance(db: any, body: any) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const studentId = parseInt(body.studentId || body.id, 10) || 0;

    if (studentId <= 0) {
      return { success: false, message: "ကျောင်းသား ID မမှန်ကန်ပါ။" };
    }

    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const wallet = await readStudentWalletRow(db, cleanFy, studentId);
    if (wallet.found) {
      return {
        success: true,
        data: {
          fy: wallet.fy,
          studentId: wallet.studentId,
          fyid: wallet.fyid,
          fyidName: wallet.fyidName,
          class: wallet.class,
          totalDeposit: wallet.totalDeposit,
          totalWithdraw: wallet.totalWithdraw,
          netBalance: wallet.netBalance,
          balance: wallet.netBalance,
          txCount: wallet.txCount
        }
      };
    }

    const row = await db.prepare(`
      SELECT
        MAX(fyid) as fyid,
        MAX(fyid_name) as fyid_name,
        MAX(class) as class,
        ROUND(COALESCE(SUM(debit), 0)::numeric, 2) as total_deposit,
        ROUND(COALESCE(SUM(credit), 0)::numeric, 2) as total_withdraw,
        ROUND(COALESCE(SUM(debit - credit), 0)::numeric, 2) as net_balance,
        COUNT(id) as tx_count
      FROM student_money
      WHERE fy = ? AND student_id = ?
    `).bind(cleanFy, studentId).first();

    const netBalance = parseFloat(row?.net_balance || 0);
    return {
      success: true,
      data: {
        fy: cleanFy,
        studentId,
        fyid: sanitizeFyidStr(row?.fyid || ""),
        fyidName: row?.fyid_name || "",
        class: row?.class || "",
        totalDeposit: parseFloat(row?.total_deposit || 0),
        totalWithdraw: parseFloat(row?.total_withdraw || 0),
        netBalance,
        balance: netBalance,
        txCount: parseInt(row?.tx_count || 0, 10)
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStudentMoneyData(db: any, body: any) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const pmFy = `FY ${fy}`;

    await ensureStudentMoneyOpeningCarriedForward(db, fy);

    const searchVal = String(body.searchVal || "").trim();
    const studentIdFilter = parseInt(body.studentId, 10) || 0;
    const balanceFilter = String(body.balanceFilter || "").trim();
    const viewMode = String(body.viewMode || "").trim().toLowerCase();

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    if (viewMode === "depositors") {
      const swbWhere = [`fy = ?`, `net_balance > 0`];
      const swbParams: any[] = [fy];

      if (searchVal) {
        const numMatch = searchVal.match(/^\s*(?:ID\s*[-:\s]*)?(\d+)\s*$/i);
        if (numMatch) {
          const sid = parseInt(numMatch[1], 10);
          const pad4 = String(sid).padStart(4, "0");
          swbWhere.push(`(student_id = ? OR fyid ILIKE ? OR fyid_name ILIKE ?)`);
          swbParams.push(sid, `%${pad4}%`, `%${pad4}%`);
        } else {
          const p = `%${searchVal}%`;
          swbWhere.push(`(fyid_name ILIKE ? OR fyid ILIKE ? OR class ILIKE ?)`);
          swbParams.push(p, p, p);
        }
      }

      const swbWhereSql = `WHERE ${swbWhere.join(" AND ")}`;
      const [aggRes, listRes, pmMeta] = await Promise.all([
        db.prepare(`
          SELECT
            COUNT(*) as active_depositors,
            ROUND(COALESCE(SUM(total_deposit), 0)::numeric, 2) as sum_debit,
            ROUND(COALESCE(SUM(total_withdraw), 0)::numeric, 2) as sum_credit,
            ROUND(COALESCE(SUM(net_balance), 0)::numeric, 2) as sum_balance
          FROM student_wallet_balances
          ${swbWhereSql}
        `).bind(...swbParams).first(),
        db.prepare(`
          SELECT fy, student_id as "studentId", fyid, fyid_name as "fyidName", class,
                 total_deposit as debit, total_withdraw as credit, net_balance as balance
          FROM student_wallet_balances
          ${swbWhereSql}
          ORDER BY net_balance DESC, student_id ASC
          LIMIT ? OFFSET ?
        `).bind(...swbParams, limit, offset).all(),
        readLedgerMetaRow(db, "pm_cashier_book", pmFy)
      ]);

      const totalDepositors = parseInt(aggRes?.active_depositors || 0, 10);
      const sumDebit = parseFloat(aggRes?.sum_debit || 0);
      const sumCredit = parseFloat(aggRes?.sum_credit || 0);
      const sumBalance = parseFloat(aggRes?.sum_balance || 0);
      const pmCashierCash = pmMeta.found ? (pmMeta.totalDebit - pmMeta.totalCredit) : 0;

      const formattedDepositors = (listRes?.results || []).map((r: any, idx: number) => {
        const cleanFyid = sanitizeFyidStr(r.fyid || "");
        const rawName = String(r.fyidName || "").trim();
        const cleanName = rawName.replace(/^(\[[^\]]+\]\s*)+/, "").trim() || rawName || `Student #${r.studentId}`;
        return {
          no: offset + idx + 1,
          fy: String(r.fy || fy).replace(/^FY\s*/i, ""),
          studentId: parseInt(r.studentId, 10),
          fyid: cleanFyid,
          name: cleanName,
          fyidName: rawName,
          grade: r.class || "-",
          class: r.class || "-",
          debit: parseFloat(r.debit || 0),
          credit: parseFloat(r.credit || 0),
          balance: parseFloat(r.balance || 0),
          balances: parseFloat(r.balance || 0)
        };
      });

      return {
        success: true,
        viewMode: "depositors",
        data: formattedDepositors,
        totalRows: totalDepositors,
        page,
        limit,
        stats: {
          totalIncome: sumDebit,
          totalExpense: sumCredit,
          balance: sumBalance,
          activeDepositors: totalDepositors,
          pmCashierCash,
          financeVaultCash: sumBalance - pmCashierCash,
          filteredBalance: sumBalance
        }
      };
    }

    const hasSearchOrBalFilter = Boolean(searchVal || balanceFilter);
    const hasDateFilter = Boolean(dateFrom || dateTo);

    if (!isExport && studentIdFilter === 0 && !hasSearchOrBalFilter && !hasDateFilter) {
      const [metaBundle, rowsRes, activeDepRes] = await Promise.all([
        getSchoolAndPmBalancesFast(db, fy),
        db.prepare(`
          SELECT id, no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, uniqueid
          FROM student_money
          WHERE fy = ?
          ORDER BY no DESC, id DESC
          LIMIT ? OFFSET ?
        `).bind(fy, limit, offset).all(),
        db.prepare(`SELECT COUNT(*) as cnt FROM student_wallet_balances WHERE fy = ? AND net_balance > 0`).bind(fy).first()
      ]);

      const rawRows = rowsRes?.results || [];
      const activeDepositors = parseInt(activeDepRes?.cnt || 0, 10);
      const financeVaultCash = Math.round((metaBundle.schoolTrustBal - metaBundle.pmCashierCash) * 100) / 100;

      return {
        success: true,
        data: rawRows.map((r: any) => ({
          ...r, studentId: r.student_id, fyidName: r.fyid_name, uniqueId: r.uniqueid
        })),
        totalRows: metaBundle.totalRows,
        page,
        limit,
        stats: {
          totalIncome: metaBundle.schoolDeposit,
          totalExpense: metaBundle.schoolWithdraw,
          balance: metaBundle.schoolTrustBal,
          activeDepositors,
          pmCashierCash: metaBundle.pmCashierCash,
          financeVaultCash,
          filteredBalance: metaBundle.schoolTrustBal
        }
      };
    }

    const baseWhereClauses = [`fy = ?`];
    const baseParams: any[] = [fy];

    if (studentIdFilter > 0) {
      baseWhereClauses.push(`student_id = ?`);
      baseParams.push(studentIdFilter);
    }

    if (searchVal) {
      const numMatch = searchVal.match(/^\s*(?:ID\s*[-:\s]*)?(\d+)\s*$/i);
      if (numMatch) {
        const studentIdNum = parseInt(numMatch[1], 10);
        const padded4Digit = String(studentIdNum).padStart(4, "0");
        baseWhereClauses.push(`(student_id = ? OR fyid ILIKE ? OR fyid_name ILIKE ?)`);
        baseParams.push(studentIdNum, `%${padded4Digit}%`, `%${padded4Digit}%`);
      } else {
        baseWhereClauses.push(`(fyid_name ILIKE ? OR fyid ILIKE ? OR class ILIKE ? OR remark ILIKE ?)`);
        const p = `%${searchVal}%`;
        baseParams.push(p, p, p, p);
      }
    }

    if (balanceFilter === "has_balance") {
      baseWhereClauses.push(`student_id IN (SELECT student_id FROM student_wallet_balances WHERE fy = ? AND net_balance > 0)`);
      baseParams.push(fy);
    } else if (balanceFilter === "zero_balance") {
      baseWhereClauses.push(`student_id IN (SELECT student_id FROM student_wallet_balances WHERE fy = ? AND net_balance <= 0)`);
      baseParams.push(fy);
    }

    const whereClauses = [...baseWhereClauses];
    const params = [...baseParams];

    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }

    const whereSql = `WHERE ${whereClauses.join(" AND ")}`;
    const dataQuery = `
      SELECT id, no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, uniqueid
      FROM student_money ${whereSql}
      ORDER BY no DESC, id DESC
      LIMIT ? OFFSET ?
    `;

    if (isExport) {
      const exportBatch = [db.prepare(dataQuery).bind(...params, limit, offset)];
      if (page === 1) {
        exportBatch.push(db.prepare(`SELECT COUNT(id) as c FROM student_money ${whereSql}`).bind(...params));
      }
      const exportRes = await db.batch(exportBatch);
      const rawRows = exportRes[0]?.results || [];
      const totalRows = (page === 1) ? (exportRes[1]?.results[0]?.c || 0) : 0;

      return {
        success: true,
        data: rawRows.map((r: any) => ({
          ...r, studentId: r.student_id, fyidName: r.fyid_name, uniqueId: r.uniqueid
        })),
        totalRows,
        page,
        limit,
        stats: {}
      };
    }

    if (studentIdFilter > 0) {
      const [statsRowRes, rowsRes, walletRow] = await Promise.all([
        db.prepare(`
          SELECT COUNT(id) as c,
                 COALESCE(SUM(debit), 0) as d,
                 COALESCE(SUM(credit), 0) as cred
          FROM student_money ${whereSql}
        `).bind(...params).first(),
        db.prepare(dataQuery).bind(...params, limit, offset).all(),
        readStudentWalletRow(db, fy, studentIdFilter)
      ]);

      const totalRows = parseInt(statsRowRes?.c || 0, 10);
      const totalIncome = parseFloat(statsRowRes?.d || 0);
      const totalExpense = parseFloat(statsRowRes?.cred || 0);
      const filteredBalance = Math.round((totalIncome - totalExpense) * 100) / 100;

      let studentAllTimeBal = filteredBalance;
      if (walletRow.found) {
        studentAllTimeBal = walletRow.netBalance;
      } else if (hasDateFilter) {
        const cumRow = await db.prepare(
          `SELECT COALESCE(SUM(debit - credit), 0) as bal FROM student_money WHERE fy = ? AND student_id = ?`
        ).bind(fy, studentIdFilter).first();
        studentAllTimeBal = parseFloat(cumRow?.bal || 0);
      }

      return {
        success: true,
        data: (rowsRes?.results || []).map((r: any) => ({
          ...r, studentId: r.student_id, fyidName: r.fyid_name, uniqueId: r.uniqueid
        })),
        totalRows,
        page,
        limit,
        stats: {
          totalIncome,
          totalExpense,
          balance: studentAllTimeBal,
          activeDepositors: studentAllTimeBal > 0 ? 1 : 0,
          pmCashierCash: 0,
          financeVaultCash: 0,
          filteredBalance
        }
      };
    }

    const [statsRes, rowsRes, activeDepRes, metaBundle] = await Promise.all([
      db.prepare(`
        SELECT COUNT(id) as c,
               COALESCE(SUM(CASE WHEN student_id > 0 THEN debit ELSE 0 END), 0) as d,
               COALESCE(SUM(CASE WHEN student_id > 0 THEN credit ELSE 0 END), 0) as cred
        FROM student_money ${whereSql}
      `).bind(...params).first(),
      db.prepare(dataQuery).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(*) as active_depositors FROM student_wallet_balances WHERE fy = ? AND net_balance > 0`).bind(fy).first(),
      getSchoolAndPmBalancesFast(db, fy)
    ]);

    const totalRows = parseInt(statsRes?.c || 0, 10);
    const totalIncome = parseFloat(statsRes?.d || 0);
    const totalExpense = parseFloat(statsRes?.cred || 0);
    const filteredBalance = Math.round((totalIncome - totalExpense) * 100) / 100;
    const activeDepositors = parseInt(activeDepRes?.active_depositors || 0, 10);
    const financeVaultCash = Math.round((metaBundle.schoolTrustBal - metaBundle.pmCashierCash) * 100) / 100;

    return {
      success: true,
      data: (rowsRes?.results || []).map((r: any) => ({
        ...r, studentId: r.student_id, fyidName: r.fyid_name, uniqueId: r.uniqueid
      })),
      totalRows,
      page,
      limit,
      stats: {
        totalIncome,
        totalExpense,
        balance: filteredBalance,
        activeDepositors,
        pmCashierCash: metaBundle.pmCashierCash,
        financeVaultCash,
        filteredBalance
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStudentMoneySummary(db: any, body: any) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    await ensureStudentMoneyOpeningCarriedForward(db, fy);

    const targetDateStr = getMyanmarDateString(body.date);
    const searchVal = String(body.searchVal || "").trim();
    const studentIdFilter = parseInt(body.studentId, 10) || 0;
    const balanceFilter = String(body.balanceFilter || "").trim();

    const swbWhere = [`swb.fy = ?`];
    const swbParams: any[] = [targetDateStr, fy];

    if (studentIdFilter > 0) {
      swbWhere.push(`swb.student_id = ?`);
      swbParams.push(studentIdFilter);
    } else if (searchVal) {
      const p = `%${searchVal}%`;
      swbWhere.push(`(swb.fyid_name ILIKE ? OR swb.fyid ILIKE ? OR CAST(swb.student_id AS TEXT) ILIKE ?)`);
      swbParams.push(p, p, p);
    }

    if (balanceFilter === "has_balance") swbWhere.push(`swb.net_balance > 0`);
    else if (balanceFilter === "zero_balance") swbWhere.push(`swb.net_balance <= 0`);

    const rowsRes = await db.prepare(`
      SELECT swb.student_id as "studentId", swb.fyid, swb.fyid_name as "fyidName", swb.class,
             swb.total_deposit as "totalDeposit", swb.total_withdraw as "totalWithdraw",
             swb.net_balance as "netBalance", swb.tx_count as "transactionCount",
             COALESCE(today_orders."todaySpent", 0) as "todaySpent"
      FROM student_wallet_balances swb
      LEFT JOIN (
        SELECT student_id, SUM(total_amount) as "todaySpent"
        FROM pos_sales_orders
        WHERE date = ? AND payment_method = 'Student Pocket Money'
        GROUP BY student_id
      ) today_orders ON today_orders.student_id = swb.student_id
      WHERE ${swbWhere.join(" AND ")}
      ORDER BY swb.net_balance DESC
    `).bind(...swbParams).all();

    const formatted = (rowsRes.results || []).map((r: any, i: number) => ({
      no: i + 1,
      ...r,
      totalDeposit: parseFloat(r.totalDeposit || 0),
      totalWithdraw: parseFloat(r.totalWithdraw || 0),
      netBalance: parseFloat(r.netBalance || 0),
      todaySpent: parseFloat(r.todaySpent || 0)
    }));

    let tD = 0, tW = 0, tB = 0;
    formatted.forEach((r: any) => { tD += r.totalDeposit; tW += r.totalWithdraw; tB += r.netBalance; });

    return {
      success: true,
      data: formatted,
      stats: { totalDeposited: tD, totalWithdrawn: tW, totalBalance: tB, studentCount: formatted.length }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveStudentMoneyEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));
    const cleanFy = fy.replace(/^FY\s*/i, "");

    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const rawInputUid = body.uniqueId ? String(body.uniqueId).trim() : "";
    const rawCore = rawInputUid ? rawInputUid.replace(/^(STM_|PMC_|CAN_|POS_)+/i, "") : generateUniqueId("").replace(/^_/, "");
    const stmUniqueId = `STM_${rawCore}`;
    const pmcUniqueId = `PMC_${rawCore}`;

    const rawType = String(body.entryType || "Deposit").trim();
    let debit = safeAmount(body.debit);
    let credit = safeAmount(body.credit);
    const studentId = parseInt(body.studentId, 10) || null;
    const method = body.method || "Cash";
    const respPerson = body.responsibilityPerson || "Cashier 1";

    const isTransfer = rawType.toLowerCase().includes("transfer") ||
      rawType.toLowerCase().includes("pm cashier") ||
      rawType.toLowerCase().includes("အရင်းလွှဲ");

    if (isTransfer) {
      if (credit <= 0) return { success: false, message: "PM Cashier သို့ လွှဲမည့် Credit ငွေပမာဏကို အတိအကျ ထည့်သွင်းပါ။" };
    } else {
      if (!studentId || studentId <= 0) return { success: false, message: "ကျောင်းသား ID အတိအကျ ထည့်သွင်းပေးပါ။" };
      if (rawType.toLowerCase().includes("withdraw")) {
        debit = 0;
        if (credit <= 0) return { success: false, message: "ထုတ်ယူမည့်ငွေ (Withdraw) ပမာဏ ထည့်သွင်းပေးပါ။" };
      } else {
        credit = 0;
        if (debit <= 0) return { success: false, message: "အပ်ငွေ (Deposit) ပမာဏ ထည့်သွင်းပေးပါ။" };
      }
    }

    const sql = getSqlClient();
    const txOut = await sql.begin(async (tx: any) => {
      if (isTransfer) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`stm_vault:${cleanFy}`}))`;
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`pm_cashier:${fy}:${respPerson}`}))`;
      } else if (studentId && studentId > 0) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${cleanFy}:${studentId}`}))`;
      }

      const existingRows = rawInputUid
        ? await tx`
            SELECT id, no, fy, date, student_id, fyid, class, debit, credit, remark, created_by, uniqueid
            FROM student_money WHERE uniqueid = ${rawInputUid} OR uniqueid = ${stmUniqueId}
            FOR UPDATE
            LIMIT 1
          `
        : await tx`
            SELECT id, no, fy, date, student_id, fyid, class, debit, credit, remark, created_by, uniqueid
            FROM student_money WHERE uniqueid = ${stmUniqueId}
            FOR UPDATE
            LIMIT 1
          `;
      const existingStm = existingRows[0] || null;

      let preservedStmNo: number | null = null;
      let preservedPmcNo: number | null = null;
      let preservedPmcVrNo: string | null = null;

      let oldStmDate: string | null = null;
      let oldStmCleanFy: string | null = null;
      let oldStmNo: number | null = null;
      let oldStudentId: number | null = null;
      let oldStmDebit = 0;
      let oldStmCredit = 0;

      let hadOldPmc = false;
      let oldPmcDate: string | null = null;
      let oldPmcFy: string | null = null;
      let oldPmcNo: number | null = null;
      let oldPmcDebit = 0;

      const getTxWalletBalance = async (targetFy: string, targetSid: number) => {
        const wRows = await tx`
          SELECT net_balance as bal
          FROM student_wallet_balances
          WHERE fy = ${targetFy} AND student_id = ${targetSid}
          FOR UPDATE
        `;
        if (wRows[0]) return parseFloat(wRows[0].bal || 0);
        const fb = await tx`
          SELECT COALESCE(SUM(debit - credit), 0) as bal
          FROM student_money
          WHERE fy = ${targetFy} AND student_id = ${targetSid}
        `;
        return parseFloat(fb[0]?.bal || 0);
      };

      if (existingStm) {
        if (!body.isUpdate) {
          return {
            duplicate: true,
            uniqueId: existingStm.uniqueid || stmUniqueId
          };
        }

        const policy = verifyRecordMutationPolicy(session, existingStm.date);
        if (!policy.allowed) throw new SpmmsMoneyBusinessError(policy.message);

        const exRemark = String(existingStm.remark || "");
        const exCreatedBy = String(existingStm.created_by || "");
        const exClass = String(existingStm.class || "");
        const exFyid = String(existingStm.fyid || "").toUpperCase();
        const exUid = String(existingStm.uniqueid || "");

        const isFinanceTransfer = exRemark.startsWith("[Finance Transfer]");
        const isPmCashierTransaction = !isFinanceTransfer && (
          exRemark.includes("[PM Cashier") ||
          exCreatedBy.includes("PM Cashier") ||
          exClass.includes("Vault Return") ||
          exFyid === "RETURN"
        );

        if (isPmCashierTransaction) {
          throw new SpmmsMoneyBusinessError(
            "ပြင်ဆင်ခွင့် မရှိပါ! PM Cashier (Cashier 1 / Cashier 2) စာရင်းများကို သက်ဆိုင်ရာ ငွေကိုင်ကိုယ်တိုင်မှသာ ပြင်ဆင်ခွင့်ရှိပြီး၊ Student Money စာအုပ်မှ ပြင်ဆင်ပိုင်ခွင့် မရှိပါ။"
          );
        }

        const isCanteenPosTransaction =
          exRemark.includes("[Canteen") ||
          exRemark.includes("POS Sales") ||
          exRemark.includes("Canteen POS") ||
          exUid.startsWith("STM_CAN_") ||
          exUid.startsWith("STM_POS_") ||
          exUid.startsWith("POS_") ||
          exUid.startsWith("CAN_");

        if (isCanteenPosTransaction) {
          throw new SpmmsMoneyBusinessError(
            "ပြင်ဆင်ခွင့် မရှိပါ! Canteen POS အရောင်းစာရင်းများကို Student Money စာအုပ်မှ တိုက်ရိုက်ပြင်ဆင်ခွင့် မရှိပါ။"
          );
        }

        const isAutoOpeningRow =
          exUid.startsWith("STM_OPEN_") ||
          exUid.startsWith("PMC_OPEN_") ||
          exRemark.startsWith("[Opening Balance]");

        if (isAutoOpeningRow) {
          throw new SpmmsMoneyBusinessError(
            "ပြင်ဆင်ခွင့် မရှိပါ! နှစ်ကူး အလိုအလျောက် သယ်ယူထားသော Opening Balance စာရင်းဖြစ်သဖြင့် တိုက်ရိုက်ပြင်ဆင်ခွင့် မရှိပါ။"
          );
        }

        oldStmDate = existingStm.date || entryDate;
        oldStmCleanFy = existingStm.fy ? String(existingStm.fy).replace(/^FY\s*/i, "") : cleanFy;
        oldStmNo = existingStm.no ? parseInt(existingStm.no, 10) : null;
        oldStudentId = existingStm.student_id ? parseInt(existingStm.student_id, 10) : null;
        oldStmDebit = parseFloat(existingStm.debit || 0);
        oldStmCredit = parseFloat(existingStm.credit || 0);

        if (oldStudentId && oldStudentId > 0 && (oldStudentId !== studentId || oldStmCleanFy !== cleanFy)) {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${oldStmCleanFy}:${oldStudentId}`}))`;
        }

        if (oldStmCleanFy === cleanFy && oldStmNo) {
          preservedStmNo = oldStmNo;
        }

        const existingPmcRows = await tx`
          SELECT id, no, vr_no, fy, date, debit
          FROM pm_cashier_book
          WHERE uniqueid IN (${pmcUniqueId}, ${stmUniqueId})
          FOR UPDATE
          LIMIT 1
        `;
        const existingPmc = existingPmcRows[0] || null;
        if (existingPmc) {
          hadOldPmc = true;
          oldPmcDate = existingPmc.date || oldStmDate;
          oldPmcFy = existingPmc.fy ? normalizeFyStr(existingPmc.fy) : fy;
          oldPmcNo = existingPmc.no ? parseInt(existingPmc.no, 10) : null;
          oldPmcDebit = parseFloat(existingPmc.debit || 0);

          const exPmcCleanFy = oldPmcFy.replace(/^FY\s*/i, "");
          if (exPmcCleanFy === cleanFy && oldPmcNo) preservedPmcNo = oldPmcNo;
          preservedPmcVrNo = existingPmc.vr_no || null;
        }
      }

      if (
        existingStm &&
        oldStudentId &&
        oldStudentId > 0 &&
        oldStmDebit > oldStmCredit &&
        (isTransfer || oldStudentId !== studentId || oldStmCleanFy !== cleanFy)
      ) {
        const oldStuCurBal = await getTxWalletBalance(oldStmCleanFy!, oldStudentId);
        const projectedOldStuBal = Math.round((oldStuCurBal - oldStmDebit + oldStmCredit) * 100) / 100;
        if (projectedOldStuBal < 0) {
          throw new SpmmsMoneyBusinessError(
            `ပြင်ဆင်ခွင့် မပြုပါ! မူလကျောင်းသား (ID ${oldStudentId}) သည် ဤအပ်ငွေထဲမှ အသုံးပြုပြီးဖြစ်သဖြင့် ပြောင်းလဲပါက လက်ကျန်ငွေ အနုတ် (${projectedOldStuBal.toLocaleString("en-US")} MMK) ဖြစ်သွားပါမည်။`
          );
        }
      }

      if (isTransfer) {
        const smRows = await tx`
          SELECT COALESCE(SUM(CASE WHEN student_id > 0 THEN (debit - credit) ELSE 0 END), 0) as school_bal
          FROM student_money WHERE fy = ${cleanFy}
        `;
        const pmRows = await tx`
          SELECT COALESCE(SUM(debit - credit), 0) as pm_bal
          FROM pm_cashier_book WHERE fy = ${fy}
        `;
        let availableFinanceCash = parseFloat(smRows[0]?.school_bal || 0) - parseFloat(pmRows[0]?.pm_bal || 0);

        if (existingStm && oldStmCleanFy === cleanFy) {
          if (hadOldPmc && oldPmcFy === fy) availableFinanceCash += oldPmcDebit;
          if (oldStudentId) availableFinanceCash -= (oldStmDebit - oldStmCredit);
        }

        if (credit > Math.round(availableFinanceCash * 100) / 100) {
          throw new SpmmsMoneyBusinessError(
            `ငွေလွှဲခွင့် မပြုပါ! Finance Vault တွင် လက်ရှိငွေသားလက်ကျန် (${availableFinanceCash.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${credit.toLocaleString("en-US")} MMK) ပိုမိုလွှဲပြောင်း၍ မရပါ။`
          );
        }
      } else {
        if (rawType.toLowerCase().includes("withdraw")) {
          const fyStartYr = parseInt(String(cleanFy).split("-")[0], 10);
          if (!isNaN(fyStartYr)) {
            const nextCleanFy = `${fyStartYr + 1}-${fyStartYr + 2}`;
            const nextFyShort = getFyShortCode(nextCleanFy);
            const carriedRows = await tx`
              SELECT 1 as ok FROM student_money
              WHERE fy = ${nextCleanFy} AND uniqueid = ${`STM_OPEN_${nextFyShort}_STU_${studentId}`}
              LIMIT 1
            `;
            if (carriedRows[0]) {
              throw new SpmmsMoneyBusinessError(
                `ငွေထုတ်ယူခွင့် မပြုပါ! ဤကျောင်းသား၏ (${cleanFy}) လက်ကျန်ငွေကို (${nextCleanFy}) ပညာသင်နှစ်သို့ Opening Balance အဖြစ် သယ်ယူပြီးဖြစ်ပါသည်။ (${nextCleanFy}) တွင်သာ ထုတ်ယူပါ။`
              );
            }
          }

          let curStuBal = await getTxWalletBalance(cleanFy, studentId!);
          if (existingStm && oldStmCleanFy === cleanFy && oldStudentId === studentId) {
            curStuBal = curStuBal - oldStmDebit + oldStmCredit;
          }

          if (credit > Math.round(curStuBal * 100) / 100) {
            throw new SpmmsMoneyBusinessError(
              `ငွေထုတ်ယူခွင့် မပြုပါ! ကျောင်းသားတွင် လက်ရှိမုန့်ဖိုးလက်ကျန် (${curStuBal.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${credit.toLocaleString("en-US")} MMK) ပိုမိုထုတ်ယူခွင့် မရှိပါ။`
            );
          }
        } else if (existingStm && oldStmCleanFy === cleanFy && oldStudentId === studentId && oldStmDebit > debit) {
          const curStuBal = await getTxWalletBalance(cleanFy, studentId!);
          const projectedBal = Math.round((curStuBal - oldStmDebit + oldStmCredit + debit) * 100) / 100;
          if (projectedBal < 0) {
            throw new SpmmsMoneyBusinessError(
              `အပ်ငွေလျှော့ချခွင့် မပြုပါ! ကျောင်းသားသည် အသုံးပြုပြီးဖြစ်သဖြင့် (${debit.toLocaleString("en-US")} MMK) သို့ လျှော့ချပါက လက်ကျန်ငွေ အနုတ် (${projectedBal.toLocaleString("en-US")} MMK) ဖြစ်သွားပါမည်။`
            );
          }
        }
      }

      if (existingStm) {
        const delKeys = Array.from(new Set([existingStm.uniqueid, stmUniqueId, pmcUniqueId].filter(Boolean)));
        await tx`DELETE FROM student_money WHERE uniqueid = ANY(${delKeys})`;
        await tx`DELETE FROM pm_cashier_book WHERE uniqueid = ANY(${delKeys})`;
      }

      let generatedVrNo: string | null = null;
      let insertedPmNo: number | null = null;
      const createdByName = session?.name || "Finance";

      if (isTransfer) {
        const noPm = preservedPmcNo || await generateFyNo(db, "pm_cashier_book", fy);
        insertedPmNo = noPm;
        const vrPm = preservedPmcVrNo || await generateVoucherNo(db, "pm_cashier_book", "PMC", entryDate);
        generatedVrNo = vrPm;
        const pmRemark = body.remark || `Finance မှ ${respPerson} သို့ အရင်းငွေလွှဲပေးခြင်း`;

        await tx`
          INSERT INTO pm_cashier_book (
            no, date, responsibility_person, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
          ) VALUES (
            ${noPm}, ${entryDate}, ${respPerson}, 'Float Receive', ${pmRemark}, ${method},
            ${credit}, 0, 0, ${vrPm}, ${my}, ${fy}, ${createdByName}, ${pmcUniqueId}
          )
        `;

        const noStu = preservedStmNo || await generateFyNo(db, "student_money", cleanFy);
        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, NULL, 'TRANSFER', ${`[Transfer] PM Cashier (${respPerson})`},
            'Vault Transfer', ${method}, 0, ${credit}, 0,
            ${`[Finance Transfer] ${respPerson} သို့ အရင်းလွှဲ: ${pmRemark}`}, ${createdByName}, ${stmUniqueId}
          )
        `;
      } else {
        const noStu = preservedStmNo || await generateFyNo(db, "student_money", cleanFy);
        const cleanStuName = String(body.name || "").replace(/^(\[[^\]]+\]\s*)+/, "").trim();
        const stuName = cleanStuName ? `[${body.fyid || "ID " + studentId}] ${cleanStuName}` : `[ID ${studentId}]`;
        const prefix = rawType.toLowerCase().includes("withdraw") ? "[Finance] Withdraw" : "[Finance] Deposit";
        const rawRemarkClean = String(body.remark || "").replace(/^\[Finance\]\s*(Deposit|Withdraw)\s*:\s*/i, "").trim();
        const remark = `${prefix}: ${rawRemarkClean}`.trim();

        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, ${studentId}, ${body.fyid || ""}, ${stuName},
            ${body.class || ""}, ${method}, ${debit}, ${credit}, 0, ${remark}, ${createdByName}, ${stmUniqueId}
          )
        `;
      }

      return {
        duplicate: false,
        generatedVrNo,
        insertedPmNo,
        oldStmDate,
        oldStmCleanFy,
        oldStudentId,
        hadOldPmc,
        oldPmcDate,
        oldPmcFy,
        oldPmcNo
      };
    });

    if (txOut.duplicate) {
      return {
        success: true,
        message: "ဤစာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: txOut.uniqueId
      };
    }

    invalidateNextFyCarryCache(cleanFy);
    if (txOut.oldStmCleanFy && txOut.oldStmCleanFy !== cleanFy) {
      invalidateNextFyCarryCache(txOut.oldStmCleanFy);
    }

    const minStmDate = (txOut.oldStmDate && txOut.oldStmDate < entryDate) ? txOut.oldStmDate : entryDate;

    if (txOut.oldStmCleanFy && txOut.oldStmCleanFy !== cleanFy && txOut.oldStudentId) {
      await recalculateLedgerBalances(db, "student_money", txOut.oldStmCleanFy, txOut.oldStmDate, { studentId: txOut.oldStudentId });
    }
    if (txOut.oldStudentId && txOut.oldStmCleanFy === cleanFy && txOut.oldStudentId !== studentId) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, minStmDate, { studentId: txOut.oldStudentId });
    }
    if (!isTransfer && studentId !== null) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, minStmDate, { studentId });
    }

    if (txOut.hadOldPmc && txOut.oldPmcFy && txOut.oldPmcFy !== fy) {
      await recalculateLedgerBalances(db, "pm_cashier_book", txOut.oldPmcFy, txOut.oldPmcDate, txOut.oldPmcNo ? { fromNo: txOut.oldPmcNo } : {});
    }
    if (isTransfer) {
      const minPmcDate = (txOut.hadOldPmc && txOut.oldPmcDate && txOut.oldPmcDate < entryDate) ? txOut.oldPmcDate : entryDate;
      await recalculateLedgerBalances(db, "pm_cashier_book", fy, minPmcDate, txOut.insertedPmNo ? { fromNo: txOut.insertedPmNo } : {});
    } else if (txOut.hadOldPmc && txOut.oldPmcFy === fy) {
      await recalculateLedgerBalances(db, "pm_cashier_book", fy, txOut.oldPmcDate, txOut.oldPmcNo ? { fromNo: txOut.oldPmcNo } : {});
    }

    return { success: true, uniqueId: stmUniqueId, vrNo: txOut.generatedVrNo };
  } catch (err: any) {
    if (err?.name === "SpmmsMoneyBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deleteStudentMoneyEntry(db: any, session: any, body: any) {
  try {
    const uid = body.uniqueId;
    if (!uid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      "SELECT no, fy, date, student_id, remark, created_by, uniqueid FROM student_money WHERE uniqueid = ?"
    ).bind(uid).first();
    if (!existing) return { success: false, message: "ဖျက်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const isFinanceTransfer = String(existing.remark || "").startsWith("[Finance Transfer]");
    const isPmCashierTransaction = !isFinanceTransfer && (
      String(existing.remark || "").includes("[PM Cashier") ||
      String(existing.created_by || "").includes("PM Cashier")
    );

    if (isPmCashierTransaction) {
      return {
        success: false,
        message: "ဖျက်ခွင့် မရှိပါ! PM Cashier (Cashier 1 / Cashier 2) စာရင်းများကို သက်ဆိုင်ရာ ငွေကိုင်ကိုယ်တိုင်မှလွဲ၍ မည်သူမျှ ဖျက်ခွင့် မရှိပါ။"
      };
    }

    const coreId = uid.replace(/^(STM_|PMC_|CAN_|POS_|OFF_)+/i, "");
    const cleanFy = existing.fy ? existing.fy.replace(/^FY\s*/i, "") : getCurrentAcademicYear();
    const exactKeys = [uid, coreId, `STM_${coreId}`, `PMC_${coreId}`, `CAN_${coreId}`, `POS_${coreId}`, `OFF_${coreId}`];
    const placeholders = exactKeys.map(() => "?").join(",");

    const [pmCheckRes, canCheckRes] = await db.batch([
      db.prepare(`SELECT MIN(no) as "minNo" FROM pm_cashier_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`SELECT MIN(no) as "minNo" FROM canteen_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys)
    ]);
    const pmMinNo = pmCheckRes?.results?.[0]?.minNo ? parseInt(pmCheckRes.results[0].minNo, 10) : null;
    const canMinNo = canCheckRes?.results?.[0]?.minNo ? parseInt(canCheckRes.results[0].minNo, 10) : null;

    await db.batch([
      db.prepare(`DELETE FROM student_money WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM pm_cashier_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM canteen_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM pos_sales_orders WHERE uniqueid IN (${placeholders})`).bind(...exactKeys)
    ]);

    invalidateNextFyCarryCache(cleanFy);

    if (existing.student_id !== null) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, existing.date, { studentId: existing.student_id });
    }
    if (pmMinNo) {
      await recalculateLedgerBalances(db, "pm_cashier_book", `FY ${cleanFy}`, existing.date, { fromNo: pmMinNo });
    }
    if (canMinNo) {
      await recalculateLedgerBalances(db, "canteen_book", `FY ${cleanFy}`, existing.date, { fromNo: canMinNo });
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
