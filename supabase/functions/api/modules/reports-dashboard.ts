// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - EXECUTIVE DASHBOARD & FINANCIAL STATEMENT (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/reports-dashboard.ts
 */

import {
  getMyanmarDateString,
  normalizeFyStr,
  normalizeFyClean,
  getCurrentAcademicYear,
  autoDetectGender
} from "../core/utils.ts";

function countUnknownGenderRows(rows: any[] = []) {
  let m = 0, f = 0;
  rows.forEach((r: any) => {
    const rawName = String(r.name || r.fyid_name || r.staff_idname || "").trim();
    const cleanName = rawName.replace(/^\[.*?\]\s*/, "").trim();
    if (autoDetectGender(cleanName) === "Female") f++;
    else m++;
  });
  return { m, f };
}

export async function getDashboardData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyClean(body.fy || getCurrentAcademicYear());
    const fyPrefixed = `FY ${activeFy}`;

    const todayMmt = getMyanmarDateString();
    const todayMs = new Date(`${todayMmt}T00:00:00Z`).getTime();
    const sevenDaysAgo = new Date(todayMs - 6 * 86400000).toISOString().slice(0, 10);

    const batchResults = await db.batch([
      // [0] Materialized Ledger Meta Stats for Active FY
      db.prepare(`
        SELECT table_name, total_rows, total_debit, total_credit
        FROM ledger_meta_stats
        WHERE (table_name IN ('income', 'bank', 'cash', 'office', 'kitchen', 'payroll', 'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll') AND fy = ?)
           OR (table_name = 'student_money' AND fy = ?)
      `).bind(fyPrefixed, activeFy),

      // [1] COA-Driven All-Time Receivables, Loans & HR Interest/Other
      db.prepare(`
        SELECT c.report_group,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE c.report_group IN ('BANK_LOAN', 'CASH_LOAN', 'ADV_SNACK', 'ADV_UNIFORM', 'ADV_OTHER', 'HR_INTEREST', 'HR_OTHER')
        GROUP BY c.report_group
      `),

      // [2] Active-FY P&L Impact Summary via `daily_coa_summary`
      db.prepare(`
        SELECT c.account_type, c.is_pl_impact,
               COALESCE(SUM(d.total_debit), 0) as deb,
               COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE d.fy = ? AND c.is_pl_impact = 1
        GROUP BY c.account_type, c.is_pl_impact
      `).bind(fyPrefixed),

      // [3] Last 7 Days P&L Trend via `daily_coa_summary`
      db.prepare(`
        SELECT d.date,
               COALESCE(SUM(CASE WHEN c.account_type = 'REVENUE' AND d.book_code = 'INCOME' THEN (d.total_credit - d.total_debit)
                                 WHEN c.account_type = 'REVENUE' THEN (d.total_debit - d.total_credit)
                                 ELSE 0 END), 0) as revenue,
               COALESCE(SUM(CASE WHEN c.account_type = 'EXPENSE' THEN (d.total_credit - d.total_debit) ELSE 0 END), 0) as expense
        FROM daily_coa_summary d
        INNER JOIN coa_accounts c ON d.coa_id = c.id
        WHERE d.date >= ? AND d.date <= ? AND c.is_pl_impact = 1
        GROUP BY d.date
        ORDER BY d.date ASC
      `).bind(sevenDaysAgo, todayMmt),

      // [4] Office Unpaid Liabilities Column Aggregate
      db.prepare(`SELECT COALESCE(SUM(COALESCE(liabilities, 0)), 0) as "allLiab" FROM office`),

      // [5] Payroll Accrued Unpaid Bonus + Fund Aggregate
      db.prepare(`SELECT COALESCE(SUM(COALESCE(unpaid_bonus, 0) + COALESCE(unpaid_fund, 0)), 0) as "hrUnpaidTotal" FROM payroll`),

      // [6] Promotion & [7] Uniform Counts
      db.prepare(`SELECT COUNT(id) as cnt FROM promotion WHERE fy = ?`).bind(activeFy),
      db.prepare(`SELECT COUNT(product_id) as cnt FROM uniform_ledger`),

      // [8] Student Active Demographics
      db.prepare(`
        SELECT
          COUNT(id) as "totalCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' THEN 1 ELSE 0 END), 0) as "activeCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "semiCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "boarderCnt",
          COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' AND LOWER(COALESCE(category, '')) NOT LIKE '%boarder%' AND LOWER(COALESCE(category, '')) NOT LIKE '%semi%' THEN 1 ELSE 0 END), 0) as "dayCnt",
          COALESCE(SUM(CASE
            WHEN status = 'Active' AND COALESCE(transfer_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%')
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN status = 'Active' AND COALESCE(transfer_date, '') = ''
             AND (LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM student
        WHERE fy = ?
      `).bind(activeFy),

      // [9] Staff Full-Time Demographics
      db.prepare(`
        SELECT
          COUNT(id) as "activeCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%'
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM staff_fulltime
        WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
      `),

      // [10] Staff Part-Time Demographics
      db.prepare(`
        SELECT
          COUNT(id) as "activeCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
            THEN 1 ELSE 0 END), 0) as "maleCnt",
          COALESCE(SUM(CASE
            WHEN LOWER(TRIM(COALESCE(gender, ''))) IN ('female', 'f', 'မ') OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%'
            THEN 1 ELSE 0 END), 0) as "femaleCnt"
        FROM staff_parttime
        WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
      `)
    ]);

    const firstRow = (idx: number) => (batchResults[idx]?.results?.[0] || {});

    const metaRows = batchResults[0]?.results || [];
    const metaMap = new Map(metaRows.map((r: any) => [r.table_name, r]));

    const getMetaBal = (tbl: string) => {
      const m: any = metaMap.get(tbl);
      return m ? Math.round((parseFloat(m.total_debit || 0) - parseFloat(m.total_credit || 0)) * 100) / 100 : 0;
    };
    const getMetaExp = (tbl: string) => {
      const m: any = metaMap.get(tbl);
      return m ? parseFloat(m.total_credit || 0) : 0;
    };
    const getMetaCnt = (tbl: string) => {
      const m: any = metaMap.get(tbl);
      return m ? parseInt(m.total_rows || 0, 10) : 0;
    };

    const incMeta: any = metaMap.get("income");
    const totalIncome = incMeta
      ? Math.round((parseFloat(incMeta.total_credit || 0) - parseFloat(incMeta.total_debit || 0)) * 100) / 100
      : 0;

    const bankBal = getMetaBal("bank");
    const cashBal = getMetaBal("cash");
    const officeBal = getMetaBal("office");
    const kitchenBal = getMetaBal("kitchen");
    const payrollBal = getMetaBal("payroll");
    const vaultBal = getMetaBal("student_money");

    const totalExpense = Math.round((getMetaExp("office") + getMetaExp("kitchen") + getMetaExp("payroll")) * 100) / 100;
    const netProfit = Math.round((totalIncome - totalExpense) * 100) / 100;

    const coaGroupMap = new Map<string, { deb: number; cred: number }>();
    (batchResults[1]?.results || []).forEach((r: any) => {
      coaGroupMap.set(r.report_group, {
        deb: parseFloat(r.deb || 0),
        cred: parseFloat(r.cred || 0)
      });
    });
    const getGroupDebMinusCred = (g: string) => {
      const x = coaGroupMap.get(g);
      return x ? Math.round((x.deb - x.cred) * 100) / 100 : 0;
    };
    const getGroupCredMinusDeb = (g: string) => {
      const x = coaGroupMap.get(g);
      return x ? Math.round((x.cred - x.deb) * 100) / 100 : 0;
    };

    const bankLoan = getGroupDebMinusCred("BANK_LOAN");
    const cashLoan = getGroupDebMinusCred("CASH_LOAN");
    const advSnack = getGroupCredMinusDeb("ADV_SNACK");
    const advUniform = getGroupCredMinusDeb("ADV_UNIFORM");
    const othersAdv = getGroupCredMinusDeb("ADV_OTHER");

    const hrIntObj = coaGroupMap.get("HR_INTEREST");
    const hrOtherObj = coaGroupMap.get("HR_OTHER");
    const hrBankInterestAndOther = Math.round((
      (hrIntObj ? hrIntObj.deb : 0) +
      (hrOtherObj ? (hrOtherObj.deb - hrOtherObj.cred) : 0)
    ) * 100) / 100;

    const officeLiabilities = parseFloat(firstRow(4).allLiab || 0);
    const hrUnpaidTotal = parseFloat(firstRow(5).hrUnpaidTotal || 0);
    const promoCnt = parseInt(firstRow(6).cnt || 0, 10);
    const uniCnt = parseInt(firstRow(7).cnt || 0, 10);

    const stuRow = firstRow(8);
    const ftRow = firstRow(9);
    const ptRow = firstRow(10);

    const stuCnt = parseInt(stuRow.totalCnt || 0, 10);
    const stuTotal = parseInt(stuRow.activeCnt || 0, 10);
    let stuMale = parseInt(stuRow.maleCnt || 0, 10);
    let stuFemale = parseInt(stuRow.femaleCnt || 0, 10);
    const stuUnknown = Math.max(0, stuTotal - stuMale - stuFemale);

    const ftTotal = parseInt(ftRow.activeCnt || 0, 10);
    let ftMale = parseInt(ftRow.maleCnt || 0, 10);
    let ftFemale = parseInt(ftRow.femaleCnt || 0, 10);
    const ftUnknown = Math.max(0, ftTotal - ftMale - ftFemale);

    const ptTotal = parseInt(ptRow.activeCnt || 0, 10);
    let ptMale = parseInt(ptRow.maleCnt || 0, 10);
    let ptFemale = parseInt(ptRow.femaleCnt || 0, 10);
    const ptUnknown = Math.max(0, ptTotal - ptMale - ptFemale);

    if (stuUnknown > 0 || ftUnknown > 0 || ptUnknown > 0) {
      const fbTasks: any[] = [];
      const fbTags: string[] = [];
      if (stuUnknown > 0) {
        fbTags.push("stu");
        fbTasks.push(db.prepare(`
          SELECT name, fyid_name FROM student
          WHERE fy = ? AND status = 'Active' AND COALESCE(transfer_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `).bind(activeFy));
      }
      if (ftUnknown > 0) {
        fbTags.push("ft");
        fbTasks.push(db.prepare(`
          SELECT name, staff_idname FROM staff_fulltime
          WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `));
      }
      if (ptUnknown > 0) {
        fbTags.push("pt");
        fbTasks.push(db.prepare(`
          SELECT name, staff_idname FROM staff_parttime
          WHERE status = 'Active' AND COALESCE(resigned_date, '') = ''
            AND NOT (LOWER(TRIM(COALESCE(gender, ''))) IN ('male', 'm', 'ကျား', 'female', 'f', 'မ')
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'mal%'
                     OR LOWER(TRIM(COALESCE(gender, ''))) LIKE 'fem%')
        `));
      }
      const fbRes = await db.batch(fbTasks);
      fbTags.forEach((tag, idx) => {
        const c = countUnknownGenderRows(fbRes[idx]?.results || []);
        if (tag === "stu") { stuMale += c.m; stuFemale += c.f; }
        else if (tag === "ft") { ftMale += c.m; ftFemale += c.f; }
        else if (tag === "pt") { ptMale += c.m; ptFemale += c.f; }
      });
    }

    const totalEntries =
      getMetaCnt("income") + getMetaCnt("cash") + getMetaCnt("bank") +
      getMetaCnt("office") + getMetaCnt("kitchen") + getMetaCnt("payroll") +
      getMetaCnt("student_money") + getMetaCnt("ca_bank") + getMetaCnt("ca_cash") +
      getMetaCnt("ca_office") + getMetaCnt("ca_kitchen") + getMetaCnt("ca_payroll") +
      stuCnt + promoCnt + uniCnt + ftTotal + ptTotal;

    let plRevenue = 0;
    let plExpense = 0;
    (batchResults[2]?.results || []).forEach((r: any) => {
      if (r.account_type === "REVENUE") plRevenue += Math.abs(parseFloat(r.cred || 0) - parseFloat(r.deb || 0));
      if (r.account_type === "EXPENSE") plExpense += parseFloat(r.cred || 0) - parseFloat(r.deb || 0);
    });

    const last7Days = (batchResults[3]?.results || []).map((r: any) => ({
      date: r.date,
      revenue: Math.round(parseFloat(r.revenue || 0) * 100) / 100,
      expense: Math.round(parseFloat(r.expense || 0) * 100) / 100
    }));

    return {
      success: true,
      fy: activeFy,
      data: {
        financials: {
          totalIncome,
          totalExpense,
          netProfit,
          totalEntries,
          plRevenue: Math.round(plRevenue * 100) / 100,
          plExpense: Math.round(plExpense * 100) / 100,
          plNetProfit: Math.round((plRevenue - plExpense) * 100) / 100
        },
        balances: {
          bank: bankBal,
          cash: cashBal,
          office: officeBal,
          kitchen: kitchenBal,
          payroll: payrollBal,
          vault: vaultBal,
          total: Math.round((bankBal + cashBal + officeBal + kitchenBal + payrollBal) * 100) / 100
        },
        liabilities: {
          bankLoan,
          cashLoan,
          officeLiabilities,
          hrUnpaidTotal,
          hrBankInterestAndOther,
          total: Math.round((bankLoan + cashLoan + officeLiabilities + hrUnpaidTotal + hrBankInterestAndOther) * 100) / 100
        },
        receivables: {
          advanceSnack: advSnack,
          advanceUniform: advUniform,
          otherAdvance: othersAdv,
          total: Math.round((advSnack + advUniform + othersAdv) * 100) / 100
        },
        demographics: {
          students: {
            male: stuMale, female: stuFemale, total: stuTotal,
            boarder: parseInt(stuRow.boarderCnt || 0, 10),
            semiBoarder: parseInt(stuRow.semiCnt || 0, 10),
            dayStudent: parseInt(stuRow.dayCnt || 0, 10)
          },
          fullTimeStaff: { male: ftMale, female: ftFemale, total: ftTotal },
          partTimeStaff: { male: ptMale, female: ptFemale, total: ptTotal },
          totalActive: stuTotal + ftTotal + ptTotal,
          totalMale: stuMale + ftMale + ptMale,
          totalFemale: stuFemale + ftFemale + ptFemale
        },
        last7Days
      }
    };
  } catch (err: any) {
    console.error("Error in getDashboardData:", err);
    return { success: false, message: err.message };
  }
}

