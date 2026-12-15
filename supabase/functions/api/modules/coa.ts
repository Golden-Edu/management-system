// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - DYNAMIC CHART OF ACCOUNTS (COA) ENGINE (POSTGRESQL V2.2)
 * File: supabase/functions/api/modules/coa.ts
 */

import { validateCOAPayload } from "../core/validation.ts";

const ACCOUNT_CODE_RANGES: Record<string, { min: number; max: number; defaultStart: number }> = {
  ASSET:     { min: 1100, max: 1999, defaultStart: 1104 },
  LIABILITY: { min: 2100, max: 2999, defaultStart: 2106 },
  EQUITY:    { min: 3100, max: 3999, defaultStart: 3203 },
  REVENUE:   { min: 4100, max: 4999, defaultStart: 4304 },
  EXPENSE:   { min: 5100, max: 5999, defaultStart: 5702 },
  TRANSFER:  { min: 9000, max: 9999, defaultStart: 9005 }
};

const LEDGER_TABLES_WITH_COA = [
  "bank", "cash", "office", "kitchen", "payroll",
  "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
  "income"
];

const BOOK_SCOPE_ALIASES: Record<string, string[]> = {
  CA_BANK:    ["CASHIER", "BANK"],
  CABANK:     ["CASHIER", "BANK"],
  CA_CASH:    ["CASHIER", "CASH"],
  CACASH:     ["CASHIER", "CASH"],
  CA_OFFICE:  ["CASHIER", "OFFICE"],
  CAOFFICE:   ["CASHIER", "OFFICE"],
  CA_KITCHEN: ["CASHIER", "KITCHEN"],
  CAKITCHEN:  ["CASHIER", "KITCHEN"],
  CA_PAYROLL: ["CASHIER", "PAYROLL"],
  CAPAYROLL:  ["CASHIER", "PAYROLL"],
  CASHIER:    ["CASHIER", "BANK", "CASH", "OFFICE", "KITCHEN", "PAYROLL"]
};

function normalizeBookScopeToken(rawScope: any, exactGlobal = false): string[] {
  const clean = String(rawScope || "").trim().toUpperCase();
  if (!clean || clean === "ALL") return [];
  if (clean === "GLOBAL") return exactGlobal ? ["ALL", "GLOBAL"] : [];
  if (BOOK_SCOPE_ALIASES[clean]) return BOOK_SCOPE_ALIASES[clean];
  return clean.split(",").map((s) => s.trim()).filter(Boolean);
}

function matchesBookScope(rowScopeStr: any, requestedTokens: string[], exactGlobal = false): boolean {
  if (!requestedTokens || requestedTokens.length === 0) return true;
  const rowTokens = String(rowScopeStr || "ALL")
    .toUpperCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (exactGlobal && requestedTokens.includes("GLOBAL")) {
    return rowTokens.includes("ALL") || rowTokens.includes("GLOBAL");
  }
  if (rowTokens.includes("ALL") || rowTokens.includes("GLOBAL")) return true;
  return requestedTokens.some((req) => rowTokens.includes(req));
}

function parseScopeList(rawScope: any): string[] {
  const tokens = String(rawScope || "")
    .toUpperCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.includes("ALL") || tokens.includes("GLOBAL")) {
    return ["ALL"];
  }
  return Array.from(new Set(tokens));
}

function mergeBookScopes(existingScope: any, incomingScope: any): { merged: string; changed: boolean } {
  const exList = parseScopeList(existingScope);
  const inList = parseScopeList(incomingScope);

  if (exList.includes("ALL")) {
    return { merged: "ALL", changed: false };
  }
  if (inList.includes("ALL")) {
    return { merged: "ALL", changed: true };
  }

  const combined = Array.from(new Set([...exList, ...inList]));
  const changed = combined.length > exList.length;
  return { merged: combined.join(","), changed };
}

