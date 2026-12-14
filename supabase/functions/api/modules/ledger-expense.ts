// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - OFFICE & KITCHEN EXPENSE BOOKS (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/ledger-expense.ts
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
import {
  getTablePrefix,
  getBookTitle,
  isAutoLockedUniqueId,
  readTableMetaStats
} from "./ledger-bankcash.ts";

const EXPENSE_TABLE_MAP: Record<string, string> = {
  "kitchen": "kitchen",
  "kitchen exp book": "kitchen",
  "kitchen expense book": "kitchen",
  "office": "office",
  "office exp book": "office",
  "office expense book": "office",
  "payroll": "payroll",
  "hr payroll exp book": "payroll",
  "caoffice": "ca_office",
  "ca_office": "ca_office",
  "cakitchen": "ca_kitchen",
  "ca_kitchen": "ca_kitchen"
};

export function getExpenseTableName(rawBook: any): string {
  if (!rawBook) return "office";
  return EXPENSE_TABLE_MAP[String(rawBook).trim().toLowerCase()] || "office";
}

function extractProductId(body: any = {}, description = "", fallbackId: any = null) {
  if (body.id) return String(body.id).trim();
  if (body.productId) return String(body.productId).trim();
  if (body.product_id) return String(body.product_id).trim();

  if (description) {
    const str = String(description).trim();
    const match = str.match(/PID\s*(\d+)/i);
    if (match && match[1]) return `PID ${match[1].padStart(3, "0")}`;
    const numMatch = str.match(/^(\d+)\s/);
    if (numMatch && numMatch[1]) return numMatch[1];
  }
  return fallbackId ? String(fallbackId).trim() : null;
}

async function syncUniformStock(db: any, productId: any, unitDelta: number) {
  if (!productId || unitDelta === 0) return;
  try {
    const rawPid = String(productId).trim();
    const cleanNum = rawPid.replace(/^PID\s*/i, "").trim();
    const formattedPid = `PID ${cleanNum.padStart(3, "0")}`;
    const numId = parseInt(cleanNum, 10) || 0;

    const item = await db.prepare(`
      SELECT id, opening_stock, selling_unit, unit_price FROM uniform_ledger
      WHERE product_id = ? OR product_id = ? OR id = ? OR uniqueid = ?
      LIMIT 1
    `).bind(formattedPid, rawPid, numId, rawPid).first();

    if (item) {
      const openStock = parseFloat(item.opening_stock || 0);
      const newSellingUnit = Math.max(0, parseFloat(item.selling_unit || 0) + unitDelta);
      const newCurrentQty = Math.max(0, openStock - newSellingUnit);
      const newStockVal = newCurrentQty * parseFloat(item.unit_price || 0);

      await db.prepare(`
        UPDATE uniform_ledger SET selling_unit = ?, current_qty = ?, total_stock_value = ? WHERE id = ?
      `).bind(newSellingUnit, newCurrentQty, newStockVal, item.id).run();
    }
  } catch (e: any) {
    console.warn("Uniform Stock Sync Warning:", e.message);
  }
}

