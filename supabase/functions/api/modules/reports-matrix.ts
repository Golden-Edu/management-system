// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - MATRIX, DEMOGRAPHICS & HR PAYROLL REPORTS (POSTGRESQL V2.1)
 * File: supabase/functions/api/modules/reports-matrix.ts
 */

import {
  normalizeFyStr,
  normalizeFyClean,
  getCurrentAcademicYear,
  parseCleanIntId,
  autoDetectGender
} from "../core/utils.ts";
import { toEnglishDigits } from "../core/validation.ts";

const REPORT_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const REPORT_MONTH_MAP: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  january: 0, february: 1, march: 2, april: 3, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  "ဇန်နဝါရီ": 0, "ဖေဖော်ဝါရီ": 1, "မတ်": 2, "ဧပြီ": 3, "မေ": 4, "ဇွန်": 5,
  "ဇူလိုင်": 6, "သြဂုတ်": 7, "ဩဂုတ်": 7, "စက်တင်ဘာ": 8, "အောက်တိုဘာ": 9, "နိုဝင်ဘာ": 10, "ဒီဇင်ဘာ": 11
};

const MYANMAR_MONTH_KEYWORDS: Record<string, string[]> = {
  mar: ["mar", "မတ်"], apr: ["apr", "ဧပြီ"], may: ["may", "မေ"],
  jun: ["jun", "ဇွန်"], jul: ["jul", "ဇူလိုင်"], aug: ["aug", "သြဂုတ်", "ဩဂုတ်"],
  sep: ["sep", "စက်တင်ဘာ"], oct: ["oct", "အောက်တိုဘာ"], nov: ["nov", "နိုဝင်ဘာ"],
  dec: ["dec", "ဒီဇင်ဘာ"], jan: ["jan", "ဇန်နဝါရီ"], feb: ["feb", "ဖေဖော်ဝါရီ"]
};

const CLASS_ORDER_SQL = `
  CASE s.class
    WHEN 'Grade 12' THEN 1
    WHEN 'Grade 11' THEN 2
    WHEN 'Grade 10' THEN 3
    WHEN 'Grade 9' THEN 4
    WHEN 'Grade 8' THEN 5
    WHEN 'Grade 7' THEN 6
    WHEN 'Grade 6' THEN 7
    WHEN 'Grade 5' THEN 8
    WHEN 'Grade 4' THEN 9
    WHEN 'Grade 3' THEN 10
    WHEN 'Grade 2' THEN 11
    WHEN 'Grade 1' THEN 12
    WHEN 'KG Student' THEN 13
    WHEN 'Pre School' THEN 14
    ELSE 99
  END
`;

function round2(n: any): number {
  return Math.round((parseFloat(n || 0) || 0) * 100) / 100;
}

function parseSafeMonthYear(val: any, activeFy = ""): string {
  if (!val || typeof val !== "string") return "";
  const str = toEnglishDigits(val).trim();
  if (!str) return "";

  const lower = str.toLowerCase();
  for (const [mName, mIdx] of Object.entries(REPORT_MONTH_MAP)) {
    if (lower.includes(mName)) {
      const yrMatch = str.match(/(?:20)?(2[4-9]|[3-9]\d)/);
      let yStr = "";
      if (yrMatch) {
        yStr = yrMatch[1].slice(-2);
      } else {
        const cleanFy = String(activeFy || "").replace(/^FY\s*/i, "");
        const startY = parseInt(cleanFy.split(/[-/]/)[0], 10) || 2026;
        const actualY = (mIdx >= 2) ? startY : startY + 1;
        yStr = String(actualY).slice(-2);
      }
      return `${REPORT_MONTH_NAMES[mIdx]}-${yStr}`;
    }
  }

  const cleanStr = str.split("T")[0].trim();
  const parts = cleanStr.split(/[-/.]/);

  if (parts.length >= 2) {
    let year: string | null = null;
    let month: number | null = null;

    if (parts[0].length === 4 && parseInt(parts[0], 10) >= 2020) {
      year = parts[0].slice(-2);
      month = parseInt(parts[1], 10);
    } else if (parts.length >= 3 && parts[2].length === 4 && parseInt(parts[2], 10) >= 2020) {
      year = parts[2].slice(-2);
      month = parseInt(parts[1], 10);
    } else if (parts[1].length === 4 && parseInt(parts[1], 10) >= 2020) {
      year = parts[1].slice(-2);
      month = parseInt(parts[0], 10);
    } else if (parts.length >= 3 && parts[2].length === 2) {
      year = parts[2];
      month = parseInt(parts[1], 10);
    }

    if (year && month && month >= 1 && month <= 12) {
      return `${REPORT_MONTH_NAMES[month - 1]}-${year}`;
    }
  }
  return "";
}

function monthLabelToYYYYMM(label: string): string | null {
  const parts = String(label).trim().split("-");
  if (parts.length !== 2) return null;
  const mIdx = REPORT_MONTH_NAMES.indexOf(parts[0]);
  if (mIdx === -1) return null;
  const mm = String(mIdx + 1).padStart(2, "0");
  const yy = parts[1].length === 2 ? "20" + parts[1] : parts[1];
  return `${yy}-${mm}`;
}

