// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MAIN BANK & CASH BOOKS (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/ledger-bankcash.ts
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

const BANK_CASH_TABLE_MAP: Record<string, string> = {
  "bank": "bank",
  "main bank book": "bank",
  "bank book": "bank",
  "cash": "cash",
  "main cash book": "cash",
  "cash book": "cash",
  "office": "office",
  "office exp book": "office",
  "office book": "office",
  "kitchen": "kitchen",
  "kitchen exp book": "kitchen",
  "kitchen book": "kitchen",
  "payroll": "payroll",
  "hr payroll exp book": "payroll",
  "salary book": "payroll"
};

export const MAIN_TO_CASHIER_TABLE: Record<string, string> = {
  bank: "ca_bank",
  cash: "ca_cash",
  office: "ca_office",
  kitchen: "ca_kitchen",
  payroll: "ca_payroll"
};

export function getBankCashTableName(rawBook: any): string {
  if (!rawBook) return "cash";
  return BANK_CASH_TABLE_MAP[String(rawBook).trim().toLowerCase()] || "cash";
}

export function getTablePrefix(tableName: string): string {
  switch (tableName) {
    case "bank":       return "BNK";
    case "cash":       return "CAH";
    case "office":     return "OFF";
    case "kitchen":    return "KIT";
    case "payroll":    return "SAL";
    case "ca_bank":    return "CAB";
    case "ca_cash":    return "CAC";
    case "ca_office":  return "CAO";
    case "ca_kitchen": return "CAK";
    case "ca_payroll": return "CAP";
    default:           return "BCK";
  }
}

export function getBookTitle(tableName: string): string {
  switch (tableName) {
    case "bank":       return "Main Bank Book";
    case "cash":       return "Main Cash Book";
    case "office":     return "Office Exp Book";
    case "kitchen":    return "Kitchen Exp Book";
    case "payroll":    return "HR Payroll Exp Book";
    case "ca_bank":    return "Cashier Bank Book";
    case "ca_cash":    return "Cashier Cash Book";
    case "ca_office":  return "Cashier Office Book";
    case "ca_kitchen": return "Cashier Kitchen Book";
    case "ca_payroll": return "Cashier Payroll Book";
    default:           return tableName;
  }
}

export function isAutoLockedUniqueId(uid: any, isLockedFlag = 0): boolean {
  const s = String(uid || "");
  return Boolean(
    isLockedFlag ||
    s.startsWith("UNIPROFIT_") ||
    s.startsWith("UNICASHIER_") ||
    s.startsWith("INCCASHIER_") ||
    s.startsWith("INCMAIN_") ||
    s.startsWith("TRANS_") ||
    s.startsWith("DAILY_INC_")
  );
}

