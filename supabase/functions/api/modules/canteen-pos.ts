// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CANTEEN POS TERMINAL, SALES & SETTLEMENT ENGINE (POSTGRESQL V2.2)
 * File: supabase/functions/api/modules/canteen-pos.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  parseAccountingNum,
  generateUniqueId,
  generateAtomicDocNo,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  recalculateCanteenBookBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";

export function computeAcademicFyClean(dateStr: string): string {
  return calculateAcademicFyFromDate(getMyanmarDateString(dateStr)).replace(/^FY\s*/i, "");
}

export function safeAmount(val: any): number {
  const num = parseAccountingNum(val);
  return num > 0 ? num : 0;
}

export function safeSignedAmount(val: any): number {
  return parseAccountingNum(val);
}

export function isFullAccessRole(session: any): boolean {
  const rawRole = String(session?.role || "Cashier").trim().toLowerCase().replace(/[\s_-]/g, "");
  return rawRole.includes("admin") || rawRole.includes("owner") || rawRole.includes("finance");
}

// ==============================================================================
// 1. POS SALES CHECKOUT, STUDENT RADAR & OFFLINE ORDER SYNC
// ==============================================================================

export async function lookupStudentForPos(db: any, body: any) {
  try {
    const rawInput = String(body.studentId || body.searchVal || "").trim();
    if (!rawInput) return { success: false, message: "Please enter Student ID or Barcode." };

    const todayStr = getMyanmarDateString();
    const cleanFy = computeAcademicFyClean(todayStr);
    const stuIdNum = parseInt(rawInput, 10) || 0;

    const student = await db.prepare(`
      SELECT student_id as "studentId", id, name, class, fyid
      FROM student
      WHERE (student_id = ? OR id = ? OR fyid = ? OR nfc_tag_id = ?)
      ORDER BY id DESC
      LIMIT 1
    `).bind(stuIdNum, stuIdNum, rawInput, rawInput).first();

    if (!student) return { success: false, message: "Student not found." };

    const realStudentId = parseInt(student.studentId || student.id, 10);
    const realFyid = student.fyid || rawInput;

    const [balRow, spentRow, capRow] = await db.batch([
      db.prepare(`SELECT net_balance as bal FROM student_wallet_balances WHERE fy = ? AND student_id = ? LIMIT 1`).bind(cleanFy, realStudentId),
      db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as "todaySpent"
        FROM pos_sales_orders
        WHERE student_id = ? AND date = ? AND payment_method = 'Student Pocket Money'
      `).bind(realStudentId, todayStr),
      db.prepare(`SELECT setting_value as "capVal" FROM pos_settings WHERE setting_key = 'daily_spending_cap' LIMIT 1`)
    ]);

    const currentBalance = parseFloat(balRow?.results?.[0]?.bal || 0);
    const todaySpent = parseFloat(spentRow?.results?.[0]?.todaySpent || 0);
    const dynamicCap = parseFloat(capRow?.results?.[0]?.capVal || 10000);
    const remainingQuota = Math.max(0, dynamicCap - todaySpent);

    return {
      success: true,
      data: {
        studentId: realStudentId,
        name: student.name,
        studentClass: student.class,
        fyid: realFyid,
        currentBalance,
        todaySpent,
        remainingQuota,
        dailyCap: dynamicCap
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to lookup student: " + err.message };
  }
}

export async function getPosStudentsSnapshot(db: any) {
  try {
    const todayStr = getMyanmarDateString();
    const currentFy = computeAcademicFyClean(todayStr);

    const res = await db.prepare(`
      SELECT
        s.student_id as "studentId", s.id, s.name, s.class as "studentClass",
        s.fyid, s.nfc_tag_id as "nfcTagId",
        COALESCE(b.net_balance, 0) as "currentBalance",
        COALESCE(o."todaySpent", 0) as "todaySpent"
      FROM student s
      LEFT JOIN student_wallet_balances b
        ON b.fy = ? AND b.student_id = COALESCE(s.student_id, s.id)
      LEFT JOIN (
        SELECT student_id, SUM(total_amount) as "todaySpent"
        FROM pos_sales_orders WHERE date = ? AND payment_method = 'Student Pocket Money' GROUP BY student_id
      ) o ON o.student_id = COALESCE(s.student_id, s.id)
      WHERE s.fy = ?
      ORDER BY s.student_id ASC
    `).bind(currentFy, todayStr, currentFy).all();

    return { success: true, data: res.results || [] };
  } catch (err: any) {
    return { success: false, message: "Failed to fetch students snapshot: " + err.message };
  }
}

class CheckoutBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckoutBusinessError";
  }
}

export async function checkoutPosSale(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || computeAcademicFyClean(entryDate));
    const cleanFy = fy.replace(/^FY\s*/i, "");

    const paymentMethod = String(body.paymentMethod || "Student Pocket Money").trim();
    const isWallet = (paymentMethod === "Student Pocket Money");
    const studentId = parseInt(body.studentId, 10) || null;
    const stockDeductions = Array.isArray(body.stockDeductions) ? body.stockDeductions : [];

    const rawCore = body.uniqueId
      ? String(body.uniqueId).trim().replace(/^(CAN_|STM_|POS_|OFF_|PCB_)+/i, "")
      : generateUniqueId("").replace(/^_/, "");
    const posUniqueId = `POS_${rawCore}`;
    const canUniqueId = `CAN_${rawCore}`;
    const stmUniqueId = `STM_${rawCore}`;
    const pcbUniqueId = `PCB_${rawCore}`;

    const duplicateCheck = await db.prepare("SELECT invoice_no FROM pos_sales_orders WHERE uniqueid = ?").bind(posUniqueId).first();
    if (duplicateCheck) {
      return {
        success: true,
        invoiceNo: duplicateCheck.invoice_no,
        uniqueId: posUniqueId,
        message: "Invoice already processed."
      };
    }

    if (isWallet && (!studentId || studentId <= 0)) {
      return { success: false, message: "Student ID is required for Wallet payment." };
    }

    const invoiceNo = await generateAtomicDocNo(db, "INV", entryDate, "pos_sales_orders", "invoice_no", 4);
    const vrCan = await generateVoucherNo(db, "canteen_book", "CAN", entryDate);
    const noCan = await generateFyNo(db, "canteen_book", fy);
    const noPcb = await generateFyNo(db, "pos_cash_book", fy);
    const noStu = (isWallet && studentId && studentId > 0) ? await generateFyNo(db, "student_money", cleanFy) : null;

    const sql = getSqlClient();
    const txOut = await sql.begin(async (tx: any) => {
      const closureRows = await tx`SELECT id FROM canteen_day_closures WHERE date = ${entryDate} LIMIT 1`;
      if (closureRows.length > 0) {
        throw new CheckoutBusinessError(`Register is already closed for (${entryDate}). Cannot process new sales.`);
      }

      let totalAmount = 0;
      let totalCost = 0;
      const verifiedSummaryParts: string[] = [];

      if (stockDeductions.length > 0) {
        for (const reqItem of stockDeductions) {
          const bCode = String(reqItem.barcode || "").trim();
          const q = safeAmount(reqItem.qty);
          if (!bCode || q <= 0) continue;

          // Atomic row lock & stock deduction inside transaction
          const itemRows = await tx`
            SELECT barcode, item_name, selling_price, cost_price, current_stock
            FROM pos_items_master
            WHERE barcode = ${bCode}
            FOR UPDATE
          `;
          const dbItem = itemRows[0];
          if (!dbItem) {
            throw new CheckoutBusinessError(`Item Barcode (${bCode}) not found.`);
          }
          if (Number(dbItem.current_stock || 0) < q) {
            throw new CheckoutBusinessError(`Insufficient stock for "${dbItem.item_name}" (Available: ${dbItem.current_stock})`);
          }

          const updRows = await tx`
            UPDATE pos_items_master
            SET current_stock = current_stock - ${q},
                surplus_stock = GREATEST(0, COALESCE(surplus_stock, 0) - ${q}),
                updated_at = NOW()
            WHERE barcode = ${bCode} AND current_stock >= ${q}
            RETURNING id
          `;
          if (updRows.length === 0) {
            throw new CheckoutBusinessError(`Insufficient stock for "${dbItem.item_name}" (Concurrent sale).`);
          }

          totalAmount += q * safeAmount(dbItem.selling_price);
          totalCost += q * safeAmount(dbItem.cost_price);
          verifiedSummaryParts.push(`${dbItem.item_name} x ${q}`);
        }
        totalAmount = Math.round(totalAmount * 100) / 100;
        totalCost = Math.round(totalCost * 100) / 100;
      } else {
        totalAmount = safeAmount(body.totalAmount);
        totalCost = safeAmount(body.totalCost);
      }

      const netProfit = Math.round((totalAmount - totalCost) * 100) / 100;
      const itemsSummary = verifiedSummaryParts.length > 0
        ? verifiedSummaryParts.join(", ")
        : String(body.itemsSummary || "").trim();

      if (totalAmount <= 0 || !itemsSummary) {
        throw new CheckoutBusinessError("Cart is empty or invalid amount.");
      }

      if (isWallet && studentId) {
        // Lock student's wallet row to eliminate concurrent overdraft races
        const balRows = await tx`
          SELECT net_balance as bal
          FROM student_wallet_balances
          WHERE fy = ${cleanFy} AND student_id = ${studentId}
          FOR UPDATE
        `;
        const curStuBal = parseFloat(balRows[0]?.bal || 0);

        const spentRows = await tx`
          SELECT COALESCE(SUM(total_amount), 0) as "todaySpent"
          FROM pos_sales_orders
          WHERE student_id = ${studentId} AND date = ${entryDate} AND payment_method = 'Student Pocket Money'
        `;
        const todaySpent = parseFloat(spentRows[0]?.todaySpent || 0);

        const capRows = await tx`
          SELECT setting_value as "capVal" FROM pos_settings WHERE setting_key = 'daily_spending_cap' LIMIT 1
        `;
        const dynamicCap = parseFloat(capRows[0]?.capVal || 10000);

        if (totalAmount > curStuBal) {
          throw new CheckoutBusinessError(`Insufficient wallet balance! Available: ${curStuBal.toLocaleString()} MMK.`);
        }
        if ((todaySpent + totalAmount) > dynamicCap) {
          const remaining = Math.max(0, dynamicCap - todaySpent);
          throw new CheckoutBusinessError(`Daily spending cap (${dynamicCap.toLocaleString()} MMK) exceeded! Remaining today: ${remaining.toLocaleString()} MMK.`);
        }
      }

      const createdByName = session?.name || "Cashier";
      const canMethod = paymentMethod === "Cash" ? "Cash" : "Transfer";
      const canDesc = `[${invoiceNo}] ${itemsSummary}`;

      await tx`
        INSERT INTO pos_sales_orders (
          invoice_no, date, payment_method, student_id, total_amount, total_cost,
          net_profit, items_summary, canteen_vr_no, uniqueid, created_by
        ) VALUES (
          ${invoiceNo}, ${entryDate}, ${paymentMethod}, ${studentId}, ${totalAmount}, ${totalCost},
          ${netProfit}, ${itemsSummary}, ${vrCan}, ${posUniqueId}, ${createdByName}
        )
      `;

      await tx`
        INSERT INTO canteen_book (
          no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
        ) VALUES (
          ${noCan}, ${entryDate}, 'POS Sales', ${canDesc}, ${canMethod}, ${totalAmount}, 0, 0,
          ${vrCan}, ${my}, ${fy}, ${createdByName}, ${canUniqueId}
        )
      `;

      await tx`
        INSERT INTO pos_cash_book (
          no, date, category, description, method, debit, credit, balances, ref, surplus_deficit, vr_no, my, fy, created_by, uniqueid
        ) VALUES (
          ${noPcb}, ${entryDate}, 'POS Sales', ${canDesc}, 'Cash', ${totalAmount}, 0, 0,
          ${invoiceNo}, 0, ${vrCan}, ${my}, ${fy}, ${createdByName}, ${pcbUniqueId}
        )
      `;

      if (isWallet && studentId && noStu) {
        const stuName = body.studentName ? `[${body.fyid || ""}] ${body.studentName}` : `[ID ${studentId}]`;
        const desc = `[Canteen POS - ${invoiceNo}]: ${itemsSummary}`.trim();
        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, ${studentId}, ${body.fyid || ""}, ${stuName},
            ${body.studentClass || ""}, 'Canteen POS', 0, ${totalAmount}, 0, ${desc}, ${createdByName}, ${stmUniqueId}
          )
        `;
      }

      return { totalAmount, netProfit };
    });

    await recalculateCanteenBookBalances(db, fy, entryDate);
    await recalculateLedgerBalances(db, "pos_cash_book", fy, entryDate, { fromNo: noPcb });
    if (isWallet && studentId && studentId > 0) {
      await recalculateLedgerBalances(db, "student_money", cleanFy, entryDate, { studentId });
    }

    return {
      success: true,
      invoiceNo,
      canteenVrNo: vrCan,
      uniqueId: posUniqueId,
      totalAmount: txOut.totalAmount,
      netProfit: txOut.netProfit
    };
  } catch (err: any) {
    if (err?.name === "CheckoutBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: "Checkout failed: " + err.message };
  }
}

