// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - ROLE-BASED ACCESS CONTROL (RBAC) & DYNAMIC PAGE PERMISSIONS (V2.3 HARDENED)
 * File: supabase/functions/api/core/rbac.ts
 */

import { getMyanmarDateString } from "./utils.ts";

export const ERP_PAGE_DEFS = [
  { key: "dashboard",        label: "Home Dashboard",       group: "Overview" },
  { key: "bank",             label: "Main Bank Book",       group: "Main Books" },
  { key: "cash",             label: "Main Cash Book",       group: "Main Books" },
  { key: "income",           label: "Main Income Book",     group: "Main Books" },
  { key: "office",           label: "Office Exp Book",      group: "Expense Books" },
  { key: "kitchen",          label: "Kitchen Exp Book",     group: "Expense Books" },
  { key: "hr",               label: "HR Payroll Book",      group: "Expense Books" },
  { key: "student",          label: "Student List",         group: "List & Inventory" },
  { key: "staff",            label: "Staff List",           group: "List & Inventory" },
  { key: "uniform",          label: "Uniform Ledger",       group: "List & Inventory" },
  { key: "promotion",        label: "Promotion List",       group: "List & Inventory" },
  { key: "cashier",          label: "Cashier Cash Book",    group: "Cashier & Wallet" },
  { key: "student-money",    label: "Student Money",        group: "Cashier & Wallet" },
  { key: "report-financial", label: "Financial Reports",    group: "Reporting & System" },
  { key: "coa",              label: "Chart of Accounts",    group: "Reporting & System" }
];

export const CONFIGURABLE_ROLES = [
  "Owner",
  "Finance",
  "HR",
  "Accountant",
  "Cashier",
  "Staff",
  "Viewer"
];

const CONFIGURABLE_ROLE_SET = new Set(
  CONFIGURABLE_ROLES.map((r) => r.toLowerCase().replace(/[\s_-]/g, ""))
);

