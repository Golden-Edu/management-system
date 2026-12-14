// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - EXPORT, EMAIL BACKUP, EXCEL IMPORTER & ZIP RESTORE (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/settings-backup.ts
 */

import {
  getMyanmarDateString,
  calculateAcademicFyFromDate,
  getMonthYearLabel,
  normalizeFyStr,
  normalizeFyClean,
  parseAccountingNum,
  generateUniqueId,
  recalculateLedgerBalances,
  getCurrentAcademicYear
} from "../core/utils.ts";
import { resolveCoaForEntry } from "./coa.ts";

function safeBase64Encode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function safeCsvCell(val: any): string {
  const s = String(val !== null && val !== undefined ? val : "");
  const escaped = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${escaped.replace(/"/g, '""')}"`;
}

export async function exportGroupDataByFy(db: any, body: any = {}, userSession: any = null) {
  try {
    const groupKey = String(body.groupKey || body.bookKey || "main").toLowerCase().trim();
    const rawFy = String(body.fy || "").trim();
    const fyFilter = (rawFy && rawFy.toLowerCase() !== "all" && rawFy.toLowerCase() !== "all fy")
      ? normalizeFyClean(rawFy)
      : "";

    const fromDate = String(body.fromDate || "").trim();
    const toDate = String(body.toDate || "").trim();

    const role = userSession?.role || "Viewer";
    const canSeeSensitive = ["Owner", "Admin", "Finance", "HR"].includes(role);

    let groupTitle = "Main Cash Book";
    let tableDefs: any[] = [];

    const getDateColumnName = (tblKey: string) => {
      if (["staff_fulltime", "staff_parttime"].includes(tblKey)) return "join_date";
      return "date";
    };

    if (groupKey === "cashier" || groupKey.startsWith("ca_") || groupKey.startsWith("ca")) {
      groupTitle = "Cashier Cash Book";
      tableDefs = [
        { key: "ca_bank", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "ca_bank", title: "CASHIER BANK BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "ca_cash", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "ca_cash", title: "CASHIER CASH BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "ca_office", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "ca_office", title: "CASHIER OFFICE BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "ca_kitchen", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "ca_kitchen", title: "CASHIER KITCHEN BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "ca_payroll", columns: "no, date, responsibility_person, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "ca_payroll", title: "CASHIER PAYROLL BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] }
      ];
    } else {
      groupTitle = "Main Cash Book";
      tableDefs = [
        { key: "bank", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "bank", title: "MAIN BANK BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "cash", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "cash", title: "MAIN CASH BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "office", columns: "no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances, liabilities, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "office", title: "OFFICE EXP BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "UNIT", "UNIT PRICE", "METHOD", "DEBIT", "CREDIT", "BALANCES", "LIABILITIES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "kitchen", columns: "no, date, category, sub_category, description, method, debit, credit, balances, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "kitchen", title: "KITCHEN EXP BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "payroll", columns: "no, date, category, sub_category, staff_id, description, method, debit, credit, balances, unpaid_bonus, unpaid_fund, transfer, vr_no, my, fy, book_name, account_code, account_type, created_by, created_at, uniqueid", tabName: "payroll", title: "HR PAYROLL EXP BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "STAFF ID", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "UNPAID BONUS", "UNPAID FUND", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "income", columns: "no, effect_date, date, fy, student_id as id, fyid, fyid_name, class, category, sub_category, method, debit, credit, aut_amount, promo, my, vr_no, remark, account_code, account_type, created_by, created_at, uniqueid", tabName: "income", title: "MAIN INCOME BOOK", hasFy: true, hasDateFilter: true, headers: ["NO", "EFFECT DATE", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "CATEGORY", "SUB CATEGORY", "METHOD", "DEBIT", "CREDIT", "AUT AMOUNT", "PROMO", "MY", "VR NO", "REMARK", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "student", columns: "no, stu_status, date, fy, student_id as id, fyid, name, gender, class, category, promo, status, transfer_date, nfc_tag_id, parents_name, phone_no, address, created_by, created_at, uniqueid", tabName: "student", title: "STUDENT LIST", hasFy: true, hasDateFilter: true, headers: ["NO", "STU STATUS", "DATE", "FY", "ID", "FYID", "NAME", "GENDER", "CLASS", "CATEGORY", "PROMO", "STATUS", "TRANSFER DATE", "NFC TAG ID", "PARENTS NAME", "PHONE NO", "ADDRESS", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "student_money", columns: "no, date, fy, student_id as id, fyid, fyid_name, class, method, debit, credit, balances, remark, created_by, created_at, uniqueid", tabName: "student_money", title: "STUDENT MONEY LEDGER", hasFy: true, hasDateFilter: true, headers: ["NO", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "METHOD", "DEBIT", "CREDIT", "BALANCES", "REMARK", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "uniform_ledger", columns: "no, product_id, product_name, type, size, opening_stock, unit_price, total_amount, selling_price, profit_amount, selling_unit, current_qty, total_stock_value, created_by, created_at, uniqueid", tabName: "uniform", title: "UNIFORM LEDGER", hasFy: false, hasDateFilter: false, headers: ["NO", "PRODUCT ID", "PRODUCT NAME", "TYPE", "SIZE", "OPENING STOCK", "UNIT PRICE", "TOTAL AMOUNT", "SELLING PRICE", "PROFIT AMOUNT", "SELLING UNIT", "CURRENT QTY", "TOTAL STOCK VALUE", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "promotion", columns: "no, fy, class, category, registration, original_price, pro_a, pro_b, pro_c, pro_d, pro_e, half_scholar, full_scholar, remark, created_by, created_at, uniqueid", tabName: "promotion", title: "PROMOTION LIST", hasFy: true, hasDateFilter: false, headers: ["NO", "FY", "CLASS", "CATEGORY", "Registration", "Original price", "Pro A", "Pro B", "Pro C", "Pro D", "Pro E", "Half scholar", "Full scholar", "Remark", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "staff_fulltime", columns: "no, join_date, category, staff_id, name, staff_idname, education, position, salary_grade, working_days, basic_amt, extra_amt, total_salary, bonus, fund, total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no, email, fund_date, unpaid_bonus, unpaid_fund, created_by, created_at, uniqueid", tabName: "staff_fulltime", title: "FULL TIME STAFF LIST", hasFy: false, hasDateFilter: true, headers: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "STAFF IDNAME", "EDUCATION", "POSITION", "SALARY GRADE", "WORKING DAYS", "BASIC AMT", "EXTRA AMT", "TOTAL SALARY", "BONUS", "FUND", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "FUND DATE", "UNPAID BONUS", "UNPAID FUND", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "staff_parttime", columns: "no, join_date, category, staff_id, name, staff_idname, education, position, total_salary, total_net_amt, resigned_date, status, gender, nrc_no, bank_account, phone_no, email, created_by, created_at, uniqueid", tabName: "staff_parttime", title: "PART TIME STAFF LIST", hasFy: false, hasDateFilter: true, headers: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "STAFF IDNAME", "EDUCATION", "POSITION", "TOTAL SALARY", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "CREATED BY", "CREATED AT", "UNIQUEID"] },
        { key: "salary_grade_matrix", columns: "id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g, grade_h, grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at", tabName: "salary_grade_matrix", title: "SALARY GRADE MATRIX", hasFy: false, hasDateFilter: false, headers: ["ID", "GRADE A", "GRADE B", "GRADE C", "GRADE D", "GRADE E", "GRADE F", "GRADE G", "GRADE H", "GRADE I", "GRADE J", "GRADE K", "GRADE L", "BONUS RATE", "FUND RATE", "UPDATED AT"] },
        { key: "coa_accounts", columns: "id, account_code, account_type, category, sub_category, book_scope, report_group, is_pl_impact, is_system_locked, is_active, created_by, created_at", tabName: "coa_accounts", title: "CHART OF ACCOUNTS", hasFy: false, hasDateFilter: false, headers: ["ID", "ACCOUNT CODE", "ACCOUNT TYPE", "CATEGORY", "SUB CATEGORY", "BOOK SCOPE", "REPORT GROUP", "IS PL IMPACT", "IS SYSTEM LOCKED", "IS ACTIVE", "CREATED BY", "CREATED AT"] }
      ];
    }

    let csvContent = "";
    let grandTotalRecords = 0;
    const tablesDict: Record<string, any> = {};

    let dateRangeTitleText = `All FY`;
    if (fyFilter && !fromDate && !toDate) dateRangeTitleText = `FY: ${fyFilter}`;
    else if (fromDate && toDate) dateRangeTitleText = `Date: ${fromDate} to ${toDate}`;
    else if (fromDate) dateRangeTitleText = `Date: From ${fromDate}`;
    else if (toDate) dateRangeTitleText = `Date: Up to ${toDate}`;

    for (const tDef of tableDefs) {
      let rows: any[] = [];
      const dateCol = getDateColumnName(tDef.key);

      try {
        const conditions: string[] = [];
        const params: any[] = [];

        if (fyFilter && tDef.hasFy) {
          const cleanOnly = ["student", "student_money", "promotion"].includes(tDef.key);
          conditions.push(`fy = ?`);
          params.push(cleanOnly ? fyFilter : `FY ${fyFilter}`);
        }

        if (tDef.hasDateFilter) {
          if (fromDate) { conditions.push(`${dateCol} >= ?`); params.push(fromDate); }
          if (toDate)   { conditions.push(`${dateCol} <= ?`); params.push(toDate); }
        }

        let q = `SELECT ${tDef.columns} FROM ${tDef.key}`;
        if (conditions.length > 0) q += ` WHERE ${conditions.join(" AND ")}`;
        q += ` ORDER BY id ASC`;

        const res = await db.prepare(q).bind(...params).all();
        rows = (res && res.results) ? res.results : [];
      } catch (e) { }

      grandTotalRecords += rows.length;

      const isStaffTable = (tDef.key === "staff_fulltime" || tDef.key === "staff_parttime");
      const sanitizedRows = rows.map((r: any) => {
        if (!isStaffTable || canSeeSensitive) return r;
        return {
          ...r,
          basic_amt: 0, extra_amt: 0, total_salary: 0, bonus: 0, fund: 0,
          total_net_amt: 0, unpaid_bonus: 0, unpaid_fund: 0,
          nrc_no: "***", bank_account: "***", phone_no: "***", email: "***"
        };
      });

      tablesDict[tDef.tabName] = {
        title: tDef.title,
        headers: tDef.headers,
        rows: sanitizedRows
      };

      csvContent += `\n==================================================\n`;
      csvContent += `=== TABLE: ${tDef.title} (${dateRangeTitleText}) ===\n`;
      csvContent += `==================================================\n`;
      csvContent += tDef.headers.join(",") + "\n";

      if (sanitizedRows.length > 0) {
        sanitizedRows.forEach((r: any, idx: number) => {
          const rowLine = tDef.headers.map((h: string) => {
            const hKey = h.toLowerCase().replace(/\s+/g, "_");
            const val = r[hKey] !== undefined ? r[hKey] : (r[h] !== undefined ? r[h] : (h === "NO" ? idx + 1 : ""));
            return safeCsvCell(val);
          }).join(",");
          csvContent += rowLine + "\n";
        });
      } else {
        csvContent += `"# NO RECORDS FOUND #"\n`;
      }
      csvContent += `\n`;
    }

    return {
      success: true,
      groupTitle,
      groupKey,
      fy: fyFilter || "All FY",
      dateRangeTitle: dateRangeTitleText,
      totalRecords: grandTotalRecords,
      tables: tablesDict,
      csvText: csvContent
    };
  } catch (err: any) {
    console.error("Error in exportGroupDataByFy:", err);
    return { success: false, message: "Export ဒေတာ ထုတ်ယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function exportBookDataByFy(db: any, body: any, userSession: any = null) {
  return await exportGroupDataByFy(db, body, userSession);
}

export async function sendGroupEmailBackupByFy(db: any, userSession: any, body: any = {}, env: any = {}) {
  try {
    const groupKey = String(body.groupKey || body.bookKey || "main").toLowerCase().trim();
    const fyFilter = String(body.fy || "All FY").trim();
    const fromDate = String(body.fromDate || "").trim();
    const toDate = String(body.toDate || "").trim();
    const targetEmail = env?.BACKUP_EMAIL || "goldeneduprivateschool@gmail.com";
    const senderName = userSession?.name || userSession?.username || "Admin";

    const now = new Date();
    const timestampStr = now.toLocaleDateString("en-GB") + " " + now.toLocaleTimeString("en-US");

    const resendKey = env?.RESEND_API_KEY || Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      return {
        success: false,
        message: `⚠️ Supabase Secrets တွင် RESEND_API_KEY မသတ်မှတ်ရသေးပါသဖြင့် ${targetEmail} သို့ အီးမေးလ် မပို့နိုင်ပါ။`
      };
    }

    let attachmentPayload: any = null;
    let groupTitle = groupKey === "cashier" ? "Cashier Cash Book" : "Main Cash Book";
    let fileFormatName = "Excel (.xlsx)";

    let dateSuffix = `FY${fyFilter || "ALL"}`;
    if (fromDate && toDate) dateSuffix = `D_${fromDate}_to_${toDate}`;
    else if (fromDate) dateSuffix = `D_From_${fromDate}`;
    else if (toDate) dateSuffix = `D_UpTo_${toDate}`;

    if (body.excelBase64 && String(body.excelBase64).trim().length > 0) {
      const fileName = body.fileName || `${groupTitle.replace(/\s+/g, "_")}_${dateSuffix}_${now.toISOString().slice(0, 10)}.xlsx`;
      attachmentPayload = { filename: fileName, content: body.excelBase64 };
      fileFormatName = "Multi-Tab Excel (.xlsx)";
    } else {
      const exportRes = await exportGroupDataByFy(db, { groupKey, fy: fyFilter, fromDate, toDate }, userSession);
      const rawCsvText = exportRes.csvText || "NO DATA";
      groupTitle = exportRes.groupTitle || groupTitle;
      const fileName = `${groupTitle.replace(/\s+/g, "_")}_${dateSuffix}_${now.toISOString().slice(0, 10)}.csv`;

      attachmentPayload = {
        filename: fileName,
        content: safeBase64Encode("\uFEFF" + rawCsvText)
      };
      fileFormatName = "Multi-Section CSV (.csv)";
    }

    let reportPeriodTxt = `Fiscal Year: ${fyFilter}`;
    if (fromDate || toDate) {
      reportPeriodTxt = `Date Filter: ${fromDate || "Start"} to ${toDate || "End"}`;
    }

    const emailPayload = {
      from: "Golden ERP Backup <onboarding@resend.dev>",
      to: [targetEmail],
      subject: `[GOLDEN ERP BACKUP] ${groupTitle} Data (${timestampStr})`,
      html: `
        <div style="font-family: sans-serif; padding: 20px; background-color: #0c1322; color: #e2e8f0; border-radius: 12px; border: 1px solid #1e293b;">
          <h2 style="color: #38bdf8; border-bottom: 1px solid #334155; padding-bottom: 8px;">GOLDEN ERP SYSTEM - REAL BACKUP REPORT</h2>
          <p><strong>Group Name:</strong> ${groupTitle}</p>
          <p><strong>${reportPeriodTxt}</strong></p>
          <p><strong>Backup Format:</strong> ${fileFormatName}</p>
          <p><strong>Sent Date & Time:</strong> ${timestampStr}</p>
          <p><strong>Dispatched By:</strong> ${senderName}</p>
          <hr style="border-color: #334155;" />
          <p style="font-size: 11px; color: #94a3b8;">* Real Master Backup data is attached to this email.</p>
        </div>
      `,
      attachments: [attachmentPayload]
    };

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(emailPayload)
    });

    if (!resendRes.ok) {
      const errTxt = await resendRes.text();
      throw new Error(`Resend Email API Error: ${resendRes.status} - ${errTxt}`);
    }

    return {
      success: true,
      message: `'${groupTitle}' ၏ ${fileFormatName} Backup Data အား ${targetEmail} သို့ အောင်မြင်စွာ ပို့ဆောင်ပြီးပါပြီ။\n\n(Sent Date: ${timestampStr})`
    };
  } catch (err: any) {
    console.error("Error in sendGroupEmailBackupByFy:", err);
    return { success: false, message: "အီးမေးလ် ပေးပို့ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function sendEmailBackupByFy(db: any, userSession: any, body: any, env: any) {
  return await sendGroupEmailBackupByFy(db, userSession, body, env);
}

// ==============================================================================
// EXCEL BATCH IMPORTER & FULL ZIP BACKUP / RESTORE
// ==============================================================================

function pickCol(row: any, keys: string[], fallback: any = "") {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== "") {
      return row[k];
    }
  }
  const lowerMap = new Map(Object.keys(row).map((rk) => [rk.toLowerCase().trim(), row[rk]]));
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase().trim());
    if (val !== undefined && val !== null && String(val).trim() !== "") return val;
  }
  return fallback;
}

export async function importBatchLedgerData(db: any, userSession: any, body: any = {}) {
  try {
    const domain = String(body.targetDomain || "").toLowerCase().trim();
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const createdBy = userSession?.name || userSession?.username || "Import";
    if (rows.length === 0) return { success: true, insertedCount: 0 };

    const ledgerDomains = ["bank", "cash", "office", "kitchen", "payroll"];
    if (!ledgerDomains.includes(domain)) {
      return { success: true, insertedCount: 0, message: `Skipped unsupported import domain: ${domain}` };
    }

    const stmts: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const dateStr = getMyanmarDateString(pickCol(r, ["DATE", "date"], getMyanmarDateString()));
      const category = String(pickCol(r, ["CATEGORY", "category"], "General")).trim();
      const subCategory = String(pickCol(r, ["SUB CATEGORY", "SUB_CATEGORY", "sub_category"], "General")).trim();
      const description = String(pickCol(r, ["DESCRIPTION", "description"], "")).trim();
      const method = String(pickCol(r, ["METHOD", "method"], domain === "bank" ? "Bank" : "Cash")).trim();
      const debit = parseAccountingNum(pickCol(r, ["DEBIT", "debit"], 0));
      const credit = parseAccountingNum(pickCol(r, ["CREDIT", "credit"], 0));
      const vrNo = String(pickCol(r, ["VR NO", "VR_NO", "vr_no"], "")).trim();
      const my = String(pickCol(r, ["MY", "my"], getMonthYearLabel(dateStr))).trim();
      const fy = normalizeFyStr(pickCol(r, ["FY", "fy"], calculateAcademicFyFromDate(dateStr)));
      const no = parseInt(String(pickCol(r, ["NO", "no"], i + 1)), 10) || (i + 1);
      const uniqueid = String(pickCol(r, ["UNIQUEID", "uniqueid", "uniqueId"], "")).trim() || generateUniqueId("IMP");

      const coa = await resolveCoaForEntry(db, {
        category,
        subCategory,
        bookScope: domain.toUpperCase(),
        uniqueId: uniqueid,
        debit,
        credit
      });

      if (domain === "office") {
        const unit = parseAccountingNum(pickCol(r, ["UNIT", "unit"], 0));
        const unitPrice = parseAccountingNum(pickCol(r, ["UNIT PRICE", "unit_price"], 0));
        const liabilities = parseAccountingNum(pickCol(r, ["LIABILITIES", "liabilities"], 0));
        stmts.push(
          db.prepare(`
            INSERT INTO office (no, date, category, sub_category, description, unit, unit_price, method, debit, credit, balances, liabilities, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'Office Exp Book', ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, description, unit, unitPrice, method, debit, credit, liabilities, vrNo, my, fy, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      } else if (domain === "payroll") {
        const staffId = String(pickCol(r, ["STAFF ID", "staff_id"], "Normal")).trim();
        const unpaidBonus = parseAccountingNum(pickCol(r, ["UNPAID BONUS", "unpaid_bonus"], 0));
        const unpaidFund = parseAccountingNum(pickCol(r, ["UNPAID FUND", "unpaid_fund"], 0));
        stmts.push(
          db.prepare(`
            INSERT INTO payroll (no, date, category, sub_category, staff_id, description, method, debit, credit, balances, unpaid_bonus, unpaid_fund, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'HR Payroll Exp Book', ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, staffId, description, method, debit, credit, unpaidBonus, unpaidFund, vrNo, my, fy, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      } else {
        stmts.push(
          db.prepare(`
            INSERT INTO ${domain} (no, date, category, sub_category, description, method, debit, credit, balances, vr_no, my, fy, book_name, created_by, uniqueid, coa_id, account_code, account_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (uniqueid) DO NOTHING
          `).bind(no, dateStr, coa.category, coa.subCategory, description, method, debit, credit, vrNo, my, fy, domain, createdBy, uniqueid, coa.coaId, coa.accountCode, coa.accountType)
        );
      }
    }

    if (stmts.length > 0) {
      await db.batch(stmts);
    }
    if (Number(body.batchIndex) >= Number(body.totalBatches) - 1) {
      await recalculateLedgerBalances(db, domain, null, null, { forceFullHeal: true });
    }

    return { success: true, insertedCount: stmts.length };
  } catch (err: any) {
    console.error("Error in importBatchLedgerData:", err);
    return { success: false, message: err.message };
  }
}

export async function exportFullSystemBackup(db: any, _body: any = {}, userSession: any = null) {
  try {
    const role = userSession?.role || "Viewer";
    const canSeeSensitive = ["Owner", "Admin", "Finance", "HR"].includes(role);

    const backupTables = [
      "coa_accounts", "bank", "cash", "office", "kitchen", "payroll",
      "ca_bank", "ca_cash", "ca_office", "ca_kitchen", "ca_payroll",
      "income", "student", "student_money", "pm_cashier_book", "canteen_book",
      "promotion", "uniform_ledger", "staff_fulltime", "staff_parttime",
      "salary_grade_matrix", "pos_items_master", "pos_suppliers", "pos_purchases",
      "pos_sales_orders", "pos_cash_book", "canteen_settlements", "canteen_day_closures",
      "pos_waste_records", "pos_surplus_records", "pos_settings"
    ];

    const results = await db.batch(
      backupTables.map((tbl) => db.prepare(`SELECT * FROM ${tbl} ORDER BY 1 ASC`))
    );

    const tables: Record<string, any[]> = {};
    backupTables.forEach((tbl, idx) => {
      let rows = results[idx]?.results || [];
      if ((tbl === "staff_fulltime" || tbl === "staff_parttime") && !canSeeSensitive) {
        rows = rows.map((r: any) => ({
          ...r, basic_amt: 0, extra_amt: 0, total_salary: 0, bonus: 0, fund: 0,
          total_net_amt: 0, nrc_no: "***", bank_account: "***", phone_no: "***", email: "***"
        }));
      }
      tables[tbl] = rows;
    });

    return { success: true, data: { tables } };
  } catch (err: any) {
    console.error("Error in exportFullSystemBackup:", err);
    return { success: false, message: "ZIP Backup ထုတ်ယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

const ALLOWED_RESTORE_COLS: Record<string, string[]> = {
  coa_accounts: ["account_code", "account_type", "category", "sub_category", "book_scope", "report_group", "is_pl_impact", "is_system_locked", "is_active", "created_by"],
  bank: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  cash: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  office: ["no", "date", "category", "sub_category", "description", "unit", "unit_price", "method", "debit", "credit", "balances", "liabilities", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  kitchen: ["no", "date", "category", "sub_category", "description", "method", "debit", "credit", "balances", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  payroll: ["no", "date", "category", "sub_category", "staff_id", "description", "method", "debit", "credit", "balances", "unpaid_bonus", "unpaid_fund", "transfer", "vr_no", "my", "fy", "book_name", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  income: ["no", "effect_date", "date", "fy", "student_id", "fyid", "fyid_name", "class", "category", "sub_category", "method", "debit", "credit", "aut_amount", "promo", "my", "vr_no", "remark", "created_by", "uniqueid", "coa_id", "account_code", "account_type", "is_locked"],
  student: ["no", "stu_status", "date", "fy", "student_id", "fyid", "name", "fyid_name", "class", "category", "promo", "transfer_date", "status", "gender", "nfc_tag_id", "parents_name", "phone_no", "address", "created_by", "uniqueid"],
  student_money: ["no", "date", "fy", "student_id", "fyid", "fyid_name", "class", "method", "debit", "credit", "balances", "remark", "created_by", "uniqueid"],
  pm_cashier_book: ["no", "date", "responsibility_person", "category", "description", "method", "debit", "credit", "balances", "vr_no", "my", "fy", "created_by", "uniqueid", "is_locked"],
  canteen_book: ["no", "date", "category", "description", "method", "debit", "credit", "balances", "vr_no", "my", "fy", "created_by", "uniqueid", "is_locked"],
  promotion: ["no", "fy", "class", "category", "registration", "original_price", "pro_a", "pro_b", "pro_c", "pro_d", "pro_e", "half_scholar", "full_scholar", "remark", "created_by", "uniqueid"],
  uniform_ledger: ["no", "product_id", "product_name", "type", "size", "opening_stock", "unit_price", "total_amount", "selling_price", "profit_amount", "selling_unit", "current_qty", "total_stock_value", "created_by", "uniqueid"]
};

export async function restoreSystemBackup(db: any, _userSession: any, body: any = {}) {
  try {
    const tables = body.tables || {};
    let restoredCount = 0;

    for (const [tbl, allowedCols] of Object.entries(ALLOWED_RESTORE_COLS)) {
      const rows = Array.isArray(tables[tbl]) ? tables[tbl] : [];
      if (rows.length === 0) continue;

      const placeholders = allowedCols.map(() => "?").join(", ");
      const colList = allowedCols.join(", ");
      const conflictTarget = tbl === "coa_accounts" ? "account_code" : "uniqueid";

      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const stmts = chunk.map((r: any) => {
          const vals = allowedCols.map((c) => (r[c] === undefined ? null : r[c]));
          return db.prepare(`
            INSERT INTO ${tbl} (${colList}) VALUES (${placeholders})
            ON CONFLICT (${conflictTarget}) DO NOTHING
          `).bind(...vals);
        });
        await db.batch(stmts);
        restoredCount += chunk.length;
      }
    }

    return {
      success: true,
      restoredCount,
      message: `Backup Archive မှ မှတ်တမ်း (${restoredCount}) ခုအား စစ်ဆေးထည့်သွင်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in restoreSystemBackup:", err);
    return { success: false, message: "Restore ပြုလုပ်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
