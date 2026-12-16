// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MAIN TUITION & FEES INCOME MODULE (POSTGRESQL V2.3 HARDENED)
 * File: supabase/functions/api/modules/income.ts
 */

import { getSqlClient } from "../core/pg-db.ts";
import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  sanitizeFyidStr,
  parseAccountingNum,
  generateUniqueId,
  generateVoucherNo,
  generateFyNo,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import { postBalancedJournalEntry, deleteJournalEntryBySourceUid } from "./journal.ts";

class IncomeBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IncomeBusinessError";
  }
}

function safeNum(val: any, fallback = 0): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : fallback;
}

export async function getIncomeData(db: any, body: any = {}) {
  try {
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const fy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport
      ? 5000
      : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const category = String(body.category || "ALL").trim();
    const method = String(body.method || "ALL").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const where: string[] = [`fy = ?`];
    const params: any[] = [fy];

    if (category && category.toUpperCase() !== "ALL") {
      where.push(`category = ?`);
      params.push(category);
    }
    if (method && method.toUpperCase() !== "ALL") {
      where.push(`method = ?`);
      params.push(method);
    }
    if (dateFrom) { where.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`date <= ?`); params.push(dateTo); }

    if (searchVal) {
      const numMatch = searchVal.match(/^\s*(?:ID\s*[-:\s]*)?(\d+)\s*$/i);
      if (numMatch) {
        const sid = parseInt(numMatch[1], 10);
        const pad4 = String(sid).padStart(4, "0");
        where.push(`(student_id = ? OR fyid ILIKE ? OR fyid_name ILIKE ? OR vr_no ILIKE ?)`);
        params.push(sid, `%${pad4}%`, `%${pad4}%`, `%${searchVal}%`);
      } else {
        const p = `%${searchVal}%`;
        where.push(`(fyid_name ILIKE ? OR fyid ILIKE ? OR vr_no ILIKE ? OR sub_category ILIKE ? OR remark ILIKE ?)`);
        params.push(p, p, p, p, p);
      }
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT id, no, effect_date, date, fy, student_id, fyid, fyid_name, class,
               category, sub_category, method, debit, credit, aut_amount, promo,
               my, vr_no, remark, account_code, account_type, created_by, uniqueid, is_locked
        FROM income
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM income ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT
          COALESCE(SUM(debit), 0) as total_debit,
          COALESCE(SUM(credit), 0) as total_credit,
          COALESCE(SUM(aut_amount), 0) as total_aut
        FROM income
        ${whereSql}
      `).bind(...params).first()
    ]);

    const totalDebit = parseFloat(statsRes?.total_debit || 0);
    const totalCredit = parseFloat(statsRes?.total_credit || 0);
    const totalAut = parseFloat(statsRes?.total_aut || 0);
    const netIncome = Math.round((totalCredit - totalDebit) * 100) / 100;
    const totalRows = parseInt(countRes?.c || 0, 10);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      id: r.id,
      no: r.no,
      effDate: r.effect_date,
      effectDate: r.effect_date,
      date: r.date,
      fy: r.fy,
      studentId: r.student_id,
      fyid: sanitizeFyidStr(r.fyid || ""),
      fyidName: r.fyid_name || "",
      class: r.class || "-",
      category: r.category,
      subCategory: r.sub_category,
      method: r.method,
      debit: parseFloat(r.debit || 0),
      credit: parseFloat(r.credit || 0),
      autAmount: parseFloat(r.aut_amount || 0),
      promo: r.promo || "Original price",
      my: r.my,
      vrNo: r.vr_no,
      remark: r.remark || "",
      accountCode: r.account_code || "",
      accountType: r.account_type || "REVENUE",
      createdBy: r.created_by,
      uniqueId: r.uniqueid,
      isLocked: Number(r.is_locked) === 1
    }));

    return {
      success: true,
      data: formatted,
      totalRows,
      page,
      limit,
      stats: {
        totalIncome: totalCredit,
        totalRefund: totalDebit,
        netIncome,
        totalAut,
        totalRows
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveIncomeEntry(db: any, session: any, body: any = {}) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const effectDate = body.effDate || body.effectDate ? getMyanmarDateString(body.effDate || body.effectDate) : entryDate;
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(effectDate));

    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);

    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "ငွေပမာဏ (Credit သို့မဟုတ် Debit) အနည်းဆုံးတစ်ခု ထည့်သွင်းပေးပါ။" };
    }

    const studentId = parseInt(body.studentId || body.id, 10) || null;
    const fyid = sanitizeFyidStr(body.fyid || "");
    const studentName = String(body.fyidName || body.name || "").trim();
    const studentClass = String(body.class || "-").trim();
    const category = String(body.category || "Boarder").trim();
    const subCategory = String(body.subCategory || "Registration").trim();
    const method = String(body.method || "Cash").trim();
    const promo = String(body.promo || "Original price").trim();
    const autAmount = safeNum(body.autAmount, 0);
    const remark = String(body.remark || "").trim();
    const accountCode = String(body.accountCode || (credit > 0 ? "4000" : "5000")).trim();
    const accountType = String(body.accountType || (credit > 0 ? "REVENUE" : "EXPENSE")).trim();

    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("INC");

    const sql = getSqlClient();
    const txResult = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`income:${fy}`}))`;

      // Check duplicate
      const existing = await tx`
        SELECT id, no, vr_no FROM income WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noInc: number;
      let vrInc: string;

      if (existing[0]) {
        noInc = existing[0].no;
        vrInc = existing[0].vr_no || body.vrNo || await generateVoucherNo(db, "income", "INC", entryDate);
        await tx`DELETE FROM income WHERE uniqueid = ${uniqueId}`;
      } else {
        noInc = await generateFyNo(db, "income", fy);
        vrInc = body.vrNo || await generateVoucherNo(db, "income", "INC", entryDate);
      }

      const createdByName = session?.name || "Cashier";

      // 1. Insert Income record
      await tx`
        INSERT INTO income (
          no, effect_date, date, fy, student_id, fyid, fyid_name, class,
          category, sub_category, method, debit, credit, aut_amount, promo,
          my, vr_no, remark, account_code, account_type, created_by, uniqueid
        ) VALUES (
          ${noInc}, ${effectDate}, ${entryDate}, ${fy}, ${studentId}, ${fyid},
          ${studentName}, ${studentClass}, ${category}, ${subCategory}, ${method},
          ${debit}, ${credit}, ${autAmount}, ${promo}, ${my}, ${vrInc},
          ${remark}, ${accountCode}, ${accountType}, ${createdByName}, ${uniqueId}
        )
      `;

      // 2. Post Balanced Double-Entry Journal
      const isBank = method.toLowerCase().includes("bank");
      const assetAccName = isBank ? "Bank Current Account" : "Cash on Hand";
      const assetAccCode = isBank ? "1010" : "1000";

      const journalLines: Array<{ accountCode: string; accountType: string; accountName: string; debit: number; credit: number }> = [];

      if (credit > 0) {
        // Standard Revenue: Debit Asset, Credit Revenue
        journalLines.push(
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit: credit, credit: 0 },
          { accountCode, accountType: "REVENUE", accountName: subCategory || category, debit: 0, credit }
        );
      } else if (debit > 0) {
        // Refund / Contra-Revenue: Debit Refund Expense, Credit Asset
        journalLines.push(
          { accountCode, accountType: "EXPENSE", accountName: `${subCategory} Refund`, debit, credit: 0 },
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit: 0, credit: debit }
        );
      }

      if (journalLines.length > 0) {
        await postBalancedJournalEntry(tx, {
          entryDate,
          fy,
          sourceBook: "Main Income Book",
          sourceUid: uniqueId,
          narration: `[${vrInc}] ${studentName} - ${subCategory} (${remark || 'Tuition Fee'})`,
          createdBy: createdByName,
          lines: journalLines
        });
      }

      return { noInc, vrInc };
    });

    return {
      success: true,
      uniqueId,
      vrNo: txResult.vrInc,
      message: `Income စာရင်း အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။ (Voucher: ${txResult.vrInc})`
    };
  } catch (err: any) {
    if (err?.name === "IncomeBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}

export async function updateIncomeEntry(db: any, session: any, body: any = {}) {
  const uniqueId = String(body.uniqueId || "").trim();
  if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

  const existing = await db.prepare(
    `SELECT date FROM income WHERE uniqueid = ? LIMIT 1`
  ).bind(uniqueId).first();

  if (!existing) return { success: false, message: "ပြင်ဆင်မည့် Income စာရင်း ရှာမတွေ့ပါ။" };

  const policy = verifyRecordMutationPolicy(session, existing.date);
  if (!policy.allowed) return { success: false, message: policy.message };

  return saveIncomeEntry(db, session, { ...body, uniqueId, isUpdate: true });
}

export async function deleteIncomeEntry(db: any, session: any, body: any = {}) {
  try {
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT id, date, vr_no FROM income WHERE uniqueid = ? LIMIT 1`
    ).bind(uniqueId).first();

    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် Income စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM income WHERE uniqueid = ${uniqueId}`;
      await deleteJournalEntryBySourceUid(tx, uniqueId);
    });

    return {
      success: true,
      message: `Voucher (${existing.vr_no}) အား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
