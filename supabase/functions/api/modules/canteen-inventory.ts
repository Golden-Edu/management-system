// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CANTEEN INVENTORY, PURCHASES & WASTAGE (POSTGRESQL V2.2)
 * File: supabase/functions/api/modules/canteen-inventory.ts
 */

import {
  getMyanmarDateString,
  getMonthYearLabel,
  normalizeFyStr,
  generateUniqueId,
  generateAtomicDocNo,
  allocateAtomicSeq,
  generateVoucherNo,
  generateFyNo,
  recalculateLedgerBalances
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import {
  computeAcademicFyClean,
  safeAmount,
  safeSignedAmount
} from "./canteen-pos.ts";

export function calculateSmartPrice(costPrice: any, markupPercent = 8, roundTo = 50): number {
  const cost = safeAmount(costPrice);
  const markup = Math.max(0, Number(markupPercent !== undefined ? markupPercent : 8));
  const rawPrice = cost * (1 + markup / 100);
  if (rawPrice <= 0) return 0;
  const step = (roundTo === 100) ? 100 : 50;
  return Math.ceil(rawPrice / step) * step;
}

// ==============================================================================
// 1. CANTEEN DASHBOARD METRICS & SETTINGS
// ==============================================================================

export async function getCanteenDashboardMetrics(db: any, body: any = {}) {
  try {
    const todayStr = getMyanmarDateString();
    const date = String(body.date || todayStr).trim();

    const monthPrefix = date.slice(0, 7);
    const monthStart = `${monthPrefix}-01`;
    const [y, m] = monthPrefix.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEnd = `${monthPrefix}-${String(lastDay).padStart(2, "0")}`;

    const [todayRes, settleRes, allTimeRes, stockRes, wasteRes, surplusRes, closureRes, monthRes, unclosedRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalOrders",
          COALESCE(SUM(total_amount), 0) as "totalSales",
          COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as "pocketMoneyShare",
          COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as "cashSalesShare",
          COALESCE(SUM(net_profit), 0) as "totalProfit"
        FROM pos_sales_orders
        WHERE date = ?
      `).bind(date),

      db.prepare(`
        SELECT
          settlement_no as "settlementNo",
          net_payout_amount as "netPayoutAmount",
          created_at as "createdAt",
          handed_over_by as "handedOverBy",
          received_by as "receivedBy"
        FROM canteen_settlements
        WHERE date = ?
        LIMIT 1
      `).bind(date),

      db.prepare(`
        SELECT
          COUNT(id) as "allTimeOrders",
          COALESCE(SUM(total_amount), 0) as "allTimeSales",
          COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as "allTimePocketShare",
          COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as "allTimeCashShare",
          COALESCE(SUM(net_profit), 0) as "allTimeProfit"
        FROM pos_sales_orders
      `),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN current_stock <= 10 THEN 1 ELSE 0 END), 0) as "lowStockCount",
          COALESCE(SUM(
            CASE
              WHEN (current_stock - COALESCE(surplus_stock, 0)) > 0
              THEN (cost_price * (current_stock - COALESCE(surplus_stock, 0)))
              ELSE 0
            END
          ), 0) as "totalStockCapital"
        FROM pos_items_master
        WHERE is_active = 1
      `),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN date = ? THEN total_loss_cost ELSE 0 END), 0) as "todayLossCost",
          COALESCE(SUM(CASE WHEN date >= ? AND date <= ? THEN total_loss_cost ELSE 0 END), 0) as "monthLossCost",
          COALESCE(SUM(total_loss_cost), 0) as "allTimeLossCost"
        FROM pos_waste_records
      `).bind(date, monthStart, monthEnd),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN date = ? THEN total_surplus_value ELSE 0 END), 0) as "todaySurplusValue",
          COALESCE(SUM(CASE WHEN date >= ? AND date <= ? THEN total_surplus_value ELSE 0 END), 0) as "monthSurplusValue",
          COALESCE(SUM(total_surplus_value), 0) as "allTimeSurplusValue"
        FROM pos_surplus_records
      `).bind(date, monthStart, monthEnd),

      db.prepare(`
        SELECT date, closed_at as "closedAt", closed_by as "closedBy", status
        FROM canteen_day_closures WHERE date = ? LIMIT 1
      `).bind(date),

      db.prepare(`
        SELECT
          COUNT(id) as "monthOrders",
          COALESCE(SUM(total_amount), 0) as "monthSales",
          COALESCE(SUM(CASE WHEN payment_method = 'Student Pocket Money' THEN total_amount ELSE 0 END), 0) as "monthPocketShare",
          COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as "monthCashShare",
          COALESCE(SUM(net_profit), 0) as "monthProfit"
        FROM pos_sales_orders
        WHERE date >= ? AND date <= ?
      `).bind(monthStart, monthEnd),

      db.prepare(`
        SELECT
          p.date,
          COUNT(p.id) as "totalOrders",
          COALESCE(SUM(p.total_amount), 0) as "totalSales"
        FROM pos_sales_orders p
        LEFT JOIN canteen_day_closures c ON p.date = c.date
        WHERE c.id IS NULL AND p.date < ?
        GROUP BY p.date
        ORDER BY p.date DESC
        LIMIT 3
      `).bind(todayStr)
    ]);

    const todayStats = todayRes?.results?.[0] || {};
    const settle = settleRes?.results?.[0] || null;
    const allTimeStats = allTimeRes?.results?.[0] || {};
    const stockStats = stockRes?.results?.[0] || {};
    const wasteStats = wasteRes?.results?.[0] || {};
    const surplusStats = surplusRes?.results?.[0] || {};
    const closure = closureRes?.results?.[0] || null;
    const monthStats = monthRes?.results?.[0] || {};
    const unclosedPastDays = unclosedRes?.results || [];

    const lowStockCount = Number(stockStats.lowStockCount || 0);
    const totalStockCapital = parseFloat(stockStats.totalStockCapital || 0);

    const todayLossCost = parseFloat(wasteStats.todayLossCost || 0);
    const todaySurplusValue = parseFloat(surplusStats.todaySurplusValue || 0);
    const todayNetLoss = Math.round((todayLossCost - todaySurplusValue) * 100) / 100;

    const monthLossCost = parseFloat(wasteStats.monthLossCost || 0);
    const monthSurplusValue = parseFloat(surplusStats.monthSurplusValue || 0);
    const monthNetLoss = Math.round((monthLossCost - monthSurplusValue) * 100) / 100;

    const allTimeLossCost = parseFloat(wasteStats.allTimeLossCost || 0);
    const allTimeSurplusValue = parseFloat(surplusStats.allTimeSurplusValue || 0);
    const allTimeNetLoss = Math.round((allTimeLossCost - allTimeSurplusValue) * 100) / 100;

    return {
      success: true,
      data: {
        date,
        monthPrefix,
        unclosedPastDays,
        hasUnclosedPastDays: unclosedPastDays.length > 0,
        today: {
          totalOrders: todayStats.totalOrders || 0,
          totalSales: parseFloat(todayStats.totalSales || 0),
          pocketMoneyShare: parseFloat(todayStats.pocketMoneyShare || 0),
          cashSalesShare: parseFloat(todayStats.cashSalesShare || 0),
          totalProfit: parseFloat(todayStats.totalProfit || 0),
          todayLossCost,
          todaySurplusValue,
          todayNetLoss,
          isSettled: Boolean(settle),
          settlement: settle,
          isClosed: Boolean(closure),
          closure
        },
        thisMonth: {
          monthPrefix,
          totalOrders: monthStats.monthOrders || 0,
          totalSales: parseFloat(monthStats.monthSales || 0),
          pocketMoneyShare: parseFloat(monthStats.monthPocketShare || 0),
          cashSalesShare: parseFloat(monthStats.monthCashShare || 0),
          totalProfit: parseFloat(monthStats.monthProfit || 0),
          monthLossCost,
          monthSurplusValue,
          monthNetLoss
        },
        allTime: {
          totalOrders: allTimeStats.allTimeOrders || 0,
          totalSales: parseFloat(allTimeStats.allTimeSales || 0),
          pocketMoneyShare: parseFloat(allTimeStats.allTimePocketShare || 0),
          cashSalesShare: parseFloat(allTimeStats.allTimeCashShare || 0),
          totalProfit: parseFloat(allTimeStats.allTimeProfit || 0),
          totalStockCapital,
          allTimeLossCost,
          allTimeSurplusValue,
          allTimeNetLoss
        },
        totalStockCapital,
        lowStockCount,
        todayLossCost,
        todaySurplusValue,
        todayNetLoss,
        monthLossCost,
        monthSurplusValue,
        monthNetLoss,
        allTimeLossCost,
        allTimeSurplusValue,
        allTimeNetLoss,
        isClosed: Boolean(closure)
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load dashboard metrics: " + err.message };
  }
}