export async function getExpenseData(db: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "office";
    const tableName = getExpenseTableName(rawBook);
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
        `(description ILIKE ? OR category ILIKE ? OR sub_category ILIKE ? OR account_code ILIKE ? OR vr_no ILIKE ? OR method ILIKE ? OR transfer ILIKE ? OR CAST(debit AS TEXT) ILIKE ? OR CAST(credit AS TEXT) ILIKE ?)`
      );
      params.push(p, p, p, p, p, p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    let selectCols = "";
    if (tableName === "payroll") {
      selectCols = `id, no, date, category, sub_category, staff_id, description, method, debit, credit, balances, unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy, book_name, created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type`;
    } else if (tableName === "office") {
      selectCols = `id, no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances, liabilities, transfer, vr_no, my, fy, book_name, created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type`;
    } else {
      selectCols = `id, no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, created_by, created_at, is_locked, uniqueid, coa_id, account_code, account_type`;
    }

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
      let staffIdVal = String(row.staff_id || "").trim();
      if (!staffIdVal && tableName === "payroll") {
        const descMatch = String(row.description || "").match(/(?:FID|PID)\s*0*(\d+)/i);
        staffIdVal = descMatch ? `${descMatch[0].slice(0, 3).toUpperCase()} ${descMatch[1].padStart(3, "0")}` : "Normal";
      }

      return {
        id: row.id,
        no: Math.floor(parseFloat(row.no || row.id || 1)),
        date: row.date || "",
        category: row.category || "",
        subCategory: row.sub_category || "",
        sub_category: row.sub_category || "",
        staffId: staffIdVal,
        description: row.description || "",
        unit: parseFloat(row.unit || 0),
        unitPrice: parseFloat(row.unit_price || 0),
        method: row.method || "Cash",
        debit: parseFloat(row.debit || 0),
        credit: parseFloat(row.credit || 0),
        balances: parseFloat(row.balances || 0),
        liabilities: parseFloat(row.liabilities || 0),
        unpaidBonus: parseFloat(row.unpaid_bonus || 0),
        unpaidFund: parseFloat(row.unpaid_fund || 0),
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
    console.error("Error in getExpenseData:", err);
    return { success: false, message: "Expense ဒေတာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function saveExpenseEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "office";
    const tableName = getExpenseTableName(rawBook);
    const createdBy = session?.name || body.createdBy || "Admin";

    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);
    const unit = parseFloat(body.unit || 0);
    const unitPrice = parseFloat(body.unitPrice || 0);
    const liabilities = parseAccountingNum(body.liabilities);

    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport || body.skipAutoPost);

    const bookPrefix = getTablePrefix(tableName);
    const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(bookPrefix);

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
    const vrNo = (!isTempVr && body.vrNo) ? body.vrNo : await generateVoucherNo(db, tableName, bookPrefix, entryDate);

    const coa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type,
      category: body.category || (tableName === "payroll" ? "Full Time Salary" : "General"),
      subCategory: body.subCategory ?? body.sub_category ?? "",
      bookScope: tableName.toUpperCase(),
      uniqueId: uniqueid,
      debit,
      credit
    });

    if (isMigration) {
      if (tableName === "kitchen") {
        await db.prepare(`
          INSERT INTO kitchen (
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
          body.method || "Cash", debit, credit, body.transfer || "",
          vrNo, my, fy, getBookTitle(tableName), createdBy, uniqueid,
          coa.coaId, coa.accountCode, coa.accountType
        ).run();
      } else {
        await db.prepare(`
          INSERT INTO office (
            no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances,
            liabilities, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
            coa_id, account_code, account_type
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
          ON CONFLICT (uniqueid) DO UPDATE SET
            no = EXCLUDED.no, date = EXCLUDED.date, category = EXCLUDED.category,
            sub_category = EXCLUDED.sub_category, description = EXCLUDED.description,
            unit = EXCLUDED.unit, unit_price = EXCLUDED.unit_price, method = EXCLUDED.method,
            debit = EXCLUDED.debit, credit = EXCLUDED.credit, liabilities = EXCLUDED.liabilities,
            transfer = EXCLUDED.transfer, vr_no = EXCLUDED.vr_no, my = EXCLUDED.my, fy = EXCLUDED.fy,
            coa_id = EXCLUDED.coa_id, account_code = EXCLUDED.account_code, account_type = EXCLUDED.account_type
        `).bind(
          newNo, entryDate, coa.category, coa.subCategory, body.description || "",
          unit, unitPrice, body.method || "Cash", debit, credit, liabilities,
          body.transfer || "", vrNo, my, fy, getBookTitle(tableName), createdBy, uniqueid,
          coa.coaId, coa.accountCode, coa.accountType
        ).run();
      }

      return {
        success: true,
        message: "စာရင်းသစ် အောင်မြင်စွာ တိုက်ရိုက် သွင်းယူပြီးပါပြီ။",
        uniqueId: uniqueid,
        vrNo,
        accountCode: coa.accountCode
      };
    }

    const batchStatements: any[] = [];

    if (tableName === "kitchen") {
      batchStatements.push(
        db.prepare(`
          INSERT INTO kitchen (
            no, date, category, sub_category, description, method, debit, credit, balances,
            transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
            coa_id, account_code, account_type
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
        `).bind(
          newNo, entryDate, coa.category, coa.subCategory, body.description || "",
          body.method || "Cash", debit, credit, body.transfer || "",
          vrNo, my, fy, getBookTitle(tableName), createdBy, uniqueid,
          coa.coaId, coa.accountCode, coa.accountType
        )
      );
    } else {
      batchStatements.push(
        db.prepare(`
          INSERT INTO office (
            no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances,
            liabilities, transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
            coa_id, account_code, account_type
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
        `).bind(
          newNo, entryDate, coa.category, coa.subCategory, body.description || "",
          unit, unitPrice, body.method || "Cash", debit, credit, liabilities,
          body.transfer || "", vrNo, my, fy, getBookTitle(tableName), createdBy, uniqueid,
          coa.coaId, coa.accountCode, coa.accountType
        )
      );
    }

    const isUniform = (tableName === "office") && (coa.category === "Advance Uniform");
    const method = String(body.method || "Cash").toLowerCase();
    const profit = parseFloat(body.profit || 0);
    const costDebit = parseFloat(body.debit || 0);
    const totalCashierIncome = profit;

    const mainTable = (method === "bank") ? "bank" : "cash";
    const caTable = (method === "bank") ? "ca_bank" : "ca_cash";
    let mainInsertedNo: number | null = null;
    let caInsertedNo: number | null = null;
    let caOffInsertedNo: number | null = null;

    if (isUniform) {
      if (profit > 0) {
        const mainPrefix = (method === "bank") ? "BNK" : "CAH";
        const mainVrNo = await generateVoucherNo(db, mainTable, mainPrefix, entryDate);
        const mainNo = await generateFyNo(db, mainTable, fy);
        mainInsertedNo = mainNo;
        const mainProfitUid = `UNIPROFIT_${uniqueid}`;
        const mainDesc = `[Uniform Profit] ${body.description || ""}`.trim();

        const uniProfitCoa = await resolveCoaForEntry(db, {
          uniqueId: mainProfitUid,
          category: "Uniform Profit",
          subCategory: "Uniform Sales Profit",
          bookScope: mainTable.toUpperCase()
        });

        batchStatements.push(
          db.prepare(`
            INSERT INTO ${mainTable} (
              no, date, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, 'Uniform Profit', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            mainNo, entryDate, uniProfitCoa.subCategory, mainDesc, body.method || "Cash", profit,
            mainVrNo, my, fy, createdBy, mainProfitUid,
            uniProfitCoa.coaId, uniProfitCoa.accountCode, uniProfitCoa.accountType
          )
        );
      }

      if (totalCashierIncome > 0) {
        const caPrefix = (method === "bank") ? "CAB" : "CAC";
        const caVrNo = await generateVoucherNo(db, caTable, caPrefix, entryDate);
        const caNo = await generateFyNo(db, caTable, fy);
        caInsertedNo = caNo;
        const caUid = `UNICASHIER_${uniqueid}`;
        const caDesc = String(body.description || "").trim();

        const uniMirrorCoa = await resolveCoaForEntry(db, {
          uniqueId: caUid,
          category: "Income Uniform",
          subCategory: "Cashier Uniform Mirror",
          bookScope: "CASHIER"
        });

        batchStatements.push(
          db.prepare(`
            INSERT INTO ${caTable} (
              no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, ?, 'Income Uniform', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            caNo, entryDate, createdBy, uniMirrorCoa.subCategory, caDesc, body.method || "Cash",
            totalCashierIncome, caVrNo, my, fy, createdBy, caUid,
            uniMirrorCoa.coaId, uniMirrorCoa.accountCode, uniMirrorCoa.accountType
          )
        );
      }

      if (costDebit > 0 || credit > 0) {
        const caOffVrNo = await generateVoucherNo(db, "ca_office", "CAO", entryDate);
        const caOffNo = await generateFyNo(db, "ca_office", fy);
        caOffInsertedNo = caOffNo;
        const caOffUid = `UNICASHIER_OFF_${uniqueid}`;
        const caOffDesc = String(body.description || "").trim();

        batchStatements.push(
          db.prepare(`
            INSERT INTO ca_office (
              no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            caOffNo, entryDate, createdBy, coa.category, coa.subCategory, caOffDesc,
            body.method || "Cash", costDebit, credit, caOffVrNo, my, fy, createdBy, caOffUid,
            coa.coaId, coa.accountCode, coa.accountType
          )
        );
      }
    }

    await db.batch(batchStatements);

    if (isUniform) {
      const targetPid = extractProductId(body, body.description, null);
      if (targetPid && unit > 0) {
        await syncUniformStock(db, targetPid, unit);
      }
    }

    await recalculateLedgerBalances(db, tableName, fy, entryDate, { fromNo: newNo });
    if (mainInsertedNo) await recalculateLedgerBalances(db, mainTable, fy, entryDate, { fromNo: mainInsertedNo });
    if (caInsertedNo) await recalculateLedgerBalances(db, caTable, fy, entryDate, { fromNo: caInsertedNo });
    if (caOffInsertedNo) await recalculateLedgerBalances(db, "ca_office", fy, entryDate, { fromNo: caOffInsertedNo });

    return {
      success: true,
      message: "စာရင်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      uniqueId: uniqueid,
      vrNo,
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in saveExpenseEntry:", err);
    return { success: false, message: "စာရင်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function updateExpenseEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "office";
    const tableName = getExpenseTableName(rawBook);
    const uniqueid = body.uniqueId || body.uniqueid;

    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    let existingQuery = "";
    if (tableName === "office") {
      existingQuery = `SELECT no, fy, date, unit, description, id, category, is_locked, uniqueid FROM office WHERE uniqueid = ?`;
    } else {
      existingQuery = `SELECT no, fy, date, description, id, category, is_locked, uniqueid FROM kitchen WHERE uniqueid = ?`;
    }

    const existing = await db.prepare(existingQuery).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLockedUniqueId(uid, existing.is_locked) && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် အခြားစာအုပ်မှ ချိတ်ဆက်ထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ပြင်ဆင်နိုင်ပါသည်။"
      };
    }

    const oldNo = existing.no ? parseInt(existing.no, 10) : null;
    const oldFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || "9999-12-31";
    const oldUnit = parseFloat(existing.unit || 0);
    const oldPid = extractProductId(existing, existing.description, existing.id);
    const wasUniform = (tableName === "office") && (existing.category === "Advance Uniform" || existing.category === "Advance Unifrom");

    const entryDate = getMyanmarDateString(body.date || existing.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const fyChanged = Boolean(oldFy && oldFy !== fy);
    const assignedNo = fyChanged ? await generateFyNo(db, tableName, fy) : oldNo;
    const recalcDate = (entryDate < oldDate) ? entryDate : oldDate;

    const debit = parseAccountingNum(body.debit);
    const credit = parseAccountingNum(body.credit);
    const unit = parseFloat(body.unit || 0);
    const unitPrice = parseFloat(body.unitPrice || 0);
    const liabilities = parseAccountingNum(body.liabilities);

    const coa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type,
      category: body.category || existing.category || "General",
      subCategory: body.subCategory ?? body.sub_category ?? "",
      bookScope: tableName.toUpperCase(),
      uniqueId: uniqueid,
      debit,
      credit
    });

    const isUniform = (tableName === "office") && (coa.category === "Advance Uniform");
    const method = String(body.method || "Cash").toLowerCase();
    const profit = parseFloat(body.profit || 0);
    const costDebit = parseFloat(body.debit || 0);
    const totalCashierIncome = profit;

    const profitUid = `UNIPROFIT_${uniqueid}`;
    const cashierUid = `UNICASHIER_${uniqueid}`;
    const caOfficeUid = `UNICASHIER_OFF_${uniqueid}`;
    const mainTable = (method === "bank") ? "bank" : "cash";
    const caTable = (method === "bank") ? "ca_bank" : "ca_cash";
    const createdBy = session?.name || "Admin";

    const batchStatements: any[] = [];
    const deletedUniRows = new Map<string, any>();
    let exMainMeta: any = null;
    let exCaMeta: any = null;
    let exCaOffMeta: any = null;

    if (wasUniform || isUniform) {
      const uniTargets = [
        { tbl: "cash", uid: profitUid },
        { tbl: "bank", uid: profitUid },
        { tbl: "ca_cash", uid: cashierUid },
        { tbl: "ca_bank", uid: cashierUid },
        { tbl: "ca_office", uid: caOfficeUid }
      ];
      const checks = await db.batch(
        uniTargets.map((t) => db.prepare(`SELECT no, vr_no, fy FROM ${t.tbl} WHERE uniqueid = ?`).bind(t.uid))
      );
      checks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const t = uniTargets[idx];
          const rFy = row.fy ? normalizeFyStr(row.fy) : (oldFy || fy);
          const rNo = row.no ? parseInt(row.no, 10) : null;
          deletedUniRows.set(t.tbl, { no: rNo, fy: rFy });
          batchStatements.push(db.prepare(`DELETE FROM ${t.tbl} WHERE uniqueid = ?`).bind(t.uid));

          if (isUniform) {
            if (t.tbl === mainTable) exMainMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
            if (t.tbl === caTable) exCaMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
            if (t.tbl === "ca_office") exCaOffMeta = { no: (rFy === fy) ? rNo : null, vrNo: row.vr_no || null };
          }
        }
      });
    }

    if (tableName === "kitchen") {
      batchStatements.push(
        db.prepare(`
          UPDATE kitchen SET
            no=?, date=?, category=?, sub_category=?, description=?, method=?,
            debit=?, credit=?, transfer=?, my=?, fy=?,
            coa_id=?, account_code=?, account_type=?
          WHERE uniqueid=?
        `).bind(
          assignedNo, entryDate, coa.category, coa.subCategory, body.description || "",
          body.method || "Cash", debit, credit, body.transfer || "", my, fy,
          coa.coaId, coa.accountCode, coa.accountType, uniqueid
        )
      );
    } else {
      batchStatements.push(
        db.prepare(`
          UPDATE office SET
            no=?, date=?, category=?, sub_category=?, description=?, unit=?, unit_price=?, method=?,
            debit=?, credit=?, liabilities=?, transfer=?, my=?, fy=?,
            coa_id=?, account_code=?, account_type=?
          WHERE uniqueid=?
        `).bind(
          assignedNo, entryDate, coa.category, coa.subCategory, body.description || "",
          unit, unitPrice, body.method || "Cash", debit, credit, liabilities, body.transfer || "",
          my, fy, coa.coaId, coa.accountCode, coa.accountType, uniqueid
        )
      );
    }

    const insertedUniTables = new Map<string, any>();

    if (isUniform) {
      if (profit > 0) {
        const mainPrefix = (method === "bank") ? "BNK" : "CAH";
        const mainVrNo = exMainMeta?.vrNo || await generateVoucherNo(db, mainTable, mainPrefix, entryDate);
        const mainNo = exMainMeta?.no || await generateFyNo(db, mainTable, fy);
        insertedUniTables.set(mainTable, mainNo);
        const mainDesc = `[Uniform Profit] ${body.description || ""}`.trim();

        const uniProfitCoa = await resolveCoaForEntry(db, {
          uniqueId: profitUid,
          category: "Uniform Profit",
          subCategory: "Uniform Sales Profit",
          bookScope: mainTable.toUpperCase()
        });

        batchStatements.push(
          db.prepare(`
            INSERT INTO ${mainTable} (
              no, date, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, 'Uniform Profit', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            mainNo, entryDate, uniProfitCoa.subCategory, mainDesc, body.method || "Cash", profit,
            mainVrNo, my, fy, createdBy, profitUid,
            uniProfitCoa.coaId, uniProfitCoa.accountCode, uniProfitCoa.accountType
          )
        );
      }

      if (totalCashierIncome > 0) {
        const caPrefix = (method === "bank") ? "CAB" : "CAC";
        const caVrNo = exCaMeta?.vrNo || await generateVoucherNo(db, caTable, caPrefix, entryDate);
        const caNo = exCaMeta?.no || await generateFyNo(db, caTable, fy);
        insertedUniTables.set(caTable, caNo);
        const caDesc = String(body.description || "").trim();

        const uniMirrorCoa = await resolveCoaForEntry(db, {
          uniqueId: cashierUid,
          category: "Income Uniform",
          subCategory: "Cashier Uniform Mirror",
          bookScope: "CASHIER"
        });

        batchStatements.push(
          db.prepare(`
            INSERT INTO ${caTable} (
              no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, ?, 'Income Uniform', ?, ?, ?, ?, 0, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            caNo, entryDate, createdBy, uniMirrorCoa.subCategory, caDesc, body.method || "Cash",
            totalCashierIncome, caVrNo, my, fy, createdBy, cashierUid,
            uniMirrorCoa.coaId, uniMirrorCoa.accountCode, uniMirrorCoa.accountType
          )
        );
      }

      if (costDebit > 0 || credit > 0) {
        const caOffVrNo = exCaOffMeta?.vrNo || await generateVoucherNo(db, "ca_office", "CAO", entryDate);
        const caOffNo = exCaOffMeta?.no || await generateFyNo(db, "ca_office", fy);
        insertedUniTables.set("ca_office", caOffNo);
        const caOffDesc = String(body.description || "").trim();

        batchStatements.push(
          db.prepare(`
            INSERT INTO ca_office (
              no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances,
              transfer, vr_no, my, fy, book_name, created_by, created_at, uniqueid,
              coa_id, account_code, account_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?, 'Office Exp Book', ?, NOW(), ?, ?, ?, ?)
          `).bind(
            caOffNo, entryDate, createdBy, coa.category, coa.subCategory, caOffDesc,
            body.method || "Cash", costDebit, credit, caOffVrNo, my, fy, createdBy, caOffUid,
            coa.coaId, coa.accountCode, coa.accountType
          )
        );
      }
    }

    await db.batch(batchStatements);

    if (wasUniform && oldPid && oldUnit > 0) {
      await syncUniformStock(db, oldPid, -oldUnit);
    }
    if (isUniform) {
      const targetPid = extractProductId(body, body.description, null);
      if (targetPid && unit > 0) {
        await syncUniformStock(db, targetPid, unit);
      }
    }

    await recalculateLedgerBalances(db, tableName, fy, recalcDate, assignedNo ? { fromNo: assignedNo } : {});
    if (fyChanged) {
      await recalculateLedgerBalances(db, tableName, oldFy, oldDate, oldNo ? { fromNo: oldNo } : {});
    }

    for (const [tbl, insNo] of insertedUniTables.entries()) {
      await recalculateLedgerBalances(db, tbl, fy, recalcDate, insNo ? { fromNo: insNo } : {});
    }
    for (const [delTbl, meta] of deletedUniRows.entries()) {
      if (!insertedUniTables.has(delTbl) || meta.fy !== fy) {
        await recalculateLedgerBalances(db, delTbl, meta.fy, oldDate, meta.no ? { fromNo: meta.no } : {});
      }
    }

    return {
      success: true,
      message: "စာရင်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။",
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in updateExpenseEntry:", err);
    return { success: false, message: "စာရင်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function deleteExpenseEntry(db: any, session: any, body: any) {
  try {
    const rawBook = body.bookName || body.book || "office";
    const tableName = getExpenseTableName(rawBook);
    const uniqueid = body.uniqueId || body.uniqueid;

    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    let existingQuery = "";
    if (tableName === "office") {
      existingQuery = `SELECT no, fy, date, category, unit, description, id, transfer, is_locked, uniqueid FROM office WHERE uniqueid = ?`;
    } else {
      existingQuery = `SELECT no, fy, date, category, description, id, transfer, is_locked, uniqueid FROM kitchen WHERE uniqueid = ?`;
    }

    const existing = await db.prepare(existingQuery).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const uid = String(existing.uniqueid || "");
    const isPrivilegedAdmin = ["Owner", "Admin", "Finance", "Accountant"].includes(session?.role || "");
    if (isAutoLockedUniqueId(uid, existing.is_locked) && !isPrivilegedAdmin) {
      return {
        success: false,
        message: "ဤစာရင်းသည် စနစ်မှ အလိုအလျောက် သို့မဟုတ် အခြားစာအုပ်မှ ချိတ်ဆက်ထားသော စာရင်းဖြစ်သဖြင့် မူရင်းစာအုပ်မှသာ ဖျက်သိမ်းနိုင်ပါသည်။"
      };
    }

    const targetFy = existing.fy ? normalizeFyStr(existing.fy) : null;
    const oldDate = existing.date || null;
    const profitUid = `UNIPROFIT_${uniqueid}`;
    const cashierUid = `UNICASHIER_${uniqueid}`;
    const caOfficeUid = `UNICASHIER_OFF_${uniqueid}`;
    const transferUid = `TRANS_${uniqueid}`;

    const batchStatements = [
      db.prepare(`DELETE FROM ${tableName} WHERE uniqueid = ?`).bind(uniqueid)
    ];

    const linkedRecalcs = new Map<string, any>();
    const trackLinked = (tbl: string, fyVal: any, noVal: any) => {
      if (!tbl || tbl === tableName) return;
      const resolvedFy = fyVal ? normalizeFyStr(fyVal) : targetFy;
      const key = `${tbl}|${resolvedFy}`;
      const parsed = (noVal && parseInt(noVal, 10) > 0) ? parseInt(noVal, 10) : null;
      const prev = linkedRecalcs.get(key);
      if (!prev) linkedRecalcs.set(key, { tbl, fy: resolvedFy, minNo: parsed });
      else if (parsed && (!prev.minNo || parsed < prev.minNo)) prev.minNo = parsed;
    };

    const wasUniform = (tableName === "office") && (existing.category === "Advance Uniform" || existing.category === "Advance Unifrom");

    if (wasUniform) {
      const uniTargets = [
        { tbl: "cash", uid: profitUid },
        { tbl: "bank", uid: profitUid },
        { tbl: "ca_cash", uid: cashierUid },
        { tbl: "ca_bank", uid: cashierUid },
        { tbl: "ca_office", uid: caOfficeUid }
      ];
      const uniChecks = await db.batch(
        uniTargets.map((t) => db.prepare(`SELECT no, fy FROM ${t.tbl} WHERE uniqueid = ?`).bind(t.uid))
      );
      uniChecks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const t = uniTargets[idx];
          trackLinked(t.tbl, row.fy, row.no);
          batchStatements.push(db.prepare(`DELETE FROM ${t.tbl} WHERE uniqueid = ?`).bind(t.uid));
        }
      });
    }

    if (existing.transfer || uid.startsWith("TRANS_")) {
      const transTables = ["bank", "cash", "office", "kitchen", "payroll"];
      const transChecks = await db.batch(
        transTables.map((t) => db.prepare(`SELECT no, fy FROM ${t} WHERE uniqueid = ?`).bind(transferUid))
      );
      transChecks.forEach((res: any, idx: number) => {
        const row = res?.results?.[0];
        if (row) {
          const tbl = transTables[idx];
          trackLinked(tbl, row.fy, row.no);
          batchStatements.push(db.prepare(`DELETE FROM ${tbl} WHERE uniqueid = ?`).bind(transferUid));
        }
      });
    }

    await db.batch(batchStatements);

    if (wasUniform) {
      const oldUnit = parseFloat(existing.unit || 0);
      const oldPid = extractProductId(existing, existing.description, existing.id);
      if (oldPid && oldUnit > 0) {
        await syncUniformStock(db, oldPid, -oldUnit);
      }
    }

    await recalculateLedgerBalances(db, tableName, targetFy, oldDate, existing.no ? { fromNo: parseInt(existing.no, 10) } : {});
    for (const item of linkedRecalcs.values()) {
      await recalculateLedgerBalances(db, item.tbl, item.fy, oldDate, item.minNo ? { fromNo: item.minNo } : {});
    }

    return { success: true, message: "စာရင်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteExpenseEntry:", err);
    return { success: false, message: "စာရင်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
