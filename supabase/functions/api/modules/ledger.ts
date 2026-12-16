// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CENTRAL LEDGER CONTROLLER (BANK, CASH, EXPENSE & CASHIER)
 * File: supabase/functions/api/modules/ledger.ts (V2.3 HARDENED)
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
import { postBalancedJournalEntry, deleteJournalEntryBySourceUid } from "./journal.ts";

class LedgerBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerBusinessError";
  }
}

function safeNum(val: any, fallback = 0): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : fallback;
}

const TABLE_META: Record<string, { table: string; label: string; prefix: string; isCashier: boolean }> = {
  // Main Books
  bank:       { table: "bank", label: "Main Bank Book", prefix: "BNK", isCashier: false },
  cash:       { table: "cash", label: "Main Cash Book", prefix: "CAH", isCashier: false },
  office:     { table: "office", label: "Office Exp Book", prefix: "OFF", isCashier: false },
  kitchen:    { table: "kitchen", label: "Kitchen Exp Book", prefix: "KIT", isCashier: false },
  payroll:    { table: "payroll", label: "HR Payroll Exp Book", prefix: "SAL", isCashier: false },

  // Cashier Sub-Ledger Books
  cabank:     { table: "ca_bank", label: "Cashier Bank Book", prefix: "CAB", isCashier: true },
  ca_bank:    { table: "ca_bank", label: "Cashier Bank Book", prefix: "CAB", isCashier: true },
  cacash:     { table: "ca_cash", label: "Cashier Cash Book", prefix: "CAC", isCashier: true },
  ca_cash:    { table: "ca_cash", label: "Cashier Cash Book", prefix: "CAC", isCashier: true },
  caoffice:   { table: "ca_office", label: "Cashier Office Book", prefix: "CAO", isCashier: true },
  ca_office:  { table: "ca_office", label: "Cashier Office Book", prefix: "CAO", isCashier: true },
  cakitchen:  { table: "ca_kitchen", label: "Cashier Kitchen Book", prefix: "CAK", isCashier: true },
  ca_kitchen: { table: "ca_kitchen", label: "Cashier Kitchen Book", prefix: "CAK", isCashier: true },
  capayroll:  { table: "ca_payroll", label: "Cashier Payroll Book", prefix: "CAP", isCashier: true },
  ca_payroll: { table: "ca_payroll", label: "Cashier Payroll Book", prefix: "CAP", isCashier: true }
};

function resolveBookMeta(rawName: any, defaultKey = "bank") {
  const clean = String(rawName || "").trim().toLowerCase().replace(/[\s_-]/g, "");
  if (clean.includes("cabank")) return TABLE_META.ca_bank;
  if (clean.includes("cacash")) return TABLE_META.ca_cash;
  if (clean.includes("caoffice")) return TABLE_META.ca_office;
  if (clean.includes("cakitchen")) return TABLE_META.ca_kitchen;
  if (clean.includes("capayroll")) return TABLE_META.ca_payroll;

  if (clean.includes("bank")) return TABLE_META.bank;
  if (clean.includes("cash") && !clean.includes("pm")) return TABLE_META.cash;
  if (clean.includes("office")) return TABLE_META.office;
  if (clean.includes("kitchen")) return TABLE_META.kitchen;
  if (clean.includes("payroll") || clean.includes("hr")) return TABLE_META.payroll;

  return TABLE_META[defaultKey] || TABLE_META.bank;
}

// ==============================================================================
// 🏦 1. MAIN BANK & CASH BOOKS
// ==============================================================================

