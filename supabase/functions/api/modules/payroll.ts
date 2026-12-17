// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - HR PAYROLL & STAFF DIRECTORY MODULE (POSTGRESQL V2.5 HARDENED)
 * File: supabase/functions/api/modules/payroll.ts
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
  autoDetectGender
} from "../core/utils.ts";
import { resolveCoaForEntry } from "./coa.ts";
import { rebuildSummaryTables } from "./settings.ts";

class PayrollBusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollBusinessError";
  }
}

function safeNum(val: any, fallback = 0): number {
  const n = parseAccountingNum(val);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeGradeKey(gradeStr: any): string {
  const s = String(gradeStr || "").trim().toUpperCase().replace(/[\s_-]/g, "");
  if (!s || s === "NON") return "NONE";
  const m = s.match(/^GRADE([A-L])$/);
  return m ? `grade_${m[1].toLowerCase()}` : "NONE";
}

function cleanOptionalDate(val: any): string {
  const s = String(val ?? "").trim();
  return (!s || s === "-" || s.toLowerCase() === "null") ? "" : s;
}

function resolveStaffGender(rawGender: any, rawName: any): "Male" | "Female" {
  const cleanName = String(rawName || "").replace(/^\[.*?\]\s*/, "").trim();
  const autoGen = autoDetectGender(cleanName) === "Female" ? "Female" : "Male";
  const g = String(rawGender || "").trim().toLowerCase();
  if (!g || g === "non") return autoGen;
  if (g === "female" || g === "f" || g === "မ" || g.startsWith("fem")) return "Female";
  if (g === "male" || g === "m" || g === "ကျား" || g.startsWith("mal")) {
    return autoGen === "Female" ? "Female" : "Male";
  }
  return autoGen;
}

export async function getPayrollSettings(db: any, _body: any = {}) {
  try {
    let row = await db.prepare(
      `SELECT * FROM salary_grade_matrix WHERE id = 1 LIMIT 1`
    ).first();

    if (!row) {
      row = {
        id: 1,
        grade_a: 500000, grade_b: 450000, grade_c: 400000, grade_d: 350000,
        grade_e: 300000, grade_f: 280000, grade_g: 260000, grade_h: 240000,
        grade_i: 220000, grade_j: 200000, grade_k: 180000, grade_l: 160000,
        bonus_rate: 0, fund_rate: 0.05, updated_at: new Date().toISOString()
      };
      await db.prepare(`
        INSERT INTO salary_grade_matrix (
          id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g,
          grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at
        ) VALUES (1, 500000, 450000, 400000, 350000, 300000, 280000, 260000, 240000, 220000, 200000, 180000, 160000, 0, 0.05, NOW())
        ON CONFLICT (id) DO NOTHING
      `).run();
    }

    return {
      success: true,
      data: {
        id: row.id,
        gradeA: parseFloat(row.grade_a || 0),
        gradeB: parseFloat(row.grade_b || 0),
        gradeC: parseFloat(row.grade_c || 0),
        gradeD: parseFloat(row.grade_d || 0),
        gradeE: parseFloat(row.grade_e || 0),
        gradeF: parseFloat(row.grade_f || 0),
        gradeG: parseFloat(row.grade_g || 0),
        gradeH: parseFloat(row.grade_h || 0),
        gradeI: parseFloat(row.grade_i || 0),
        gradeJ: parseFloat(row.grade_j || 0),
        gradeK: parseFloat(row.grade_k || 0),
        gradeL: parseFloat(row.grade_l || 0),
        bonusRate: parseFloat(row.bonus_rate || 0),
        fundRate: parseFloat(row.fund_rate ?? 0.05),
        updatedAt: row.updated_at || ""
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updatePayrollSettings(db: any, _session: any, body: any = {}) {
  try {
    const gradeA = Math.max(0, safeNum(body.gradeA));
    const gradeB = Math.max(0, safeNum(body.gradeB));
    const gradeC = Math.max(0, safeNum(body.gradeC));
    const gradeD = Math.max(0, safeNum(body.gradeD));
    const gradeE = Math.max(0, safeNum(body.gradeE));
    const gradeF = Math.max(0, safeNum(body.gradeF));
    const gradeG = Math.max(0, safeNum(body.gradeG));
    const gradeH = Math.max(0, safeNum(body.gradeH));
    const gradeI = Math.max(0, safeNum(body.gradeI));
    const gradeJ = Math.max(0, safeNum(body.gradeJ));
    const gradeK = Math.max(0, safeNum(body.gradeK));
    const gradeL = Math.max(0, safeNum(body.gradeL));
    const bonusRate = Math.max(0, safeNum(body.bonusRate, 0));
    const fundRate = Math.max(0, Math.min(100, safeNum(body.fundRate, 0.05)));

    await db.prepare(`
      INSERT INTO salary_grade_matrix (
        id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g,
        grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
      ON CONFLICT (id) DO UPDATE SET
        grade_a = EXCLUDED.grade_a,
        grade_b = EXCLUDED.grade_b,
        grade_c = EXCLUDED.grade_c,
        grade_d = EXCLUDED.grade_d,
        grade_e = EXCLUDED.grade_e,
        grade_f = EXCLUDED.grade_f,
        grade_g = EXCLUDED.grade_g,
        grade_h = EXCLUDED.grade_h,
        grade_i = EXCLUDED.grade_i,
        grade_j = EXCLUDED.grade_j,
        grade_k = EXCLUDED.grade_k,
        grade_l = EXCLUDED.grade_l,
        bonus_rate = EXCLUDED.bonus_rate,
        fund_rate = EXCLUDED.fund_rate,
        updated_at = NOW()
    `).bind(
      gradeA, gradeB, gradeC, gradeD, gradeE, gradeF,
      gradeG, gradeH, gradeI, gradeJ, gradeK, gradeL,
      bonusRate, fundRate
    ).run();

    return {
      success: true,
      message: "Salary Grade Matrix နှုန်းထားများကို အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStaffData(db: any, body: any = {}, _session: any = null) {
  try {
    const isFullTime = String(body.category || "Full Time").toLowerCase().includes("full");
    const tableName = isFullTime ? "staff_fulltime" : "staff_parttime";

    const forDropdown = body.forDropdown === true || body.forDropdown === "true";
    if (forDropdown) {
      const res = await db.prepare(`
        SELECT staff_id, name, staff_idname, position, category, status, resigned_date,
               total_salary, total_net_amt${isFullTime ? ", bonus, fund, unpaid_bonus, unpaid_fund, salary_grade" : ""}
        FROM ${tableName}
        WHERE LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active'
          AND COALESCE(NULLIF(TRIM(resigned_date), '-'), '') = ''
        ORDER BY staff_id ASC
      `).all();

      const compact = (res.results || []).map((r: any) => ({
        staffId: parseInt(r.staff_id, 10),
        id: parseInt(r.staff_id, 10),
        name: r.name || "",
        staffIdName: r.staff_idname || `${isFullTime ? "FID" : "PID"} ${String(r.staff_id).padStart(3, "0")} ${r.name}`,
        position: r.position || "",
        category: r.category || (isFullTime ? "Full Time" : "Part Time"),
        totalSalary: parseFloat(r.total_salary || 0),
        totalNetAmt: parseFloat(r.total_net_amt || 0),
        ...(isFullTime ? {
          bonus: parseFloat(r.bonus || 0),
          fund: parseFloat(r.fund || 0),
          unpaidBonus: parseFloat(r.unpaid_bonus || 0),
          unpaidFund: parseFloat(r.unpaid_fund || 0),
          salaryGrade: r.salary_grade || "Non"
        } : {})
      }));
      return { success: true, data: compact };
    }

    const isExport = body.isExport === true || body.isExport === "true";
    const page = Math.max(1, parseInt(body.page || 1, 10));
    const limit = isExport
      ? 5000
      : Math.min(200, Math.max(1, parseInt(body.limit || 20, 10)));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim();
    const statusFilter = String(body.status || "ALL").trim();

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (statusFilter && statusFilter.toUpperCase() !== "ALL") {
      whereClauses.push(`LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = LOWER(?)`);
      params.push(statusFilter);
    }

    if (searchVal) {
      const numMatch = searchVal.match(/^\s*(?:[FP]ID\s*[-:\s]*)?(\d+)\s*$/i);
      if (numMatch) {
        whereClauses.push(`(staff_id = ? OR name ILIKE ? OR staff_idname ILIKE ?)`);
        const sid = parseInt(numMatch[1], 10);
        const pad3 = String(sid).padStart(3, "0");
        params.push(sid, `%${pad3}%`, `%${pad3}%`);
      } else {
        const p = `%${searchVal}%`;
        whereClauses.push(`(name ILIKE ? OR staff_idname ILIKE ? OR position ILIKE ? OR phone_no ILIKE ?)`);
        params.push(p, p, p, p);
      }
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    // Pipelined / Sequential queries prevent socket deadlock (Fixes HTTP 546)
    let rowsRes: any = null;
    let statsRes: any = null;

    const qRows = db.prepare(`
      SELECT * FROM ${tableName}
      ${whereSql}
      ORDER BY staff_id ASC
      LIMIT ? OFFSET ?
    `).bind(...params, limit, offset);

    const qStats = db.prepare(`
      SELECT
        COUNT(id) as total_count,
        COALESCE(SUM(CASE WHEN LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active' AND COALESCE(NULLIF(TRIM(resigned_date), '-'), '') = '' THEN 1 ELSE 0 END), 0) as active_count,
        COALESCE(SUM(CASE WHEN LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active' AND COALESCE(NULLIF(TRIM(resigned_date), '-'), '') = '' THEN total_net_amt ELSE 0 END), 0) as total_net_amt,
        COALESCE(SUM(CASE WHEN LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active' AND COALESCE(NULLIF(TRIM(resigned_date), '-'), '') = '' AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%') THEN 1 ELSE 0 END), 0) as male_count,
        COALESCE(SUM(CASE WHEN LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active' AND COALESCE(NULLIF(TRIM(resigned_date), '-'), '') = '' AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%') THEN 1 ELSE 0 END), 0) as female_count
      FROM ${tableName}
      ${whereSql}
    `).bind(...params);

    if (typeof db.batch === "function") {
      const bRes = await db.batch([qRows, qStats]);
      rowsRes = bRes[0];
      statsRes = bRes[1]?.results?.[0] || {};
    } else {
      rowsRes = await qRows.all();
      statsRes = (await qStats.first()) || {};
    }

    const rows = (rowsRes?.results || []).map((r: any) => {
      const prefix = isFullTime ? "FID" : "PID";
      const sid = parseInt(r.staff_id, 10);
      const padId = `${prefix}-${String(sid).padStart(3, "0")}`;
      const cleanResigned = cleanOptionalDate(r.resigned_date);
      const resolvedGender = resolveStaffGender(r.gender, r.name || r.staff_idname);
      const resolvedStatus = cleanResigned ? "Inactive" : (r.status || "Active");

      const baseObj = {
        id: sid,
        staffId: sid,
        staffIdFormatted: padId,
        joinDate: r.join_date || "",
        category: r.category || (isFullTime ? "Full Time" : "Part Time"),
        name: r.name || "",
        staffIdName: r.staff_idname || `${prefix} ${String(sid).padStart(3, "0")} ${r.name}`,
        education: r.education || "-",
        position: r.position || "-",
        totalSalary: parseFloat(r.total_salary || 0),
        totalNetAmt: parseFloat(r.total_net_amt || 0),
        resignedDate: cleanResigned,
        status: resolvedStatus,
        gender: resolvedGender,
        nrcNo: r.nrc_no || "-",
        bankAccount: r.bank_account || "-",
        phoneNo: r.phone_no || "-",
        email: r.email || "-",
        uniqueId: r.uniqueid
      };

      if (isFullTime) {
        return {
          ...baseObj,
          salaryGrade: r.salary_grade || "Non",
          workingDays: parseFloat(r.working_days ?? 26),
          basicAmt: parseFloat(r.basic_amt || 0),
          extraAmt: parseFloat(r.extra_amt || 0),
          bonus: parseFloat(r.bonus || 0),
          fund: parseFloat(r.fund || 0),
          fundDate: cleanOptionalDate(r.fund_date),
          unpaidBonus: parseFloat(r.unpaid_bonus || 0),
          unpaidFund: parseFloat(r.unpaid_fund || 0)
        };
      }
      return baseObj;
    });

    const totalRows = parseInt(statsRes.total_count || rows.length, 10);
    const activeCount = parseInt(statsRes.active_count || 0, 10);
    const totalNetAmt = Math.round(parseFloat(statsRes.total_net_amt || 0) * 100) / 100;
    let maleCount = parseInt(statsRes.male_count || 0, 10);
    let femaleCount = parseInt(statsRes.female_count || 0, 10);

    const unknownGender = Math.max(0, activeCount - maleCount - femaleCount);
    if (unknownGender > 0) {
      for (const r of rows) {
        if (r.status === "Inactive" || r.resignedDate) continue;
        if (r.gender === "Female") femaleCount++;
        else maleCount++;
      }
    }

    return {
      success: true,
      category: isFullTime ? "Full Time" : "Part Time",
      data: rows,
      stats: {
        activeCount,
        totalNetAmt,
        maleCount,
        femaleCount
      },
      totalRows,
      page,
      limit
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveStaffEntry(db: any, session: any, body: any = {}) {
  try {
    const isFullTime = String(body.category || "Full Time").toLowerCase().includes("full");
    const tableName = isFullTime ? "staff_fulltime" : "staff_parttime";
    const prefix = isFullTime ? "FID" : "PID";

    const name = String(body.name || "").trim();
    if (!name) return { success: false, message: "ဝန်ထမ်းအမည် ထည့်သွင်းပေးပါ။" };

    const joinDate = getMyanmarDateString(body.joinDate);
    const position = String(body.position || "General").trim();
    const education = String(body.education || "Degree").trim();
    const gender = resolveStaffGender(body.gender, name);
    const resignedDate = cleanOptionalDate(body.resignedDate);
    const status = resignedDate ? "Inactive" : (body.status || "Active");
    const uniqueId = body.uniqueId || generateUniqueId(prefix);

    let calculatedTotalSalary = 0;
    let calculatedTotalNet = 0;
    let basicAmt = 0;
    let extraAmt = 0;
    let bonus = 0;
    let fund = 0;
    let salaryGrade = "Non";
    let workingDays = 26;

    if (isFullTime) {
      salaryGrade = String(body.salaryGrade || "Non").trim();
      const settings = (await getPayrollSettings(db)).data || {};
      const gradeKey = normalizeGradeKey(salaryGrade);

      let gradeDefaultBasic = 0;
      if (gradeKey !== "NONE") {
        const camelKey = gradeKey.replace(/_([a-l])$/, (_m, c) => c.toUpperCase());
        gradeDefaultBasic = parseFloat(settings[camelKey] ?? settings[gradeKey] ?? 0);
      }

      basicAmt = body.basicAmt !== undefined ? safeNum(body.basicAmt) : gradeDefaultBasic;
      extraAmt = safeNum(body.extraAmt, 0);
      workingDays = body.workingDays !== undefined ? safeNum(body.workingDays, 26) : 26;

      if (resignedDate) {
        calculatedTotalSalary = 0;
        bonus = 0;
        fund = 0;
        calculatedTotalNet = 0;
      } else {
        calculatedTotalSalary = body.totalSalary !== undefined
          ? safeNum(body.totalSalary)
          : Math.round((basicAmt + extraAmt) * (workingDays / 26));

        const fixedBonusSetting = parseFloat(settings.bonusRate ?? 0);
        const rawFundRate = parseFloat(settings.fundRate ?? 0.05);
        const fundRateDecimal = rawFundRate > 1 ? rawFundRate / 100 : rawFundRate;

        bonus = body.bonus !== undefined ? safeNum(body.bonus) : fixedBonusSetting;
        fund = body.fund !== undefined ? safeNum(body.fund) : Math.round(calculatedTotalSalary * fundRateDecimal);
        calculatedTotalNet = body.totalNetAmt !== undefined
          ? safeNum(body.totalNetAmt)
          : (calculatedTotalSalary + bonus + fund);
      }
    } else {
      calculatedTotalSalary = resignedDate ? 0 : safeNum(body.totalSalary, 0);
      calculatedTotalNet = resignedDate ? 0 : safeNum(body.totalNetAmt, calculatedTotalSalary);
    }

    const sql = getSqlClient();
    const result = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`seq:staff:${tableName}`}))`;

      let staffId = parseInt(body.staffId, 10);
      if (!staffId || isNaN(staffId)) {
        const lastRow = await tx`
          SELECT staff_id FROM ${tx(tableName)} ORDER BY staff_id DESC LIMIT 1
        `;
        staffId = lastRow[0]?.staff_id ? parseInt(lastRow[0].staff_id, 10) + 1 : 1;
      }

      const formattedId = `${prefix}-${String(staffId).padStart(3, "0")}`;
      const staffIdName = `${prefix} ${String(staffId).padStart(3, "0")} ${name}`;
      const createdByName = session?.name || "HR Admin";

      if (isFullTime) {
        await tx`
          INSERT INTO staff_fulltime (
            join_date, category, staff_id, name, staff_idname, education, position,
            salary_grade, working_days, basic_amt, extra_amt, total_salary, bonus,
            fund, total_net_amt, resigned_date, status, gender, nrc_no, bank_account,
            phone_no, email, fund_date, unpaid_bonus, unpaid_fund, created_by, uniqueid
          ) VALUES (
            ${joinDate}, 'Full Time', ${staffId}, ${name}, ${staffIdName}, ${education}, ${position},
            ${salaryGrade}, ${workingDays}, ${basicAmt}, ${extraAmt}, ${calculatedTotalSalary}, ${bonus},
            ${fund}, ${calculatedTotalNet}, ${resignedDate}, ${status}, ${gender},
            ${body.nrcNo || ""}, ${body.bankAccount || ""}, ${body.phoneNo || ""}, ${body.email || ""},
            ${cleanOptionalDate(body.fundDate)}, ${safeNum(body.unpaidBonus, 0)}, ${safeNum(body.unpaidFund, 0)},
            ${createdByName}, ${uniqueId}
          )
        `;
      } else {
        await tx`
          INSERT INTO staff_parttime (
            join_date, category, staff_id, name, staff_idname, education, position,
            total_salary, total_net_amt, resigned_date, status, gender, nrc_no,
            bank_account, phone_no, email, created_by, uniqueid
          ) VALUES (
            ${joinDate}, 'Part Time', ${staffId}, ${name}, ${staffIdName}, ${education}, ${position},
            ${calculatedTotalSalary}, ${calculatedTotalNet}, ${resignedDate}, ${status}, ${gender},
            ${body.nrcNo || ""}, ${body.bankAccount || ""}, ${body.phoneNo || ""}, ${body.email || ""},
            ${createdByName}, ${uniqueId}
          )
        `;
      }

      return { staffId, formattedId };
    });

    return {
      success: true,
      staffId: result.staffId,
      staffIdFormatted: result.formattedId,
      message: `${name} ၏ အချက်အလက်များ သိမ်းဆည်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function updateStaffEntry(db: any, _session: any, body: any = {}) {
  try {
    const isFullTime = String(body.category || "Full Time").toLowerCase().includes("full");
    const tableName = isFullTime ? "staff_fulltime" : "staff_parttime";
    const prefix = isFullTime ? "FID" : "PID";

    const uniqueId = String(body.uniqueId || body.uniqueid || "").trim();
    const rawStaffId = parseInt(body.staffId || body.id, 10);

    let existing: any = null;
    if (uniqueId) {
      existing = await db.prepare(`SELECT * FROM ${tableName} WHERE uniqueid = ? LIMIT 1`).bind(uniqueId).first();
    }
    if (!existing && rawStaffId && !isNaN(rawStaffId)) {
      existing = await db.prepare(`SELECT * FROM ${tableName} WHERE staff_id = ? LIMIT 1`).bind(rawStaffId).first();
    }
    if (!existing) {
      return { success: false, message: "ပြင်ဆင်မည့် ဝန်ထမ်း ရှာမတွေ့ပါ။" };
    }

    const staffId = parseInt(existing.staff_id, 10);
    const name = String(body.name || "").trim();
    if (!name) return { success: false, message: "ဝန်ထမ်းအမည် ထည့်သွင်းပေးပါ။" };

    const joinDate = getMyanmarDateString(body.joinDate || existing.join_date);
    const position = String(body.position || existing.position || "General").trim();
    const education = String(body.education || existing.education || "Degree").trim();
    const gender = resolveStaffGender(body.gender || existing.gender, name);
    const resignedDate = body.resignedDate !== undefined
      ? cleanOptionalDate(body.resignedDate)
      : cleanOptionalDate(existing.resigned_date);
    const status = resignedDate ? "Inactive" : (body.status || "Active");
    const staffIdName = `${prefix} ${String(staffId).padStart(3, "0")} ${name}`;

    if (isFullTime) {
      const salaryGrade = String(body.salaryGrade || existing.salary_grade || "Non").trim();
      const settings = (await getPayrollSettings(db)).data || {};
      const gradeKey = normalizeGradeKey(salaryGrade);

      let gradeDefaultBasic = parseFloat(existing.basic_amt || 0);
      if (gradeKey !== "NONE") {
        const camelKey = gradeKey.replace(/_([a-l])$/, (_m, c) => c.toUpperCase());
        if (settings[camelKey] !== undefined) gradeDefaultBasic = parseFloat(settings[camelKey] || 0);
      }

      const basicAmt = body.basicAmt !== undefined ? safeNum(body.basicAmt) : gradeDefaultBasic;
      const extraAmt = body.extraAmt !== undefined ? safeNum(body.extraAmt) : parseFloat(existing.extra_amt || 0);
      const workingDays = body.workingDays !== undefined ? safeNum(body.workingDays) : parseFloat(existing.working_days ?? 26);

      let calculatedTotalSalary = 0;
      let bonus = 0;
      let fund = 0;
      let calculatedTotalNet = 0;

      if (!resignedDate) {
        calculatedTotalSalary = body.totalSalary !== undefined
          ? safeNum(body.totalSalary)
          : Math.round((basicAmt + extraAmt) * (workingDays / 26));

        const fixedBonusSetting = parseFloat(settings.bonusRate ?? 0);
        const rawFundRate = parseFloat(settings.fundRate ?? 0.05);
        const fundRateDecimal = rawFundRate > 1 ? rawFundRate / 100 : rawFundRate;

        bonus = body.bonus !== undefined ? safeNum(body.bonus) : fixedBonusSetting;
        fund = body.fund !== undefined ? safeNum(body.fund) : Math.round(calculatedTotalSalary * fundRateDecimal);
        calculatedTotalNet = body.totalNetAmt !== undefined
          ? safeNum(body.totalNetAmt)
          : (calculatedTotalSalary + bonus + fund);
      }

      await db.prepare(`
        UPDATE staff_fulltime
        SET join_date = ?, name = ?, staff_idname = ?, education = ?, position = ?,
            salary_grade = ?, working_days = ?, basic_amt = ?, extra_amt = ?,
            total_salary = ?, bonus = ?, fund = ?, total_net_amt = ?, resigned_date = ?,
            status = ?, gender = ?, nrc_no = ?, bank_account = ?, phone_no = ?, email = ?,
            fund_date = ?, unpaid_bonus = ?, unpaid_fund = ?
        WHERE id = ?
      `).bind(
        joinDate, name, staffIdName, education, position,
        salaryGrade, workingDays, basicAmt, extraAmt,
        calculatedTotalSalary, bonus, fund, calculatedTotalNet, resignedDate,
        status, gender,
        body.nrcNo !== undefined ? String(body.nrcNo || "") : cleanOptionalDate(existing.nrc_no),
        body.bankAccount !== undefined ? String(body.bankAccount || "") : cleanOptionalDate(existing.bank_account),
        body.phoneNo !== undefined ? String(body.phoneNo || "") : cleanOptionalDate(existing.phone_no),
        body.email !== undefined ? String(body.email || "") : cleanOptionalDate(existing.email),
        body.fundDate !== undefined ? cleanOptionalDate(body.fundDate) : cleanOptionalDate(existing.fund_date),
        body.unpaidBonus !== undefined ? safeNum(body.unpaidBonus) : parseFloat(existing.unpaid_bonus || 0),
        body.unpaidFund !== undefined ? safeNum(body.unpaidFund) : parseFloat(existing.unpaid_fund || 0),
        existing.id
      ).run();
    } else {
      const calculatedTotalSalary = resignedDate
        ? 0
        : (body.totalSalary !== undefined ? safeNum(body.totalSalary) : parseFloat(existing.total_salary || 0));
      const calculatedTotalNet = resignedDate
        ? 0
        : (body.totalNetAmt !== undefined ? safeNum(body.totalNetAmt) : calculatedTotalSalary);

      await db.prepare(`
        UPDATE staff_parttime
        SET join_date = ?, name = ?, staff_idname = ?, education = ?, position = ?,
            total_salary = ?, total_net_amt = ?, resigned_date = ?, status = ?,
            gender = ?, nrc_no = ?, bank_account = ?, phone_no = ?, email = ?
        WHERE id = ?
      `).bind(
        joinDate, name, staffIdName, education, position,
        calculatedTotalSalary, calculatedTotalNet, resignedDate,
        status, gender,
        body.nrcNo !== undefined ? String(body.nrcNo || "") : cleanOptionalDate(existing.nrc_no),
        body.bankAccount !== undefined ? String(body.bankAccount || "") : cleanOptionalDate(existing.bank_account),
        body.phoneNo !== undefined ? String(body.phoneNo || "") : cleanOptionalDate(existing.phone_no),
        body.email !== undefined ? String(body.email || "") : cleanOptionalDate(existing.email),
        existing.id
      ).run();
    }

    return {
      success: true,
      staffId,
      message: `${name} ၏ အချက်အလက်များ အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function deleteStaffEntry(db: any, _session: any, body: any = {}) {
  try {
    const isFullTime = String(body.category || "Full Time").toLowerCase().includes("full");
    const tableName = isFullTime ? "staff_fulltime" : "staff_parttime";
    const prefix = isFullTime ? "FID" : "PID";

    const uniqueId = String(body.uniqueId || body.uniqueid || "").trim();
    const rawStaffId = parseInt(body.staffId || body.id, 10);

    let existing: any = null;
    if (uniqueId) {
      existing = await db.prepare(`SELECT id, staff_id FROM ${tableName} WHERE uniqueid = ? LIMIT 1`).bind(uniqueId).first();
    }
    if (!existing && rawStaffId && !isNaN(rawStaffId)) {
      existing = await db.prepare(`SELECT id, staff_id FROM ${tableName} WHERE staff_id = ? LIMIT 1`).bind(rawStaffId).first();
    }
    if (!existing) {
      return { success: false, message: "ဖျက်သိမ်းမည့် ဝန်ထမ်း ရှာမတွေ့ပါ။" };
    }

    const staffIdStr = String(existing.staff_id);
    const paddedCode = `${prefix} ${staffIdStr.padStart(3, "0")}`;
    const hasPayrollRows = await db.prepare(
      `SELECT 1 as ok FROM payroll WHERE TRIM(COALESCE(CAST(staff_id AS TEXT), '')) IN (?, ?) LIMIT 1`
    ).bind(staffIdStr, paddedCode).first();

    if (hasPayrollRows) {
      return {
        success: false,
        message: "ဖျက်သိမ်းခွင့် မရှိပါ! ဤဝန်ထမ်းအမည်ဖြင့် လစာစာရင်း (Payroll) များ ရှိနေသောကြောင့် စာရင်းမပျက်စေရန် 'Resigned Date' (အလုပ်ထွက်ရက်) ထည့်၍သာ ပြောင်းလဲပေးပါ။"
      };
    }

    await db.prepare(`DELETE FROM ${tableName} WHERE id = ?`).bind(existing.id).run();
    return { success: true, message: "ဝန်ထမ်းမှတ်တမ်းအား ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveHrPayrollForm(db: any, session: any, body: any = {}) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const my = getMonthYearLabel(entryDate);
    const fy = normalizeFyStr(body.fy || calculateAcademicFyFromDate(entryDate));

    const category = String(body.category || "Full Time Salary").trim();
    const subCategory = String(body.subCategory || "General Salary").trim();
    const rawStaffIdStr = String(body.staffId || "").trim();
    const staffNumMatch = rawStaffIdStr.match(/\d+/);
    const staffIdNum = staffNumMatch ? parseInt(staffNumMatch[0], 10) : null;
    const staffIdToSave = (!rawStaffIdStr || rawStaffIdStr.toLowerCase() === "normal") ? "Normal" : rawStaffIdStr;

    const method = String(body.method || "Bank").trim() || "Bank";
    const debit = safeNum(body.debit, 0);
    const credit = safeNum(body.credit, 0);
    const transfer = String(body.transfer || "-").trim();
    const uniqueId = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("SAL");

    if (debit <= 0 && credit <= 0) {
      return { success: false, message: "Debit သို့မဟုတ် Credit ပမာဏ အနည်းဆုံးတစ်ခု ထည့်သွင်းပေးပါ။" };
    }

    const coaResolved = await resolveCoaForEntry(db, {
      uniqueId,
      coaId: body.coaId,
      accountCode: body.accountCode,
      accountType: body.accountType,
      category,
      subCategory,
      bookScope: "PAYROLL",
      debit,
      credit
    });

    const isBonusPayout = category === "Full Time Bonus";
    const isFundPayout = category === "Full Time Fund";

    const sql = getSqlClient();
    const txResult = await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`payroll:${fy}`}))`;

      if (staffIdNum && (isBonusPayout || isFundPayout)) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`staff_accrual:${staffIdNum}`}))`;

        const staffRows = await tx`
          SELECT staff_id, name, unpaid_bonus, unpaid_fund
          FROM staff_fulltime
          WHERE staff_id = ${staffIdNum}
          FOR UPDATE
        `;
        const staff = staffRows[0];
        if (!staff) {
          throw new PayrollBusinessError(`Full Time Staff ID (${staffIdNum}) ရှာမတွေ့ပါ။`);
        }

        const payoutAmt = credit > 0 ? credit : debit;
        if (isBonusPayout) {
          const curUnpaidBonus = parseFloat(staff.unpaid_bonus || 0);
          if (payoutAmt > curUnpaidBonus) {
            throw new PayrollBusinessError(
              `ထုတ်ပေးငွေ ကျော်လွန်နေပါသည်! ဝန်ထမ်း ${staff.name} တွင် ရရှိရန်ကျန် အပိုဆုကြေး (${curUnpaidBonus.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${payoutAmt.toLocaleString("en-US")} MMK) ထုတ်ပေး၍ မရပါ။`
            );
          }
          await tx`
            UPDATE staff_fulltime
            SET unpaid_bonus = ROUND(GREATEST(0, (unpaid_bonus - ${payoutAmt}))::numeric, 2)
            WHERE staff_id = ${staffIdNum}
          `;
        } else if (isFundPayout) {
          const curUnpaidFund = parseFloat(staff.unpaid_fund || 0);
          if (payoutAmt > curUnpaidFund) {
            throw new PayrollBusinessError(
              `ထုတ်ပေးငွေ ကျော်လွန်နေပါသည်! ဝန်ထမ်း ${staff.name} တွင် စုဆောင်းငွေ လက်ကျန် (${curUnpaidFund.toLocaleString("en-US")} MMK) သာ ရှိသဖြင့် (${payoutAmt.toLocaleString("en-US")} MMK) ထုတ်ပေး၍ မရပါ။`
            );
          }
          await tx`
            UPDATE staff_fulltime
            SET unpaid_fund = ROUND(GREATEST(0, (unpaid_fund - ${payoutAmt}))::numeric, 2)
            WHERE staff_id = ${staffIdNum}
          `;
        }
      }

      const existingRows = await tx`
        SELECT id, no, vr_no FROM payroll WHERE uniqueid = ${uniqueId} LIMIT 1
      `;
      let noSal: number;
      let vrSal: string;

      if (existingRows[0]) {
        noSal = existingRows[0].no;
        vrSal = existingRows[0].vr_no || body.vrNo || await generateVoucherNo(db, "payroll", "SAL", entryDate);
        await tx`DELETE FROM payroll WHERE uniqueid = ${uniqueId}`;
      } else {
        noSal = await generateFyNo(db, "payroll", fy);
        vrSal = body.vrNo || await generateVoucherNo(db, "payroll", "SAL", entryDate);
      }

      const createdByName = session?.name || "HR Admin";
      const desc = body.description || `${category} Payout - Staff ID: ${staffIdToSave}`;

      await tx`
        INSERT INTO payroll (
          no, date, category, sub_category, staff_id, description, method,
          debit, credit, balances, unpaid_bonus, unpaid_fund, transfer,
          vr_no, my, fy, book_name, coa_id, account_code, account_type, created_by, uniqueid
        ) VALUES (
          ${noSal}, ${entryDate}, ${category}, ${subCategory}, ${staffIdToSave}, ${desc}, ${method},
          ${debit}, ${credit}, 0, ${safeNum(body.unpaidBonus, 0)}, ${safeNum(body.unpaidFund, 0)}, ${transfer},
          ${vrSal}, ${my}, ${fy}, 'HR Payroll Exp Book', ${coaResolved.coaId},
          ${coaResolved.accountCode || body.accountCode || ""},
          ${coaResolved.accountType || body.accountType || "EXPENSE"}, ${createdByName}, ${uniqueId}
        )
      `;

      return { noSal, vrSal };
    });

    await recalculateLedgerBalances(db, "payroll", fy, entryDate, { fromNo: txResult.noSal });
    await rebuildSummaryTables(db, ["payroll"]);

    return {
      success: true,
      uniqueId,
      vrNo: txResult.vrSal,
      message: "HR Payroll စာရင်း အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    if (err?.name === "PayrollBusinessError") {
      return { success: false, message: err.message };
    }
    return { success: false, message: err.message };
  }
}