function get12FiscalMonths(fyStr: string): string[] {
  const dynamicFallback = getCurrentAcademicYear();
  let startYear = parseInt(dynamicFallback.split("-")[0], 10) || new Date().getFullYear();

  const parts = String(fyStr || "").replace(/^FY\s*/i, "").split(/[-/]/);
  if (parts.length >= 1 && !isNaN(parseInt(parts[0], 10))) {
    startYear = parseInt(parts[0], 10);
  }

  const monthsDef = [
    { m: "Mar", y: startYear }, { m: "Apr", y: startYear }, { m: "May", y: startYear },
    { m: "Jun", y: startYear }, { m: "Jul", y: startYear }, { m: "Aug", y: startYear },
    { m: "Sep", y: startYear }, { m: "Oct", y: startYear }, { m: "Nov", y: startYear },
    { m: "Dec", y: startYear }, { m: "Jan", y: startYear + 1 }, { m: "Feb", y: startYear + 1 }
  ];

  return monthsDef.map((item) => `${item.m}-${String(item.y).slice(-2)}`);
}

function hydrateStudentsWithIncome(students: any[], incomeRows: any[], activeFy: string, monthKeys: string[]) {
  const studentGroupMap = new Map<number, any>();

  students.forEach((s: any) => {
    const cleanStuId = parseInt(s.student_id || s.id, 10);
    if (!cleanStuId || studentGroupMap.has(cleanStuId)) return;
    studentGroupMap.set(cleanStuId, {
      fy: s.fy || activeFy,
      id: cleanStuId,
      fyid: s.fyid || "",
      name: s.name || s.fyid_name || "",
      promo: s.promo || "Original price",
      joinDate: "",
      registrationDate: s.date || "",
      transferMonth: s.transfer_date || "-",
      status: s.status || "Active",
      class: s.class || "",
      category: s.category || "",
      registration: 0,
      ferry: 0,
      nightStudy: 0,
      others: 0,
      monthlyServices: new Array(12).fill(0),
      leaveMonths: new Set<number>(),
      remarksList: []
    });
  });

  incomeRows.forEach((row: any) => {
    const cleanStuId = parseInt(row.student_id, 10);
    const stGroup = studentGroupMap.get(cleanStuId);
    if (!stGroup) return;

    const subCat = String(row.sub_category || "").toLowerCase().trim();
    const credit = parseFloat(row.credit || 0) - parseFloat(row.debit || 0);
    const effDate = row.effect_date || row.date || "";

    let mStr = parseSafeMonthYear(row.effect_date, activeFy);
    if (!mStr || !monthKeys.includes(mStr)) mStr = parseSafeMonthYear(row.my, activeFy);
    if (!mStr || !monthKeys.includes(mStr)) mStr = parseSafeMonthYear(row.date, activeFy);
    if (!mStr || !monthKeys.includes(mStr)) mStr = parseSafeMonthYear(row.remark, activeFy);

    const mIdx = mStr ? monthKeys.indexOf(mStr) : -1;
    if (row.remark) stGroup.remarksList.push(row.remark);

    const rText = String(row.remark || "").toLowerCase();
    if (rText.includes("leave") || rText.includes("inactive") || rText.includes("နား") || rText.includes("ခွင့်")) {
      let foundExplicitMonth = false;
      monthKeys.forEach((mKey, idx) => {
        const shortMonth = mKey.split("-")[0].toLowerCase();
        const keywords = MYANMAR_MONTH_KEYWORDS[shortMonth] || [shortMonth];
        if (keywords.some((kw) => rText.includes(kw))) {
          stGroup.leaveMonths.add(idx);
          foundExplicitMonth = true;
        }
      });
      if (!foundExplicitMonth && mIdx >= 0) stGroup.leaveMonths.add(mIdx);
    }

    const isReg = subCat.includes("registration");
    const isFerry = subCat.includes("ferry");
    const isNight = subCat.includes("night");
    const isService = subCat.includes("service") || subCat.includes("tuition") || subCat.includes("monthly") || subCat.includes("school") || subCat.includes("လခ") || subCat.includes("လစဥ်");

    if (isReg) stGroup.registration += credit;
    else if (isFerry) stGroup.ferry += credit;
    else if (isNight) stGroup.nightStudy += credit;
    else if (isService) {
      if (!stGroup.joinDate || (effDate && effDate < stGroup.joinDate)) stGroup.joinDate = effDate;
      if (mIdx >= 0) stGroup.monthlyServices[mIdx] += credit;
      else stGroup.others += credit;
    } else {
      stGroup.others += credit;
    }
  });

  return Array.from(studentGroupMap.values());
}

async function fetchIncomeForStudentIds(db: any, activeFy: string, studentIds: number[]) {
  if (!studentIds || studentIds.length === 0) return [];
  const CHUNK_SIZE = 80;
  const stmts: any[] = [];
  for (let i = 0; i < studentIds.length; i += CHUNK_SIZE) {
    const chunk = studentIds.slice(i, i + CHUNK_SIZE);
    const ph = chunk.map(() => "?").join(", ");
    stmts.push(
      db.prepare(`
        SELECT student_id, sub_category, credit, debit, effect_date, date, my, remark
        FROM income
        WHERE fy = ? AND student_id IN (${ph})
      `).bind(activeFy, ...chunk)
    );
  }

  const results = await db.batch(stmts);
  const allRows: any[] = [];
  results.forEach((res: any) => {
    if (res && Array.isArray(res.results)) allRows.push(...res.results);
  });
  return allRows;
}