export async function getBankCashData(db: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "bank");
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const fy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport ? 5000 : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const category = String(body.category || "ALL").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const where: string[] = [`fy = ?`];
    const params: any[] = [fy];

    if (category && category.toUpperCase() !== "ALL") {
      where.push(`category = ?`);
      params.push(category);
    }
    if (dateFrom) { where.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      where.push(`(description ILIKE ? OR vr_no ILIKE ? OR category ILIKE ? OR transfer ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT id, no, date, category, sub_category, description, method, debit, credit, balances,
               transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid, is_locked
        FROM ${meta.table}
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM ${meta.table} ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT COALESCE(SUM(debit), 0) as d, COALESCE(SUM(credit), 0) as c
        FROM ${meta.table} ${whereSql}
      `).bind(...params).first()
    ]);

    const totalDebit = parseFloat(statsRes?.d || 0);
    const totalCredit = parseFloat(statsRes?.c || 0);
    const balance = Math.round((totalDebit - totalCredit) * 100) / 100;
    const totalRows = parseInt(countRes?.c || 0, 10);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      id: r.id,
      no: r.no,
      date: r.date,
      category: r.category,
      subCategory: r.sub_category || "-",
      description: r.description || "",
      method: r.method,
      debit: parseFloat(r.debit || 0),
      credit: parseFloat(r.credit || 0),
      balances: parseFloat(r.balances || 0),
      transfer: r.transfer || "-",
      vrNo: r.vr_no,
      my: r.my,
      fy: r.fy,
      bookName: r.book_name || meta.label,
      accountCode: r.account_code || "",
      accountType: r.account_type || "ASSET",
      createdBy: r.created_by,
      uniqueId: r.uniqueid,
      isLocked: Number(r.is_locked) === 1
    }));

    return {
      success: true,
      bookName: meta.label,
      data: formatted,
      totalRows,
      page,
      limit,
      stats: { totalDebit, totalCredit, balance, totalRows }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveBankCashEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "bank");
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);
    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "Debit သို့မဟုတ် Credit ပမာဏ အနည်းဆုံးတစ်ခု ထည့်သွင်းပါ။" };
    }

    const category = String(body.category || "General").trim();
    const subCategory = String(body.subCategory || "-").trim();
    const description = String(body.description || "").trim();
    const method = String(body.method || (meta.table === "bank" ? "Bank" : "Cash")).trim();
    const transfer = String(body.transfer || "-").trim();
    const accountCode = String(body.accountCode || (meta.table === "bank" ? "1010" : "1000")).trim();
    const accountType = String(body.accountType || "ASSET").trim();

    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(meta.prefix);

    const sql = getSqlClient();
    const txRes = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`${meta.table}:${fy}`}))`;

      const existing = await tx`
        SELECT id, no, vr_no FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noVal: number;
      let vrVal: string;

      if (existing[0]) {
        noVal = existing[0].no;
        vrVal = existing[0].vr_no || body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
        await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      } else {
        noVal = await generateFyNo(db, meta.table, fy);
        vrVal = body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
      }

      const createdByName = session?.name || "Cashier";

      // 1. Insert Ledger Row
      await tx`
        INSERT INTO ${tx(meta.table)} (
          no, date, category, sub_category, description, method, debit, credit, balances,
          transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid
        ) VALUES (
          ${noVal}, ${entryDate}, ${category}, ${subCategory}, ${description}, ${method},
          ${debit}, ${credit}, 0, ${transfer}, ${vrVal}, ${my}, ${fy}, ${meta.label},
          ${accountCode}, ${accountType}, ${createdByName}, ${uniqueId}
        )
      `;

      // 2. Post Double-Entry Journal
      const isBank = meta.table === "bank";
      const assetAccName = isBank ? "Bank Current Account" : "Cash on Hand";
      const assetAccCode = isBank ? "1010" : "1000";
      const contraAccName = subCategory !== "-" ? subCategory : category;

      const journalLines: Array<{ accountCode: string; accountType: string; accountName: string; debit: number; credit: number }> = [];

      if (debit > 0) {
        // Receipt / Inflow: Debit Asset, Credit Source
        journalLines.push(
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit, credit: 0 },
          { accountCode: accountCode || "4000", accountType: "REVENUE", accountName: contraAccName, debit: 0, credit: debit }
        );
      } else if (credit > 0) {
        // Outflow / Expense / Transfer: Debit Contra, Credit Asset
        journalLines.push(
          { accountCode: accountCode || "5000", accountType: "EXPENSE", accountName: contraAccName, debit: credit, credit: 0 },
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit: 0, credit }
        );
      }

      if (journalLines.length > 0) {
        await postBalancedJournalEntry(tx, {
          entryDate,
          fy,
          sourceBook: meta.label,
          sourceUid: uniqueId,
          narration: `[${vrVal}] ${category} - ${description || contraAccName}`,
          createdBy: createdByName,
          lines: journalLines
        });
      }

      return { noVal, vrVal };
    });

    await recalculateLedgerBalances(db, meta.table, fy, entryDate, { fromNo: txRes.noVal });

    return {
      success: true,
      uniqueId,
      vrNo: txRes.vrVal,
      message: `${meta.label} စာရင်း သိမ်းဆည်းပြီးပါပြီ။ (Voucher: ${txRes.vrVal})`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updateBankCashEntry(db: any, session: any, body: any = {}) {
  const meta = resolveBookMeta(body.bookName || body.book, "bank");
  const uniqueId = String(body.uniqueId || "").trim();
  if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

  const existing = await db.prepare(
    `SELECT date FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
  ).bind(uniqueId).first();
  if (!existing) return { success: false, message: "ပြင်ဆင်မည့် စာရင်း ရှာမတွေ့ပါ။" };

  const policy = verifyRecordMutationPolicy(session, existing.date);
  if (!policy.allowed) return { success: false, message: policy.message };

  return saveBankCashEntry(db, session, { ...body, uniqueId, isUpdate: true });
}

export async function deleteBankCashEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "bank");
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, date, fy, vr_no FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
    ).bind(uniqueId).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      await deleteJournalEntryBySourceUid(tx, uniqueId);
    });

    await recalculateLedgerBalances(db, meta.table, existing.fy, existing.date, { fromNo: existing.no });

    return {
      success: true,
      message: `Voucher (${existing.vr_no}) အား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

// ==============================================================================
// 🏢 2. EXPENSE BOOKS (OFFICE, KITCHEN, PAYROLL)
// ==============================================================================

export async function getExpenseData(db: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "office");
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const fy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport ? 5000 : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const category = String(body.category || "ALL").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const where: string[] = [`fy = ?`];
    const params: any[] = [fy];

    if (category && category.toUpperCase() !== "ALL") {
      where.push(`category = ?`);
      params.push(category);
    }
    if (dateFrom) { where.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      where.push(`(description ILIKE ? OR vr_no ILIKE ? OR category ILIKE ? OR sub_category ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT id, no, date, category, sub_category, description, method, debit, credit, balances,
               vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid, is_locked
        FROM ${meta.table}
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM ${meta.table} ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT COALESCE(SUM(debit), 0) as d, COALESCE(SUM(credit), 0) as c
        FROM ${meta.table} ${whereSql}
      `).bind(...params).first()
    ]);

    const totalDebit = parseFloat(statsRes?.d || 0);
    const totalCredit = parseFloat(statsRes?.c || 0);
    const balance = Math.round((totalDebit - totalCredit) * 100) / 100;
    const totalRows = parseInt(countRes?.c || 0, 10);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      id: r.id,
      no: r.no,
      date: r.date,
      category: r.category,
      subCategory: r.sub_category || "-",
      description: r.description || "",
      method: r.method,
      debit: parseFloat(r.debit || 0),
      credit: parseFloat(r.credit || 0),
      balances: parseFloat(r.balances || 0),
      vrNo: r.vr_no,
      my: r.my,
      fy: r.fy,
      bookName: r.book_name || meta.label,
      accountCode: r.account_code || "",
      accountType: r.account_type || "EXPENSE",
      createdBy: r.created_by,
      uniqueId: r.uniqueid,
      isLocked: Number(r.is_locked) === 1
    }));

    return {
      success: true,
      bookName: meta.label,
      data: formatted,
      totalRows,
      page,
      limit,
      stats: { totalDebit, totalCredit, balance, totalRows }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveExpenseEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "office");
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);
    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "Debit သို့မဟုတ် Credit ပမာဏ ထည့်သွင်းပါ။" };
    }

    const category = String(body.category || "Admin Exp").trim();
    const subCategory = String(body.subCategory || "-").trim();
    const description = String(body.description || "").trim();
    const method = String(body.method || "Cash").trim();
    const accountCode = String(body.accountCode || "5000").trim();
    const accountType = String(body.accountType || "EXPENSE").trim();

    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(meta.prefix);

    const sql = getSqlClient();
    const txRes = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`${meta.table}:${fy}`}))`;

      const existing = await tx`
        SELECT id, no, vr_no FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noVal: number;
      let vrVal: string;

      if (existing[0]) {
        noVal = existing[0].no;
        vrVal = existing[0].vr_no || body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
        await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      } else {
        noVal = await generateFyNo(db, meta.table, fy);
        vrVal = body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
      }

      const createdByName = session?.name || "Finance";

      // 1. Insert Expense Record
      await tx`
        INSERT INTO ${tx(meta.table)} (
          no, date, category, sub_category, description, method, debit, credit, balances,
          vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid
        ) VALUES (
          ${noVal}, ${entryDate}, ${category}, ${subCategory}, ${description}, ${method},
          ${debit}, ${credit}, 0, ${vrVal}, ${my}, ${fy}, ${meta.label},
          ${accountCode}, ${accountType}, ${createdByName}, ${uniqueId}
        )
      `;

      // 2. Post Double-Entry Journal
      const isBank = method.toLowerCase().includes("bank");
      const assetAccName = isBank ? "Bank Current Account" : "Cash on Hand";
      const assetAccCode = isBank ? "1010" : "1000";
      const expAccName = subCategory !== "-" ? subCategory : category;

      const journalLines: Array<{ accountCode: string; accountType: string; accountName: string; debit: number; credit: number }> = [];

      if (debit > 0) {
        // Expense Incurred: Debit Expense, Credit Cash/Bank
        journalLines.push(
          { accountCode, accountType: "EXPENSE", accountName: expAccName, debit, credit: 0 },
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit: 0, credit: debit }
        );
      } else if (credit > 0) {
        // Refund / Inflow: Debit Cash/Bank, Credit Expense Reversal
        journalLines.push(
          { accountCode: assetAccCode, accountType: "ASSET", accountName: assetAccName, debit: credit, credit: 0 },
          { accountCode, accountType: "EXPENSE", accountName: expAccName, debit: 0, credit }
        );
      }

      if (journalLines.length > 0) {
        await postBalancedJournalEntry(tx, {
          entryDate,
          fy,
          sourceBook: meta.label,
          sourceUid: uniqueId,
          narration: `[${vrVal}] ${category} - ${description || expAccName}`,
          createdBy: createdByName,
          lines: journalLines
        });
      }

      return { noVal, vrVal };
    });

    await recalculateLedgerBalances(db, meta.table, fy, entryDate, { fromNo: txRes.noVal });

    return {
      success: true,
      uniqueId,
      vrNo: txRes.vrVal,
      message: `${meta.label} စာရင်း သိမ်းဆည်းပြီးပါပြီ။ (Voucher: ${txRes.vrVal})`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updateExpenseEntry(db: any, session: any, body: any = {}) {
  const meta = resolveBookMeta(body.bookName || body.book, "office");
  const uniqueId = String(body.uniqueId || "").trim();
  if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

  const existing = await db.prepare(
    `SELECT date FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
  ).bind(uniqueId).first();
  if (!existing) return { success: false, message: "ပြင်ဆင်မည့် စာရင်း ရှာမတွေ့ပါ။" };

  const policy = verifyRecordMutationPolicy(session, existing.date);
  if (!policy.allowed) return { success: false, message: policy.message };

  return saveExpenseEntry(db, session, { ...body, uniqueId, isUpdate: true });
}

export async function deleteExpenseEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book, "office");
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, date, fy, vr_no FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
    ).bind(uniqueId).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      await deleteJournalEntryBySourceUid(tx, uniqueId);
    });

    await recalculateLedgerBalances(db, meta.table, existing.fy, existing.date, { fromNo: existing.no });

    return {
      success: true,
      message: `Voucher (${existing.vr_no}) အား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

// ==============================================================================
// 💵 3. CASHIER SUB-LEDGERS (CA_BANK, CA_CASH, CA_OFFICE, CA_KITCHEN, CA_PAYROLL)
// ==============================================================================

export async function getCashierData(db: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book || "caCash", "ca_cash");
    const cleanFy = normalizeFyStr(body.fy || getCurrentAcademicYear()).replace(/^FY\s*/i, "");
    const fy = `FY ${cleanFy}`;

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport ? 5000 : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const where: string[] = [`fy = ?`];
    const params: any[] = [fy];

    if (dateFrom) { where.push(`date >= ?`); params.push(dateFrom); }
    if (dateTo)   { where.push(`date <= ?`); params.push(dateTo); }
    if (searchVal) {
      where.push(`(description ILIKE ? OR vr_no ILIKE ? OR responsibility_person ILIKE ? OR category ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = `WHERE ${where.join(" AND ")}`;

    const [rowsRes, countRes, statsRes] = await Promise.all([
      db.prepare(`
        SELECT id, no, date, responsibility_person, category, sub_category, description, method,
               debit, credit, balances, vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid
        FROM ${meta.table}
        ${whereSql}
        ORDER BY no DESC, id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all(),
      db.prepare(`SELECT COUNT(id) as c FROM ${meta.table} ${whereSql}`).bind(...params).first(),
      db.prepare(`
        SELECT COALESCE(SUM(debit), 0) as d, COALESCE(SUM(credit), 0) as c
        FROM ${meta.table} ${whereSql}
      `).bind(...params).first()
    ]);

    const totalDebit = parseFloat(statsRes?.d || 0);
    const totalCredit = parseFloat(statsRes?.c || 0);
    const balance = Math.round((totalDebit - totalCredit) * 100) / 100;
    const totalRows = parseInt(countRes?.c || 0, 10);

    const formatted = (rowsRes.results || []).map((r: any) => ({
      id: r.id,
      no: r.no,
      date: r.date,
      responsibilityPerson: r.responsibility_person || "Cashier",
      category: r.category,
      subCategory: r.sub_category || "-",
      description: r.description || "",
      method: r.method,
      debit: parseFloat(r.debit || 0),
      credit: parseFloat(r.credit || 0),
      balances: parseFloat(r.balances || 0),
      vrNo: r.vr_no,
      my: r.my,
      fy: r.fy,
      bookName: r.book_name || meta.label,
      accountCode: r.account_code || "",
      accountType: r.account_type || "EXPENSE",
      createdBy: r.created_by,
      uniqueId: r.uniqueid
    }));

    return {
      success: true,
      bookName: meta.label,
      data: formatted,
      totalRows,
      page,
      limit,
      stats: { totalDebit, totalCredit, balance, totalRows }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getTodayIncomeForCashier(db: any, body: any = {}) {
  try {
    const todayStr = getMyanmarDateString(body.date);
    const row = await db.prepare(`
      SELECT COALESCE(SUM(credit), 0) as today_income
      FROM income
      WHERE date = ? AND method = 'Cash'
    `).bind(todayStr).first();

    return {
      success: true,
      date: todayStr,
      todayIncome: parseFloat(row?.today_income || 0)
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveCashierEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book || "caCash", "ca_cash");
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);
    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "Debit သို့မဟုတ် Credit ပမာဏ ထည့်သွင်းပါ။" };
    }

    const respPerson = String(body.responsibilityPerson || "Cashier").trim();
    const category = String(body.category || "General").trim();
    const subCategory = String(body.subCategory || "-").trim();
    const description = String(body.description || "").trim();
    const method = String(body.method || "Cash").trim();
    const accountCode = String(body.accountCode || "").trim();
    const accountType = String(body.accountType || "EXPENSE").trim();

    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId(meta.prefix);

    const sql = getSqlClient();
    const txRes = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`${meta.table}:${fy}`}))`;

      const existing = await tx`
        SELECT id, no, vr_no FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noVal: number;
      let vrVal: string;

      if (existing[0]) {
        noVal = existing[0].no;
        vrVal = existing[0].vr_no || body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
        await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      } else {
        noVal = await generateFyNo(db, meta.table, fy);
        vrVal = body.vrNo || await generateVoucherNo(db, meta.table, meta.prefix, entryDate);
      }

      const createdByName = session?.name || "Cashier";

      await tx`
        INSERT INTO ${tx(meta.table)} (
          no, date, responsibility_person, category, sub_category, description, method,
          debit, credit, balances, vr_no, my, fy, book_name, account_code, account_type, created_by, uniqueid
        ) VALUES (
          ${noVal}, ${entryDate}, ${respPerson}, ${category}, ${subCategory}, ${description}, ${method},
          ${debit}, ${credit}, 0, ${vrVal}, ${my}, ${fy}, ${meta.label},
          ${accountCode}, ${accountType}, ${createdByName}, ${uniqueId}
        )
      `;

      return { noVal, vrVal };
    });

    await recalculateLedgerBalances(db, meta.table, fy, entryDate, { fromNo: txRes.noVal });

    return {
      success: true,
      uniqueId,
      vrNo: txRes.vrVal,
      message: `${meta.label} စာရင်း သိမ်းဆည်းပြီးပါပြီ။ (Voucher: ${txRes.vrVal})`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updateCashierEntry(db: any, session: any, body: any = {}) {
  const meta = resolveBookMeta(body.bookName || body.book || "caCash", "ca_cash");
  const uniqueId = String(body.uniqueId || "").trim();
  if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

  const existing = await db.prepare(
    `SELECT date FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
  ).bind(uniqueId).first();
  if (!existing) return { success: false, message: "ပြင်ဆင်မည့် စာရင်း ရှာမတွေ့ပါ။" };

  const policy = verifyRecordMutationPolicy(session, existing.date);
  if (!policy.allowed) return { success: false, message: policy.message };

  return saveCashierEntry(db, session, { ...body, uniqueId, isUpdate: true });
}

export async function deleteCashierEntry(db: any, session: any, body: any = {}) {
  try {
    const meta = resolveBookMeta(body.bookName || body.book || "caCash", "ca_cash");
    const uniqueId = String(body.uniqueId || "").trim();
    if (!uniqueId) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT no, date, fy, vr_no FROM ${meta.table} WHERE uniqueid = ? LIMIT 1`
    ).bind(uniqueId).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် စာရင်း ရှာမတွေ့ပါ။" };

    const policy = verifyRecordMutationPolicy(session, existing.date);
    if (!policy.allowed) return { success: false, message: policy.message };

    const sql = getSqlClient();
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM ${tx(meta.table)} WHERE uniqueid = ${uniqueId}`;
      await deleteJournalEntryBySourceUid(tx, uniqueId);
    });

    await recalculateLedgerBalances(db, meta.table, existing.fy, existing.date, { fromNo: existing.no });

    return {
      success: true,
      message: `Voucher (${existing.vr_no}) အား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
