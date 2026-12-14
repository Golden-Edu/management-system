// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - UNIFORM INVENTORY & PROMOTION RATE MATRIX (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/directory-catalog.ts
 */

import {
  normalizeFyClean,
  parseAccountingNum,
  generateUniqueId,
  generateFyNo,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";

// ==============================================================================
// 1. UNIFORM INVENTORY LEDGER (`uniform_ledger`)
// ==============================================================================

export async function getUniformData(db: any, body: any) {
  try {
    const search = String(body.searchVal || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";
    const forDropdown = body.forDropdown === true || body.forDropdown === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : (forDropdown ? 1000 : 200);
    const defaultLimit = (isExport || forDropdown) ? 1000 : 20;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || defaultLimit, 10) || defaultLimit));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (search) {
      whereClauses.push(`(product_id ILIKE ? OR product_name ILIKE ? OR type ILIKE ? OR size ILIKE ?)`);
      const p = `%${search}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const selectCols = `id, no, product_id, product_name, type, size, opening_stock, unit_price, total_amount, selling_price, profit_amount, selling_unit, current_qty, total_stock_value, uniqueid`;

    const [statsRes, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as count,
          COALESCE(SUM(selling_unit), 0) as "sellingUnit",
          COALESCE(SUM(current_qty), 0) as "currentQty",
          COALESCE(SUM(total_stock_value), 0) as "totalStockValue"
        FROM uniform_ledger
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT ${selectCols}
        FROM uniform_ledger
        ${whereSql}
        ORDER BY id ASC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const statsRow = statsRes?.results?.[0] || {};
    const totalRows = parseInt(statsRow.count || 0, 10);

    return {
      success: true,
      data: rowsRes?.results || [],
      totalRows,
      page,
      limit,
      stats: {
        sellingUnit: parseFloat(statsRow.sellingUnit || 0),
        currentQty: parseFloat(statsRow.currentQty || 0),
        totalStockValue: parseFloat(statsRow.totalStockValue || 0),
        totalProduct: totalRows
      }
    };
  } catch (err: any) {
    console.error("Error in getUniformData:", err);
    return { success: false, message: "ယူနီဖောင်း စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function saveUniformEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid || generateUniqueId("UNI");
    const createdBy = userSession?.name || userSession?.username || body.createdBy || "Admin";

    const maxNoRow = await db.prepare("SELECT MAX(no) as max_no FROM uniform_ledger").first();
    const currentMax = maxNoRow && maxNoRow.max_no ? parseInt(maxNoRow.max_no, 10) : 0;
    const nextNo = currentMax + 1;

    const openingStock = parseAccountingNum(body.openingStock ?? body.opening_stock);
    const unitPrice = parseAccountingNum(body.unitPrice ?? body.unit_price);
    const sellingPrice = parseAccountingNum(body.sellingPrice ?? body.selling_price);
    const sellingUnit = parseAccountingNum(body.sellingUnit ?? body.selling_unit);

    const totalAmount = Math.round(openingStock * unitPrice * 100) / 100;
    const profitAmount = Math.round((sellingPrice - unitPrice) * 100) / 100;
    const currentQty = Math.max(0, openingStock - sellingUnit);
    const totalStockValue = Math.round(currentQty * unitPrice * 100) / 100;

    const rawPid = body.productId || body.product_id;
    const productIdVal = rawPid ? String(rawPid).trim() : `PID ${String(nextNo).padStart(3, "0")}`;

    await db.prepare(`
      INSERT INTO uniform_ledger (
        no, product_id, product_name, type, size, opening_stock, unit_price,
        total_amount, selling_price, profit_amount, selling_unit, current_qty,
        total_stock_value, created_by, created_at, uniqueid
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
      ON CONFLICT (uniqueid) DO UPDATE SET
        product_name = EXCLUDED.product_name, type = EXCLUDED.type, size = EXCLUDED.size,
        opening_stock = EXCLUDED.opening_stock, unit_price = EXCLUDED.unit_price,
        total_amount = EXCLUDED.total_amount, selling_price = EXCLUDED.selling_price,
        profit_amount = EXCLUDED.profit_amount, selling_unit = EXCLUDED.selling_unit,
        current_qty = EXCLUDED.current_qty, total_stock_value = EXCLUDED.total_stock_value
    `).bind(
      nextNo, productIdVal, body.productName || body.product_name || "",
      body.type || "", body.size || "", openingStock, unitPrice,
      totalAmount, sellingPrice, profitAmount, sellingUnit, currentQty,
      totalStockValue, createdBy, uniqueid
    ).run();

    return {
      success: true,
      message: "ယူနီဖောင်း ကုန်ပစ္စည်း အသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      uniqueId: uniqueid,
      productId: productIdVal
    };
  } catch (err: any) {
    console.error("Error in saveUniformEntry:", err);
    return { success: false, message: "ကုန်ပစ္စည်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function updateUniformEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    const rowId = body.id;

    if (!uniqueid && !rowId) {
      return { success: false, message: "Unique ID သို့မဟုတ် Row ID မပါဝင်ပါ။" };
    }

    const selectCols = "opening_stock, selling_unit, unit_price, selling_price, product_id, product_name, type, size, created_at";
    const existing = uniqueid
      ? await db.prepare(`SELECT ${selectCols} FROM uniform_ledger WHERE uniqueid = ? LIMIT 1`).bind(uniqueid).first()
      : await db.prepare(`SELECT ${selectCols} FROM uniform_ledger WHERE id = ? LIMIT 1`).bind(rowId).first();

    if (!existing) {
      return { success: false, message: "ပြင်ဆင်မည့် ယူနီဖောင်းမှတ်တမ်း ရှာမတွေ့ပါ။" };
    }

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : null;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    const existingSellingUnit = parseFloat(existing.selling_unit || 0);
    const openingStock = parseAccountingNum(body.openingStock ?? body.opening_stock ?? existing.opening_stock);
    const unitPrice = parseAccountingNum(body.unitPrice ?? body.unit_price ?? existing.unit_price);
    const sellingPrice = parseAccountingNum(body.sellingPrice ?? body.selling_price ?? existing.selling_price);

    let sellingUnit = existingSellingUnit;
    if (body.sellingUnit !== undefined && body.sellingUnit !== null) {
      sellingUnit = parseAccountingNum(body.sellingUnit);
    } else if (body.selling_unit !== undefined && body.selling_unit !== null) {
      sellingUnit = parseAccountingNum(body.selling_unit);
    }

    const totalAmount = Math.round(openingStock * unitPrice * 100) / 100;
    const profitAmount = Math.round((sellingPrice - unitPrice) * 100) / 100;
    const currentQty = Math.max(0, openingStock - sellingUnit);
    const totalStockValue = Math.round(currentQty * unitPrice * 100) / 100;

    const rawPid = body.productId || body.product_id;
    const productIdVal = rawPid ? String(rawPid).trim() : (existing.product_id || "");

    const whereClause = uniqueid ? "uniqueid = ?" : "id = ?";
    const whereTarget = uniqueid || rowId;

    await db.prepare(`
      UPDATE uniform_ledger SET
        product_id = ?, product_name = ?, type = ?, size = ?, opening_stock = ?, unit_price = ?,
        total_amount = ?, selling_price = ?, profit_amount = ?, selling_unit = ?,
        current_qty = ?, total_stock_value = ?
      WHERE ${whereClause}
    `).bind(
      productIdVal,
      body.productName || body.product_name || existing.product_name || "",
      body.type ?? existing.type ?? "",
      body.size ?? existing.size ?? "",
      openingStock, unitPrice, totalAmount, sellingPrice, profitAmount,
      sellingUnit, currentQty, totalStockValue, whereTarget
    ).run();

    return {
      success: true,
      message: "ယူနီဖောင်း ကုန်ပစ္စည်း အချက်အလက်များ အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in updateUniformEntry:", err);
    return { success: false, message: "ကုန်ပစ္စည်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function deleteUniformEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    const rowId = body.id;

    if (!uniqueid && !rowId) {
      return { success: false, message: "Unique ID သို့မဟုတ် Row ID မပါဝင်ပါ။" };
    }

    const existing = uniqueid
      ? await db.prepare("SELECT id, created_at FROM uniform_ledger WHERE uniqueid = ?").bind(uniqueid).first()
      : await db.prepare("SELECT id, created_at FROM uniform_ledger WHERE id = ?").bind(rowId).first();

    if (!existing) {
      return { success: false, message: "ဖျက်သိမ်းမည့် ယူနီဖောင်းမှတ်တမ်း ရှာမတွေ့ပါ။" };
    }

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : null;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    if (uniqueid) {
      await db.prepare("DELETE FROM uniform_ledger WHERE uniqueid = ?").bind(uniqueid).run();
    } else {
      await db.prepare("DELETE FROM uniform_ledger WHERE id = ?").bind(rowId).run();
    }

    return { success: true, message: "ယူနီဖောင်း ကုန်ပစ္စည်း မှတ်တမ်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteUniformEntry:", err);
    return { success: false, message: "ကုန်ပစ္စည်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

// ==============================================================================
// 2. PROMOTION FEE MATRIX (`promotion`)
// ==============================================================================

export async function getPromotionData(db: any, body: any) {
  try {
    const search = String(body.searchVal || "").trim();
    const activeFy = normalizeFyClean(body.fy || getCurrentAcademicYear());
    const fyPrefixed = `FY ${activeFy}`;
    const fyFilter = (body.fy && String(body.fy).trim().toLowerCase() !== "all") ? normalizeFyClean(body.fy) : "";
    const matrixOnly = body.matrixOnly === true || body.matrixOnly === "true";
    const isExport = body.isExport === true || body.isExport === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const defaultLimit = (matrixOnly || isExport) ? 500 : 20;
    const maxLimit = (matrixOnly || isExport) ? 5000 : 500;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || defaultLimit, 10) || defaultLimit));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (fyFilter) {
      whereClauses.push(`fy = ?`);
      params.push(fyFilter);
    }
    if (search) {
      whereClauses.push(`(fy ILIKE ? OR class ILIKE ? OR category ILIKE ? OR remark ILIKE ?)`);
      const p = `%${search}%`;
      params.push(p, p, p, p);
    }

    const categoryFilter = String(body.category || "").trim();
    if (categoryFilter && categoryFilter.toLowerCase() !== "all") {
      whereClauses.push(`LOWER(category) = LOWER(?)`);
      params.push(categoryFilter);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const promoStmt = db.prepare(`
      SELECT id, no, fy, class, category, registration, original_price,
             pro_a, pro_b, pro_c, pro_d, pro_e, half_scholar, full_scholar, remark, uniqueid
      FROM promotion
      ${whereSql}
      ORDER BY fy DESC, id ASC
      LIMIT ? OFFSET ?
    `).bind(...params, limit, offset);

    let rawList: any[] = [];
    let totalRows = 0;
    let totalIncome = 0;
    let totalRefund = 0;
    let totalActiveStudents = 0;

    if (matrixOnly) {
      const rowsRes = await promoStmt.all();
      rawList = rowsRes.results || [];
      totalRows = rawList.length;
    } else {
      const [cntRes, promoRes, metaRes, stuRes] = await db.batch([
        db.prepare(`SELECT COUNT(id) as cnt FROM promotion ${whereSql}`).bind(...params),
        promoStmt,
        db.prepare(`SELECT total_debit, total_credit FROM ledger_meta_stats WHERE table_name = 'income' AND fy = ?`).bind(fyPrefixed),
        db.prepare(`SELECT COUNT(id) as "totalActiveStudents" FROM student WHERE fy = ? AND status = 'Active' AND COALESCE(transfer_date, '') = ''`).bind(activeFy)
      ]);

      totalRows = parseInt(cntRes?.results?.[0]?.cnt || 0, 10);
      rawList = promoRes?.results || [];
      totalActiveStudents = parseInt(stuRes?.results?.[0]?.totalActiveStudents || 0, 10);

      const metaRow = metaRes?.results?.[0];
      if (metaRow) {
        totalIncome = parseFloat(metaRow.total_credit || 0);
        totalRefund = parseFloat(metaRow.total_debit || 0);
      } else {
        const anyMeta = await db.prepare(`SELECT 1 as ok FROM ledger_meta_stats WHERE table_name = 'income' LIMIT 1`).first();
        if (!anyMeta) {
          const incStatsRes = await db.prepare(`
            SELECT COALESCE(SUM(credit), 0) as "totalIncome", COALESCE(SUM(debit), 0) as "totalRefund"
            FROM income WHERE fy = ?
          `).bind(fyPrefixed).first();
          totalIncome = parseFloat(incStatsRes?.totalIncome || 0);
          totalRefund = parseFloat(incStatsRes?.totalRefund || 0);
        }
      }
    }

    const balance = Math.round((totalIncome - totalRefund) * 100) / 100;

    const list = rawList.map((item: any, idx: number) => ({
      id: item.id,
      no: Math.floor(parseFloat(item.no || (offset + idx + 1))),
      fy: item.fy || activeFy,
      class: item.class || "",
      category: item.category || "",
      registration: parseFloat(item.registration || 0),
      originalPrice: parseFloat(item.original_price || 0),
      proA: parseFloat(item.pro_a || 0),
      proB: parseFloat(item.pro_b || 0),
      proC: parseFloat(item.pro_c || 0),
      proD: parseFloat(item.pro_d || 0),
      proE: parseFloat(item.pro_e || 0),
      halfScholar: parseFloat(item.half_scholar || 0),
      fullScholar: parseFloat(item.full_scholar || 0),
      remark: item.remark || "",
      uniqueId: item.uniqueid || item.uniqueId || `PRO_${item.id}`
    }));

    return {
      success: true,
      data: list,
      totalRows,
      page,
      limit,
      stats: { totalIncome, totalRefund, balance, totalActiveStudents }
    };
  } catch (err: any) {
    console.error("Error in getPromotionData:", err);
    return {
      success: false,
      message: "Promotion Data ခေါ်ယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function savePromotionEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || generateUniqueId("PRO");
    const createdBy = userSession?.name || userSession?.username || body.createdBy || "Admin";

    const fy = normalizeFyClean(body.fy || getCurrentAcademicYear());
    const className = String(body.class || "").trim();
    const category = String(body.category || "").trim();

    if (className && category) {
      const existing = await db.prepare(
        `SELECT id FROM promotion WHERE fy = ? AND LOWER(class) = LOWER(?) AND LOWER(category) = LOWER(?)`
      ).bind(fy, className, category).first();

      if (existing) {
        return {
          success: false,
          message: `"${fy}" ပညာသင်နှစ်အတွက် "${className} (${category})" နှုန်းထား စာရင်းရှိနှင့်ပြီးဖြစ်ပါသည်။ ကျေးဇူးပြု၍ မူရင်းစာရင်းကို Edit ပြုလုပ်ပေးပါ။`
        };
      }
    }

    const nextNo = await generateFyNo(db, "promotion", fy);

    await db.prepare(`
      INSERT INTO promotion (
        no, fy, class, category, registration, original_price,
        pro_a, pro_b, pro_c, pro_d, pro_e, half_scholar, full_scholar,
        remark, created_by, created_at, uniqueid
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
      ON CONFLICT (uniqueid) DO UPDATE SET
        fy = EXCLUDED.fy, class = EXCLUDED.class, category = EXCLUDED.category,
        registration = EXCLUDED.registration, original_price = EXCLUDED.original_price,
        pro_a = EXCLUDED.pro_a, pro_b = EXCLUDED.pro_b, pro_c = EXCLUDED.pro_c,
        pro_d = EXCLUDED.pro_d, pro_e = EXCLUDED.pro_e, half_scholar = EXCLUDED.half_scholar,
        full_scholar = EXCLUDED.full_scholar, remark = EXCLUDED.remark
    `).bind(
      nextNo, fy, className, category,
      parseAccountingNum(body.registration),
      parseAccountingNum(body.originalPrice ?? body.original_price),
      parseAccountingNum(body.proA ?? body.pro_a),
      parseAccountingNum(body.proB ?? body.pro_b),
      parseAccountingNum(body.proC ?? body.pro_c),
      parseAccountingNum(body.proD ?? body.pro_d),
      parseAccountingNum(body.proE ?? body.pro_e),
      parseAccountingNum(body.halfScholar ?? body.half_scholar),
      parseAccountingNum(body.fullScholar ?? body.full_scholar),
      body.remark || "", createdBy, uniqueid
    ).run();

    return {
      success: true,
      message: "Promotion Rate နှုန်းထားများ အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      uniqueId: uniqueid
    };
  } catch (err: any) {
    console.error("Error in savePromotionEntry:", err);
    return {
      success: false,
      message: "Promotion Rate သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function updatePromotionEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare("SELECT id, created_at FROM promotion WHERE uniqueid = ?").bind(uniqueid).first();
    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် Promotion Rate ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : null;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    const fy = normalizeFyClean(body.fy || getCurrentAcademicYear());

    await db.prepare(`
      UPDATE promotion SET
        fy = ?, class = ?, category = ?, registration = ?, original_price = ?,
        pro_a = ?, pro_b = ?, pro_c = ?, pro_d = ?, pro_e = ?,
        half_scholar = ?, full_scholar = ?, remark = ?
      WHERE uniqueid = ?
    `).bind(
      fy, body.class || "", body.category || "",
      parseAccountingNum(body.registration),
      parseAccountingNum(body.originalPrice ?? body.original_price),
      parseAccountingNum(body.proA ?? body.pro_a),
      parseAccountingNum(body.proB ?? body.pro_b),
      parseAccountingNum(body.proC ?? body.pro_c),
      parseAccountingNum(body.proD ?? body.pro_d),
      parseAccountingNum(body.proE ?? body.pro_e),
      parseAccountingNum(body.halfScholar ?? body.half_scholar),
      parseAccountingNum(body.fullScholar ?? body.full_scholar),
      body.remark || "", uniqueid
    ).run();

    return {
      success: true,
      message: "Promotion Rate နှုန်းထားများ အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in updatePromotionEntry:", err);
    return {
      success: false,
      message: "Promotion Rate ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function deletePromotionEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare("SELECT id, created_at FROM promotion WHERE uniqueid = ?").bind(uniqueid).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် Promotion Rate ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : null;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    await db.prepare("DELETE FROM promotion WHERE uniqueid = ?").bind(uniqueid).run();

    return {
      success: true,
      message: "Promotion Rate နှုန်းထား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in deletePromotionEntry:", err);
    return {
      success: false,
      message: "Promotion Rate ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}