export const ROLE_PERMISSIONS: Record<string, Record<string, boolean>> = {
  Owner: {
    ledger_read: true, ledger_write: false, cashier_read: true, cashier_write: false,
    student_read: true, student_write: false, staff_read: true, staff_write: false,
    payroll_read: true, payroll_write: false, uniform_read: true, uniform_write: false,
    promo_read: true, promo_write: false, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: true, pos_read: true, pos_write: false,
    pos_sell: false, pos_admin: false, pos_purchase: false, pos_waste_read: true,
    pos_waste_write: false, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: false, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  Viewer: {
    ledger_read: true, ledger_write: false, cashier_read: true, cashier_write: false,
    student_read: true, student_write: false, staff_read: true, staff_write: false,
    payroll_read: true, payroll_write: false, uniform_read: true, uniform_write: false,
    promo_read: true, promo_write: false, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: false,
    pos_sell: false, pos_admin: false, pos_purchase: false, pos_waste_read: true,
    pos_waste_write: false, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: false, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  Admin: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: true, staff_write: true,
    payroll_read: true, payroll_write: true, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: true,
    grade_matrix: true, backup_dispatch: true, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: true, canteen_settle: true, user_manage: true, coa_write: true
  },
  Finance: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: true, staff_write: true,
    payroll_read: true, payroll_write: true, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: true, backup_dispatch: true, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: true, canteen_settle: true, user_manage: false, coa_write: true
  },
  HR: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: true, staff_write: true,
    payroll_read: true, payroll_write: true, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: true, backup_dispatch: true, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: true, canteen_settle: true, user_manage: false, coa_write: true
  },
  "HR Staff": {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: true, staff_write: true,
    payroll_read: true, payroll_write: true, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: true, backup_dispatch: true, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: true, canteen_settle: true, user_manage: false, coa_write: true
  },
  Accountant: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: true, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: false, canteen_settle: true, user_manage: false, coa_write: false
  },
  Cashier: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  "Main Cashier": {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  Staff: {
    ledger_read: true, ledger_write: true, cashier_read: true, cashier_write: true,
    student_read: true, student_write: true, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: true, uniform_write: true,
    promo_read: true, promo_write: true, report_read: true, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  canteen_admin: {
    ledger_read: false, ledger_write: false, cashier_read: false, cashier_write: false,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: true, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: true, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: true, pos_settings_write: true,
    pos_close: true, canteen_settle: true, user_manage: false, coa_write: false
  },
  canteen_cashier: {
    ledger_read: false, ledger_write: false, cashier_read: false, cashier_write: false,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: true, pos_waste_read: true,
    pos_waste_write: true, pos_waste_admin: false, pos_surplus_read: true,
    pos_surplus_write: true, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: true, canteen_settle: true, user_manage: false, coa_write: false
  },
  counter1: {
    ledger_read: false, ledger_write: false, cashier_read: false, cashier_write: false,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: false, pos_waste_read: false,
    pos_waste_write: false, pos_waste_admin: false, pos_surplus_read: false,
    pos_surplus_write: false, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  counter2: {
    ledger_read: false, ledger_write: false, cashier_read: false, cashier_write: false,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: false, pos_waste_read: false,
    pos_waste_write: false, pos_waste_admin: false, pos_surplus_read: false,
    pos_surplus_write: false, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  counter3: {
    ledger_read: false, ledger_write: false, cashier_read: false, cashier_write: false,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, pos_read: true, pos_write: true,
    pos_sell: true, pos_admin: false, pos_purchase: false, pos_waste_read: false,
    pos_waste_write: false, pos_waste_admin: false, pos_surplus_read: false,
    pos_surplus_write: false, pos_surplus_admin: false, pos_settings_write: false,
    pos_close: false, canteen_settle: false, user_manage: false, coa_write: false
  },
  pm_cashier1: {
    ledger_read: false, ledger_write: false, cashier_read: true, cashier_write: true,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, user_manage: false, coa_write: false
  },
  pm_cashier2: {
    ledger_read: false, ledger_write: false, cashier_read: true, cashier_write: true,
    student_read: true, student_write: false, staff_read: false, staff_write: false,
    payroll_read: false, payroll_write: false, uniform_read: false, uniform_write: false,
    promo_read: false, promo_write: false, report_read: false, settings_write: false,
    grade_matrix: false, backup_dispatch: false, user_manage: false, coa_write: false
  }
};

export function normalizeRoleKey(rawRole: any): string {
  const clean = String(rawRole || "Viewer").trim();
  const norm = clean.toLowerCase().replace(/[\s_-]/g, "");
  const matched = Object.keys(ROLE_PERMISSIONS).find(
    (k) => k.toLowerCase().replace(/[\s_-]/g, "") === norm
  );
  return matched || clean;
}

export function isConfigurableErpRole(rawRole: any): boolean {
  const norm = normalizeRoleKey(rawRole).toLowerCase().replace(/[\s_-]/g, "");
  return CONFIGURABLE_ROLE_SET.has(norm);
}

export function buildDefaultPagePolicyForRole(rawRole: any) {
  const roleKey = normalizeRoleKey(rawRole);
  const norm = roleKey.toLowerCase().replace(/[\s_-]/g, "");
  const perms = ROLE_PERMISSIONS[roleKey] || ROLE_PERMISSIONS.Viewer;
  const isHrBlocked = ["accountant", "cashier", "maincashier", "staff"].includes(norm);
  const isReadOnly = ["owner", "viewer"].includes(norm);

  const pages: Record<string, boolean> = {};
  ERP_PAGE_DEFS.forEach((p) => {
    if (norm === "admin") {
      pages[p.key] = true;
    } else if (p.key === "hr" || p.key === "staff") {
      pages[p.key] = !isHrBlocked && Boolean(perms.payroll_read || perms.staff_read);
    } else if (p.key === "cashier") {
      pages[p.key] = Boolean(perms.cashier_read);
    } else if (p.key === "student-money") {
      pages[p.key] = Boolean(perms.ledger_read || perms.cashier_read || perms.pos_read);
    } else if (p.key === "report-financial") {
      pages[p.key] = Boolean(perms.report_read);
    } else if (p.key === "coa") {
      pages[p.key] = Boolean(perms.coa_write || perms.ledger_read);
    } else if (p.key === "student") {
      pages[p.key] = Boolean(perms.student_read);
    } else if (p.key === "uniform") {
      pages[p.key] = Boolean(perms.uniform_read);
    } else if (p.key === "promotion") {
      pages[p.key] = Boolean(perms.promo_read);
    } else {
      pages[p.key] = Boolean(perms.ledger_read);
    }
  });

  return {
    role: roleKey,
    pages,
    canEdit: norm === "admin" ? true : !isReadOnly,
    canDelete: norm === "admin" ? true : !isReadOnly,
    canExport: true
  };
}

export async function ensureRolePermissionsTable(_db: any) {
  return;
}

export async function getEffectiveRolePolicy(db: any, rawRole: any) {
  const roleKey = normalizeRoleKey(rawRole);
  const norm = roleKey.toLowerCase().replace(/[\s_-]/g, "");
  const def = buildDefaultPagePolicyForRole(roleKey);

  if (norm === "admin") {
    return { ...def, settingsAccess: true };
  }

  // Dedicated POS / PM Cashier roles are controlled via ROLE_PERMISSIONS, not ERP page matrix
  if (!isConfigurableErpRole(roleKey)) {
    return { ...def, isDedicatedTerminalRole: true, settingsAccess: false };
  }

  try {
    const row = await db.prepare(
      `SELECT pages_json, can_edit, can_delete, can_export FROM app_role_permissions WHERE LOWER(role_key) = LOWER(?) LIMIT 1`
    ).bind(roleKey).first();

    if (row) {
      let parsedPages: Record<string, boolean> = {};
      try {
        parsedPages = JSON.parse(row.pages_json || "{}");
      } catch (e) { }
      const mergedPages = { ...def.pages };
      ERP_PAGE_DEFS.forEach((p) => {
        if (typeof parsedPages[p.key] === "boolean") {
          mergedPages[p.key] = parsedPages[p.key];
        }
      });
      return {
        role: roleKey,
        pages: mergedPages,
        canEdit: Number(row.can_edit ?? 1) === 1,
        canDelete: Number(row.can_delete ?? 1) === 1,
        canExport: Number(row.can_export ?? 1) === 1,
        settingsAccess: false
      };
    }
  } catch (e) { }

  return { ...def, settingsAccess: false };
}

export async function getAllRolePolicies(db: any) {
  let rows: any[] = [];
  try {
    const res = await db.prepare(`SELECT role_key, pages_json, can_edit, can_delete, can_export, updated_at FROM app_role_permissions`).all();
    rows = res?.results || [];
  } catch (e) {
    rows = [];
  }

  const dbMap = new Map<string, any>();
  rows.forEach((r: any) => {
    dbMap.set(String(r.role_key || "").toLowerCase(), r);
  });

  const policies = CONFIGURABLE_ROLES.map((roleName) => {
    const def = buildDefaultPagePolicyForRole(roleName);
    const saved = dbMap.get(roleName.toLowerCase());
    if (!saved) return def;

    let parsedPages: Record<string, boolean> = {};
    try { parsedPages = JSON.parse(saved.pages_json || "{}"); } catch (e) { }
    const mergedPages = { ...def.pages };
    ERP_PAGE_DEFS.forEach((p) => {
      if (typeof parsedPages[p.key] === "boolean") {
        mergedPages[p.key] = parsedPages[p.key];
      }
    });

    return {
      role: roleName,
      pages: mergedPages,
      canEdit: Number(saved.can_edit ?? 1) === 1,
      canDelete: Number(saved.can_delete ?? 1) === 1,
      canExport: Number(saved.can_export ?? 1) === 1,
      updatedAt: saved.updated_at || ""
    };
  });

  return {
    success: true,
    pages: ERP_PAGE_DEFS,
    roles: CONFIGURABLE_ROLES,
    policies
  };
}

export async function saveRolePolicies(db: any, userSession: any, body: any = {}) {
  const updatedBy = userSession?.name || userSession?.username || "Admin";
  const incoming = Array.isArray(body.policies)
    ? body.policies
    : (body.role ? [body] : []);

  if (incoming.length === 0) {
    return { success: false, message: "သိမ်းဆည်းမည့် Permission အချက်အလက် မပါဝင်ပါ။" };
  }

  const stmts: any[] = [];
  for (const item of incoming) {
    const roleKey = normalizeRoleKey(item.role);
    if (!roleKey || roleKey.toLowerCase() === "admin" || !isConfigurableErpRole(roleKey)) continue;

    const cleanPages: Record<string, boolean> = {};
    ERP_PAGE_DEFS.forEach((p) => {
      cleanPages[p.key] = Boolean(item.pages && item.pages[p.key]);
    });

    const canEdit = item.canEdit ? 1 : 0;
    const canDelete = item.canDelete ? 1 : 0;
    const canExport = item.canExport !== false ? 1 : 0;

    stmts.push(
      db.prepare(`
        INSERT INTO app_role_permissions (role_key, pages_json, can_edit, can_delete, can_export, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NOW())
        ON CONFLICT (role_key) DO UPDATE SET
          pages_json = EXCLUDED.pages_json,
          can_edit = EXCLUDED.can_edit,
          can_delete = EXCLUDED.can_delete,
          can_export = EXCLUDED.can_export,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      `).bind(roleKey, JSON.stringify(cleanPages), canEdit, canDelete, canExport, updatedBy)
    );
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  return {
    success: true,
    message: "Page Permissions များကို အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။"
  };
}

export function isActionAllowedByPolicy(action: string, policy: any, body: any = {}): { allowed: boolean; message?: string } {
  if (!policy || String(policy.role || "").toLowerCase() === "admin") {
    return { allowed: true };
  }

  // Dedicated POS & PM Cashier terminals are guarded by fine-grained `can()` checks
  if (policy.isDedicatedTerminalRole || !isConfigurableErpRole(policy.role)) {
    return { allowed: true };
  }

  const p = policy.pages || {};
  const bookRaw = String(body?.bookName || body?.book || "").trim().toLowerCase();

  // Export guard
  const isExportReq = body?.isExport === true || body?.isExport === "true" || /^export/i.test(action);
  if (isExportReq && policy.canExport === false) {
    return { allowed: false, message: "ဤ Role အတွက် Export ထုတ်ယူခွင့် ပိတ်ထားပါသည်။" };
  }

  // Delete guard
  if (/^delete/i.test(action) && !policy.canDelete) {
    return { allowed: false, message: "ဤ Role အတွက် စာရင်းဖျက်သိမ်းခွင့် (Delete) ပိတ်ထားပါသည်။" };
  }

  // Save/Update/Create guard (except self password change or policy admin)
  if (/^(save|update|create)/i.test(action) && !/^saveRolePolicies/i.test(action) && !policy.canEdit) {
    return { allowed: false, message: "ဤ Role အတွက် ပြင်ဆင်/ထည့်သွင်းခွင့် (Add/Edit) ပိတ်ထားပါသည်။" };
  }

  // Granular Page-level API guards
  if (action === "getDashboardData" && p.dashboard === false) {
    return { allowed: false, message: "Home Dashboard ကြည့်ရှုခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/BankCash/.test(action)) {
    const wantsBank = bookRaw.includes("bank");
    const wantsCash = bookRaw.includes("cash") || !bookRaw;
    if ((wantsBank && p.bank === false) || (wantsCash && p.cash === false) || (p.bank === false && p.cash === false)) {
      return { allowed: false, message: "Main Bank/Cash Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
    }
  }
  if (/Expense(Entry|Data)/.test(action)) {
    if (bookRaw.includes("payroll") && p.hr === false) {
      return { allowed: false, message: "HR Payroll Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
    }
    if (bookRaw.includes("kitchen") && p.kitchen === false) {
      return { allowed: false, message: "Kitchen Exp Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
    }
    if (!bookRaw.includes("payroll") && !bookRaw.includes("kitchen") && p.office === false) {
      return { allowed: false, message: "Office Exp Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
    }
  }
  if ((/Income(Entry|Data)/.test(action) || /(IncomeDetail|MonthlyIncome|IncomeStudent)ReportData/.test(action)) && p.income === false) {
    return { allowed: false, message: "Main Income Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/(Payroll|HrSalaryReport|FundReport)/.test(action) && p.hr === false) {
    return { allowed: false, message: "HR Payroll Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/Staff/.test(action) && p.staff === false) {
    return { allowed: false, message: "Staff List ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/Student(Entry|Data|ReportDetails)/.test(action) && !/StudentMoney/.test(action) && p.student === false) {
    return { allowed: false, message: "Student List ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/Uniform/.test(action) && p.uniform === false) {
    return { allowed: false, message: "Uniform Ledger ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/Promotion/.test(action) && p.promotion === false) {
    return { allowed: false, message: "Promotion List ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/(Cashier|TodayIncomeForCashier)/.test(action) && !/PmCashier/.test(action) && p.cashier === false) {
    return { allowed: false, message: "Cashier Cash Book ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/(StudentMoney|CanteenBook|PmCashier|SpmmsReconciliation)/.test(action) && p["student-money"] === false) {
    return { allowed: false, message: "Student Money ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if (/(FinancialReportData|IncomeReportData|ExpenseReportData|CashFlowReportData|TrialBalanceData)/.test(action) && p["report-financial"] === false) {
    return { allowed: false, message: "Financial Reports ဝင်ရောက်ခွင့် ပိတ်ထားပါသည်။" };
  }
  if ((action === "getCoaAccountsList" || /(save|create|update|delete|toggle)COA/i.test(action)) && p.coa === false) {
    return { allowed: false, message: "Chart of Accounts ဝင်ရောက်/ပြင်ဆင်ခွင့် ပိတ်ထားပါသည်။" };
  }

  return { allowed: true };
}

export function can(session: any, permissionName: string): boolean {
  const rawRole = String(session?.role || "Viewer").trim();
  const normalized = rawRole.toLowerCase().replace(/[\s_-]/g, "");

  if (normalized === "admin") return true;

  const matchingKey = Object.keys(ROLE_PERMISSIONS).find((k) => {
    return k.toLowerCase().replace(/[\s_-]/g, "") === normalized;
  });

  const perms = matchingKey
    ? ROLE_PERMISSIONS[matchingKey]
    : (ROLE_PERMISSIONS[rawRole] || ROLE_PERMISSIONS.Viewer);

  const staticAllowed = Boolean(perms[permissionName]);
  const policy = session?.policy;

  // Merge dynamic app_role_permissions policy for configurable ERP roles
  if (policy && isConfigurableErpRole(rawRole) && policy.pages) {
    const pg = policy.pages;
    const canEdit = policy.canEdit !== false;

    if (permissionName.endsWith("_write") && !canEdit) {
      return false;
    }

    switch (permissionName) {
      case "ledger_read":
        return Boolean(
          pg.dashboard || pg.bank || pg.cash || pg.income || pg.office || pg.kitchen || pg["student-money"] || pg.coa
        );
      case "ledger_write":
        return canEdit && Boolean(
          pg.bank || pg.cash || pg.income || pg.office || pg.kitchen || pg["student-money"]
        );
      case "cashier_read":
        return Boolean(pg.cashier || pg["student-money"] || pg.income);
      case "cashier_write":
        return canEdit && Boolean(pg.cashier || pg["student-money"] || pg.income);
      case "payroll_read":
        return Boolean(pg.hr);
      case "payroll_write":
        return canEdit && Boolean(pg.hr);
      case "staff_read":
        return Boolean(pg.staff || pg.hr);
      case "staff_write":
        return canEdit && Boolean(pg.staff);
      case "student_read":
        return Boolean(pg.student);
      case "student_write":
        return canEdit && Boolean(pg.student);
      case "uniform_read":
        return Boolean(pg.uniform);
      case "uniform_write":
        return canEdit && Boolean(pg.uniform);
      case "promo_read":
        return Boolean(pg.promotion);
      case "promo_write":
        return canEdit && Boolean(pg.promotion);
      case "report_read":
        return Boolean(pg["report-financial"]);
      case "coa_write":
        return staticAllowed && canEdit && Boolean(pg.coa);
      default:
        break;
    }
  }

  return staticAllowed;
}

export function forbidden(corsHeaders: Record<string, string>, message = "ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် (Permission) မရှိပါ။") {
  return new Response(JSON.stringify({ success: false, message }), {
    status: 403,
    headers: corsHeaders
  });
}

export function verifyRecordMutationPolicy(userSession: any, existingRecordDate: any, isMasterDirectory = false) {
  if (!userSession) {
    return { allowed: false, message: "အသုံးပြုသူ စစ်မှန်ကြောင်း အတည်မပြုနိုင်ပါ။" };
  }

  const rawRole = String(userSession?.role || "Viewer").trim();
  const normRole = rawRole.toLowerCase().replace(/[\s_-]/g, "");

  if (userSession?.policy && isConfigurableErpRole(rawRole)) {
    if (userSession.policy.canEdit === false) {
      return {
        allowed: false,
        message: `${rawRole} သည် ကြည့်ရှုခွင့် (Read-Only) သာ ရှိသဖြင့် ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ။`
      };
    }
  } else if (normRole === "owner" || normRole === "viewer") {
    return {
      allowed: false,
      message: "Owner နှင့် Viewer သည် ကြည့်ရှုခွင့် (Read-Only) သာ ရှိသဖြင့် ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ။"
    };
  }

  if (isMasterDirectory) {
    if (["admin", "finance", "hr", "hrstaff", "accountant", "cashier", "maincashier", "owner"].includes(normRole)) {
      return { allowed: true };
    }
  }

  const todayMmt = getMyanmarDateString();
  const nowMs = Date.now();
  const mmtDate = new Date(nowMs + 6.5 * 3600 * 1000);
  const dayOfWeek = mmtDate.getUTCDay();

  const cleanRecordDate = existingRecordDate
    ? String(existingRecordDate).split("T")[0].trim()
    : "";

  if (cleanRecordDate === todayMmt) {
    return { allowed: true };
  }

  if (normRole === "admin") {
    if (dayOfWeek === 5) {
      if (cleanRecordDate) {
        const recordTime = new Date(`${cleanRecordDate}T00:00:00Z`).getTime();
        const todayTime = new Date(`${todayMmt}T00:00:00Z`).getTime();
        const diffDays = Math.round((todayTime - recordTime) / (24 * 3600 * 1000));

        if (diffDays >= 0 && diffDays <= 30) {
          return { allowed: true };
        } else if (diffDays > 30) {
          return {
            allowed: false,
            message: "ရက်ပေါင်း ၃၀ (၁ လ) ကျော်လွန်သွားသော စာရင်းဟောင်းများကို ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ။"
          };
        } else {
          return {
            allowed: false,
            message: "အနာဂတ်ရက်စွဲဖြင့် သွင်းထားသော စာရင်းများကို ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ။"
          };
        }
      }
      return { allowed: true };
    } else {
      return {
        allowed: false,
        message: "Admin သည် ရက်စွဲဟောင်း စာရင်းများကို သောကြာနေ့များတွင်သာ ပြင်ဆင်/ဖျက်သိမ်းခွင့် ရှိပါသည် (၁ လအတွင်း)။"
      };
    }
  }

  return {
    allowed: false,
    message: "ယနေ့ရက်စွဲမဟုတ်သော စာရင်းဟောင်းများကို ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ (Daily Lock)။"
  };
}
