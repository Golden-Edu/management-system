// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MAIN INCOME BOOK HANDLER (POSTGRESQL V2.5 PRO)
 * File: supabase/functions/api/modules/income.ts
 *
 * Integrations:
 *   - `income` (Main Income Book) with `coa_id` resolution & `student_id` mapping
 *   - `ca_cash` / `ca_bank` (Cashier individual mirror entries)
 *   - `cash` / `bank` (Daily Income Rollup for gross inflows)
 *   - `office` / `ca_office` (Student Refund payouts via Clearing 9003)
 *   - `journal_entries` / `journal_lines` (Double-entry Trial Balance sync)
 */

import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getCurrentAcademicYear,
  getMonthYearLabel,
  normalizeFyStr,
  getFyShortCode,
  sanitizeFyidStr,
  parseCleanIntId,
  parseAccountingNum,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  generateUniqueId
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import { resolveCoaForEntry } from "./coa.ts";
import { postBalancedJournalEntry, deleteJournalEntryBySourceUid } from "./journal.ts";

function makeRecalcQueue() {
  const targets = new Map<string, any>();
  return {
    add(table: string, fy: any, date: any, fromNo: any = null) {
      if (!table || table === "income" || !fy) return;
      if (!date && !fromNo) return;
      const key = `${table}|${normalizeFyStr(fy).replace(/^FY\s*/i, "")}`;
      const parsedNo = (fromNo && parseInt(fromNo, 10) > 0) ? parseInt(fromNo, 10) : null;
      const existing = targets.get(key);
      if (!existing) {
        targets.set(key, { table, fy, date: date || null, fromNo: parsedNo });
      } else {
        if (date && (!existing.date || date < existing.date)) existing.date = date;
        if (parsedNo && (!existing.fromNo || parsedNo < existing.fromNo)) existing.fromNo = parsedNo;
      }
    },
    async flush(db: any) {
      for (const { table, fy, date, fromNo } of targets.values()) {
        await recalculateLedgerBalances(db, table, fy, date, fromNo ? { fromNo } : {});
      }
    }
  };
}