export async function getIncomeDetailReportData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);
    const fyClean = activeFy.replace(/^FY\s*/i, "");

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(body.limit || 50, 10) || 50));
    const offset = (page - 1) * limit;

    const searchVal = String(body.searchVal || "").trim().toLowerCase();
    const gradeFilter = String(body.grade || body.class || "").trim();
    const unpaidMonthLabel = String(body.unpaidMonthLabel || "").trim();

    const monthKeys = get12FiscalMonths(activeFy);
    const monthKeysYYYYMM = monthKeys.map((mk) => monthLabelToYYYYMM(mk));

    const headers = [
      "NO", "FY", "ID", "FYID", "STUDENT NAME", "PROMO", "JOIN DATE", "TRANSFER MONTH", "STATUS", "CLASS",
      "Registration", "Ferry", "Night Study Fees", "Others",
      ...monthKeys,
      "TOTAL"
    ];

    const whereClauses = [`s.fy = ?`];
    const params: any[] = [fyClean];

    if (gradeFilter && gradeFilter.toUpperCase() !== "ALL") {
      whereClauses.push(`s.class = ?`);
      params.push(gradeFilter);
    }

    if (searchVal) {
      whereClauses.push(`(LOWER(s.name) LIKE ? OR LOWER(s.fyid) LIKE ? OR LOWER(s.class) LIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p);
    }

    let paginatedList: any[] = [];
    let totalRows = 0;

    if (!unpaidMonthLabel) {
      const whereSql = `WHERE ${whereClauses.join(" AND ")}`;
      const [cntRes, pageStuRes] = await db.batch([
        db.prepare(`SELECT COUNT(s.id) as cnt FROM student s ${whereSql}`).bind(...params),
        db.prepare(`
          SELECT s.student_id, s.id, s.fy, s.fyid, s.name, s.fyid_name, s.promo, s.date, s.transfer_date, s.status, s.class, s.category
          FROM student s
          ${whereSql}
          ORDER BY ${CLASS_ORDER_SQL} ASC, LOWER(s.name) ASC, s.id ASC
          LIMIT ? OFFSET ?
        `).bind(...params, limit, offset)
      ]);

      totalRows = parseInt(cntRes?.results?.[0]?.cnt || 0, 10);
      const pageStudents = pageStuRes?.results || [];

      if (pageStudents.length > 0) {
        const pageStudentIds = Array.from(
          new Set(pageStudents.map((s: any) => parseInt(s.student_id || s.id, 10)).filter((id: number) => id > 0))
        );
        const pageIncomeRows = await fetchIncomeForStudentIds(db, activeFy, pageStudentIds);
        paginatedList = hydrateStudentsWithIncome(pageStudents, pageIncomeRows, activeFy, monthKeys);
      }
    } else {
      const targetIdx = monthKeys.indexOf(unpaidMonthLabel);
      const unpaidWhere = [
        ...whereClauses,
        `LOWER(COALESCE(NULLIF(TRIM(s.status), ''), 'active')) = 'active'`,
        `NOT (LOWER(COALESCE(s.promo, '')) LIKE '%full%' AND LOWER(COALESCE(s.promo, '')) LIKE '%scholar%')`,
        `NOT (LOWER(COALESCE(s.category, '')) LIKE '%full%' AND LOWER(COALESCE(s.category, '')) LIKE '%scholar%')`
      ];
      const unpaidWhereSql = `WHERE ${unpaidWhere.join(" AND ")}`;

      let activeStudents: any[] = [];
      let allIncome: any[] = [];

      if (searchVal || (gradeFilter && gradeFilter.toUpperCase() !== "ALL")) {
        activeStudents = (await db.prepare(`
          SELECT s.student_id, s.id, s.fy, s.fyid, s.name, s.fyid_name, s.promo, s.date, s.transfer_date, s.status, s.class, s.category
          FROM student s
          ${unpaidWhereSql}
          ORDER BY ${CLASS_ORDER_SQL} ASC, LOWER(s.name) ASC, s.id ASC
        `).bind(...params).all()).results || [];

        const matchedIds = Array.from(
          new Set(activeStudents.map((s: any) => parseInt(s.student_id || s.id, 10)).filter((id: number) => id > 0))
        );
        allIncome = (matchedIds.length <= 240)
          ? await fetchIncomeForStudentIds(db, activeFy, matchedIds)
          : ((await db.prepare(`
              SELECT student_id, sub_category, credit, debit, effect_date, date, my, remark
              FROM income WHERE fy = ?
            `).bind(activeFy).all()).results || []);
      } else {
        const [stuRes, incRes] = await db.batch([
          db.prepare(`
            SELECT s.student_id, s.id, s.fy, s.fyid, s.name, s.fyid_name, s.promo, s.date, s.transfer_date, s.status, s.class, s.category
            FROM student s
            ${unpaidWhereSql}
            ORDER BY ${CLASS_ORDER_SQL} ASC, LOWER(s.name) ASC, s.id ASC
          `).bind(...params),
          db.prepare(`
            SELECT student_id, sub_category, credit, debit, effect_date, date, my, remark
            FROM income WHERE fy = ?
          `).bind(activeFy)
        ]);
        activeStudents = stuRes?.results || [];
        allIncome = incRes?.results || [];
      }

      let processedList = hydrateStudentsWithIncome(activeStudents, allIncome, activeFy, monthKeys);

      if (targetIdx >= 0) {
        processedList = processedList.filter((st: any) => {
          const joinDateStr = st.joinDate || st.registrationDate;
          const joinYYYYMM = joinDateStr ? joinDateStr.substring(0, 7) : "";

          let joinIdx = monthKeysYYYYMM.indexOf(joinYYYYMM);
          if (joinIdx === -1) {
            if (joinYYYYMM && joinYYYYMM < monthKeysYYYYMM[0]!) joinIdx = 0;
            else joinIdx = 999;
          }
          if (joinIdx > targetIdx) return false;

          for (let i = joinIdx; i <= targetIdx; i++) {
            if (st.monthlyServices[i] <= 0 && !st.leaveMonths.has(i)) return true;
          }
          return false;
        });
      }

      totalRows = processedList.length;
      paginatedList = processedList.slice(offset, Math.min(offset + limit, totalRows));
    }

    const dataMatrix: any[] = [];
    const pageTotals: any[] = new Array(headers.length).fill(0);
    pageTotals[0] = "Page Total";
    for (let k = 1; k <= 9; k++) pageTotals[k] = "";

    let seqNo = offset + 1;
    paginatedList.forEach((st: any) => {
      const servicesSum = st.monthlyServices.reduce((a: number, b: number) => a + b, 0);
      const rowTotal = st.registration + st.ferry + st.nightStudy + st.others + servicesSum;

      const finalMonthlyServices = st.monthlyServices.map((amt: number, idx: number) => {
        if (amt <= 0 && st.leaveMonths.has(idx)) return "Leave";
        return amt;
      });

      const rowArr = [
        seqNo++, st.fy, st.id, st.fyid, st.name, st.promo,
        st.joinDate || "-", st.transferMonth || "-", st.status, st.class,
        st.registration, st.ferry, st.nightStudy, st.others,
        ...finalMonthlyServices, rowTotal
      ];

      for (let c = 10; c < rowArr.length; c++) {
        if (typeof rowArr[c] === "number") pageTotals[c] += parseFloat(rowArr[c] || 0);
      }
      dataMatrix.push(rowArr);
    });

    return {
      success: true,
      headers,
      data: dataMatrix,
      grandTotalRow: pageTotals,
      fy: activeFy,
      totalRows,
      page,
      limit
    };
  } catch (err: any) {
    console.error("Error in getIncomeDetailReportData:", err);
    return { success: false, message: "ဝင်ငွေ အသေးစိတ် အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function getMonthlyIncomeReportData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);

    const rowsRes = await db.prepare(`
      SELECT
        COALESCE(sub_category, '') as sub_category,
        COALESCE(category, '') as category,
        COALESCE(effect_date, '') as effect_date,
        COALESCE(date, '') as date,
        COALESCE(my, '') as my,
        COALESCE(SUM(credit - debit), 0) as "netAmt"
      FROM income
      WHERE fy = ?
      GROUP BY COALESCE(sub_category, ''), COALESCE(category, ''), COALESCE(effect_date, ''), COALESCE(date, ''), COALESCE(my, '')
    `).bind(activeFy).all();

    const list = rowsRes.results || [];
    const monthKeys = get12FiscalMonths(activeFy);
    const headers = ["ACCOUNT / CATEGORY", ...monthKeys, "TOTAL"];

    const subCategories = ["Registration", "Services", "Ferry", "Night Study Fees", "Others"];
    const categories = ["Boarder", "Semi Boarder", "Day Student", "Other Category"];

    const t1Map = subCategories.map(() => new Array(12).fill(0));
    const t2Map = categories.map(() => new Array(12).fill(0));

    list.forEach((r: any) => {
      const netAmt = parseFloat(r.netAmt || 0);
      if (netAmt === 0) return;

      const rawSub = String(r.sub_category || "").toLowerCase().trim();
      let subIdx = 4;
      if (rawSub.includes("registration")) subIdx = 0;
      else if (rawSub.includes("service")) subIdx = 1;
      else if (rawSub.includes("ferry")) subIdx = 2;
      else if (rawSub.includes("night")) subIdx = 3;

      const mStr1 = parseSafeMonthYear(r.effect_date, activeFy) || parseSafeMonthYear(r.my, activeFy) || parseSafeMonthYear(r.date, activeFy);
      let mIdx1 = mStr1 ? monthKeys.indexOf(mStr1) : -1;
      if (mIdx1 === -1) mIdx1 = 0;
      t1Map[subIdx][mIdx1] += netAmt;

      const rawCat = String(r.category || "").toLowerCase().trim();
      let catIdx = 3;
      if (rawCat.includes("semi")) catIdx = 1;
      else if (rawCat.includes("boarder")) catIdx = 0;
      else if (rawCat.includes("day")) catIdx = 2;

      const mStr2 = parseSafeMonthYear(r.date, activeFy) || parseSafeMonthYear(r.effect_date, activeFy) || parseSafeMonthYear(r.my, activeFy);
      let mIdx2 = mStr2 ? monthKeys.indexOf(mStr2) : -1;
      if (mIdx2 === -1) mIdx2 = 0;
      t2Map[catIdx][mIdx2] += netAmt;
    });

    const t1Totals = new Array(14).fill(0);
    const t1Data = subCategories.map((acc, rowIdx) => {
      const monthAmts = t1Map[rowIdx];
      const rowSum = monthAmts.reduce((a, b) => a + b, 0);
      monthAmts.forEach((amt, i) => t1Totals[i + 1] += amt);
      t1Totals[13] += rowSum;
      return [acc, ...monthAmts, rowSum];
    });
    const t1TotalRow = ["Total", ...t1Totals.slice(1)];

    const t2Totals = new Array(14).fill(0);
    const t2Data = categories.map((cat, rowIdx) => {
      const monthAmts = t2Map[rowIdx];
      const rowSum = monthAmts.reduce((a, b) => a + b, 0);
      monthAmts.forEach((amt, i) => t2Totals[i + 1] += amt);
      t2Totals[13] += rowSum;
      return [cat, ...monthAmts, rowSum];
    });
    const t2TotalRow = ["Total", ...t2Totals.slice(1)];

    return {
      success: true,
      fy: activeFy,
      table1: { headers, data: t1Data, totalRow: t1TotalRow },
      table2: { headers, data: t2Data, totalRow: t2TotalRow }
    };
  } catch (err: any) {
    console.error("Error in getMonthlyIncomeReportData:", err);
    return { success: false, message: "လအလိုက် ဝင်ငွေ အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function getStudentReportDetails(db: any, body: any = {}) {
  try {
    const currentFy = normalizeFyClean(getCurrentAcademicYear());
    const startY = parseInt(currentFy.split("-")[0], 10) || new Date().getFullYear();
    const defaultPrevFy = `${startY - 1}-${startY}`;

    const rawRequestedFy = String(body.compareFy || body.fy || "").trim();
    const selectedFy = (!rawRequestedFy || rawRequestedFy.toLowerCase() === "all")
      ? defaultPrevFy
      : normalizeFyClean(rawRequestedFy);

    const fyCandidates = Array.from(new Set([
      selectedFy, `FY ${selectedFy}`,
      currentFy, `FY ${currentFy}`
    ]));
    const ph = fyCandidates.map(() => "?").join(", ");

    const activeCond = `(LOWER(COALESCE(NULLIF(TRIM(status), ''), 'active')) = 'active' AND COALESCE(TRIM(transfer_date), '') = '')`;

    const rowsRes = await db.prepare(`
      SELECT
        TRIM(COALESCE(fy, '')) as raw_fy,
        TRIM(COALESCE(class, '')) as cls,
        COALESCE(SUM(CASE WHEN ${activeCond} AND LOWER(COALESCE(category, '')) LIKE '%semi%' THEN 1 ELSE 0 END), 0) as act_sb,
        COALESCE(SUM(CASE WHEN ${activeCond} AND LOWER(COALESCE(category, '')) LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as act_b,
        COALESCE(SUM(CASE WHEN ${activeCond} AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' AND LOWER(COALESCE(category, '')) NOT LIKE '%boarder%' THEN 1 ELSE 0 END), 0) as act_ds,

        COALESCE(SUM(CASE WHEN NOT ${activeCond} AND LOWER(COALESCE(category, '')) LIKE '%semi%' THEN 1 ELSE 0 END), 0) as inact_sb,
        COALESCE(SUM(CASE WHEN NOT ${activeCond} AND LOWER(COALESCE(category, '')) LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as inact_b,
        COALESCE(SUM(CASE WHEN NOT ${activeCond} AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' AND LOWER(COALESCE(category, '')) NOT LIKE '%boarder%' THEN 1 ELSE 0 END), 0) as inact_ds,

        COALESCE(SUM(CASE WHEN ${activeCond} AND (LOWER(COALESCE(gender, '')) LIKE '%f%' OR COALESCE(gender, '') LIKE '%မ%') THEN 1 ELSE 0 END), 0) as act_f,
        COALESCE(SUM(CASE WHEN ${activeCond} AND NOT (LOWER(COALESCE(gender, '')) LIKE '%f%' OR COALESCE(gender, '') LIKE '%မ%') THEN 1 ELSE 0 END), 0) as act_m,

        COALESCE(SUM(CASE WHEN NOT ${activeCond} AND (LOWER(COALESCE(gender, '')) LIKE '%f%' OR COALESCE(gender, '') LIKE '%မ%') THEN 1 ELSE 0 END), 0) as inact_f,
        COALESCE(SUM(CASE WHEN NOT ${activeCond} AND NOT (LOWER(COALESCE(gender, '')) LIKE '%f%' OR COALESCE(gender, '') LIKE '%မ%') THEN 1 ELSE 0 END), 0) as inact_m
      FROM student
      WHERE fy IN (${ph})
      GROUP BY TRIM(COALESCE(fy, '')), TRIM(COALESCE(class, ''))
    `).bind(...fyCandidates).all();

    const dataMap = new Map<string, any>();
    (rowsRes.results || []).forEach((r: any) => {
      const cleanFy = normalizeFyClean(r.raw_fy);
      const key = `${cleanFy}|${r.cls}`;
      const prev = dataMap.get(key) || {
        act_b: 0, act_sb: 0, act_ds: 0,
        inact_b: 0, inact_sb: 0, inact_ds: 0,
        act_m: 0, act_f: 0, inact_m: 0, inact_f: 0
      };
      dataMap.set(key, {
        act_b: prev.act_b + parseInt(r.act_b || 0, 10),
        act_sb: prev.act_sb + parseInt(r.act_sb || 0, 10),
        act_ds: prev.act_ds + parseInt(r.act_ds || 0, 10),
        inact_b: prev.inact_b + parseInt(r.inact_b || 0, 10),
        inact_sb: prev.inact_sb + parseInt(r.inact_sb || 0, 10),
        inact_ds: prev.inact_ds + parseInt(r.inact_ds || 0, 10),
        act_m: prev.act_m + parseInt(r.act_m || 0, 10),
        act_f: prev.act_f + parseInt(r.act_f || 0, 10),
        inact_m: prev.inact_m + parseInt(r.inact_m || 0, 10),
        inact_f: prev.inact_f + parseInt(r.inact_f || 0, 10)
      });
    });

    const classes = [
      "Pre School", "KG Student", "Grade 1", "Grade 2", "Grade 3", "Grade 4",
      "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"
    ];

    const emptyStats = () => ({
      act_b: 0, act_sb: 0, act_ds: 0, act_cat_tot: 0,
      inact_b: 0, inact_sb: 0, inact_ds: 0, inact_cat_tot: 0,
      act_m: 0, act_f: 0, act_gen_tot: 0,
      inact_m: 0, inact_f: 0, inact_gen_tot: 0
    });

    const pickClassStats = (fy: string, cls: string) => {
      const d = dataMap.get(`${fy}|${cls}`) || emptyStats();
      const act_cat_tot = d.act_b + d.act_sb + d.act_ds;
      const inact_cat_tot = d.inact_b + d.inact_sb + d.inact_ds;
      const act_gen_tot = d.act_m + d.act_f;
      const inact_gen_tot = d.inact_m + d.inact_f;
      return { ...d, act_cat_tot, inact_cat_tot, act_gen_tot, inact_gen_tot };
    };

    const addTotals = (acc: any, row: any) => {
      Object.keys(acc).forEach((k) => { acc[k] += (row[k] || 0); });
    };

    const selectedTotals = emptyStats();
    const currentTotals = emptyStats();

    const comparisonRows = classes.map((cls, i) => {
      const sel = pickClassStats(selectedFy, cls);
      const cur = pickClassStats(currentFy, cls);
      addTotals(selectedTotals, sel);
      addTotals(currentTotals, cur);
      return { no: i + 1, className: cls, selected: sel, current: cur };
    });

    const headers = ["NO", "FY", "CLASS", "BOARDER", "SEMI BOARDER", "DAY STUDENT", "TOTAL ACTIVE", "INACTIVE", "MALE", "FEMALE"];
    const t1Data = comparisonRows.map((r) => [
      r.no, selectedFy, r.className,
      r.selected.act_b, r.selected.act_sb, r.selected.act_ds,
      r.selected.act_cat_tot, r.selected.inact_cat_tot,
      r.selected.act_m + r.selected.inact_m,
      r.selected.act_f + r.selected.inact_f
    ]);
    const totalRow = [
      "Total", "", "",
      selectedTotals.act_b, selectedTotals.act_sb, selectedTotals.act_ds,
      selectedTotals.act_cat_tot, selectedTotals.inact_cat_tot,
      selectedTotals.act_m + selectedTotals.inact_m,
      selectedTotals.act_f + selectedTotals.inact_f
    ];

    return {
      success: true,
      table1: {
        title: `Current FY (${selectedFy}) Student Demographics Report`,
        headers,
        data: t1Data,
        total: totalRow
      },
      comparison: {
        dropdownFy: selectedFy,
        currentFy,
        rows: comparisonRows,
        totals: { selected: selectedTotals, current: currentTotals }
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

/**
 * ==============================================================================
 * NEW: INCOME STUDENT COMPARISON REPORT (Previous/Selected FY vs Current FY)
 * Mirrors `getStudentReportDetails` 2 Comparison Tables, replacing student counts
 * with Net Tuition/Student Income (credit - debit) from `income` (Main Income Book).
 * ==============================================================================
 */
export async function getIncomeStudentReportData(db: any, body: any = {}) {
  try {
    const currentFy = normalizeFyClean(getCurrentAcademicYear());
    const startY = parseInt(currentFy.split("-")[0], 10) || new Date().getFullYear();
    const defaultPrevFy = `${startY - 1}-${startY}`;

    const rawRequestedFy = String(body.compareFy || body.fy || "").trim();
    const selectedFy = (!rawRequestedFy || rawRequestedFy.toLowerCase() === "all")
      ? defaultPrevFy
      : normalizeFyClean(rawRequestedFy);

    const dateFrom = String(body.dateFrom || body.fromDate || "").trim();
    const dateTo = String(body.dateTo || body.toDate || "").trim();

    const fyCandidates = Array.from(new Set([
      selectedFy, `FY ${selectedFy}`,
      currentFy, `FY ${currentFy}`
    ]));
    const ph = fyCandidates.map(() => "?").join(", ");

    const incWhere = [`fy IN (${ph})`];
    const incParams: any[] = [...fyCandidates];
    if (dateFrom) { incWhere.push(`date >= ?`); incParams.push(dateFrom); }
    if (dateTo)   { incWhere.push(`date <= ?`); incParams.push(dateTo); }

    const [incRes, stuRes] = await db.batch([
      db.prepare(`
        SELECT
          TRIM(COALESCE(fy, '')) as raw_fy,
          COALESCE(student_id, 0) as student_id,
          TRIM(COALESCE(class, '')) as cls,
          TRIM(COALESCE(category, '')) as category,
          MAX(COALESCE(fyid_name, '')) as fyid_name,
          COALESCE(SUM(credit - debit), 0) as net_amt
        FROM income
        WHERE ${incWhere.join(" AND ")}
        GROUP BY TRIM(COALESCE(fy, '')), COALESCE(student_id, 0), TRIM(COALESCE(class, '')), TRIM(COALESCE(category, ''))
      `).bind(...incParams),

      db.prepare(`
        SELECT
          TRIM(COALESCE(fy, '')) as raw_fy,
          COALESCE(NULLIF(student_id, 0), id) as stu_id,
          TRIM(COALESCE(class, '')) as cls,
          TRIM(COALESCE(category, '')) as category,
          COALESCE(status, 'Active') as status,
          COALESCE(transfer_date, '') as transfer_date,
          COALESCE(gender, '') as gender,
          COALESCE(name, fyid_name, '') as stu_name
        FROM student
        WHERE fy IN (${ph})
      `).bind(...fyCandidates)
    ]);

    const stuLookup = new Map<string, any>();
    (stuRes?.results || []).forEach((s: any) => {
      const cleanFy = normalizeFyClean(s.raw_fy);
      const sid = parseInt(s.stu_id || 0, 10);
      if (!sid) return;
      const isAct = String(s.status || "Active").trim().toLowerCase() === "active" && !String(s.transfer_date || "").trim();
      const rawGender = String(s.gender || "").trim().toLowerCase();
      let isFemale: boolean;
      if (rawGender === "female" || rawGender === "f" || rawGender === "မ" || rawGender.startsWith("fem")) {
        isFemale = true;
      } else if (rawGender === "male" || rawGender === "m" || rawGender === "ကျား" || rawGender.startsWith("mal")) {
        isFemale = false;
      } else {
        const cleanName = String(s.stu_name || "").replace(/^\[.*?\]\s*/, "").trim();
        isFemale = autoDetectGender(cleanName) === "Female";
      }

      stuLookup.set(`${cleanFy}|${sid}`, {
        isActive: isAct,
        isFemale,
        cls: s.cls || "",
        category: s.category || ""
      });
    });

    const emptyStats = () => ({
      act_b: 0, act_sb: 0, act_ds: 0, act_cat_tot: 0,
      inact_b: 0, inact_sb: 0, inact_ds: 0, inact_cat_tot: 0,
      act_m: 0, act_f: 0, act_gen_tot: 0,
      inact_m: 0, inact_f: 0, inact_gen_tot: 0
    });

    const dataMap = new Map<string, any>();
    const ensureBucket = (fy: string, cls: string) => {
      const key = `${fy}|${cls}`;
      if (!dataMap.has(key)) dataMap.set(key, emptyStats());
      return dataMap.get(key);
    };

    (incRes?.results || []).forEach((r: any) => {
      const netAmt = round2(r.net_amt);
      if (netAmt === 0) return;

      const cleanFy = normalizeFyClean(r.raw_fy);
      const sid = parseInt(r.student_id || 0, 10);
      const meta = sid ? stuLookup.get(`${cleanFy}|${sid}`) : null;

      const cls = String(r.cls || meta?.cls || "Other").trim() || "Other";
      const catLow = String(r.category || meta?.category || "").toLowerCase();
      const isAct = meta ? meta.isActive : true;

      let isFemale = false;
      if (meta) {
        isFemale = meta.isFemale;
      } else {
        const cleanName = String(r.fyid_name || "").replace(/^\[.*?\]\s*/, "").trim();
        isFemale = autoDetectGender(cleanName) === "Female";
      }

      const b = ensureBucket(cleanFy, cls);

      // Category bucket
      if (catLow.includes("semi")) {
        if (isAct) b.act_sb = round2(b.act_sb + netAmt);
        else b.inact_sb = round2(b.inact_sb + netAmt);
      } else if (catLow.includes("boarder")) {
        if (isAct) b.act_b = round2(b.act_b + netAmt);
        else b.inact_b = round2(b.inact_b + netAmt);
      } else {
        if (isAct) b.act_ds = round2(b.act_ds + netAmt);
        else b.inact_ds = round2(b.inact_ds + netAmt);
      }

      // Gender bucket
      if (isFemale) {
        if (isAct) b.act_f = round2(b.act_f + netAmt);
        else b.inact_f = round2(b.inact_f + netAmt);
      } else {
        if (isAct) b.act_m = round2(b.act_m + netAmt);
        else b.inact_m = round2(b.inact_m + netAmt);
      }
    });

    const classes = [
      "Pre School", "KG Student", "Grade 1", "Grade 2", "Grade 3", "Grade 4",
      "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"
    ];

    // Include any non-standard class only if it actually has non-zero income
    for (const k of dataMap.keys()) {
      const cls = k.split("|")[1];
      if (cls && !classes.includes(cls)) classes.push(cls);
    }

    const pickClassStats = (fy: string, cls: string) => {
      const d = dataMap.get(`${fy}|${cls}`) || emptyStats();
      const act_cat_tot = round2(d.act_b + d.act_sb + d.act_ds);
      const inact_cat_tot = round2(d.inact_b + d.inact_sb + d.inact_ds);
      const act_gen_tot = round2(d.act_m + d.act_f);
      const inact_gen_tot = round2(d.inact_m + d.inact_f);
      return { ...d, act_cat_tot, inact_cat_tot, act_gen_tot, inact_gen_tot };
    };

    const addTotals = (acc: any, row: any) => {
      Object.keys(acc).forEach((k) => { acc[k] = round2(acc[k] + (row[k] || 0)); });
    };

    const selectedTotals = emptyStats();
    const currentTotals = emptyStats();

    const comparisonRows = classes.map((cls, i) => {
      const sel = pickClassStats(selectedFy, cls);
      const cur = pickClassStats(currentFy, cls);
      addTotals(selectedTotals, sel);
      addTotals(currentTotals, cur);
      return { no: i + 1, className: cls, selected: sel, current: cur };
    });

    return {
      success: true,
      comparison: {
        dropdownFy: selectedFy,
        currentFy,
        rows: comparisonRows,
        totals: { selected: selectedTotals, current: currentTotals }
      }
    };
  } catch (err: any) {
    console.error("Error in getIncomeStudentReportData:", err);
    return { success: false, message: "Income Student Comparison Report ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function getHrSalaryReportData(db: any, body: any = {}) {
  try {
    const currentFy = normalizeFyClean(getCurrentAcademicYear());
    const startY = parseInt(currentFy.split("-")[0], 10) || new Date().getFullYear();
    const defaultPrevFy = `${startY - 1}-${startY}`;

    const rawRequestedFy = String(body.compareFy || body.fy || "").trim();
    const selectedFy = (!rawRequestedFy || rawRequestedFy.toLowerCase() === "all")
      ? defaultPrevFy
      : normalizeFyClean(rawRequestedFy);

    const fyCandidates = Array.from(new Set([
      selectedFy, `FY ${selectedFy}`,
      currentFy, `FY ${currentFy}`
    ]));
    const ph = fyCandidates.map(() => "?").join(", ");

    const rowsRes = await db.prepare(`
      SELECT
        TRIM(COALESCE(fy, '')) as raw_fy,
        COALESCE(category, '') as category,
        COALESCE(my, '') as my,
        COALESCE(date, '') as date,
        COALESCE(credit, 0) as credit
      FROM payroll
      WHERE fy IN (${ph})
        AND COALESCE(credit, 0) > 0
    `).bind(...fyCandidates).all();

    const hrMonths = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];

    const makeFyBuckets = () => {
      const m: Record<string, any> = {};
      hrMonths.forEach((mon) => {
        m[mon] = { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };
      });
      return m;
    };

    const selBuckets = makeFyBuckets();
    const curBuckets = makeFyBuckets();

    (rowsRes.results || []).forEach((r: any) => {
      const amt = parseFloat(r.credit || 0);
      if (amt <= 0) return;

      const catLow = String(r.category || "").toLowerCase().trim();
      if (["opening", "closing", "transfer", "bank interest"].includes(catLow)) return;

      let field: "ftSalary" | "ptSalary" | "bonusFund" | null = null;
      if (catLow.includes("part") && catLow.includes("salary")) field = "ptSalary";
      else if (catLow.includes("full") && catLow.includes("salary")) field = "ftSalary";
      else if (catLow.includes("bonus") || catLow.includes("fund")) field = "bonusFund";
      else if (catLow.includes("salary")) field = "ftSalary";
      else return;

      const mStr = parseSafeMonthYear(r.my) || parseSafeMonthYear(r.date);
      const shortMon = mStr ? mStr.split("-")[0] : "";
      if (!shortMon || !selBuckets[shortMon]) return;

      const cleanRowFy = normalizeFyClean(r.raw_fy);
      if (cleanRowFy === selectedFy) {
        selBuckets[shortMon][field] += amt;
        selBuckets[shortMon].total += amt;
      }
      if (cleanRowFy === currentFy) {
        curBuckets[shortMon][field] += amt;
        curBuckets[shortMon].total += amt;
      }
    });

    const selTotals = { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };
    const curTotals = { ftSalary: 0, ptSalary: 0, bonusFund: 0, total: 0 };

    const rows = hrMonths.map((mon, idx) => {
      const s = selBuckets[mon];
      const c = curBuckets[mon];
      selTotals.ftSalary += s.ftSalary;
      selTotals.ptSalary += s.ptSalary;
      selTotals.bonusFund += s.bonusFund;
      selTotals.total += s.total;

      curTotals.ftSalary += c.ftSalary;
      curTotals.ptSalary += c.ptSalary;
      curTotals.bonusFund += c.bonusFund;
      curTotals.total += c.total;

      return { no: idx + 1, month: mon, selected: s, current: c };
    });

    return {
      success: true,
      data: {
        dropdownFy: selectedFy,
        currentFy,
        rows,
        totals: { selected: selTotals, current: curTotals }
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function getFundReportData(db: any, body: any = {}) {
  try {
    const searchVal = String(body.searchVal || "").trim();
    const whereClauses: string[] = [];
    const params: any[] = [];

    if (searchVal) {
      whereClauses.push(`(name ILIKE ? OR staff_idname ILIKE ? OR CAST(staff_id AS TEXT) ILIKE ? OR position ILIKE ?)`);
      const p = `%${searchVal}%`;
      params.push(p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const list = (await db.prepare(`
      SELECT id, staff_id, join_date, fund_date, name, staff_idname, unpaid_bonus, unpaid_fund, status, resigned_date, position
      FROM staff_fulltime
      ${whereSql}
      ORDER BY id ASC
      LIMIT 1000
    `).bind(...params).all()).results || [];

    const data = list.map((r: any, i: number) => {
      const bonus = parseFloat(r.unpaid_bonus || 0);
      const fund = parseFloat(r.unpaid_fund || 0);
      const resignedDate = String(r.resigned_date || "").trim();
      const isInactive = String(r.status || "").toLowerCase() === "inactive" || Boolean(resignedDate);
      return {
        no: i + 1,
        joinDate: r.join_date || "-",
        fundDate: r.fund_date || "-",
        staffId: parseCleanIntId(r.staff_id || r.id),
        name: r.name || r.staff_idname || "",
        position: r.position || "-",
        bonusBalance: bonus,
        fundBalance: fund,
        totalBalances: round2(bonus + fund),
        status: isInactive ? "Inactive" : "Active",
        resignedDate: resignedDate || "-"
      };
    });
    return { success: true, data };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
