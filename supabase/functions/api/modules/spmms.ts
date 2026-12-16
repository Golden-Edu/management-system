// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - PM CASHIER, CANTEEN BOOK & RECONCILIATION (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/modules/spmms-pm.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  parseAccountingNum,
  generateUniqueId,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import {
  ensureStudentMoneyOpeningCarriedForward,
  getSchoolAndPmBalancesFast
} from "./spmms-money.ts";

class SpmmsBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpmmsBusinessError";
  }
}

function safeAmount(val: any): number {
  const num = parseAccountingNum(val);
  return num > 0 ? num : 0;
}

export async function readPmCashierMetaBundle(db: any, pmFy: string) {
  try {
    const res = await db.prepare(`
      SELECT table_name, total_rows, total_debit, total_credit
      FROM ledger_meta_stats
      WHERE fy = ? AND table_name IN ('pm_cashier_book', 'pm_cashier_book:Cashier 1', 'pm_cashier_book:Cashier 2')
    `).bind(pmFy).all();
    const rows = res?.results || [];
    if (rows.length > 0) {
      const map = new Map(rows.map((r: any) => [r.table_name, r]));
      const pick = (key: string) => {
        const r = map.get(key);
        const totalIn = parseFloat(r?.total_debit || 0);
        const totalOut = parseFloat(r?.total_credit || 0);
        return {
          totalRows: parseInt(r?.total_rows || 0, 10),
          totalIn,
          totalOut,
          balance: Math.round((totalIn - totalOut) * 100) / 100
        };
      };
      return {
        found: true,
        all: pick("pm_cashier_book"),
        cashier1: pick("pm_cashier_book:Cashier 1"),
        cashier2: pick("pm_cashier_book:Cashier 2")
      };
    }
    const tableExists = await db.prepare(
      `SELECT 1 as ok FROM ledger_meta_stats WHERE table_name = 'pm_cashier_book' OR table_name LIKE 'pm_cashier_book:%' LIMIT 1`
    ).first();
    if (tableExists) {
      const zero = { totalRows: 0, totalIn: 0, totalOut: 0, balance: 0 };
      return { found: true, all: { ...zero }, cashier1: { ...zero }, cashier2: { ...zero } };
    }
  } catch (e) { }
  return {
    found: false,
    all: { totalRows: 0, totalIn: 0, totalOut: 0, balance: 0 },
    cashier1: { totalRows: 0, totalIn: 0, totalOut: 0, balance: 0 },
    cashier2: { totalRows: 0, totalIn: 0, totalOut: 0, balance: 0 }
  };
}

