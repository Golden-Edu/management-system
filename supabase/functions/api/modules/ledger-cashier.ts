// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CASHIER 5 SUB-LEDGERS (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/ledger-cashier.ts
 */

import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  parseAccountingNum,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  generateUniqueId,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import { resolveCoaForEntry } from "./coa.ts";
import { isAutoLockedUniqueId, readTableMetaStats } from "./ledger-bankcash.ts";

const CASHIER_TABLE_MAP: Record<string, string> = {
  "cabank": "ca_bank",
  "ca_bank": "ca_bank",
  "cashier bank book": "ca_bank",
  "cacash": "ca_cash",
  "ca_cash": "ca_cash",
  "cashier cash book": "ca_cash",
  "caoffice": "ca_office",
  "ca_office": "ca_office",
  "cashier office book": "ca_office",
  "cakitchen": "ca_kitchen",
  "ca_kitchen": "ca_kitchen",
  "cashier kitchen book": "ca_kitchen",
  "capayroll": "ca_payroll",
  "ca_payroll": "ca_payroll",
  "cashier payroll book": "ca_payroll"
};

export function getCashierMeta(rawBook: any) {
  const key = String(rawBook || "CABank").trim().toLowerCase();
  const tableName = CASHIER_TABLE_MAP[key] || "ca_bank";
  switch (tableName) {
    case "ca_cash":    return { tableName, prefix: "CAC", bookTitle: "Cashier Cash Book" };
    case "ca_office":  return { tableName, prefix: "CAO", bookTitle: "Cashier Office Book" };
    case "ca_kitchen": return { tableName, prefix: "CAK", bookTitle: "Cashier Kitchen Book" };
    case "ca_payroll": return { tableName, prefix: "CAP", bookTitle: "Cashier Payroll Book" };
    default:           return { tableName, prefix: "CAB", bookTitle: "Cashier Bank Book" };
  }
}

async function createTargetCashierTransferStatement(db: any, body: any, sourceBookTitle: string, targetTable: string, targetPrefix: string, targetBookTitle: string, entryDate: string, my: string, normFy: string, createdBy: string, transferUid: string, preservedMeta: any = null) {
  const debit = parseAccountingNum(body.debit);
  const credit = parseAccountingNum(body.credit);
  const targetDebit = credit;
  const targetCredit = debit;

  const targetVrNo = preservedMeta?.vrNo || await generateVoucherNo(db, targetTable, targetPrefix, entryDate);
  const targetNo = preservedMeta?.no ? parseInt(preservedMeta.no, 10) : await generateFyNo(db, targetTable, normFy);
  const targetDesc = `[Transfer from ${sourceBookTitle}] ${body.description || ""}`.trim();
  const respPersonVal = body.respPerson || body.responsibility_person || "";

  const transferCoa = await resolveCoaForEntry(db, {
    uniqueId: transferUid,
    category: "Transfer",
    subCategory: "Inter-Book Transfer",
    bookScope: "CASHIER"
  });

  const stmt = db.prepare(`
    INSERT INTO ${targetTable} (
      no, date, responsibility_person, category, sub_category, description, method,
      debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
      coa_id, account_code, account_type
    ) VALUES (?, ?, ?, 'Transfer', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
  `).bind(
    targetNo, entryDate, respPersonVal, transferCoa.subCategory || "Inter-Book Transfer",
    targetDesc, body.method || "Cash", targetDebit, targetCredit, sourceBookTitle, targetVrNo,
    my, normFy, targetBookTitle, createdBy, transferUid,
    transferCoa.coaId, transferCoa.accountCode, transferCoa.accountType
  );

  return { stmt, targetNo };
}

