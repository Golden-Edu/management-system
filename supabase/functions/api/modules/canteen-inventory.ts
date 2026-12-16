// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CANTEEN INVENTORY, PURCHASES, WASTE & SURPLUS ENGINE (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/modules/canteen-inventory.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  parseAccountingNum,
  generateUniqueId,
  generateVoucherNo,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";

class CanteenInventoryBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanteenInventoryBusinessError";
  }
}

function safeNum(val: any, fallback = 0): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : fallback;
}

export async function getPosItems(db: any, body: any = {}) {
  try {
    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport ? 5000 : Math.min(500, Math.max(1, parseInt(body.limit || 50, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const category = String(body.category || "ALL").trim();

    const where: string[] = [];
    const params: any[] = [];

    if (category && category.toUpperCase() !== "ALL") {
      where.push(`category = ?`);
      params.push(category);
    }
    if (searchVal) {
      where.push(`(barcode ILIKE ? OR item_name ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT * FROM pos_items_master
        ${whereSql}
        ORDER BY item_name ASC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_items_master ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT
          COUNT(id) as total_items,
          COALESCE(SUM(current_stock * cost_price), 0) as total_stock_value,
          COALESCE(SUM(CASE WHEN current_stock <= 5 THEN 1 ELSE 0 END), 0) as low_stock_count
        FROM pos_items_master
      `).first()
    ]);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      id: r.id,
      barcode: r.barcode,
      itemName: r.item_name,
      category: r.category || "Snack",
      costPrice: parseFloat(r.cost_price || 0),
      markupPercent: parseFloat(r.markup_percent || 0),
      sellingPrice: parseFloat(r.selling_price || 0),
      currentStock: parseFloat(r.current_stock || 0),
      surplusStock: parseFloat(r.surplus_stock || 0),
      isActive: Number(r.is_active) === 1,
      updatedAt: r.updated_at || r.created_at || ""
    }));

    return {
      success: true,
      data: formatted,
      totalRows: parseInt(countRes?.c || formatted.length, 10),
      page,
      limit,
      stats: {
        totalItems: parseInt(statsRes?.total_items || 0, 10),
        totalStockValue: Math.round(parseFloat(statsRes?.total_stock_value || 0) * 100) / 100,
        lowStockCount: parseInt(statsRes?.low_stock_count || 0, 10)
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function savePosItem(db: any, _session: any, body: any = {}) {
  try {
    const barcode = String(body.barcode || "").trim();
    const itemName = String(body.itemName || body.item_name || "").trim();

    if (!barcode || !itemName) {
      return { success: false, message: "Barcode နှင့် ပစ္စည်းအမည် အပြည့်အစုံ ဖြည့်သွင်းပါ။" };
    }

    const category = String(body.category || "Snack").trim();
    const costPrice = Math.max(0, safeNum(body.costPrice));
    const markupPercent = Math.max(0, safeNum(body.markupPercent, 8));
    let sellingPrice = Math.max(0, safeNum(body.sellingPrice));

    if (sellingPrice <= 0 && costPrice > 0) {
      sellingPrice = Math.round(costPrice * (1 + markupPercent / 100));
    }

    const currentStock = Math.max(0, safeNum(body.currentStock, 0));
    const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : 1;

    await db.prepare(`
      INSERT INTO pos_items_master (
        barcode, item_name, category, cost_price, markup_percent,
        selling_price, current_stock, is_active, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
      ON CONFLICT (barcode) DO UPDATE SET
        item_name = EXCLUDED.item_name,
        category = EXCLUDED.category,
        cost_price = EXCLUDED.cost_price,
        markup_percent = EXCLUDED.markup_percent,
        selling_price = EXCLUDED.selling_price,
        current_stock = EXCLUDED.current_stock,
        is_active = EXCLUDED.is_active,
        updated_at = NOW()
    `).bind(
      barcode, itemName, category, costPrice, markupPercent,
      sellingPrice, currentStock, isActive
    ).run();

    return {
      success: true,
      barcode,
      message: `ပစ္စည်း [${itemName}] အား အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updatePosItemQuick(db: any, _session: any, body: any = {}) {
  try {
    const barcode = String(body.barcode || "").trim();
    if (!barcode) return { success: false, message: "Barcode မပါဝင်ပါ။" };

    const updates: string[] = [];
    const params: any[] = [];

    if (body.sellingPrice !== undefined) {
      updates.push(`selling_price = ?`);
      params.push(Math.max(0, safeNum(body.sellingPrice)));
    }
    if (body.costPrice !== undefined) {
      updates.push(`cost_price = ?`);
      params.push(Math.max(0, safeNum(body.costPrice)));
    }
    if (body.currentStock !== undefined) {
      updates.push(`current_stock = ?`);
      params.push(Math.max(0, safeNum(body.currentStock)));
    }
    if (body.isActive !== undefined) {
      updates.push(`is_active = ?`);
      params.push(body.isActive ? 1 : 0);
    }

    if (updates.length === 0) return { success: false, message: "ပြင်ဆင်ရန် အချက်အလက် မရှိပါ။" };

    updates.push(`updated_at = NOW()`);
    params.push(barcode);

    await db.prepare(`
      UPDATE pos_items_master SET ${updates.join(", ")} WHERE barcode = ?
    `).bind(...params).run();

    return { success: true, message: "ပစ္စည်းအချက်အလက်အား အမြန်ပြင်ဆင်ပြီးပါပြီ။" };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getPosStockInventory(db: any, body: any = {}) {
  return getPosItems(db, { ...body, limit: 1000 });
}

export async function savePosPurchase(db: any, session: any, body: any = {}) {
  try {
    const purchaseDate = getMyanmarDateString(body.purchaseDate || body.date);
    const barcode = String(body.barcode || "").trim();
    const qty = Math.max(1, parseInt(body.qty, 10) || 1);
    const unitCost = Math.max(0, safeNum(body.unitCost || body.costPrice));

    if (!barcode || unitCost <= 0) {
      return { success: false, message: "Barcode နှင့် ဝယ်ယူသည့်ဈေးနှုန်း အပြည့်အစုံ ထည့်သွင်းပါ။" };
    }

    const totalAmount = Math.round(unitCost * qty * 100) / 100;
    const supplierId = parseInt(body.supplierId, 10) || null;
    const supplierName = String(body.supplierName || "Direct / Local").trim();
    const paymentStatus = String(body.paymentStatus || "Paid").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("PUR");

    const sql = getSqlClient();
    const result = await sql.begin(async (tx: any) => {
      // 1. Lock item and recalculate cost
      const itemRows = await tx`
        SELECT barcode, item_name, cost_price, markup_percent, selling_price, current_stock
        FROM pos_items_master
        WHERE barcode = ${barcode}
        FOR UPDATE
      `;
      const item = itemRows[0];
      if (!item) {
        throw new CanteenInventoryBusinessError(`ပစ္စည်း Barcode (${barcode}) အား Master စာရင်းထဲတွင် ရှာမတွေ့ပါ။`);
      }

      const curStock = parseFloat(item.current_stock || 0);
      const oldCost = parseFloat(item.cost_price || 0);
      const newTotalStock = curStock + qty;

      // Weighted average cost formula
      const weightedCost = newTotalStock > 0
        ? Math.round(((curStock * oldCost) + (qty * unitCost)) / newTotalStock)
        : unitCost;

      const markup = parseFloat(item.markup_percent || 8);
      const autoSellingPrice = Math.round(weightedCost * (1 + markup / 100));

      // 2. Generate sequential purchase number
      const purchaseNo = body.purchaseNo || await generateVoucherNo(db, "pos_purchases", "PUR", purchaseDate);
      const createdByName = session?.name || "Admin";

      // 3. Insert purchase record
      await tx`
        INSERT INTO pos_purchases (
          purchase_no, purchase_date, supplier_id, supplier_name,
          barcode, item_name, qty, unit_cost, total_amount,
          payment_status, created_by, uniqueid
        ) VALUES (
          ${purchaseNo}, ${purchaseDate}, ${supplierId}, ${supplierName},
          ${barcode}, ${item.item_name}, ${qty}, ${unitCost}, ${totalAmount},
          ${paymentStatus}, ${createdByName}, ${uniqueId}
        )
      `;

      // 4. Update item inventory stock & prices
      await tx`
        UPDATE pos_items_master
        SET current_stock = current_stock + ${qty},
            cost_price = ${weightedCost},
            selling_price = GREATEST(selling_price, ${autoSellingPrice}),
            updated_at = NOW()
        WHERE barcode = ${barcode}
      `;

      return { purchaseNo, itemName: item.item_name, newStock: newTotalStock };
    });

    return {
      success: true,
      purchaseNo: result.purchaseNo,
      uniqueId,
      message: `[${result.itemName}] အဝယ်စာရင်း သွင်းပြီးပါပြီ။ (လက်ကျန်စတော့: ${result.newStock})`
    };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function updatePosPurchase(db: any, session: any, body: any = {}) {
  try {
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Purchase Unique ID လိုအပ်ပါသည်။" };

    const newQty = Math.max(1, parseInt(body.qty, 10) || 1);
    const newUnitCost = Math.max(0, safeNum(body.unitCost));
    const newTotal = Math.round(newQty * newUnitCost * 100) / 100;

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      const pRows = await tx`
        SELECT * FROM pos_purchases WHERE uniqueid = ${uniqueId} FOR UPDATE
      `;
      const oldPur = pRows[0];
      if (!oldPur) throw new CanteenInventoryBusinessError("ပြင်ဆင်မည့် အဝယ်စာရင်း ရှာမတွေ့ပါ။");

      const deltaQty = newQty - parseFloat(oldPur.qty || 0);
      const barcode = oldPur.barcode;

      const itemRows = await tx`
        SELECT barcode, current_stock FROM pos_items_master WHERE barcode = ${barcode} FOR UPDATE
      `;
      const it = itemRows[0];
      if (it && deltaQty < 0) {
        const curStock = parseFloat(it.current_stock || 0);
        if (curStock + deltaQty < 0) {
          throw new CanteenInventoryBusinessError(
            `အဝယ်အရေအတွက် လျှော့၍ မရပါ! ပစ္စည်းများကို ရောင်းချပြီးဖြစ်သဖြင့် လက်ကျန်စတော့ အနုတ် ဖြစ်သွားပါမည်။`
          );
        }
      }

      await tx`
        UPDATE pos_purchases
        SET qty = ${newQty}, unit_cost = ${newUnitCost}, total_amount = ${newTotal},
            supplier_name = ${body.supplierName || oldPur.supplier_name},
            payment_status = ${body.paymentStatus || oldPur.payment_status}
        WHERE uniqueid = ${uniqueId}
      `;

      if (it && deltaQty !== 0) {
        await tx`
          UPDATE pos_items_master
          SET current_stock = GREATEST(0, (current_stock + ${deltaQty})),
              updated_at = NOW()
          WHERE barcode = ${barcode}
        `;
      }
    });

    return { success: true, message: "အဝယ်စာရင်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။" };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deletePosPurchase(db: any, session: any, body: any = {}) {
  try {
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Purchase Unique ID လိုအပ်ပါသည်။" };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      const pRows = await tx`
        SELECT * FROM pos_purchases WHERE uniqueid = ${uniqueId} FOR UPDATE
      `;
      const pur = pRows[0];
      if (!pur) throw new CanteenInventoryBusinessError("ဖျက်သိမ်းမည့် အဝယ်စာရင်း ရှာမတွေ့ပါ။");

      const policy = verifyRecordMutationPolicy(session, pur.purchase_date);
      if (!policy.allowed) throw new CanteenInventoryBusinessError(policy.message);

      const barcode = pur.barcode;
      const qty = parseFloat(pur.qty || 0);

      const itemRows = await tx`
        SELECT barcode, current_stock FROM pos_items_master WHERE barcode = ${barcode} FOR UPDATE
      `;
      const it = itemRows[0];
      if (it) {
        const curStock = parseFloat(it.current_stock || 0);
        if (curStock < qty) {
          throw new CanteenInventoryBusinessError(
            `ဖျက်သိမ်းခွင့် မရှိပါ! ဤအဝယ်စာရင်းထဲမှ ပစ္စည်း (${qty - curStock}) ခုအား ရောင်းချပြီးဖြစ်သဖြင့် စတော့မလုံလောက်ပါ။`
          );
        }

        await tx`
          UPDATE pos_items_master
          SET current_stock = GREATEST(0, (current_stock - ${qty})),
              updated_at = NOW()
          WHERE barcode = ${barcode}
        `;
      }

      await tx`DELETE FROM pos_purchases WHERE uniqueid = ${uniqueId}`;
    });

    return { success: true, message: "အဝယ်စာရင်းအား ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function getPosPurchasesHistory(db: any, body: any = {}) {
  try {
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const date = body.date ? getMyanmarDateString(body.date) : "";

    const where: string[] = [];
    const params: any[] = [];

    if (date) { where.push(`purchase_date = ?`); params.push(date); }
    if (searchVal) {
      where.push(`(purchase_no ILIKE ? OR item_name ILIKE ? OR barcode ILIKE ? OR supplier_name ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

    const [rowsRes, countRes] = await Promise.all([
      db.prepare(`
        SELECT * FROM pos_purchases
        ${whereSql}
        ORDER BY purchase_date DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_purchases ${whereSql}`).bind(...params).first()
    ]);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      ...r,
      purchaseNo: r.purchase_no,
      purchaseDate: r.purchase_date,
      supplierName: r.supplier_name,
      itemName: r.item_name,
      qty: parseFloat(r.qty || 0),
      unitCost: parseFloat(r.unit_cost || 0),
      totalAmount: parseFloat(r.total_amount || 0),
      paymentStatus: r.payment_status,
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

export async function savePosWasteEntry(db: any, session: any, body: any = {}) {
  try {
    const wasteDate = getMyanmarDateString(body.date);
    const barcode = String(body.barcode || "").trim();
    const qty = Math.max(1, parseInt(body.qty, 10) || 1);
    const reason = String(body.reason || "Expired / Damaged").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("WST");

    const sql = getSqlClient();
    const result = await sql.begin(async (tx: any) => {
      const itemRows = await tx`
        SELECT barcode, item_name, cost_price, current_stock
        FROM pos_items_master WHERE barcode = ${barcode} FOR UPDATE
      `;
      const item = itemRows[0];
      if (!item) throw new CanteenInventoryBusinessError("ပစ္စည်း ရှာမတွေ့ပါ။");

      const curStock = parseFloat(item.current_stock || 0);
      if (curStock < qty) {
        throw new CanteenInventoryBusinessError(
          `အပျက်စာရင်း သွင်း၍မရပါ! လက်ကျန်စတော့မှာ (${curStock}) သာ ရှိသဖြင့် (${qty}) အား အပျက်ပြ၍ မရပါ။`
        );
      }

      const costPrice = parseFloat(item.cost_price || 0);
      const totalCost = Math.round(costPrice * qty * 100) / 100;
      const wasteNo = body.wasteNo || await generateVoucherNo(db, "pos_waste_records", "WST", wasteDate);
      const createdByName = session?.name || "Admin";

      await tx`
        INSERT INTO pos_waste_records (
          waste_no, date, barcode, item_name, qty, cost_price,
          total_cost, reason, created_by, uniqueid
        ) VALUES (
          ${wasteNo}, ${wasteDate}, ${barcode}, ${item.item_name},
          ${qty}, ${costPrice}, ${totalCost}, ${reason},
          ${createdByName}, ${uniqueId}
        )
      `;

      await tx`
        UPDATE pos_items_master
        SET current_stock = GREATEST(0, (current_stock - ${qty})),
            updated_at = NOW()
        WHERE barcode = ${barcode}
      `;

      return { wasteNo, itemName: item.item_name };
    });

    return {
      success: true,
      wasteNo: result.wasteNo,
      uniqueId,
      message: `[${result.itemName}] အပျက်စာရင်း မှတ်တမ်းတင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deletePosWasteEntry(db: any, session: any, body: any = {}) {
  try {
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Waste Unique ID လိုအပ်ပါသည်။" };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      const wRows = await tx`SELECT * FROM pos_waste_records WHERE uniqueid = ${uniqueId} FOR UPDATE`;
      const w = wRows[0];
      if (!w) throw new CanteenInventoryBusinessError("ဖျက်မည့် အပျက်စာရင်း ရှာမတွေ့ပါ။");

      const policy = verifyRecordMutationPolicy(session, w.date);
      if (!policy.allowed) throw new CanteenInventoryBusinessError(policy.message);

      const qty = parseFloat(w.qty || 0);
      await tx`
        UPDATE pos_items_master
        SET current_stock = current_stock + ${qty},
            updated_at = NOW()
        WHERE barcode = ${w.barcode}
      `;

      await tx`DELETE FROM pos_waste_records WHERE uniqueid = ${uniqueId}`;
    });

    return { success: true, message: "အပျက်စာရင်းအား ဖျက်သိမ်းပြီး စတော့ ပြန်လည်ဖြည့်သွင်းပြီးပါပြီ။" };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function getPosWasteHistory(db: any, body: any = {}) {
  try {
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const [rowsRes, countRes] = await Promise.all([
      db.prepare(`
        SELECT * FROM pos_waste_records ORDER BY date DESC, id DESC LIMIT ? OFFSET ?
      `).bind(limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_waste_records`).first()
    ]);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      ...r,
      wasteNo: r.waste_no,
      itemName: r.item_name,
      qty: parseFloat(r.qty || 0),
      costPrice: parseFloat(r.cost_price || 0),
      totalCost: parseFloat(r.total_cost || 0),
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

export async function savePosSurplusEntry(db: any, session: any, body: any = {}) {
  try {
    const surplusDate = getMyanmarDateString(body.date);
    const barcode = String(body.barcode || "").trim();
    const qty = Math.max(1, parseInt(body.qty, 10) || 1);
    const reason = String(body.reason || "Physical Audit Surplus").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("SUR");

    const sql = getSqlClient();
    const result = await sql.begin(async (tx: any) => {
      const itemRows = await tx`
        SELECT barcode, item_name, cost_price, current_stock
        FROM pos_items_master WHERE barcode = ${barcode} FOR UPDATE
      `;
      const item = itemRows[0];
      if (!item) throw new CanteenInventoryBusinessError("ပစ္စည်း ရှာမတွေ့ပါ။");

      const costPrice = parseFloat(item.cost_price || 0);
      const totalCost = Math.round(costPrice * qty * 100) / 100;
      const surplusNo = body.surplusNo || await generateVoucherNo(db, "pos_surplus_records", "SUR", surplusDate);
      const createdByName = session?.name || "Admin";

      await tx`
        INSERT INTO pos_surplus_records (
          surplus_no, date, barcode, item_name, qty, cost_price,
          total_cost, reason, created_by, uniqueid
        ) VALUES (
          ${surplusNo}, ${surplusDate}, ${barcode}, ${item.item_name},
          ${qty}, ${costPrice}, ${totalCost}, ${reason},
          ${createdByName}, ${uniqueId}
        )
      `;

      await tx`
        UPDATE pos_items_master
        SET current_stock = current_stock + ${qty},
            updated_at = NOW()
        WHERE barcode = ${barcode}
      `;

      return { surplusNo, itemName: item.item_name };
    });

    return {
      success: true,
      surplusNo: result.surplusNo,
      uniqueId,
      message: `[${result.itemName}] အပိုစာရင်း မှတ်တမ်းတင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function deletePosSurplusEntry(db: any, session: any, body: any = {}) {
  try {
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Surplus Unique ID လိုအပ်ပါသည်။" };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      const sRows = await tx`SELECT * FROM pos_surplus_records WHERE uniqueid = ${uniqueId} FOR UPDATE`;
      const s = sRows[0];
      if (!s) throw new CanteenInventoryBusinessError("ဖျက်မည့် အပိုစာရင်း ရှာမတွေ့ပါ။");

      const policy = verifyRecordMutationPolicy(session, s.date);
      if (!policy.allowed) throw new CanteenInventoryBusinessError(policy.message);

      const qty = parseFloat(s.qty || 0);
      const itemRows = await tx`
        SELECT current_stock FROM pos_items_master WHERE barcode = ${s.barcode} FOR UPDATE
      `;
      const it = itemRows[0];
      if (it && parseFloat(it.current_stock || 0) < qty) {
        throw new CanteenInventoryBusinessError("ဖျက်သိမ်းခွင့် မရှိပါ! ဤအပိုစာရင်းထဲမှ ပစ္စည်းများ အသုံးပြုထားသဖြင့် လက်ကျန်မလုံလောက်ပါ။");
      }

      await tx`
        UPDATE pos_items_master
        SET current_stock = GREATEST(0, (current_stock - ${qty})),
            updated_at = NOW()
        WHERE barcode = ${s.barcode}
      `;

      await tx`DELETE FROM pos_surplus_records WHERE uniqueid = ${uniqueId}`;
    });

    return { success: true, message: "အပိုစာရင်းအား ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    if (err?.name === "CanteenInventoryBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function getPosSurplusHistory(db: any, body: any = {}) {
  try {
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const [rowsRes, countRes] = await Promise.all([
      db.prepare(`
        SELECT * FROM pos_surplus_records ORDER BY date DESC, id DESC LIMIT ? OFFSET ?
      `).bind(limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM pos_surplus_records`).first()
    ]);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      ...r,
      surplusNo: r.surplus_no,
      itemName: r.item_name,
      qty: parseFloat(r.qty || 0),
      costPrice: parseFloat(r.cost_price || 0),
      totalCost: parseFloat(r.total_cost || 0),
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

export async function getPosSuppliers(db: any) {
  try {
    const rowsRes = await db.prepare(
      `SELECT * FROM pos_suppliers ORDER BY supplier_name ASC`
    ).all();
    return {
      success: true,
      data: (rowsRes.results || []).map((r: any) => ({
        id: r.id,
        supplierName: r.supplier_name,
        contactPerson: r.contact_person || "-",
        phone: r.phone || "-",
        address: r.address || "-",
        isActive: Number(r.is_active) === 1
      }))
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function savePosSupplier(db: any, _session: any, body: any = {}) {
  try {
    const supplierName = String(body.supplierName || body.name || "").trim();
    if (!supplierName) return { success: false, message: "ကုန်သည်အမည် ထည့်သွင်းပါ။" };

    const contactPerson = String(body.contactPerson || "").trim();
    const phone = String(body.phone || "").trim();
    const address = String(body.address || "").trim();
    const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : 1;

    await db.prepare(`
      INSERT INTO pos_suppliers (supplier_name, contact_person, phone, address, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, NOW())
    `).bind(supplierName, contactPerson, phone, address, isActive).run();

    return { success: true, message: `ကုန်သည် [${supplierName}] အား မှတ်တမ်းတင်ပြီးပါပြီ။` };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getPosSettings(db: any) {
  try {
    const rowsRes = await db.prepare(`SELECT * FROM pos_settings`).all();
    const settings: Record<string, any> = {};
    (rowsRes.results || []).forEach((r: any) => {
      settings[r.setting_key] = r.setting_value;
    });

    return {
      success: true,
      data: {
        dailySpendingCap: parseFloat(settings.daily_spending_cap || 10000),
        defaultMarkupPercent: parseFloat(settings.default_markup_percent || 8),
        lowStockThreshold: parseInt(settings.low_stock_threshold || 5, 10),
        autoPrintReceipt: settings.auto_print_receipt === "true" || settings.auto_print_receipt === "1"
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updatePosSettings(db: any, _session: any, body: any = {}) {
  try {
    const stmts: any[] = [];
    if (body.dailySpendingCap !== undefined) {
      stmts.push(
        db.prepare(`
          INSERT INTO pos_settings (setting_key, setting_value, updated_at)
          VALUES ('daily_spending_cap', ?, NOW())
          ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()
        `).bind(String(safeNum(body.dailySpendingCap, 10000)))
      );
    }
    if (body.defaultMarkupPercent !== undefined) {
      stmts.push(
        db.prepare(`
          INSERT INTO pos_settings (setting_key, setting_value, updated_at)
          VALUES ('default_markup_percent', ?, NOW())
          ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()
        `).bind(String(safeNum(body.defaultMarkupPercent, 8)))
      );
    }
    if (body.lowStockThreshold !== undefined) {
      stmts.push(
        db.prepare(`
          INSERT INTO pos_settings (setting_key, setting_value, updated_at)
          VALUES ('low_stock_threshold', ?, NOW())
          ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()
        `).bind(String(parseInt(body.lowStockThreshold, 10) || 5))
      );
    }

    if (stmts.length > 0) await db.batch(stmts);
    return { success: true, message: "POS စနစ်ဆက်တင်များကို သိမ်းဆည်းပြီးပါပြီ။" };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCanteenDashboardMetrics(db: any, body: any = {}) {
  try {
    const todayStr = getMyanmarDateString();
    const currentFy = getCurrentAcademicYear();

    const [salesRow, purchasesRow, stockRow, lowStockRow] = await Promise.all([
      db.prepare(`
        SELECT
          COALESCE(SUM(total_amount), 0) as total_sales,
          COALESCE(SUM(total_cost), 0) as total_cogs,
          COUNT(id) as order_count
        FROM pos_sales_orders
        WHERE date = ?
      `).bind(todayStr).first(),
      db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as today_purchases
        FROM pos_purchases
        WHERE purchase_date = ?
      `).bind(todayStr).first(),
      db.prepare(`
        SELECT COALESCE(SUM(current_stock * cost_price), 0) as total_stock_value,
               COUNT(id) as total_skus
        FROM pos_items_master
        WHERE is_active = 1
      `).first(),
      db.prepare(`
        SELECT COUNT(id) as low_count
        FROM pos_items_master
        WHERE is_active = 1 AND current_stock <= 5
      `).first()
    ]);

    const todaySales = parseFloat(salesRow?.total_sales || 0);
    const todayCogs = parseFloat(salesRow?.total_cogs || 0);
    const todayGrossProfit = Math.round((todaySales - todayCogs) * 100) / 100;

    return {
      success: true,
      data: {
        todaySales,
        todayGrossProfit,
        todayOrders: parseInt(salesRow?.order_count || 0, 10),
        todayPurchases: parseFloat(purchasesRow?.today_purchases || 0),
        totalStockValue: Math.round(parseFloat(stockRow?.total_stock_value || 0) * 100) / 100,
        totalSkus: parseInt(stockRow?.total_skus || 0, 10),
        lowStockItems: parseInt(lowStockRow?.low_count || 0, 10)
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getPosStudentsSnapshot(db: any) {
  try {
    const currentFy = getCurrentAcademicYear();
    const rowsRes = await db.prepare(`
      SELECT s.student_id, s.fyid, s.name, s.class, s.nfc_tag_id,
             COALESCE(swb.net_balance, 0) as current_balance
      FROM student s
      LEFT JOIN student_wallet_balances swb ON swb.student_id = s.student_id AND swb.fy = ?
      WHERE s.status = 'Active' OR s.status IS NULL
      ORDER BY s.student_id ASC
    `).bind(currentFy).all();

    const formatted = (rowsRes.results || []).map((r: any) => ({
      studentId: parseInt(r.student_id, 10),
      id: parseInt(r.student_id, 10),
      fyid: r.fyid || "",
      name: r.name || "",
      studentClass: r.class || "-",
      nfcTagId: r.nfc_tag_id || "",
      currentBalance: parseFloat(r.current_balance || 0),
      todaySpent: 0
    }));

    return { success: true, data: formatted };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
