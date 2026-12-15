// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - HR PAYROLL & STAFF DIRECTORY MODULE (POSTGRESQL V2.2)
 * File: supabase/functions/api/modules/payroll.ts
 */

import {
  getMyanmarDateString,
  getMonthYearLabel,
  normalizeFyStr,
  parseAccountingNum,
  autoDetectGender,
  generateVoucherNo,
  generateFyNo,
  allocateAtomicSeq,
  recalculateLedgerBalances,
  generateUniqueId
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";
import { resolveCoaForEntry } from "./coa.ts";

function calculateFundDate(joinDateStr: string): string {
  if (!joinDateStr) return "";
  const d = new Date(joinDateStr);
  if (isNaN(d.getTime())) return "";
  d.setFullYear(d.getFullYear() + 3);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export async function getStaffData(db: any, body: any, userSession: any) {
  try {
    const normRole = String(userSession?.role || "Viewer").trim().toLowerCase().replace(/[\s_-]/g, "");
    if (!["owner", "viewer", "admin", "finance", "hr", "hrstaff"].includes(normRole)) {
      return { success: false, message: "Staff စာရင်း ကြည့်ရှုခွင့် မရှိပါ။" };
    }

    const isPartTime = String(body.category || "").toLowerCase().includes("part");
    const table = isPartTime ? "staff_parttime" : "staff_fulltime";
    const searchVal = String(body.searchVal || "").trim();
    const fromJoinDate = String(body.fromDate || body.fromJoinDate || "").trim();
    const toJoinDate = String(body.toDate || body.toJoinDate || "").trim();
    const statusFilter = String(body.status || "").trim().toLowerCase();
    const isExport = body.isExport === true || body.isExport === "true";
    const forDropdown = body.forDropdown === true || body.forDropdown === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : 1000;
    const defaultLimit = (isExport || forDropdown) ? 1000 : 20;
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || defaultLimit, 10) || defaultLimit));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (searchVal) {
      whereClauses.push(`(name ILIKE ? OR staff_idname ILIKE ? OR CAST(staff_id AS TEXT) ILIKE ? OR position ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }
    if (fromJoinDate) {
      whereClauses.push(`join_date >= ?`);
      params.push(fromJoinDate);
    }
    if (toJoinDate) {
      whereClauses.push(`join_date <= ?`);
      params.push(toJoinDate);
    }
    if (statusFilter === "active") {
      whereClauses.push(`LOWER(COALESCE(status, 'Active')) = 'active' AND COALESCE(resigned_date, '') = ''`);
    } else if (statusFilter === "inactive") {
      whereClauses.push(`(LOWER(COALESCE(status, 'Active')) != 'active' OR COALESCE(resigned_date, '') != '')`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const netExpr = isPartTime ? `COALESCE(total_salary, 0)` : `COALESCE(total_net_amt, total_salary, 0)`;

    const dataCols = isPartTime
      ? `id, no, join_date, category, staff_id, name, staff_idname, education, position,
         total_salary, total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no, email, uniqueid`
      : `id, no, join_date, category, staff_id, name, staff_idname, education, position,
         salary_grade, working_days, basic_amt, extra_amt, total_salary, bonus, fund, total_net_amt,
         resigned_date, status, gender, nrc_no, bank_account, phone_no, email, fund_date, unpaid_bonus, unpaid_fund, uniqueid`;

    const [kpiRow, rowsRes] = await db.batch([
      db.prepare(`
        SELECT
          COUNT(id) as "totalRows",
          COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, 'Active')) = 'active' AND COALESCE(resigned_date, '') = '' THEN 1 ELSE 0 END), 0) as "activeCount",
          COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, 'Active')) = 'active' AND COALESCE(resigned_date, '') = '' THEN ${netExpr} ELSE 0 END), 0) as "totalNetAmt",
          COALESCE(SUM(CASE
            WHEN LOWER(COALESCE(status, 'Active')) = 'active' AND COALESCE(resigned_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, 'Male'))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%')
            THEN 1 ELSE 0 END), 0) as "maleCount",
          COALESCE(SUM(CASE
            WHEN LOWER(COALESCE(status, 'Active')) = 'active' AND COALESCE(resigned_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
            THEN 1 ELSE 0 END), 0) as "femaleCount"
        FROM ${table}
        ${whereSql}
      `).bind(...params),

      db.prepare(`
        SELECT ${dataCols}
        FROM ${table}
        ${whereSql}
        ORDER BY id DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset)
    ]);

    const kpi = kpiRow?.results?.[0] || {};
    const rawStaffList = rowsRes?.results || [];
    const canSeeSensitive = ["owner", "admin", "finance", "hr", "hrstaff"].includes(normRole);

    const staffList = rawStaffList.map((item: any) => {
      const resignedDate = item.resigned_date || "";
      const isInactive = String(item.status || "").toLowerCase() === "inactive" || Boolean(resignedDate);
      const finalStatus = isInactive ? "Inactive" : "Active";

      if (!canSeeSensitive) {
        return {
          id: item.id, no: item.no, joinDate: item.join_date || "", category: item.category || "",
          staffId: item.staff_id || "", name: item.name || "", staffIdName: item.staff_idname || "",
          education: item.education || "", position: item.position || "", status: finalStatus,
          gender: item.gender || "Male", phoneNo: item.phone_no || "", email: item.email || "",
          salaryGrade: "***", workingDays: 0, basicAmt: 0, extraAmt: 0, totalSalary: 0,
          bonus: 0, fund: 0, totalNetAmt: 0, resignedDate, nrcNo: "***", bankAccount: "***",
          fundDate: "", unpaidBonus: 0, unpaidFund: 0, uniqueId: "***"
        };
      }

      return {
        id: item.id,
        no: item.no,
        joinDate: item.join_date || "",
        category: item.category || "",
        staffId: item.staff_id || "",
        name: item.name || "",
        staffIdName: item.staff_idname || "",
        education: item.education || "",
        position: item.position || "",
        salaryGrade: item.salary_grade || "",
        workingDays: parseFloat(item.working_days !== undefined ? item.working_days : 26),
        basicAmt: parseFloat(item.basic_amt || 0),
        extraAmt: parseFloat(item.extra_amt || 0),
        totalSalary: parseFloat(item.total_salary || 0),
        bonus: parseFloat(item.bonus || 0),
        fund: parseFloat(item.fund || 0),
        totalNetAmt: parseFloat(item.total_net_amt || 0),
        resignedDate,
        status: finalStatus,
        gender: item.gender || "Male",
        nrcNo: item.nrc_no || "",
        bankAccount: item.bank_account || "",
        phoneNo: item.phone_no || "",
        email: item.email || "",
        fundDate: item.fund_date || "",
        unpaidBonus: parseFloat(item.unpaid_bonus || 0),
        unpaidFund: parseFloat(item.unpaid_fund || 0),
        uniqueId: item.uniqueid || `STF_${item.id}`
      };
    });

    return {
      success: true,
      data: staffList,
      totalRows: parseInt(kpi.totalRows || 0, 10),
      page,
      limit,
      stats: {
        activeCount: parseInt(kpi.activeCount || 0, 10),
        totalNetAmt: canSeeSensitive ? parseFloat(kpi.totalNetAmt || 0) : 0,
        maleCount: parseInt(kpi.maleCount || 0, 10),
        femaleCount: parseInt(kpi.femaleCount || 0, 10)
      }
    };
  } catch (err: any) {
    console.error("Error in getStaffData:", err);
    return { success: false, message: "Staff စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function saveStaffEntry(db: any, userSession: any, body: any) {
  try {
    const isPartTime = String(body.category || "").toLowerCase().includes("part");
    const table = isPartTime ? "staff_parttime" : "staff_fulltime";
    const prefix = isPartTime ? "PID" : "FID";

    const isPrivilegedAdmin = ["Owner", "Admin"].includes(userSession?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport);

    const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("STF");

    const existingCheck = await db.prepare(`SELECT id, staff_id FROM ${table} WHERE uniqueid = ?`).bind(uniqueid).first();
    if (existingCheck && !body.isUpdate && !isMigration) {
      return {
        success: true,
        message: "ဤဝန်ထမ်းမှတ်တမ်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        staffId: existingCheck.staff_id,
        uniqueId: uniqueid
      };
    }

    let staffIdNum = parseInt(body.staffId || body.id, 10);
    if (!staffIdNum || isNaN(staffIdNum)) {
      staffIdNum = await allocateAtomicSeq(db, `staff_id:${table}`, async () => {
        const maxRow = await db.prepare(`SELECT MAX(staff_id::INTEGER) as max_id FROM ${table}`).first();
        return maxRow && maxRow.max_id ? parseInt(maxRow.max_id, 10) : 0;
      });
    }

    const paddedId = String(staffIdNum).padStart(3, "0");
    const staffName = String(body.name || "").trim();
    const staffIdName = `${prefix} ${paddedId} ${staffName}`;

    const joinDateVal = getMyanmarDateString(body.joinDate);
    const computedFundDate = body.fundDate || calculateFundDate(joinDateVal);

    const resignedDateVal = String(body.resignedDate || body.resigned_date || "").trim();
    const computedStatus = resignedDateVal ? "Inactive" : (body.status || "Active");
    const genderVal = body.gender || autoDetectGender(staffName);

    const assignedNo = (isMigration && body.no) ? parseInt(body.no, 10) : staffIdNum;

    if (isPartTime) {
      await db.prepare(`
        INSERT INTO staff_parttime (
          no, join_date, category, staff_id, name, staff_idname, education, position,
          total_salary, total_net_amt, resigned_date, status, gender, nrc_no,
          bank_account, phone_no, email, created_by, created_at, uniqueid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
        ON CONFLICT (uniqueid) DO UPDATE SET
          join_date = EXCLUDED.join_date, name = EXCLUDED.name, staff_idname = EXCLUDED.staff_idname,
          education = EXCLUDED.education, position = EXCLUDED.position,
          total_salary = EXCLUDED.total_salary, total_net_amt = EXCLUDED.total_net_amt,
          resigned_date = EXCLUDED.resigned_date, status = EXCLUDED.status,
          gender = EXCLUDED.gender, nrc_no = EXCLUDED.nrc_no, bank_account = EXCLUDED.bank_account,
          phone_no = EXCLUDED.phone_no, email = EXCLUDED.email
      `).bind(
        assignedNo, joinDateVal, "Part Time", staffIdNum, staffName, staffIdName,
        body.education || "", body.position || "",
        parseAccountingNum(body.totalSalary), parseAccountingNum(body.totalNetAmt),
        resignedDateVal, computedStatus, genderVal, body.nrcNo || "", body.bankAccount || "",
        body.phoneNo || "", body.email || "", userSession?.name || "Admin", uniqueid
      ).run();
    } else {
      await db.prepare(`
        INSERT INTO staff_fulltime (
          no, join_date, category, staff_id, name, staff_idname, education, position,
          salary_grade, working_days, basic_amt, extra_amt, total_salary, bonus, fund,
          total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no,
          email, fund_date, unpaid_bonus, unpaid_fund, created_by, created_at, uniqueid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
        ON CONFLICT (uniqueid) DO UPDATE SET
          join_date = EXCLUDED.join_date, name = EXCLUDED.name, staff_idname = EXCLUDED.staff_idname,
          education = EXCLUDED.education, position = EXCLUDED.position,
          salary_grade = EXCLUDED.salary_grade, working_days = EXCLUDED.working_days,
          basic_amt = EXCLUDED.basic_amt, extra_amt = EXCLUDED.extra_amt,
          total_salary = EXCLUDED.total_salary, bonus = EXCLUDED.bonus, fund = EXCLUDED.fund,
          total_net_amt = EXCLUDED.total_net_amt, resigned_date = EXCLUDED.resigned_date,
          status = EXCLUDED.status, gender = EXCLUDED.gender, nrc_no = EXCLUDED.nrc_no,
          bank_account = EXCLUDED.bank_account, phone_no = EXCLUDED.phone_no, email = EXCLUDED.email,
          fund_date = EXCLUDED.fund_date, unpaid_bonus = EXCLUDED.unpaid_bonus, unpaid_fund = EXCLUDED.unpaid_fund
      `).bind(
        assignedNo, joinDateVal, "Full Time", staffIdNum, staffName, staffIdName,
        body.education || "", body.position || "", body.salaryGrade || "",
        parseFloat(body.workingDays || 26),
        parseAccountingNum(body.basicAmt), parseAccountingNum(body.extraAmt),
        parseAccountingNum(body.totalSalary), parseAccountingNum(body.bonus),
        parseAccountingNum(body.fund), parseAccountingNum(body.totalNetAmt),
        resignedDateVal, computedStatus, genderVal, body.nrcNo || "", body.bankAccount || "",
        body.phoneNo || "", body.email || "", computedFundDate,
        parseAccountingNum(body.unpaidBonus), parseAccountingNum(body.unpaidFund),
        userSession?.name || "Admin", uniqueid
      ).run();
    }

    return {
      success: true,
      message: "ဝန်ထမ်း မှတ်တမ်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      staffId: staffIdNum,
      staffIdName,
      uniqueId: uniqueid
    };
  } catch (err: any) {
    console.error("Error in saveStaffEntry:", err);
    return { success: false, message: "ဝန်ထမ်း မှတ်တမ်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function updateStaffEntry(db: any, userSession: any, body: any) {
  try {
    const normRole = String(userSession?.role || "Viewer").trim().toLowerCase().replace(/[\s_-]/g, "");
    if (!["admin", "finance", "hr", "hrstaff"].includes(normRole)) {
      return { success: false, message: "ဝန်ထမ်းမှတ်တမ်း ပြင်ဆင်ခွင့် မရှိပါ။" };
    }

    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const isPartTime = String(body.category || "").toLowerCase().includes("part");
    const table = isPartTime ? "staff_parttime" : "staff_fulltime";
    const prefix = isPartTime ? "PID" : "FID";

    const existing = isPartTime
      ? await db.prepare(`SELECT id, staff_id, join_date, created_at FROM staff_parttime WHERE uniqueid = ?`).bind(uniqueid).first()
      : await db.prepare(`SELECT id, staff_id, bonus, fund, unpaid_bonus, unpaid_fund, join_date, created_at FROM staff_fulltime WHERE uniqueid = ?`).bind(uniqueid).first();

    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် ဝန်ထမ်းမှတ်တမ်း ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : (existing.join_date || null);
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    const staffIdNum = parseInt(body.staffId || body.id, 10) || existing.staff_id || 1;
    const paddedId = String(staffIdNum).padStart(3, "0");
    const staffName = String(body.name || "").trim();
    const staffIdName = `${prefix} ${paddedId} ${staffName}`;

    const joinDateVal = getMyanmarDateString(body.joinDate || existing.join_date);
    const computedFundDate = body.fundDate || calculateFundDate(joinDateVal);

    const resignedDateVal = String(body.resignedDate || body.resigned_date || "").trim();
    const computedStatus = resignedDateVal ? "Inactive" : (body.status || "Active");
    const genderVal = body.gender || autoDetectGender(staffName);

    if (isPartTime) {
      await db.prepare(`UPDATE staff_parttime SET
        join_date = ?, category = ?, staff_id = ?, name = ?, staff_idname = ?,
        education = ?, position = ?, total_salary = ?, total_net_amt = ?,
        resigned_date = ?, status = ?, gender = ?, nrc_no = ?, bank_account = ?,
        phone_no = ?, email = ?
        WHERE uniqueid = ?`).bind(
        joinDateVal, "Part Time", staffIdNum, staffName, staffIdName,
        body.education || "", body.position || "",
        parseAccountingNum(body.totalSalary), parseAccountingNum(body.totalNetAmt),
        resignedDateVal, computedStatus, genderVal, body.nrcNo || "", body.bankAccount || "",
        body.phoneNo || "", body.email || "", uniqueid
      ).run();
    } else {
      const finalUnpaidBonus = parseFloat(existing.unpaid_bonus || 0);
      const finalUnpaidFund = parseFloat(existing.unpaid_fund || 0);

      let finalBonus = parseAccountingNum(body.bonus);
      if (finalBonus === 0 && parseFloat(existing.bonus || 0) > 0 && !resignedDateVal) {
        finalBonus = parseFloat(existing.bonus || 0);
      }

      let finalFund = parseAccountingNum(body.fund);
      if (finalFund === 0 && parseFloat(existing.fund || 0) > 0 && !resignedDateVal) {
        finalFund = parseFloat(existing.fund || 0);
      }

      await db.prepare(`UPDATE staff_fulltime SET
        join_date = ?, category = ?, staff_id = ?, name = ?, staff_idname = ?,
        education = ?, position = ?, salary_grade = ?, working_days = ?,
        basic_amt = ?, extra_amt = ?, total_salary = ?, bonus = ?, fund = ?,
        total_net_amt = ?, resigned_date = ?, status = ?, gender = ?, nrc_no = ?,
        bank_account = ?, phone_no = ?, email = ?, fund_date = ?, unpaid_bonus = ?, unpaid_fund = ?
        WHERE uniqueid = ?`).bind(
        joinDateVal, "Full Time", staffIdNum, staffName, staffIdName,
        body.education || "", body.position || "", body.salaryGrade || "",
        parseFloat(body.workingDays || 26),
        parseAccountingNum(body.basicAmt), parseAccountingNum(body.extraAmt),
        parseAccountingNum(body.totalSalary), finalBonus, finalFund,
        parseAccountingNum(body.totalNetAmt), resignedDateVal, computedStatus, genderVal,
        body.nrcNo || "", body.bankAccount || "", body.phoneNo || "", body.email || "",
        computedFundDate, finalUnpaidBonus, finalUnpaidFund, uniqueid
      ).run();
    }

    return { success: true, message: "ဝန်ထမ်း မှတ်တမ်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in updateStaffEntry:", err);
    return { success: false, message: "ဝန်ထမ်း မှတ်တမ်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function deleteStaffEntry(db: any, userSession: any, body: any) {
  try {
    const normRole = String(userSession?.role || "Viewer").trim().toLowerCase().replace(/[\s_-]/g, "");
    if (!["admin", "finance", "hr", "hrstaff"].includes(normRole)) {
      return { success: false, message: "ဝန်ထမ်းမှတ်တမ်း ဖျက်သိမ်းခွင့် မရှိပါ။" };
    }

    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const isPartTime = String(body.category || "").toLowerCase().includes("part");
    const table = isPartTime ? "staff_parttime" : "staff_fulltime";

    const existing = await db.prepare(
      `SELECT id, join_date, created_at FROM ${table} WHERE uniqueid = ?`
    ).bind(uniqueid).first();

    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် ဝန်ထမ်းမှတ်တမ်း ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : existing.join_date;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    await db.prepare(`DELETE FROM ${table} WHERE uniqueid = ?`).bind(uniqueid).run();
    return { success: true, message: "ဝန်ထမ်း မှတ်တမ်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။" };
  } catch (err: any) {
    console.error("Error in deleteStaffEntry:", err);
    return { success: false, message: "ဝန်ထမ်း မှတ်တမ်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function saveHrPayrollForm(db: any, userSession: any, body: any) {
  try {
    const isPrivilegedAdmin = ["Owner", "Admin"].includes(userSession?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport);

    const uniqueid = body.uniqueId ? String(body.uniqueId).trim() : generateUniqueId("SAL");

    const existingCheck = await db.prepare("SELECT id, vr_no FROM payroll WHERE uniqueid = ?").bind(uniqueid).first();
    if (existingCheck && !body.isUpdate && !isMigration) {
      return {
        success: true,
        message: "ဤ HR Payroll စာရင်းသည် Database ထဲတွင် ရှိနှင့်ပြီးသား ဖြစ်ပါသည်။ (Duplicate Prevented)",
        uniqueId: uniqueid,
        vrNo: existingCheck.vr_no || body.vrNo || ""
      };
    }

    const dateStr = getMyanmarDateString(body.date);
    const myVal = getMonthYearLabel(dateStr);
    const fy = normalizeFyStr(body.fy, dateStr);

    const debitVal = parseAccountingNum(body.debit);
    const creditVal = parseAccountingNum(body.credit);

    const coa = await resolveCoaForEntry(db, {
      coaId: body.coaId ?? body.coa_id,
      accountCode: body.accountCode ?? body.account_code,
      accountType: body.accountType ?? body.account_type,
      category: body.category || "Full Time Salary",
      subCategory: body.subCategory ?? body.sub_category ?? "",
      bookScope: "PAYROLL",
      uniqueId: uniqueid,
      debit: debitVal,
      credit: creditVal
    });

    const category = coa.category || "Full Time Salary";
    const rawStaffId = String(body.staffId || "").trim();
    const isNonStaffCategory = ["Bank Interest", "Other", "Opening", "Closing", "Transfer"].includes(category);

    let dbStaffId = "Normal";
    let targetStaffId: number | null = null;

    if (!isNonStaffCategory && rawStaffId && rawStaffId.toLowerCase() !== "normal") {
      const numMatch = rawStaffId.match(/\d+/);
      targetStaffId = numMatch ? parseInt(numMatch[0], 10) : null;
      const isPartTime = category.toLowerCase().includes("part time");
      const prefix = isPartTime ? "PID" : "FID";
      dbStaffId = targetStaffId ? `${prefix} ${String(targetStaffId).padStart(3, "0")}` : rawStaffId;
    }

    const isTempVr = !body.vrNo || body.isOfflineTempVr || String(body.vrNo).startsWith("TEMP-") || String(body.vrNo).startsWith("OFF-");
    const vrNoVal = (!isTempVr && body.vrNo)
      ? body.vrNo
      : await generateVoucherNo(db, "payroll", "SAL", dateStr);

    const newNo = (isMigration && body.no) ? parseInt(body.no, 10) : await generateFyNo(db, "payroll", fy);

    const catLower = String(category || "").toLowerCase();
    const isPartTimeCat = catLower.includes("part time");
    const isFullTimeCat = catLower.includes("full time") && !isPartTimeCat;

    let dbUnpaidBonus = 0;
    let dbUnpaidFund = 0;
    let staffRow: any = null;

    if (!isMigration && isFullTimeCat && !isNonStaffCategory && targetStaffId) {
      staffRow = await db.prepare(
        "SELECT id, unpaid_bonus, unpaid_fund, bonus, fund FROM staff_fulltime WHERE staff_id = ? LIMIT 1"
      ).bind(targetStaffId).first();
    }

    if (isFullTimeCat && !isNonStaffCategory) {
      if (catLower.includes("salary")) {
        const reqBonus = body.unpaidBonus !== undefined
          ? Math.abs(parseAccountingNum(body.unpaidBonus))
          : parseFloat(staffRow?.bonus || 0);
        const reqFund = body.unpaidFund !== undefined
          ? Math.abs(parseAccountingNum(body.unpaidFund))
          : parseFloat(staffRow?.fund || 0);
        dbUnpaidBonus = reqBonus;
        dbUnpaidFund = reqFund;
      } else if (catLower.includes("bonus")) {
        if (!isMigration && staffRow && creditVal > parseFloat(staffRow.unpaid_bonus || 0)) {
          return {
            success: false,
            message: `ဝန်ထမ်းတွင် ထုတ်ယူနိုင်သော Unpaid Bonus လက်ကျန် (${parseFloat(staffRow.unpaid_bonus || 0).toLocaleString("en-US")} MMK) သာ ရှိပါသည်။`
          };
        }
        dbUnpaidBonus = creditVal > 0 ? -Math.abs(creditVal) : 0;
      } else if (catLower.includes("fund")) {
        if (!isMigration && staffRow && creditVal > parseFloat(staffRow.unpaid_fund || 0)) {
          return {
            success: false,
            message: `ဝန်ထမ်းတွင် ထုတ်ယူနိုင်သော Unpaid Fund လက်ကျန် (${parseFloat(staffRow.unpaid_fund || 0).toLocaleString("en-US")} MMK) သာ ရှိပါသည်။`
          };
        }
        dbUnpaidFund = creditVal > 0 ? -Math.abs(creditVal) : 0;
      }
    }

    const upsertClause = isMigration
      ? `ON CONFLICT (uniqueid) DO UPDATE SET
          date = EXCLUDED.date, category = EXCLUDED.category, sub_category = EXCLUDED.sub_category,
          staff_id = EXCLUDED.staff_id, description = EXCLUDED.description, method = EXCLUDED.method,
          debit = EXCLUDED.debit, credit = EXCLUDED.credit, unpaid_bonus = EXCLUDED.unpaid_bonus,
          unpaid_fund = EXCLUDED.unpaid_fund, transfer = EXCLUDED.transfer, vr_no = EXCLUDED.vr_no,
          my = EXCLUDED.my, fy = EXCLUDED.fy, coa_id = EXCLUDED.coa_id,
          account_code = EXCLUDED.account_code, account_type = EXCLUDED.account_type`
      : "";

    const expenseStmt = db.prepare(`
      INSERT INTO payroll (
        no, date, category, sub_category, staff_id, description, method, debit, credit, balances,
        unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy, book_name,
        created_by, created_at, uniqueid, coa_id, account_code, account_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?)
      ${upsertClause}
    `).bind(
      newNo, dateStr, category, coa.subCategory, dbStaffId, body.description || "",
      body.method || "Cash", debitVal, creditVal, dbUnpaidBonus, dbUnpaidFund,
      body.transfer || "", vrNoVal, myVal, fy, "HR Payroll Exp Book",
      userSession?.name || "Admin", uniqueid,
      coa.coaId, coa.accountCode, coa.accountType
    );

    const batchStatements = [expenseStmt];

    if (!isMigration && staffRow && (dbUnpaidBonus !== 0 || dbUnpaidFund !== 0)) {
      batchStatements.push(
        db.prepare(`
          UPDATE staff_fulltime
          SET unpaid_bonus = GREATEST(0, COALESCE(unpaid_bonus, 0) + ?),
              unpaid_fund = GREATEST(0, COALESCE(unpaid_fund, 0) + ?)
          WHERE id = ?
        `).bind(dbUnpaidBonus, dbUnpaidFund, staffRow.id)
      );
    }

    await db.batch(batchStatements);
    await recalculateLedgerBalances(db, "payroll", fy, dateStr, { fromNo: newNo });

    return {
      success: true,
      message: "HR Payroll စာရင်းသစ် အောင်မြင်စွာ သိမ်းဆည်းပြီး ဝန်ထမ်း Balance အား Update ပြုလုပ်ပြီးပါပြီ။",
      uniqueId: uniqueid,
      vrNo: vrNoVal,
      accountCode: coa.accountCode
    };
  } catch (err: any) {
    console.error("Error in saveHrPayrollForm:", err);
    return { success: false, message: "HR Payroll သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function getPayrollSettings(db: any, _body: any) {
  try {
    let matrix = await db.prepare(`
      SELECT id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g,
             grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate
      FROM salary_grade_matrix WHERE id = 1
    `).first();

    if (!matrix) {
      await db.prepare(`
        INSERT INTO salary_grade_matrix (
          id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g, grade_h,
          grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at
        ) VALUES (1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.05, NOW())
        ON CONFLICT (id) DO NOTHING
      `).run();

      matrix = await db.prepare(`
        SELECT id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g,
               grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate
        FROM salary_grade_matrix WHERE id = 1
      `).first();
    }

    return { success: true, data: matrix || {} };
  } catch (err: any) {
    console.error("Error in getPayrollSettings:", err);
    return { success: false, message: "Salary Grade Matrix ရယူ၍ မရပါ: " + err.message };
  }
}

export async function updatePayrollSettings(db: any, _userSession: any, body: any) {
  try {
    const existing = await db.prepare("SELECT id FROM salary_grade_matrix WHERE id = 1").first();
    const vals = [
      parseAccountingNum(body.gradeA ?? body["grade-A"]),
      parseAccountingNum(body.gradeB ?? body["grade-B"]),
      parseAccountingNum(body.gradeC ?? body["grade-C"]),
      parseAccountingNum(body.gradeD ?? body["grade-D"]),
      parseAccountingNum(body.gradeE ?? body["grade-E"]),
      parseAccountingNum(body.gradeF ?? body["grade-F"]),
      parseAccountingNum(body.gradeG ?? body["grade-G"]),
      parseAccountingNum(body.gradeH ?? body["grade-H"]),
      parseAccountingNum(body.gradeI ?? body["grade-I"]),
      parseAccountingNum(body.gradeJ ?? body["grade-J"]),
      parseAccountingNum(body.gradeK ?? body["grade-K"]),
      parseAccountingNum(body.gradeL ?? body["grade-L"]),
      parseFloat(body.bonusRate ?? body.bonus ?? 0) || 0,
      parseFloat(body.fundRate ?? body.fund ?? 0.05) || 0.05
    ];

    if (existing) {
      await db.prepare(`
        UPDATE salary_grade_matrix SET
          grade_a = ?, grade_b = ?, grade_c = ?, grade_d = ?, grade_e = ?, grade_f = ?,
          grade_g = ?, grade_h = ?, grade_i = ?, grade_j = ?, grade_k = ?, grade_l = ?,
          bonus_rate = ?, fund_rate = ?, updated_at = NOW()
        WHERE id = 1
      `).bind(...vals).run();
    } else {
      await db.prepare(`
        INSERT INTO salary_grade_matrix (
          id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g,
          grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
      `).bind(...vals).run();
    }

    return {
      success: true,
      message: "Salary Grade Matrix နှုန်းထားများကို Supabase Database ထဲသို့ အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in updatePayrollSettings:", err);
    return { success: false, message: "Salary Grade Matrix သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