export async function getPosSettings(db: any) {
  try {
    const res = await db.prepare(
      `SELECT setting_key as "settingKey", setting_value as "settingValue", description, updated_at as "updatedAt" FROM pos_settings`
    ).all();
    const settingsMap: Record<string, string> = {};
    (res.results || []).forEach((r: any) => {
      settingsMap[r.settingKey] = r.settingValue;
    });
    if (!settingsMap.daily_spending_cap) {
      settingsMap.daily_spending_cap = "10000";
    }
    return { success: true, data: settingsMap, list: res.results || [] };
  } catch (err: any) {
    return { success: false, message: "Failed to load POS settings: " + err.message };
  }
}

export async function updatePosSettings(db: any, _session: any, body: any) {
  try {
    const key = String(body.settingKey || body.key || "").trim();
    const val = String(body.settingValue || body.value || "").trim();
    if (!key) return { success: false, message: "Setting Key is required." };

    if (key === "daily_spending_cap") {
      const numVal = parseInt(val, 10);
      if (isNaN(numVal) || numVal < 0) {
        return { success: false, message: "Daily spending cap must be 0 MMK or higher." };
      }
    }

    await db.prepare(`
      INSERT INTO pos_settings (setting_key, setting_value, updated_at)
      VALUES (?, ?, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        updated_at = NOW()
    `).bind(key, val).run();

    return { success: true, message: "POS Settings updated successfully." };
  } catch (err: any) {
    return { success: false, message: "Failed to update POS settings: " + err.message };
  }
}

// ==============================================================================
// 2. ITEMS MASTER & STOCK INVENTORY
// ==============================================================================