export async function getFinancialReportData(db: any, body: any = {}) {
  try {
    const activeFy = normalizeFyStr(body.fy || `FY ${getCurrentAcademicYear()}`);

    const [summaryRes, hrAccrualRes] = await db.batch([
      db.prepare(`
        SELECT
          d.book_code,
          d.coa_id,
          COALESCE(c.account_code, '') as account_code,
          COALESCE(c.account_type, '') as account_type,
          COALESCE(c.category, '') as category,
          COALESCE(c.sub_category, '') as sub_category,
          COALESCE(c.report_group, '') as report_group,
          COALESCE(c.is_pl_impact, 1) as is_pl_impact,
          COALESCE(SUM(d.total_debit), 0) as deb,
          COALESCE(SUM(d.total_credit), 0) as cred
        FROM daily_coa_summary d
        LEFT JOIN coa_accounts c ON d.coa_id = c.id
        WHERE d.fy = ?
        GROUP BY d.book_code, d.coa_id, c.account_code, c.account_type, c.category, c.sub_category, c.report_group, c.is_pl_impact
      `).bind(activeFy),

      db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN COALESCE(unpaid_bonus, 0) != 0 THEN unpaid_bonus ELSE 0 END), 0) as "hrBonus",
          COALESCE(SUM(CASE WHEN COALESCE(unpaid_fund, 0) != 0 THEN unpaid_fund ELSE 0 END), 0) as "hrFund"
        FROM payroll
        WHERE fy = ?
      `).bind(activeFy)
    ]);

    const rows = summaryRes?.results || [];
    const hrAccrual = hrAccrualRes?.results?.[0] || {};

    let boarder = 0, semiBoarder = 0, dayStudent = 0;
    let registration = 0, services = 0, ferry = 0, nightStudy = 0, incomeOthers = 0;

    const office = {
      adminExp: 0, vehicleExp: 0, donationSocial: 0, assetsMaterials: 0,
      construction: 0, hrStaffBenefit: 0, studentRefund: 0, ferryPayment: 0,
      drawingAcc1: 0, drawingAcc2: 0, total: 0
    };
    const kitchen = {
      riceOil: 0, fishMeatEggs: 0, beansVegetables: 0, home1Exp: 0,
      home2Exp: 0, others: 0, total: 0
    };
    const payroll = {
      fullTimeSalary: 0, partTimeSalary: 0, fullTimeBonus: 0, fullTimeFund: 0, total: 0
    };
    let hrBankInterest = 0;
    let hrOther = 0;
    let uniformProfit = 0;
    let otherIncome = 0;
    const customAccounts: any[] = [];

    for (const r of rows) {
      const book = String(r.book_code || "").toUpperCase();
      const rg = String(r.report_group || "").toUpperCase();
      const cat = String(r.category || "").trim();
      const subCat = String(r.sub_category || "").trim();
      const deb = parseFloat(r.deb || 0);
      const cred = parseFloat(r.cred || 0);

      if (book === "INCOME") {
        const net = cred - deb;
        const catLow = cat.toLowerCase();
        if (catLow.includes("semi")) semiBoarder += net;
        else if (catLow.includes("boarder")) boarder += net;
        else if (catLow.includes("day")) dayStudent += net;

        const subLow = subCat.toLowerCase();
        if (subLow.includes("registration")) registration += net;
        else if (subLow.includes("service")) services += net;
        else if (subLow.includes("ferry")) ferry += net;
        else if (subLow.includes("night")) nightStudy += net;
        else incomeOthers += net;
        continue;
      }

      if (book === "OFFICE") {
        office.total += cred;
        switch (rg) {
          case "OFFICE_ADMIN":    office.adminExp += cred; break;
          case "OFFICE_VEHICLE":  office.vehicleExp += cred; break;
          case "OFFICE_DONATION": office.donationSocial += cred; break;
          case "OFFICE_ASSETS":   office.assetsMaterials += cred; break;
          case "OFFICE_CONST":    office.construction += cred; break;
          case "OFFICE_BENEFIT":  office.hrStaffBenefit += cred; break;
          case "STUDENT_REFUND":  office.studentRefund += cred; break;
          case "OFFICE_FERRY":    office.ferryPayment += cred; break;
          case "DRAWING_1":       office.drawingAcc1 += cred; break;
          case "DRAWING_2":       office.drawingAcc2 += cred; break;
          default: break;
        }
      } else if (book === "KITCHEN") {
        kitchen.total += cred;
        switch (rg) {
          case "KIT_RICE":   kitchen.riceOil += cred; break;
          case "KIT_MEAT":   kitchen.fishMeatEggs += cred; break;
          case "KIT_VEG":    kitchen.beansVegetables += cred; break;
          case "KIT_HOME1":  kitchen.home1Exp += cred; break;
          case "KIT_HOME2":  kitchen.home2Exp += cred; break;
          default:           kitchen.others += cred; break;
        }
      } else if (book === "PAYROLL") {
        payroll.total += cred;
        switch (rg) {
          case "PAYROLL_FT_SAL": payroll.fullTimeSalary += cred; break;
          case "PAYROLL_PT_SAL": payroll.partTimeSalary += cred; break;
          case "PAYROLL_FT_BON": payroll.fullTimeBonus += cred; break;
          case "PAYROLL_FT_FND": payroll.fullTimeFund += cred; break;
          case "HR_INTEREST":    hrBankInterest += deb; break;
          case "HR_OTHER":       hrOther += (deb - cred); break;
          default: break;
        }
      } else if (book === "BANK" || book === "CASH") {
        if (rg === "UNIFORM_PROFIT") uniformProfit += (deb - cred);
        else if (rg === "OTHER_INCOME") otherIncome += (deb - cred);
      }

      if (Number(r.is_pl_impact) === 1 && rg.startsWith("CUSTOM_")) {
        customAccounts.push({
          bookCode: book,
          accountCode: r.account_code,
          accountType: r.account_type,
          category: cat,
          subCategory: subCat,
          debit: deb,
          credit: cred
        });
      }
    }

    const hrBonus = parseFloat(hrAccrual.hrBonus || 0);
    const hrFund = parseFloat(hrAccrual.hrFund || 0);
    const totalHrLiabilities = hrBonus + hrFund + hrBankInterest + hrOther;

    return {
      success: true,
      data: {
        fy: activeFy,
        categories: { boarder, semiBoarder, dayStudent, total: boarder + semiBoarder + dayStudent },
        accounts: { registration, services, ferry, nightStudy, others: incomeOthers, total: registration + services + ferry + nightStudy + incomeOthers },
        otherRevenue: { uniformProfit, otherIncome, total: uniformProfit + otherIncome },
        office,
        kitchen,
        payroll,
        hrPayroll: {
          fullTimeBonus: hrBonus,
          fullTimeFund: hrFund,
          bankInterest: hrBankInterest,
          other: hrOther,
          total: totalHrLiabilities
        },
        customAccounts
      }
    };
  } catch (err: any) {
    console.error("Error in getFinancialReportData:", err);
    return { success: false, message: "ဘဏ္ဍာရေး အစီရင်ခံစာ ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
