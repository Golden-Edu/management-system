// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MATRIX REPORTS, DEMOGRAPHICS & HIGH-SPEED AGGREGATIONS (V2.4 PRO)
 * File: supabase/functions/api/modules/reports-matrix.ts
 */

import {
  getCurrentAcademicYear,
  normalizeFyStr,
  normalizeFyClean,
  sanitizeFyidStr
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

function resolvePromoFee(promoRow: any, promoPlan: string): number {
  if (!promoRow) return 0;
  const reg = parseFloat(promoRow.registration || 0);
  const p = String(promoPlan || "").trim().toLowerCase();
  let tuition = parseFloat(promoRow.original_price || 0);

  if (p.includes("pro a")) tuition = parseFloat(promoRow.pro_a || tuition);
  else if (p.includes("pro b")) tuition = parseFloat(promoRow.pro_b || tuition);
  else if (p.includes("pro c")) tuition = parseFloat(promoRow.pro_c || tuition);
  else if (p.includes("pro d")) tuition = parseFloat(promoRow.pro_d || tuition);
  else if (p.includes("pro e")) tuition = parseFloat(promoRow.pro_e || tuition);
  else if (p.includes("half")) tuition = parseFloat(promoRow.half_scholar || 0);
  else if (p.includes("full")) tuition = parseFloat(promoRow.full_scholar || 0);

  return Math.round((reg + tuition) * 100) / 100;
}

export async function getIncomeDetailReportData(db: any, body: any = {}) {
  try {
    const targetFy = normalizeFyStr(body.fy || getCurrentAcademicYear());
    const cleanFy = normalizeFyClean(targetFy);

    const [studentsRes, incomeAggRes, promoRes] = await Promise.all([
      db.prepare(`
        SELECT student_id, fyid, name, class, category, promo
        FROM student
        WHERE fy IN (?, ?)
          AND (status = 'Active' OR status IS NULL)
          AND COALESCE(transfer_date, '') = ''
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
      `).bind(targetFy).all(),
      db.prepare(`
        SELECT class, category, registration, original_price, pro_a, pro_b, pro_c, pro_d, pro_e, half_scholar, full_scholar
        FROM promotion
        WHERE fy IN (?, ?)
      `).bind(cleanFy, targetFy).all()
    ]);

    const paidMap = new Map<number, number>();
    (incomeAggRes.results || []).forEach((r: any) => {
      paidMap.set(parseInt(r.student_id, 10), parseFloat(r.net_paid || 0));
    });

    const promoMap = new Map<string, any>();
    (promoRes.results || []).forEach((p: any) => {
      const key = `${String(p.class || "").trim().toLowerCase()}|${String(p.category || "").trim().toLowerCase()}`;
      promoMap.set(key, p);
    });

    const rows = (studentsRes.results || []).map((s: any) => {
      const sid = parseInt(s.student_id, 10);
      const paid = paidMap.get(sid) || 0;
      const key = `${String(s.class || "").trim().toLowerCase()}|${String(s.category || "").trim().toLowerCase()}`;
      const promoRow = promoMap.get(key);
      const expectedFee = resolvePromoFee(promoRow, s.promo);
      const due = expectedFee > 0 ? Math.max(0, Math.round((expectedFee - paid) * 100) / 100) : 0;

      return {
        studentId: sid,
        fyid: sanitizeFyidStr(s.fyid || ""),
        studentName: s.name,
        class: s.class || "-",
        studentClass: s.class || "-",
        category: s.category || "Boarder",
        promo: s.promo || "Original price",
        totalTuition: expectedFee,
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

    const rowsRes = await db.prepare(`
      SELECT
        SUBSTRING(date, 1, 7) as ym,
        LOWER(TRIM(sub_category)) as sub_cat,
        ROUND(COALESCE(SUM(credit - debit), 0)::numeric, 2) as net_amt
      FROM income
      WHERE fy = ? AND LENGTH(date) >= 7
      GROUP BY SUBSTRING(date, 1, 7), LOWER(TRIM(sub_category))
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
          CASE WHEN (LOWER(TRIM(status)) = 'active' OR status IS NULL) AND COALESCE(transfer_date, '') = '' THEN 'active' ELSE 'inactive' END as st,
          COUNT(id) as cnt
        FROM student
        WHERE fy IN (?, ?)
        GROUP BY class, LOWER(TRIM(category)), LOWER(TRIM(gender)),
          CASE WHEN (LOWER(TRIM(status)) = 'active' OR status IS NULL) AND COALESCE(transfer_date, '') = '' THEN 'active' ELSE 'inactive' END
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
          SUBSTRING(date, 1, 7) as ym,
          LOWER(TRIM(category)) as cat,
          ROUND(COALESCE(SUM(credit - debit), 0)::numeric, 2) as amt
        FROM payroll
        WHERE fy = ? AND LENGTH(date) >= 7
          AND LOWER(TRIM(category)) NOT IN ('opening', 'closing', 'transfer')
        GROUP BY SUBSTRING(date, 1, 7), LOWER(TRIM(category))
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

    const parseRows = (rows: any[]) => {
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

    const selBucket = parseRows(selRows);
    const curBucket = parseRows(curRows);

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

    const sumTotals = (key: "selected" | "current") => {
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
          selected: sumTotals("selected"),
          current: sumTotals("current")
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

export async function getIncomeStudentReportData(db: any, body: any = {}) {
  return getIncomeDetailReportData(db, body);
}