export async function getCashierData(db: any, body: any) {
  try {
    const rawBook = body.bookName || "CABank";
    const { tableName, bookTitle } = getCashierMeta(rawBook);
    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const categoryFilter = String(body.category || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || 20, 10) || 20));
    const offset = (page - 1) * limit;

    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);
    const isAllFy = String(body.fy || "").trim().toLowerCase() === "all";

    let totalIncome = 0;
    let totalExpense = 0;
    let metaTotalRows = 0;

    if (!isExport) {
      const metaStats = await readTableMetaStats(db, tableName, isAllFy, activeFy);
      totalIncome = metaStats.totalIncome;
      totalExpense = metaStats.totalExpense;
      metaTotalRows = metaStats.totalRows;
    }

    const balance = Math.round((totalIncome - totalExpense) * 100) / 100;
    const whereClauses: string[] = !isAllFy ? [`fy = ?`] : [];
    const params: any[] = !isAllFy ? [activeFy] : [];

    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (categoryFilter && categoryFilter !== "all") {
      whereClauses.push(`category = ?`);
      params.push(categoryFilter);
    }
    if (searchVal) {
      const p = `%${searchVal}%`;
      whereClauses.push(
        `(description ILIKE ? OR category ILIKE ? OR sub_category ILIKE ? OR account_code ILIKE ? OR responsibility_person ILIKE ? OR vr_no ILIKE ? OR method ILIKE ? OR transfer ILIKE ? OR CAST(debit AS TEXT) ILIKE ? OR CAST(credit AS TEXT) ILIKE ?)`
      );
      params.push(p, p, p, p, p, p, p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const selectCols = `id, no, date, responsibility_person as "respPerson", category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type`;
    const hasFilters = Boolean(searchVal || dateFrom || dateTo || (categoryFilter && categoryFilter !== "all"));

    let rawRows: any[] = [];
    let totalRows = 0;

    if (isExport) {
      const expBatch = [
        db.prepare(`SELECT ${selectCols} FROM ${tableName} ${whereSql} ORDER BY no DESC, id DESC LIMIT ? OFFSET ?`).bind(...params, limit, offset)
      ];
      if (page === 1) {
        expBatch.push(db.prepare(`SELECT COUNT(id) as c FROM ${tableName} ${whereSql}`).bind(...params));
      }
      const expRes = await db.batch(expBatch);
      rawRows = expRes[0]?.results || [];
      totalRows = (page === 1) ? parseInt(expRes[1]?.results?.[0]?.c || 0, 10) : 0;
    } else if (!hasFilters) {
      totalRows = metaTotalRows;
      const rowsRes = await db.prepare(`
        SELECT ${selectCols}
        FROM ${tableName}
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all();
      rawRows = rowsRes.results || [];
    } else {
      const rowsRes = await db.prepare(`
        SELECT COUNT(*) OVER() as _total_count, ${selectCols}
        FROM ${tableName}
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all();
      rawRows = rowsRes.results || [];
      totalRows = rawRows.length > 0 ? parseInt(rawRows[0]._total_count || 0, 10) : 0;
    }

    const formattedRows = rawRows.map((row: any) => {
      const uid = String(row.uniqueid || "");
      return {
        id: row.id,
        no: Math.floor(parseFloat(row.no || row.id || 1)),
        date: row.date || "",
        respPerson: row.respPerson || row.responsibility_person || "",
        category: row.category || "",
        subCategory: row.sub_category || "",
        sub_category: row.sub_category || "",
        description: row.description || "",
        method: row.method || "Cash",
        debit: parseFloat(row.debit || 0),
        credit: parseFloat(row.credit || 0),
        balances: parseFloat(row.balances || 0),
        transfer: row.transfer || "",
        vrNo: row.vr_no || "",
        my: row.my || "",
        fy: normalizeFyStr(row.fy || activeFy),
        bookName: row.book_name || bookTitle,
        createdBy: row.created_by || "Cashier",
        createdAt: row.created_at || "",
        uniqueId: uid || `ID_${row.id}`,
        coaId: parseInt(row.coa_id || 0, 10),
        accountCode: row.account_code || "",
        accountType: row.account_type || "",
        isLocked: isAutoLockedUniqueId(uid, row.is_locked)
      };
    });

    return {
      success: true,
      data: formattedRows,
      totalRows,
      page,
      limit,
      stats: { totalIncome, totalExpense, balance }
    };
  } catch (err: any) {
    console.error("Error in getCashierData:", err);
    return {
      success: false,
      message: "Cashier စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function getTodayIncomeForCashier(db: any, body: any) {
  try {
    const todayDate = body.date ? getMyanmarDateString(body.date) : getMyanmarDateString();
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = Math.min(500, Math.max(1, parseInt(body.limit || 200, 10)));
    const offset = (page - 1) * limit;

    const rowsRes = await db.prepare(`
      SELECT student_id, id, no, effect_date, date, fy, fyid, fyid_name, class,
             category, sub_category, method, debit, credit, aut_amount, promo,
             my, vr_no, remark, uniqueid, is_locked, coa_id, account_code, account_type
      FROM income
      WHERE date = ?
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `).bind(todayDate, limit, offset).all();

    const rawRows = rowsRes.results || [];
    const fallbackFy = `FY ${getCurrentAcademicYear()}`;
    const formattedRows = rawRows.map((row: any) => ({
      id: row.student_id || row.id,
      no: Math.floor(parseFloat(row.no || row.id || 1)),
      effDate: row.effect_date || row.date || "",
      date: row.date || "",
      fy: normalizeFyStr(row.fy || fallbackFy),
      fyid: row.fyid || "",
      fyidName: row.fyid_name || "",
      class: row.class || "",
      category: row.category || "",
      subCategory: row.sub_category || "",
      sub_category: row.sub_category || "",
      accountName: row.sub_category || "",
      method: row.method || "Cash",
      debit: parseFloat(row.debit || 0),
      credit: parseFloat(row.credit || 0),
      autAmount: parseFloat(row.aut_amount || 0),
      promo: row.promo || "",
      my: row.my || "",
      vrNo: row.vr_no || "",
      remark: row.remark || "",
      uniqueId: row.uniqueid || `INC_${row.id}`,
      coaId: parseInt(row.coa_id || 0, 10),
      accountCode: row.account_code || "",
      accountType: row.account_type || "REVENUE",
      isLocked: Boolean(row.is_locked)
    }));

    return {
      success: true,
      data: formattedRows,
      totalRows: formattedRows.length
    };
  } catch (err: any) {
    console.error("Error in getTodayIncomeForCashier:", err);
    return {
      success: false,
      message: "ယနေ့ ဝင်ငွေစာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function saveCashierEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || "CABank";
    const { tableName, prefix, bookTitle } = getCashierMeta(rawBook);
    const createdBy = session?.name || body.createdBy || "Cashier";

    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);
    const respPersonVal = body.respPerson || body.responsibility_person || "";

    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport || body.skipAutoPost);

    const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(prefix || "CAS");

    const existingCheck = await db.prepare(`SELECT id, vr_no FROM ${tableName} WHERE uniqueid = ?`).bind(uniqueid).first();
    if (existingCheck && !body.isUpdate && !isMigration) {
      return {
        success: true,
        message: "ဤ Cashier စာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: uniqueid,
        vrNo: existingCheck.vr_no || body.vrNo || ""
      };
    }

    const newNo = (isMigration && body.no) ? parseInt(body.no, 10) : await generateFyNo(db, tableName, fy);
    const isTempVr = !body.vrNo || body.isOfflineTempVr || String(body.vrNo).startsWith("TEMP-") || /^OFF-\d{6}$/.test(String(body.vrNo));
    const vrNo = (!isTempVr && body.vrNo) ? body.vrNo : await generateVoucherNo(db, tableName, prefix, entryDate);

    const coa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type,
      category: body.category || "Income",
      subCategory: body.subCategory ?? body.sub_category ?? "",
      bookScope: tableName.toUpperCase(),
      uniqueId: uniqueid,
      debit,
      credit
    });

    if (isMigration) {
      await db.prepare(`
        INSERT INTO ${tableName} (
          no, date, responsibility_person, category, sub_category, description, method,
          debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
          coa_id, account_code, account_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
        ON CONFLICT (uniqueid) DO UPDATE SET
          no = EXCLUDED.no, date = EXCLUDED.date, responsibility_person = EXCLUDED.responsibility_person,
          category = EXCLUDED.category, sub_category = EXCLUDED.sub_category, description = EXCLUDED.description,
          method = EXCLUDED.method, debit = EXCLUDED.debit, credit = EXCLUDED.credit, transfer = EXCLUDED.transfer,
          vr_no = EXCLUDED.vr_no, my = EXCLUDED.my, fy = EXCLUDED.fy, book_name = EXCLUDED.book_name,
          coa_id = EXCLUDED.coa_id, account_code = EXCLUDED.account_code, account_type = EXCLUDED.account_type
      `).bind(
        newNo, entryDate, respPersonVal, coa.category, coa.subCategory, body.description || "",
        body.method || "Cash", debit, credit, body.transfer || "", vrNo, my, fy,
        bookTitle, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType
      ).run();

      return {
        success: true,
        message: "Cashier စာရင်းသစ် အောင်မြင်စွာ တိုက်ရိုက် သွင်းယူပြီးပါပြီ။",
        uniqueId: uniqueid,
        vrNo,
        accountCode: coa.accountCode
      };
    }

    const batchStatements = [
      db.prepare(`
        INSERT INTO ${tableName} (
          no, date, responsibility_person, category, sub_category, description, method,
          debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
          coa_id, account_code, account_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
      `).bind(
        newNo, entryDate, respPersonVal, coa.category, coa.subCategory, body.description || "",
        body.method || "Cash", debit, credit, body.transfer || "", vrNo, my, fy,
        bookTitle, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType
      )
    ];

    const isTransfer = String(coa.category || "").trim() === "Transfer" && body.transfer;
    let targetTableName: string | null = null;
    let targetInsertedNo: number | null = null;

    if (isTransfer) {
      const { tableName: targetTable, prefix: targetPrefix, bookTitle: targetBookTitle } = getCashierMeta(body.transfer);
      if (targetTable !== tableName) {
        targetTableName = targetTable;
        const transferUid = `TRANS_${uniqueid}`;
        const targetCheck = await db.prepare(`SELECT id FROM ${targetTable} WHERE uniqueid = ?`).bind(transferUid).first();
        if (!targetCheck) {
          const built = await createTargetCashierTransferStatement(
            db, body, bookTitle, targetTable, targetPrefix, targetBookTitle, entryDate, my, fy, createdBy, transferUid
          );
          batchStatements.push(built.stmt);
          targetInsertedNo = built.targetNo;
        }
      }
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, fy, entryDate, { fromNo: newNo });
    if (targetTableName && targetTableName !== tableName) {
      await recalculateLedgerBalances(db, targetTableName, fy, entryDate, targetInsertedNo ? { fromNo: targetInsertedNo } : {});
    }

    return {
      success: true,
      message: "Cashier စာရင်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      uniqueId: uniqueid,
      vrNo,
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in saveCashierEntry:", err);
    return {
      success: false,
      message: "Cashier စာရင်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function updateCashierEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || "CABank";
    const { tableName, bookTitle } = getCashierMeta(rawBook);
    const uniqueid = body.uniqueId || body.uniqueid;

    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, fy, date, transfer, is_locked, uniqueid FROM ${tableName} WHERE uniqueid = ?`
    ).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLockedUniqueId(uid, existing.is_locked) && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် မူရင်းစာအုပ်မှ အလိုအလျောက် ရောက်ရှိလာသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ပြင်ဆင်နိုင်ပါသည်။"
      };
    }

    const oldNo = existing.no ? parseInt(existing.no, 10) : null;
    const oldFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || "9999-12-31";
    const transferUid = `TRANS_${uniqueid}`;

    const entryDate = getMyanmarDateString(body.date || existing.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const fyChanged = Boolean(oldFy && oldFy !== fy);
    const assignedNo = fyChanged ? await generateFyNo(db, tableName, fy) : oldNo;
    const recalcDate = (entryDate < oldDate) ? entryDate : oldDate;

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);
    const respPersonVal = body.respPerson || body.responsibility_person || "";

    const coa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type,
      category: body.category || "Income",
      subCategory: body.subCategory ?? body.sub_category ?? "",
      bookScope: tableName.toUpperCase(),
      uniqueId: uniqueid,
      debit,
      credit
    });

    const isTransfer = String(coa.category || "").trim() === "Transfer" && body.transfer;
    let targetTableName: string | null = null;
    let targetMetaObj: any = null;

    if (isTransfer) {
      targetMetaObj = getCashierMeta(body.transfer);
      if (targetMetaObj.tableName !== tableName) {
        targetTableName = targetMetaObj.tableName;
      }
    }

    const batchStatements: any[] = [];
    const deletedTransferTables = new Map<string, any>();
    let preservedTargetMeta: any = null;

    if (existing.transfer || isTransfer) {
      const tables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"];
      const checks = await db.batch(
        tables.map((tbl) => db.prepare(`SELECT no, vr_no, fy FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid))
      );
      checks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const tbl = tables[idx];
          const rFy = row.fy ? normalizeFyStr(row.fy) : (oldFy || fy);
          const rNo = row.no ? parseInt(row.no, 10) : null;
          deletedTransferTables.set(tbl, { no: rNo, fy: rFy });
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid));

          if (targetTableName && tbl === targetTableName) {
            preservedTargetMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
          }
        }
      });
    }

    batchStatements.push(
      db.prepare(`
        UPDATE ${tableName} SET
          no = ?, date = ?, responsibility_person = ?, category = ?, sub_category = ?, description = ?, method = ?,
          debit = ?, credit = ?, transfer = ?, my = ?, fy = ?,
          coa_id = ?, account_code = ?, account_type = ?
        WHERE uniqueid = ?
      `).bind(
        assignedNo, entryDate, respPersonVal, coa.category, coa.subCategory, body.description || "",
        body.method || "Cash", debit, credit, body.transfer || "", my, fy,
        coa.coaId, coa.accountCode, coa.accountType, uniqueid
      )
    );

    let targetInsertedNo: number | null = null;
    if (targetTableName && targetMetaObj) {
      const built = await createTargetCashierTransferStatement(
        db, body, bookTitle, targetMetaObj.tableName, targetMetaObj.prefix, targetMetaObj.bookTitle,
        entryDate, my, fy, session?.name || "Cashier", transferUid, preservedTargetMeta
      );
      batchStatements.push(built.stmt);
      targetInsertedNo = built.targetNo;
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, fy, recalcDate, assignedNo ? { fromNo: assignedNo } : {});
    if (fyChanged) {
      await recalculateLedgerBalances(db, tableName, oldFy, oldDate, oldNo ? { fromNo: oldNo } : {});
    }
    if (targetTableName && targetTableName !== tableName) {
      await recalculateLedgerBalances(db, targetTableName, fy, recalcDate, targetInsertedNo ? { fromNo: targetInsertedNo } : {});
    }
    for (const [delTbl, meta] of deletedTransferTables.entries()) {
      if (delTbl === tableName) continue;
      if (delTbl !== targetTableName || meta.fy !== fy) {
        await recalculateLedgerBalances(db, delTbl, meta.fy, oldDate, meta.no ? { fromNo: meta.no } : {});
      }
    }

    return {
      success: true,
      message: "Cashier စာရင်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။",
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in updateCashierEntry:", err);
    return {
      success: false,
      message: "Cashier စာရင်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function deleteCashierEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || "CABank";
    const { tableName } = getCashierMeta(rawBook);
    const uniqueid = body.uniqueId || body.uniqueid;

    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, fy, date, transfer, is_locked, uniqueid FROM ${tableName} WHERE uniqueid = ?`
    ).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLockedUniqueId(uid, existing.is_locked) && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် မူရင်းစာအုပ်မှ အလိုအလျောက် ရောက်ရှိလာသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ဖျက်သိမ်းနိုင်ပါသည်။"
      };
    }

    const targetFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || null;
    const transferUid = `TRANS_${uniqueid}`;

    const batchStatements = [
      db.prepare(`DELETE FROM ${tableName} WHERE uniqueid = ?`).bind(uniqueid)
    ];

    const linkedRecalcs: any[] = [];
    if (existing.transfer || uid.startsWith("TRANS_")) {
      const tables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"];
      const checks = await db.batch(
        tables.map((tbl) => db.prepare(`SELECT no, fy FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid))
      );
      checks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const tbl = tables[idx];
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid));
          if (tbl !== tableName) {
            linkedRecalcs.push({
              tbl,
              fy: row.fy ? normalizeFyStr(row.fy) : targetFy,
              no: row.no ? parseInt(row.no, 10) : null
            });
          }
        }
      });
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, targetFy, oldDate, existing.no ? { fromNo: parseInt(existing.no, 10) } : {});
    for (const item of linkedRecalcs) {
      await recalculateLedgerBalances(db, item.tbl, item.fy, oldDate, item.no ? { fromNo: item.no } : {});
    }

    return { success: true, message: "Cashier စာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteCashierEntry:", err);
    return {
      success: false,
      message: "Cashier စာရင်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}