export async function getPmCashierBookData(db: any, body: any, session: any) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const pmFy = `FY ${cleanFy}`;

    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const todayStr = getMyanmarDateString(body.date);
    const role = String(session?.role || "").trim().toLowerCase();

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const defaultLimit = isExport ? 5000 : 20;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || defaultLimit, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    let respFilter = "";
    if (role === "pm_cashier1") respFilter = "Cashier 1";
    else if (role === "pm_cashier2") respFilter = "Cashier 2";
    else if (body.responsibilityPerson) respFilter = String(body.responsibilityPerson).trim();

    const whereClauses = [`fy = ?`];
    const params: any[] = [pmFy];

    if (respFilter) { whereClauses.push(`responsibility_person = ?`); params.push(respFilter); }
    if (dateFrom)   { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)     { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      const p = `%${searchVal}%`;
      whereClauses.push(`(description ILIKE ? OR vr_no ILIKE ? OR responsibility_person ILIKE ? OR category ILIKE ?)`);
      params.push(p, p, p, p);
    }

    const whereSql = `WHERE ${whereClauses.join(" AND ")}`;
    const selectCols = `id, no, date, responsibility_person, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, created_at, uniqueid, is_locked`;
    const dataQuery = `
      SELECT ${selectCols}
      FROM pm_cashier_book
      ${whereSql}
      ORDER BY no DESC, id DESC
      LIMIT ? OFFSET ?
    `;

    if (isExport) {
      const exportBatch = [db.prepare(dataQuery).bind(...params, limit, offset)];
      if (page === 1) {
        exportBatch.push(db.prepare(`SELECT COUNT(id) as c FROM pm_cashier_book ${whereSql}`).bind(...params));
      }
      const expRes = await db.batch(exportBatch);
      const rows = expRes[0]?.results || [];
      const totalRows = (page === 1) ? (expRes[1]?.results[0]?.c || 0) : 0;
      return {
        success: true,
        data: rows.map((r: any) => ({ ...r, vrNo: r.vr_no || "", uniqueId: r.uniqueid })),
        totalRows,
        page,
        limit,
        stats: {}
      };
    }

    const hasFilter = Boolean(searchVal || dateFrom || dateTo);
    const metaBundle = await readPmCashierMetaBundle(db, pmFy);

    const todayWhere = respFilter ? `WHERE fy = ? AND date = ? AND responsibility_person = ?` : `WHERE fy = ? AND date = ?`;
    const todayParams = respFilter ? [pmFy, todayStr, respFilter] : [pmFy, todayStr];

    const concurrentTasks: any[] = [
      db.prepare(dataQuery).bind(...params, limit, offset).all(),
      db.prepare(`
        SELECT COALESCE(SUM(debit), 0) as "todayIn", COALESCE(SUM(credit), 0) as "todayOut"
        FROM pm_cashier_book ${todayWhere}
      `).bind(...todayParams).first()
    ];

    if (hasFilter || !metaBundle.found) {
      concurrentTasks.push(
        db.prepare(`SELECT COUNT(id) as c FROM pm_cashier_book ${whereSql}`).bind(...params).first()
      );
    }

    const [rowsRes, todayRes, countRes] = await Promise.all(concurrentTasks);
    const rawRows = rowsRes?.results || [];
    const todayIn = parseFloat(todayRes?.todayIn || 0);
    const todayOut = parseFloat(todayRes?.todayOut || 0);
    const todayBalance = Math.round((todayIn - todayOut) * 100) / 100;

    let allStats = metaBundle.all;
    let c1Stats = metaBundle.cashier1;
    let c2Stats = metaBundle.cashier2;

    if (!metaBundle.found) {
      const fbRes = await db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(debit), 0) as "totalIn",
          COALESCE(SUM(credit), 0) as "totalOut",
          COALESCE(SUM(CASE WHEN responsibility_person = 'Cashier 1' THEN debit ELSE 0 END), 0) as "c1In",
          COALESCE(SUM(CASE WHEN responsibility_person = 'Cashier 1' THEN credit ELSE 0 END), 0) as "c1Out",
          COALESCE(SUM(CASE WHEN responsibility_person = 'Cashier 2' THEN debit ELSE 0 END), 0) as "c2In",
          COALESCE(SUM(CASE WHEN responsibility_person = 'Cashier 2' THEN credit ELSE 0 END), 0) as "c2Out"
        FROM pm_cashier_book WHERE fy = ?
      `).bind(pmFy).first() || {};

      const totIn = parseFloat(fbRes.totalIn || 0), totOut = parseFloat(fbRes.totalOut || 0);
      const c1In = parseFloat(fbRes.c1In || 0), c1Out = parseFloat(fbRes.c1Out || 0);
      const c2In = parseFloat(fbRes.c2In || 0), c2Out = parseFloat(fbRes.c2Out || 0);

      allStats = { totalRows: parseInt(fbRes.totalRows || 0, 10), totalIn: totIn, totalOut: totOut, balance: totIn - totOut };
      c1Stats = { totalRows: 0, totalIn: c1In, totalOut: c1Out, balance: c1In - c1Out };
      c2Stats = { totalRows: 0, totalIn: c2In, totalOut: c2Out, balance: c2In - c2Out };
    }

    const activeScopeStats = respFilter === "Cashier 1" ? c1Stats : (respFilter === "Cashier 2" ? c2Stats : allStats);
    const totalRows = (hasFilter || !metaBundle.found)
      ? parseInt(countRes?.c || 0, 10)
      : activeScopeStats.totalRows;

    return {
      success: true,
      data: rawRows.map((r: any) => ({ ...r, vrNo: r.vr_no || "", uniqueId: r.uniqueid })),
      totalRows,
      page,
      limit,
      stats: {
        totalIn: activeScopeStats.totalIn,
        totalOut: activeScopeStats.totalOut,
        balance: activeScopeStats.balance,
        totalRows,
        allTotalIn: allStats.totalIn,
        allTotalOut: allStats.totalOut,
        allBalance: allStats.balance,
        allEntriesCount: allStats.totalRows,
        cashier1: c1Stats,
        cashier2: c2Stats,
        todayIn,
        todayOut,
        todayBalance,
        todayDate: todayStr
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function savePmCashierBookEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));
    const cleanFy = fy.replace(/^FY\s*/i, "");

    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const rawCore = body.uniqueId
      ? String(body.uniqueId).trim().replace(/^(STM_|PMC_|CAN_)+/i, "")
      : generateUniqueId("").replace(/^_/, "");
    const pmcUniqueId = `PMC_${rawCore}`;
    const stmUniqueId = `STM_${rawCore}`;

    const category = String(body.category || "PM Withdraw").trim();
    const credit = safeAmount(body.credit);
    const debit = safeAmount(body.debit);
    const studentId = parseInt(body.studentId, 10) || null;
    const stuFyid = String(body.fyid || "").trim();
    const method = String(body.method || "Cash").trim() || "Cash";

    const role = String(session?.role || "").trim().toLowerCase();
    let respPerson = body.responsibilityPerson || "Cashier 1";
    if (role === "pm_cashier1") respPerson = "Cashier 1";
    else if (role === "pm_cashier2") respPerson = "Cashier 2";

    let finalDescription = String(body.description || "").trim();
    if (category === "PM Withdraw" && studentId && studentId > 0) {
      const stuPrefix = body.studentName
        ? `[${stuFyid || "ID " + studentId}] ${body.studentName}`.trim()
        : `[ID ${studentId}]`;

      if (!finalDescription.includes(stuPrefix) && !(body.studentName && finalDescription.includes(body.studentName))) {
        finalDescription = finalDescription
          ? `${stuPrefix} - ${finalDescription}`
          : `${stuPrefix} - မုန့်ဖိုးထုတ်ပေးငွေ`;
      }
    }

    const sql = getSqlClient();
    const txOut = await sql.begin(async (tx: any) => {
      // Serialize concurrent operations for this cashier & student wallet
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`pm_cashier:${fy}:${respPerson}`}))`;
      if (studentId && studentId > 0) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${cleanFy}:${studentId}`}))`;
      }

      const existingRows = await tx`
        SELECT id, no, vr_no, fy, date, category, responsibility_person, debit, credit
        FROM pm_cashier_book
        WHERE uniqueid = ${pmcUniqueId}
        FOR UPDATE
      `;
      const existingPmc = existingRows[0] || null;

      let preservedPmcNo: number | null = null;
      let preservedPmcVrNo: string | null = null;
      let preservedStmNo: number | null = null;

      let oldPmcDate: string | null = null;
      let oldPmcFy: string | null = null;
      let oldPmcNo: number | null = null;
      let oldPmcResp: string | null = null;
      let oldPmcCredit = 0;
      let oldPmcDebit = 0;

      let oldStudentId: number | null = null;
      let oldStmNo: number | null = null;
      let oldStmDate: string | null = null;
      let oldStmCredit = 0;

      if (existingPmc) {
        if (!body.isUpdate) {
          return {
            duplicate: true,
            uniqueId: pmcUniqueId,
            vrNo: existingPmc.vr_no || body.vrNo || ""
          };
        }

        const isCashierRole = (role === "pm_cashier1" || role === "pm_cashier2");
        const todayStr = getMyanmarDateString();
        const isWrongOwner =
          (role === "pm_cashier1" && existingPmc.responsibility_person !== "Cashier 1") ||
          (role === "pm_cashier2" && existingPmc.responsibility_person !== "Cashier 2");

        if (!isCashierRole || isWrongOwner || existingPmc.date !== todayStr || existingPmc.category === "Float Receive") {
          throw new SpmmsBusinessError(
            "ပြင်ဆင်ခွင့် မရှိပါ! ယနေ့ရက်စွဲအတွင်း သက်ဆိုင်ရာ PM Cashier ကိုယ်တိုင်သာ ပြင်ဆင်ခွင့်ရှိပါသည်။"
          );
        }

        oldPmcDate = existingPmc.date || entryDate;
        oldPmcFy = existingPmc.fy ? normalizeFyStr(existingPmc.fy) : fy;
        oldPmcNo = existingPmc.no ? parseInt(existingPmc.no, 10) : null;
        oldPmcResp = existingPmc.responsibility_person || "";
        oldPmcDebit = parseFloat(existingPmc.debit || 0);
        oldPmcCredit = parseFloat(existingPmc.credit || 0);
        if (oldPmcFy === fy && oldPmcNo) preservedPmcNo = oldPmcNo;
        preservedPmcVrNo = existingPmc.vr_no || null;

        const existingStmRows = await tx`
          SELECT id, no, fy, date, student_id, credit
          FROM student_money
          WHERE uniqueid IN (${stmUniqueId}, ${pmcUniqueId})
          FOR UPDATE
          LIMIT 1
        `;
        const existingStm = existingStmRows[0] || null;
        if (existingStm) {
          oldStmDate = existingStm.date || oldPmcDate;
          oldStmNo = existingStm.no ? parseInt(existingStm.no, 10) : null;
          oldStudentId = existingStm.student_id ? parseInt(existingStm.student_id, 10) : null;
          oldStmCredit = parseFloat(existingStm.credit || 0);
          if (oldStudentId && oldStudentId !== studentId) {
            await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${cleanFy}:${oldStudentId}`}))`;
          }
          const exStmCleanFy = existingStm.fy ? String(existingStm.fy).replace(/^FY\s*/i, "") : cleanFy;
          if (exStmCleanFy === cleanFy && oldStmNo) preservedStmNo = oldStmNo;
        }
      }

      // Compute authoritative cashier cash-in-hand inside transaction
      const cashierBalRows = await tx`
        SELECT COALESCE(SUM(debit - credit), 0) as bal
        FROM pm_cashier_book
        WHERE fy = ${fy} AND responsibility_person = ${respPerson}
      `;
      let curCashierBal = parseFloat(cashierBalRows[0]?.bal || 0);
      if (existingPmc && oldPmcFy === fy && oldPmcResp === respPerson) {
        curCashierBal = curCashierBal - oldPmcDebit + oldPmcCredit;
      }

      if (credit > 0 && credit > Math.round(curCashierBal * 100) / 100) {
        throw new SpmmsBusinessError(
          `${respPerson} တွင် ငွေသားလက်ကျန် (${curCashierBal.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${credit.toLocaleString("en-US")} MMK) ထုတ်ပေး/ပြန်လွှဲခွင့် မပြုပါ!`
        );
      }

      // Compute authoritative student wallet balance inside transaction
      if (category === "PM Withdraw" && studentId && studentId > 0 && credit > 0) {
        const walletRows = await tx`
          SELECT net_balance as bal
          FROM student_wallet_balances
          WHERE fy = ${cleanFy} AND student_id = ${studentId}
          FOR UPDATE
        `;
        let curStuBal = walletRows[0]
          ? parseFloat(walletRows[0].bal || 0)
          : parseFloat((await tx`
              SELECT COALESCE(SUM(debit - credit), 0) as bal
              FROM student_money
              WHERE fy = ${cleanFy} AND student_id = ${studentId}
            `)[0]?.bal || 0);

        if (existingPmc && oldStudentId === studentId) {
          curStuBal += oldStmCredit;
        }
        if (credit > Math.round(curStuBal * 100) / 100) {
          throw new SpmmsBusinessError(
            `မုန့်ဖိုးထုတ်ပေးခွင့် မပြုပါ! ကျောင်းသားတွင် လက်ရှိမုန့်ဖိုးလက်ကျန် (${curStuBal.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${credit.toLocaleString("en-US")} MMK) ပိုမိုထုတ်ယူခွင့် မရှိပါ။`
          );
        }
      }

      const noPm = preservedPmcNo || await generateFyNo(db, "pm_cashier_book", fy);
      const vrPm = preservedPmcVrNo || body.vrNo || await generateVoucherNo(db, "pm_cashier_book", "PMC", entryDate);
      const createdByName = session?.name || "PM Cashier";

      if (existingPmc) {
        await tx`DELETE FROM pm_cashier_book WHERE uniqueid IN (${pmcUniqueId}, ${stmUniqueId})`;
        await tx`DELETE FROM student_money WHERE uniqueid IN (${stmUniqueId}, ${pmcUniqueId})`;
      }

      await tx`
        INSERT INTO pm_cashier_book (
          no, date, responsibility_person, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
        ) VALUES (
          ${noPm}, ${entryDate}, ${respPerson}, ${category}, ${finalDescription}, ${method},
          ${debit}, ${credit}, 0, ${vrPm}, ${my}, ${fy}, ${createdByName}, ${pmcUniqueId}
        )
      `;

      if (category === "PM Withdraw" && studentId && studentId > 0 && credit > 0) {
        const noStu = preservedStmNo || await generateFyNo(db, "student_money", cleanFy);
        const stuName = body.studentName ? `[${stuFyid}] ${body.studentName}` : `[ID ${studentId}]`;
        const desc = `[PM Cashier - ${respPerson}] Withdraw: ${finalDescription}`.trim();

        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, ${studentId}, ${stuFyid}, ${stuName},
            ${body.studentClass || ""}, ${method}, 0, ${credit}, 0, ${desc}, ${createdByName}, ${stmUniqueId}
          )
        `;
      } else if (category === "Return to Finance" && credit > 0) {
        const noStu = preservedStmNo || await generateFyNo(db, "student_money", cleanFy);
        const desc = `[PM Cashier] Return Cash from ${respPerson}: ${body.description || ""}`.trim();

        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, NULL, 'RETURN', ${`[Return] Finance Vault (${respPerson})`},
            'Vault Return', ${method}, ${credit}, 0, 0, ${desc}, ${createdByName}, ${stmUniqueId}
          )
        `;
      }

      return {
        duplicate: false,
        noPm,
        vrPm,
        oldPmcFy,
        oldPmcDate,
        oldPmcNo,
        oldStudentId,
        oldStmDate
      };
    });

    if (txOut.duplicate) {
      return {
        success: true,
        message: "ဤစာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: txOut.uniqueId,
        vrNo: txOut.vrNo
      };
    }

    if (txOut.oldPmcFy && txOut.oldPmcFy !== fy) {
      await recalculateLedgerBalances(db, "pm_cashier_book", txOut.oldPmcFy, txOut.oldPmcDate, txOut.oldPmcNo ? { fromNo: txOut.oldPmcNo } : {});
    }
    const minPmcDate = (txOut.oldPmcDate && txOut.oldPmcDate < entryDate) ? txOut.oldPmcDate : entryDate;
    await recalculateLedgerBalances(db, "pm_cashier_book", fy, minPmcDate, { fromNo: txOut.noPm });

    if (txOut.oldStudentId && txOut.oldStudentId !== studentId) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, txOut.oldStmDate || entryDate, { studentId: txOut.oldStudentId });
    }
    if (category === "PM Withdraw" && studentId && studentId > 0) {
      const minStmDate = (txOut.oldStmDate && txOut.oldStmDate < entryDate) ? txOut.oldStmDate : entryDate;
      await recalculateLedgerBalances(db, "student_money", cleanFy, minStmDate, { studentId });
    }

    return { success: true, uniqueId: pmcUniqueId, vrNo: txOut.vrPm };
  } catch (err: any) {
    if (err?.name === "SpmmsBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deletePmCashierBookEntry(db: any, session: any, body: any) {
  try {
    const uid = body.uniqueId;
    if (!uid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      "SELECT no, fy, date, category, responsibility_person, uniqueid FROM pm_cashier_book WHERE uniqueid = ?"
    ).bind(uid).first();
    if (!existing) return { success: false, message: "ဖျက်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const role = String(session?.role || "").trim().toLowerCase();
    const isCashierRole = (role === "pm_cashier1" || role === "pm_cashier2");
    const todayStr = getMyanmarDateString();

    if (!isCashierRole) {
      return {
        success: false,
        message: "ဖျက်ခွင့် မရှိပါ! ဤစာရင်းအား သက်ဆိုင်ရာ PM Cashier ကိုယ်တိုင်မှလွဲ၍ မည်သူမျှ (Admin အပါအဝင်) ဖျက်ခွင့် မရှိပါ။"
      };
    }
    if (existing.date !== todayStr) {
      return {
        success: false,
        message: "ဖျက်ခွင့် မရှိပါ! နေ့စဥ်စာရင်းချုပ်ပြီး နောက်နေ့သို့ ကူးပြောင်းသွားသော စာရင်းဟောင်းများကို မည်သူမှ ဖျက်ပိုင်ခွင့် မရှိတော့ပါ။"
      };
    }
    if (existing.category === "Float Receive") {
      return {
        success: false,
        message: "Finance မှ လွှဲပေးထားသော အရင်းငွေစာရင်း (Float Receive) ကို ငွေကိုင်မှ ဖျက်ပိုင်ခွင့် လုံးဝမရှိပါ။"
      };
    }
    if (role === "pm_cashier1" && existing.responsibility_person !== "Cashier 1") {
      return { success: false, message: "Cashier 1 ၏ စာရင်း မဟုတ်သဖြင့် ဖျက်ခွင့်မရှိပါ။" };
    }
    if (role === "pm_cashier2" && existing.responsibility_person !== "Cashier 2") {
      return { success: false, message: "Cashier 2 ၏ စာရင်း မဟုတ်သဖြင့် ဖျက်ခွင့်မရှိပါ။" };
    }

    const coreId = uid.replace(/^(STM_|PMC_|CAN_|POS_|SETTLE_)+/i, "");
    const exactKeys = [uid, coreId, `STM_${coreId}`, `PMC_${coreId}`, `STM_PMC_${coreId}`, `PMC_STM_${coreId}`];
    const placeholders = exactKeys.map(() => "?").join(",");

    const linkedStm = await db.prepare(
      `SELECT student_id FROM student_money WHERE uniqueid IN (${placeholders}) LIMIT 1`
    ).bind(...exactKeys).first();

    await db.batch([
      db.prepare(`DELETE FROM pm_cashier_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM student_money WHERE uniqueid IN (${placeholders})`).bind(...exactKeys)
    ]);

    const cleanFy = existing.fy ? existing.fy.replace(/^FY\s*/i, "") : getCurrentAcademicYear();
    const pmNo = existing.no ? parseInt(existing.no, 10) : null;
    await recalculateLedgerBalances(db, "pm_cashier_book", `FY ${cleanFy}`, existing.date, pmNo ? { fromNo: pmNo } : {});

    if (linkedStm && linkedStm.student_id !== null) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, existing.date, { studentId: linkedStm.student_id });
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenBookData(db: any, body: any) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const canFy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : 200;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10) || 20));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const whereClauses = [`fy = ?`];
    const params: any[] = [canFy];

    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      const p = `%${searchVal}%`;
      whereClauses.push(`(description ILIKE ? OR category ILIKE ? OR vr_no ILIKE ? OR method ILIKE ?)`);
      params.push(p, p, p, p);
    }

    const whereSql = `WHERE ${whereClauses.join(" AND ")}`;
    const selectCols = `id, no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, created_at, uniqueid, is_locked`;
    const dataQuery = `
      SELECT ${selectCols}
      FROM canteen_book
      ${whereSql}
      ORDER BY no DESC, id DESC
      LIMIT ? OFFSET ?
    `;

    if (isExport) {
      const expBatch = [db.prepare(dataQuery).bind(...params, limit, offset)];
      if (page === 1) {
        expBatch.push(db.prepare(`SELECT COUNT(id) as c FROM canteen_book ${whereSql}`).bind(...params));
      }
      const expRes = await db.batch(expBatch);
      const rows = expRes[0]?.results || [];
      const totalRows = (page === 1) ? parseInt(expRes[1]?.results?.[0]?.c || 0, 10) : 0;
      return {
        success: true,
        data: rows.map((r: any) => ({ ...r, vrNo: r.vr_no || "", uniqueId: r.uniqueid })),
        totalRows,
        page,
        limit
      };
    }

    const [statsRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(debit), 0) as "totalDebit",
          COALESCE(SUM(credit), 0) as "totalCredit",
          COALESCE(SUM(CASE WHEN method = 'Cash' THEN 0 ELSE debit END - credit), 0) as "receivableBalance"
        FROM canteen_book
        ${whereSql}
      `).bind(...params),
      db.prepare(dataQuery).bind(...params, limit, offset)
    ]);

    const st = statsRes?.results?.[0] || {};
    const rows = rowsRes?.results || [];

    return {
      success: true,
      data: rows.map((r: any) => ({ ...r, vrNo: r.vr_no || "", uniqueId: r.uniqueid })),
      totalRows: parseInt(st.totalRows || 0, 10),
      page,
      limit,
      stats: {
        totalDebit: parseFloat(st.totalDebit || 0),
        totalCredit: parseFloat(st.totalCredit || 0),
        balance: parseFloat(st.receivableBalance || 0)
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveCanteenBookEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));
    const cleanFy = fy.replace(/^FY\s*/i, "");

    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const rawCore = body.uniqueId
      ? String(body.uniqueId).trim().replace(/^(STM_|PMC_|CAN_)+/i, "")
      : generateUniqueId("").replace(/^_/, "");
    const canUniqueId = `CAN_${rawCore}`;
    const stmUniqueId = `STM_${rawCore}`;

    const category = String(body.category || "POS Sales").trim();
    const debit = safeAmount(body.debit);
    const studentId = parseInt(body.studentId, 10) || null;
    const method = String(body.method || "Transfer").trim() || "Transfer";

    if (debit <= 0) return { success: false, message: "ရောင်းရငွေ ပမာဏကို အတိအကျ ထည့်သွင်းပါ။" };

    const sql = getSqlClient();
    const txOut = await sql.begin(async (tx: any) => {
      if (studentId && studentId > 0) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${cleanFy}:${studentId}`}))`;
      }

      const existingRows = await tx`
        SELECT id, vr_no FROM canteen_book WHERE uniqueid = ${canUniqueId} LIMIT 1
      `;
      if (existingRows[0] && !body.isUpdate) {
        return { duplicate: true, uniqueId: canUniqueId, vrNo: existingRows[0].vr_no || body.vrNo || "" };
      }

      if (category === "POS Sales" && studentId && studentId > 0) {
        const walletRows = await tx`
          SELECT net_balance as bal
          FROM student_wallet_balances
          WHERE fy = ${cleanFy} AND student_id = ${studentId}
          FOR UPDATE
        `;
        const curStuBal = walletRows[0]
          ? parseFloat(walletRows[0].bal || 0)
          : parseFloat((await tx`
              SELECT COALESCE(SUM(debit - credit), 0) as bal
              FROM student_money
              WHERE fy = ${cleanFy} AND student_id = ${studentId}
            `)[0]?.bal || 0);

        if (debit > curStuBal) {
          throw new SpmmsBusinessError(
            `ကန်တင်းအရောင်း မအောင်မြင်ပါ! ကျောင်းသားတွင် မုန့်ဖိုးလက်ကျန် (${curStuBal.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${debit.toLocaleString("en-US")} MMK) ပိုမိုဖြတ်တောက်၍ မရပါ။`
          );
        }
      }

      const noCan = await generateFyNo(db, "canteen_book", fy);
      const vrCan = body.vrNo || await generateVoucherNo(db, "canteen_book", "CAN", entryDate);
      const createdByName = session?.name || "System";

      await tx`
        INSERT INTO canteen_book (
          no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
        ) VALUES (
          ${noCan}, ${entryDate}, ${category}, ${body.description || ""}, ${method},
          ${debit}, 0, 0, ${vrCan}, ${my}, ${fy}, ${createdByName}, ${canUniqueId}
        )
      `;

      if (category === "POS Sales" && studentId && studentId > 0) {
        const noStu = await generateFyNo(db, "student_money", cleanFy);
        const stuName = body.studentName ? `[${body.fyid}] ${body.studentName}` : `[ID ${studentId}]`;
        const desc = `[Canteen] POS Sales: ${body.description || ""}`.trim();

        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, ${studentId}, ${body.fyid || ""}, ${stuName},
            ${body.studentClass || ""}, ${method}, 0, ${debit}, 0, ${desc}, ${createdByName}, ${stmUniqueId}
          )
        `;
      }

      return { duplicate: false, noCan };
    });

    if (txOut.duplicate) {
      return {
        success: true,
        message: "ဤစာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: txOut.uniqueId,
        vrNo: txOut.vrNo
      };
    }

    await recalculateLedgerBalances(db, "canteen_book", fy, entryDate, { fromNo: txOut.noCan });
    if (category === "POS Sales" && studentId && studentId > 0) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, entryDate, { studentId });
    }

    return { success: true, uniqueId: canUniqueId };
  } catch (err: any) {
    if (err?.name === "SpmmsBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deleteCanteenBookEntry(db: any, session: any, body: any) {
  try {
    const uid = body.uniqueId;
    if (!uid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      "SELECT no, fy, date, category, description, uniqueid FROM canteen_book WHERE uniqueid = ?"
    ).bind(uid).first();
    if (!existing) return { success: false, message: "ဖျက်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const coreId = uid.replace(/^(STM_|PMC_|CAN_|POS_|SETTLE_|CAN_SETTLE_|PCB_)+/i, "");
    const exactKeys = [
      uid, coreId, `CAN_${coreId}`, `STM_${coreId}`, `STM_CAN_${coreId}`,
      `POS_${coreId}`, `PCB_${coreId}`, `SETTLE_${coreId}`, `CAN_SETTLE_${coreId}`
    ];
    const placeholders = exactKeys.map(() => "?").join(",");

    const [linkedOrdersRes, pcbRow, linkedStm] = await Promise.all([
      db.prepare(`SELECT items_summary FROM pos_sales_orders WHERE uniqueid IN (${placeholders})`).bind(...exactKeys).all(),
      db.prepare(`SELECT no, date, fy FROM pos_cash_book WHERE uniqueid IN (${placeholders}) LIMIT 1`).bind(...exactKeys).first(),
      db.prepare(`SELECT student_id FROM student_money WHERE uniqueid IN (${placeholders}) LIMIT 1`).bind(...exactKeys).first()
    ]);

    const linkedOrders = linkedOrdersRes?.results || [];

    const batch = [
      db.prepare(`DELETE FROM canteen_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM student_money WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM pos_sales_orders WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM pos_cash_book WHERE uniqueid IN (${placeholders})`).bind(...exactKeys),
      db.prepare(`DELETE FROM canteen_settlements WHERE uniqueid IN (${placeholders})`).bind(...exactKeys)
    ];

    // Restore stock if a POS sales order was deleted
    for (const order of linkedOrders) {
      const summary = String(order.items_summary || "");
      const parts = summary.split(",").map((s: string) => s.trim()).filter(Boolean);
      for (const part of parts) {
        const m = part.match(/^(.+?)\s*x\s*(\d+(?:\.\d+)?)$/i);
        if (m) {
          const itemName = m[1].trim();
          const qty = parseFloat(m[2]) || 0;
          if (itemName && qty > 0) {
            batch.push(
              db.prepare(`
                UPDATE pos_items_master
                SET current_stock = current_stock + ?, updated_at = NOW()
                WHERE LOWER(TRIM(item_name)) = LOWER(TRIM(?))
              `).bind(qty, itemName)
            );
          }
        }
      }
    }

    await db.batch(batch);

    const cleanFy = existing.fy ? existing.fy.replace(/^FY\s*/i, "") : getCurrentAcademicYear();
    const canNo = existing.no ? parseInt(existing.no, 10) : null;
    await recalculateLedgerBalances(db, "canteen_book", `FY ${cleanFy}`, existing.date, canNo ? { fromNo: canNo } : {});

    if (pcbRow) {
      const pcbFy = pcbRow.fy || `FY ${cleanFy}`;
      const pcbNo = pcbRow.no ? parseInt(pcbRow.no, 10) : null;
      await recalculateLedgerBalances(db, "pos_cash_book", pcbFy, pcbRow.date || existing.date, pcbNo ? { fromNo: pcbNo } : {});
    }

    if (linkedStm && linkedStm.student_id !== null) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, existing.date, { studentId: linkedStm.student_id });
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getSpmmsReconciliation(db: any, body: any) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);

    const meta = await getSchoolAndPmBalancesFast(db, cleanFy);

    const totalVirtual = meta.schoolTrustBal;
    const totalCashier = meta.pmCashierCash;
    const totalFinance = Math.round((totalVirtual - totalCashier) * 100) / 100;
    const totalPhysicalCash = Math.round((totalFinance + totalCashier) * 100) / 100;

    const variance = totalVirtual - totalPhysicalCash;
    const isMatched = Math.abs(variance) < 0.01;

    return {
      success: true,
      data: {
        totalVirtual,
        totalFinance,
        totalCashier,
        totalPhysicalCash,
        variance,
        isMatched
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