function formatDDMMYY(entryDate: any): string {
  const parts = String(entryDate || "").split("-");
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1]}-${parts[0].slice(-2)}`;
  }
  return entryDate || "";
}

function incrementVoucherNoStr(vrNo: any): string {
  const m = String(vrNo || "").match(/^(.*-)(\d+)$/);
  if (!m) return vrNo;
  const nextNum = parseInt(m[2], 10) + 1;
  return `${m[1]}${String(nextNum).padStart(m[2].length, "0")}`;
}

function buildStudentDetailedDesc(body: any, prefix: any): string {
  const studentId = parseCleanIntId(body.id || body.studentId);
  let name = String(body.fyidName || body.name || "").trim();
  if (name.includes("]")) {
    const parts = name.split("]");
    name = parts.length > 1 ? parts[1].trim() : name;
  }

  const className = String(body.class || "").trim();
  const category = String(body.category || "").trim();
  const subCat = String(body.subCategory || body.sub_category || body.accountName || "").trim();

  const details: string[] = [];
  if (studentId > 0) details.push(`ID ${studentId}`);
  if (name) details.push(name);
  if (className) details.push(className);
  if (category) details.push(category);

  const mainInfo = details.join(" ");
  const fullDesc = subCat ? `${mainInfo} - ${subCat}` : mainInfo;
  return prefix ? `[${prefix}] ${fullDesc}` : fullDesc;
}

function createInsertIncomeStatement(db: any, p: any, isMigration = false) {
  const normFy = normalizeFyStr(p.fy);
  const onConflictClause = isMigration
    ? `ON CONFLICT (uniqueid) DO UPDATE SET
        no = EXCLUDED.no, effect_date = EXCLUDED.effect_date, date = EXCLUDED.date, fy = EXCLUDED.fy,
        student_id = EXCLUDED.student_id, fyid = EXCLUDED.fyid, fyid_name = EXCLUDED.fyid_name,
        class = EXCLUDED.class, category = EXCLUDED.category, sub_category = EXCLUDED.sub_category,
        method = EXCLUDED.method, debit = EXCLUDED.debit, credit = EXCLUDED.credit,
        aut_amount = EXCLUDED.aut_amount, promo = EXCLUDED.promo, my = EXCLUDED.my, vr_no = EXCLUDED.vr_no,
        remark = EXCLUDED.remark, coa_id = EXCLUDED.coa_id, account_code = EXCLUDED.account_code, account_type = EXCLUDED.account_type`
    : "";

  return db.prepare(`
    INSERT INTO income (
      no, effect_date, date, fy, student_id, fyid, fyid_name, class,
      category, sub_category, method, debit, credit, aut_amount, promo,
      my, vr_no, remark, created_by, created_at, uniqueid,
      coa_id, account_code, account_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
    ${onConflictClause}
  `).bind(
    p.no, p.effDate, p.entryDate, normFy, p.studentId, p.fyid, p.fyidName,
    p.class, p.category, p.subCategory, p.method, p.debit, p.credit,
    p.autAmount, p.promo, p.my, p.vrNo, p.remark, p.createdBy, p.uniqueid,
    p.coaId || 0, p.accountCode || "", p.accountType || "REVENUE"
  );
}

function formatIncomeRow(row: any, activeFy: string) {
  const uid = String(row.uniqueid || "");
  const isAutoLocked = Boolean(
    row.is_locked ||
    uid.startsWith("INCMAIN_") ||
    uid.startsWith("INCCASHIER_") ||
    uid.startsWith("DAILY_INC_")
  );

  const subCat = row.sub_category || "";
  const stuId = parseCleanIntId(row.student_id || row.id);
  return {
    id: stuId,
    studentId: stuId,
    rowId: row.id,
    no: Math.floor(parseFloat(row.no || row.id || 1)),
    effDate: row.effect_date || row.date || "",
    effectDate: row.effect_date || row.date || "",
    date: row.date || "",
    fy: normalizeFyStr(row.fy || activeFy),
    fyid: sanitizeFyidStr(row.fyid || ""),
    fyidName: row.fyid_name || "",
    class: row.class || "",
    category: row.category || "",
    subCategory: subCat,
    sub_category: subCat,
    accountName: subCat,
    method: row.method || "Cash",
    debit: parseFloat(row.debit || 0),
    credit: parseFloat(row.credit || 0),
    autAmount: parseFloat(row.aut_amount || 0),
    promo: row.promo || "",
    my: row.my || "",
    vrNo: row.vr_no || "",
    remark: row.remark || "",
    uniqueId: uid || `INC_${row.id}`,
    coaId: parseInt(row.coa_id || 0, 10),
    accountCode: row.account_code || "",
    accountType: row.account_type || "REVENUE",
    isLocked: isAutoLocked
  };
}

async function getIncomeMetaStats(db: any, isAllFy: boolean, activeFy: string) {
  try {
    if (!isAllFy) {
      const row = await db.prepare(
        `SELECT total_rows, total_debit, total_credit FROM ledger_meta_stats WHERE table_name = 'income' AND fy = ?`
      ).bind(activeFy).first();
      if (row) {
        return {
          found: true,
          totalRows: parseInt(row.total_rows || 0, 10),
          totalIncome: parseFloat(row.total_credit || 0),
          totalExpense: parseFloat(row.total_debit || 0)
        };
      }
      const anyStat = await db.prepare(
        `SELECT 1 as ok FROM ledger_meta_stats WHERE table_name = 'income' LIMIT 1`
      ).first();
      if (anyStat) {
        return { found: true, totalRows: 0, totalIncome: 0, totalExpense: 0 };
      }
    } else {
      const row = await db.prepare(`
        SELECT COUNT(fy) as "fyCnt",
               COALESCE(SUM(total_rows), 0) as total_rows,
               COALESCE(SUM(total_debit), 0) as total_debit,
               COALESCE(SUM(total_credit), 0) as total_credit
        FROM ledger_meta_stats
        WHERE table_name = 'income'
      `).first();
      if (row && parseInt(row.fyCnt || 0, 10) > 0) {
        return {
          found: true,
          totalRows: parseInt(row.total_rows || 0, 10),
          totalIncome: parseFloat(row.total_credit || 0),
          totalExpense: parseFloat(row.total_debit || 0)
        };
      }
    }
  } catch (_e) { }

  const fallbackRow = !isAllFy
    ? await db.prepare(`
        SELECT COUNT(id) as cnt, COALESCE(SUM(credit), 0) as "totalIncome", COALESCE(SUM(debit), 0) as "totalExpense"
        FROM income WHERE fy = ?
      `).bind(activeFy).first()
    : await db.prepare(`
        SELECT COUNT(id) as cnt, COALESCE(SUM(credit), 0) as "totalIncome", COALESCE(SUM(debit), 0) as "totalExpense"
        FROM income
      `).first();

  return {
    found: true,
    totalRows: parseInt(fallbackRow?.cnt || 0, 10),
    totalIncome: parseFloat(fallbackRow?.totalIncome || 0),
    totalExpense: parseFloat(fallbackRow?.totalExpense || 0)
  };
}

export async function getIncomeData(db: any, body: any) {
  try {
    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const categoryFilter = String(body.category || "").trim();
    const methodFilter = String(body.method || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : 200;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10) || 20));
    const offset = (page - 1) * limit;

    const isAllFy = String(body.fy || "").trim().toLowerCase() === "all";
    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);

    let totalIncome = 0;
    let totalExpense = 0;
    let metaTotalRows = 0;

    if (!isExport) {
      const metaStats = await getIncomeMetaStats(db, isAllFy, activeFy);
      totalIncome = metaStats.totalIncome;
      totalExpense = metaStats.totalExpense;
      metaTotalRows = metaStats.totalRows;
    }

    const balance = Math.round((totalIncome - totalExpense) * 100) / 100;

    const baseSelectCols = `id, no, effect_date, date, fy, student_id, fyid, fyid_name, class, category, sub_category, method, debit, credit, aut_amount, promo, my, vr_no, remark, uniqueid, is_locked, coa_id, account_code, account_type`;
    const baseWhere = !isAllFy ? [`fy = ?`] : [];
    const baseParams: any[] = !isAllFy ? [activeFy] : [];

    if (dateFrom) { baseWhere.push(`date >= ?`); baseParams.push(dateFrom); }
    if (dateTo)   { baseWhere.push(`date <= ?`); baseParams.push(dateTo); }
    if (categoryFilter && categoryFilter.toLowerCase() !== "all") {
      baseWhere.push(`category = ?`);
      baseParams.push(categoryFilter);
    }
    if (methodFilter && methodFilter.toLowerCase() !== "all") {
      baseWhere.push(`method = ?`);
      baseParams.push(methodFilter);
    }

    let rawRows: any[] = [];
    let totalRows = 0;

    if (isExport) {
      const expWhere = [...baseWhere];
      const expParams = [...baseParams];
      if (searchVal) {
        const p = `%${searchVal}%`;
        expWhere.push(`(fyid_name ILIKE ? OR fyid ILIKE ? OR CAST(student_id AS TEXT) ILIKE ? OR sub_category ILIKE ? OR category ILIKE ? OR class ILIKE ? OR vr_no ILIKE ? OR remark ILIKE ?)`);
        expParams.push(p, p, p, p, p, p, p, p);
      }
      const whereSql = expWhere.length > 0 ? `WHERE ${expWhere.join(" AND ")}` : "";
      const expBatch = [
        db.prepare(`SELECT ${baseSelectCols} FROM income ${whereSql} ORDER BY no DESC, id DESC LIMIT ? OFFSET ?`).bind(...expParams, limit, offset)
      ];
      if (page === 1) {
        expBatch.push(db.prepare(`SELECT COUNT(id) as c FROM income ${whereSql}`).bind(...expParams));
      }
      const expRes = await db.batch(expBatch);
      rawRows = expRes[0]?.results || [];
      totalRows = (page === 1) ? parseInt(expRes[1]?.results?.[0]?.c || 0, 10) : 0;
    } else if (!searchVal) {
      const whereSql = baseWhere.length > 0 ? `WHERE ${baseWhere.join(" AND ")}` : "";
      if (baseWhere.length === 0 || (baseWhere.length === 1 && !isAllFy)) {
        totalRows = metaTotalRows;
        const rowsRes = await db.prepare(`
          SELECT ${baseSelectCols} FROM income ${whereSql} ORDER BY no DESC, id DESC LIMIT ? OFFSET ?
        `).bind(...baseParams, limit, offset).all();
        rawRows = rowsRes.results || [];
      } else {
        const rowsRes = await db.prepare(`
          SELECT COUNT(*) OVER() as _total_count, ${baseSelectCols}
          FROM income ${whereSql} ORDER BY no DESC, id DESC LIMIT ? OFFSET ?
        `).bind(...baseParams, limit, offset).all();
        rawRows = rowsRes.results || [];
        totalRows = rawRows.length > 0 ? parseInt(rawRows[0]._total_count || 0, 10) : 0;
      }
    } else {
      const searchPattern = `%${searchVal}%`;
      const w = [
        ...baseWhere,
        `(
          COALESCE(fyid_name,'') || ' ' || COALESCE(fyid,'') || ' ' || COALESCE(student_id::TEXT,'') || ' ' ||
          COALESCE(sub_category,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(class,'') || ' ' ||
          COALESCE(vr_no,'') || ' ' || COALESCE(remark,'')
        ) ILIKE ?`
      ];
      const p = [...baseParams, searchPattern];

      const res = await db.prepare(`
        SELECT COUNT(*) OVER() as _total_count, ${baseSelectCols}
        FROM income WHERE ${w.join(" AND ")}
        ORDER BY no DESC, id DESC LIMIT ? OFFSET ?
      `).bind(...p, limit, offset).all();

      rawRows = res.results || [];
      totalRows = rawRows.length > 0 ? parseInt(rawRows[0]._total_count || 0, 10) : 0;
    }

    return {
      success: true,
      data: rawRows.map((row: any) => formatIncomeRow(row, activeFy)),
      totalRows,
      page,
      limit,
      stats: {
        totalIncome,
        totalExpense,
        totalRefund: totalExpense,
        balance,
        netIncome: balance
      }
    };
  } catch (err: any) {
    console.error("Error in getIncomeData:", err);
    return {
      success: false,
      message: "Income ဒေတာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

async function inspectLinkedIncomeEntries(db: any, uniqueid: string, { captureMeta = false, includeSplitSiblings = true } = {}) {
  const emptyMinNo = { income: null, cash: null, bank: null, office: null, ca_cash: null, ca_bank: null, ca_office: null };
  const emptyCounts = { income: 0, cash: 0, bank: 0, office: 0, ca_cash: 0, ca_bank: 0, ca_office: 0 };
  if (!uniqueid) {
    return {
      cash: false, bank: false, office: false, ca_cash: false, ca_bank: false, ca_office: false,
      deletedMinNo: emptyMinNo, deletedCounts: emptyCounts,
      preservedMap: new Map(), deleteStmts: [], allRelatedUids: []
    };
  }

  const uidSet = new Set([
    uniqueid,
    `INCMAIN_${uniqueid}`,
    `INCMAIN_REFUND_${uniqueid}`,
    `INCCASHIER_${uniqueid}`,
    `INCCASHIER_REFUND_${uniqueid}`
  ]);

  if (includeSplitSiblings) {
    const baseUid = String(uniqueid).replace(/_(CASH|BANK)$/i, "");
    [
      baseUid,
      `${baseUid}_CASH`,
      `${baseUid}_BANK`,
      `INCMAIN_${baseUid}`,
      `INCMAIN_${baseUid}_CASH`,
      `INCMAIN_${baseUid}_BANK`,
      `INCMAIN_REFUND_${baseUid}`,
      `INCCASHIER_${baseUid}`,
      `INCCASHIER_${baseUid}_CASH`,
      `INCCASHIER_${baseUid}_BANK`,
      `INCCASHIER_REFUND_${baseUid}`
    ].forEach((u) => uidSet.add(u));
  }

  const uids = Array.from(uidSet);
  const placeholders = uids.map(() => "?").join(", ");
  const tables = ["income", "cash", "bank", "office", "ca_cash", "ca_bank", "ca_office"];
  const preservedMap = new Map();
  const deletedMinNo = { ...emptyMinNo };
  const deletedCounts = { ...emptyCounts };
  const affected: Record<string, boolean> = {
    income: false, cash: false, bank: false, office: false,
    ca_cash: false, ca_bank: false, ca_office: false
  };

  const results = await db.batch(
    tables.map((tbl) => db.prepare(`SELECT uniqueid, no, vr_no, fy FROM ${tbl} WHERE uniqueid IN (${placeholders})`).bind(...uids))
  );

  const deleteStmts: any[] = [];
  results.forEach((res: any, idx: number) => {
    const tbl = tables[idx];
    const rows = res?.results || [];
    if (rows.length > 0) {
      affected[tbl] = true;
      deletedCounts[tbl] = rows.length;
      deleteStmts.push(
        db.prepare(`DELETE FROM ${tbl} WHERE uniqueid IN (${placeholders})`).bind(...uids)
      );
      rows.forEach((r: any) => {
        const n = parseInt(r.no, 10);
        if (!isNaN(n) && n > 0 && (deletedMinNo[tbl] === null || n < deletedMinNo[tbl])) {
          deletedMinNo[tbl] = n;
        }
        if (captureMeta && r.uniqueid) {
          preservedMap.set(`${tbl}:${r.uniqueid}`, { no: r.no, vrNo: r.vr_no, fy: r.fy });
        }
      });
    }
  });

  return {
    cash: affected.cash,
    bank: affected.bank,
    office: affected.office,
    ca_cash: affected.ca_cash,
    ca_bank: affected.ca_bank,
    ca_office: affected.ca_office,
    deletedMinNo,
    deletedCounts,
    preservedMap,
    deleteStmts,
    allRelatedUids: uids
  };
}

async function allocateLedgerSeq(db: any, allocState: any, tableName: string, prefix: string, normFy: string, entryDate: string, preferredNo: any = null, preferredVrNo: any = null) {
  const key = `${tableName}|${normFy}`;
  let state = allocState.get(key);
  if (!state) {
    state = { lastNo: null, lastVrNo: null };
    allocState.set(key, state);
  }

  let no;
  if (preferredNo && !isNaN(parseInt(preferredNo, 10))) {
    no = parseInt(preferredNo, 10);
  } else if (state.lastNo !== null) {
    no = state.lastNo + 1;
  } else {
    no = await generateFyNo(db, tableName, normFy);
  }
  state.lastNo = (state.lastNo === null || no > state.lastNo) ? no : state.lastNo;

  let vrNo;
  if (preferredVrNo) {
    vrNo = preferredVrNo;
  } else if (state.lastVrNo !== null) {
    vrNo = incrementVoucherNoStr(state.lastVrNo);
  } else {
    vrNo = await generateVoucherNo(db, tableName, prefix, entryDate);
  }
  state.lastVrNo = vrNo;

  return { no, vrNo };
}

async function buildCashierIndividualLineStmt(db: any, allocState: any, targetMethod: string, amount: number, body: any, entryDate: string, my: string, fy: string, createdBy: string, uidSuffix: string, recalcQueue: any, preservedMap: any = null) {
  if (amount <= 0) return null;

  const normFy = normalizeFyStr(fy);
  const methodKey = String(targetMethod).toLowerCase() === "bank" ? "bank" : "cash";
  const caTable = methodKey === "bank" ? "ca_bank" : "ca_cash";
  const caPrefix = methodKey === "bank" ? "CAB" : "CAC";

  const caUid = `INCCASHIER_${uidSuffix}`;
  const caDesc = buildStudentDetailedDesc(body, null);

  const mirrorCoa = await resolveCoaForEntry(db, {
    uniqueId: caUid,
    category: "Student Income",
    subCategory: body.subCategory || body.sub_category || body.accountName || "Daily Income Rollup",
    bookScope: "CASHIER"
  });

  const meta = preservedMap ? preservedMap.get(`${caTable}:${caUid}`) : null;
  const isSameFy = meta && normalizeFyStr(meta.fy || normFy) === normFy;

  const { no: caNo, vrNo: caVrNo } = await allocateLedgerSeq(
    db, allocState, caTable, caPrefix, normFy, entryDate,
    (isSameFy && meta?.no) ? meta.no : null,
    meta?.vrNo || null
  );

  recalcQueue?.add(caTable, normFy, entryDate, caNo);

  return db.prepare(`
    INSERT INTO ${caTable} (
      no, date, responsibility_person, category, sub_category, description, method,
      debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
      coa_id, account_code, account_type
    ) VALUES (?, ?, ?, 'Student Income', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Main Income Book', ?, NOW(), ?, ?, ?, ?)
  `).bind(
    caNo, entryDate, createdBy || "Cashier", mirrorCoa.subCategory, caDesc, targetMethod,
    amount, caVrNo, my, normFy, createdBy || "Cashier", caUid,
    mirrorCoa.coaId, mirrorCoa.accountCode, mirrorCoa.accountType
  );
}

/**
 * Student Refund Auto-Deduction Engine:
 * Refunds entered in Main Income Book (`debit > 0`) are paid out of `Office Exp Book` (`office`)
 * and mirrored in `Cashier Office Book` (`ca_office`) using Clearing Account 9003 (`is_pl_impact = 0`)
 * so Office balance deducts cleanly without double-deducting in P&L.
 */
async function buildRefundAutoStmts(db: any, allocState: any, body: any, entryDate: string, my: string, fy: string, createdBy: string, uniqueid: string, recalcQueue: any, preservedMap: any = null) {
  const stmts: any[] = [];
  const normFy = normalizeFyStr(fy);
  const debit = parseAccountingNum(body.debit);

  if (debit <= 0) return stmts;

  const refundDesc = buildStudentDetailedDesc(body, "Student Refund");
  const mainRefUid = `INCMAIN_REFUND_${uniqueid}`;
  const caRefUid = `INCCASHIER_REFUND_${uniqueid}`;

  // Force Clearing Account 9003 (TRANSFER, is_pl_impact = 0) so P&L only counts refund once in Main Income Book
  let refundCoa = await db.prepare(
    `SELECT id, account_code, account_type, category, sub_category FROM coa_accounts WHERE account_code = '9003' LIMIT 1`
  ).first();

  if (!refundCoa) {
    const resolved = await resolveCoaForEntry(db, {
      uniqueId: mainRefUid,
      accountCode: "9003",
      accountType: "TRANSFER",
      category: "Student Refund",
      subCategory: "Income Refund Clearing",
      bookScope: "BANK,CASH"
    });
    refundCoa = {
      id: resolved.coaId,
      account_code: resolved.accountCode || "9003",
      account_type: resolved.accountType || "TRANSFER",
      category: resolved.category || "Student Refund",
      sub_category: resolved.subCategory || "Income Refund Clearing"
    };
  }

  const coaId = parseInt(refundCoa.id || 0, 10) || 0;
  const accountCode = refundCoa.account_code || "9003";
  const accountType = refundCoa.account_type || "TRANSFER";
  const subCat = refundCoa.sub_category || "Income Refund Clearing";
  const methodVal = body.method || "Cash";

  // 1. Deduct from Office Exp Book (`office`)
  const officeMeta = preservedMap ? preservedMap.get(`office:${mainRefUid}`) : null;
  const isSameOfficeFy = officeMeta && normalizeFyStr(officeMeta.fy || normFy) === normFy;
  const { no: officeNo, vrNo: officeVrNo } = await allocateLedgerSeq(
    db, allocState, "office", "OFF", normFy, entryDate,
    (isSameOfficeFy && officeMeta?.no) ? officeMeta.no : null,
    officeMeta?.vrNo || null
  );

  stmts.push(
    db.prepare(`
      INSERT INTO office (
        no, date, category, sub_category, description, unit, unit_price, method,
        debit, credit, balances, liabilities, transfer, vr_no, my, fy, book_name,
        created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, 'Student Refund', ?, ?, 0, 0, ?, 0, ?, 0, 0, '', ?, ?, ?, 'Main Income Book', ?, NOW(), 1, ?, ?, ?, ?)
    `).bind(
      officeNo, entryDate, subCat, refundDesc, methodVal, debit,
      officeVrNo, my, normFy, createdBy, mainRefUid,
      coaId, accountCode, accountType
    )
  );
  recalcQueue?.add("office", normFy, entryDate, officeNo);

  // 2. Mirror to Cashier Office Book (`ca_office`)
  const caMeta = preservedMap ? preservedMap.get(`ca_office:${caRefUid}`) : null;
  const isSameCaFy = caMeta && normalizeFyStr(caMeta.fy || normFy) === normFy;
  const { no: caNo, vrNo: caVrNo } = await allocateLedgerSeq(
    db, allocState, "ca_office", "CAO", normFy, entryDate,
    (isSameCaFy && caMeta?.no) ? caMeta.no : null,
    caMeta?.vrNo || null
  );

  stmts.push(
    db.prepare(`
      INSERT INTO ca_office (
        no, date, responsibility_person, category, sub_category, description, method,
        debit, credit, balances, transfer, vr_no, my, fy, book_name,
        created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, ?, 'Student Refund', ?, ?, ?, 0, ?, 0, '', ?, ?, ?, 'Main Income Book', ?, NOW(), 1, ?, ?, ?, ?)
    `).bind(
      caNo, entryDate, createdBy || "Cashier", subCat, refundDesc, methodVal, debit,
      caVrNo, my, normFy, createdBy, caRefUid,
      coaId, accountCode, accountType
    )
  );
  recalcQueue?.add("ca_office", normFy, entryDate, caNo);

  return stmts;
}

async function upsertDailyIncomeRollup(db: any, tableName: string, entryDate: string, fy: string, createdBy: string, recalcQueue: any) {
  const normFy = normalizeFyStr(fy);
  const dateAcademicFy = calculateAcademicFyFromDate(entryDate);
  const fyShort = getFyShortCode(normFy);
  const isBank = tableName === "bank";
  const prefix = isBank ? "BNK" : "CAH";
  const methodLabel = isBank ? "Bank" : "Cash";

  const legacyUid = `DAILY_INC_${tableName.toUpperCase()}_${entryDate}`;
  const fyScopedUid = `DAILY_INC_${tableName.toUpperCase()}_${entryDate}_${fyShort}`;

  // Roll up gross tuition inflows (`credit > 0`) into Main Bank/Cash Book
  // (Refunds `debit > 0` are paid out separately from Office Exp Book)
  const stats = await db.prepare(`
    SELECT
      COALESCE(SUM(credit), 0) as "grossAmount",
      COUNT(DISTINCT student_id) as "studentCount"
    FROM income
    WHERE fy = ? AND date = ? AND credit > 0 AND (method ILIKE ? OR remark ILIKE ?)
  `).bind(normFy, entryDate, `${methodLabel}%`, `%[Split - ${methodLabel}]%`).first();

  const grossAmount = parseFloat(stats?.grossAmount || 0);
  const count = parseInt(stats?.studentCount || 0, 10);

  let existing = await db.prepare(
    `SELECT id, no, uniqueid FROM ${tableName} WHERE uniqueid IN (?, ?) AND fy = ? LIMIT 1`
  ).bind(fyScopedUid, legacyUid, normFy).first();

  const targetUid = existing ? existing.uniqueid : (normFy === dateAcademicFy ? legacyUid : fyScopedUid);
  if (!existing) {
    existing = await db.prepare(`SELECT id, no, uniqueid FROM ${tableName} WHERE uniqueid = ?`).bind(targetUid).first();
  }

  if (count <= 0 || grossAmount <= 0) {
    if (existing) {
      await db.prepare(`DELETE FROM ${tableName} WHERE id = ?`).bind(existing.id).run();
      const deletedNo = existing.no ? parseInt(existing.no, 10) : null;
      recalcQueue?.add(tableName, normFy, entryDate, deletedNo);
    }
    return;
  }

  const rollupCoa = await resolveCoaForEntry(db, {
    uniqueId: targetUid,
    category: "Student Income",
    subCategory: "Daily Income Rollup",
    bookScope: tableName.toUpperCase()
  });

  const ddmmyy = formatDDMMYY(entryDate);
  const studentWord = count === 1 ? "Student" : "Students";
  const desc = `Daily Income | ${ddmmyy} | ${count} ${studentWord}`;
  const my = getMonthYearLabel(entryDate);

  let targetNo: number | null = null;
  if (existing) {
    targetNo = existing.no ? parseInt(existing.no, 10) : null;
    await db.prepare(`
      UPDATE ${tableName} SET
        date = ?, category = 'Student Income', sub_category = ?, description = ?,
        debit = ?, credit = 0, my = ?, fy = ?,
        coa_id = ?, account_code = ?, account_type = ?
      WHERE id = ?
    `).bind(
      entryDate, rollupCoa.subCategory, desc, grossAmount, my, normFy,
      rollupCoa.coaId, rollupCoa.accountCode, rollupCoa.accountType, existing.id
    ).run();
  } else {
    const vrNo = await generateVoucherNo(db, tableName, prefix, entryDate);
    const no = await generateFyNo(db, tableName, normFy);
    targetNo = no;

    await db.prepare(`
      INSERT INTO ${tableName} (
        no, date, category, sub_category, description, method, debit, credit, balances,
        transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
        coa_id, account_code, account_type
      ) VALUES (?, ?, 'Student Income', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Main Income Book', ?, NOW(), ?, ?, ?, ?)
    `).bind(
      no, entryDate, rollupCoa.subCategory, desc, methodLabel, grossAmount,
      vrNo, my, normFy, createdBy, targetUid,
      rollupCoa.coaId, rollupCoa.accountCode, rollupCoa.accountType
    ).run();
  }

  recalcQueue?.add(tableName, normFy, entryDate, targetNo);
}

async function syncDailyIncomeRollupForDate(db: any, entryDate: string, fy: string, createdBy: string, targetMethod: any = null, recalcQueue: any) {
  if (!entryDate) return;

  if (targetMethod) {
    const m = String(targetMethod).toLowerCase();
    if (m === "cash") {
      await upsertDailyIncomeRollup(db, "cash", entryDate, fy, createdBy, recalcQueue);
    } else if (m === "bank") {
      await upsertDailyIncomeRollup(db, "bank", entryDate, fy, createdBy, recalcQueue);
    } else {
      await upsertDailyIncomeRollup(db, "cash", entryDate, fy, createdBy, recalcQueue);
      await upsertDailyIncomeRollup(db, "bank", entryDate, fy, createdBy, recalcQueue);
    }
  } else {
    await upsertDailyIncomeRollup(db, "cash", entryDate, fy, createdBy, recalcQueue);
    await upsertDailyIncomeRollup(db, "bank", entryDate, fy, createdBy, recalcQueue);
  }
}

async function syncIncomeJournalPairs(db: any, entries: Array<{
  uid: string;
  vrNo: string;
  entryDate: string;
  fy: string;
  studentName: string;
  subCategory: string;
  remark: string;
  createdBy: string;
  method: string;
  debit: number;
  credit: number;
  coaId: number;
  accountCode: string;
}>) {
  for (const e of entries) {
    try {
      const isBank = String(e.method || "").toLowerCase().includes("bank");
      const lines: any[] = [];
      if (e.credit > 0) {
        lines.push(
          {
            coaId: 0,
            accountCode: isBank ? "1010" : "1000",
            accountType: "ASSET",
            accountName: isBank ? "Main Bank Balance" : "Main Cash Balance",
            debit: e.credit,
            credit: 0
          },
          {
            coaId: e.coaId,
            accountCode: e.accountCode || "4101",
            accountType: "REVENUE",
            accountName: e.subCategory || "Tuition & Fees",
            debit: 0,
            credit: e.credit
          }
        );
      } else if (e.debit > 0) {
        // Student Refund: Contra-Revenue debit, Office Exp Book credit
        lines.push(
          {
            coaId: e.coaId,
            accountCode: e.accountCode || "5701",
            accountType: "EXPENSE",
            accountName: `${e.subCategory || "Tuition"} Refund`,
            debit: e.debit,
            credit: 0
          },
          {
            coaId: 0,
            accountCode: "1003",
            accountType: "ASSET",
            accountName: "Office Exp Book Balance",
            debit: 0,
            credit: e.debit
          }
        );
      }

      if (lines.length > 0) {
        await postBalancedJournalEntry(db, {
          entryDate: e.entryDate,
          fy: e.fy,
          sourceBook: "Main Income Book",
          sourceUid: e.uid,
          narration: `[${e.vrNo}] ${e.studentName} - ${e.subCategory} (${e.remark || "Tuition Fee"})`,
          createdBy: e.createdBy,
          lines
        });
      }
    } catch (jErr: any) {
      console.warn("[Income Journal Sync Warning]:", jErr.message);
    }
  }
}

export async function saveIncomeEntry(db: any, session: any, body: any) {
  const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
  const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport || body.skipAutoPost);

  const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("INC");
  const recalcQueue = makeRecalcQueue();
  const res = await _saveIncomeEntryCore(db, session, body, uniqueid, isMigration, recalcQueue, null, []);

  await recalcQueue.flush(db);
  return res;
}

async function _saveIncomeEntryCore(db: any, session: any, body: any, uniqueid: string, isMigration: boolean, recalcQueue: any, preservedMap: any = null, preDeleteStmts: any[] = []) {
  try {
    if (!body.isUpdate && !isMigration) {
      const checkUids = body.isSplit ? [uniqueid, `${uniqueid}_CASH`, `${uniqueid}_BANK`] : [uniqueid];
      const ph = checkUids.map(() => "?").join(", ");
      const existingCheck = await db.prepare(`SELECT id, vr_no FROM income WHERE uniqueid IN (${ph}) LIMIT 1`).bind(...checkUids).first();
      if (existingCheck) {
        return {
          success: true,
          message: "ဤစာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Idempotent Sync)",
          uniqueId: uniqueid,
          vrNo: existingCheck.vr_no || body.vrNo || ""
        };
      }
    }

    const createdBy = session?.name || body.createdBy || "Admin";
    const entryDate = getMyanmarDateString(body.date);
    const effDate = (body.effDate || body.effectDate) ? getMyanmarDateString(body.effDate || body.effectDate) : entryDate;
    const my = getMonthYearLabel(effDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const cleanStudentId = parseCleanIntId(body.studentId || body.id);
    const cleanFyid = sanitizeFyidStr(body.fyid || "");
    const rawCategory = body.category || "Boarder";
    const rawSubCategory = body.subCategory || body.sub_category || body.accountName || "Registration";

    const incomeCoa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type ?? "REVENUE",
      category: rawCategory,
      subCategory: rawSubCategory,
      bookScope: "INCOME",
      uniqueId: uniqueid,
      debit: parseAccountingNum(body.debit),
      credit: parseAccountingNum(body.credit)
    });

    const allocState = new Map();
    const insertStmts: any[] = [];
    const journalQueue: any[] = [];
    let primaryVrNo = "";

    if (body.isSplit) {
      const cashAmt = parseAccountingNum(body.cashAmount);
      const bankAmt = parseAccountingNum(body.bankAmount);
      if (cashAmt <= 0 && bankAmt <= 0) {
        return { success: false, message: "Split ငွေပေးချေမှုအတွက် Cash သို့မဟုတ် Bank ပမာဏ ထည့်သွင်းပေးပါ။" };
      }

      if (cashAmt > 0) {
        const cashUid = `${uniqueid}_CASH`;
        const cashMeta = preservedMap ? (preservedMap.get(`income:${cashUid}`) || preservedMap.get(`income:${uniqueid}`)) : null;
        const isSameCashFy = cashMeta && normalizeFyStr(cashMeta.fy || fy) === fy;
        const { no: cashNo, vrNo: cashVrNo } = await allocateLedgerSeq(
          db, allocState, "income", "INC", fy, entryDate,
          (isSameCashFy && cashMeta?.no) ? cashMeta.no : ((isMigration && body.no) ? body.no : null),
          cashMeta?.vrNo || null
        );
        primaryVrNo = cashVrNo;
        const cashRemark = `[Split - Cash] ${String(body.remark || "").replace(/^\[Split - (Cash|Bank)\]\s*/i, "")}`.trim();

        insertStmts.push(createInsertIncomeStatement(db, {
          no: cashNo, effDate, entryDate, fy, studentId: cleanStudentId, fyid: cleanFyid,
          fyidName: body.fyidName || "", class: body.class || "",
          category: incomeCoa.category, subCategory: incomeCoa.subCategory,
          method: "Cash", debit: 0, credit: cashAmt,
          autAmount: parseAccountingNum(body.autAmount), promo: body.promo || "", my, vrNo: cashVrNo,
          remark: cashRemark, createdBy, uniqueid: cashUid,
          coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode, accountType: incomeCoa.accountType
        }, isMigration));

        journalQueue.push({
          uid: cashUid, vrNo: cashVrNo, entryDate, fy,
          studentName: body.fyidName || "", subCategory: incomeCoa.subCategory,
          remark: cashRemark, createdBy, method: "Cash",
          debit: 0, credit: cashAmt, coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode
        });
      }

      if (bankAmt > 0) {
        const bankUid = `${uniqueid}_BANK`;
        const bankMeta = preservedMap ? preservedMap.get(`income:${bankUid}`) : null;
        const isSameBankFy = bankMeta && normalizeFyStr(bankMeta.fy || fy) === fy;
        const { no: bankNo, vrNo: bankVrNo } = await allocateLedgerSeq(
          db, allocState, "income", "INC", fy, entryDate,
          (isSameBankFy && bankMeta?.no) ? bankMeta.no : null,
          bankMeta?.vrNo || null
        );
        if (!primaryVrNo) primaryVrNo = bankVrNo;
        const bankRemark = `[Split - Bank] ${String(body.remark || "").replace(/^\[Split - (Cash|Bank)\]\s*/i, "")}`.trim();

        insertStmts.push(createInsertIncomeStatement(db, {
          no: bankNo, effDate, entryDate, fy, studentId: cleanStudentId, fyid: cleanFyid,
          fyidName: body.fyidName || "", class: body.class || "",
          category: incomeCoa.category, subCategory: incomeCoa.subCategory,
          method: "Bank", debit: 0, credit: bankAmt,
          autAmount: 0, promo: body.promo || "", my, vrNo: bankVrNo,
          remark: bankRemark, createdBy, uniqueid: bankUid,
          coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode, accountType: incomeCoa.accountType
        }, isMigration));

        journalQueue.push({
          uid: bankUid, vrNo: bankVrNo, entryDate, fy,
          studentName: body.fyidName || "", subCategory: incomeCoa.subCategory,
          remark: bankRemark, createdBy, method: "Bank",
          debit: 0, credit: bankAmt, coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode
        });
      }

      if (!isMigration) {
        if (cashAmt > 0) {
          const caCashStmt = await buildCashierIndividualLineStmt(
            db, allocState, "Cash", cashAmt, body, entryDate, my, fy, createdBy, `${uniqueid}_CASH`, recalcQueue, preservedMap
          );
          if (caCashStmt) insertStmts.push(caCashStmt);
        }
        if (bankAmt > 0) {
          const caBankStmt = await buildCashierIndividualLineStmt(
            db, allocState, "Bank", bankAmt, body, entryDate, my, fy, createdBy, `${uniqueid}_BANK`, recalcQueue, preservedMap
          );
          if (caBankStmt) insertStmts.push(caBankStmt);
        }
      }
    } else {
      const debit = parseAccountingNum(body.debit);
      const credit = parseAccountingNum(body.credit);
      if (debit <= 0 && credit <= 0) {
        return { success: false, message: "ငွေပမာဏ (Credit သို့မဟုတ် Debit) အနည်းဆုံးတစ်ခု ထည့်သွင်းပေးပါ။" };
      }

      const mainMeta = preservedMap ? preservedMap.get(`income:${uniqueid}`) : null;
      const isSameMainFy = mainMeta && normalizeFyStr(mainMeta.fy || fy) === fy;
      const isInvalidTemp = !body.vrNo || String(body.vrNo).startsWith("TEMP-") || /^OFF-\d{6}$/.test(String(body.vrNo));
      const preferredVrNo = (!isInvalidTemp && body.vrNo) ? body.vrNo : (mainMeta?.vrNo || null);

      const { no: assignedNo, vrNo } = await allocateLedgerSeq(
        db, allocState, "income", "INC", fy, entryDate,
        (isSameMainFy && mainMeta?.no) ? mainMeta.no : ((isMigration && body.no) ? body.no : null),
        preferredVrNo
      );
      primaryVrNo = vrNo;

      const cleanSingleMethod = body.method || "Cash";
      let cleanSingleRemark = String(body.remark || "").trim();
      if (/^\[Split - (Cash|Bank)\]/i.test(cleanSingleRemark)) {
        const mTag = String(cleanSingleMethod).toLowerCase() === "bank" ? "Bank" : "Cash";
        cleanSingleRemark = cleanSingleRemark.replace(/^\[Split - (Cash|Bank)\]/i, `[Split - ${mTag}]`);
      }

      insertStmts.push(createInsertIncomeStatement(db, {
        no: assignedNo, effDate, entryDate, fy, studentId: cleanStudentId, fyid: cleanFyid,
        fyidName: body.fyidName || "", class: body.class || "",
        category: incomeCoa.category, subCategory: incomeCoa.subCategory,
        method: cleanSingleMethod, debit, credit,
        autAmount: parseAccountingNum(body.autAmount), promo: body.promo || "", my, vrNo,
        remark: cleanSingleRemark, createdBy, uniqueid,
        coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode, accountType: incomeCoa.accountType
      }, isMigration));

      journalQueue.push({
        uid: uniqueid, vrNo, entryDate, fy,
        studentName: body.fyidName || "", subCategory: incomeCoa.subCategory,
        remark: cleanSingleRemark, createdBy, method: cleanSingleMethod,
        debit, credit, coaId: incomeCoa.coaId, accountCode: incomeCoa.accountCode
      });

      if (!isMigration) {
        const netAmount = credit - debit;
        if (netAmount > 0) {
          const caStmt = await buildCashierIndividualLineStmt(
            db, allocState, cleanSingleMethod, netAmount, body, entryDate, my, fy, createdBy, uniqueid, recalcQueue, preservedMap
          );
          if (caStmt) insertStmts.push(caStmt);
        }
        if (debit > 0) {
          const refundStmts = await buildRefundAutoStmts(
            db, allocState, body, entryDate, my, fy, createdBy, uniqueid, recalcQueue, preservedMap
          );
          insertStmts.push(...refundStmts);
        }
      }
    }

    const atomicBatch = [...preDeleteStmts, ...insertStmts];
    if (atomicBatch.length > 0) {
      await db.batch(atomicBatch);
    }

    if (!isMigration) {
      await syncIncomeJournalPairs(db, journalQueue);
      const targetRollupMethod = body.isSplit ? null : (body.method || null);
      await syncDailyIncomeRollupForDate(db, entryDate, fy, createdBy, targetRollupMethod, recalcQueue);
    }

    return {
      success: true,
      message: body.isUpdate
        ? "ဝင်ငွေစာရင်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။"
        : (isMigration
          ? "ဝင်ငွေစာရင်းသစ် အောင်မြင်စွာ တိုက်ရိုက် သွင်းယူပြီးပါပြီ။"
          : `ဝင်ငွေစာရင်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။ (Voucher: ${primaryVrNo})`),
      uniqueId: uniqueid,
      vrNo: primaryVrNo,
      accountCode: incomeCoa.accountCode
    };
  } catch (err: any) {
    console.error("Error in _saveIncomeEntryCore:", err);
    return {
      success: false,
      message: "ဝင်ငွေစာရင်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function updateIncomeEntry(db: any, session: any, body: any) {
  try {
    const rawUniqueid = String(body.uniqueId || body.uniqueid || "").trim();
    if (!rawUniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, vr_no, fy, date, method, is_locked, uniqueid FROM income WHERE uniqueid = ?`
    ).bind(rawUniqueid).first();
    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် ဝင်ငွေစာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isAutoLocked = Boolean(existing.is_locked) ||
      uid.startsWith("INCMAIN_") ||
      uid.startsWith("INCCASHIER_") ||
      uid.startsWith("DAILY_INC_");

    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLocked && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် ချိတ်ဆက်ထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ပြင်ဆင်နိုင်ပါသည်။"
      };
    }

    const oldDate = existing.date || null;
    const oldFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldMethod = String(existing.method || "Cash").toLowerCase();

    const entryDate = getMyanmarDateString(body.date || existing.date);
    const normFy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));
    const newMethod = String(body.method || existing.method || "Cash").toLowerCase();
    const createdBy = session?.name || "Admin";

    const isSplitHalfRow = /_(CASH|BANK)$/i.test(rawUniqueid);
    const includeSplitSiblings = Boolean(body.isSplit) || !isSplitHalfRow;
    const effectiveUniqueId = body.isSplit ? rawUniqueid.replace(/_(CASH|BANK)$/i, "") : rawUniqueid;

    const recalcQueue = makeRecalcQueue();
    const inspected = await inspectLinkedIncomeEntries(db, effectiveUniqueId, {
      captureMeta: true,
      includeSplitSiblings
    });
    const minNos = inspected.deletedMinNo || {};

    if (inspected.ca_cash)   recalcQueue.add("ca_cash", oldFy || normFy, oldDate || entryDate, minNos.ca_cash);
    if (inspected.ca_bank)   recalcQueue.add("ca_bank", oldFy || normFy, oldDate || entryDate, minNos.ca_bank);
    if (inspected.ca_office) recalcQueue.add("ca_office", oldFy || normFy, oldDate || entryDate, minNos.ca_office);
    if (inspected.cash)      recalcQueue.add("cash", oldFy || normFy, oldDate || entryDate, minNos.cash);
    if (inspected.bank)      recalcQueue.add("bank", oldFy || normFy, oldDate || entryDate, minNos.bank);
    if (inspected.office)    recalcQueue.add("office", oldFy || normFy, oldDate || entryDate, minNos.office);

    for (const relUid of (inspected.allRelatedUids || [])) {
      try { await deleteJournalEntryBySourceUid(db, relUid); } catch (_e) { }
    }

    body.isUpdate = true;
    const res = await _saveIncomeEntryCore(
      db, session, body, effectiveUniqueId, false, recalcQueue,
      inspected.preservedMap, inspected.deleteStmts
    );

    if (!res || !res.success) return res;

    const wasSplitEntry = inspected.ca_cash && inspected.ca_bank;
    if ((oldDate && oldDate !== entryDate) || (oldFy && oldFy !== normFy)) {
      await syncDailyIncomeRollupForDate(db, oldDate || entryDate, oldFy || normFy, createdBy, null, recalcQueue);
    } else if (wasSplitEntry || body.isSplit) {
      await syncDailyIncomeRollupForDate(db, entryDate, normFy, createdBy, null, recalcQueue);
    } else if (oldMethod !== newMethod) {
      await syncDailyIncomeRollupForDate(db, entryDate, normFy, createdBy, oldMethod, recalcQueue);
    }

    await recalcQueue.flush(db);
    return res;
  } catch (err: any) {
    console.error("Error in updateIncomeEntry:", err);
    return {
      success: false,
      message: "ဝင်ငွေစာရင်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function deleteIncomeEntry(db: any, session: any, body: any) {
  try {
    const uniqueid = String(body.uniqueId || body.uniqueid || "").trim();
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, fy, date, method, is_locked, uniqueid FROM income WHERE uniqueid = ?`
    ).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် ဝင်ငွေစာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isAutoLocked = Boolean(existing.is_locked) ||
      uid.startsWith("INCMAIN_") ||
      uid.startsWith("INCCASHIER_") ||
      uid.startsWith("DAILY_INC_");

    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLocked && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် ချိတ်ဆက်ထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ဖျက်သိမ်းနိုင်ပါသည်။"
      };
    }

    const entryDate = existing.date || null;
    const fy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const includeSplitSiblings = !/_(CASH|BANK)$/i.test(uniqueid);

    const recalcQueue = makeRecalcQueue();
    const inspected = await inspectLinkedIncomeEntries(db, uniqueid, {
      captureMeta: false,
      includeSplitSiblings
    });

    if (inspected.deleteStmts.length > 0) {
      await db.batch(inspected.deleteStmts);
    }

    for (const relUid of (inspected.allRelatedUids || [])) {
      try { await deleteJournalEntryBySourceUid(db, relUid); } catch (_e) { }
    }

    const minNos = inspected.deletedMinNo || {};
    if (inspected.ca_cash)   recalcQueue.add("ca_cash", fy, entryDate, minNos.ca_cash);
    if (inspected.ca_bank)   recalcQueue.add("ca_bank", fy, entryDate, minNos.ca_bank);
    if (inspected.ca_office) recalcQueue.add("ca_office", fy, entryDate, minNos.ca_office);
    if (inspected.cash)      recalcQueue.add("cash", fy, entryDate, minNos.cash);
    if (inspected.bank)      recalcQueue.add("bank", fy, entryDate, minNos.bank);
    if (inspected.office)    recalcQueue.add("office", fy, entryDate, minNos.office);

    if (entryDate) {
      const targetMethod = (inspected.ca_cash && inspected.ca_bank) ? null : (existing.method || null);
      await syncDailyIncomeRollupForDate(db, entryDate, fy, session?.name || "Admin", targetMethod, recalcQueue);
    }

    await recalcQueue.flush(db);

    return { success: true, message: "ဝင်ငွေစာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteIncomeEntry:", err);
    return {
      success: false,
      message: "ဝင်ငွေစာရင်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}
