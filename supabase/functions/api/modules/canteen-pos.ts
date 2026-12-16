// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CANTEEN POS TERMINAL, SALES & CLOSING ENGINE (POSTGRESQL V2.3 HARDENED)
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
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import { ensureStudentMoneyOpeningCarriedForward } from "./spmms-money.ts";

class CanteenPosBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanteenPosBusinessError";
  }
}

function safeNum(val: any, fallback = 0): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : fallback;
}

export async function lookupStudentForPos(db: any, body: any = {}) {
  try {
    const rawQuery = String(body.studentId || body.query || "").trim();
    if (!rawQuery) {
      return { success: false, message: "ကျောင်းသား ID သို့မဟုတ် NFC Tag ID ထည့်သွင်းပေးပါ။" };
    }

    const currentFy = getCurrentAcademicYear();
    await ensureStudentMoneyOpeningCarriedForward(db, currentFy);

    const qNum = parseInt(rawQuery, 10);
    const isNum = !isNaN(qNum) && String(qNum) === rawQuery;

    let studentRow: any = null;
    if (isNum) {
      studentRow = await db.prepare(`
        SELECT student_id, fyid, name, class, nfc_tag_id, status
        FROM student
        WHERE student_id = ?
        ORDER BY id DESC LIMIT 1
      `).bind(qNum).first();
    }

    if (!studentRow) {
      studentRow = await db.prepare(`
        SELECT student_id, fyid, name, class, nfc_tag_id, status
        FROM student
        WHERE nfc_tag_id = ? OR LOWER(fyid) = LOWER(?)
        ORDER BY id DESC LIMIT 1
      `).bind(rawQuery, rawQuery).first();
    }

    if (!studentRow) {
      return { success: false, message: `ကျောင်းသား ရှာမတွေ့ပါ: ${rawQuery}` };
    }

    const sid = parseInt(studentRow.student_id, 10);
    const todayStr = getMyanmarDateString();

    const [walletRow, spentRow, settingsRow] = await Promise.all([
      db.prepare(`
        SELECT net_balance
        FROM student_wallet_balances
        WHERE fy = ? AND student_id = ?
      `).bind(currentFy, sid).first(),
      db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as today_spent
        FROM pos_sales_orders
        WHERE date = ? AND student_id = ? AND payment_method = 'Student Pocket Money'
      `).bind(todayStr, sid).first(),
      db.prepare(`
        SELECT setting_value FROM pos_settings WHERE setting_key = 'daily_spending_cap' LIMIT 1
      `).first()
    ]);

    let currentBalance = 0;
    if (walletRow) {
      currentBalance = parseFloat(walletRow.net_balance || 0);
    } else {
      const fb = await db.prepare(`
        SELECT COALESCE(SUM(debit - credit), 0) as bal
        FROM student_money
        WHERE fy = ? AND student_id = ?
      `).bind(currentFy, sid).first();
      currentBalance = parseFloat(fb?.bal || 0);
    }

    const todaySpent = parseFloat(spentRow?.today_spent || 0);
    const dailyCap = settingsRow ? parseFloat(settingsRow.setting_value || 10000) : 10000;

    return {
      success: true,
      data: {
        studentId: sid,
        id: sid,
        name: studentRow.name,
        fyid: studentRow.fyid,
        studentClass: studentRow.class || "-",
        nfcTagId: studentRow.nfc_tag_id || "",
        currentBalance: Math.round(currentBalance * 100) / 100,
        todaySpent: Math.round(todaySpent * 100) / 100,
        dailyCap
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function checkoutPosSale(db: any, session: any, body: any = {}) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const cleanFy = getCurrentAcademicYear(entryDate);
    const normFy = `FY ${cleanFy}`;
    const my = getMonthYearLabel(entryDate);

    const isDayClosed = await db.prepare(
      `SELECT 1 as ok FROM canteen_day_closures WHERE closure_date = ? LIMIT 1`
    ).bind(entryDate).first();
    if (isDayClosed) {
      return { success: false, message: `အရောင်းပိတ်ထားပြီးဖြစ်ပါသည်! (${entryDate}) ရက်စွဲအတွက် ဆိုင်ပိတ်စာရင်း ချုပ်ပြီးပါပြီ။` };
    }

    const rawDeductions = Array.isArray(body.stockDeductions) ? body.stockDeductions : [];
    if (rawDeductions.length === 0) {
      return { success: false, message: "ဝယ်ယူမည့် ကုန်ပစ္စည်း စာရင်း မပါဝင်ပါ။" };
    }

    const paymentMethod = String(body.paymentMethod || "Cash").trim();
    const isWallet = paymentMethod === "Student Pocket Money";
    const studentId = parseInt(body.studentId, 10) || null;

    if (isWallet) {
      if (!studentId || studentId <= 0) {
        return { success: false, message: "မုန့်ဖိုးဖြင့် ရှင်းရန် ကျောင်းသား ID လိုအပ်ပါသည်။" };
      }
      await ensureStudentMoneyOpeningCarriedForward(db, cleanFy);
    }

    const rawUniqueId = body.uniqueId
      ? String(body.uniqueId).trim()
      : generateUniqueId("CAN_POS");
    const uniqueId = rawUniqueId.startsWith("CAN_") || rawUniqueId.startsWith("POS_")
      ? rawUniqueId
      : `POS_${rawUniqueId}`;

    const sql = getSqlClient();
    const result = await sql.begin(async (tx: any) => {
      // 1. Prevent duplicate checkout
      const existing = await tx`
        SELECT invoice_no FROM pos_sales_orders WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      if (existing[0]) {
        return {
          duplicate: true,
          invoiceNo: existing[0].invoice_no
        };
      }

      // 2. Lock items in database and verify authoritative price + stock
      const barcodes = rawDeductions.map((d) => String(d.barcode).trim()).filter(Boolean);
      const dbItems = await tx`
        SELECT barcode, item_name, cost_price, selling_price, current_stock, is_active
        FROM pos_items_master
        WHERE barcode = ANY(${barcodes})
        FOR UPDATE
      `;

      const itemMap = new Map();
      dbItems.forEach((it) => itemMap.set(String(it.barcode).trim(), it));

      let authoritativeTotalAmount = 0;
      let authoritativeTotalCost = 0;
      const itemsSummaryParts: string[] = [];
      const stockUpdates: { barcode: string; deductQty: number }[] = [];

      for (const d of rawDeductions) {
        const bCode = String(d.barcode).trim();
        const qty = Math.max(1, parseInt(d.qty, 10) || 1);
        const it = itemMap.get(bCode);

        if (!it) {
          throw new CanteenPosBusinessError(`ပစ္စည်း Barcode (${bCode}) အား စနစ်ထဲတွင် ရှာမတွေ့ပါ။`);
        }
        if (Number(it.is_active) === 0) {
          throw new CanteenPosBusinessError(`ပစ္စည်း [${it.item_name}] အား ရောင်းချခွင့် ပိတ်ထားပါသည်။`);
        }

        const curStock = parseFloat(it.current_stock || 0);
        if (curStock < qty) {
          throw new CanteenPosBusinessError(
            `လက်ကျန် မလုံလောက်ပါ! [${it.item_name}] ၏ လက်ကျန်မှာ (${curStock}) သာ ရှိသဖြင့် (${qty}) ရောင်းချ၍ မရပါ။`
          );
        }

        const sPrice = parseFloat(it.selling_price || 0);
        const cPrice = parseFloat(it.cost_price || 0);

        authoritativeTotalAmount += (sPrice * qty);
        authoritativeTotalCost += (cPrice * qty);
        itemsSummaryParts.push(`${it.item_name} x ${qty}`);
        stockUpdates.push({ barcode: bCode, deductQty: qty });
      }

      // 3. Lock & verify student wallet if paying with Pocket Money
      if (isWallet) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`student_money:${cleanFy}:${studentId}`}))`;

        const walletRows = await tx`
          SELECT net_balance FROM student_wallet_balances
          WHERE fy = ${cleanFy} AND student_id = ${studentId}
          FOR UPDATE
        `;
        let curBalance = 0;
        if (walletRows[0]) {
          curBalance = parseFloat(walletRows[0].net_balance || 0);
        } else {
          const fb = await tx`
            SELECT COALESCE(SUM(debit - credit), 0) as bal
            FROM student_money WHERE fy = ${cleanFy} AND student_id = ${studentId}
          `;
          curBalance = parseFloat(fb[0]?.bal || 0);
        }

        if (authoritativeTotalAmount > curBalance) {
          throw new CanteenPosBusinessError(
            `မုန့်ဖိုးလက်ကျန် မလုံလောက်ပါ! ကျောင်းသားတွင် လက်ကျန် (${curBalance.toLocaleString("en-US")} MMK) သာ ရှိပြီး စုစုပေါင်း (${authoritativeTotalAmount.toLocaleString("en-US")} MMK) ကျသင့်ပါသည်။`
          );
        }

        const capRow = await tx`
          SELECT setting_value FROM pos_settings WHERE setting_key = 'daily_spending_cap' LIMIT 1
        `;
        const cap = capRow[0] ? parseFloat(capRow[0].setting_value || 10000) : 10000;

        const spentRow = await tx`
          SELECT COALESCE(SUM(total_amount), 0) as spent
          FROM pos_sales_orders
          WHERE date = ${entryDate} AND student_id = ${studentId} AND payment_method = 'Student Pocket Money'
        `;
        const todaySpent = parseFloat(spentRow[0]?.spent || 0);

        if ((todaySpent + authoritativeTotalAmount) > cap) {
          const remainingCap = Math.max(0, cap - todaySpent);
          throw new CanteenPosBusinessError(
            `တစ်ရက်စာ မုန့်ဖိုးကန့်သတ်ချက် (${cap.toLocaleString("en-US")} MMK) ကျော်လွန်နေပါသည်! (ယနေ့ကျန်ခွဲတမ်း: ${remainingCap.toLocaleString("en-US")} MMK)`
          );
        }
      }

      // 4. Allocate Invoice Number atomically
      const invoiceNo = body.invoiceNo || await generateVoucherNo(db, "pos_sales_orders", "INV", entryDate);
      const itemsSummary = itemsSummaryParts.join(", ");
      const createdByName = session?.name || "Cashier";

      // 5. Insert Sales Order
      await tx`
        INSERT INTO pos_sales_orders (
          invoice_no, date, payment_method, student_id, student_name, fyid,
          student_class, total_amount, total_cost, items_summary, created_by, uniqueid
        ) VALUES (
          ${invoiceNo}, ${entryDate}, ${paymentMethod}, ${studentId},
          ${body.studentName || ""}, ${body.fyid || ""}, ${body.studentClass || ""},
          ${authoritativeTotalAmount}, ${authoritativeTotalCost}, ${itemsSummary},
          ${createdByName}, ${uniqueId}
        )
      `;

      // 6. Deduct inventory stock
      for (const su of stockUpdates) {
        await tx`
          UPDATE pos_items_master
          SET current_stock = GREATEST(0, (current_stock - ${su.deductQty})),
              updated_at = NOW()
          WHERE barcode = ${su.barcode}
        `;
      }

      // 7. Post financial transaction
      let pcbNo: number | null = null;
      if (isWallet) {
        // Post to canteen_book and student_money
        const canNo = await generateFyNo(db, "canteen_book", normFy);
        const vrCan = await generateVoucherNo(db, "canteen_book", "CAN", entryDate);
        const canUid = `CAN_${uniqueId.replace(/^(POS_|CAN_)+/i, "")}`;
        const stmUid = `STM_${uniqueId.replace(/^(POS_|CAN_)+/i, "")}`;

        await tx`
          INSERT INTO canteen_book (
            no, date, category, description, method, debit, credit, balances,
            vr_no, my, fy, created_by, uniqueid
          ) VALUES (
            ${canNo}, ${entryDate}, 'POS Sales', ${itemsSummary}, 'Transfer',
            ${authoritativeTotalAmount}, 0, 0, ${vrCan}, ${my}, ${normFy},
            ${createdByName}, ${canUid}
          )
        `;

        const noStu = await generateFyNo(db, "student_money", cleanFy);
        const stuDisplay = body.studentName ? `[${body.fyid || studentId}] ${body.studentName}` : `[ID ${studentId}]`;
        await tx`
          INSERT INTO student_money (
            no, date, fy, student_id, fyid, fyid_name, class, method,
            debit, credit, balances, remark, created_by, uniqueid
          ) VALUES (
            ${noStu}, ${entryDate}, ${cleanFy}, ${studentId}, ${body.fyid || ""},
            ${stuDisplay}, ${body.studentClass || ""}, 'Transfer', 0, ${authoritativeTotalAmount},
            0, ${`[Canteen] ${itemsSummary}`}, ${createdByName}, ${stmUid}
          )
        `;
      } else {
        // Cash payment directly enters pos_cash_book
        pcbNo = await generateFyNo(db, "pos_cash_book", normFy);
        const vrPcb = await generateVoucherNo(db, "pos_cash_book", "PCB", entryDate);
        const pcbUid = `PCB_${uniqueId.replace(/^(POS_|CAN_|PCB_)+/i, "")}`;

        await tx`
          INSERT INTO pos_cash_book (
            no, date, category, description, method, debit, credit, balances,
            vr_no, my, fy, created_by, uniqueid
          ) VALUES (
            ${pcbNo}, ${entryDate}, 'POS Sales', ${itemsSummary}, 'Cash',
            ${authoritativeTotalAmount}, 0, 0, ${vrPcb}, ${my}, ${normFy},
            ${createdByName}, ${pcbUid}
          )
        `;
      }

      return {
        duplicate: false,
        invoiceNo,
        authoritativeTotalAmount,
        pcbNo
      };
    });

    if (result.duplicate) {
      return {
        success: true,
        invoiceNo: result.invoiceNo,
        message: "အရောင်းမှတ်တမ်းပြီးသား ဖြစ်ပါသည်။ (Duplicate Ignored)"
      };
    }

    if (isWallet) {
      await recalculateLedgerBalances(db, "canteen_book", normFy, entryDate);
      await recalculateLedgerBalances(db, "student_money", cleanFy, entryDate, { studentId });
    } else if (result.pcbNo) {
      await recalculateLedgerBalances(db, "pos_cash_book", normFy, entryDate, { fromNo: result.pcbNo });
    }

    return {
      success: true,
      invoiceNo: result.invoiceNo,
      totalAmount: result.authoritativeTotalAmount,
      message: `အရောင်း အောင်မြင်ပါပြီ! Invoice: ${result.invoiceNo}`
    };
  } catch (err: any) {
    if (err?.name === "CanteenPosBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function syncOfflinePosOrders(db: any, session: any, body: any = {}) {
  try {
    const rawOrders = Array.isArray(body.orders) ? body.orders : [];
    if (rawOrders.length === 0) {
      return { success: true, syncedCount: 0, failedCount: 0, syncedUniqueIds: [], failedOrders: [] };
    }

    const syncedUniqueIds: string[] = [];
    const failedOrders: { uniqueId: string; error: string }[] = [];

    for (const order of rawOrders) {
      const uId = String(order.uniqueId || "").trim();
      if (!uId) continue;

      try {
        const res = await checkoutPosSale(db, session, order);
        if (res.success) {
          syncedUniqueIds.push(uId);
        } else {
          failedOrders.push({ uniqueId: uId, error: res.message || "Checkout failed" });
        }
      } catch (e: any) {
        failedOrders.push({ uniqueId: uId, error: e.message || "Server exception" });
      }
    }

    return {
      success: true,
      syncedCount: syncedUniqueIds.length,
      failedCount: failedOrders.length,
      syncedUniqueIds,
      failedOrders,
      message: `Sync အပြီးသတ်ပါပြီ။ (အောင်မြင်: ${syncedUniqueIds.length}၊ မအောင်မြင်: ${failedOrders.length})`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getPosCashBookData(db: any, session: any, body: any = {}) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const fy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport ? 5000 : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const where = [`fy = ?`];
    const params = [fy];

    if (dateFrom) { where.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      where.push(`(description ILIKE ? OR category ILIKE ? OR vr_no ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p);
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT id, no, date, category, description, method, debit, credit, balances, vr_no, my, fy, created_by, uniqueid
        FROM pos_cash_book
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_cash_book ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT COALESCE(SUM(debit), 0) as d, COALESCE(SUM(credit), 0) as c
        FROM pos_cash_book ${whereSql}
      `).bind(...params).first()
    ]);

    const totalDebit = parseFloat(statsRes?.d || 0);
    const totalCredit = parseFloat(statsRes?.c || 0);
    const totalRows = parseInt(countRes?.c || 0, 10);

    return {
      success: true,
      data: (rowsRes.results || []).map((r: any) => ({
        ...r, vrNo: r.vr_no, uniqueId: r.uniqueid
      })),
      totalRows,
      page,
      limit,
      stats: {
        totalDebit,
        totalCredit,
        balance: Math.round((totalDebit - totalCredit) * 100) / 100
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function savePosCashBookEntry(db: any, session: any, body: any = {}) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const cleanFy = getCurrentAcademicYear(entryDate);
    const fy = `FY ${cleanFy}`;
    const my = getMonthYearLabel(entryDate);

    const category = String(body.category || "General").trim();
    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);
    const method = String(body.method || "Cash").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("PCB");

    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "Debit သို့မဟုတ် Credit ပမာဏ ထည့်သွင်းပါ။" };
    }

    const sql = getSqlClient();
    const txRes = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`pos_cash:${fy}`}))`;

      const existing = await tx`
        SELECT id, no, vr_no FROM pos_cash_book WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noPcb: number;
      let vrPcb: string;

      if (existing[0]) {
        noPcb = existing[0].no;
        vrPcb = existing[0].vr_no || body.vrNo || await generateVoucherNo(db, "pos_cash_book", "PCB", entryDate);
        await tx`DELETE FROM pos_cash_book WHERE uniqueid = ${uniqueId}`;
      } else {
        noPcb = await generateFyNo(db, "pos_cash_book", fy);
        vrPcb = body.vrNo || await generateVoucherNo(db, "pos_cash_book", "PCB", entryDate);
      }

      const createdByName = session?.name || "POS Admin";
      await tx`
        INSERT INTO pos_cash_book (
          no, date, category, description, method, debit, credit, balances,
          vr_no, my, fy, created_by, uniqueid
        ) VALUES (
          ${noPcb}, ${entryDate}, ${category}, ${body.description || ""}, ${method},
          ${debit}, ${credit}, 0, ${vrPcb}, ${my}, ${fy}, ${createdByName}, ${uniqueId}
        )
      `;

      return { noPcb, vrPcb };
    });

    await recalculateLedgerBalances(db, "pos_cash_book", fy, entryDate, { fromNo: txRes.noPcb });

    return {
      success: true,
      uniqueId,
      vrNo: txRes.vrPcb,
      message: "POS Cash Book စာရင်း သိမ်းဆည်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function deletePosCashBookEntry(db: any, session: any, body: any = {}) {
  try {
    const uid = body.uniqueId;
    if (!uid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, date, fy FROM pos_cash_book WHERE uniqueid = ? LIMIT 1`
    ).bind(uid).first();
    if (!existing) return { success: false, message: "ဖျက်မည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    await db.prepare(`DELETE FROM pos_cash_book WHERE uniqueid = ?`).bind(uid).run();
    await recalculateLedgerBalances(db, "pos_cash_book", existing.fy, existing.date, { fromNo: existing.no });

    return { success: true, message: "စာရင်းအား ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getPosSalesOrdersHistory(db: any, body: any = {}) {
  try {
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const date = body.date ? getMyanmarDateString(body.date) : "";
    const searchVal = String(body.searchVal || "").trim();

    const where: string[] = [];
    const params: any[] = [];

    if (date) { where.push(`date = ?`); params.push(date); }
    if (searchVal) {
      where.push(`(invoice_no ILIKE ? OR student_name ILIKE ? OR fyid ILIKE ? OR items_summary ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

    const [rowsRes, countRes] = await Promise.all([
      db.prepare(`
        SELECT id, invoice_no, date, payment_method, student_id, student_name,
               fyid, student_class, total_amount, total_cost, items_summary, created_by, created_at, uniqueid
        FROM pos_sales_orders
        ${whereSql}
        ORDER BY id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_sales_orders ${whereSql}`).bind(...params).first()
    ]);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      ...r,
      invoiceNo: r.invoice_no,
      paymentMethod: r.payment_method,
      studentId: r.student_id,
      studentName: r.student_name,
      studentClass: r.student_class,
      totalAmount: parseFloat(r.total_amount || 0),
      totalCost: parseFloat(r.total_cost || 0),
      itemsSummary: r.items_summary,
      uniqueId: r.uniqueid
    }));

    return {
      success: true,
      data: formatted,
      totalRows: parseInt(countRes?.c || formatted.length, 10),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenDailySummary(db: any, body: any = {}) {
  try {
    const targetDate = body.date ? getMyanmarDateString(body.date) : getMyanmarDateString();

    const [salesRow, ordersCountRow, closureRow] = await Promise.all([
      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as cash_sales,
          COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as wallet_sales,
          COALESCE(SUM(total_amount), 0) as total_sales,
          COALESCE(SUM(total_cost), 0) as total_cost
        FROM pos_sales_orders
        WHERE date = ?
      `).bind(targetDate).first(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_sales_orders WHERE date = ?`).bind(targetDate).first(),
      db.prepare(`SELECT * FROM canteen_day_closures WHERE closure_date = ? LIMIT 1`).bind(targetDate).first()
    ]);

    const cashSales = parseFloat(salesRow?.cash_sales || 0);
    const walletSales = parseFloat(salesRow?.wallet_sales || 0);
    const totalSales = parseFloat(salesRow?.total_sales || 0);
    const totalCost = parseFloat(salesRow?.total_cost || 0);
    const netProfit = Math.round((totalSales - totalCost) * 100) / 100;

    return {
      success: true,
      date: targetDate,
      isClosed: Boolean(closureRow),
      closureInfo: closureRow || null,
      summary: {
        totalOrders: parseInt(ordersCountRow?.c || 0, 10),
        cashSales,
        walletSales,
        totalSales,
        totalCost,
        netProfit
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function closeCanteenDay(db: any, session: any, body: any = {}) {
  try {
    const targetDate = body.date ? getMyanmarDateString(body.date) : getMyanmarDateString();

    const existing = await db.prepare(
      `SELECT id FROM canteen_day_closures WHERE closure_date = ? LIMIT 1`
    ).bind(targetDate).first();
    if (existing) {
      return { success: false, message: `ဤရက်စွဲ (${targetDate}) အတွက် ဆိုင်ပိတ်သိမ်းပြီးဖြစ်ပါသည်။` };
    }

    const summaryRes = await getCanteenDailySummary(db, { date: targetDate });
    const s = summaryRes.summary;
    const closedByName = session?.name || "POS Admin";

    await db.prepare(`
      INSERT INTO canteen_day_closures (
        closure_date, closed_by, closed_at, total_sales_cash,
        total_sales_wallet, total_cost, net_profit
      ) VALUES (?, ?, NOW(), ?, ?, ?, ?)
    `).bind(
      targetDate, closedByName, s.cashSales, s.walletSales, s.totalCost, s.netProfit
    ).run();

    return {
      success: true,
      message: `(${targetDate}) နေ့စဥ်ဆိုင်ပိတ်သိမ်းမှု အောင်မြင်စွာ ပြုလုပ်ပြီးပါပြီ။`,
      data: s
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenClosureStatus(db: any, body: any = {}) {
  const targetDate = body.date ? getMyanmarDateString(body.date) : getMyanmarDateString();
  const row = await db.prepare(
    `SELECT * FROM canteen_day_closures WHERE closure_date = ? LIMIT 1`
  ).bind(targetDate).first();
  return {
    success: true,
    date: targetDate,
    isClosed: Boolean(row),
    data: row || null
  };
}

export async function getUnclosedCanteenDates(db: any, _body: any = {}) {
  try {
    const rowsRes = await db.prepare(`
      SELECT DISTINCT pso.date
      FROM pos_sales_orders pso
      LEFT JOIN canteen_day_closures cdc ON cdc.closure_date = pso.date
      WHERE cdc.id IS NULL
      ORDER BY pso.date ASC
      LIMIT 30
    `).all();

    return {
      success: true,
      dates: (rowsRes.results || []).map((r: any) => r.date)
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveCanteenSettlement(db: any, session: any, body: any = {}) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const amount = safeNum(body.amount);
    if (amount <= 0) return { success: false, message: "လွှဲပြောင်းငွေ ပမာဏ ထည့်သွင်းပါ။" };

    const settlementType = String(body.settlementType || "Wallet To Finance").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("SETTLE");
    const createdByName = session?.name || "POS Admin";

    await db.prepare(`
      INSERT INTO canteen_settlements (
        date, settlement_type, amount, remark, created_by, uniqueid
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (uniqueid) DO NOTHING
    `).bind(
      entryDate, settlementType, amount, body.remark || "", createdByName, uniqueId
    ).run();

    return {
      success: true,
      uniqueId,
      message: "ကန်တင်း အခြေချလွှဲပြောင်းမှု (Settlement) အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenSettlements(db: any, body: any = {}) {
  try {
    const rowsRes = await db.prepare(`
      SELECT * FROM canteen_settlements ORDER BY id DESC LIMIT 50
    `).all();

    return {
      success: true,
      data: (rowsRes.results || []).map((r: any) => ({
        ...r,
        amount: parseFloat(r.amount || 0),
        uniqueId: r.uniqueid
      }))
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