export async function getPosItems(db: any, body: any = {}) {
  try {
    const searchVal = String(body.searchVal || "").trim();
    const barcode = String(body.barcode || "").trim();
    const category = String(body.category || "").trim();
    const onlyActive = body.onlyActive !== false;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (barcode)    { whereClauses.push(`barcode = ?`); params.push(barcode); }
    if (category)   { whereClauses.push(`category = ?`); params.push(category); }
    if (onlyActive) { whereClauses.push(`is_active = 1`); }
    if (searchVal) {
      whereClauses.push(`(item_name ILIKE ? OR barcode ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const res = await db.prepare(`
      SELECT
        id, barcode, item_name as "itemName", category,
        cost_price as "costPrice", markup_percent as "markupPercent",
        selling_price as "sellingPrice",
        COALESCE(wholesale_markup, 5) as "wholesaleMarkup",
        COALESCE(wholesale_price, selling_price, 0) as "wholesalePrice",
        current_stock as "currentStock",
        COALESCE(surplus_stock, 0) as "surplusStock", is_active as "isActive", updated_at as "updatedAt"
      FROM pos_items_master
      ${whereSql}
      ORDER BY item_name ASC
      LIMIT 500
    `).bind(...params).all();

    return { success: true, data: res.results || [] };
  } catch (err: any) {
    return { success: false, message: "Failed to load POS items: " + err.message };
  }
}

export async function savePosItem(db: any, _session: any, body: any) {
  try {
    const barcode = String(body.barcode || "").trim();
    const itemName = String(body.itemName || body.item_name || "").trim();
    if (!barcode || !itemName) return { success: false, message: "Barcode and Item Name are required." };

    const category = String(body.category || "Snack").trim();
    const costPrice = safeAmount(body.costPrice || body.cost_price);
    const markupPercent = Math.max(0, Number(body.markupPercent !== undefined ? body.markupPercent : 8));
    let sellingPrice = safeAmount(body.sellingPrice || body.selling_price);
    if (sellingPrice <= 0 && costPrice > 0) sellingPrice = calculateSmartPrice(costPrice, markupPercent, 50);

    const wholesaleMarkup = Math.max(0, Number(body.wholesaleMarkup !== undefined ? body.wholesaleMarkup : 5));
    let wholesalePrice = safeAmount(body.wholesalePrice || body.wholesale_price);
    if (wholesalePrice <= 0 && costPrice > 0) wholesalePrice = calculateSmartPrice(costPrice, wholesaleMarkup, 50);

    const currentStock = Number(body.currentStock || body.current_stock) || 0;
    const isActive = body.isActive === 0 ? 0 : 1;

    await db.prepare(`
      INSERT INTO pos_items_master (
        barcode, item_name, category, cost_price, markup_percent, selling_price,
        wholesale_markup, wholesale_price, current_stock, is_active, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
      ON CONFLICT (barcode) DO UPDATE SET
        item_name = EXCLUDED.item_name,
        category = EXCLUDED.category,
        cost_price = EXCLUDED.cost_price,
        markup_percent = EXCLUDED.markup_percent,
        selling_price = EXCLUDED.selling_price,
        wholesale_markup = EXCLUDED.wholesale_markup,
        wholesale_price = EXCLUDED.wholesale_price,
        current_stock = EXCLUDED.current_stock,
        is_active = EXCLUDED.is_active,
        updated_at = NOW()
    `).bind(
      barcode, itemName, category, costPrice,
      markupPercent, sellingPrice, wholesaleMarkup, wholesalePrice,
      currentStock, isActive
    ).run();

    return {
      success: true,
      data: {
        barcode, itemName, category, costPrice,
        markupPercent, sellingPrice, wholesaleMarkup, wholesalePrice,
        currentStock, isActive
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to save item: " + err.message };
  }
}

export async function getPosStockInventory(db: any, body: any) {
  try {
    const category = String(body.category || "").trim();
    const stockStatus = String(body.stockStatus || "all").trim();
    const searchVal = String(body.searchVal || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (category) { whereClauses.push(`category = ?`); params.push(category); }
    if (stockStatus === "low_stock") whereClauses.push(`current_stock > 0 AND current_stock <= 10`);
    else if (stockStatus === "out_of_stock") whereClauses.push(`current_stock <= 0`);

    if (searchVal) {
      whereClauses.push(`(item_name ILIKE ? OR barcode ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [summaryRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(current_stock), 0) as "totalStockQty",
          COALESCE(SUM(cost_price * CASE WHEN (current_stock - COALESCE(surplus_stock, 0)) > 0 THEN (current_stock - COALESCE(surplus_stock, 0)) ELSE 0 END), 0) as "totalStockValue",
          COALESCE(SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END), 0) as "outOfStockCount",
          COALESCE(SUM(CASE WHEN current_stock > 0 AND current_stock <= 10 THEN 1 ELSE 0 END), 0) as "lowStockCount"
        FROM pos_items_master
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          id, barcode, item_name as "itemName", category,
          cost_price as "costPrice", markup_percent as "markupPercent",
          selling_price as "sellingPrice",
          COALESCE(wholesale_markup, 5) as "wholesaleMarkup",
          COALESCE(wholesale_price, selling_price, 0) as "wholesalePrice",
          current_stock as "currentStock",
          COALESCE(surplus_stock, 0) as "surplusStock",
          is_active as "isActive", updated_at as "updatedAt",
          (cost_price * CASE WHEN (current_stock - COALESCE(surplus_stock, 0)) > 0 THEN (current_stock - COALESCE(surplus_stock, 0)) ELSE 0 END) as "stockValue"
        FROM pos_items_master
        ${whereSql}
        ORDER BY id DESC LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const summaryData = summaryRes?.results?.[0] || {};
    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows: summaryData.totalRows || 0,
      page,
      limit,
      summary: {
        totalItems: summaryData.totalRows || 0,
        totalStockQty: Number(summaryData.totalStockQty || 0),
        totalStockValue: parseFloat(summaryData.totalStockValue || 0),
        outOfStockCount: Number(summaryData.outOfStockCount || 0),
        lowStockCount: Number(summaryData.lowStockCount || 0)
      }
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load stock inventory: " + err.message };
  }
}

export async function updatePosItemQuick(db: any, _session: any, body: any) {
  try {
    const barcode = String(body.barcode || "").trim();
    if (!barcode) return { success: false, message: "Barcode is required." };

    const updates: string[] = [];
    const params: any[] = [];

    if (body.sellingPrice !== undefined)   { updates.push(`selling_price = ?`); params.push(safeAmount(body.sellingPrice)); }
    if (body.wholesalePrice !== undefined) { updates.push(`wholesale_price = ?`); params.push(safeAmount(body.wholesalePrice)); }
    if (body.costPrice !== undefined)      { updates.push(`cost_price = ?`); params.push(safeAmount(body.costPrice)); }
    if (body.currentStock !== undefined) {
      const newStock = Math.max(0, Number(body.currentStock) || 0);
      updates.push(`current_stock = ?`);
      params.push(newStock);
      updates.push(`surplus_stock = LEAST(COALESCE(surplus_stock, 0), ?)`);
      params.push(newStock);
    }
    if (body.isActive !== undefined) {
      updates.push(`is_active = ?`);
      params.push(body.isActive ? 1 : 0);
    }

    if (updates.length === 0) return { success: false, message: "No fields to update." };

    updates.push(`updated_at = NOW()`);
    params.push(barcode);

    await db.prepare(`UPDATE pos_items_master SET ${updates.join(", ")} WHERE barcode = ?`).bind(...params).run();
    return { success: true, message: "Item updated successfully." };
  } catch (err: any) {
    return { success: false, message: "Failed to update item: " + err.message };
  }
}

// ==============================================================================
// 3. PURCHASES & SUPPLIERS
// ==============================================================================

export async function getPosPurchasesHistory(db: any, body: any) {
  try {
    const todayStr = getMyanmarDateString();
    const monthPrefix = todayStr.slice(0, 7);
    const monthStart = `${monthPrefix}-01`;
    const [y, m] = monthPrefix.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEnd = `${monthPrefix}-${String(lastDay).padStart(2, "0")}`;

    const supplierId = parseInt(body.supplierId, 10) || 0;
    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (supplierId > 0) { whereClauses.push(`p.supplier_id = ?`); params.push(supplierId); }
    if (dateFrom)       { whereClauses.push(`p.date >= ?`); params.push(dateFrom); }
    if (dateTo)         { whereClauses.push(`p.date <= ?`); params.push(dateTo); }
    if (searchVal) {
      whereClauses.push(`(p.item_barcode ILIKE ? OR COALESCE(NULLIF(p.item_name, ''), m.item_name) ILIKE ? OR p.purchase_no ILIKE ? OR p.voucher_no ILIKE ? OR COALESCE(NULLIF(p.supplier_name, ''), s.supplier_name) ILIKE ? OR p.shop_name ILIKE ? OR p.ref ILIKE ?)`);
      const q = `%${searchVal}%`;
      params.push(q, q, q, q, q, q, q);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [countRes, rowsRes, kpiRes, stockBalRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(p.id) as "totalRows",
          COALESCE(SUM(p.total_cost), 0) as "totalPurchasesAmount"
        FROM pos_purchases p
        LEFT JOIN pos_items_master m ON p.item_barcode = m.barcode
        LEFT JOIN pos_suppliers s ON p.supplier_id = s.id
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          p.id, p.no, p.purchase_no as "purchaseNo",
          COALESCE(NULLIF(p.voucher_no, ''), p.purchase_no) as "voucherNo",
          p.date, p.item_barcode as barcode,
          COALESCE(NULLIF(p.category, ''), m.category, 'Snack') as category,
          COALESCE(NULLIF(p.item_name, ''), m.item_name, 'Unknown Item') as "itemName",
          COALESCE(NULLIF(p.method, ''), 'Cash') as method,
          p.qty, p.cost_price as "costPrice", p.total_cost as "totalCost",
          p.markup_percent as "markupPercent", p.selling_price as "sellingPrice",
          COALESCE(p.wholesale_markup, m.wholesale_markup, 5) as "wholesaleMarkup",
          COALESCE(p.wholesale_price, m.wholesale_price, p.selling_price, 0) as "wholesalePrice",
          p.supplier_id as "supplierId",
          COALESCE(NULLIF(p.supplier_name, ''), s.contact_person, s.supplier_name, '-') as "supplierName",
          COALESCE(NULLIF(p.shop_name, ''), s.shop_name, s.supplier_name, '-') as "shopName",
          COALESCE(NULLIF(p.phone_no, ''), s.phone_no, '-') as "supplierPhone",
          COALESCE(NULLIF(p.address, ''), s.address, '-') as "supplierAddress",
          COALESCE(p.ref, '') as ref,
          COALESCE(p.remark, '') as remark,
          COALESCE(p.voucher_amount, p.total_cost) as "voucherAmount",
          COALESCE(p.surplus_deficit, 0) as "surplusDeficit",
          p.created_by as "createdBy", p.created_at as "createdAt"
        FROM pos_purchases p
        LEFT JOIN pos_items_master m ON p.item_barcode = m.barcode
        LEFT JOIN pos_suppliers s ON p.supplier_id = s.id
        ${whereSql}
        ORDER BY p.id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN date = ? THEN total_cost ELSE 0 END), 0) as "todayPurchasesTotal",
          COALESCE(SUM(CASE WHEN date >= ? AND date <= ? THEN total_cost ELSE 0 END), 0) as "thisMonthPurchasesTotal",
          COALESCE(SUM(total_cost), 0) as "allTimePurchasesTotal",
          COUNT(CASE WHEN date = ? THEN 1 END) as "todayPurchasesCount",
          COUNT(CASE WHEN date >= ? AND date <= ? THEN 1 END) as "thisMonthPurchasesCount",
          COUNT(id) as "allTimePurchasesCount"
        FROM pos_purchases
      `).bind(todayStr, monthStart, monthEnd, todayStr, monthStart, monthEnd),

      db.prepare(`
        SELECT COALESCE(SUM(
          CASE
            WHEN (current_stock - COALESCE(surplus_stock, 0)) > 0
            THEN (cost_price * (current_stock - COALESCE(surplus_stock, 0)))
            ELSE 0
          END
        ), 0) as "stocksBalanceTotal"
        FROM pos_items_master
        WHERE is_active = 1
      `)
    ]);

    const totalRows = countRes?.results?.[0]?.totalRows || 0;
    const totalPurchasesAmount = parseFloat(countRes?.results?.[0]?.totalPurchasesAmount || 0);
    const kpiStats = kpiRes?.results?.[0] || {};
    const stocksBalanceTotal = parseFloat(stockBalRes?.results?.[0]?.stocksBalanceTotal || 0);

    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows,
      totalPurchasesAmount,
      todayPurchasesTotal: parseFloat(kpiStats.todayPurchasesTotal || 0),
      thisMonthPurchasesTotal: parseFloat(kpiStats.thisMonthPurchasesTotal || 0),
      allTimePurchasesTotal: parseFloat(kpiStats.allTimePurchasesTotal || 0),
      stocksBalanceTotal,
      todayPurchasesCount: Number(kpiStats.todayPurchasesCount || 0),
      thisMonthPurchasesCount: Number(kpiStats.thisMonthPurchasesCount || 0),
      allTimePurchasesCount: Number(kpiStats.allTimePurchasesCount || 0),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load purchases history: " + err.message };
  }
}

export async function savePosPurchase(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || computeAcademicFyClean(entryDate));

    const method = (String(body.method || "Cash").trim() === "Bank") ? "Bank" : "Cash";
    const supplierId = body.supplierId ? parseInt(body.supplierId, 10) : null;
    const supplierName = String(body.supplierName || "").trim();
    const shopName = String(body.shopName || supplierName || "").trim();
    const phoneNo = String(body.phoneNo || "").trim();
    const address = String(body.address || "").trim();
    const ref = String(body.ref || "").trim();
    const remark = String(body.remark || "").trim();

    const rawItems = Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : [{
          barcode: body.barcode || body.item_barcode,
          category: body.category || "Snack",
          itemName: body.itemName || body.item_name,
          qty: body.qty,
          costPrice: body.costPrice || body.cost_price,
          markupPercent: body.markupPercent !== undefined ? body.markupPercent : 8,
          sellingPrice: body.sellingPrice || body.selling_price,
          wholesaleMarkup: body.wholesaleMarkup !== undefined ? body.wholesaleMarkup : 5,
          wholesalePrice: body.wholesalePrice || body.wholesale_price
        }];

    const validItems: any[] = [];
    let calculatedTotal = 0;
    const summaryParts: string[] = [];

    for (const it of rawItems) {
      const barcode = String(it.barcode || "").trim();
      const itemName = String(it.itemName || it.name || "New Item").trim();
      const category = String(it.category || "Snack").trim();
      const qty = safeAmount(it.qty);
      const costPrice = safeAmount(it.costPrice || it.cost);

      if (!barcode || qty <= 0 || costPrice <= 0) continue;

      const markupPercent = Math.max(0, Number(it.markupPercent !== undefined ? it.markupPercent : 8));
      let sellingPrice = safeAmount(it.sellingPrice || it.retailPrice);
      if (sellingPrice <= 0) sellingPrice = calculateSmartPrice(costPrice, markupPercent, 50);

      const wholesaleMarkup = Math.max(0, Number(it.wholesaleMarkup !== undefined ? it.wholesaleMarkup : 5));
      let wholesalePrice = safeAmount(it.wholesalePrice);
      if (wholesalePrice <= 0) wholesalePrice = calculateSmartPrice(costPrice, wholesaleMarkup, 50);

      const totalCost = Math.round(qty * costPrice * 100) / 100;
      calculatedTotal += totalCost;
      summaryParts.push(`${itemName} x ${qty}`);

      validItems.push({
        barcode, itemName, category, qty, costPrice, totalCost,
        markupPercent, sellingPrice, wholesaleMarkup, wholesalePrice
      });
    }

    if (validItems.length === 0) {
      return { success: false, message: "Please provide at least 1 valid item with Barcode, Qty > 0, and Buy Price > 0." };
    }

    calculatedTotal = Math.round(calculatedTotal * 100) / 100;
    const voucherAmount = (body.voucherAmount !== undefined && body.voucherAmount !== "")
      ? safeAmount(body.voucherAmount)
      : calculatedTotal;

    const surplusDeficit = (body.surplusDeficit !== undefined && body.surplusDeficit !== "")
      ? safeSignedAmount(body.surplusDeficit)
      : Math.round((calculatedTotal - voucherAmount) * 100) / 100;

    const rawCore = body.uniqueId ? String(body.uniqueId).trim().replace(/^(PO_|PUR_|PCB_)+/i, "") : generateUniqueId("").replace(/^_/, "");
    const voucherNo = body.voucherNo || await generateVoucherNo(db, "pos_purchases", "PUR", entryDate);

    const existingVoucher = await db.prepare("SELECT id, voucher_no FROM pos_purchases WHERE voucher_no = ? LIMIT 1").bind(voucherNo).first();
    if (existingVoucher && !body.isUpdate) {
      return {
        success: true,
        voucherNo: existingVoucher.voucher_no,
        message: "Purchase voucher already recorded (Duplicate prevented)."
      };
    }

    const batchStatements: any[] = [];

    if (shopName || supplierName) {
      const supKey = shopName || supplierName;
      batchStatements.push(
        db.prepare(`
          INSERT INTO pos_suppliers (supplier_name, contact_person, shop_name, phone_no, address)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (supplier_name) DO UPDATE SET
            contact_person = COALESCE(NULLIF(EXCLUDED.contact_person, ''), pos_suppliers.contact_person),
            shop_name = COALESCE(NULLIF(EXCLUDED.shop_name, ''), pos_suppliers.shop_name),
            phone_no = COALESCE(NULLIF(EXCLUDED.phone_no, ''), pos_suppliers.phone_no),
            address = COALESCE(NULLIF(EXCLUDED.address, ''), pos_suppliers.address)
        `).bind(supKey, supplierName || supKey, shopName || supKey, phoneNo, address)
      );
    }

    for (let i = 0; i < validItems.length; i++) {
      const it = validItems[i];
      const nextPurNo = await allocateAtomicSeq(db, "pos_purchases:no", async () => {
        const lastPurRow = await db.prepare(`SELECT MAX(CAST(no AS INTEGER)) as "maxNo", COUNT(id) as cnt FROM pos_purchases`).first();
        return Math.max(parseInt(lastPurRow?.maxNo || 0, 10), parseInt(lastPurRow?.cnt || 0, 10));
      });
      const linePurchaseNo = `${voucherNo}-${String(i + 1).padStart(2, "0")}`;
      const lineUid = `PUR_${rawCore}_${i + 1}`;

      batchStatements.push(
        db.prepare(`
          INSERT INTO pos_items_master (
            barcode, item_name, category, cost_price, markup_percent, selling_price,
            wholesale_markup, wholesale_price, current_stock, is_active, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
          ON CONFLICT (barcode) DO UPDATE SET
            item_name = COALESCE(NULLIF(EXCLUDED.item_name, ''), pos_items_master.item_name),
            category = COALESCE(NULLIF(EXCLUDED.category, ''), pos_items_master.category),
            cost_price = EXCLUDED.cost_price,
            markup_percent = EXCLUDED.markup_percent,
            selling_price = EXCLUDED.selling_price,
            wholesale_markup = EXCLUDED.wholesale_markup,
            wholesale_price = EXCLUDED.wholesale_price,
            current_stock = pos_items_master.current_stock + EXCLUDED.current_stock,
            is_active = 1,
            updated_at = NOW()
        `).bind(
          it.barcode, it.itemName, it.category, it.costPrice,
          it.markupPercent, it.sellingPrice, it.wholesaleMarkup, it.wholesalePrice, it.qty
        ),

        db.prepare(`
          INSERT INTO pos_purchases (
            no, purchase_no, voucher_no, vr_no, date, item_barcode, category, item_name, method,
            qty, cost_price, total_cost, markup_percent, selling_price, wholesale_markup, wholesale_price,
            supplier_id, supplier_name, shop_name, phone_no, address, ref, ref_no, remark,
            voucher_amount, surplus_deficit, created_by, uniqueid
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          nextPurNo, linePurchaseNo, voucherNo, voucherNo, entryDate, it.barcode, it.category, it.itemName, method,
          it.qty, it.costPrice, it.totalCost, it.markupPercent, it.sellingPrice, it.wholesaleMarkup, it.wholesalePrice,
          supplierId, supplierName, shopName, phoneNo, address, ref, ref, remark,
          voucherAmount, surplusDeficit, session?.name || "Admin", lineUid
        )
      );
    }

    const noPcb = await generateFyNo(db, "pos_cash_book", fy);
    const pcbUid = `PCB_PUR_${rawCore}`;
    const pcbDesc = `[${voucherNo}] ${shopName || supplierName || "Purchase"}: ${summaryParts.join(", ")}`.slice(0, 500);

    batchStatements.push(
      db.prepare(`
        INSERT INTO pos_cash_book (
          no, date, category, description, method, debit, credit, balances,
          ref, surplus_deficit, vr_no, my, fy, created_by, uniqueid
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        noPcb, entryDate, "Purchase", pcbDesc, method, 0, voucherAmount, 0,
        ref || voucherNo, surplusDeficit, voucherNo, my, fy,
        session?.name || "Admin", pcbUid
      )
    );

    await db.batch(batchStatements);
    await recalculateLedgerBalances(db, "pos_cash_book", fy, entryDate, { fromNo: noPcb });

    return {
      success: true,
      voucherNo,
      calculatedTotal,
      voucherAmount,
      surplusDeficit,
      itemsCount: validItems.length,
      message: `Purchase Voucher (${voucherNo}) saved and posted to POS Cash Book.`
    };
  } catch (err: any) {
    return { success: false, message: "Failed to save purchase voucher: " + err.message };
  }
}

export async function updatePosPurchase(db: any, session: any, body: any) {
  try {
    const id = parseInt(body.id, 10);
    const purchaseNo = String(body.purchaseNo || "").trim();
    if (!id && !purchaseNo) return { success: false, message: "Purchase ID or Number is required." };

    const existing = await db.prepare(
      "SELECT id, purchase_no, item_barcode, qty, date FROM pos_purchases WHERE id = ? OR purchase_no = ?"
    ).bind(id || 0, purchaseNo || "").first();
    if (!existing) return { success: false, message: "Purchase record not found." };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const entryDate = getMyanmarDateString(body.date);
    const supplierId = body.supplierId ? parseInt(body.supplierId, 10) : null;
    const newQty = safeAmount(body.qty);
    const newCostPrice = safeAmount(body.costPrice || body.cost_price);
    const markupPercent = Math.max(0, Number(body.markupPercent !== undefined ? body.markupPercent : 8));
    let newSellingPrice = safeAmount(body.sellingPrice || body.selling_price);
    const wholesaleMarkup = Math.max(0, Number(body.wholesaleMarkup !== undefined ? body.wholesaleMarkup : 5));
    let newWholesalePrice = safeAmount(body.wholesalePrice || body.wholesale_price);

    if (newQty <= 0 || newCostPrice <= 0) {
      return { success: false, message: "Qty and Cost Price must be greater than 0." };
    }

    if (newSellingPrice <= 0) newSellingPrice = calculateSmartPrice(newCostPrice, markupPercent, 50);
    if (newWholesalePrice <= 0) newWholesalePrice = calculateSmartPrice(newCostPrice, wholesaleMarkup, 50);

    const totalCost = Math.round(newQty * newCostPrice * 100) / 100;
    const deltaQty = newQty - Number(existing.qty || 0);

    await db.batch([
      db.prepare(`
        UPDATE pos_purchases
        SET date = ?, supplier_id = ?, qty = ?, cost_price = ?, markup_percent = ?,
            selling_price = ?, wholesale_markup = ?, wholesale_price = ?, total_cost = ?, remark = ?
        WHERE id = ?
      `).bind(entryDate, supplierId, newQty, newCostPrice, markupPercent, newSellingPrice, wholesaleMarkup, newWholesalePrice, totalCost, body.remark || "", existing.id),

      db.prepare(`
        UPDATE pos_items_master
        SET current_stock = GREATEST(0, current_stock + ?),
            cost_price = ?,
            markup_percent = ?,
            selling_price = ?,
            wholesale_markup = ?,
            wholesale_price = ?,
            updated_at = NOW()
        WHERE barcode = ?
      `).bind(deltaQty, newCostPrice, markupPercent, newSellingPrice, wholesaleMarkup, newWholesalePrice, existing.item_barcode)
    ]);

    return { success: true, message: "Purchase entry and inventory updated successfully." };
  } catch (err: any) {
    return { success: false, message: "Failed to update purchase entry: " + err.message };
  }
}

export async function deletePosPurchase(db: any, session: any, body: any) {
  try {
    const id = parseInt(body.id, 10);
    const purchaseNo = String(body.purchaseNo || "").trim();
    if (!id && !purchaseNo) return { success: false, message: "Purchase ID or Number is required." };

    const existing = await db.prepare(
      "SELECT id, purchase_no, voucher_no, item_barcode, qty, date FROM pos_purchases WHERE id = ? OR purchase_no = ?"
    ).bind(id || 0, purchaseNo || "").first();
    if (!existing) return { success: false, message: "Purchase record not found." };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const rollbackQty = safeAmount(existing.qty);
    await db.batch([
      db.prepare("DELETE FROM pos_purchases WHERE id = ?").bind(existing.id),
      db.prepare(`
        UPDATE pos_items_master
        SET current_stock = GREATEST(0, current_stock - ?), updated_at = NOW()
        WHERE barcode = ?
      `).bind(rollbackQty, existing.item_barcode)
    ]);

    if (existing.voucher_no) {
      const rem = await db.prepare("SELECT COUNT(id) as cnt FROM pos_purchases WHERE voucher_no = ?").bind(existing.voucher_no).first();
      if (!rem || Number(rem.cnt) === 0) {
        const pcbRow = await db.prepare("SELECT no FROM pos_cash_book WHERE vr_no = ? LIMIT 1").bind(existing.voucher_no).first();
        await db.prepare("DELETE FROM pos_cash_book WHERE vr_no = ?").bind(existing.voucher_no).run();
        const fy = normalizeFyStr(computeAcademicFyClean(existing.date));
        await recalculateLedgerBalances(db, "pos_cash_book", fy, existing.date, pcbRow?.no ? { fromNo: parseInt(pcbRow.no, 10) } : {});
      }
    }

    return { success: true, message: `Purchase entry (${existing.purchase_no}) deleted and stock rolled back.` };
  } catch (err: any) {
    return { success: false, message: "Failed to delete purchase entry: " + err.message };
  }
}

export async function getPosSuppliers(db: any) {
  try {
    const res = await db.prepare(`
      SELECT
        id,
        supplier_name as "supplierName",
        COALESCE(NULLIF(shop_name, ''), supplier_name) as "shopName",
        contact_person as "contactPerson",
        phone_no as "phoneNo",
        address,
        is_active as "isActive"
      FROM pos_suppliers
      WHERE is_active = 1
      ORDER BY supplier_name ASC
    `).all();
    return { success: true, data: res.results || [] };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function savePosSupplier(db: any, _session: any, body: any) {
  try {
    const name = String(body.supplierName || body.shopName || "").trim();
    if (!name) return { success: false, message: "Supplier or Shop Name is required." };

    const shopName = String(body.shopName || name).trim();
    const contactPerson = String(body.contactPerson || body.supplierName || "").trim();
    const phoneNo = String(body.phoneNo || "").trim();
    const address = String(body.address || "").trim();

    await db.prepare(`
      INSERT INTO pos_suppliers (supplier_name, shop_name, contact_person, phone_no, address)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (supplier_name) DO UPDATE SET
        shop_name = EXCLUDED.shop_name,
        contact_person = EXCLUDED.contact_person,
        phone_no = EXCLUDED.phone_no,
        address = EXCLUDED.address
    `).bind(name, shopName, contactPerson, phoneNo, address).run();

    return { success: true, message: "Supplier saved successfully." };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

// ==============================================================================
// 4. WASTAGE & SURPLUS RECORDS
// ==============================================================================

export async function getPosWasteHistory(db: any, body: any) {
  try {
    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const reason = String(body.reason || "").trim();
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();
    const searchVal = String(body.searchVal || "").trim();

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (reason)   { whereClauses.push(`reason = ?`); params.push(reason); }
    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      whereClauses.push(`(waste_no ILIKE ? OR items_summary ILIKE ? OR remark ILIKE ? OR reported_by ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [countRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(total_loss_cost), 0) as "totalLossAmount",
          COALESCE(SUM(total_items_qty), 0) as "totalLossQty"
        FROM pos_waste_records
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          id, waste_no as "wasteNo", date, reason,
          total_loss_cost as "totalLossCost", total_items_qty as "totalItemsQty",
          items_summary as "itemsSummary", items_json as "itemsJson",
          remark, reported_by as "reportedBy", uniqueid as "uniqueId", created_at as "createdAt"
        FROM pos_waste_records
        ${whereSql}
        ORDER BY id DESC LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const stats = countRes?.results?.[0] || {};
    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows: stats.totalRows || 0,
      totalLossAmount: parseFloat(stats.totalLossAmount || 0),
      totalLossQty: parseFloat(stats.totalLossQty || 0),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load wastage history: " + err.message };
  }
}

export async function savePosWasteEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const reason = String(body.reason || "Damaged").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    const remark = String(body.remark || "").trim();

    if (items.length === 0) {
      return { success: false, message: "Please select at least 1 item for wastage entry." };
    }

    let totalLossCost = 0;
    let totalItemsQty = 0;
    const summaryParts: string[] = [];
    const stockDeductions: any[] = [];

    for (const it of items) {
      const bCode = String(it.barcode || "").trim();
      const name = String(it.name || it.itemName || "Item").trim();
      const q = safeAmount(it.qty);
      const cost = safeAmount(it.costPrice || it.cost);

      if (!bCode || q <= 0) continue;

      totalItemsQty += q;
      totalLossCost += (q * cost);
      summaryParts.push(`${name} x ${q}`);
      stockDeductions.push({ barcode: bCode, qty: q, costPrice: cost, name });
    }

    totalLossCost = Math.round(totalLossCost * 100) / 100;
    if (totalItemsQty <= 0) return { success: false, message: "Invalid item quantity." };

    const itemsSummary = summaryParts.join(", ");
    const itemsJson = JSON.stringify(stockDeductions);
    const rawCore = body.uniqueId ? String(body.uniqueId).trim().replace(/^WST_/i, "") : generateUniqueId("").replace(/^_/, "");
    const wasteUniqueId = `WST_${rawCore}`;
    const wasteNo = await generateAtomicDocNo(db, "WST", entryDate, "pos_waste_records", "waste_no", 4);

    const batchStatements: any[] = [
      db.prepare(`
        INSERT INTO pos_waste_records (
          waste_no, date, reason, total_loss_cost, total_items_qty,
          items_summary, items_json, remark, reported_by, uniqueid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(wasteNo, entryDate, reason, totalLossCost, totalItemsQty, itemsSummary, itemsJson, remark, session?.name || "Cashier", wasteUniqueId)
    ];

    for (const sd of stockDeductions) {
      batchStatements.push(
        db.prepare(`
          UPDATE pos_items_master
          SET current_stock = GREATEST(0, current_stock - ?),
              surplus_stock = GREATEST(0, COALESCE(surplus_stock, 0) - ?),
              updated_at = NOW()
          WHERE barcode = ?
        `).bind(sd.qty, sd.qty, sd.barcode)
      );
    }

    await db.batch(batchStatements);
    return {
      success: true,
      wasteNo,
      totalLossCost,
      totalItemsQty,
      message: "Wastage & loss entry recorded successfully."
    };
  } catch (err: any) {
    return { success: false, message: "Failed to save wastage entry: " + err.message };
  }
}

export async function deletePosWasteEntry(db: any, session: any, body: any) {
  try {
    const id = parseInt(body.id, 10);
    const wasteNo = String(body.wasteNo || "").trim();
    if (!id && !wasteNo) return { success: false, message: "Wastage ID or Number is required." };

    const existing = await db.prepare(
      "SELECT id, waste_no, date, items_json FROM pos_waste_records WHERE id = ? OR waste_no = ?"
    ).bind(id || 0, wasteNo || "").first();
    if (!existing) return { success: false, message: "Wastage record not found." };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const batchStatements: any[] = [
      db.prepare("DELETE FROM pos_waste_records WHERE id = ?").bind(existing.id)
    ];

    if (existing.items_json) {
      try {
        const items = JSON.parse(existing.items_json);
        for (const it of items) {
          const q = safeAmount(it.qty);
          if (it.barcode && q > 0) {
            batchStatements.push(
              db.prepare(`
                UPDATE pos_items_master
                SET current_stock = current_stock + ?, updated_at = NOW()
                WHERE barcode = ?
              `).bind(q, it.barcode)
            );
          }
        }
      } catch (jsonErr) { }
    }

    await db.batch(batchStatements);
    return { success: true, message: `Wastage record (${existing.waste_no}) deleted and stock restored.` };
  } catch (err: any) {
    return { success: false, message: "Failed to delete wastage record: " + err.message };
  }
}

export async function getPosSurplusHistory(db: any, body: any) {
  try {
    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const maxLimit = isExport ? 5000 : 100;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || (isExport ? 5000 : 20), 10)));
    const offset = (page - 1) * limit;

    const reason = String(body.reason || "").trim();
    const dateFrom = String(body.dateFrom || "").trim();
    const dateTo = String(body.dateTo || "").trim();
    const searchVal = String(body.searchVal || "").trim();

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (reason)   { whereClauses.push(`reason = ?`); params.push(reason); }
    if (dateFrom) { whereClauses.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { whereClauses.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      whereClauses.push(`(surplus_no ILIKE ? OR items_summary ILIKE ? OR remark ILIKE ? OR reported_by ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const [countRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(total_surplus_value), 0) as "totalSurplusAmount",
          COALESCE(SUM(total_items_qty), 0) as "totalSurplusQty"
        FROM pos_surplus_records
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT
          id, surplus_no as "surplusNo", date, reason,
          total_surplus_value as "totalSurplusValue", total_items_qty as "totalItemsQty",
          items_summary as "itemsSummary", items_json as "itemsJson",
          remark, reported_by as "reportedBy", uniqueid as "uniqueId", created_at as "createdAt"
        FROM pos_surplus_records
        ${whereSql}
        ORDER BY id DESC LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const stats = countRes?.results?.[0] || {};
    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows: stats.totalRows || 0,
      totalSurplusAmount: parseFloat(stats.totalSurplusAmount || 0),
      totalSurplusQty: parseFloat(stats.totalSurplusQty || 0),
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: "Failed to load surplus history: " + err.message };
  }
}

export async function savePosSurplusEntry(db: any, session: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const reason = String(body.reason || "Count Surplus").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    const remark = String(body.remark || "").trim();

    if (items.length === 0) {
      return { success: false, message: "Please select at least 1 item for surplus entry." };
    }

    let totalSurplusValue = 0;
    let totalItemsQty = 0;
    const summaryParts: string[] = [];
    const stockAdditions: any[] = [];

    for (const it of items) {
      const bCode = String(it.barcode || "").trim();
      const name = String(it.name || it.itemName || "Item").trim();
      const q = safeAmount(it.qty);
      const cost = safeAmount(it.costPrice || it.cost);

      if (!bCode || q <= 0) continue;

      totalItemsQty += q;
      totalSurplusValue += (q * cost);
      summaryParts.push(`${name} x ${q}`);
      stockAdditions.push({ barcode: bCode, qty: q, costPrice: cost, name });
    }

    totalSurplusValue = Math.round(totalSurplusValue * 100) / 100;
    if (totalItemsQty <= 0) return { success: false, message: "Invalid item quantity." };

    const itemsSummary = summaryParts.join(", ");
    const itemsJson = JSON.stringify(stockAdditions);
    const rawCore = body.uniqueId ? String(body.uniqueId).trim().replace(/^SUR_/i, "") : generateUniqueId("").replace(/^_/, "");
    const surplusUniqueId = `SUR_${rawCore}`;
    const surplusNo = await generateAtomicDocNo(db, "SUR", entryDate, "pos_surplus_records", "surplus_no", 4);

    const batchStatements: any[] = [
      db.prepare(`
        INSERT INTO pos_surplus_records (
          surplus_no, date, reason, total_surplus_value, total_items_qty,
          items_summary, items_json, remark, reported_by, uniqueid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(surplusNo, entryDate, reason, totalSurplusValue, totalItemsQty, itemsSummary, itemsJson, remark, session?.name || "Cashier", surplusUniqueId)
    ];

    for (const sa of stockAdditions) {
      batchStatements.push(
        db.prepare(`
          UPDATE pos_items_master
          SET current_stock = current_stock + ?,
              surplus_stock = COALESCE(surplus_stock, 0) + ?,
              updated_at = NOW()
          WHERE barcode = ?
        `).bind(sa.qty, sa.qty, sa.barcode)
      );
    }

    await db.batch(batchStatements);
    return {
      success: true,
      surplusNo,
      totalSurplusValue,
      totalItemsQty,
      message: "Stock surplus recorded and inventory updated."
    };
  } catch (err: any) {
    return { success: false, message: "Failed to save surplus entry: " + err.message };
  }
}

export async function deletePosSurplusEntry(db: any, session: any, body: any) {
  try {
    const id = parseInt(body.id, 10);
    const surplusNo = String(body.surplusNo || "").trim();
    if (!id && !surplusNo) return { success: false, message: "Surplus ID or Number is required." };

    const existing = await db.prepare(
      "SELECT id, surplus_no, date, items_json FROM pos_surplus_records WHERE id = ? OR surplus_no = ?"
    ).bind(id || 0, surplusNo || "").first();
    if (!existing) return { success: false, message: "Surplus record not found." };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const batchStatements: any[] = [
      db.prepare("DELETE FROM pos_surplus_records WHERE id = ?").bind(existing.id)
    ];

    if (existing.items_json) {
      try {
        const items = JSON.parse(existing.items_json);
        for (const it of items) {
          const q = safeAmount(it.qty);
          if (it.barcode && q > 0) {
            batchStatements.push(
              db.prepare(`
                UPDATE pos_items_master
                SET current_stock = GREATEST(0, current_stock - ?),
                    surplus_stock = GREATEST(0, COALESCE(surplus_stock, 0) - ?),
                    updated_at = NOW()
                WHERE barcode = ?
              `).bind(q, q, it.barcode)
            );
          }
        }
      } catch (jsonErr) { }
    }

    await db.batch(batchStatements);
    return { success: true, message: `Surplus record (${existing.surplus_no}) deleted and stock rolled back.` };
  } catch (err: any) {
    return { success: false, message: "Failed to delete surplus record: " + err.message };
  }
}