export async function syncOfflinePosOrders(db: any, session: any, body: any) {
  try {
    const orders = Array.isArray(body.orders) ? body.orders : [];
    if (orders.length === 0) return { success: true, syncedCount: 0, skippedCount: 0, message: "No offline orders to sync." };

    let syncedCount = 0;
    let skippedCount = 0;
    const failedOrders: any[] = [];
    const affectedLedgers = new Set<string>();

    for (const order of orders) {
      try {
        const entryDate = getMyanmarDateString(order.date);
        const my = getMonthYearLabel(entryDate);
        const fy = normalizeFyStr(order.fy || computeAcademicFyClean(entryDate));
        const cleanFy = fy.replace(/^FY\s*/i, "");

        const rawCore = order.uniqueId
          ? String(order.uniqueId).trim().replace(/^(CAN_|STM_|POS_|OFF_|PCB_)+/i, "")
          : generateUniqueId("").replace(/^_/, "");
        const posUniqueId = `POS_${rawCore}`;
        const canUniqueId = `CAN_${rawCore}`;
        const stmUniqueId = `STM_${rawCore}`;
        const pcbUniqueId = `PCB_${rawCore}`;

        const dup = await db.prepare("SELECT invoice_no FROM pos_sales_orders WHERE uniqueid = ?").bind(posUniqueId).first();
        if (dup) { skippedCount++; continue; }

        const paymentMethod = String(order.paymentMethod || "Cash").trim();
        const isWallet = (paymentMethod === "Student Pocket Money");
        const studentId = parseInt(order.studentId, 10) || null;
        const totalAmount = safeAmount(order.totalAmount);
        const totalCost = safeAmount(order.totalCost);
        const netProfit = Math.round((totalAmount - totalCost) * 100) / 100;
        const itemsSummary = String(order.itemsSummary || "").trim() || "Offline Sales";
        const stockDeductions = Array.isArray(order.stockDeductions) ? order.stockDeductions : [];

        const invoiceNo = order.invoiceNo || await generateAtomicDocNo(db, "INV", entryDate, "pos_sales_orders", "invoice_no", 4);
        const vrCan = await generateVoucherNo(db, "canteen_book", "CAN", entryDate);
        const noCan = await generateFyNo(db, "canteen_book", fy);
        const noPcb = await generateFyNo(db, "pos_cash_book", fy);

        const batchStatements = [
          db.prepare(`
            INSERT INTO pos_sales_orders (
              invoice_no, date, payment_method, student_id, total_amount, total_cost,
              net_profit, items_summary, canteen_vr_no, uniqueid, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(invoiceNo, entryDate, paymentMethod, studentId, totalAmount, totalCost, netProfit, itemsSummary, vrCan, posUniqueId, session?.name || order.createdBy || "Offline POS"),

          db.prepare(`
            INSERT INTO canteen_book (
              no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
            ) VALUES (?, ?, 'POS Sales', ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
          `).bind(noCan, entryDate, `[${invoiceNo}] ${itemsSummary}`, paymentMethod === "Cash" ? "Cash" : "Transfer", totalAmount, vrCan, my, fy, session?.name || "Offline POS", canUniqueId),

          db.prepare(`
            INSERT INTO pos_cash_book (
              no, date, category, description, method, debit, credit, balances, ref, surplus_deficit, vr_no, my, fy, created_by, uniqueid
            ) VALUES (?, ?, 'POS Sales', ?, 'Cash', ?, 0, 0, ?, 0, ?, ?, ?, ?, ?)
          `).bind(noPcb, entryDate, `[${invoiceNo}] ${itemsSummary}`, totalAmount, invoiceNo, vrCan, my, fy, session?.name || "Offline POS", pcbUniqueId)
        ];

        if (isWallet && studentId && studentId > 0) {
          const noStu = await generateFyNo(db, "student_money", cleanFy);
          const stuName = order.studentName ? `[${order.fyid || ""}] ${order.studentName}` : `[ID ${studentId}]`;
          const desc = `[Canteen POS - ${invoiceNo}]: ${itemsSummary}`.trim();
          batchStatements.push(
            db.prepare(`
              INSERT INTO student_money (
                no, date, fy, student_id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, uniqueid
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Canteen POS', 0, ?, 0, ?, ?, ?)
            `).bind(noStu, entryDate, cleanFy, studentId, order.fyid || "", stuName, order.studentClass || "", totalAmount, desc, session?.name || "Offline POS", stmUniqueId)
          );
          affectedLedgers.add(`student_money:${cleanFy}:${entryDate}`);
        }

        for (const item of stockDeductions) {
          const bCode = String(item.barcode || "").trim();
          const q = safeAmount(item.qty);
          if (bCode && q > 0) {
            batchStatements.push(
              db.prepare(`
                UPDATE pos_items_master
                SET current_stock = GREATEST(0, current_stock - ?),
                    surplus_stock = GREATEST(0, COALESCE(surplus_stock, 0) - ?),
                    updated_at = NOW()
                WHERE barcode = ?
              `).bind(q, q, bCode)
            );
          }
        }

        await db.batch(batchStatements);
        affectedLedgers.add(`canteen_book:${fy}:${entryDate}`);
        affectedLedgers.add(`pos_cash_book:${fy}:${entryDate}`);
        syncedCount++;
      } catch (itemErr: any) {
        failedOrders.push({ uniqueId: order.uniqueId, error: itemErr.message });
      }
    }

    for (const item of affectedLedgers) {
      const [book, academicFy, date] = item.split(":");
      if (book === "canteen_book") {
        await recalculateCanteenBookBalances(db, academicFy, date);
      } else {
        await recalculateLedgerBalances(db, book, academicFy, date);
      }
    }

    return {
      success: true,
      syncedCount,
      skippedCount,
      failedCount: failedOrders.length,
      failedOrders,
      message: `Synced (${syncedCount}) offline orders to Database. (${skippedCount} duplicates skipped)`
    };
  } catch (err: any) {
    return { success: false, message: "Offline Sync failed: " + err.message };
  }
}

export async function getPosSalesOrdersHistory(db: any, body: any) {
  try {
    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();
    const paymentMethod = String(body.paymentMethod || "").trim();

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (dateFrom)      { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)        { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (paymentMethod) { whereClauses.push(`payment_method = ?`); params.push(paymentMethod); }
    if (searchVal) {
      whereClauses.push(`(invoice_no ILIKE ? OR items_summary ILIKE ? OR CAST(student_id AS TEXT) ILIKE ? OR created_by ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [countRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(total_amount), 0) as "totalSalesAmount",
          COALESCE(SUM(net_profit), 0) as "totalProfitAmount"
        FROM pos_sales_orders
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          id, invoice_no as "invoiceNo", date, payment_method as "paymentMethod",
          student_id as "studentId", total_amount as "totalAmount", total_cost as "totalCost",
          net_profit as "netProfit", items_summary as "itemsSummary",
          canteen_vr_no as "canteenVrNo", uniqueid as "uniqueId",
          created_by as "createdBy", created_at as "createdAt"
        FROM pos_sales_orders
        ${whereSql}
        ORDER BY id DESC LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const stats = countRes.results[0] || {};
    return {
      success: true,
      data: rowsRes.results || [],
      totalRows: stats.totalRows || 0,
      totalSalesAmount: parseFloat(stats.totalSalesAmount || 0),
      totalProfitAmount: parseFloat(stats.totalProfitAmount || 0),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load sales orders history: " + err.message };
  }
}

// ==============================================================================
// 2. POS CASH BOOK CONTROLLER
// ==============================================================================

export async function getPosCashBookData(db: any, session: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    const isAdmin = isFullAccessRole(session);
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();

    const activeFy = normalizeFyStr(body.fy || computeAcademicFyClean(todayStr));
    const activeYear = (dateFrom && /^\d{4}/.test(dateFrom)) ? dateFrom.slice(0, 4) : todayStr.slice(0, 4);

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (isAdmin) {
      if (dateFrom || dateTo) {
        if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
        if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
      } else {
        whereClauses.push(`fy = ?`);
        params.push(activeFy);
      }
    } else {
      whereClauses.push(`date = ?`);
      params.push(todayStr);
    }

    if (searchVal) {
      whereClauses.push(`(description ILIKE ? OR category ILIKE ? OR ref ILIKE ? OR vr_no ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const kpiWhereSql = isAdmin ? `WHERE fy = ?` : `WHERE date = ?`;
    const kpiParams = isAdmin ? [activeFy] : [todayStr];

    const [kpiRes, countRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN method = 'Bank' THEN (debit - credit) ELSE 0 END), 0) as "bankBalance",
          COALESCE(SUM(CASE WHEN method = 'Cash' THEN (debit - credit) ELSE 0 END), 0) as "cashBalance",
          COALESCE(SUM(debit - credit), 0) as "totalBalance",
          COUNT(id) as "totalEntries"
        FROM pos_cash_book
        ${kpiWhereSql}
      `).bind(...kpiParams),

      db.prepare(`SELECT COUNT(id) as "totalRows" FROM pos_cash_book ${whereSql}`).bind(...params),

      db.prepare(`
        SELECT
          id, no, date, category, description, method, debit, credit, balances,
          ref, COALESCE(surplus_deficit, 0) as "surplusDeficit", vr_no as "vrNo",
          my, fy, created_by as "createdBy", uniqueid as "uniqueId"
        FROM pos_cash_book
        ${whereSql}
        ORDER BY CAST(no AS INTEGER) DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const kpi = kpiRes?.results?.[0] || {};
    const totalRows = countRes?.results?.[0]?.totalRows || 0;

    return {
      success: true,
      year: activeYear,
      fy: activeFy,
      scope: isAdmin ? "FISCAL_YEAR" : "DAILY",
      data: rowsRes?.results || [],
      totalRows,
      page,
      limit,
      stats: {
        bankBalance: parseFloat(kpi.bankBalance || 0),
        cashBalance: parseFloat(kpi.cashBalance || 0),
        totalBalance: parseFloat(kpi.totalBalance || 0),
        totalEntries: parseInt(kpi.totalEntries || 0, 10)
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load POS Cash Book: " + err.message };
  }
}

export async function savePosCashBookEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || computeAcademicFyClean(entryDate));

    if (Number(body.debit) < 0 || Number(body.credit) < 0) {
      return { success: false, message: "Debit and Credit cannot be negative numbers." };
    }

    const debit = safeAmount(body.debit);
    const credit = safeAmount(body.credit);
    const surplusDeficit = safeSignedAmount(body.surplusDeficit !== undefined ? body.surplusDeficit : body.surplus_deficit);

    if (debit <= 0 && credit <= 0 && surplusDeficit === 0) {
      return { success: false, message: "Please enter a valid Debit, Credit, or Surplus/Deficit amount." };
    }

    const category = String(body.category || "POS Sales").trim();
    const description = String(body.description || "").trim();
    const method = (String(body.method || "Cash").trim() === "Bank") ? "Bank" : "Cash";
    const ref = String(body.ref || "").trim();

    const rawCore = body.uniqueId ? String(body.uniqueId).trim().replace(/^PCB_/i, "") : generateUniqueId("").replace(/^_/, "");
    const pcbUniqueId = `PCB_${rawCore}`;

    const existing = await db.prepare("SELECT id, vr_no FROM pos_cash_book WHERE uniqueid = ?").bind(pcbUniqueId).first();
    if (existing && !body.isUpdate) {
      return { success: true, uniqueId: pcbUniqueId, vrNo: existing.vr_no, message: "Entry already recorded." };
    }

    const noPcb = await generateFyNo(db, "pos_cash_book", fy);
    const vrPcb = body.vrNo || await generateVoucherNo(db, "pos_cash_book", "PCB", entryDate);

    await db.prepare(`
      INSERT INTO pos_cash_book (
        no, date, category, description, method, debit, credit, balances,
        ref, surplus_deficit, vr_no, my, fy, created_by, uniqueid
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (uniqueid) DO UPDATE SET
        date = EXCLUDED.date, category = EXCLUDED.category, description = EXCLUDED.description,
        method = EXCLUDED.method, debit = EXCLUDED.debit, credit = EXCLUDED.credit,
        ref = EXCLUDED.ref, surplus_deficit = EXCLUDED.surplus_deficit, vr_no = EXCLUDED.vr_no
    `).bind(
      noPcb, entryDate, category, description, method, debit, credit,
      ref || vrPcb, surplusDeficit, vrPcb, my, fy, session?.name || "Cashier", pcbUniqueId
    ).run();

    await recalculateLedgerBalances(db, "pos_cash_book", fy, entryDate, { fromNo: noPcb });

    return {
      success: true,
      uniqueId: pcbUniqueId,
      vrNo: vrPcb,
      message: "POS Cash Book entry saved successfully."
    };
  } catch (err: any) {
    return { success: false, message: "Failed to save POS Cash Book entry: " + err.message };
  }
}

export async function deletePosCashBookEntry(db: any, session: any, body: any) {
  try {
    const uid = String(body.uniqueId || "").trim();
    if (!uid) return { success: false, message: "Unique ID is required." };

    const existing = await db.prepare("SELECT id, no, fy, date FROM pos_cash_book WHERE uniqueid = ?").bind(uid).first();
    if (!existing) return { success: false, message: "Entry not found." };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    await db.prepare("DELETE FROM pos_cash_book WHERE id = ?").bind(existing.id).run();
    await recalculateLedgerBalances(db, "pos_cash_book", existing.fy, existing.date, existing.no ? { fromNo: parseInt(existing.no, 10) } : {});

    return { success: true, message: "POS Cash Book entry deleted successfully." };
  } catch (err: any) {
    return { success: false, message: "Failed to delete POS Cash Book entry: " + err.message };
  }
}

// ==============================================================================
// 3. DAY CLOSURES & EVENING SETTLEMENTS
// ==============================================================================

export async function closeCanteenDay(db: any, session: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    let targetDate = String(body.date || "").trim();
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) targetDate = todayStr;

    if (targetDate > todayStr) {
      return { success: false, message: `Cannot close register for a future date (${targetDate}).` };
    }

    const existing = await db.prepare(
      `SELECT id, closed_at as "closedAt", closed_by as "closedBy" FROM canteen_day_closures WHERE date = ?`
    ).bind(targetDate).first();
    if (existing) {
      return { success: false, message: `Register is already closed for (${targetDate}) by ${existing.closedBy}.` };
    }

    const stats = await db.prepare(`
      SELECT
        COUNT(id) as "totalOrders",
        COALESCE(SUM(total_amount), 0) as "totalSales",
        COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as "walletSales",
        COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as "cashSales"
      FROM pos_sales_orders
      WHERE date = ?
    `).bind(targetDate).first();

    const totalOrders = stats?.totalOrders || 0;
    const totalSales = parseFloat(stats?.totalSales || 0);
    const walletSales = parseFloat(stats?.walletSales || 0);
    const cashSales = parseFloat(stats?.cashSales || 0);
    const closedBy = session?.name || "Canteen Manager";
    const remark = String(body.remark || "").trim();

    await db.prepare(`
      INSERT INTO canteen_day_closures (date, closed_at, closed_by, total_sales, cash_sales, wallet_sales, total_orders, status, remark)
      VALUES (?, NOW(), ?, ?, ?, ?, ?, 'CLOSED', ?)
    `).bind(targetDate, closedBy, totalSales, cashSales, walletSales, totalOrders, remark).run();

    return {
      success: true,
      data: { date: targetDate, totalSales, cashSales, walletSales, totalOrders, closedBy },
      message: `Daily register closed for (${targetDate}). Ready for Finance settlement.`
    };
  } catch (err: any) {
    return { success: false, message: "Failed to close register: " + err.message };
  }
}

export async function getCanteenClosureStatus(db: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    let targetDate = String(body.date || "").trim();
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) targetDate = todayStr;

    const row = await db.prepare(`
      SELECT date, closed_at as "closedAt", closed_by as "closedBy", total_sales as "totalSales",
             cash_sales as "cashSales", wallet_sales as "walletSales", total_orders as "totalOrders", status, remark
      FROM canteen_day_closures WHERE date = ? LIMIT 1
    `).bind(targetDate).first();

    return { success: true, isClosed: Boolean(row), data: row || null };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenDailySummary(db: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    const todayMs = new Date(todayStr + "T00:00:00Z").getTime();
    const yesterdayStr = new Date(todayMs - 86400000).toISOString().slice(0, 10);

    let targetDate = String(body.date || "").trim();
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) targetDate = todayStr;

    const [summaryRes, settleRes, closureRes, unclosedRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalOrders",
          COALESCE(SUM(total_amount), 0) as "totalSales",
          COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as "pocketMoneyShare",
          COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as "cashSalesShare",
          COALESCE(SUM(net_profit), 0) as "totalProfit"
        FROM pos_sales_orders
        WHERE date = ?
      `).bind(targetDate),

      db.prepare(`
        SELECT settlement_no as "settlementNo", net_payout_amount as "netPayoutAmount", created_at as "createdAt",
               handed_over_by as "handedOverBy", received_by as "receivedBy"
        FROM canteen_settlements WHERE date = ? LIMIT 1
      `).bind(targetDate),

      db.prepare(`
        SELECT date, closed_at as "closedAt", closed_by as "closedBy", total_sales as "totalSales", status
        FROM canteen_day_closures WHERE date = ? LIMIT 1
      `).bind(targetDate),

      db.prepare(`
        SELECT
          p.date,
          COUNT(p.id) as "totalOrders",
          COALESCE(SUM(p.total_amount), 0) as "totalSales",
          COALESCE(SUM(CASE WHEN p.payment_method = 'Student Pocket Money' THEN p.total_amount ELSE 0 END), 0) as "walletSales",
          COALESCE(SUM(CASE WHEN p.payment_method = 'Cash' THEN p.total_amount ELSE 0 END), 0) as "cashSales"
        FROM pos_sales_orders p
        LEFT JOIN canteen_day_closures c ON p.date = c.date
        WHERE c.id IS NULL AND p.date < ?
        GROUP BY p.date
        ORDER BY p.date DESC
        LIMIT 5
      `).bind(todayStr)
    ]);

    const stats = summaryRes?.results?.[0] || {};
    const settleRow = settleRes?.results?.[0] || null;
    const closureRow = closureRes?.results?.[0] || null;
    const unclosedPastDays = unclosedRes?.results || [];
    const isYesterdayUnclosed = unclosedPastDays.some((d: any) => d.date === yesterdayStr);

    return {
      success: true,
      data: {
        date: targetDate,
        today: todayStr,
        yesterday: yesterdayStr,
        isYesterdayUnclosed,
        unclosedPastDays,
        totalOrders: stats.totalOrders || 0,
        totalSales: parseFloat(stats.totalSales || 0),
        pocketMoneyShare: parseFloat(stats.pocketMoneyShare || 0),
        cashSalesShare: parseFloat(stats.cashSalesShare || 0),
        totalProfit: parseFloat(stats.totalProfit || 0),
        isSettled: Boolean(settleRow),
        settlement: settleRow,
        isClosed: Boolean(closureRow),
        closure: closureRow
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load daily summary: " + err.message };
  }
}

export async function saveCanteenSettlement(db: any, session: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    let entryDate = String(body.date || "").trim();
    if (!entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) entryDate = todayStr;

    const pocketMoneyShare = safeAmount(body.pocketMoneyShare);
    const cashSalesShare = safeAmount(body.cashSalesShare);
    const totalSales = Math.round((pocketMoneyShare + cashSalesShare) * 100) / 100;
    const netPayout = safeAmount(body.netPayoutAmount || pocketMoneyShare);

    if (totalSales <= 0) return { success: false, message: "No sales to settle for this date." };

    const closureCheck = await db.prepare("SELECT id FROM canteen_day_closures WHERE date = ?").bind(entryDate).first();
    if (!closureCheck) {
      return {
        success: false,
        message: `Cannot settle yet! Canteen register for (${entryDate}) must be closed first.`
      };
    }

    const rawCore = body.uniqueId ? String(body.uniqueId).trim().replace(/^SETTLE_/i, "") : generateUniqueId("").replace(/^_/, "");
    const settleUniqueId = `SETTLE_${rawCore}`;
    const canSettleUniqueId = `CAN_SETTLE_${rawCore}`;

    const dupCheck = await db.prepare("SELECT settlement_no FROM canteen_settlements WHERE uniqueid = ? OR date = ?").bind(settleUniqueId, entryDate).first();
    if (dupCheck) return { success: false, message: `Date (${entryDate}) is already settled (${dupCheck.settlement_no}).` };

    const settlementNo = await generateAtomicDocNo(db, "SETTLE", entryDate, "canteen_settlements", "settlement_no", 3);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(computeAcademicFyClean(entryDate));
    const noCan = await generateFyNo(db, "canteen_book", fy);

    await db.batch([
      db.prepare(`
        INSERT INTO canteen_settlements (
          settlement_no, date, settlement_type, total_sales_amount, pocket_money_share,
          cash_sales_share, net_payout_amount, handed_over_by, received_by, remark, uniqueid
        ) VALUES (?, ?, 'Evening Cash Out', ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        settlementNo, entryDate, totalSales, pocketMoneyShare, cashSalesShare, netPayout,
        body.handedOverBy || session?.name || "Finance Admin",
        body.receivedBy || "Canteen Manager",
        body.remark || "Evening Canteen Pocket Money Settlement",
        settleUniqueId
      ),

      db.prepare(`
        INSERT INTO canteen_book (
          no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
        ) VALUES (?, ?, 'Settlement Payout', ?, 'Cash', 0, ?, 0, ?, ?, ?, ?, ?)
      `).bind(
        noCan, entryDate, `[${settlementNo}] Pocket Money Sales Settlement Payout from Finance`,
        netPayout, settlementNo, my, fy, session?.name || "Finance Admin", canSettleUniqueId
      )
    ]);

    await recalculateCanteenBookBalances(db, fy, entryDate);
    return {
      success: true,
      settlementNo,
      netPayoutAmount: netPayout,
      message: "Canteen settlement recorded successfully."
    };
  } catch (err: any) {
    return { success: false, message: "Settlement failed: " + err.message };
  }
}

export async function getCanteenSettlements(db: any, body: any) {
  try {
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();
    const searchVal = String(body.searchVal || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      whereClauses.push(`(settlement_no ILIKE ? OR handed_over_by ILIKE ? OR received_by ILIKE ? OR remark ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [countRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(total_sales_amount), 0) as "totalSalesAmount",
          COALESCE(SUM(pocket_money_share), 0) as "totalPocketMoneyShare",
          COALESCE(SUM(cash_sales_share), 0) as "totalCashSalesShare",
          COALESCE(SUM(net_payout_amount), 0) as "totalPayoutAmount"
        FROM canteen_settlements
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          id, settlement_no as "settlementNo", date, settlement_type as "settlementType",
          total_sales_amount as "totalSalesAmount", pocket_money_share as "pocketMoneyShare",
          cash_sales_share as "cashSalesShare", net_payout_amount as "netPayoutAmount",
          handed_over_by as "handedOverBy", received_by as "receivedBy",
          remark, uniqueid, created_at as "createdAt"
        FROM canteen_settlements
        ${whereSql}
        ORDER BY date DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const stats = countRes?.results?.[0] || {};
    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows: stats.totalRows || 0,
      totalSalesAmount: parseFloat(stats.totalSalesAmount || 0),
      totalPocketMoneyShare: parseFloat(stats.totalPocketMoneyShare || 0),
      totalCashSalesShare: parseFloat(stats.totalCashSalesShare || 0),
      totalPayoutAmount: parseFloat(stats.totalPayoutAmount || 0),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load settlements: " + err.message };
  }
}

export async function getUnclosedCanteenDates(db: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    const limit = Math.min(20, Math.max(1, parseInt(body?.limit || 10, 10)));

    const res = await db.prepare(`
      SELECT
        p.date,
        COUNT(p.id) as "totalOrders",
        COALESCE(SUM(p.total_amount), 0) as "totalSales",
        COALESCE(SUM(CASE WHEN p.payment_method = 'Student Pocket Money' THEN p.total_amount ELSE 0 END), 0) as "walletSales",
        COALESCE(SUM(CASE WHEN p.payment_method = 'Cash' THEN p.total_amount ELSE 0 END), 0) as "cashSales",
        MAX(CASE WHEN s.id IS NOT NULL THEN 1 ELSE 0 END) as "isSettled"
      FROM pos_sales_orders p
      LEFT JOIN canteen_day_closures c ON p.date = c.date
      LEFT JOIN canteen_settlements s ON p.date = s.date
      WHERE c.id IS NULL AND p.date <= ?
      GROUP BY p.date
      ORDER BY p.date DESC
      LIMIT ?
    `).bind(todayStr, limit).all();

    return { success: true, today: todayStr, data: res.results || [] };
  } catch (err: any) {
    return { success: false, message: "Failed to load unclosed dates: " + err.message };
  }
}