export async function readTableMetaStats(db: any, tableName: string, isAllFy: boolean, activeFy: string) {
  try {
    if (!isAllFy) {
      const row = await db.prepare(
        `SELECT total_rows, total_debit, total_credit FROM ledger_meta_stats WHERE table_name = ? AND fy = ?`
      ).bind(tableName, activeFy).first();
      if (row) {
        return {
          found: true,
          totalRows: parseInt(row.total_rows || 0, 10),
          totalIncome: parseFloat(row.total_debit || 0),
          totalExpense: parseFloat(row.total_credit || 0)
        };
      }
      const anyStat = await db.prepare(
        `SELECT 1 as ok FROM ledger_meta_stats WHERE table_name = ? LIMIT 1`
      ).bind(tableName).first();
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
        WHERE table_name = ?
      `).bind(tableName).first();
      if (row && parseInt(row.fyCnt || 0, 10) > 0) {
        return {
          found: true,
          totalRows: parseInt(row.total_rows || 0, 10),
          totalIncome: parseFloat(row.total_debit || 0),
          totalExpense: parseFloat(row.total_credit || 0)
        };
      }
    }
  } catch (e) { }

  const fallbackStats = !isAllFy
    ? await db.prepare(`
        SELECT COUNT(id) as cnt, COALESCE(SUM(debit), 0) as "totalIncome", COALESCE(SUM(credit), 0) as "totalExpense"
        FROM ${tableName} WHERE fy = ?
      `).bind(activeFy).first()
    : await db.prepare(`
        SELECT COUNT(id) as cnt, COALESCE(SUM(debit), 0) as "totalIncome", COALESCE(SUM(credit), 0) as "totalExpense"
        FROM ${tableName}
      `).first();

  return {
    found: true,
    totalRows: parseInt(fallbackStats?.cnt || 0, 10),
    totalIncome: parseFloat(fallbackStats?.totalIncome || 0),
    totalExpense: parseFloat(fallbackStats?.totalExpense || 0)
  };
}

export async function createTargetTransferStatement(db: any, body: any, sourceTable: string, targetTable: string, entryDate: string, my: string, normFy: string, createdBy: string, transferUid: string, preservedMeta: any = null) {
  const debit = parseAccountingNum(body.debit);
  const credit = parseAccountingNum(body.credit);
  const targetDebit = credit;
  const targetCredit = debit;

  const targetPrefix = getTablePrefix(targetTable);
  const targetVrNo = preservedMeta?.vrNo || await generateVoucherNo(db, targetTable, targetPrefix, entryDate);
  const targetNo = preservedMeta?.no ? parseInt(preservedMeta.no, 10) : await generateFyNo(db, targetTable, normFy);
  const sourceBookTitle = getBookTitle(sourceTable);
  const targetBookTitle = getBookTitle(targetTable);
  const targetDesc = `[Transfer from ${sourceBookTitle}] ${body.description || ""}`.trim();

  const transferCoa = await resolveCoaForEntry(db, {
    uniqueId: transferUid,
    category: "Transfer",
    subCategory: "Inter-Book Transfer",
    bookScope: targetTable.toUpperCase()
  });

  let stmt: any;
  if (targetTable === "office") {
    stmt = db.prepare(`
      INSERT INTO office (
        no, date, category, sub_category, description, unit, unit_price, method,
        debit, credit, balances, liabilities, transfer, vr_no, my, fy, book_name,
        created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, 'Transfer', ?, ?, 0, 0, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, NOW(), 1, ?, ?, ?, ?)
    `).bind(
      targetNo, entryDate, transferCoa.subCategory || "Inter-Book Transfer", targetDesc,
      body.method || "Cash", targetDebit, targetCredit, sourceBookTitle, targetVrNo,
      my, normFy, targetBookTitle, createdBy, transferUid,
      transferCoa.coaId, transferCoa.accountCode, transferCoa.accountType
    );
  } else if (targetTable === "payroll") {
    stmt = db.prepare(`
      INSERT INTO payroll (
        no, date, category, sub_category, staff_id, description, method,
        debit, credit, balances, unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy, book_name,
        created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, 'Transfer', ?, 'Normal', ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, NOW(), 1, ?, ?, ?, ?)
    `).bind(
      targetNo, entryDate, transferCoa.subCategory || "Inter-Book Transfer", targetDesc,
      body.method || "Cash", targetDebit, targetCredit, sourceBookTitle, targetVrNo,
      my, normFy, targetBookTitle, createdBy, transferUid,
      transferCoa.coaId, transferCoa.accountCode, transferCoa.accountType
    );
  } else {
    stmt = db.prepare(`
      INSERT INTO ${targetTable} (
        no, date, category, sub_category, description, method,
        debit, credit, balances, transfer, vr_no, my, fy, book_name,
        created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, 'Transfer', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), 1, ?, ?, ?, ?)
    `).bind(
      targetNo, entryDate, transferCoa.subCategory || "Inter-Book Transfer", targetDesc,
      body.method || "Cash", targetDebit, targetCredit, sourceBookTitle, targetVrNo,
      my, normFy, targetBookTitle, createdBy, transferUid,
      transferCoa.coaId, transferCoa.accountCode, transferCoa.accountType
    );
  }

  return { stmt, targetNo };
}

export async function createCashierMirrorTransferStatement(
  db: any,
  caTable: string,
  partnerCaTable: string,
  entryDate: string,
  my: string,
  normFy: string,
  createdBy: string,
  caUid: string,
  method: string,
  debit: number,
  credit: number,
  description: string,
  sourceMainTitle: string,
  preservedMeta: any = null
) {
  const caPrefix = getTablePrefix(caTable);
  const caVrNo = preservedMeta?.vrNo || await generateVoucherNo(db, caTable, caPrefix, entryDate);
  const caNo = preservedMeta?.no ? parseInt(preservedMeta.no, 10) : await generateFyNo(db, caTable, normFy);
  const partnerCaTitle = getBookTitle(partnerCaTable);

  const transferCoa = await resolveCoaForEntry(db, {
    uniqueId: caUid,
    category: "Transfer",
    subCategory: "Inter-Book Transfer",
    bookScope: "CASHIER"
  });

  const stmt = db.prepare(`
    INSERT INTO ${caTable} (
      no, date, responsibility_person, category, sub_category, description, method,
      debit, credit, balances, transfer, vr_no, my, fy, book_name,
      created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type
    ) VALUES (?, ?, ?, 'Transfer', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), 1, ?, ?, ?, ?)
  `).bind(
    caNo, entryDate, createdBy || "Admin", transferCoa.subCategory || "Inter-Book Transfer",
    description, method, debit, credit, partnerCaTitle, caVrNo,
    my, normFy, sourceMainTitle, createdBy || "Admin", caUid,
    transferCoa.coaId, transferCoa.accountCode, transferCoa.accountType
  );

  return { stmt, caNo };
}

export async function getBankCashData(db: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "cash";
    const tableName = getBankCashTableName(rawBook);
    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();
    const categoryFilter = String(body.category || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10) || 20));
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
        `(description ILIKE ? OR category ILIKE ? OR sub_category ILIKE ? OR account_code ILIKE ? OR CAST(debit AS TEXT) ILIKE ? OR CAST(credit AS TEXT) ILIKE ? OR vr_no ILIKE ?)`
      );
      params.push(p, p, p, p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const selectCols = `id, no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type`;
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
        category: row.category || "",
        subCategory: row.sub_category || "",
        sub_category: row.sub_category || "",
        description: row.description || "",
        method: row.method || (tableName === "bank" ? "Bank" : "Cash"),
        debit: parseFloat(row.debit || 0),
        credit: parseFloat(row.credit || 0),
        balances: parseFloat(row.balances || 0),
        transfer: row.transfer || "",
        vrNo: row.vr_no || "",
        my: row.my || "",
        fy: normalizeFyStr(row.fy || activeFy),
        bookName: row.book_name || rawBook,
        createdBy: row.created_by || "Admin",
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
    console.error("Error in getBankCashData:", err);
    return {
      success: false,
      message: "Bank/Cash စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function saveBankCashEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "cash";
    const tableName = getBankCashTableName(rawBook);
    const createdBy = session?.name || body.createdBy || "Admin";

    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);

    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport || body.skipAutoPost);

    const prefix = getTablePrefix(tableName);
    const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(prefix || "BCK");

    const existingCheck = await db.prepare(`SELECT id, vr_no FROM ${tableName} WHERE uniqueid = ?`).bind(uniqueid).first();
    if (existingCheck && !body.isUpdate && !isMigration) {
      return {
        success: true,
        message: "ဤစာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: uniqueid,
        vrNo: existingCheck.vr_no || body.vrNo || ""
      };
    }

    const newNo = (isMigration && body.no) ? parseInt(body.no, 10) : await generateFyNo(db, tableName, fy);
    const isTempVr = !body.vrNo || body.isOfflineTempVr || String(body.vrNo).startsWith("TEMP-") || String(body.vrNo).startsWith("OFF-");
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
          no, date, category, sub_category, description, method, debit, credit, balances,
          transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
          coa_id, account_code, account_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
        ON CONFLICT (uniqueid) DO UPDATE SET
          no = EXCLUDED.no, date = EXCLUDED.date, category = EXCLUDED.category,
          sub_category = EXCLUDED.sub_category, description = EXCLUDED.description,
          method = EXCLUDED.method, debit = EXCLUDED.debit, credit = EXCLUDED.credit,
          transfer = EXCLUDED.transfer, vr_no = EXCLUDED.vr_no, my = EXCLUDED.my, fy = EXCLUDED.fy,
          coa_id = EXCLUDED.coa_id, account_code = EXCLUDED.account_code, account_type = EXCLUDED.account_type
      `).bind(
        newNo, entryDate, coa.category, coa.subCategory, body.description || "",
        body.method || (tableName === "bank" ? "Bank" : "Cash"), debit, credit,
        body.transfer || "", vrNo, my, fy, getBookTitle(tableName), createdBy, uniqueid,
        coa.coaId, coa.accountCode, coa.accountType
      ).run();

      return {
        success: true,
        message: "စာရင်းသစ် အောင်မြင်စွာ တိုက်ရိုက် သွင်းယူပြီးပါပြီ။",
        uniqueId: uniqueid,
        vrNo,
        accountCode: coa.accountCode
      };
    }

    const methodVal = body.method || (tableName === "bank" ? "Bank" : "Cash");
    const sourceBookTitle = getBookTitle(tableName);

    const batchStatements = [
      db.prepare(`
        INSERT INTO ${tableName} (
          no, date, category, sub_category, description, method, debit, credit, balances,
          transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
          coa_id, account_code, account_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
      `).bind(
        newNo, entryDate, coa.category, coa.subCategory, body.description || "",
        methodVal, debit, credit,
        body.transfer || "", vrNo, my, fy, sourceBookTitle, createdBy, uniqueid,
        coa.coaId, coa.accountCode, coa.accountType
      )
    ];

    const isTransfer = String(coa.category || "").trim() === "Transfer" && body.transfer;
    let targetTable: string | null = null;
    let targetInsertedNo: number | null = null;
    let caSourceTable: string | null = null;
    let caSourceInsertedNo: number | null = null;
    let caTargetTable: string | null = null;
    let caTargetInsertedNo: number | null = null;

    if (isTransfer) {
      targetTable = getBankCashTableName(body.transfer);
      if (targetTable !== tableName) {
        const transferUid = `TRANS_${uniqueid}`;
        const built = await createTargetTransferStatement(
          db, body, tableName, targetTable, entryDate, my, fy, createdBy, transferUid
        );
        batchStatements.push(built.stmt);
        targetInsertedNo = built.targetNo;

        // 🌟 Auto-Mirror to Cashier Books (Cashier Source & Cashier Target)
        caSourceTable = MAIN_TO_CASHIER_TABLE[tableName] || null;
        caTargetTable = MAIN_TO_CASHIER_TABLE[targetTable] || null;
        if (caSourceTable && caTargetTable) {
          const caSrcUid = `TRANS_CASRC_${uniqueid}`;
          const caDstUid = `TRANS_CADST_${uniqueid}`;
          const srcDesc = String(body.description || `${sourceBookTitle} Transfer to ${getBookTitle(targetTable)}`).trim();
          const dstDesc = `[Transfer from ${getBookTitle(caSourceTable)}] ${body.description || ""}`.trim();

          const builtCaSrc = await createCashierMirrorTransferStatement(
            db, caSourceTable, caTargetTable, entryDate, my, fy, createdBy, caSrcUid,
            methodVal, debit, credit, srcDesc, sourceBookTitle
          );
          const builtCaDst = await createCashierMirrorTransferStatement(
            db, caTargetTable, caSourceTable, entryDate, my, fy, createdBy, caDstUid,
            methodVal, credit, debit, dstDesc, sourceBookTitle
          );

          batchStatements.push(builtCaSrc.stmt, builtCaDst.stmt);
          caSourceInsertedNo = builtCaSrc.caNo;
          caTargetInsertedNo = builtCaDst.caNo;
        }
      }
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, fy, entryDate, { fromNo: newNo });
    if (targetTable && targetTable !== tableName) {
      await recalculateLedgerBalances(db, targetTable, fy, entryDate, targetInsertedNo ? { fromNo: targetInsertedNo } : {});
    }
    if (caSourceTable && caSourceInsertedNo) {
      await recalculateLedgerBalances(db, caSourceTable, fy, entryDate, { fromNo: caSourceInsertedNo });
    }
    if (caTargetTable && caTargetInsertedNo) {
      await recalculateLedgerBalances(db, caTargetTable, fy, entryDate, { fromNo: caTargetInsertedNo });
    }

    return {
      success: true,
      message: "စာရင်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      uniqueId: uniqueid,
      vrNo,
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in saveBankCashEntry:", err);
    return {
      success: false,
      message: "စာရင်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function updateBankCashEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "cash";
    const tableName = getBankCashTableName(rawBook);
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
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် အခြားစာအုပ်မှ လွှဲပြောင်းထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ပြင်ဆင်နိုင်ပါသည်။"
      };
    }

    const oldNo = existing.no ? parseInt(existing.no, 10) : null;
    const oldFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || "9999-12-31";
    const transferUid = `TRANS_${uniqueid}`;
    const caSrcUid = `TRANS_CASRC_${uniqueid}`;
    const caDstUid = `TRANS_CADST_${uniqueid}`;

    const entryDate = getMyanmarDateString(body.date || existing.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const fyChanged = Boolean(oldFy && oldFy !== fy);
    const assignedNo = fyChanged ? await generateFyNo(db, tableName, fy) : oldNo;
    const recalcDate = (entryDate < oldDate) ? entryDate : oldDate;

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);
    const createdBy = session?.name || "Admin";
    const methodVal = body.method || (tableName === "bank" ? "Bank" : "Cash");
    const sourceBookTitle = getBookTitle(tableName);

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
    const targetTable = isTransfer ? getBankCashTableName(body.transfer) : null;
    const caSourceTable = (isTransfer && targetTable && targetTable !== tableName) ? (MAIN_TO_CASHIER_TABLE[tableName] || null) : null;
    const caTargetTable = (isTransfer && targetTable && targetTable !== tableName) ? (MAIN_TO_CASHIER_TABLE[targetTable] || null) : null;

    const batchStatements: any[] = [];
    const deletedTransferTables = new Map<string, any>();
    let preservedTargetMeta: any = null;
    let preservedCaSrcMeta: any = null;
    let preservedCaDstMeta: any = null;

    if (existing.transfer || isTransfer) {
      const mainTables = ["bank", "cash", "office", "kitchen", "payroll"];
      const mainChecks = await db.batch(
        mainTables.map((tbl) => db.prepare(`SELECT no, vr_no, fy FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid))
      );
      mainChecks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const tbl = mainTables[idx];
          const rFy = row.fy ? normalizeFyStr(row.fy) : (oldFy || fy);
          const rNo = row.no ? parseInt(row.no, 10) : null;
          deletedTransferTables.set(tbl, { no: rNo, fy: rFy });
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid));

          if (targetTable && tbl === targetTable) {
            preservedTargetMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
          }
        }
      });

      const caTables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"];
      const caChecks = await db.batch(
        caTables.map((tbl) =>
          db.prepare(`SELECT uniqueid, no, vr_no, fy FROM ${tbl} WHERE uniqueid IN (?, ?)`).bind(caSrcUid, caDstUid)
        )
      );
      caChecks.forEach((res: any, idx: number) => {
        const rows = res?.results || [];
        if (rows.length > 0) {
          const tbl = caTables[idx];
          rows.forEach((row: any) => {
            const rFy = row.fy ? normalizeFyStr(row.fy) : (oldFy || fy);
            const rNo = row.no ? parseInt(row.no, 10) : null;
            const prev = deletedTransferTables.get(tbl);
            if (!prev || (rNo && (!prev.no || rNo < prev.no))) {
              deletedTransferTables.set(tbl, { no: rNo, fy: rFy });
            }
            if (row.uniqueid === caSrcUid && caSourceTable && tbl === caSourceTable) {
              preservedCaSrcMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
            }
            if (row.uniqueid === caDstUid && caTargetTable && tbl === caTargetTable) {
              preservedCaDstMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
            }
          });
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid IN (?, ?)`).bind(caSrcUid, caDstUid));
        }
      });
    }

    batchStatements.push(
      db.prepare(`
        UPDATE ${tableName} SET
          no = ?, date = ?, category = ?, sub_category = ?, description = ?, method = ?,
          debit = ?, credit = ?, transfer = ?, my = ?, fy = ?,
          coa_id = ?, account_code = ?, account_type = ?
        WHERE uniqueid = ?
      `).bind(
        assignedNo, entryDate, coa.category, coa.subCategory, body.description || "",
        methodVal, debit, credit,
        body.transfer || "", my, fy, coa.coaId, coa.accountCode, coa.accountType, uniqueid
      )
    );

    let targetInsertedNo: number | null = null;
    let caSrcInsertedNo: number | null = null;
    let caDstInsertedNo: number | null = null;

    if (isTransfer && targetTable && targetTable !== tableName) {
      const built = await createTargetTransferStatement(
        db, body, tableName, targetTable, entryDate, my, fy, createdBy, transferUid, preservedTargetMeta
      );
      batchStatements.push(built.stmt);
      targetInsertedNo = built.targetNo;

      if (caSourceTable && caTargetTable) {
        const srcDesc = String(body.description || `${sourceBookTitle} Transfer to ${getBookTitle(targetTable)}`).trim();
        const dstDesc = `[Transfer from ${getBookTitle(caSourceTable)}] ${body.description || ""}`.trim();

        const builtCaSrc = await createCashierMirrorTransferStatement(
          db, caSourceTable, caTargetTable, entryDate, my, fy, createdBy, caSrcUid,
          methodVal, debit, credit, srcDesc, sourceBookTitle, preservedCaSrcMeta
        );
        const builtCaDst = await createCashierMirrorTransferStatement(
          db, caTargetTable, caSourceTable, entryDate, my, fy, createdBy, caDstUid,
          methodVal, credit, debit, dstDesc, sourceBookTitle, preservedCaDstMeta
        );

        batchStatements.push(builtCaSrc.stmt, builtCaDst.stmt);
        caSrcInsertedNo = builtCaSrc.caNo;
        caDstInsertedNo = builtCaDst.caNo;
      }
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, fy, recalcDate, assignedNo ? { fromNo: assignedNo } : {});
    if (fyChanged) {
      await recalculateLedgerBalances(db, tableName, oldFy, oldDate, oldNo ? { fromNo: oldNo } : {});
    }
    if (targetTable && targetTable !== tableName) {
      await recalculateLedgerBalances(db, targetTable, fy, recalcDate, targetInsertedNo ? { fromNo: targetInsertedNo } : {});
    }
    if (caSourceTable && caSrcInsertedNo) {
      await recalculateLedgerBalances(db, caSourceTable, fy, recalcDate, { fromNo: caSrcInsertedNo });
    }
    if (caTargetTable && caDstInsertedNo) {
      await recalculateLedgerBalances(db, caTargetTable, fy, recalcDate, { fromNo: caDstInsertedNo });
    }
    for (const [delTbl, meta] of deletedTransferTables.entries()) {
      if (delTbl === tableName) continue;
      if (
        (delTbl !== targetTable && delTbl !== caSourceTable && delTbl !== caTargetTable) ||
        meta.fy !== fy
      ) {
        await recalculateLedgerBalances(db, delTbl, meta.fy, oldDate, meta.no ? { fromNo: meta.no } : {});
      }
    }

    return {
      success: true,
      message: "စာရင်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။",
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in updateBankCashEntry:", err);
    return {
      success: false,
      message: "စာရင်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function deleteBankCashEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "cash";
    const tableName = getBankCashTableName(rawBook);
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
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် အခြားစာအုပ်မှ လွှဲပြောင်းထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ဖျက်သိမ်းနိုင်ပါသည်။"
      };
    }

    const targetFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || null;
    const transferUid = `TRANS_${uniqueid}`;
    const caSrcUid = `TRANS_CASRC_${uniqueid}`;
    const caDstUid = `TRANS_CADST_${uniqueid}`;

    const batchStatements = [
      db.prepare(`DELETE FROM ${tableName} WHERE uniqueid = ?`).bind(uniqueid)
    ];

    const linkedRecalcs: any[] = [];
    if (existing.transfer || uid.startsWith("TRANS_")) {
      const mainTables = ["bank", "cash", "office", "kitchen", "payroll"];
      const mainChecks = await db.batch(
        mainTables.map((tbl) => db.prepare(`SELECT no, fy FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid))
      );
      mainChecks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const tbl = mainTables[idx];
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

      const caTables = ["ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll"];
      const caChecks = await db.batch(
        caTables.map((tbl) => db.prepare(`SELECT no, fy FROM ${tbl} WHERE uniqueid IN (?, ?)`).bind(caSrcUid, caDstUid))
      );
      caChecks.forEach((res: any, idx: number) => {
        const rows = res?.results || [];
        if (rows.length > 0) {
          const tbl = caTables[idx];
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid IN (?, ?)`).bind(caSrcUid, caDstUid));
          let minNo: number | null = null;
          let rFy = targetFy;
          rows.forEach((r: any) => {
            const n = r.no ? parseInt(r.no, 10) : null;
            if (n && (!minNo || n < minNo)) minNo = n;
            if (r.fy) rFy = normalizeFyStr(r.fy);
          });
          linkedRecalcs.push({ tbl, fy: rFy, no: minNo });
        }
      });
    }

    await db.batch(batchStatements);

    await recalculateLedgerBalances(db, tableName, targetFy, oldDate, existing.no ? { fromNo: parseInt(existing.no, 10) } : {});
    for (const item of linkedRecalcs) {
      await recalculateLedgerBalances(db, item.tbl, item.fy, oldDate, item.no ? { fromNo: item.no } : {});
    }

    return { success: true, message: "စာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteBankCashEntry:", err);
    return {
      success: false,
      message: "စာရင်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}