function formatCoaRow(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    account_code: row.account_code || "",
    accountCode: row.account_code || "",
    account_type: row.account_type || "EXPENSE",
    accountType: row.account_type || "EXPENSE",
    category: row.category || "",
    sub_category: row.sub_category || "General",
    subCategory: row.sub_category || "General",
    book_scope: row.book_scope || "ALL",
    bookScope: row.book_scope || "ALL",
    report_group: row.report_group || "",
    reportGroup: row.report_group || "",
    is_pl_impact: Number(row.is_pl_impact ?? 1),
    isPlImpact: Number(row.is_pl_impact ?? 1),
    is_system_locked: Number(row.is_system_locked ?? 0),
    isSystemLocked: Boolean(Number(row.is_system_locked ?? 0)),
    is_active: Number(row.is_active ?? 1),
    isActive: Boolean(Number(row.is_active ?? 1)),
    created_by: row.created_by || "System",
    created_at: row.created_at || ""
  };
}

async function generateNextAccountCode(db: any, accountType: string, category: string): Promise<string> {
  const range = ACCOUNT_CODE_RANGES[accountType] || ACCOUNT_CODE_RANGES.EXPENSE;

  const sameCatRows = await db.prepare(`
    SELECT account_code::INTEGER as code_num
    FROM coa_accounts
    WHERE account_type = ?
      AND LOWER(TRIM(category)) = LOWER(TRIM(?))
      AND account_code ~ '^\\d+$'
      AND account_code::INTEGER BETWEEN ? AND ?
    ORDER BY code_num DESC
  `).bind(accountType, category, range.min, range.max).all();

  const catCodes = (sameCatRows.results || []).map((r: any) => Number(r.code_num)).filter((n: number) => n >= range.min && n <= range.max);
  if (catCodes.length > 0) {
    const candidate = catCodes[0] + 1;
    const candidateHundred = Math.floor(candidate / 100);
    const baseHundred = Math.floor(catCodes[0] / 100);
    if (candidate <= range.max && candidateHundred === baseHundred) {
      const exists = await db.prepare(`SELECT 1 FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(String(candidate)).first();
      if (!exists) return String(candidate);
    }
  }

  const maxRow = await db.prepare(`
    SELECT MAX(account_code::INTEGER) as max_code
    FROM coa_accounts
    WHERE account_code ~ '^\\d+$'
      AND account_code::INTEGER BETWEEN ? AND ?
  `).bind(range.min, range.max).first();

  let nextNum = Math.max(range.defaultStart, (parseInt(maxRow?.max_code || 0, 10) || 0) + 1);
  while (nextNum <= range.max) {
    const exists = await db.prepare(`SELECT 1 FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(String(nextNum)).first();
    if (!exists) return String(nextNum);
    nextNum++;
  }

  return `${range.min}_${Date.now().toString().slice(-4)}`;
}

export async function getCOAAccounts(db: any, body: any = {}) {
  try {
    const includeInactive = body.includeInactive === true || body.includeInactive === "true";
    const statusFilter = body.status !== undefined && body.status !== "ALL" ? String(body.status) : "";
    const rawAccountType = String(body.accountType || body.account_type || "").trim().toUpperCase();
    const rawBookScope = String(body.bookScope || body.book_scope || body.book || body.bookName || "").trim();
    const searchVal = String(body.searchVal || body.search || "").trim();
    const exactGlobal = String(body.action || "") === "getCoaAccountsList" || body.exactScope === true;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (statusFilter === "1" || statusFilter === "0") {
      whereClauses.push(`is_active = ?`);
      params.push(parseInt(statusFilter, 10));
    } else if (!includeInactive) {
      whereClauses.push(`is_active = 1`);
    }

    if (rawAccountType && rawAccountType !== "ALL") {
      whereClauses.push(`account_type = ?`);
      params.push(rawAccountType);
    }
    if (searchVal) {
      const p = `%${searchVal}%`;
      whereClauses.push(`(account_code ILIKE ? OR category ILIKE ? OR sub_category ILIKE ? OR report_group ILIKE ?)`);
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const res = await db.prepare(`
      SELECT id, account_code, account_type, category, sub_category, book_scope,
             report_group, is_pl_impact, is_system_locked, is_active, created_by, created_at
      FROM coa_accounts
      ${whereSql}
      ORDER BY account_code ASC, category ASC, sub_category ASC
    `).bind(...params).all();

    const requestedTokens = normalizeBookScopeToken(rawBookScope, exactGlobal);
    const filtered = (res.results || [])
      .filter((r: any) => matchesBookScope(r.book_scope, requestedTokens, exactGlobal))
      .map(formatCoaRow);

    const categoriesMap = new Map();
    for (const acc of filtered) {
      const key = `${acc.account_type}|${acc.category}`;
      if (!categoriesMap.has(key)) {
        categoriesMap.set(key, {
          account_type: acc.account_type,
          category: acc.category,
          sub_categories: []
        });
      }
      categoriesMap.get(key).sub_categories.push({
        id: acc.id,
        account_code: acc.account_code,
        sub_category: acc.sub_category,
        account_type: acc.account_type,
        is_pl_impact: acc.is_pl_impact
      });
    }

    return {
      success: true,
      data: filtered,
      grouped: Array.from(categoriesMap.values()),
      totalRows: filtered.length
    };
  } catch (err: any) {
    console.error("Error in getCOAAccounts:", err);
    return {
      success: false,
      message: "Chart of Accounts စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function createCOAAccount(db: any, userSession: any, body: any = {}) {
  try {
    const check = validateCOAPayload(body);
    if (!check.valid) {
      return { success: false, message: check.message };
    }

    const accountType = check.cleanAccountType;
    const category = check.cleanCategory;
    const subCategory = check.cleanSubCategory;
    const rawScope = String(body.book_scope || body.bookScope || "ALL").trim().toUpperCase();
    const bookScope = parseScopeList(rawScope).join(",");
    const createdBy = userSession?.name || userSession?.username || "Admin";
    const desiredActive = body.is_active !== undefined
      ? (Number(body.is_active) ? 1 : 0)
      : (body.isActive !== undefined ? (body.isActive ? 1 : 0) : 1);

    const existing = await db.prepare(`
      SELECT id, account_code, account_type, category, sub_category, book_scope,
             report_group, is_pl_impact, is_system_locked, is_active
      FROM coa_accounts
      WHERE LOWER(TRIM(account_type)) = LOWER(TRIM(?))
        AND LOWER(TRIM(category)) = LOWER(TRIM(?))
        AND LOWER(TRIM(sub_category)) = LOWER(TRIM(?))
      LIMIT 1
    `).bind(accountType, category, subCategory).first();

    if (existing) {
      const { merged, changed } = mergeBookScopes(existing.book_scope, bookScope);
      const wasInactive = Number(existing.is_active) === 0;

      if (changed || wasInactive) {
        await db.prepare(`
          UPDATE coa_accounts SET is_active = 1, book_scope = ? WHERE id = ?
        `).bind(merged, existing.id).run();
        const updatedRow = await db.prepare(`SELECT * FROM coa_accounts WHERE id = ?`).bind(existing.id).first();
        return {
          success: true,
          reactivated: wasInactive,
          mergedScope: changed,
          accountCode: existing.account_code,
          data: formatCoaRow(updatedRow),
          message: changed
            ? `"${category} - ${subCategory}" (${existing.account_code}) ၏ Book Scope ကို "${merged}" အဖြစ် ပေါင်းထည့်ပြီးပါပြီ။`
            : `"${category} - ${subCategory}" (${existing.account_code}) အား ပြန်လည်ဖွင့်လှစ်ပြီးပါပြီ။`
        };
      }

      if (body.returnExistingIfFound) {
        return {
          success: true,
          alreadyExists: true,
          accountCode: existing.account_code,
          data: formatCoaRow(existing),
          message: `"${category} - ${subCategory}" သည် စာရင်းထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။`
        };
      }

      return {
        success: false,
        message: `"${category} (${subCategory})" [${accountType}] သည် Account Code ${existing.account_code} (Scope: ${existing.book_scope}) ဖြင့် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။`
      };
    }

    let reportGroup = String(body.report_group || body.reportGroup || "").trim().toUpperCase();
    if (!reportGroup || reportGroup === "AUTO") {
      const sibling = await db.prepare(`
        SELECT report_group FROM coa_accounts
        WHERE account_type = ? AND LOWER(TRIM(category)) = LOWER(TRIM(?)) AND report_group != ''
        LIMIT 1
      `).bind(accountType, category).first();
      reportGroup = sibling?.report_group || `CUSTOM_${accountType}`;
    }

    const isPlImpact = (accountType === "REVENUE" || accountType === "EXPENSE") ? 1 : 0;

    let accountCode = String(body.account_code || body.accountCode || "").trim();
    if (accountCode) {
      const codeDup = await db.prepare(`SELECT 1 FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(accountCode).first();
      if (codeDup) {
        return { success: false, message: `Account Code (${accountCode}) သည် အသုံးပြုပြီးသား ဖြစ်နေပါသည်။` };
      }
    } else {
      accountCode = await generateNextAccountCode(db, accountType, category);
    }

    const insertRes = await db.prepare(`
      INSERT INTO coa_accounts (
        account_code, account_type, category, sub_category, book_scope,
        report_group, is_pl_impact, is_system_locked, is_active, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NOW())
      RETURNING id
    `).bind(
      accountCode, accountType, category, subCategory, bookScope,
      reportGroup, isPlImpact, desiredActive, createdBy
    ).run();

    const newId = insertRes?.meta?.last_row_id;
    const createdRow = newId
      ? await db.prepare(`SELECT * FROM coa_accounts WHERE id = ?`).bind(newId).first()
      : await db.prepare(`SELECT * FROM coa_accounts WHERE account_code = ?`).bind(accountCode).first();

    return {
      success: true,
      accountCode,
      data: formatCoaRow(createdRow),
      message: `Account အသစ် "${category} - ${subCategory}" (${accountCode}) အောင်မြင်စွာ ဖန်တီးပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in createCOAAccount:", err);
    return {
      success: false,
      message: "Account အသစ် ဖန်တီးရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function updateCOAAccount(db: any, _userSession: any, body: any = {}) {
  try {
    const id = parseInt(body.id, 10) || 0;
    const targetCode = String(body.account_code || body.accountCode || "").trim();

    if (!id && !targetCode) {
      return { success: false, message: "ပြင်ဆင်မည့် COA Account ID သို့မဟုတ် Account Code လိုအပ်ပါသည်။" };
    }

    const existing = id
      ? await db.prepare(`SELECT * FROM coa_accounts WHERE id = ? LIMIT 1`).bind(id).first()
      : await db.prepare(`SELECT * FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(targetCode).first();

    if (!existing) {
      return { success: false, message: "ပြင်ဆင်မည့် COA Account ရှာမတွေ့ပါ။" };
    }

    if (Number(existing.is_system_locked) === 1) {
      return {
        success: false,
        message: `Account (${existing.account_code} - ${existing.category}) သည် System Locked Account ဖြစ်သဖြင့် ပြင်ဆင်ခွင့် မရှိပါ။`
      };
    }

    const mergedPayload = {
      account_type: body.account_type || body.accountType || existing.account_type,
      category: body.category || existing.category,
      sub_category: body.sub_category ?? body.subCategory ?? existing.sub_category
    };
    const check = validateCOAPayload(mergedPayload);
    if (!check.valid) {
      return { success: false, message: check.message };
    }

    const newType = check.cleanAccountType;
    const newCategory = check.cleanCategory;
    const newSubCategory = check.cleanSubCategory;
    const rawScope = String(body.book_scope || body.bookScope || existing.book_scope || "ALL").trim().toUpperCase();
    const newBookScope = parseScopeList(rawScope).join(",");
    let newReportGroup = String(body.report_group || body.reportGroup || existing.report_group || `CUSTOM_${newType}`).trim().toUpperCase();
    if (!newReportGroup || newReportGroup === "AUTO") {
      newReportGroup = `CUSTOM_${newType}`;
    }
    const isPlImpact = (newType === "REVENUE" || newType === "EXPENSE") ? 1 : 0;
    const isActive = body.is_active !== undefined ? (Number(body.is_active) ? 1 : 0)
      : (body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active);

    const conflict = await db.prepare(`
      SELECT id, account_code FROM coa_accounts
      WHERE id != ?
        AND LOWER(TRIM(account_type)) = LOWER(TRIM(?))
        AND LOWER(TRIM(category)) = LOWER(TRIM(?))
        AND LOWER(TRIM(sub_category)) = LOWER(TRIM(?))
      LIMIT 1
    `).bind(existing.id, newType, newCategory, newSubCategory).first();

    if (conflict) {
      return {
        success: false,
        message: `"${newCategory} (${newSubCategory})" [${newType}] သည် Account Code ${conflict.account_code} ဖြင့် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။`
      };
    }

    const metadataChanged =
      existing.account_type !== newType ||
      existing.category !== newCategory ||
      existing.sub_category !== newSubCategory;

    const batchStmts = [
      db.prepare(`
        UPDATE coa_accounts
        SET account_type = ?, category = ?, sub_category = ?, book_scope = ?,
            report_group = ?, is_pl_impact = ?, is_active = ?
        WHERE id = ?
      `).bind(newType, newCategory, newSubCategory, newBookScope, newReportGroup, isPlImpact, isActive, existing.id)
    ];

    if (metadataChanged) {
      for (const tbl of LEDGER_TABLES_WITH_COA) {
        batchStmts.push(
          db.prepare(`
            UPDATE ${tbl}
            SET account_type = ?, category = ?, sub_category = ?
            WHERE coa_id = ?
          `).bind(newType, newCategory, newSubCategory, existing.id)
        );
      }
    }

    await db.batch(batchStmts);

    if (existing.account_type !== newType) {
      try {
        await db.prepare(`UPDATE journal_lines SET account_type = ? WHERE coa_id = ?`).bind(newType, existing.id).run();
      } catch (e) { }
    }

    const updated = await db.prepare(`SELECT * FROM coa_accounts WHERE id = ?`).bind(existing.id).first();
    return {
      success: true,
      accountCode: existing.account_code,
      data: formatCoaRow(updated),
      message: `COA Account (${existing.account_code}) အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in updateCOAAccount:", err);
    return {
      success: false,
      message: "COA Account ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function deleteCOAAccount(db: any, _userSession: any, body: any = {}) {
  try {
    const id = parseInt(body.id, 10) || 0;
    const targetCode = String(body.account_code || body.accountCode || "").trim();
    const isToggle = String(body.action || "").toLowerCase() === "togglecoaaccount" || body.mode === "toggle";

    if (!id && !targetCode) {
      return { success: false, message: "COA Account ID သို့မဟုတ် Account Code လိုအပ်ပါသည်။" };
    }

    const existing = id
      ? await db.prepare(`SELECT * FROM coa_accounts WHERE id = ? LIMIT 1`).bind(id).first()
      : await db.prepare(`SELECT * FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(targetCode).first();

    if (!existing) {
      return { success: false, message: "COA Account ရှာမတွေ့ပါ။" };
    }

    if (Number(existing.is_system_locked) === 1) {
      return {
        success: false,
        message: `Account (${existing.account_code} - ${existing.category}) သည် System Locked ဖြစ်သဖြင့် ဖျက်သိမ်း/ပိတ်သိမ်းခွင့် မရှိပါ။`
      };
    }

    if (isToggle) {
      const nextActive = Number(existing.is_active) === 1 ? 0 : 1;
      await db.prepare(`UPDATE coa_accounts SET is_active = ? WHERE id = ?`).bind(nextActive, existing.id).run();
      return {
        success: true,
        accountCode: existing.account_code,
        isActive: Boolean(nextActive),
        message: nextActive
          ? `Account (${existing.account_code}) အား ပြန်လည်ဖွင့်လှစ်ပြီးပါပြီ။`
          : `Account (${existing.account_code}) အား ပိတ်သိမ်း (Archive) ပြီးပါပြီ။`
      };
    }

    const refChecks = await db.batch(
      LEDGER_TABLES_WITH_COA.map((tbl) =>
        db.prepare(`SELECT 1 as used FROM ${tbl} WHERE coa_id = ? LIMIT 1`).bind(existing.id)
      )
    );
    const isReferenced = refChecks.some((res: any) => Boolean(res?.results?.[0]?.used));

    if (isReferenced) {
      await db.prepare(`UPDATE coa_accounts SET is_active = 0 WHERE id = ?`).bind(existing.id).run();
      return {
        success: true,
        archived: true,
        accountCode: existing.account_code,
        message: `Account (${existing.account_code}) ကို စာရင်းဟောင်းများတွင် သုံးစွဲထားပြီးဖြစ်၍ မှတ်တမ်းမပျက်စေရန် Archive (Inactive) အဖြစ် ပြောင်းလဲသိမ်းဆည်းပြီးပါပြီ။`
      };
    }

    await db.prepare(`DELETE FROM coa_accounts WHERE id = ?`).bind(existing.id).run();
    return {
      success: true,
      deleted: true,
      accountCode: existing.account_code,
      message: `Account (${existing.account_code} - ${existing.category}) အား အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in deleteCOAAccount:", err);
    return {
      success: false,
      message: "COA Account ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message
    };
  }
}

export async function resolveCoaForEntry(db: any, input: any = {}) {
  const uid = String(input.uniqueId || input.uniqueid || "").trim().toUpperCase();
  const rawCat = String(input.category || "").trim();
  const rawSub = String(input.subCategory || input.sub_category || input.accountName || "").trim();
  const rawBook = String(input.bookScope || input.book_scope || input.tableName || "").trim().toUpperCase();
  const debit = parseFloat(input.debit || 0);
  const credit = parseFloat(input.credit || 0);

  let forcedCode: string | null = null;
  if (uid.startsWith("TRANS_")) {
    forcedCode = "9001";
  } else if (uid.startsWith("DAILY_INC_") || (uid.startsWith("INCMAIN_") && !uid.startsWith("INCMAIN_REFUND_"))) {
    forcedCode = "9002";
  } else if (uid.startsWith("INCCASHIER_") && !uid.startsWith("INCCASHIER_REFUND_")) {
    forcedCode = "9002";
  } else if (uid.startsWith("INCMAIN_REFUND_") || uid.startsWith("INCCASHIER_REFUND_")) {
    forcedCode = "9003";
  } else if (uid.startsWith("UNICASHIER_") && !uid.startsWith("UNICASHIER_OFF_")) {
    forcedCode = "9004";
  } else if (uid.startsWith("UNIPROFIT_")) {
    forcedCode = "4201";
  }

  if (forcedCode) {
    const forcedRow = await db.prepare(`SELECT * FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(forcedCode).first();
    if (forcedRow) {
      return {
        coaId: forcedRow.id,
        accountCode: forcedRow.account_code,
        accountType: forcedRow.account_type,
        category: rawCat || forcedRow.category,
        subCategory: rawSub || forcedRow.sub_category,
        isPlImpact: Number(forcedRow.is_pl_impact)
      };
    }
  }

  const explicitCoaId = parseInt(input.coaId || input.coa_id || 0, 10);
  if (explicitCoaId > 0) {
    const byId = await db.prepare(`SELECT * FROM coa_accounts WHERE id = ? LIMIT 1`).bind(explicitCoaId).first();
    if (byId) {
      return {
        coaId: byId.id,
        accountCode: byId.account_code,
        accountType: byId.account_type,
        category: byId.category,
        subCategory: byId.sub_category,
        isPlImpact: Number(byId.is_pl_impact)
      };
    }
  }

  const explicitCode = String(input.accountCode || input.account_code || "").trim();
  if (explicitCode) {
    const byCode = await db.prepare(`SELECT * FROM coa_accounts WHERE account_code = ? LIMIT 1`).bind(explicitCode).first();
    if (byCode) {
      return {
        coaId: byCode.id,
        accountCode: byCode.account_code,
        accountType: byCode.account_type,
        category: byCode.category,
        subCategory: byCode.sub_category,
        isPlImpact: Number(byCode.is_pl_impact)
      };
    }
  }

  let searchCat = rawCat;
  if (searchCat.toLowerCase() === "advance unifrom") searchCat = "Advance Uniform";
  if (searchCat.toLowerCase() === "adv/ref") searchCat = "Adv / Ref";

  const explicitType = String(input.accountType || input.account_type || "").trim().toUpperCase();
  const scopeTokens = normalizeBookScopeToken(rawBook);

  if (searchCat && rawSub) {
    const candidates = await db.prepare(`
      SELECT * FROM coa_accounts
      WHERE LOWER(TRIM(category)) = LOWER(TRIM(?))
        AND LOWER(TRIM(sub_category)) = LOWER(TRIM(?))
      ORDER BY is_active DESC, id ASC
    `).bind(searchCat, rawSub).all();

    const rows = candidates.results || [];
    if (rows.length > 0) {
      const picked =
        rows.find((r: any) => (!explicitType || r.account_type === explicitType) && matchesBookScope(r.book_scope, scopeTokens)) ||
        rows.find((r: any) => !explicitType || r.account_type === explicitType) ||
        rows[0];

      return {
        coaId: picked.id,
        accountCode: picked.account_code,
        accountType: picked.account_type,
        category: picked.category,
        subCategory: picked.sub_category,
        isPlImpact: Number(picked.is_pl_impact)
      };
    }
  }

  if (searchCat) {
    const catCandidates = await db.prepare(`
      SELECT * FROM coa_accounts
      WHERE LOWER(TRIM(category)) = LOWER(TRIM(?))
      ORDER BY is_active DESC,
               CASE WHEN LOWER(sub_category) = 'general' THEN 0 ELSE 1 END ASC,
               id ASC
    `).bind(searchCat).all();

    const rows = catCandidates.results || [];
    if (rows.length > 0) {
      const picked =
        rows.find((r: any) => (!explicitType || r.account_type === explicitType) && matchesBookScope(r.book_scope, scopeTokens)) ||
        rows.find((r: any) => matchesBookScope(r.book_scope, scopeTokens)) ||
        rows[0];

      return {
        coaId: picked.id,
        accountCode: picked.account_code,
        accountType: picked.account_type,
        category: picked.category,
        subCategory: rawSub || picked.sub_category,
        isPlImpact: Number(picked.is_pl_impact)
      };
    }
  }

  const fallbackType = explicitType || (credit > debit ? "EXPENSE" : "REVENUE");
  return {
    coaId: 0,
    accountCode: "",
    accountType: fallbackType,
    category: searchCat || (credit > debit ? "Expense" : "Income"),
    subCategory: rawSub || "",
    isPlImpact: (fallbackType === "REVENUE" || fallbackType === "EXPENSE") ? 1 : 0
  };
}
