// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MATRIX REPORTS, DEMOGRAPHICS & HIGH-SPEED AGGREGATIONS (V2.3)
 * File: supabase/functions/api/modules/reports-matrix.ts
 */

import {
  getCurrentAcademicYear,
  normalizeFyStr,
  normalizeFyClean,
  getFyShortCode,
  sanitizeFyidStr,
  getMonthYearLabel
} from "../core/utils.ts";

const ACADEMIC_MONTHS = [
  "Mar", "Apr", "May", "Jun", "Jul", "Aug",
  "Sep", "Oct", "Nov", "Dec", "Jan", "Feb"
];

function buildAcademicMonthMap(startYear: number) {
  const map: Record<string, { label: string; yearMonth: string }> = {};
  ACADEMIC_MONTHS.forEach((m, idx) => {
    const yr = idx < 10 ? startYear : startYear + 1;
    const mm = idx < 10 ? String(idx + 3).padStart(2, "0") : String(idx - 9).padStart(2, "0");
    map[m] = {
      label: `${m}-${yr}`,
      yearMonth: `${yr}-${mm}`
    };
  });
  return map;
}

export async function getIncomeDetailReportData(db: any, body: any = {}) {
  try {
    const targetFy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const cleanFy = normalizeFyClean(targetFy);

    // 🛡️ HIGH-SPEED SQL AGGREGATION: Directly aggregate income by student
    const [studentsRes, incomeAggRes] = await Promise.all([
      db.prepare(`
        SELECT student_id, fyid, name, class, category, promo
        FROM student
        WHERE (fy = ? OR fy = ?) AND (status = 'Active' OR status IS NULL)
        ORDER BY class ASC, student_id ASC
      `).bind(targetFy, cleanFy).all(),
      db.prepare(`
        SELECT
          student_id,
          ROUND(COALESCE(SUM(credit), 0)::numeric, 2) as total_paid,
          ROUND(COALESCE(SUM(debit), 0)::numeric, 2) as total_refund,
          ROUND(COALESCE(SUM(credit - debit), 0)::numeric, 2) as net_paid
        FROM income
        WHERE fy = ? AND student_id IS NOT NULL AND student_id > 0
        GROUP BY student_id
      `).bind(targetFy).all()
    ]);

    const paidMap = new Map();
    (incomeAggRes.results || []).forEach((r: any) => {
      paidMap.set(parseInt(r.student_id, 10), parseFloat(r.net_paid || 0));
    });

    const rows = (studentsRes.results || []).map((s: any) => {
      const sid = parseInt(s.student_id, 10);
      const paid = paidMap.get(sid) || 0;
      // Standard estimated tuition tuition baseline (or dynamic from promotion matrix)
      const estimatedFee = s.category === "Boarder" ? 2500000 : (s.category === "Semi Boarder" ? 1800000 : 1200000);
      const due = Math.max(0, estimatedFee - paid);

      return {
        studentId: sid,
        fyid: sanitizeFyidStr(s.fyid || ""),
        studentName: s.name,
        class: s.class || "-",
        studentClass: s.class || "-",
        category: s.category || "Boarder",
        promo: s.promo || "Original price",
        totalTuition: estimatedFee,
        paidAmount: paid,
        balanceDue: due
      };
    });

    return {
      success: true,
      fy: targetFy,
      totalStudents: rows.length,
      data: rows
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getMonthlyIncomeReportData(db: any, body: any = {}) {
  try {
    const targetFy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const startYear = parseInt(targetFy.replace(/^FY\s*/i, "").split("-")[0], 10) || new Date().getFullYear();
    const monthMap = buildAcademicMonthMap(startYear);

    // Query income grouped by year-month and sub-category
    const rowsRes = await db.prepare(`
      SELECT
        TO_CHAR(date, 'YYYY-MM') as ym,
        LOWER(TRIM(sub_category)) as sub_cat,
        ROUND(COALESCE(SUM(credit - debit), 0)::numeric, 2) as net_amt
      FROM income
      WHERE fy = ?
      GROUP BY TO_CHAR(date, 'YYYY-MM'), LOWER(TRIM(sub_category))
    `).bind(targetFy).all();

    const dataMap: Record<string, Record<string, number>> = {};
    (rowsRes.results || []).forEach((r: any) => {
      if (!dataMap[r.ym]) dataMap[r.ym] = {};
      dataMap[r.ym][r.sub_cat] = parseFloat(r.net_amt || 0);
    });

    const monthlyReport = ACADEMIC_MONTHS.map((m) => {
      const ym = monthMap[m].yearMonth;
      const bucket = dataMap[ym] || {};

      let reg = 0, serv = 0, ferry = 0, night = 0, others = 0;
      for (const [k, v] of Object.entries(bucket)) {
        if (k.includes("registration")) reg += v;
        else if (k.includes("service")) serv += v;
        else if (k.includes("ferry")) ferry += v;
        else if (k.includes("night")) night += v;
        else others += v;
      }

      const total = reg + serv + ferry + night + others;

      return {
        month: monthMap[m].label,
        yearMonth: ym,
        registration: reg,
        services: serv,
        ferry,
        nightStudy: night,
        others,
        total
      };
    });

    return {
      success: true,
      fy: targetFy,
      data: monthlyReport
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getStudentReportDetails(db: any, body: any = {}) {
  try {
    const currentFy = getCurrentAcademicYear();
    const dropdownFy = normalizeFyStr(body.fy || currentFy).replace(/^FY\s*/i, "");

    const fetchFyStats = async (fyStr: string) => {
      const res = await db.prepare(`
        SELECT
          class,
          LOWER(TRIM(category)) as cat,
          LOWER(TRIM(gender)) as gen,
          CASE WHEN LOWER(TRIM(status)) = 'active' OR status IS NULL THEN 'active' ELSE 'inactive' END as st,
          COUNT(id) as cnt
        FROM student
        WHERE fy IN (?, ?)
        GROUP BY class, LOWER(TRIM(category)), LOWER(TRIM(gender)),
          CASE WHEN LOWER(TRIM(status)) = 'active' OR status IS NULL THEN 'active' ELSE 'inactive' END
      `).bind(fyStr, `FY ${fyStr}`).all();

      return res.results || [];
    };

    const [selStats, curStats] = await Promise.all([
      fetchFyStats(dropdownFy),
      fetchFyStats(currentFy)
    ]);

    const CLASS_LIST = [
      "Pre School", "KG Student", "Grade 1", "Grade 2", "Grade 3", "Grade 4",
      "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"
    ];

    const parseBucket = (statsArray: any[]) => {
      const map: Record<string, any> = {};
      statsArray.forEach((r: any) => {
        const cls = r.class || "Other";
        if (!map[cls]) {
          map[cls] = {
            act_b: 0, act_sb: 0, act_ds: 0, inact_b: 0, inact_sb: 0, inact_ds: 0,
            act_m: 0, act_f: 0, inact_m: 0, inact_f: 0
          };
        }
        const cnt = parseInt(r.cnt, 10);
        const isActive = r.st === "active";
        const isMale = r.gen === "male";
        const cat = r.cat || "";

        if (isActive) {
          if (cat.includes("semi")) map[cls].act_sb += cnt;
          else if (cat.includes("boarder")) map[cls].act_b += cnt;
          else map[cls].act_ds += cnt;

          if (isMale) map[cls].act_m += cnt;
          else map[cls].act_f += cnt;
        } else {
          if (cat.includes("semi")) map[cls].inact_sb += cnt;
          else if (cat.includes("boarder")) map[cls].inact_b += cnt;
          else map[cls].inact_ds += cnt;

          if (isMale) map[cls].inact_m += cnt;
          else map[cls].inact_f += cnt;
        }
      });
      return map;
    };

    const selBucket = parseBucket(selStats);
    const curBucket = parseBucket(curStats);

    const rows = CLASS_LIST.map((cls, idx) => {
      const s = selBucket[cls] || { act_b: 0, act_sb: 0, act_ds: 0, inact_b: 0, inact_sb: 0, inact_ds: 0, act_m: 0, act_f: 0, inact_m: 0, inact_f: 0 };
      const c = curBucket[cls] || { act_b: 0, act_sb: 0, act_ds: 0, inact_b: 0, inact_sb: 0, inact_ds: 0, act_m: 0, act_f: 0, inact_m: 0, inact_f: 0 };

      const s_act_cat_tot = s.act_b + s.act_sb + s.act_ds;
      const s_inact_cat_tot = s.inact_b + s.inact_sb + s.inact_ds;
      const c_act_cat_tot = c.act_b + c.act_sb + c.act_ds;
      const c_inact_cat_tot = c.inact_b + c.inact_sb + c.inact_ds;

      const s_act_gen_tot = s.act_m + s.act_f;
      const s_inact_gen_tot = s.inact_m + s.inact_f;
      const c_act_gen_tot = c.act_m + c.act_f;
      const c_inact_gen_tot = c.inact_m + c.inact_f;

      return {
        no: idx + 1,
        className: cls,
        selected: { ...s, act_cat_tot: s_act_cat_tot, inact_cat_tot: s_inact_cat_tot, act_gen_tot: s_act_gen_tot, inact_gen_tot: s_inact_gen_tot },
        current: { ...c, act_cat_tot: c_act_cat_tot, inact_cat_tot: c_inact_cat_tot, act_gen_tot: c_act_gen_tot, inact_gen_tot: c_inact_gen_tot }
      };
    });

    return {
      success: true,
      comparison: {
        dropdownFy,
        currentFy,
        rows,
        totals: {
          selected: rows.reduce((acc, r) => {
            Object.keys(r.selected).forEach((k) => acc[k] = (acc[k] || 0) + r.selected[k]);
            return acc;
          }, {}),
          current: rows.reduce((acc, r) => {
            Object.keys(r.current).forEach((k) => acc[k] = (acc[k] || 0) + r.current[k]);
            return acc;
          }, {})
        }
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getHrSalaryReportData(db: any, body: any = {}) {
  try {
    const currentFy = getCurrentAcademicYear();
    const dropdownFy = normalizeFyStr(body.fy || currentFy);

    const fetchMonthlyPayroll = async (fyStr: string) => {
      const res = await db.prepare(`
        SELECT
          TO_CHAR(date, 'YYYY-MM') as ym,
          LOWER(TRIM(category)) as cat,
          ROUND(COALESCE(SUM(debit + credit), 0)::numeric, 2) as amt
        FROM payroll
        WHERE fy = ?
        GROUP BY TO_CHAR(date, 'YYYY-MM'), LOWER(TRIM(category))
      `).bind(fyStr).all();

      return res.results || [];
    };

    const [selRows, curRows] = await Promise.all([
      fetchMonthlyPayroll(dropdownFy),
      fetchMonthlyPayroll(`FY ${currentFy}`)
    ]);

    const startYear = parseInt(dropdownFy.replace(/^FY\s*/i, "").split("-")[0], 10) || new Date().getFullYear();
    const curStartYear = parseInt(currentFy.split("-")[0], 10);

    const selMap = buildAcademicMonthMap(startYear);
    const curMap = buildAcademicMonthMap(curStartYear);

    const parseRows = (rows: any[], map: any) => {
      const ymMap: Record<string, any> = {};
      rows.forEach((r: any) => {
        if (!ymMap[r.ym]) ymMap[r.ym] = { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };
        const amt = parseFloat(r.amt || 0);
        if (r.cat.includes("part time")) ymMap[r.ym].ptSalary += amt;
        else if (r.cat.includes("bonus") || r.cat.includes("fund")) ymMap[r.ym].bonusFund += amt;
        else ymMap[r.ym].ftSalary += amt;
        ymMap[r.ym].total += amt;
      });
      return ymMap;
    };

    const selBucket = parseRows(selRows, selMap);
    const curBucket = parseRows(curRows, curMap);

    const reportRows = ACADEMIC_MONTHS.map((m, idx) => {
      const selYm = selMap[m].yearMonth;
      const curYm = curMap[m].yearMonth;

      const s = selBucket[selYm] || { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };
      const c = curBucket[curYm] || { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };

      return {
        no: idx + 1,
        month: selMap[m].label,
        selected: s,
        current: c
      };
    });

    const sumTotals = (key: 'selected' | 'current') => {
      return reportRows.reduce((acc, r) => ({
        ftSalary: acc.ftSalary + r[key].ftSalary,
        ptSalary: acc.ptSalary + r[key].ptSalary,
        bonusFund: acc.bonusFund + r[key].bonusFund,
        total: acc.total + r[key].total
      }), { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 });
    };

    return {
      success: true,
      data: {
        dropdownFy: dropdownFy.replace(/^FY\s*/i, ""),
        currentFy,
        rows: reportRows,
        totals: {
          selected: sumTotals('selected'),
          current: sumTotals('current')
        }
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getFundReportData(db: any, body: any = {}) {
  try {
    const searchVal = String(body.searchVal || "").trim();
    const where: string[] = [];
    const params: any[] = [];

    if (searchVal) {
      where.push(`(name ILIKE ? OR staff_idname ILIKE ? OR position ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

    const res = await db.prepare(`
      SELECT staff_id, join_date, fund_date, name, position, unpaid_bonus, unpaid_fund, status, resigned_date
      FROM staff_fulltime
      ${whereSql}
      ORDER BY staff_id ASC
    `).bind(...params).all();

    const formatted = (res.results || []).map((r: any, idx: number) => {
      const b = parseFloat(r.unpaid_bonus || 0);
      const f = parseFloat(r.unpaid_fund || 0);
      return {
        no: idx + 1,
        staffId: parseInt(r.staff_id, 10),
        name: r.name,
        joinDate: r.join_date || "-",
        fundDate: r.fund_date || "-",
        position: r.position || "-",
        bonusBalance: b,
        fundBalance: f,
        totalBalances: b + f,
        status: r.status || "Active",
        resignedDate: r.resigned_date || "-"
      };
    });

    return {
      success: true,
      totalStaff: formatted.length,
      data: formatted
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getFinancialReportData(db: any, body: any = {}) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear());

    // 1. Get Income (Revenue)
    const incRow = await db.prepare(`
      SELECT COALESCE(SUM(credit - debit), 0) as net_rev FROM income WHERE fy = ?
    `).bind(fy).first();
    const totalRevenue = parseFloat(incRow?.net_rev || 0);

    // 2. Get Expenses (Office, Kitchen, Payroll)
    const [offRow, kitRow, payRow] = await Promise.all([
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as net_exp FROM office WHERE fy = ?`).bind(fy).first(),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as net_exp FROM kitchen WHERE fy = ?`).bind(fy).first(),
      db.prepare(`SELECT COALESCE(SUM(debit - credit), 0) as net_exp FROM payroll WHERE fy = ?`).bind(fy).first()
    ]);

    const totalExpenses = parseFloat(offRow?.net_exp || 0) + parseFloat(kitRow?.net_exp || 0) + parseFloat(payRow?.net_exp || 0);
    const netProfit = totalRevenue - totalExpenses;

    // 3. Get Cash & Bank Assets
    const [bankRow, cashRow] = await Promise.all([
      db.prepare(`SELECT balances FROM bank WHERE fy = ? ORDER BY no DESC, id DESC LIMIT 1`).bind(fy).first(),
      db.prepare(`SELECT balances FROM cash WHERE fy = ? ORDER BY no DESC, id DESC LIMIT 1`).bind(fy).first()
    ]);

    const bankBal = parseFloat(bankRow?.balances || 0);
    const cashBal = parseFloat(cashRow?.balances || 0);
    const totalCashAndBank = bankBal + cashBal;

    const assets = [
      { name: "Bank Current Account", amount: bankBal },
      { name: "Cash on Hand", amount: cashBal }
    ];

    const totalAssets = totalCashAndBank;
    const totalLiabilities = 0;
    const totalEquity = totalAssets - totalLiabilities;

    return {
      success: true,
      fy,
      totalRevenue,
      totalExpenses,
      netProfit,
      totalCashAndBank,
      totalAssets,
      totalLiabilities,
      totalEquity,
      assets,
      liabilities: []
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getIncomeReportData(db: any, body: any = {}) {
  return getMonthlyIncomeReportData(db, body);
}

export async function getExpenseReportData(db: any, body: any = {}) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const [off, kit, pay] = await Promise.all([
      db.prepare(`SELECT category, ROUND(COALESCE(SUM(debit - credit), 0)::numeric, 2) as amt FROM office WHERE fy = ? GROUP BY category`).bind(fy).all(),
      db.prepare(`SELECT category, ROUND(COALESCE(SUM(debit - credit), 0)::numeric, 2) as amt FROM kitchen WHERE fy = ? GROUP BY category`).bind(fy).all(),
      db.prepare(`SELECT category, ROUND(COALESCE(SUM(debit - credit), 0)::numeric, 2) as amt FROM payroll WHERE fy = ? GROUP BY category`).bind(fy).all()
    ]);

    return {
      success: true,
      fy,
      office: off.results || [],
      kitchen: kit.results || [],
      payroll: pay.results || []
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getCashFlowReportData(db: any, body: any = {}) {
  return getFinancialReportData(db, body);
}

export async function getDashboardData(db: any, body: any = {}) {
  try {
    const fy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const today = new Date().toISOString().slice(0, 10);

    const [finRes, stuCount, staffCount] = await Promise.all([
      getFinancialReportData(db, { fy }),
      db.prepare(`SELECT COUNT(id) as c FROM student WHERE fy = ? AND (status = 'Active' OR status IS NULL)`).bind(fy).first(),
      db.prepare(`SELECT COUNT(id) as c FROM staff_fulltime WHERE status = 'Active' OR status IS NULL`).first()
    ]);

    return {
      success: true,
      fy,
      stats: {
        totalRevenue: finRes.totalRevenue,
        totalExpenses: finRes.totalExpenses,
        netProfit: finRes.netProfit,
        cashAndBank: finRes.totalCashAndBank,
        activeStudents: parseInt(stuCount?.c || 0, 10),
        activeStaff: parseInt(staffCount?.c || 0, 10)
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getIncomeStudentReportData(db: any, body: any = {}) {
  return getIncomeDetailReportData(db, body);
}
