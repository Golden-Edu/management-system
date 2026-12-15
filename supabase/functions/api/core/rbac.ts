// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - ROLE-BASED ACCESS CONTROL (RBAC) & MUTATION POLICY ENGINE
 * File: supabase/functions/api/core/rbac.ts  
 */

import { getMyanmarDateString } from "./utils.ts"; 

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
    promo_read: true, promo_write: true, report_read: true, settings_write: true,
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
    promo_read: true, promo_write: true, report_read: true, settings_write: true,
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

export function can(session: any, permissionName: string): boolean {
  const rawRole = String(session?.role || "Viewer").trim();
  const normalized = rawRole.toLowerCase().replace(/[\s_-]/g, "");

  const matchingKey = Object.keys(ROLE_PERMISSIONS).find((k) => {
    return k.toLowerCase().replace(/[\s_-]/g, "") === normalized;
  });

  const perms = matchingKey
    ? ROLE_PERMISSIONS[matchingKey]
    : (ROLE_PERMISSIONS[rawRole] || ROLE_PERMISSIONS.Viewer);

  return Boolean(perms[permissionName]);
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

  if (normRole === "owner" || normRole === "viewer") {
    return {
      allowed: false,
      message: "Owner နှင့် Viewer သည် ကြည့်ရှုခွင့် (Read-Only) သာ ရှိသဖြင့် ပြင်ဆင်/ဖျက်သိမ်းခွင့် မရှိပါ။"
    };
  }

  if (isMasterDirectory) {
    if (["admin", "finance", "hr", "hrstaff", "accountant", "cashier", "maincashier"].includes(normRole)) {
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
